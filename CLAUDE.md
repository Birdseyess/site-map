# Site map: notes for Claude

A phone-first web app for Charlie's tree-felling crew in Wales. It combines the work-area map (previously drawn in Avenza) with the daily record sheet (previously an Excel file) and shares both live with the crew. Crew tap an area to log work and suggest map changes; Charlie (admin) approves changes and edits the map directly.

- **Live site:** https://birdseyess.github.io/site-map/ (repo: github.com/Birdseyess/site-map, owned by Charlie) (GitHub Pages, `main` branch, root folder)
- **Crew guide:** `help.html`. Keep it in step with the app when behaviour changes.
- **Setup and deployment:** `README.md`

## Current state (Dec 2026)
- **Demo mode only.** `config.js` has no Supabase keys yet, so all data stays in each viewer's browser (localStorage).
- **Going live:** create a Supabase project, enable anonymous sign-ins, run `supabase/schema.sql` with real crew and admin codes, then put the URL and anon key in `config.js`. See the README.
- **Dalarwen:** the demo opens on Charlie's real Dalarwen map, from his Avenza export `samples/dalarwen.kml`.
- **Mynydd Ddu:** still made-up shapes (generated in `store.js` `demoSeed`), plus his Nov–Dec sheet records (`samples/mynydd-ddu-sheet.csv`). Waiting on his Mynydd Ddu KML.
- **Not built yet:** pins/points from KML are skipped on import.
- **Public repo.** It contains real site boundaries, crew first names and work records. Ask before adding anything more sensitive (phone numbers, live positions, pay).

## How it's built
No build step, no framework, no npm. Plain ES modules served as static files. Edit the files and push.

| File | Role |
|---|---|
| `index.html` | Page shell; loads Leaflet 1.9.4 and Leaflet-Geoman 2.17.0 from CDNs, then `config.js` and `app.js` |
| `app.js` | Everything in the UI: map, panels, forms, import/export, GPS, layers, offline tile download. Wrapped in one `{ }` block. |
| `store.js` | Data layer with one interface and two back ends: `supabaseStore` (live: realtime + offline outbox in localStorage) and `demoStore` (localStorage + BroadcastChannel) |
| `config.js` | Supabase keys, status list and colours, tool suggestions, default map view |
| `styles.css` | All styles. Bottom sheet on phones, left panel at ≥900px. |
| `sw.js` | Service worker: app files network-first; CDN libs and map tiles cache-first. **Bump `cm-shell-vN`** when adding files to its list. |
| `supabase/schema.sql` | Tables, row level security, the `join_crew` function, the realtime publication |

### Data (Supabase tables = demo collections)
`sites`, `members` (key `user_id`; role `crew` or `admin`), `areas` (GeoJSON `geom`, `status`, `color`, `notes`), `records` (`work_date`, `person`, `area_ids[]`, `area_label`, `hours`, `tools`, `comments`), `tracks` (GeoJSON line), `edit_requests` (crew suggestions: `proposed` = `{name, status, color, notes, geom}`).

Permissions (enforced by RLS; the UI mirrors them):
- Crew read everything and add records and tracks.
- Crew edit or delete only their own records and tracks (`created_by`).
- Crew change areas only through `edit_requests`.
- Admins do everything.
- People join with anonymous auth and a code. The codes are in `app_secrets`, which the app can't read.

### Conventions that matter
- **Colour means person, not status.** Avenza areas are coloured by who's working them. `area.color` holds that colour (`'none'` = outline only). Status colours from `config.js` are only the fallback.
- **"complete" lives in Avenza area names.** On import, `areaRows()` turns `"Nigel 2  complete (0.01 area at top still left"` into name `Nigel 2`, status `done`, notes `0.01 area at top…`.
- **Layers are name prefixes.** `groupOf()` gives "Nigel 2" → `nigel`. Hidden layers are per phone, per site, in localStorage; they're not shared.
- **Sheet import** (`sheetToRecords`) understands Charlie's layout: month rows, day rows like "thursday 19th", then rows of name / area / hours / tool / comments. The sheet has no year, so the latest past year is assumed. Area text like "lee 3 + 4" is matched to areas "lee 3" and "lee 4".
- **Imports skip duplicates:** areas by cleaned name, tracks by name and date.
- **Writes** go through `save` / `patch` / `removeRow`. Each updates local state at once, then calls the store. With no signal, the store queues the write and returns `{queued: true}`.
- **Text from data is always escaped** with `esc()` before it goes into HTML strings.
- **Panels opened more than once** (menu, layers): attach listeners to the element inside `#modalCard`, never to `#modalCard` itself, or the handlers pile up and run twice.
- **Fitting the map** uses `fitB()`, which allows for the bottom sheet covering the map on phones.

## Testing
```
python3 -m http.server 8765    # then open http://localhost:8765
```
- **Reset demo:** Menu → Reset demo, or clear localStorage. On first run the demo seeds itself from the files in `samples/`.
- **Stale files:** the service worker caches aggressively. If changes don't show, unregister it in dev tools or do a hard reload.
- **Importing on a laptop:** drag a KML/GPX file onto the map.
- **Syntax check:** `node --check` on a copy renamed to `.mjs` (Node treats `.js` here as CommonJS).

## Publishing
Commit and push to `main`. GitHub Pages rebuilds in about a minute. Everyone gets the new version the next time they open the app.

## Known limits and ideas
- Phones pause GPS when the screen locks. Track recording keeps the screen awake where it can (Wake Lock), but a GPX from a GPS app is more reliable for long walks.
- Satellite imagery is Esri World Imagery. Ordnance Survey maps would need an OS Data Hub key.
- The Supabase free tier pauses after a week with no activity. Restore it from the dashboard.
- Possible next steps:
  - KML pins as markers
  - a per-person hours summary or timesheet export
  - photos on records (Supabase Storage)
  - marking an area complete straight from a record
