// Data layer. Two back ends with the same interface:
//  - demoStore: localStorage only, for trying the app out
//  - supabaseStore: shared, live database with an offline outbox

const get = k => { try { return JSON.parse(localStorage.getItem(k)); } catch { return null; } };
const put = (k, v) => { try { localStorage.setItem(k, JSON.stringify(v)); } catch { /* storage full or blocked */ } };

export const TABLES = ['sites', 'members', 'areas', 'records', 'tracks', 'edit_requests'];
export const pk = t => (t === 'members' ? 'user_id' : 'id');

const isNetErr = e => !navigator.onLine || e?.name === 'AuthRetryableFetchError' || /fetch|network|load failed|timed? ?out/i.test(e?.message || String(e));
// Give up waiting after ms, so a weak signal falls back to what's saved on the phone.
const within = (p, ms) => Promise.race([p, new Promise((_, no) => setTimeout(() => no(new Error('network timed out')), ms))]);

function emitter() {
  const fns = new Set();
  return { on: f => (fns.add(f), () => fns.delete(f)), emit: (...a) => fns.forEach(f => f(...a)) };
}

// Apply queued (not yet uploaded) changes over a list from the server or cache.
function overlay(t, rows, outbox) {
  const k = pk(t);
  for (const op of outbox) {
    if (op.t !== t) continue;
    if (op.k === 'insert') for (const r of op.rows) { if (!rows.some(x => x[k] === r[k])) rows.push(r); }
    else if (op.k === 'update') { const r = rows.find(x => x[k] === op.id); if (r) Object.assign(r, op.patch); }
    else rows = rows.filter(x => x[k] !== op.id);
  }
  return rows;
}

export function createStore(cfg) {
  return cfg.supabaseUrl && cfg.supabaseAnonKey ? supabaseStore(cfg) : demoStore(cfg);
}

/* ---------------- Supabase (live) ---------------- */

async function supabaseStore(cfg) {
  const { createClient } = await import('https://cdn.jsdelivr.net/npm/@supabase/supabase-js@2.45.4/+esm');
  const sb = createClient(cfg.supabaseUrl, cfg.supabaseAnonKey, { auth: { persistSession: true, autoRefreshToken: true } });
  const changes = emitter(), status = emitter();
  let outbox = get('cm-outbox') || [];
  let live = false, flushing = false;

  const save = () => put('cm-outbox', outbox);
  const report = () => status.emit(!navigator.onLine ? 'offline' : outbox.length ? 'queued:' + outbox.length : live ? 'live' : 'connecting');

  // The login token lasts about an hour and needs signal to renew. Throws a network error if it can't.
  async function session() {
    const { data, error } = await within(sb.auth.getSession(), 8000);
    if (error) throw error;
    return data.session;
  }

  async function exec(op) {
    // Never send a change while signed out: the server would refuse it and it would be lost.
    if (!navigator.onLine || !await session()) throw new Error('network: not signed in yet');
    const q = sb.from(op.t);
    const r = op.k === 'insert' ? await q.insert(op.rows, { defaultToNull: false })
      : op.k === 'update' ? await q.update(op.patch).eq(pk(op.t), op.id)
      : await q.delete().eq(pk(op.t), op.id);
    if (r.error) throw r.error;
  }

  async function write(op) {
    if (outbox.length) { outbox.push(op); save(); report(); flush(); return { queued: true }; }
    try { await exec(op); return {}; }
    catch (e) {
      if (!isNetErr(e)) throw e;
      outbox.push(op); save(); report();
      return { queued: true };
    }
  }

  async function flush() {
    if (flushing || !outbox.length || !navigator.onLine) return report();
    flushing = true;
    try {
      while (outbox.length) {
        try { await exec(outbox[0]); }
        catch (e) {
          if (isNetErr(e)) break;
          console.warn('Dropped a queued change the server refused', e, outbox[0]);
          status.emit('error:' + (e.message || e));
        }
        outbox.shift(); save();
      }
    } finally { flushing = false; report(); }
  }

  async function me() {
    const cached = get('cm-me');
    if (cached && !navigator.onLine) return cached;
    let data;
    try {
      const s = await session();
      if (!s) return null;
      const r = await within(sb.from('members').select('*').eq('user_id', s.user.id).maybeSingle(), 15000);
      if (r.error) throw r.error;
      data = r.data;
    } catch (e) { return isNetErr(e) ? cached : null; }
    if (!data) { ['cm-me', 'cm-cache'].forEach(k => localStorage.removeItem(k)); return null; }  // not a member, or removed
    const m = { id: data.user_id, name: data.name, role: data.role };
    put('cm-me', m);
    return m;
  }

  addEventListener('online', flush);
  addEventListener('offline', report);
  setInterval(flush, 30000);
  flush();

  return {
    demo: false,
    me,
    async join(name, code) {
      const { data: { session } } = await sb.auth.getSession();
      if (!session) {
        const { error } = await sb.auth.signInAnonymously();
        if (error) throw error;
      }
      const { error } = await sb.rpc('join_crew', { p_name: name, p_code: code });
      if (error) throw error;
      return me();
    },
    async signOut() {
      await sb.auth.signOut();
      ['cm-me', 'cm-cache', 'cm-outbox'].forEach(k => localStorage.removeItem(k));
    },
    async list(t) {
      let rows;
      try {
        if (!navigator.onLine) throw new Error('offline');
        await session();
        rows = [];
        for (let from = 0; ; from += 1000) {
          const { data, error } = await sb.from(t).select('*').range(from, from + 999);
          if (error) throw error;
          rows.push(...data);
          if (data.length < 1000) break;
        }
        const c = get('cm-cache') || {}; c[t] = rows; put('cm-cache', c);
      } catch {
        rows = (get('cm-cache') || {})[t] || [];
      }
      return overlay(t, rows, outbox);
    },
    insert: (t, rows) => write({ k: 'insert', t, rows: [].concat(rows) }),
    update: (t, id, patch) => write({ k: 'update', t, id, patch }),
    remove: (t, id) => write({ k: 'delete', t, id }),
    flush,
    subscribe(fn) {
      sb.channel('cm-all')
        .on('postgres_changes', { event: '*', schema: 'public' }, p => {
          changes.emit(p.table, p.eventType, p.eventType === 'DELETE' ? p.old : p.new);
        })
        .subscribe(s => { live = s === 'SUBSCRIBED'; report(); });
      return changes.on(fn);
    },
    onStatus(f) { status.on(f); report(); }
  };
}

/* ---------------- Demo (this browser only) ---------------- */

async function demoStore(cfg) {
  const KEY = 'cm-demo-db';
  let db = get(KEY);
  if (!db) { db = demoSeed(cfg); put(KEY, db); }
  const changes = emitter();
  const ch = 'BroadcastChannel' in self ? new BroadcastChannel('cm-demo') : null;
  if (ch) ch.onmessage = e => { db = get(KEY) || db; changes.emit(...e.data); };
  const send = (t, type, row) => { put(KEY, db); ch?.postMessage([t, type, row]); };
  const now = () => new Date().toISOString();

  return {
    demo: true,
    async me() { return get('cm-demo-me'); },
    async join(name) {
      const m = { id: crypto.randomUUID(), name, role: 'admin' };
      put('cm-demo-me', m);
      db.members.push({ user_id: m.id, name, role: 'admin', joined_at: now() });
      send('members', 'INSERT', db.members.at(-1));
      return m;
    },
    async signOut() { localStorage.removeItem('cm-demo-me'); localStorage.removeItem(KEY); },
    async list(t) { return structuredClone(db[t] || []); },
    async insert(t, rows) {
      rows = [].concat(rows).map(r => ({ created_at: now(), ...r }));
      db[t].push(...structuredClone(rows));
      rows.forEach(r => send(t, 'INSERT', r));
      return {};
    },
    async update(t, id, patch) {
      const r = db[t].find(x => x[pk(t)] === id);
      if (r) { Object.assign(r, structuredClone(patch)); send(t, 'UPDATE', r); }
      return {};
    },
    async remove(t, id) {
      db[t] = db[t].filter(x => x[pk(t)] !== id);
      send(t, 'DELETE', { [pk(t)]: id });
      return {};
    },
    async flush() {},
    subscribe(fn) { return changes.on(fn); },
    onStatus(f) { f('demo'); }
  };
}

// Demo start: one site, Dalarwen. Its areas load from samples/dalarwen.kml on first run (see boot in app.js).
function demoSeed() {
  const site = { id: crypto.randomUUID(), name: 'Dalarwen', center_lat: null, center_lng: null, zoom: null, created_at: new Date().toISOString() };
  return { sites: [site], members: [], areas: [], records: [], tracks: [], edit_requests: [], seeded: false };
}