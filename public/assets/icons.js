// Small hand-picked stroke icon set shared by the dashboard and phone page.
const PATHS = {
  lock: '<rect x="4" y="10" width="16" height="11" rx="2.5"/><path d="M8 10V7a4 4 0 0 1 8 0v3"/>',
  unlock: '<rect x="4" y="10" width="16" height="11" rx="2.5"/><path d="M8 10V7a4 4 0 0 1 7.5-2"/>',
  recordings: '<rect x="3" y="5" width="18" height="14" rx="3"/><path d="m10 9 5 3-5 3V9Z" fill="currentColor" stroke="none"/>',
  help: '<circle cx="12" cy="12" r="9"/><path d="M9.6 9.2a2.5 2.5 0 1 1 3.9 2c-.9.6-1.5 1.1-1.5 2.1"/><path d="M12 17h.01"/>',
  mic: '<rect x="9" y="2.5" width="6" height="11" rx="3"/><path d="M5.5 10.5a6.5 6.5 0 0 0 13 0"/><path d="M12 17v4"/><path d="M8.5 21h7"/>',
  micOff: '<path d="M9 9v1.5a3 3 0 0 0 5.1 2.1"/><path d="M15 10V5.5a3 3 0 0 0-5.7-1.3"/><path d="M5.5 10.5a6.5 6.5 0 0 0 10.4 5.2"/><path d="M18.5 10.5a6.5 6.5 0 0 1-.4 2.2"/><path d="M12 17v4"/><path d="M8.5 21h7"/><path d="m3.5 3.5 17 17"/>',
  refresh: '<path d="M20 7h-5V2"/><path d="M4 17h5v5"/><path d="M5.7 9A7.2 7.2 0 0 1 18.8 7L20 8.2"/><path d="M18.3 15A7.2 7.2 0 0 1 5.2 17L4 15.8"/>',
  volume: '<path d="M4 9.5v5h3.5l4.5 4v-13l-4.5 4H4Z"/><path d="M15.5 9a4.2 4.2 0 0 1 0 6"/><path d="M18.2 6.5a8 8 0 0 1 0 11"/>',
  volumeOff: '<path d="M4 9.5v5h3.5l4.5 4v-13l-4.5 4H4Z"/><path d="m16 9.5 5 5"/><path d="m21 9.5-5 5"/>',
  copy: '<rect x="8.5" y="8.5" width="11.5" height="11.5" rx="2.5"/><path d="M15.5 8.5V6.5A2.5 2.5 0 0 0 13 4H6.5A2.5 2.5 0 0 0 4 6.5V13a2.5 2.5 0 0 0 2.5 2.5h2"/>',
  external: '<path d="M14 4h6v6"/><path d="M20 4 11 13"/><path d="M19 14.5v3A2.5 2.5 0 0 1 16.5 20h-10A2.5 2.5 0 0 1 4 17.5v-10A2.5 2.5 0 0 1 6.5 5h3"/>',
  sparkle: '<path d="m12 3 1.6 4.7L18 9.3l-4.4 1.6L12 15.6l-1.6-4.7L6 9.3l4.4-1.6L12 3Z"/><path d="m19 15 .8 2.2L22 18l-2.2.8L19 21l-.8-2.2L16 18l2.2-.8L19 15Z"/><path d="m5 14 .6 1.6L7 16l-1.4.4L5 18l-.6-1.6L3 16l1.4-.4L5 14Z"/>',
  phone: '<rect x="6.5" y="2" width="11" height="20" rx="3"/><path d="M10.5 18.2h3"/><path d="M10 5h4"/>',
  switch: '<path d="M20.5 8.5H16V4"/><path d="M4 16.5h4.5V21"/><path d="M5.3 11.2A7.3 7.3 0 0 1 19.8 8.2L20.5 8.5"/><path d="M18.7 12.8A7.3 7.3 0 0 1 4.2 15.8L4 16.5"/>',
  pause: '<rect x="7" y="5" width="3.5" height="14" rx="1.2" fill="currentColor" stroke="none"/><rect x="13.5" y="5" width="3.5" height="14" rx="1.2" fill="currentColor" stroke="none"/>',
  play: '<path d="M8 5.5v13a1 1 0 0 0 1.5.86l10.5-6.5a1 1 0 0 0 0-1.72L9.5 4.64A1 1 0 0 0 8 5.5Z" fill="currentColor" stroke="none"/>',
  record: '<circle cx="12" cy="12" r="5.5" fill="currentColor" stroke="none"/>',
  stop: '<rect x="6.5" y="6.5" width="11" height="11" rx="2.2" fill="currentColor" stroke="none"/>',
  camera: '<path d="M4.5 7.5h2.8l1.4-2.2h6.6l1.4 2.2h2.8a1.5 1.5 0 0 1 1.5 1.5v8.5A1.5 1.5 0 0 1 19.5 19h-15A1.5 1.5 0 0 1 3 17.5V9a1.5 1.5 0 0 1 1.5-1.5Z"/><circle cx="12" cy="13" r="3.5"/>',
  video: '<rect x="3" y="6" width="12.5" height="12" rx="3"/><path d="m15.5 10.5 4.6-2.3A.8.8 0 0 1 21.3 9v6a.8.8 0 0 1-1.2.7l-4.6-2.2"/>',
  videoOff: '<path d="M10.5 6H6a3 3 0 0 0-3 3v6a3 3 0 0 0 3 3h6.8a3 3 0 0 0 2.6-1.5"/><path d="m15.5 10.5 4.6-2.3A.8.8 0 0 1 21.3 9v6a.8.8 0 0 1-1.1.7l-2.7-1.3"/><path d="m3.5 3.5 17 17"/>',
  mirror: '<path d="M12 3v18"/><path d="M7.5 7 3.5 12l4 5V7Z"/><path d="m16.5 7 4 5-4 5V7Z"/>',
  fit: '<path d="M8.5 3.5h-3a2 2 0 0 0-2 2v3"/><path d="M20.5 8.5v-3a2 2 0 0 0-2-2h-3"/><path d="M3.5 15.5v3a2 2 0 0 0 2 2h3"/><path d="M15.5 20.5h3a2 2 0 0 0 2-2v-3"/>',
  maximize: '<path d="M8.5 3.5h-3a2 2 0 0 0-2 2v3"/><path d="M20.5 8.5v-3a2 2 0 0 0-2-2h-3"/><path d="M3.5 15.5v3a2 2 0 0 0 2 2h3"/><path d="M15.5 20.5h3a2 2 0 0 0 2-2v-3"/>',
  minimize: '<path d="M8.5 3.5v3a2 2 0 0 1-2 2h-3"/><path d="M15.5 3.5v3a2 2 0 0 0 2 2h3"/><path d="M3.5 15.5h3a2 2 0 0 1 2 2v3"/><path d="M20.5 15.5h-3a2 2 0 0 0-2 2v3"/>',
  x: '<path d="m6 6 12 12"/><path d="M18 6 6 18"/>',
  download: '<path d="M12 3.5v11"/><path d="m7.5 10.5 4.5 4.5 4.5-4.5"/><path d="M4.5 17.5v1A2 2 0 0 0 6.5 20.5h11a2 2 0 0 0 2-2v-1"/>',
  trash: '<path d="M4.5 7h15"/><path d="M9.5 7V4.5h5V7"/><path d="m6.5 7 .8 11.2a2 2 0 0 0 2 1.8h5.4a2 2 0 0 0 2-1.8L17.5 7"/><path d="M10 11v5"/><path d="M14 11v5"/>',
  check: '<path d="m5 12.5 4.5 4.5L19 7.5"/>',
  wifi: '<path d="M3.5 9.5a13 13 0 0 1 17 0"/><path d="M6.5 12.8a8.5 8.5 0 0 1 11 0"/><path d="M9.5 16a4 4 0 0 1 5 0"/><circle cx="12" cy="19" r="1" fill="currentColor" stroke="none"/>',
  shield: '<path d="M12 3 5 5.8v5.4c0 4.4 2.8 7.7 7 9.8 4.2-2.1 7-5.4 7-9.8V5.8L12 3Z"/><path d="m9 12 2.1 2.1L15.2 10"/>',
  info: '<circle cx="12" cy="12" r="9"/><path d="M12 11v5.5"/><path d="M12 7.6h.01"/>',
  alert: '<path d="M12 4 2.8 19.5h18.4L12 4Z"/><path d="M12 9.5v4.8"/><path d="M12 17.2h.01"/>',
  sliders: '<path d="M4 6.5h9"/><path d="M17.5 6.5H20"/><circle cx="15.2" cy="6.5" r="2.1"/><path d="M4 12h2.5"/><path d="M11 12h9"/><circle cx="8.7" cy="12" r="2.1"/><path d="M4 17.5h9"/><path d="M17.5 17.5H20"/><circle cx="15.2" cy="17.5" r="2.1"/>',
  flash: '<path d="M13 2.5 5.5 13.5H11l-1 8 7.5-11H12l1-8Z"/>',
  zoom: '<circle cx="10.5" cy="10.5" r="6.5"/><path d="m15.5 15.5 5 5"/><path d="M8 10.5h5"/><path d="M10.5 8v5"/>',
  chevronRight: '<path d="m9 5.5 6.5 6.5L9 18.5"/>',
  chevronDown: '<path d="m5.5 9 6.5 6.5L18.5 9"/>',
  grid: '<rect x="4" y="4" width="6.5" height="6.5" rx="1.8"/><rect x="13.5" y="4" width="6.5" height="6.5" rx="1.8"/><rect x="4" y="13.5" width="6.5" height="6.5" rx="1.8"/><rect x="13.5" y="13.5" width="6.5" height="6.5" rx="1.8"/>',
  screen: '<rect x="3" y="4.5" width="18" height="12.5" rx="2.5"/><path d="M8 20h8"/><path d="M12 17v3"/>',
  link: '<path d="M10 14a4 4 0 0 0 5.7 0l3-3a4 4 0 0 0-5.7-5.7l-1.2 1.2"/><path d="M14 10a4 4 0 0 0-5.7 0l-3 3a4 4 0 0 0 5.7 5.7l1.2-1.2"/>',
  headphones: '<path d="M4 14v-2a8 8 0 0 1 16 0v2"/><rect x="3" y="13" width="4.5" height="7" rx="2"/><rect x="16.5" y="13" width="4.5" height="7" rx="2"/>',
  eye: '<path d="M2.5 12s3.5-6.5 9.5-6.5 9.5 6.5 9.5 6.5-3.5 6.5-9.5 6.5S2.5 12 2.5 12Z"/><circle cx="12" cy="12" r="2.8"/>',
};

export function icon(name, size = 20, extra = '') {
  const content = PATHS[name] || PATHS.info;
  return `<svg class="icon ${extra}" width="${size}" height="${size}" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true" focusable="false">${content}</svg>`;
}

export function hydrateIcons(root = document) {
  root.querySelectorAll('[data-icon]').forEach((el) => {
    const size = Number(el.dataset.size) || 18;
    el.innerHTML = icon(el.dataset.icon, size, el.dataset.iconClass || '');
  });
}
