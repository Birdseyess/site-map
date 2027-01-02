# Site map

A phone-friendly web app that puts the work areas and the daily record sheet together on one live map. Crew see the map; only admins see and enter work records and hours.

- **Map**: satellite imagery with each area drawn in its status colour, showing its size in hectares.
- **Records (admins only)**: tap an area, then **+ Record here**. Enter date, who, hours, tools and comments. This replaces the spreadsheet; **Export CSV** gets it back out.
- **Live**: when anyone saves, everyone else sees it straight away. No re-sharing like Avenza.
- **Editing areas**: admins draw and reshape areas directly. Crew can **suggest** a new area or shape; it goes to the **Requests** tab for an admin to approve.
- **GPS**: the locate button shows where you are. **Track** records a walk. You can also upload a GPX/KML from a GPS unit or another app, either in the Tracks tab or attached to a record.
- **No signal**: records save on the phone and upload when there's signal again (the top bar shows "2 to upload"). Map imagery you've viewed is kept, and **Menu → Save this view for offline** downloads the whole site beforehand.
- **Total area**: every site has one whole-site boundary (a dashed outline under the other areas that can't be tapped). The **Areas** tab shows TOTAL AREA and COMPLETED (the hectares marked complete, as a share of the total).
- **Sites**: one per spreadsheet tab (Dalarwen first, then the other Tywi sites as the project grows), switched from the site name at the top.

## Try it now (demo mode)

With `config.js` left blank it runs in demo mode: data stays in that one browser, starting with the real Dalarwen map from `samples/dalarwen.kml`.

```
cd site-map
python3 -m http.server 8765
```
Open http://localhost:8765.

## Make it live (about 20 minutes, free)

### 1. Database: Supabase (free tier)
1. Create an account and a new project at https://supabase.com. Pick the London region.
2. **Authentication → Sign In / Providers**: turn on **Allow anonymous sign-ins**. Crew don't need email accounts: they join with their name and a crew code.
3. **SQL Editor → New query**: paste all of `supabase/schema.sql`. **First change the two codes at the bottom** (`crew_code` for the crew, `admin_code` for admins only; at least 6 characters each), then press **Run**. The script stops if the example codes are still there. Never put the real codes in this repo: it's public.
4. **Project Settings → API Keys**: copy the **publishable key** (`sb_publishable_…`) and the **Project URL** into `config.js` (the key goes in `supabaseAnonKey`). Never use the secret key (`sb_secret_…`).

### 2. Hosting (it needs https for GPS to work)
The site is on **GitHub Pages**: https://birdseyess.github.io/site-map/, served from the `main` branch of github.com/Birdseyess/site-map. After changing any app file, bump `cm-shell-vN` in `sw.js`, then commit and push to `main`. It updates in about a minute.

### 3. Getting the crew on
- In the app, an admin goes to **Menu → Crew → Make a crew link**, types the crew code, and sends the link. Each person opens it and enters just their name. On iPhone, use **Add to Home Screen** first and join from there. Treat the link like a password, and never put it in this repo.
- Admins join with the **admin code**, typed in on the join screen. Admins can make others admin from **Menu → Crew**.
- To change a code later, run this in the Supabase SQL Editor:
  `update app_secrets set value = 'new-code' where key = 'crew_code';`

### 4. Bringing in the existing data
- **Areas from Avenza**: in Avenza, export the map's features as **KML** (or KMZ/GPX), get the file onto the phone or laptop, then **Menu → Import areas from Avenza**. Placemark names become area names. For Dalarwen, import `samples/dalarwen.kml`, then open **Area 2** and tap **Use as site boundary (total area)**.
- **Old records**: in Excel, save each tab (e.g. *dalarwen*) as **CSV**, switch the app to that site, then **Menu → Import old records from the spreadsheet**. It understands the current layout: month rows, day rows like "thursday 19th", then rows of name / area / hours / tool / comments. Duplicates are skipped. The sheet has no year, so the most recent past year is assumed.
- Record areas are linked to map areas by name ("north 3 + 4" → *north 3* and *north 4*), so name the areas the same way the sheet does.

## Customising
`config.js` sets the status names and colours (change them to suit your own system), the thickness of the map lines (`lineWidths`), the tool suggestions, default hours and the starting map position.

## Limits worth knowing
- Phones stop GPS when the screen locks. The Track button keeps the screen awake where the phone allows it, but for long tracks a dedicated GPS app recording a GPX, uploaded afterwards, is more reliable.
- Satellite imagery is Esri World Imagery (free, attribution shown). Ordnance Survey maps would need an OS Data Hub key.
- Supabase's free tier pauses a project after a week with no use at all. If that happens, open the dashboard and press Restore. Daily use keeps it awake.

## Files
| File | What it is |
|---|---|
| `index.html`, `styles.css`, `app.js` | the app |
| `store.js` | data layer: Supabase (live, with offline queue) or demo (browser only) |
| `config.js` | settings and database keys |
| `sw.js`, `manifest.webmanifest`, `icon.svg` | offline support and home-screen app |
| `supabase/schema.sql` | database tables, permissions and join codes |
| `samples/dalarwen.kml` | Dalarwen's areas and tracks from Avenza, loaded by demo mode and usable as an import example |
