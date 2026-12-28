// Site settings. Edit this file, then re-upload the site.
window.APP_CONFIG = {
  // Leave both blank to run in demo mode (data stays in that one browser).
  // Fill them in from Supabase > Project Settings > API to make it live and shared.
  supabaseUrl: 'https://fbcloqdsbxahkkrzshzy.supabase.co',
  supabaseAnonKey: 'sb_publishable_U350AvczaCGumqWrw6dYLw_AnRugf6R',

  appName: 'Site map',

  // Where the map opens before any site is chosen.
  defaultView: { lat: 52.136206, lng: -3.77347, zoom: 17 },

  // Area colours. Rename these to suit your own system.
  // Keep each `key` the same once areas use it; labels and colours can change any time.
  statuses: [
    { key: 'todo',     label: 'Not started',  color: '#d8d8d0' },
    { key: 'progress', label: 'In progress',  color: '#f08a24' },
    { key: 'done',     label: 'Complete',     color: '#2f8f4e' },
    { key: 'hold',     label: 'On hold / no-go', color: '#1c1c1c' },
  ],

  // Colours to choose from when giving someone their own. Ones too close to a colour already
  // used on the site are left out, and the first 15 that remain are shown.
  areaColours: [
    '#f84541',  // red
    '#3ea4ff',  // blue
    '#2f9b58',  // green
    '#ff802f',  // orange
    '#8e44ec',  // purple
    '#ff5fb8',  // pink
    '#ffd60a',  // yellow
    '#00c2b2',  // turquoise
    '#a6e22e',  // lime
    '#8b5a2b',  // brown
    '#c9a7ff',  // lilac
    '#1f3fbf',  // navy
    '#8c1d40',  // maroon
    '#00e5ff',  // cyan
    '#f5c9a0',  // peach
    '#7d8f00',  // olive
    '#c2189b',  // magenta
    '#8a94a6',  // grey
    '#9ff0c0',  // mint
  ],

  // How thick the lines on the map are, in pixels. Bigger is thicker; decimals like 1.5 are fine.
  lineWidths: {
    area: 3,       // outline of each work area
    selected: 5,   // outline of the area you've tapped
    boundary: 3,   // dashed line round the whole site
    track: 2       // GPS tracks
  },

  // Suggestions shown in the Tools box (people can still type anything).
  tools: ['ms 181', 'ms 182', 'ms 212', 'ms 261', 'stihl 461 a', 'stihl 461 b', 'fs400', '555rxt', 'aspen', 'own tools', 'own tools + aspen'],

  defaultHours: 8
};
