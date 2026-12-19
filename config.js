// Site settings. Edit this file, then re-upload the site.
window.APP_CONFIG = {
  // Leave both blank to run in demo mode (data stays in that one browser).
  // Fill them in from Supabase > Project Settings > API to make it live and shared.
  supabaseUrl: '',
  supabaseAnonKey: '',

  appName: 'Site map',

  // Where the map opens before any site is chosen.
  defaultView: { lat: 52.136206, lng: -3.77347, zoom: 17 },

  // Area colours. Rename these to whatever Charlie's colours actually mean.
  // Keep each `key` the same once areas use it; labels and colours can change any time.
  statuses: [
    { key: 'todo',     label: 'Not started',  color: '#d8d8d0' },
    { key: 'progress', label: 'In progress',  color: '#f08a24' },
    { key: 'felled',   label: 'Felled',       color: '#c8412f' },
    { key: 'done',     label: 'Complete',     color: '#2f8f4e' },
    { key: 'hold',     label: 'On hold / no-go', color: '#1c1c1c' },
    { key: 'water',    label: 'Water / wet ground', color: '#3a7bd5' }
  ],

  // Suggestions shown in the Tools box (people can still type anything).
  tools: ['ms 181', 'ms 182', 'ms 212', 'ms 261', 'stihl 461 a', 'stihl 461 b', 'fs400', '555rxt', 'aspen', 'own tools', 'own tools + aspen'],

  defaultHours: 8
};
