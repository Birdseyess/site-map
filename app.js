import { createStore, TABLES, pk } from './store.js';

{
const C = window.APP_CONFIG;
const LW = { area: 3, selected: 5, boundary: 3, track: 5, ...C.lineWidths };  // line widths, set in config.js
const ST = Object.fromEntries(C.statuses.map(s => [s.key, s]));
const S = {
  sites: [], members: [], areas: [], records: [], tracks: [], edit_requests: [],
  siteId: null, me: null, sel: null, tab: 'records', person: '', q: '', sheet: 'min', peek: false
};
let store;

/* ---------- small helpers ---------- */
const $ = (s, r = document) => r.querySelector(s);
const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);
const ymd = d => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
const today = () => ymd(new Date());
const parseYmd = s => { const [y, m, d] = String(s).split('-').map(Number); return new Date(y, m - 1, d); };
const fmtDate = s => parseYmd(s).toLocaleDateString('en-GB', { weekday: 'short', day: 'numeric', month: 'short', year: 'numeric' });
const fmtShort = s => parseYmd(s).toLocaleDateString('en-GB', { weekday: 'short', day: 'numeric', month: 'short' });
const norm = s => String(s || '').toLowerCase().replace(/[^a-z0-9]/g, '');
const lsGet = k => { try { return JSON.parse(localStorage.getItem(k)); } catch { return null; } };
const lsSet = (k, v) => { try { localStorage.setItem(k, JSON.stringify(v)); } catch { /* ignore */ } };
const uuid = () => crypto.randomUUID();
const isAdmin = () => S.me?.role === 'admin';
const site = () => S.sites.find(s => s.id === S.siteId);
const of = t => S[t].filter(r => r.site_id === S.siteId);
const areaById = id => S.areas.find(a => a.id === id);
// Every site has one "total area": the whole-site boundary. It is drawn under the other areas, can't be tapped,
// and is left out of the lists, records and the per-person layers.
const isTotal = a => a.is_total === true;
const totalOf = () => of('areas').find(isTotal);
const areasOf = () => of('areas').filter(a => !isTotal(a));
const canEdit = r => isAdmin() || r.created_by === S.me?.id;
const num = n => (Math.round(n * 100) / 100).toLocaleString('en-GB');

function toast(msg, ms = 3500) {
  const t = $('#toast');
  t.textContent = msg; t.hidden = false;
  clearTimeout(toast.h); toast.h = setTimeout(() => { t.hidden = true; }, ms);
}

/* ---------- geometry ---------- */
const R = 6378137, rad = d => d * Math.PI / 180;
function ringArea(c) {
  let a = 0;
  for (let i = 0; i < c.length - 1; i++) a += rad(c[i + 1][0] - c[i][0]) * (2 + Math.sin(rad(c[i][1])) + Math.sin(rad(c[i + 1][1])));
  return Math.abs(a * R * R / 2);
}
function hectares(g) {
  if (!g) return 0;
  const polys = g.type === 'Polygon' ? [g.coordinates] : g.type === 'MultiPolygon' ? g.coordinates : [];
  return polys.reduce((s, rings) => s + ringArea(rings[0]) - rings.slice(1).reduce((x, r) => x + ringArea(r), 0), 0) / 10000;
}
// "0.25 ha", or "0.22 ha → 0.25 ha" when a new shape changes the size.
function sizeText(geom, old) {
  const now = num(hectares(geom)) + ' ha', was = old ? num(hectares(old)) + ' ha' : now;
  return was === now ? now : `${was} → ${now}`;
}
function dist([x1, y1], [x2, y2]) {
  const a = Math.sin(rad(y2 - y1) / 2) ** 2 + Math.cos(rad(y1)) * Math.cos(rad(y2)) * Math.sin(rad(x2 - x1) / 2) ** 2;
  return 2 * R * Math.asin(Math.sqrt(a));
}
function lineKm(g) {
  const lines = g.type === 'LineString' ? [g.coordinates] : g.type === 'MultiLineString' ? g.coordinates : [];
  return lines.reduce((s, l) => s + l.slice(1).reduce((x, p, i) => x + dist(l[i], p), 0), 0) / 1000;
}

/* ---------- file parsing: KML / KMZ / GPX / GeoJSON ---------- */
async function readGeoFile(file) {
  let text;
  if (/\.kmz$/i.test(file.name)) {
    await loadScript('https://cdnjs.cloudflare.com/ajax/libs/jszip/3.10.1/jszip.min.js');
    const zip = await JSZip.loadAsync(file);
    const kml = Object.values(zip.files).find(f => /\.kml$/i.test(f.name));
    if (!kml) throw new Error('No KML inside that KMZ');
    text = await kml.async('string');
  } else text = await file.text();
  return parseGeo(text);
}
function parseGeo(text) {
  const out = { polygons: [], lines: [], points: [] };
  const t = text.trim();
  if (t.startsWith('{')) {
    const gj = JSON.parse(t);
    const feats = gj.type === 'FeatureCollection' ? gj.features : gj.type === 'Feature' ? [gj] : [{ geometry: gj, properties: {} }];
    feats.forEach(f => {
      const g = f.geometry, p = f.properties || {};
      const name = p.name || p.Name || p.NAME || p.title || '';
      if (!g) return;
      if (/Polygon/.test(g.type)) out.polygons.push({ name, geom: g });
      else if (/LineString/.test(g.type)) out.lines.push({ name, geom: g });
    });
    return out;
  }
  const xml = new DOMParser().parseFromString(t, 'application/xml');
  if (xml.querySelector('parsererror')) throw new Error('Could not read that file');
  const coords = s => s.trim().split(/\s+/).map(p => p.split(',').map(Number)).filter(c => c.length >= 2 && !isNaN(c[0]) && !isNaN(c[1])).map(c => [c[0], c[1]]);
  const close = r => (r.length && (r[0][0] !== r.at(-1)[0] || r[0][1] !== r.at(-1)[1]) ? [...r, r[0]] : r);
  // KML colours are aabbggrr. Resolve each style id (and StyleMap "normal") to a fill colour.
  const styles = {};
  xml.querySelectorAll('Style[id]').forEach(st => {
    const c = st.querySelector('PolyStyle color')?.textContent.trim();
    if (c && /^[0-9a-f]{8}$/i.test(c)) styles['#' + st.id] = parseInt(c.slice(0, 2), 16) < 0x30 ? 'none' : '#' + c.slice(6, 8) + c.slice(4, 6) + c.slice(2, 4);
  });
  xml.querySelectorAll('StyleMap[id]').forEach(sm => {
    const n = [...sm.querySelectorAll('Pair')].find(p => p.querySelector('key')?.textContent.trim() === 'normal');
    const u = n?.querySelector('styleUrl')?.textContent.trim();
    if (u && styles[u]) styles['#' + sm.id] = styles[u];
  });
  const child = (el, n) => [...el.children].find(c => c.localName === n);
  xml.querySelectorAll('Placemark').forEach(pm => {
    const name = child(pm, 'name')?.textContent.trim() || '';
    const color = styles[child(pm, 'styleUrl')?.textContent.trim()] || null;
    const when = pm.querySelector('when')?.textContent.trim();
    const date = when ? ymd(new Date(when)) : null;
    const track = [...pm.getElementsByTagNameNS('*', 'coord')].map(c => c.textContent.trim().split(/\s+/).map(Number)).filter(c => c.length >= 2 && !isNaN(c[0])).map(c => [c[0], c[1]]);
    if (track.length > 1) out.lines.push({ name, date, geom: { type: 'LineString', coordinates: track } });
    const pt = pm.querySelector('Point coordinates');
    if (pt) out.points.push({ name });
    const polys = [...pm.querySelectorAll('Polygon')].map(pg => {
      const outer = pg.querySelector('outerBoundaryIs coordinates');
      if (!outer) return null;
      return [close(coords(outer.textContent)), ...[...pg.querySelectorAll('innerBoundaryIs coordinates')].map(c => close(coords(c.textContent)))];
    }).filter(Boolean);
    if (polys.length) out.polygons.push({ name, color, date, geom: polys.length === 1 ? { type: 'Polygon', coordinates: polys[0] } : { type: 'MultiPolygon', coordinates: polys } });
    const lines = [...pm.querySelectorAll('LineString coordinates')].map(c => coords(c.textContent)).filter(l => l.length > 1);
    if (lines.length) out.lines.push({ name, date, geom: lines.length === 1 ? { type: 'LineString', coordinates: lines[0] } : { type: 'MultiLineString', coordinates: lines } });
  });
  const pts = el => [...el].map(p => [+p.getAttribute('lon'), +p.getAttribute('lat')]).filter(c => !isNaN(c[0]));
  xml.querySelectorAll('trk').forEach(trk => {
    const name = [...trk.children].find(c => c.localName === 'name')?.textContent.trim() || '';
    const segs = [...trk.querySelectorAll('trkseg')].map(s => pts(s.querySelectorAll('trkpt'))).filter(s => s.length > 1);
    if (segs.length) out.lines.push({ name, geom: segs.length === 1 ? { type: 'LineString', coordinates: segs[0] } : { type: 'MultiLineString', coordinates: segs } });
  });
  xml.querySelectorAll('rte').forEach(rte => {
    const p = pts(rte.querySelectorAll('rtept'));
    if (p.length > 1) out.lines.push({ name: [...rte.children].find(c => c.localName === 'name')?.textContent.trim() || '', geom: { type: 'LineString', coordinates: p } });
  });
  return out;
}
function loadScript(src) {
  return new Promise((ok, fail) => {
    if (document.querySelector(`script[src="${src}"]`)) return ok();
    const s = document.createElement('script');
    s.src = src; s.onload = ok; s.onerror = () => fail(new Error('Could not load ' + src));
    document.head.append(s);
  });
}
function pickFile(accept) {
  return new Promise(ok => {
    const i = document.createElement('input');
    i.type = 'file'; i.accept = accept;
    i.onchange = () => ok(i.files[0] || null);
    i.click();
  });
}

/* ---------- sheet (CSV) import, matching the crew spreadsheet's layout ---------- */
function parseCSV(text) {
  const rows = []; let row = [], cell = '', q = false;
  for (let i = 0; i < text.length; i++) {
    const c = text[i];
    if (q) { if (c === '"') { if (text[i + 1] === '"') { cell += '"'; i++; } else q = false; } else cell += c; }
    else if (c === '"') q = true;
    else if (c === ',') { row.push(cell); cell = ''; }
    else if (c === '\n' || c === '\r') { if (c === '\r' && text[i + 1] === '\n') i++; row.push(cell); rows.push(row); row = []; cell = ''; }
    else cell += c;
  }
  if (cell || row.length) { row.push(cell); rows.push(row); }
  return rows;
}
const MONTHS = ['january', 'february', 'march', 'april', 'may', 'june', 'july', 'august', 'september', 'october', 'november', 'december'];
function splitLabel(label) {
  // "north 3 + 4" -> ["north 3", "north 4"]; "north 1 + east 1" -> two names
  const parts = String(label || '').split(/\s*(?:\+|,|&|\band\b)\s*/i).map(s => s.trim()).filter(Boolean);
  let prefix = '';
  return parts.map(p => {
    if (/^\d+$/.test(p) && prefix) return prefix + ' ' + p;
    const m = p.match(/^(.*?)\s*(\d+)$/);
    if (m) prefix = m[1].trim();
    return p;
  });
}
function matchAreas(label, siteId) {
  const areas = S.areas.filter(a => a.site_id === siteId && !isTotal(a));
  return [...new Set(splitLabel(label).map(n => areas.find(a => norm(a.name) === norm(n))?.id).filter(Boolean))];
}
function sheetToRecords(text, siteId) {
  const now = new Date();
  let month = null, date = null;
  const out = [];
  for (const r of parseCSV(text)) {
    const [a = '', b = '', c = '', d = '', e = ''] = r.map(x => x.trim());
    if (!a) continue;
    const mi = MONTHS.findIndex(m => a.toLowerCase().startsWith(m.slice(0, 3)) && /^[a-z]+$/i.test(a));
    if (mi >= 0 && !b && !c) { month = mi; continue; }
    const dm = a.match(/^(mon|tue|wed|thu|fri|sat|sun)[a-z]*\.?\s+(\d{1,2})/i) || a.match(/^(\d{1,2})(?:st|nd|rd|th)?$/i);
    if (dm && month !== null) {
      let y = now.getFullYear();
      const day = +dm[dm.length - 1];
      if (new Date(y, month, day) > now) y--;
      date = ymd(new Date(y, month, day));
      continue;
    }
    const full = a.match(/^(\d{1,2})[/.-](\d{1,2})[/.-](\d{2,4})$/);
    if (full) { const y = +full[3] < 100 ? 2000 + +full[3] : +full[3]; date = ymd(new Date(y, full[2] - 1, +full[1])); continue; }
    if (!date) continue;
    out.push({
      id: uuid(), site_id: siteId, work_date: date, person: a, area_label: b,
      area_ids: matchAreas(b, siteId), hours: c === '' || isNaN(+c) ? null : +c,
      tools: d, comments: e, created_by: S.me.id
    });
  }
  return out;
}

/* ---------- map ---------- */
// Zooming with the buttons or a double tap normally throws the whole photo away and loads it again, which flashes the
// background. Keep the old photo, stretched, until the sharper one has loaded on top of it.
const hardReset = L.Map.prototype._resetView;
L.Map.include({
  _resetView(center, zoom, noMoveStart) {
    zoom = this._limitZoom(zoom);
    if (!this._loaded || Math.abs(zoom - this._zoom) > 4) return hardReset.call(this, center, zoom, noMoveStart);
    const zoomed = zoom !== this._zoom;
    this._moveStart(zoomed, noMoveStart)._move(center, zoom)._moveEnd(zoomed);
  }
});
// Two-finger moves. The rotate library's own version let shapes drift off the photo until you let go, turned the map a
// frame ahead of zooming it, and reloaded every tile at the end. This one does it all in one step per frame.
const TURN_AFTER = 8;  // degrees of twist before the map starts to turn, so a plain pinch stays straight
let pinching = false;
L.Renderer.mergeOptions({ padding: 0.4 });  // shapes just off the screen are ready before you drag to them
const rendererEvents = L.Renderer.prototype.getEvents;
L.Renderer.include({
  // Redrawing shapes half way through a pinch loses their scale. They are redrawn once, at the end.
  getEvents() { return { ...rendererEvents.call(this), rotate() { if (!pinching) this._update(); } }; }
});
L.Map.TouchGestures.include({
  _fingers(e) { return [0, 1].map(i => this._map.mouseEventToContainerPoint(e.touches[i])); },
  _onTouchStart(e) {
    const m = this._map;
    if (e.touches?.length !== 2 || pinching) return;
    const [a, b] = this._pts = this._fingers(e);
    m._stop();
    pinching = true;
    this._moved = false;
    this._dist = a.distanceTo(b) || 1;
    this._angle = Math.atan2(a.x - b.x, a.y - b.y);
    this._twist = this._slack = 0;
    this._zoom0 = this._zoom = m.getZoom();
    this._center = m.getCenter();
    this._bearing0 = m.getBearing();
    this._under = m.containerPointToLatLng(a.add(b).divideBy(2));  // the spot between the fingers stays between them
    L.DomEvent.on(document, 'touchmove', this._onTouchMove, this).on(document, 'touchend touchcancel', this._onTouchEnd, this);
    L.DomEvent.preventDefault(e);
  },
  _onTouchMove(e) {
    if (e.touches?.length !== 2 || !pinching) return;
    this._pts = this._fingers(e);
    this._frame ||= requestAnimationFrame(() => this._apply());
    L.DomEvent.preventDefault(e);
  },
  _apply() {
    this._frame = 0;
    const m = this._map, [a, b] = this._pts;
    if (!this._moved) { m._moveStart(true, false); this._moved = true; }
    const angle = Math.atan2(a.x - b.x, a.y - b.y);
    const step = angle - this._angle;
    this._twist += Math.atan2(Math.sin(step), Math.cos(step)) * 180 / Math.PI;
    this._angle = angle;
    if (this.rotate) {
      if (!this._slack && Math.abs(this._twist) > TURN_AFTER) this._slack = Math.sign(this._twist) * TURN_AFTER;
      if (this._slack) m.setBearing(this._bearing0 - this._twist + this._slack);
    }
    this._zoom = Math.max(m.getMinZoom(), Math.min(m.getMaxZoom(), m.getScaleZoom(a.distanceTo(b) / this._dist, this._zoom0)));
    const off = a.add(b).divideBy(2).subtract(m.getSize().divideBy(2)).rotate(-m.getBearing() * Math.PI / 180);
    this._center = m.unproject(m.project(this._under, this._zoom).subtract(off), this._zoom);
    m._move(this._center, this._zoom, { pinch: true, round: false });
  },
  _onTouchEnd() {
    if (!pinching) return;
    L.DomEvent.off(document, 'touchmove', this._onTouchMove, this).off(document, 'touchend touchcancel', this._onTouchEnd, this);
    if (this._frame) { cancelAnimationFrame(this._frame); this._apply(); }
    pinching = false;
    if (!this._moved) return;
    const m = this._map;
    m._move(this._center, this._zoom, undefined, true);
    m.fire('zoom').fire('move');
    m._moveEnd(true);
  }
});
const map = L.map('map', { zoomControl: false, attributionControl: true, rotate: true, zoomSnap: 0, zoomAnimation: false, markerZoomAnimation: false, touchRotate: true, rotateControl: { closeOnZeroBearing: false }, bearing: 0 });
const SAT = 'https://server.arcgisonline.com/ArcGIS/rest/services/World_Imagery/MapServer/tile/{z}/{y}/{x}';
const sat = L.tileLayer(SAT, { maxZoom: 21, maxNativeZoom: 19, attribution: 'Imagery © Esri, Maxar, Earthstar Geographics' }).addTo(map);
// A coarse copy of the photo underneath, so the edges aren't blank while sharp tiles load.
const under = L.tileLayer(SAT, { tileSize: 1024, zoomOffset: -2, minZoom: 2, maxZoom: 21, maxNativeZoom: 19, zIndex: 0 }).addTo(map);
sat.on('add', () => under.addTo(map)).on('remove', () => under.remove());
const osm = L.tileLayer('https://tile.openstreetmap.org/{z}/{x}/{y}.png', { maxZoom: 21, maxNativeZoom: 19, attribution: '© OpenStreetMap contributors' });
L.control.layers({ Satellite: sat, 'Street map': osm, Blank: L.layerGroup() }, null, { position: 'topright' }).addTo(map);
L.control.zoom({ position: 'topright' }).addTo(map);
L.control.scale({ imperial: false, position: 'topleft' }).addTo(map);
map.setView([C.defaultView.lat, C.defaultView.lng], C.defaultView.zoom);
// The total area sits in its own pane: above the basemap, below every other layer, and never catches a tap.
map.createPane('totalPane', map.getPane('overlayPane').parentNode);  // same layer as the tiles and areas, so it rotates with them
map.getPane('totalPane').style.zIndex = 350;
map.getPane('totalPane').style.pointerEvents = 'none';
map.on('zoomend', () => map.getContainer().classList.toggle('nolabels', map.getZoom() < 15));

const totalGroup = L.featureGroup().addTo(map);
const areaGroup = L.featureGroup().addTo(map);
const trackGroup = L.featureGroup().addTo(map);
const previewGroup = L.featureGroup().addTo(map);
const areaLayers = new Map();
let editing = null, drawing = false, areasDirty = false;

// An area's own colour (e.g. one per person, as in Avenza) wins over its status colour.
const fillOf = a => (a.color && a.color !== 'none' ? a.color : ST[a.status]?.color || '#888');
const swatch = a => (a.color === 'none' ? 'transparent' : fillOf(a));
function styleFor(a) {
  const sel = a.id === S.sel;
  const none = a.color === 'none';
  return { color: sel ? '#ffffff' : '#ff7a1a', weight: sel ? LW.selected : LW.area, fillColor: fillOf(a), fillOpacity: none ? 0 : sel ? 0.6 : a.status === 'done' && a.color ? 0.3 : 0.45, dashArray: none ? '8 6' : null };
}
// Layers: areas grouped by the name before the number ("North 2" -> North), like Avenza's per-person colours.
// What's hidden is kept per phone, per site.
const groupOf = a => (a.name.replace(/\s*\d+.*$/, '').trim() || 'Other').toLowerCase();
const hiddenKey = () => 'cm-hidden-layers-' + S.siteId;
const hiddenLayers = () => new Set(lsGet(hiddenKey()) || []);
function areaShown(a, h = hiddenLayers()) {
  return a.id === S.sel || !(h.has('g:' + groupOf(a)) || h.has('a:' + a.id) || (a.status === 'done' && h.has('done')));
}
function renderAreas() {
  if (editing || drawing) { areasDirty = true; return; }
  areaGroup.clearLayers(); totalGroup.clearLayers(); areaLayers.clear();
  const h = hiddenLayers();
  const tot = totalOf();
  if (tot && !h.has('total')) {
    L.geoJSON(tot.geom, { pane: 'totalPane', interactive: false, style: { color: '#ffd34d', weight: LW.boundary, dashArray: '10 6', fillColor: '#ffffff', fillOpacity: 0.06 } }).eachLayer(l => {
      totalGroup.addLayer(l);
      areaLayers.set(tot.id, l);  // so the admin can reshape it
    });
  }
  for (const a of areasOf()) {
    if (!areaShown(a, h)) continue;
    L.geoJSON(a.geom, { style: () => styleFor(a) }).eachLayer(l => {
      if (!h.has('labels')) l.bindTooltip(esc(a.name) + (a.status === 'done' ? ' ✓' : ''), { permanent: true, direction: 'center', className: 'area-label' });
      l.on('click', e => { L.DomEvent.stopPropagation(e); select(a.id); });
      areaGroup.addLayer(l);
      areaLayers.set(a.id, l);
    });
  }
}
const TRACK_COLORS = ['#00e5ff', '#ffe600', '#ff4fd8', '#7cff4f', '#ffffff'];
function renderTracks() {
  trackGroup.clearLayers();
  if (hiddenLayers().has('tracks')) return;
  const hidden = new Set(lsGet('cm-hidden-tracks') || []);
  of('tracks').forEach((t, i) => {
    if (hidden.has(t.id)) return;
    L.geoJSON(t.geom, { style: { color: TRACK_COLORS[i % TRACK_COLORS.length], weight: LW.track, dashArray: '6 5' } })
      .bindPopup(`<b>${esc(t.name || 'Track')}</b><br>${esc(t.person || '')}${t.track_date ? ' · ' + fmtShort(t.track_date) : ''} · ${num(lineKm(t.geom))} km<br><button class="mini" data-act="track-hide" data-id="${esc(t.id)}">Hide</button>${canEdit(t) ? ` <button class="mini" data-act="track-del" data-id="${esc(t.id)}">Delete</button>` : ''}`)
      .addTo(trackGroup);
  });
}
map.on('click', () => { if (S.sel && !editing && !drawing) closeArea(); });
// Opening an area lifts the panel if it was minimised; closing the area puts it back down.
function closeArea() {
  S.sel = null;
  if (S.peek) S.sheet = 'min';
  S.peek = false;
  renderAll();
}

function select(id) {
  if (editing || drawing) return;
  S.sel = id;
  if (S.sheet === 'min') { S.sheet = 'half'; S.peek = true; }
  renderAll();
}
function fitB(b) {
  if (!b?.isValid()) return;
  const mobile = innerWidth < 900;
  const sh = mobile ? $('#sheet').offsetHeight : 0;
  map.fitBounds(b, { paddingTopLeft: [20, 20], paddingBottomRight: [mobile ? 80 : 20, sh + 20], maxZoom: 18 });
}
function fitSite() {
  const s = site();
  const b = L.latLngBounds([]);
  [areaGroup, totalGroup].forEach(g => { const gb = g.getBounds(); if (gb.isValid()) b.extend(gb); });
  if (b.isValid()) fitB(b);
  else if (s?.center_lat != null) map.setView([s.center_lat, s.center_lng], s.zoom || 16);
}

/* ---------- sheet panel ---------- */
function renderAll() { renderAreas(); renderTracks(); renderTop(); renderSheet(); }

// Tall enough to reach the map's own buttons, so it has to go over them.
const isTall = h => h > $('#sheet').parentElement.clientHeight - 260;
function renderTop() {
  $('#siteName').textContent = site()?.name || 'Choose site';
  $('#who').textContent = S.me ? S.me.name + (isAdmin() ? ' · admin' : '') : '';
  if (S.dragging) return;
  $('#sheet').style.setProperty('--h', (S.height || 0) + 'px');
  $('#sheet').className = S.sheet + (S.sheet === 'free' && isTall(S.height) ? ' tall' : '');
}

function renderSheet() {
  const b = $('#sheetBody');
  if (S.sel && areaById(S.sel)) { b.innerHTML = areaView(areaById(S.sel)); return; }
  S.sel = null;
  const pend = of('edit_requests').filter(r => r.status === 'pending').length;
  // Work records and hours are for admins only.
  const tab = S.tab === 'records' && !isAdmin() ? 'areas' : S.tab;
  const tabs = [...(isAdmin() ? [['records', 'Records']] : []), ['areas', 'Areas'], ['tracks', 'Tracks'], ['requests', 'Requests' + (pend ? ` <b class="badge">${pend}</b>` : '')]];
  b.innerHTML = `<nav class="tabs">${tabs.map(([k, l]) => `<button data-act="tab" data-id="${k}" class="${tab === k ? 'on' : ''}">${l}</button>`).join('')}</nav>
    <div class="tabbody">${{ records: recordsView, areas: areasView, tracks: tracksView, requests: requestsView }[tab]()}</div>`;
}

function recordRow(r, showArea = true) {
  return `<li class="rec">
    <div class="rec-main"><b>${esc(r.person)}</b>${showArea ? `<span>${esc(r.area_label || r.area_ids?.map(id => areaById(id)?.name).filter(Boolean).join(' + ') || '')}</span>` : ''}</div>
    <div class="rec-sub">${r.hours != null ? `<span class="hrs">${num(r.hours)} h</span>` : ''}${r.tools ? `<span>${esc(r.tools)}</span>` : ''}</div>
    ${r.comments ? `<p class="rec-note">${esc(r.comments)}</p>` : ''}
    ${canEdit(r) ? `<button class="mini" data-act="edit-record" data-id="${esc(r.id)}" aria-label="Edit record">Edit</button>` : ''}
  </li>`;
}

function weekStart(d = new Date()) { const x = new Date(d); x.setDate(x.getDate() - ((x.getDay() + 6) % 7)); return ymd(x); }

function recordsView() {
  let recs = of('records');
  const people = [...new Set(recs.map(r => r.person))].sort();
  const wk = weekStart();
  const thisWeek = recs.filter(r => r.work_date >= wk);
  const wkHours = thisWeek.reduce((s, r) => s + (+r.hours || 0), 0);
  if (S.person) recs = recs.filter(r => r.person === S.person);
  if (S.q) { const q = S.q.toLowerCase(); recs = recs.filter(r => [r.person, r.area_label, r.tools, r.comments].join(' ').toLowerCase().includes(q)); }
  recs.sort((a, b) => b.work_date.localeCompare(a.work_date) || String(a.person).localeCompare(b.person));
  const byDate = new Map();
  recs.forEach(r => { if (!byDate.has(r.work_date)) byDate.set(r.work_date, []); byDate.get(r.work_date).push(r); });
  return `
    <div class="stats"><div><strong>${num(wkHours)}</strong><span>hours this week</span></div><div><strong>${new Set(thisWeek.map(r => r.person)).size}</strong><span>people this week</span></div><div><strong>${of('records').length}</strong><span>records in total</span></div></div>
    <div class="filters">
      <button data-act="add-record" class="primary">+ Record</button>
      <select id="fPerson" aria-label="Filter by person"><option value="">Everyone</option>${people.map(p => `<option ${p === S.person ? 'selected' : ''}>${esc(p)}</option>`).join('')}</select>
      <input id="fQ" type="search" placeholder="Search area, tool, note" value="${esc(S.q)}" aria-label="Search records">
      <button data-act="export-csv" class="ghost">Export CSV</button>
    </div>
    ${byDate.size ? [...byDate].map(([d, rs]) => `<h3 class="day">${fmtDate(d)} <small>${num(rs.reduce((s, r) => s + (+r.hours || 0), 0))} h</small></h3><ul class="recs">${rs.map(r => recordRow(r)).join('')}</ul>`).join('')
      : `<p class="empty">No records yet. Tap <b>+ Record</b> to log work, or tap an area on the map.</p>`}`;
}

function areasView() {
  const areas = areasOf().slice().sort((a, b) => a.name.localeCompare(b.name, 'en', { numeric: true }));
  const tot = totalOf();
  const sumHa = areas.reduce((x, a) => x + hectares(a.geom), 0);
  const totalHa = tot ? hectares(tot.geom) : sumHa;
  const doneHa = areas.filter(a => a.status === 'done').reduce((x, a) => x + hectares(a.geom), 0);
  const pct = totalHa ? Math.min(100, doneHa / totalHa * 100) : 0;
  const last = id => of('records').filter(r => r.area_ids?.includes(id)).sort((a, b) => b.work_date.localeCompare(a.work_date))[0];
  return `
    <div class="progress">
      <div class="figs"><span>${tot ? 'TOTAL AREA' : 'TOTAL AREA (areas added up)'}: <b>${num(totalHa)} ha</b></span><span>COMPLETED: <b>${num(doneHa)} ha</b> · ${Math.round(pct)}%</span></div>
      <div class="bar" role="img" aria-label="Completed: ${Math.round(pct)} percent of the total area"><span style="width:${pct}%;background:${ST.done?.color || '#2f8f4e'}"></span></div>
      ${isAdmin() ? (tot ? `<div class="filters"><button class="mini" data-act="edit-total" data-id="${esc(tot.id)}">Edit boundary shape</button><button class="mini" data-act="unset-total" data-id="${esc(tot.id)}">Stop using as boundary</button></div>` : '<div class="filters"><button class="ghost" data-act="draw-total">Draw the site boundary (total area)</button></div>') : ''}
    </div>
    ${isAdmin() ? '<div class="filters"><button data-act="draw" class="ghost">Draw new area</button><button data-act="import-areas" class="ghost">Import from Avenza (KML)</button></div>' : ''}
    ${areas.length ? `<ul class="arealist">${areas.map(a => { const l = last(a.id); return `<li><button data-act="sel-area" data-id="${esc(a.id)}"><i style="background:${swatch(a)}"></i><b>${esc(a.name)}</b><span>${esc(ST[a.status]?.label || '')} · ${num(hectares(a.geom))} ha${hiddenLayers().has('a:' + a.id) ? ' · hidden on your map' : ''}</span>${isAdmin() ? `<small>${l ? 'last ' + fmtShort(l.work_date) + ', ' + esc(l.person) : 'not worked yet'}</small>` : ''}</button></li>`; }).join('')}</ul>`
      : `<p class="empty">No areas drawn for this site yet.${isAdmin() ? ' Draw them, or import the KML that Avenza exports (Map > Export features).' : ''}</p>`}`;
}

function tracksView() {
  const hidden = new Set(lsGet('cm-hidden-tracks') || []);
  const tr = of('tracks').slice().sort((a, b) => String(b.track_date).localeCompare(String(a.track_date)));
  return `<div class="filters"><button data-act="track-upload" class="ghost">Upload GPX / KML</button><button data-act="rec-track" class="ghost">${rec ? 'Stop recording' : 'Record a track'}</button></div>
    ${tr.length ? `<ul class="arealist">${tr.map(t => `<li class="trk"><label><input type="checkbox" data-act="track-toggle" data-id="${esc(t.id)}" ${hidden.has(t.id) ? '' : 'checked'}> <b>${esc(t.name || 'Track')}</b></label>
      <span>${esc(t.person || '')} · ${t.track_date ? fmtShort(t.track_date) : ''} · ${num(lineKm(t.geom))} km</span>
      <span class="act"><button class="mini" data-act="track-zoom" data-id="${esc(t.id)}">Show</button>${canEdit(t) ? `<button class="mini" data-act="track-del" data-id="${esc(t.id)}">Delete</button>` : ''}</span></li>`).join('')}</ul>`
      : '<p class="empty">No tracks yet. Upload a GPX from your GPS or phone, or record one here while you walk.</p>'}`;
}

function requestsView() {
  const rq = of('edit_requests').slice().sort((a, b) => (a.status === 'pending' ? 0 : 1) - (b.status === 'pending' ? 0 : 1) || String(b.created_at).localeCompare(String(a.created_at)));
  const old = isAdmin() ? rq.filter(r => r.status !== 'pending').length : 0;
  return rq.length ? `${old ? '<div class="filters"><button class="ghost" data-act="req-clear">Clear request history</button></div>' : ''}<ul class="recs">${rq.map(r => {
    const a = r.area_id && areaById(r.area_id);
    const what = a ? `Change to <b>${esc(a.name)}</b>` : `New area <b>${esc(r.proposed?.name || '')}</b>`;
    return `<li class="rec req ${r.status}"><div class="rec-main">${what}<span class="pill ${r.status}">${r.status}</span></div>
      <div class="rec-sub"><span>from ${esc(r.requested_by)}</span>${r.proposed?.geom ? `<span>${sizeText(r.proposed.geom, r.status === 'pending' ? a?.geom : null)}</span>` : ''}${r.proposed?.status ? `<span>${esc(ST[r.proposed.status]?.label || r.proposed.status)}</span>` : ''}</div>
      ${r.note ? `<p class="rec-note">${esc(r.note)}</p>` : ''}
      <span class="act"><button class="mini" data-act="req-show" data-id="${esc(r.id)}">Show</button>
      ${isAdmin() && r.status === 'pending' ? `<button class="mini ok" data-act="req-approve" data-id="${esc(r.id)}">Approve</button><button class="mini" data-act="req-reject" data-id="${esc(r.id)}">Reject</button>` : ''}${isAdmin() && r.status !== 'pending' ? `<button class="mini" data-act="req-del" data-id="${esc(r.id)}">Delete</button>` : ''}</span></li>`;
  }).join('')}</ul>` : `<p class="empty">No edit requests. When crew suggest a change to an area it shows here${isAdmin() ? ' for you to approve' : ''}.</p>`;
}

function areaView(a) {
  const recs = of('records').filter(r => r.area_ids?.includes(a.id)).sort((x, y) => y.work_date.localeCompare(x.work_date));
  const hrs = recs.reduce((s, r) => s + (+r.hours || 0), 0);
  const st = ST[a.status];
  return `<div class="areahead"><i style="background:${swatch(a)}"></i><h2>${esc(a.name)}</h2><button class="x" data-act="close-area" aria-label="Close">×</button></div>
    <p class="meta">${esc(st?.label || 'No status')} · ${num(hectares(a.geom))} ha${isAdmin() ? ` · ${recs.length} record${recs.length === 1 ? '' : 's'}, ${num(hrs)} h${recs[0] ? ` · last worked ${fmtShort(recs[0].work_date)}` : ''}` : ''}</p>
    ${isAdmin() ? `<label class="inline">Status <select data-act="set-status" data-id="${esc(a.id)}">${C.statuses.map(s => `<option value="${s.key}" ${s.key === a.status ? 'selected' : ''}>${esc(s.label)}</option>`).join('')}</select></label>` : ''}
    ${a.notes ? `<p class="rec-note">${esc(a.notes)}</p>` : ''}
    <div class="filters">
      ${isAdmin() ? '<button class="primary" data-act="add-record">+ Record here</button>' : ''}
      <button class="ghost" data-act="edit-area" data-id="${esc(a.id)}">${isAdmin() ? 'Edit details' : 'Suggest change'}</button>
      <button class="ghost" data-act="edit-shape" data-id="${esc(a.id)}">${isAdmin() ? 'Edit shape' : 'Suggest new shape'}</button>
      <button class="ghost" data-act="hide-area" data-id="${esc(a.id)}">${hiddenLayers().has('a:' + a.id) ? 'Show on my map' : 'Hide on my map'}</button>
      ${isAdmin() ? `<button class="ghost" data-act="make-total" data-id="${esc(a.id)}">Use as site boundary (total area)</button><button class="ghost" data-act="del-area" data-id="${esc(a.id)}">Delete area</button>` : ''}
    </div>
    ${!isAdmin() ? '' : recs.length ? `<ul class="recs">${recs.map(r => `<li class="day-in">${fmtShort(r.work_date)}</li>` + recordRow(r, false)).join('')}</ul>` : '<p class="empty">Nothing logged here yet.</p>'}`;
}

/* ---------- modal + forms ---------- */
// Every panel gets an X that stays in view, except short questions and ones where closing would lose something.
function modal(html, onSubmit, withX = true) {
  const m = $('#modal');
  $('#modalCard').innerHTML = (withX ? '<div class="modalx"><button type="button" class="x" data-close aria-label="Close">×</button></div>' : '') + html;
  $('#modalCard').scrollTop = 0;
  m.hidden = false;
  const f = $('#modalCard form');
  setTimeout(() => f?.querySelector('input:not([type=hidden]),select,textarea')?.focus({ preventScroll: true }), 50);
  return new Promise(ok => {
    const done = v => { m.hidden = true; $('#modalCard').innerHTML = ''; ok(v); };
    f?.addEventListener('submit', async e => {
      e.preventDefault();
      const btn = f.querySelector('button.primary');
      if (btn) btn.disabled = true;
      try { const r = await onSubmit?.(new FormData(f), f); if (r !== false) done(true); }
      catch (err) { toast(err.message || String(err)); }
      finally { if (btn) btn.disabled = false; }
    });
    $('#modalCard').querySelectorAll('[data-close]').forEach(b => b.addEventListener('click', () => done(false)));
    m.onclick = e => { if (e.target === m) done(false); };
  });
}
const ask = (msg, yes = 'Yes') => modal(`<form><p>${msg}</p><div class="actions"><button type="button" data-close>Cancel</button><button class="primary">${esc(yes)}</button></div></form>`, () => true, false);

function peopleList() {
  return [...new Set([...S.members.map(m => m.name), ...S.records.map(r => r.person)])].filter(Boolean).sort();
}

async function openRecordForm(r = {}) {
  if (!isAdmin()) return;
  const isNew = !r.id;
  const areas = areasOf().slice().sort((a, b) => a.name.localeCompare(b.name, 'en', { numeric: true }));
  const selIds = new Set(r.area_ids || []);
  const selNames = new Set([...selIds].map(id => norm(areaById(id)?.name)));
  const extra = splitLabel(r.area_label).filter(n => !selNames.has(norm(n))).join(' + ');
  const html = `<form><h2>${isNew ? 'Log work' : 'Edit record'}</h2>
    <div class="row"><label>Date <input type="date" name="work_date" required value="${esc(r.work_date || today())}"></label>
    <label>Who <input name="person" list="dlPeople" required autocomplete="off" value="${esc(r.person ?? S.me.name)}"></label></div>
    <fieldset><legend>Areas worked</legend><div class="chips">${areas.map(a => `<label class="chip"><input type="checkbox" name="area" value="${esc(a.id)}" ${selIds.has(a.id) ? 'checked' : ''}><span><i style="background:${swatch(a)}"></i>${esc(a.name)}</span></label>`).join('') || '<small>No areas on the map yet.</small>'}</div></fieldset>
    <label>Other area or job <input name="extra" placeholder="e.g. survey, extraction rack" value="${esc(extra)}"></label>
    <div class="row"><label>Hours <input type="number" name="hours" step="0.25" min="0" max="24" inputmode="decimal" value="${esc(r.hours ?? C.defaultHours)}"></label>
    <label>Tools <input name="tools" list="dlTools" autocomplete="off" value="${esc(r.tools || '')}"></label></div>
    <label>Comments <textarea name="comments" rows="2">${esc(r.comments || '')}</textarea></label>
    ${isNew ? '<label>GPS track (optional) <input type="file" name="gpx" accept=".gpx,.kml,.kmz,.geojson,.json"></label>' : ''}
    <div class="actions">${!isNew && canEdit(r) ? '<button type="button" class="danger" id="delRec">Delete</button>' : ''}<button type="button" data-close>Cancel</button><button class="primary">Save</button></div></form>`;
  const p = modal(html, async fd => {
    const ids = fd.getAll('area');
    const names = ids.map(id => areaById(id)?.name).filter(Boolean);
    const ex = String(fd.get('extra') || '').trim();
    const hours = fd.get('hours');
    const row = {
      id: r.id || uuid(), site_id: S.siteId, work_date: fd.get('work_date'), person: String(fd.get('person')).trim(),
      area_ids: ids, area_label: [...names, ...(ex ? [ex] : [])].join(' + '), hours: hours === '' ? null : +hours,
      tools: String(fd.get('tools') || '').trim(), comments: String(fd.get('comments') || '').trim(), created_by: r.created_by || S.me.id
    };
    await save('records', row, !isNew);
    const file = fd.get('gpx');
    if (file && file.size) await importTracks(file, { record_id: row.id, person: row.person, track_date: row.work_date });
  });
  $('#delRec')?.addEventListener('click', async () => {
    $('#modal').hidden = true;
    if (await ask('Delete this record?', 'Delete')) await removeRow('records', r.id);
  });
  return p;
}

// Colours already used on this site (with who they seem to belong to), plus "use status colour",
// then the spare ones from config.js that don't look like a colour already taken.
const rgb = h => [1, 3, 5].map(i => parseInt(h.slice(i, i + 2), 16));
const alike = (a, b) => /^#[0-9a-f]{6}/i.test(a) && /^#[0-9a-f]{6}/i.test(b) && Math.hypot(...rgb(a).map((v, i) => v - rgb(b)[i])) < 60;
// Everyone keeps one colour. It's found from the name before the number ("North 2" -> North): this site's areas first,
// then other sites, then suggestions still waiting, so a colour someone has just asked for isn't offered to anyone else.
const colouredAreas = () => [...areasOf(), ...S.areas.filter(x => x.site_id !== S.siteId && !isTotal(x)), ...S.edit_requests.filter(r => r.status === 'pending' && r.proposed?.name).map(r => r.proposed)]
  .filter(x => x.color && x.color !== 'none');
function personColour(name, exceptId) {
  const g = groupOf({ name });
  if (['other', 'area', 'new area'].includes(g)) return null;  // not a person
  return colouredAreas().find(x => (!x.id || x.id !== exceptId) && groupOf(x) === g)?.color || null;
}
function colourChoices(a) {
  const used = new Map();
  colouredAreas().forEach(x => { if (!used.has(x.color)) used.set(x.color, x.name.replace(/\s*\d+.*$/, '')); });
  const cur = a.color || '';
  const opt = (v, label, bg) => `<label class="chip"><input type="radio" name="color" value="${esc(v)}" data-label="${esc(label)}" data-bg="${esc(bg)}" ${v === cur ? 'checked' : ''}><span><i style="background:${bg}"></i>${esc(label)}</span></label>`;
  const spare = (C.areaColours || []).filter(c => ![...used.keys()].some(u => alike(u, c))).slice(0, 15);
  return `<details class="pick"><summary><i></i><span></span></summary><div class="chips">${opt('', 'Status colour', ST[a.status]?.color || '#888') + [...used].map(([c, who]) => opt(c, who, c)).join('') + opt('none', 'Outline only', 'transparent')}</div>`
    + (spare.length ? `<div class="swatches">${spare.map((c, i) => `<label class="chip"><input type="radio" name="color" value="${esc(c)}" aria-label="Spare colour ${i + 1}" data-label="New colour" data-bg="${esc(c)}" ${c === cur ? 'checked' : ''}><span style="background:${esc(c)}"></span></label>`).join('')}</div>` : '') + '</details>';
}
async function openAreaForm(a = {}, geom = null, asTotal = false) {
  const isNew = !a.id;
  const admin = isAdmin();
  const makeTotal = admin && (a.is_total === true || asTotal || (isNew && !totalOf()));
  const p = modal(`<form><h2>${isNew ? 'New area' : esc(a.name)}</h2>
    ${geom ? `<p class="meta">Size: <b>${sizeText(geom)}</b></p>` : ''}
    <label>Name <input name="name" required value="${esc(a.name || (makeTotal && isNew ? 'Total area' : ''))}"></label>
    ${admin ? `<label class="inline"><input type="checkbox" name="is_total" ${makeTotal ? 'checked' : ''} style="width:24px;height:24px;margin:0"> This is the whole site: the total area boundary</label>` : ''}
    <label>Status <select name="status">${C.statuses.map(s => `<option value="${s.key}" ${s.key === (a.status || 'todo') ? 'selected' : ''}>${esc(s.label)}</option>`).join('')}</select></label>
    <fieldset><legend>Colour</legend>${colourChoices(a)}</fieldset>
    <label>Notes <textarea name="notes" rows="2">${esc(a.notes || '')}</textarea></label>
    <div class="actions">${!isNew && admin ? '<button type="button" class="danger" id="delArea">Delete area</button>' : ''}<button type="button" data-close>Cancel</button><button class="primary">${admin ? 'Save' : 'Send request'}</button></div></form>`,
  async fd => {
    const proposed = { name: String(fd.get('name')).trim(), status: fd.get('status'), color: fd.get('color') || null, notes: String(fd.get('notes') || '').trim() };
    if (geom) proposed.geom = geom;
    if (admin) {
      const row = { ...(isNew ? { id: uuid(), site_id: S.siteId, created_at: new Date().toISOString() } : {}), ...proposed, updated_by: S.me.name, updated_at: new Date().toISOString() };
      const wantTotal = fd.get('is_total') === 'on';
      if (wantTotal || a.is_total) row.is_total = wantTotal;
      if (wantTotal) for (const o of of('areas').filter(x => isTotal(x) && x.id !== (a.id || row.id))) await patch('areas', o.id, { is_total: false });
      if (isNew) await save('areas', row);
      else await patch('areas', a.id, row);
    } else {
      await save('edit_requests', { id: uuid(), site_id: S.siteId, area_id: a.id || null, proposed: { ...(isNew ? {} : { geom: a.geom }), ...proposed }, note: String(fd.get('note') || ''), requested_by: S.me.name, status: 'pending', created_by: S.me.id });
      toast('Sent to the site admin to approve');
    }
  }).finally(() => { if (drawing) { drawing = false; flushAreas(); } });
  // Typing a name we know picks that person's colour, unless a colour has been chosen by hand.
  const f = $('#modalCard form');
  let byHand = false;
  // The colour list stays shut until tapped, showing the current choice, and shuts again once one is picked.
  const pick = f.querySelector('.pick');
  const showPick = () => {
    const r = f.querySelector('[name=color]:checked');
    pick.querySelector('summary i').style.background = r?.dataset.bg || a.color || 'transparent';
    pick.querySelector('summary span').textContent = r?.dataset.label || 'Choose a colour';
  };
  showPick();
  pick.addEventListener('click', e => { if (e.target.tagName !== 'INPUT' && e.target.closest('.chip')) setTimeout(() => { pick.open = false; }); });
  f.addEventListener('change', e => { if (e.target.name === 'color') { byHand = true; showPick(); } });
  f.elements.name.addEventListener('input', e => {
    if (byHand) return;
    const want = personColour(e.target.value.trim(), a.id) ?? (a.color || '');
    f.querySelectorAll('[name=color]').forEach(r => { r.checked = r.value === want; });
    showPick();
  });
  return p;
}
document.addEventListener('click', async e => {
  if (e.target.id !== 'delArea') return;
  const id = S.sel;
  $('#modal').hidden = true;
  if (id && await ask(`Delete area <b>${esc(areaById(id)?.name)}</b>? Its records are kept.`, 'Delete')) { closeArea(); await removeRow('areas', id); }
});

/* ---------- writes ---------- */
function upsertLocal(t, row) {
  const k = pk(t), i = S[t].findIndex(r => r[k] === row[k]);
  if (i >= 0) S[t][i] = { ...S[t][i], ...row }; else S[t].push(row);
}
async function run(p) {
  try {
    const r = await p;
    if (r?.queued) toast('No signal: saved on this phone, it will upload when you are back in signal');
  } catch (e) {
    toast('Could not save: ' + (e.message || e));
    await reload();
    throw e;
  }
}
async function save(t, row, exists = S[t].some(r => r[pk(t)] === row[pk(t)])) {
  upsertLocal(t, row); renderAll();
  await run(exists ? store.update(t, row[pk(t)], row) : store.insert(t, row));
}
async function patch(t, id, p) {
  upsertLocal(t, { [pk(t)]: id, ...p }); renderAll();
  await run(store.update(t, id, p));
}
async function removeRow(t, id) {
  S[t] = S[t].filter(r => r[pk(t)] !== id); renderAll();
  await run(store.remove(t, id));
}

/* ---------- drawing and shape editing ---------- */
// Works like Avenza: a crosshair stays in the middle and the map moves under it. Buttons along the bottom place points.
// T is the shape being worked on. Points are [lng, lat], and rings are kept open (no repeated last point).
const drawPane = map.createPane('drawPane', map.getPane('overlayPane').parentNode);  // rotates with the map
drawPane.style.zIndex = 640;
drawPane.style.pointerEvents = 'none';
const drawSvg = L.svg({ pane: 'drawPane', padding: 1 });
const drawGroup = L.layerGroup().addTo(map), dotGroup = L.layerGroup().addTo(map);
const ORANGE = '#ff7a1a';
const pathOpts = o => ({ renderer: drawSvg, pane: 'drawPane', interactive: false, color: ORANGE, weight: 4, ...o });
const cross = document.createElement('div');
cross.id = 'crosshair'; cross.hidden = true;
cross.innerHTML = '<svg viewBox="0 0 64 64" width="64" height="64" aria-hidden="true"><g fill="none" stroke-linecap="round"><g stroke="#000" stroke-opacity=".55" stroke-width="6"><path d="M32 4v19M32 41v19M4 32h19M41 32h19"/></g><g class="in" stroke-width="3"><path d="M32 4v19M32 41v19M4 32h19M41 32h19"/></g></g><circle class="dot" cx="32" cy="32" r="3"/></svg>';
map.getContainer().append(cross);
const tools = document.createElement('div');
tools.id = 'drawTools'; tools.hidden = true;
$('main').append(tools);
let T = null;

function flushAreas() { if (areasDirty) { areasDirty = false; } renderAreas(); }
const toLL = p => L.latLng(p[1], p[0]);
const toPt = ll => [+ll.lng.toFixed(7), +ll.lat.toFixed(7)];
const px = p => map.latLngToContainerPoint(toLL(p));
const isMulti = g => g.type === 'MultiPolygon';
// The saved shape, with the point being moved (if any) at `moved`.
function toolGeom(moved) {
  const polys = T.polys.map(rings => rings.map(ring => {
    const r = ring.map(p => (T.sel?.p === p && moved ? moved : p));
    return [...r, r[0]];
  }));
  return T.multi ? { type: 'MultiPolygon', coordinates: polys } : { type: 'Polygon', coordinates: polys[0] };
}
const allRings = () => T.polys.flat();
// True if any two edges of a ring cross each other.
function crosses(ring) {
  const side = (a, b, c) => Math.sign((b[0] - a[0]) * (c[1] - a[1]) - (b[1] - a[1]) * (c[0] - a[0]));
  const n = ring.length;
  for (let i = 0; i < n; i++) for (let j = i + 2; j < n; j++) {
    if (i === 0 && j === n - 1) continue;
    const [a, b, c, d] = [ring[i], ring[(i + 1) % n], ring[j], ring[(j + 1) % n]];
    if (side(a, b, c) * side(a, b, d) < 0 && side(c, d, a) * side(c, d, b) < 0) return true;
  }
  return false;
}
// Pulls a spot onto a nearby corner or edge of another area, so neighbours share the same line.
function snap(ll) {
  const at = map.latLngToContainerPoint(ll);
  let best = null;
  const first = T.mode === 'draw' && T.polys[0][0].length > 2 ? T.polys[0][0][0] : null;
  if (first && px(first).distanceTo(at) < 18) return { p: first, kind: 'close' };
  for (const ring of T.others) for (const p of ring) {
    const d = px(p).distanceTo(at);
    if (d < (best?.d ?? 14)) best = { d, p, kind: 'corner' };
  }
  if (best) return best;
  for (const ring of T.others) for (let i = 0; i < ring.length - 1; i++) {
    const a = px(ring[i]), b = px(ring[i + 1]), len = (b.x - a.x) ** 2 + (b.y - a.y) ** 2;
    if (!len) continue;
    const t = Math.max(0, Math.min(1, ((at.x - a.x) * (b.x - a.x) + (at.y - a.y) * (b.y - a.y)) / len));
    const d = Math.hypot(at.x - a.x - t * (b.x - a.x), at.y - a.y - t * (b.y - a.y));
    if (d < (best?.d ?? 9)) best = { d, kind: 'edge', p: toPt(L.latLng(ring[i][1] + t * (ring[i + 1][1] - ring[i][1]), ring[i][0] + t * (ring[i + 1][0] - ring[i][0]))) };
  }
  return best;
}
const aim = ll => { const s = snap(ll); return { p: s?.p || toPt(ll), kind: s?.kind }; };

function startTool(t) {
  map.stop();
  map.invalidateSize({ pan: false });
  map.closePopup();
  map.setBearing?.(0);  // draw with north up
  const shown = [...of('areas')].filter(a => a.id !== t.id && areaLayers.has(a.id));
  T = { sel: null, hist: [], ...t, others: shown.flatMap(a => (isMulti(a.geom) ? a.geom.coordinates.flat() : a.geom.coordinates)) };
  T.crossed = allRings().some(crosses);
  S.sheet = 'min'; renderTop();
  $('main').classList.add('drawing');
  cross.hidden = tools.hidden = false;
  map.doubleClickZoom.disable();  // two quick taps are two points, not a zoom
  drawGroup.clearLayers();
  T.fill = L.polygon([], pathOpts({ weight: 4, fillColor: ORANGE, fillOpacity: 0.28, stroke: t.mode === 'edit' })).addTo(drawGroup);
  T.line = L.polyline([], pathOpts({})).addTo(drawGroup);
  T.hint = L.polyline([], pathOpts({ weight: 3, color: '#fff', dashArray: '6 7' })).addTo(drawGroup);
  T.caught = L.circleMarker([0, 0], pathOpts({ radius: 7, color: '#000', weight: 1, fillColor: '#5dff8f', fillOpacity: 0, opacity: 0 })).addTo(drawGroup);  // exact spot the cross has caught
  redraw();
}
function stopTool() {
  T = null;
  drawGroup.clearLayers(); dotGroup.clearLayers();
  cross.hidden = tools.hidden = true;
  $('main').classList.remove('drawing');
  map.doubleClickZoom.enable();
  hideBar();
}
// Points, half-way points and buttons: redone when the shape changes or the map is zoomed.
function redraw() {
  if (!T) return;
  dotGroup.clearLayers();
  T.mids = [];
  for (const ring of allRings()) {
    const open = T.mode === 'draw';
    ring.forEach((p, i) => {
      if (T.sel?.p !== p) L.circleMarker(toLL(p), pathOpts({ radius: open && i === 0 ? 8 : 6, color: ORANGE, weight: 3, fillColor: '#fff', fillOpacity: 1 })).addTo(dotGroup);
      const q = ring[(i + 1) % ring.length];
      if (open || T.sel || px(p).distanceTo(px(q)) < 56) return;  // no room for a half-way point: zoom in to get one
      const m = [(p[0] + q[0]) / 2, (p[1] + q[1]) / 2];
      T.mids.push({ m, ring, i });
      L.circleMarker(toLL(m), pathOpts({ radius: 4, color: '#fff', weight: 2, fillColor: ORANGE, fillOpacity: 1 })).addTo(dotGroup);
    });
  }
  const n = T.polys[0][0].length, b = [];
  if (T.mode === 'draw') {
    b.push(['Undo', undo, n ? '' : 'off'], ['Add point', () => place(), 'primary'], ['Finish', finishTool, n > 2 ? '' : 'off']);
  } else if (T.sel) {
    b.push(['Put back', undo, ''], ['Delete', deletePoint, T.sel.ring.length > 3 ? '' : 'off'], ['Place here', () => place(), 'primary']);
  } else {
    b.push(['Undo', undo, T.hist.length ? '' : 'off'], [T.saveLabel, finishTool, 'primary']);
  }
  tools.replaceChildren(...b.map(([label, fn, k]) => {
    const btn = document.createElement('button');
    btn.textContent = label; btn.onclick = fn; btn.className = k === 'primary' ? 'primary' : ''; btn.disabled = k === 'off';
    return btn;
  }));
  const hint = T.mode === 'draw'
    ? n === 0 ? (T.total ? 'Outline the whole site first. Move the map to put the cross on a corner, then tap Add point.' : 'Move the map to put the cross on a corner, then tap Add point.')
      : n < 3 ? 'Move to the next corner and tap Add point.' : 'Keep going, or tap Finish.'
    : T.sel ? 'Move the map to where the point should go, then tap Place here.' : 'Tap a white point to move it, or a small orange one to add a corner.';
  showBar(hint, [['Cancel', T.cancel]]);
  $('#editBar span').insertAdjacentHTML('beforeend', '<b id="liveSize"></b>');
  follow();
  fitBar();
}
// Keeps the lines and size in step with the crosshair while the map moves.
function follow() {
  if (!T) return;
  const ring = T.polys[0][0], { p, kind } = aim(map.getCenter()), moving = T.sel && !T.arriving;
  cross.className = (T.mode === 'draw' || T.sel ? '' : 'idle') + (kind && (T.mode === 'draw' || moving) ? ' snap' : '');
  const caught = cross.classList.contains('snap');
  T.caught.setLatLng(toLL(p)).setStyle({ opacity: +caught, fillOpacity: +caught });
  const at = moving ? p : T.sel?.p;
  const g = toolGeom(at);
  T.fill.setLatLngs(T.polys.map(rings => rings.map(r => r.map(q => toLL(T.sel?.p === q ? at : q)))));
  if (T.mode === 'draw') {
    T.line.setLatLngs(ring.map(toLL));
    T.hint.setLatLngs(ring.length ? [ring.at(-1), p, ...(ring.length > 1 ? [ring[0]] : [])].map(toLL) : []);
    const add = tools.querySelector('.primary');
    add.textContent = kind === 'close' ? 'Close shape' : 'Add point';
  }
  const live = $('#liveSize');
  if (live) live.textContent = ring.length > 2 ? 'Size: ' + (T.mode === 'draw' ? num(hectares(g)) + ' ha' : sizeText(g, T.geom)) : '';
}
const snapshot = () => T.hist.push(JSON.stringify(T.polys));
// Adds a point, or puts down the one being moved: at the crosshair, or wherever the map was tapped.
function place(ll = map.getCenter()) {
  const { p, kind } = aim(ll);
  if (T.mode === 'draw') {
    const ring = T.polys[0][0];
    if (kind === 'close') return finishTool();
    if (ring.length && px(ring.at(-1)).distanceTo(px(p)) < 4) return toast('Move the map first, then add the next point');
    snapshot();
    ring.push([...p]);
  } else if (T.sel) {
    const { ring, p: old } = T.sel;
    ring[ring.indexOf(old)] = [...p];
    T.sel = null; T.arriving = false;
  }
  redraw();
}
function undo() {
  if (!T.hist.length) return;
  T.polys = JSON.parse(T.hist.pop());
  T.sel = null; T.arriving = false;
  redraw();
}
function pickUp(ring, p) {
  T.sel = { ring, p };
  // Slide the map until the point is under the crosshair; until then it stays where it is.
  T.arriving = px(p).distanceTo(map.latLngToContainerPoint(map.getCenter())) > 1;
  redraw();
  if (T.arriving) map.panTo(toLL(p), { animate: true, duration: 0.25 });
}
function deletePoint() {
  const { ring, p } = T.sel;
  if (ring.length < 4) return;
  ring.splice(ring.indexOf(p), 1);
  T.sel = null; T.arriving = false;
  redraw();
}
function finishTool() {
  if (!T.crossed && allRings().some(crosses)) return toast('Two edges cross each other. Undo or move a point, then try again.');
  T.done(toolGeom());
}
// Banners and the phone's address bar change the map's height. It has to know, or the crosshair would be off.
new ResizeObserver(() => { map.invalidateSize({ pan: false }); follow(); }).observe(map.getContainer());
map.on('move', follow);
map.on('moveend', () => { if (T?.arriving) { T.arriving = false; follow(); } });
map.on('zoomend', redraw);
map.on('click', e => {
  if (!T) return;
  if (T.mode === 'draw' || T.sel) return place(e.latlng);
  const at = map.latLngToContainerPoint(e.latlng);
  let best = null;
  allRings().forEach(ring => ring.forEach(p => { const d = px(p).distanceTo(at); if (d < (best?.d ?? 24)) best = { d, ring, p }; }));
  T.mids.forEach(({ m, ring, i }) => { const d = px(m).distanceTo(at); if (d < (best?.d ?? 24)) best = { d, ring, m, i }; });
  if (!best) return;
  snapshot();
  if (best.m) { best.p = best.m; best.ring.splice(best.i + 1, 0, best.p); }
  pickUp(best.ring, best.p);
});

function startDraw(asTotal = false, points = []) {
  if (T) return;
  const total = asTotal === true;
  drawing = true;
  startTool({
    mode: 'draw', total, polys: [[points]], multi: false,
    hist: points.map((_, i) => JSON.stringify([[points.slice(0, i)]])),
    cancel: () => { stopTool(); drawing = false; flushAreas(); },
    done: async geom => {
      const kept = T.polys[0][0];
      stopTool();
      // Closing the form without saving goes back to the drawing, so the shape isn't lost.
      if (!await openAreaForm({}, geom, total)) startDraw(total, kept);
    }
  });
}
function startShapeEdit(id) {
  const l = areaLayers.get(id), a = areaById(id);
  if (!l || !a || T) return;
  editing = { id, l };
  l.unbindTooltip();
  l.setStyle({ opacity: 0, fillOpacity: 0 });  // the copy being edited is drawn instead
  const multi = isMulti(a.geom);
  const polys = structuredClone(multi ? a.geom.coordinates : [a.geom.coordinates]);
  polys.flat().forEach(r => { const z = r.at(-1); if (r.length > 1 && r[0][0] === z[0] && r[0][1] === z[1]) r.pop(); });
  startTool({
    mode: 'edit', id, geom: a.geom, multi, polys, saveLabel: isAdmin() ? 'Save shape' : 'Send request',
    cancel: endEdit,
    done: async geom => {
      endEdit();
      if (isAdmin()) await patch('areas', id, { geom, updated_by: S.me.name, updated_at: new Date().toISOString() });
      else {
        const sent = await modal(`<form><h2>Suggest new shape for ${esc(a.name)}</h2><p class="meta">Size: <b>${sizeText(geom, a.geom)}</b></p><label>Note for the admin <input name="note" placeholder="e.g. boundary is actually along the ditch"></label><div class="actions"><button type="button" data-close>Cancel</button><button class="primary">Send request</button></div></form>`,
          fd => save('edit_requests', { id: uuid(), site_id: S.siteId, area_id: id, proposed: { name: a.name, status: a.status, notes: a.notes, geom }, note: String(fd.get('note') || ''), requested_by: S.me.name, status: 'pending', created_by: S.me.id }));
        if (sent) toast('Sent to the site admin to approve');
      }
    }
  });
}
function endEdit() { stopTool(); editing = null; S.sheet = 'half'; renderAll(); }
function showBar(text, buttons) {
  const b = $('#editBar');
  b.innerHTML = `<span>${esc(text)}</span>`;
  buttons.forEach(([label, fn, primary]) => {
    const btn = document.createElement('button');
    btn.textContent = label; if (primary) btn.className = 'primary';
    btn.onclick = fn; b.append(btn);
  });
  b.hidden = false;
  fitBar();
}
// Moves the map's own buttons down so the bar never sits under them.
function fitBar() {
  const b = $('#editBar');
  $('main').classList.toggle('hasbar', !b.hidden);
  $('main').style.setProperty('--bar', b.hidden ? '0px' : b.offsetHeight + 10 + 'px');
}
addEventListener('resize', fitBar);
function hideBar() { $('#editBar').hidden = true; fitBar(); }

/* ---------- requests ---------- */
function showRequest(r) {
  previewGroup.clearLayers();
  if (!r.proposed?.geom) return;
  const l = L.geoJSON(r.proposed.geom, { style: { color: '#00e5ff', weight: 3, dashArray: '8 6', fillOpacity: 0.15 } }).addTo(previewGroup);
  l.bindTooltip(sizeText(r.proposed.geom), { permanent: true, direction: 'center', className: 'area-label' });
  S.sheet = 'min'; renderTop();
  fitB(l.getBounds());
  setTimeout(() => previewGroup.clearLayers(), 15000);
}
async function decide(r, ok) {
  if (ok) {
    const p = { ...r.proposed, updated_by: S.me.name, updated_at: new Date().toISOString() };
    if (r.area_id && areaById(r.area_id)) await patch('areas', r.area_id, p);
    else await save('areas', { id: uuid(), site_id: r.site_id, status: 'todo', ...p });
  }
  await patch('edit_requests', r.id, { status: ok ? 'approved' : 'rejected', decided_at: new Date().toISOString() });
  previewGroup.clearLayers();
}

/* ---------- tracks: import, record ---------- */
async function importTracks(file, extra = {}) {
  const g = await readGeoFile(file);
  if (!g.lines.length) { toast('No tracks found in that file'); return; }
  let rows = g.lines.map((l, i) => ({
    id: uuid(), site_id: S.siteId, name: l.name || file.name.replace(/\.\w+$/, '') + (g.lines.length > 1 ? ' ' + (i + 1) : ''),
    person: S.me.name, track_date: l.date || today(), geom: l.geom, created_by: S.me.id, ...extra
  }));
  const have = new Set(of('tracks').map(t => norm(t.name) + '|' + t.track_date));
  const dupes = rows.filter(r => have.has(norm(r.name) + '|' + r.track_date)).length;
  rows = rows.filter(r => !have.has(norm(r.name) + '|' + r.track_date));
  if (!rows.length) { toast('Those tracks are already on the map'); return; }
  rows.forEach(r => upsertLocal('tracks', r)); renderAll();
  await run(store.insert('tracks', rows));
  if (dupes) toast(`${dupes} track${dupes === 1 ? ' was' : 's were'} already on the map`);
  fitB(L.geoJSON(rows.map(r => r.geom)).getBounds());
  toast(`Added ${rows.length} track${rows.length > 1 ? 's' : ''}`);
}

let rec = null, locWatch = null, meMarker = null, meAcc = null, firstFix = false;
function showMe(p) {
  const ll = [p.coords.latitude, p.coords.longitude];
  if (!meMarker) {
    meAcc = L.circle(ll, { radius: p.coords.accuracy, color: '#2a8cff', weight: 1, fillOpacity: 0.12, interactive: false }).addTo(map);
    meMarker = L.circleMarker(ll, { radius: 8, color: '#fff', weight: 3, fillColor: '#2a8cff', fillOpacity: 1, interactive: false }).addTo(map);
  } else { meMarker.setLatLng(ll); meAcc.setLatLng(ll).setRadius(p.coords.accuracy); }
  if (!firstFix) { firstFix = true; map.setView(ll, Math.max(map.getZoom(), 17)); }
}
function geoErr(e) { toast(e.code === 1 ? 'Location permission is off for this site. Turn it on in your browser settings.' : 'Could not get your location'); }
function toggleLocate() {
  if (!navigator.geolocation) return toast('This browser has no GPS access');
  if (locWatch != null) {
    navigator.geolocation.clearWatch(locWatch); locWatch = null; firstFix = false;
    meMarker?.remove(); meAcc?.remove(); meMarker = meAcc = null;
  } else {
    locWatch = navigator.geolocation.watchPosition(showMe, geoErr, { enableHighAccuracy: true, maximumAge: 5000 });
  }
  $('#locBtn').classList.toggle('on', locWatch != null);
}
async function toggleRecord() {
  if (rec) {
    navigator.geolocation.clearWatch(rec.watch);
    rec.wake?.release?.().catch(() => {});
    const pts = rec.pts;
    rec.line.remove(); rec = null;
    $('#trkBtn').classList.remove('on'); $('#trkBtn span').textContent = 'Track';
    localStorage.removeItem('cm-rec');
    renderSheet();
    if (pts.length < 2) return toast('Track too short to save');
    await saveTrackForm({ type: 'LineString', coordinates: pts });
    return;
  }
  if (!navigator.geolocation) return toast('This browser has no GPS access');
  rec = { pts: [], line: L.polyline([], { color: '#00e5ff', weight: 4 }).addTo(map) };
  try { rec.wake = await navigator.wakeLock?.request('screen'); } catch { /* not supported */ }
  rec.watch = navigator.geolocation.watchPosition(p => {
    showMe(p);
    if (!rec || p.coords.accuracy > 35) return;
    const pt = [+p.coords.longitude.toFixed(7), +p.coords.latitude.toFixed(7)];
    const last = rec.pts.at(-1);
    if (last && dist(last, pt) < 4) return;
    rec.pts.push(pt); rec.line.addLatLng([pt[1], pt[0]]);
    lsSet('cm-rec', { site: S.siteId, pts: rec.pts });
    $('#trkBtn span').textContent = num(lineKm({ type: 'LineString', coordinates: rec.pts })) + ' km';
  }, geoErr, { enableHighAccuracy: true, maximumAge: 0 });
  $('#trkBtn').classList.add('on');
  toast('Recording. Keep this screen open: phones pause GPS when the screen locks.');
  renderSheet();
}
function saveTrackForm(geom) {
  return modal(`<form><h2>Save track</h2><p class="meta">${num(lineKm(geom))} km</p>
    <label>Name <input name="name" required value="${esc('Walk ' + fmtShort(today()))}"></label>
    <div class="row"><label>Who <input name="person" list="dlPeople" value="${esc(S.me.name)}"></label><label>Date <input type="date" name="track_date" value="${today()}"></label></div>
    <div class="actions"><button type="button" data-close>Discard</button><button class="primary">Save</button></div></form>`,
  fd => save('tracks', { id: uuid(), site_id: S.siteId, name: fd.get('name'), person: fd.get('person'), track_date: fd.get('track_date'), geom, created_by: S.me.id }), false);
}

/* ---------- offline map download ---------- */
async function cacheView() {
  if (!('caches' in self)) return toast('This browser cannot store maps offline');
  const b = map.getBounds(), z0 = Math.max(13, Math.round(map.getZoom()) - 2), z1 = 19;
  const urls = [];
  for (let z = z0; z <= z1; z++) {
    const n = 2 ** z;
    const tx = lng => Math.floor((lng + 180) / 360 * n);
    const ty = lat => Math.floor((1 - Math.log(Math.tan(rad(lat)) + 1 / Math.cos(rad(lat))) / Math.PI) / 2 * n);
    for (let x = tx(b.getWest()); x <= tx(b.getEast()); x++)
      for (let y = ty(b.getNorth()); y <= ty(b.getSouth()); y++) urls.push(SAT.replace('{z}', z).replace('{x}', x).replace('{y}', y));
  }
  if (urls.length > 3000) return toast(`That is ${urls.length} map tiles. Zoom in closer to the site first.`);
  if (!await ask(`Save satellite imagery for this view (${urls.length} tiles) so it works with no signal?`, 'Save map')) return;
  const cache = await caches.open('cm-tiles-v1');
  let done = 0, fail = 0;
  const work = urls.slice();
  await Promise.all(Array.from({ length: 6 }, async () => {
    while (work.length) {
      const u = work.pop();
      try { if (!await cache.match(u)) await cache.put(u, await fetch(u, { mode: 'no-cors' })); } catch { fail++; }
      done++;
      if (done % 20 === 0) toast(`Saving map… ${Math.round(done / urls.length * 100)}%`, 60000);
    }
  }));
  toast(fail ? `Saved, but ${fail} tiles failed` : 'Map saved for offline use');
}

/* ---------- layers panel ---------- */
const cap = s => s.replace(/\b\w/g, c => c.toUpperCase());
function layersHTML() {
  const h = hiddenLayers(), admin = isAdmin();
  const hiddenTr = new Set(lsGet('cm-hidden-tracks') || []);
  const groups = new Map();
  areasOf().forEach(a => { const g = groupOf(a); if (!groups.has(g)) groups.set(g, []); groups.get(g).push(a); });
  const sorted = [...groups].sort((a, b) => a[0].localeCompare(b[0]));
  const done = areasOf().filter(a => a.status === 'done').length, tr = of('tracks'), tot = totalOf();
  const row = (key, label, sw, info, del) => `<li><label><input type="checkbox" data-layer="${esc(key)}" ${h.has(key) ? '' : 'checked'}><i style="background:${sw}"></i><b>${esc(label)}</b><span>${info}</span></label>${del && admin ? `<button type="button" class="mini" data-del-layer="${esc(key)}">Delete</button>` : ''}</li>`;
  const pickAreas = as => `<li class="sub"><details><summary>Pick individual areas</summary><ul class="layers">${as.slice().sort((x, y) => x.name.localeCompare(y.name, 'en', { numeric: true })).map(a => `<li><label><input type="checkbox" data-layer="a:${esc(a.id)}" ${h.has('a:' + a.id) ? '' : 'checked'}><i style="background:${swatch(a)}"></i><b>${esc(a.name)}</b></label></li>`).join('')}</ul></details></li>`;
  const pickTracks = tr.length ? `<li class="sub"><details><summary>Pick individual tracks</summary><ul class="layers">${tr.map(t => `<li><label><input type="checkbox" data-track="${esc(t.id)}" ${hiddenTr.has(t.id) ? '' : 'checked'}><i style="background:#00e5ff"></i><b>${esc(t.name || 'Track')}</b><span>${esc(t.person || '')}</span></label></li>`).join('')}</ul></details></li>` : '';
  return `<h2>Layers</h2><p class="meta">Untick to hide on this phone. Hiding doesn't change anything for anyone else.</p>
    <h3>Areas by person</h3><ul class="layers">${sorted.map(([g, as]) => row('g:' + g, cap(g), swatch(as[0]), `${as.length} area${as.length === 1 ? '' : 's'} · ${num(as.reduce((s, a) => s + hectares(a.geom), 0))} ha`, true) + pickAreas(as)).join('') || '<li class="empty">No areas yet.</li>'}</ul>
    <h3>Other</h3><ul class="layers">
      ${row('done', 'Completed areas ✓', 'repeating-linear-gradient(45deg,#888 0 3px,transparent 3px 6px)', `${done}`, false)}
      ${tot ? row('total', 'Site boundary (total area)', '#ffd34d', `${num(hectares(tot.geom))} ha`, false) : ''}
      ${row('labels', 'Area names on the map', '#ffffff', '', false)}
      ${row('tracks', 'Tracks and rides', '#00e5ff', `${tr.length}`, true)}
      ${pickTracks}
    </ul>
    <div class="actions"><button type="button" class="ghost" data-layers-all>Show all</button><button type="button" class="primary" data-close>Done</button></div>`;
}
function openLayers() {
  modal(`<div class="layerspanel">${layersHTML()}</div>`);
  const card = $('#modalCard .layerspanel');  // fresh element each time, so listeners never pile up
  const redraw = () => { card.innerHTML = layersHTML(); card.querySelectorAll('[data-close]').forEach(b => b.addEventListener('click', () => { $('#modal').hidden = true; })); };
  card.addEventListener('change', e => {
    const tid = e.target.dataset.track;
    if (tid) { const t = new Set(lsGet('cm-hidden-tracks') || []); e.target.checked ? t.delete(tid) : t.add(tid); lsSet('cm-hidden-tracks', [...t]); renderTracks(); return; }
    const k = e.target.dataset.layer; if (!k) return;
    const h = hiddenLayers();
    e.target.checked ? h.delete(k) : h.add(k);
    lsSet(hiddenKey(), [...h]);
    renderAreas(); renderTracks();
  });
  card.addEventListener('click', async e => {
    if (e.target.closest('[data-layers-all]')) { lsSet(hiddenKey(), []); lsSet('cm-hidden-tracks', []); renderAll(); redraw(); return; }
    const k = e.target.closest('[data-del-layer]')?.dataset.delLayer; if (!k) return;
    const items = k === 'tracks' ? of('tracks') : areasOf().filter(a => 'g:' + groupOf(a) === k);
    const what = k === 'tracks' ? `all <b>${items.length}</b> tracks and rides` : `<b>${cap(k.slice(2))}</b>: ${items.length} area${items.length === 1 ? '' : 's'} (${items.map(a => esc(a.name)).join(', ')})`;
    $('#modal').hidden = true;
    if (!await ask(`Delete ${what} for everyone? Work records are kept, but the shapes can't be brought back except by importing them again.`, 'Delete')) return openLayers();
    for (const it of items) await removeRow(k === 'tracks' ? 'tracks' : 'areas', it.id);
    toast(`Deleted ${items.length}`);
    openLayers();
  });
}

/* ---------- menu ---------- */
function quickLayers() {
  const h = hiddenLayers();
  const people = new Map();  // each person's name and colour
  areasOf().forEach(a => { const g = groupOf(a); if (!people.has(g)) people.set(g, swatch(a)); });
  const box = (key, label, bg) => `<label><input type="checkbox" data-layer="${esc(key)}" ${h.has(key) ? '' : 'checked'}>${bg ? `<i style="background:${esc(bg)}"></i>` : ''}<span>${esc(label)}</span></label>`;
  return `<h4>Show on my map</h4>
    ${people.size ? `<div class="quick">${[...people].sort((a, b) => a[0].localeCompare(b[0])).map(([g, bg]) => box('g:' + g, cap(g), bg)).join('')}</div>` : ''}
    <div class="quick">${box('done', 'Completed')}${box('tracks', 'Tracks')}${totalOf() ? box('total', 'Boundary') : ''}${box('labels', 'Names')}</div>`;
}
async function openMenu() {
  const sites = S.sites.slice().sort((a, b) => a.name.localeCompare(b.name));
  const admin = isAdmin();
  const html = `<form><h2>Menu</h2>
    <h3>Site</h3><div class="chips">${sites.map(s => `<button type="button" class="chipbtn ${s.id === S.siteId ? 'on' : ''}" data-site="${esc(s.id)}">${esc(s.name)}</button>`).join('')}</div>
    ${admin ? '<button type="button" class="ghost" data-m="new-site">Add a site here</button>' : ''}
    <h3>Map</h3>
    ${quickLayers()}
    <button type="button" class="ghost" data-m="layers">Layers: show, hide or delete</button>
    <button type="button" class="ghost" data-m="offline">Save this view for offline</button>
    ${admin ? '<button type="button" class="ghost" data-m="import-areas">Import areas from Avenza (KML / KMZ / GPX)</button>' : ''}
    ${admin ? `<h3>Records</h3>
    <button type="button" class="ghost" data-m="import-sheet">Import old records from the spreadsheet (CSV)</button>
    <button type="button" class="ghost" data-m="export">Export records (CSV)</button>` : ''}
    <h3>Crew</h3>
    <ul class="crew">${S.members.slice().sort((a, b) => a.name.localeCompare(b.name)).map(m => `<li><div><b>${esc(m.name)}</b><span>${m.role}${S.members.some(x => x !== m && norm(x.name) === norm(m.name)) && m.joined_at ? ' · joined ' + fmtShort(m.joined_at.slice(0, 10)) : ''}</span></div>${admin && m.user_id !== S.me.id ? `<button type="button" class="mini" data-role="${esc(m.user_id)}">${m.role === 'admin' ? 'Make crew' : 'Make admin'}</button><button type="button" class="mini" data-kick="${esc(m.user_id)}">Remove</button>` : ''}</li>`).join('')}</ul>
    ${admin ? '<button type="button" class="ghost" data-m="crew-link">Make a crew link</button>' : ''}
    <button type="button" class="ghost" data-m="rename">Change my name (${esc(S.me.name)})</button>
    <a class="ghost btnlink" href="help.html" target="_blank" rel="noopener">Quick start guide</a>
    <button type="button" class="ghost" data-m="signout">${store.demo ? 'Reset demo' : 'Sign out on this phone'}</button>
    <div class="actions"><button type="button" data-close>Close</button></div></form>`;
  const p = modal(html);
  const card = $('#modalCard form');  // fresh element each time, so listeners never pile up
  card.addEventListener('change', e => {
    const k = e.target.dataset.layer; if (!k) return;
    const h = hiddenLayers(); e.target.checked ? h.delete(k) : h.add(k);
    lsSet(hiddenKey(), [...h]); renderAreas(); renderTracks();
  });
  card.addEventListener('click', async e => {
    const t = e.target.closest('button'); if (!t) return;
    if (t.dataset.site) { $('#modal').hidden = true; setSite(t.dataset.site, true); }
    if (t.dataset.role) { const m = S.members.find(x => x.user_id === t.dataset.role); await patch('members', m.user_id, { role: m.role === 'admin' ? 'crew' : 'admin' }); $('#modal').hidden = true; openMenu(); }
    if (t.dataset.kick) { await removeMember(S.members.find(x => x.user_id === t.dataset.kick)); openMenu(); return; }
    const act = t.dataset.m; if (!act) return;
    $('#modal').hidden = true;
    ({
      'new-site': newSite, offline: cacheView, 'import-areas': () => importAreas(null), 'import-sheet': importSheet, export: exportCSV,
      rename: renameMe, signout: signOut, layers: openLayers, 'crew-link': makeCrewLink
    })[act]?.();
  });
  return p;
}
// Takes someone off the crew. Areas always stay; their own tracks and waiting requests only go if ticked.
function removeMember(m) {
  if (!m || !isAdmin()) return;
  const mine = x => x.created_by === m.user_id;
  const tracks = S.tracks.filter(mine), reqs = S.edit_requests.filter(x => mine(x) && x.status === 'pending');
  const box = (name, n, one) => n ? `<label class="inline"><input type="checkbox" name="${name}" style="width:24px;height:24px;margin:0"> Also delete their ${n} ${one}${n === 1 ? '' : 's'}</label>` : '';
  return modal(`<form><h2>Remove ${esc(m.name)}?</h2>
    <p>They will be signed out and won't see the map any more. Every area on the map stays, including any they drew, and so do work records.</p>
    ${box('tracks', tracks.length, 'track')}${box('reqs', reqs.length, 'waiting request')}
    <p class="meta">They can join again if they still have the crew link. To stop that, change the crew code.</p>
    <div class="actions"><button type="button" data-close>Cancel</button><button class="primary">Remove</button></div></form>`, async fd => {
    if (!navigator.onLine) { toast('You need signal to remove someone'); return false; }
    if (fd.get('tracks')) for (const x of tracks) await removeRow('tracks', x.id);
    if (fd.get('reqs')) for (const x of reqs) await removeRow('edit_requests', x.id);
    await removeRow('members', m.user_id);
    // The server ignores a delete it doesn't allow without saying so, so look again.
    S.members = await store.list('members');
    if (S.members.some(x => x.user_id === m.user_id)) throw new Error(`Could not remove ${m.name}. Check your signal and try again.`);
    toast(`${m.name} removed`);
  });
}
// The app can't read the codes, so the admin types the crew code here. It only goes into the link.
async function makeCrewLink() {
  let link = '';
  await modal(`<form><h2>Make a crew link</h2><p class="meta">Anyone who opens this link can join as crew by typing just their name.</p>
    <label>Crew code <input name="code" required autocomplete="off" autocapitalize="off" spellcheck="false"></label>
    <p class="rec-note"><b>Use the crew code, not the admin code.</b> A link made with the admin code would make everyone an admin.</p>
    <div class="actions"><button type="button" data-close>Cancel</button><button class="primary">Make link</button></div></form>`,
  fd => { link = crewLink(String(fd.get('code')).trim()); });
  if (!link) return;
  const p = modal(`<form><h2>Your crew link</h2><p class="meta">Send this to the crew only, not anywhere public. Try it yourself first in a private window. If you change the crew code, this link stops working and you'll need to make a new one.</p>
    <label>Link <input name="link" readonly value="${esc(link)}"></label>
    <div class="actions">${navigator.share ? '<button type="button" class="ghost" id="shareLink">Share</button>' : ''}<button class="primary">Copy link</button></div></form>`,
  async () => {
    try { await navigator.clipboard.writeText(link); toast('Crew link copied'); }
    catch { $('#modalCard [name=link]').select(); toast('Press and hold the link to copy it'); return false; }
  });
  $('#shareLink')?.addEventListener('click', () => navigator.share({ title: C.appName, url: link }).catch(() => {}));
  return p;
}
function newSite() {
  return modal(`<form><h2>Add a site</h2><p class="meta">The map opens here for this site. Move the map first if needed.</p><label>Site name <input name="name" required></label><div class="actions"><button type="button" data-close>Cancel</button><button class="primary">Add</button></div></form>`, async fd => {
    const c = map.getCenter();
    const s = { id: uuid(), name: String(fd.get('name')).trim(), center_lat: c.lat, center_lng: c.lng, zoom: Math.round(map.getZoom()) };
    await save('sites', s);
    setSite(s.id);
    if (isAdmin()) setTimeout(() => startDraw(true), 100);  // every site starts with its total area
  });
}
function renameMe() {
  return modal(`<form><h2>Your name</h2><label>Name <input name="name" required value="${esc(S.me.name)}"></label><div class="actions"><button type="button" data-close>Cancel</button><button class="primary">Save</button></div></form>`, async fd => {
    const name = String(fd.get('name')).trim();
    await patch('members', S.me.id, { name });
    S.me.name = name; renderTop();
  });
}
async function signOut() {
  if (!await ask(store.demo ? 'Clear all demo data and start again?' : 'Sign out on this phone? You will need the crew link or a code to get back in.', store.demo ? 'Reset' : 'Sign out')) return;
  await store.signOut(); localStorage.removeItem('cm-demo-seeded'); location.reload();
}
// Avenza names like "North 2  complete (0.01 area at top still left" -> name, status, note
function areaRows(polys, siteId) {
  const n0 = S.areas.filter(a => a.site_id === siteId).length;
  return polys.map((p, i) => {
    let name = p.name || `area ${n0 + i + 1}`, notes = '', status = 'todo';
    const paren = name.match(/\s*\((.*?)\)?\s*$/);
    if (paren) { notes = paren[1].trim(); name = name.slice(0, paren.index); }
    if (/\bcomplete[d]?\b/i.test(name)) { status = 'done'; name = name.replace(/\s*\bcomplete[d]?\b\s*/i, ' '); }
    name = name.replace(/\s+/g, ' ').trim();
    const boundary = /^(site )?(total( area)?|boundary)$/i.test(name) && !S.areas.some(a => a.site_id === siteId && isTotal(a));
    return { id: uuid(), site_id: siteId, name, status, color: p.color || null, notes, geom: p.geom, updated_by: S.me.name, updated_at: new Date().toISOString(), ...(boundary ? { is_total: true } : {}) };
  });
}
async function importAreas(file) {
  const f = file || await pickFile('.kml,.kmz,.gpx,.geojson,.json');
  if (!f) return;
  try {
    const g = await readGeoFile(f);
    if (!g.polygons.length && !g.lines.length) return toast('No shapes found in that file');
    const existing = new Set(of('areas').map(a => norm(a.name)));
    const cleaned = areaRows(g.polygons, S.siteId);  // "North 1 complete" -> "North 1", so re-imports match
    const freshRows = cleaned.filter((r, i) => !g.polygons[i].name || !existing.has(norm(r.name)));
    const fresh = freshRows;
    const ok = await ask(`Found <b>${g.polygons.length}</b> area${g.polygons.length === 1 ? '' : 's'}${g.polygons.length - fresh.length ? ` (${g.polygons.length - fresh.length} already on the map, skipped)` : ''} and <b>${g.lines.length}</b> line${g.lines.length === 1 ? '' : 's'}/track${g.lines.length === 1 ? '' : 's'} in ${esc(f.name)}. Add them to <b>${esc(site().name)}</b>?${g.points.length ? `<br><small>${g.points.length} pin${g.points.length === 1 ? '' : 's'} will be left out: pins aren't supported yet.</small>` : ''}`, 'Import');
    if (!ok) return;
    const rows = freshRows;
    if (rows.length) { rows.forEach(r => upsertLocal('areas', r)); renderAll(); await run(store.insert('areas', rows)); }
    if (g.lines.length) await importTracks(f);
    fitSite();
    toast(`Imported ${rows.length} areas${g.lines.length ? ` and ${g.lines.length} lines/tracks` : ''}`);
  } catch (e) { toast(e.message); }
}
async function importSheet() {
  const f = await pickFile('.csv,text/csv');
  if (!f) return;
  const recs = sheetToRecords(await f.text(), S.siteId);
  if (!recs.length) return toast('No records found. Export one tab of the sheet as CSV and try again.');
  const key = r => [r.work_date, norm(r.person), norm(r.area_label)].join('|');
  const have = new Set(of('records').map(key));
  const fresh = recs.filter(r => !have.has(key(r)));
  const dates = recs.map(r => r.work_date).sort();
  if (!await ask(`Found <b>${recs.length}</b> records from ${fmtShort(dates[0])} to ${fmtShort(dates.at(-1))}. ${recs.length - fresh.length ? `${recs.length - fresh.length} are already here. ` : ''}Import <b>${fresh.length}</b> into <b>${esc(site().name)}</b>?<br><small>Check the dates look right: the sheet has no year, so the most recent past year is assumed.</small>`, 'Import')) return;
  await bulkRecords(fresh);
  toast(`Imported ${fresh.length} records`);
}
async function bulkRecords(rows) {
  rows.forEach(r => upsertLocal('records', r)); renderAll();
  await run(store.insert('records', rows));
}
function exportCSV() {
  const recs = of('records').slice().sort((a, b) => a.work_date.localeCompare(b.work_date));
  const q = v => /[",\n]/.test(String(v ?? '')) ? `"${String(v).replace(/"/g, '""')}"` : String(v ?? '');
  const lines = [['date', 'person', 'area', 'hours', 'tools', 'comments'].join(','), ...recs.map(r => [r.work_date, r.person, r.area_label, r.hours, r.tools, r.comments].map(q).join(','))];
  const a = document.createElement('a');
  a.href = URL.createObjectURL(new Blob([lines.join('\n')], { type: 'text/csv' }));
  a.download = `${(site()?.name || 'site').toLowerCase().replace(/\s+/g, '-')}-records-${today()}.csv`;
  a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 2000);
}

/* ---------- events ---------- */
const ACTIONS = {
  tab: id => { S.tab = id; renderSheet(); },
  'sel-area': id => { select(id); const l = areaLayers.get(id); if (l) fitB(l.getBounds()); },
  'close-area': closeArea,
  'add-record': () => openRecordForm({ area_ids: S.sel ? [S.sel] : [] }),
  'edit-record': id => openRecordForm(S.records.find(r => r.id === id)),
  'edit-area': id => openAreaForm(areaById(id)),
  'edit-shape': id => startShapeEdit(id),
  draw: () => startDraw(),
  'import-areas': () => importAreas(null),
  'export-csv': () => exportCSV(),
  'track-upload': async () => { const f = await pickFile('.gpx,.kml,.kmz,.geojson,.json'); if (f) importTracks(f).catch(e => toast(e.message)); },
  'rec-track': () => toggleRecord(),
  'track-zoom': id => { const t = S.tracks.find(x => x.id === id); if (t) { S.sheet = 'min'; renderTop(); fitB(L.geoJSON(t.geom).getBounds()); } },
  'track-del': async id => { if (await ask('Delete this track?', 'Delete')) removeRow('tracks', id); },
  'draw-total': () => startDraw(true),
  'make-total': async id => {
    S.sel = null;
    for (const o of of('areas').filter(x => isTotal(x) && x.id !== id)) await patch('areas', o.id, { is_total: false });
    await patch('areas', id, { is_total: true, updated_by: S.me.name, updated_at: new Date().toISOString() });
    toast('Now the site boundary (total area)');
  },
  'unset-total': async id => { if (await ask('Stop using this as the site boundary? It becomes a normal area.', 'Yes')) await patch('areas', id, { is_total: false }); },
  'edit-total': id => startShapeEdit(id),
  'hide-area': id => {
    const h = hiddenLayers(), k = 'a:' + id;
    if (h.has(k)) h.delete(k); else { h.add(k); closeArea(); }
    lsSet(hiddenKey(), [...h]); renderAll();
  },
  'del-area': async id => {
    if (await ask(`Delete area <b>${esc(areaById(id)?.name)}</b> for everyone? Its records are kept.`, 'Delete')) { S.sel = null; await removeRow('areas', id); }
  },
  'track-hide': id => { const h = new Set(lsGet('cm-hidden-tracks') || []); h.add(id); lsSet('cm-hidden-tracks', [...h]); map.closePopup(); renderTracks(); },
  'req-show': id => showRequest(S.edit_requests.find(r => r.id === id)),
  'req-approve': id => decide(S.edit_requests.find(r => r.id === id), true),
  'req-reject': id => decide(S.edit_requests.find(r => r.id === id), false),
  // Only answered requests can be deleted, so a waiting one is never lost by accident.
  'req-del': async id => { if (await ask('Delete this request from the history? The map stays as it is.', 'Delete')) await removeRow('edit_requests', id); },
  'req-clear': async () => {
    const ids = of('edit_requests').filter(r => r.status !== 'pending').map(r => r.id);
    if (!await ask(`Delete <b>${ids.length}</b> answered request${ids.length === 1 ? '' : 's'} on this site for everyone? This can't be undone. The map stays as it is, and requests still waiting are kept.`, 'Delete')) return;
    for (const id of ids) await removeRow('edit_requests', id);
    toast('Request history cleared');
  }
};
document.addEventListener('click', e => {
  const el = e.target.closest('[data-act]');
  if (!el || el.tagName === 'SELECT' || el.type === 'checkbox') return;
  ACTIONS[el.dataset.act]?.(el.dataset.id, el);
});
document.addEventListener('change', e => {
  const el = e.target;
  if (el.dataset?.act === 'set-status') patch('areas', el.dataset.id, { status: el.value, updated_by: S.me.name, updated_at: new Date().toISOString() });
  if (el.dataset?.act === 'track-toggle') {
    const h = new Set(lsGet('cm-hidden-tracks') || []);
    el.checked ? h.delete(el.dataset.id) : h.add(el.dataset.id);
    lsSet('cm-hidden-tracks', [...h]); renderTracks();
  }
  if (el.id === 'fPerson') { S.person = el.value; renderSheet(); }
});
document.addEventListener('input', e => {
  if (e.target.id === 'fQ') {
    S.q = e.target.value;
    clearTimeout(ACTIONS.qh);
    ACTIONS.qh = setTimeout(() => { renderSheet(); const i = $('#fQ'); i.focus(); i.setSelectionRange(i.value.length, i.value.length); }, 250);
  }
});
// The grey bar: tap to open or close the panel, or drag it and it stays where you let go.
{
  const h = $('#handle'), sh = $('#sheet'), head = $('.sheethead');
  // Height when minimised: the bar plus the gap phones keep for their own swipe bar.
  const minH = () => head.offsetHeight + parseFloat(getComputedStyle(sh).paddingBottom) + 16;
  const room = () => sh.parentElement.clientHeight;
  const setSheet = s => { S.sheet = s; S.peek = false; renderTop(); };
  let drag = null, dragged = false;
  // While dragging, the panel is laid out once at full height and only slid up and down, which keeps it smooth.
  const slide = () => { sh.style.transform = `translateY(${drag.max - drag.now}px)`; sh.classList.toggle('tall', isTall(drag.now)); };
  h.addEventListener('pointerdown', e => {
    if (e.button || !e.isPrimary) return;
    if (drag) finish();  // the last drag was cut off by the phone
    dragged = false;
    drag = { id: e.pointerId, y: e.clientY, from: sh.offsetHeight, now: sh.offsetHeight, min: minH(), max: room() - 20 };
    h.setPointerCapture(e.pointerId);
  });
  h.addEventListener('pointermove', e => {
    if (drag?.id !== e.pointerId) return;
    if (!dragged) {
      if (Math.abs(e.clientY - drag.y) < 6) return;
      dragged = S.dragging = true;
      drag.y += Math.sign(e.clientY - drag.y) * 6;  // take off those first few pixels, so it doesn't jump
      sh.className = 'dragging';
      sh.style.height = drag.max + 'px';
    }
    drag.now = Math.max(drag.min, Math.min(drag.max, drag.from + drag.y - e.clientY));
    slide();
  });
  const finish = () => {
    const { now, min } = drag;
    drag = null;
    if (!dragged) return;
    // Fix it at the height it was let go, without animating.
    S.dragging = false;
    sh.style.transform = '';
    sh.style.height = now + 'px';
    sh.offsetHeight;
    if (now < min + 50) setSheet('min');  // too small to show anything, so tuck it away
    else { S.height = now; setSheet('free'); }
    sh.style.height = '';
  };
  const end = e => { if (drag?.id === e.pointerId) finish(); };
  ['pointerup', 'pointercancel', 'lostpointercapture'].forEach(t => h.addEventListener(t, end));
  // Some phones ignore touch-action in the styles and try to scroll the page instead, which cuts the drag off.
  h.addEventListener('touchmove', e => { if (e.cancelable) e.preventDefault(); }, { passive: false });
  h.addEventListener('click', () => {
    if (dragged) { dragged = false; return; }
    setSheet(S.sheet !== 'min' ? 'min' : S.height ? 'free' : 'half');  // opens at the height it was last left
  });
}
$('#siteBtn').addEventListener('click', openMenu);
$('#menuBtn').addEventListener('click', openMenu);
$('#locBtn').addEventListener('click', toggleLocate);
$('#trkBtn').addEventListener('click', toggleRecord);
$('#drawBtn').addEventListener('click', startDraw);
$('#layersBtn').addEventListener('click', openLayers);
// Drop a KML / KMZ / GPX / GeoJSON file onto the map to import it.
map.getContainer().addEventListener('dragover', e => e.preventDefault());
map.getContainer().addEventListener('drop', e => {
  e.preventDefault();
  const f = e.dataTransfer?.files?.[0];
  if (!f || !S.me) return;
  if (isAdmin()) importAreas(f); else importTracks(f).catch(err => toast(err.message));
});
addEventListener('keydown', e => { if (e.key === 'Escape' && !$('#modal').hidden) $('#modalCard [data-close]')?.click(); });

/* ---------- live data ---------- */
function onChange(t, type, row) {
  if (!S[t] || !row) return;
  // An admin removed this person: clear the map off this phone and go back to the join screen.
  if (t === 'members' && type === 'DELETE' && S.me && row.user_id === S.me.id) { store.signOut().finally(() => location.reload()); return; }
  if (type === 'DELETE') S[t] = S[t].filter(r => r[pk(t)] !== row[pk(t)]);
  else upsertLocal(t, row);
  if (t === 'members' && row.user_id === S.me?.id && type !== 'DELETE') { S.me.role = row.role; S.me.name = row.name; }
  clearTimeout(onChange.h); onChange.h = setTimeout(renderAll, 80);
}
async function reload() {
  const lists = await Promise.all(TABLES.map(t => store.list(t)));
  TABLES.forEach((t, i) => { S[t] = lists[i]; });
  const m = S.members.find(x => x.user_id === S.me?.id);
  if (m) { S.me.role = m.role; S.me.name = m.name; }
  else if (!S.members.length && navigator.onLine && !await store.me()) { location.reload(); return; }  // removed while the app was closed
  if (!site()) S.siteId = (S.sites.find(s => s.id === lsGet('cm-site')) || S.sites[0])?.id || null;
  renderAll();
}
function setSite(id, fit) {
  S.siteId = id; S.sel = null; lsSet('cm-site', id);
  renderAll();
  if (fit) fitSite();
}
function setSync(s) {
  const el = $('#sync');
  const [k, v] = s.split(':');
  el.className = 'sync ' + k;
  el.textContent = { live: 'Live', offline: 'Offline', queued: `${v} to upload`, connecting: 'Connecting', demo: 'Demo', error: 'Sync issue' }[k] || s;
  if (k === 'error') toast('A queued change was refused by the server: ' + s.slice(6), 8000);
}

// A crew link ends in #join=<crew code>. That part of an address stays on the phone: it isn't sent to the web host.
const codeIn = text => {
  const m = /#join=([^&\s]+)/.exec(text);
  if (!m) return '';
  try { return decodeURIComponent(m[1]); } catch { return ''; }
};
const crewLink = code => location.origin + location.pathname.replace(/index\.html$/, '') + '#join=' + encodeURIComponent(code);
function join() {
  return new Promise(ok => {
    const j = $('#join'), codeBox = $('#joinCode'), codeLabel = codeBox.closest('label');
    const iosTab = navigator.standalone === false;  // Safari on iPhone or iPad, not opened from the home screen
    j.hidden = false;
    // With a crew link only a name is needed. The code box stays one tap away, for admins.
    const other = document.createElement('button');
    other.type = 'button'; other.id = 'joinOther'; other.textContent = 'I have a code to type in';
    $('#joinForm button').after(other);
    let linkCode = '';
    const showCode = on => { codeLabel.hidden = !on; codeBox.required = on; other.hidden = on || store.demo; };
    const readLink = () => { linkCode = codeIn(location.hash); showCode(!store.demo && !linkCode); };
    other.addEventListener('click', () => { linkCode = ''; $('#joinErr').textContent = ''; showCode(true); codeBox.focus(); });
    readLink();
    addEventListener('hashchange', () => { if (!j.hidden) readLink(); });
    if (iosTab && !store.demo) {
      // The home screen app on iPhone doesn't share its sign-in with Safari. Without the manifest,
      // the icon keeps this exact address, so it opens with the crew link still in place.
      if (linkCode) document.querySelector('link[rel=manifest]')?.remove();
      $('#joinErr').insertAdjacentHTML('beforebegin', '<p class="iostip"><b>On iPhone, do this first:</b> tap the Share button, then <b>Add to Home Screen</b>. Open Site map from there and join. If you join here instead, the home screen app will ask you again.</p>');
    }
    $('#joinForm').onsubmit = async e => {
      e.preventDefault();
      const btn = $('#joinForm button'); btn.disabled = true;
      $('#joinErr').textContent = '';
      const typed = codeBox.value.trim();
      try {
        const me = await store.join($('#joinName').value.trim(), linkCode || codeIn(typed) || typed);  // a whole crew link pasted in the box works too
        if (!me) throw new Error('Could not join');
        if (!iosTab) history.replaceState(null, '', location.pathname + location.search);  // tidy the code out of the address
        j.hidden = true; ok(me);
      } catch (err) {
        $('#joinErr').textContent = !/code/i.test(err.message) ? err.message : linkCode ? 'This crew link has stopped working. Ask for a new one.' : 'That code is not right. Capitals and spaces count.';
      } finally { btn.disabled = false; }
    };
  });
}

async function boot() {
  try { store = await createStore(C); }
  catch (e) { $('#loading').textContent = 'Could not start: ' + e.message + '. Check your signal and reload.'; return; }
  $('#loading').hidden = true;
  document.title = C.appName;
  $('#demoBanner').hidden = !store.demo;
  store.onStatus(setSync);
  S.me = await store.me() || await join();
  store.subscribe(onChange);
  await reload();
  
  // Demo: the Dalarwen map from an Avenza export (also for people who opened the earlier demo).
  const dal = S.sites.find(s => norm(s.name) === 'dalarwen');
  if (store.demo && !lsGet('cm-demo-kml') && dal) {
    lsSet('cm-demo-kml', true);
    try {
      const g = parseGeo(await (await fetch('samples/dalarwen.kml')).text());
      if (!S.areas.some(a => a.site_id === dal.id)) {
        const areas = areaRows(g.polygons, dal.id);
        areas.forEach(a => { if (norm(a.name) === 'area2') { a.is_total = true; a.name = 'Total area'; a.color = null; a.status = 'todo'; } });  // Area 2 = the whole site, 4.63 ha
        const tracks = g.lines.map(l => ({ id: uuid(), site_id: dal.id, name: l.name || 'Track', person: '', track_date: l.date || null, geom: l.geom, created_by: S.me.id }));
        areas.forEach(r => upsertLocal('areas', r)); tracks.forEach(r => upsertLocal('tracks', r));
        await store.insert('areas', areas); await store.insert('tracks', tracks);
        // Hide the Avenza tracks at first so the areas are easy to read; tick them on in the Tracks tab.
        lsSet('cm-hidden-tracks', [...(lsGet('cm-hidden-tracks') || []), ...tracks.map(t => t.id)]);
      }
      S.siteId = dal.id; lsSet('cm-site', dal.id); renderAll();
    } catch { /* sample missing */ }
  }
  fitSite();
  const saved = lsGet('cm-rec');
  if (saved?.pts?.length > 1) {
    localStorage.removeItem('cm-rec');
    if (await ask('A track you were recording was not saved. Save it now?', 'Save track')) saveTrackForm({ type: 'LineString', coordinates: saved.pts });
  }
  addEventListener('online', reload);
  document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'visible') { store.flush(); reload(); } });
  document.body.insertAdjacentHTML('beforeend', `<datalist id="dlTools">${C.tools.map(t => `<option value="${esc(t)}">`).join('')}</datalist>`);
  const dl = () => { $('#dlPeople').innerHTML = peopleList().map(p => `<option value="${esc(p)}">`).join(''); };
  dl(); setInterval(dl, 10000);
}

if ('serviceWorker' in navigator && location.protocol !== 'file:') navigator.serviceWorker.register('sw.js').catch(() => {});
boot();
}
