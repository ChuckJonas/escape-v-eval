const shapes = {
  orbit:
    '<ellipse cx="12" cy="12" rx="10" ry="5" transform="rotate(-35 12 12)"/><circle cx="12" cy="12" r="2.6"/><circle cx="18.9" cy="5.8" r="1.6" fill="currentColor"/>',
  map: '<path d="m3 5 6-2 6 3 6-2v15l-6 2-6-3-6 2zM9 3v15m6-12v15"/>',
  pause: '<path d="M7.5 5h2v14h-2zM14.5 5h2v14h-2z" fill="currentColor"/>',
  play: '<path d="m7 4 13 8-13 8z" fill="currentColor" stroke="none"/>',
  activity: '<path d="M2 13h4l3-7 4.2 12 3.2-10 2 5H22"/>',
  crosshair: '<circle cx="12" cy="12" r="6.5"/><path d="M12 2v4m0 12v4M2 12h4m12 0h4"/>',
  objective:
    '<path d="m12 2 9 10-9 10L3 12z"/><circle cx="12" cy="12" r="2.1" fill="currentColor" stroke="none"/>',
  credit: '<path d="m12 2 8 4.8v10.4L12 22l-8-4.8V6.8z"/><path d="M15 8.6a4.2 4.2 0 1 0 0 6.8"/>',
  next: '<path d="m9 5 7 7-7 7"/>',
  radio:
    '<circle cx="12" cy="9.3" r="1.7" fill="currentColor"/><path d="M7.7 5.3a5.8 5.8 0 0 0 0 8.1m8.6-8.1a5.8 5.8 0 0 1 0 8.1M4.7 2.5a9.6 9.6 0 0 0 0 13.8M19.3 2.5a9.6 9.6 0 0 1 0 13.8M12 11l-4 11 4-2.3 4 2.3z"/>',
  close: '<path d="m6 6 12 12M18 6 6 18"/>',
  station: '<path d="M3 21h18M6 21v-9h5v9m2 0V6h5v15M5 12l3-4 3 4m3-6 1-4h2l1 4"/>',
  minus: '<path d="M5 12h14"/>',
  plus: '<path d="M5 12h14m-7-7v14"/>',
  focus: '<path d="M3 9V3h6m6 0h6v6m0 6v6h-6m-6 0H3v-6"/><circle cx="12" cy="12" r="2.2"/>',
  scope:
    '<circle cx="12" cy="12" r="8"/><circle cx="12" cy="12" r="3"/><path d="M12 1v5m0 12v5M1 12h5m12 0h5"/>',
  expand: '<path d="M13 4h7v7m0-7-7 7M4 13v7h7m-7 0 7-7"/>',
  fuel: '<path d="M5 3h9v18H4V3zm1 3h6v5H6zM14 9h2l1.5 3.5V17a1.7 1.7 0 0 0 3.5 0V8l-3-3"/>',
  shield: '<path d="m12 2 8 3v6c0 5-4 8.5-8 11-4-2.5-8-6-8-11V5z"/><path d="M12 6v11"/>',
  thrust:
    '<path d="M8 10c.2-3 2.2-6 4-8 1.8 2 3.8 5 4 8v4H8zm0-1-3 4v4l3-2m8-6 3 4v4l-3-2M10 17l2 5 2-5"/><path d="M10 13h4"/>',
  flag: '<path d="M5 22V3m0 1c5-5 8 4 14-1v9c-6 5-9-4-14 1"/>',
  keyboard:
    '<rect x="2" y="5" width="20" height="14" rx="2"/><path d="M5 9h1m3 0h1m3 0h1m3 0h1M5 12h1m3 0h1m3 0h1m3 0h1M7 15h10"/>',
  prograde: '<circle cx="12" cy="12" r="5"/><path d="M12 2v5M3.5 17l4-2.5m9 0 4 2.5"/>',
  retrograde: '<circle cx="12" cy="12" r="5"/><path d="M12 22v-5M3.5 7l4 2.5m9 0 4-2.5m-11 3 5 5m0-5-5 5"/>',
  turnl: '<path d="m10 5-6 6 6 6M4 11h9c4 0 6 2 6 6v2"/>',
  turnr: '<path d="m14 5 6 6-6 6m6-6h-9c-4 0-6 2-6 6v2"/>',
  stabilizer: '<path d="M2 12h6m8 0h6M12 2v5m0 10v5"/><circle cx="12" cy="12" r="4"/>',
  warp: '<path d="m3 5 8 7-8 7m10-14 8 7-8 7"/>',
  landing: '<path d="M5 20h14M12 3v12m-5-5 5 5 5-5"/>',
  radar:
    '<circle cx="12" cy="12" r="9"/><path d="m12 12 7-6M6.3 14a6 6 0 0 1 7.8-7.8"/><circle cx="9" cy="15" r="1" fill="currentColor"/>',
  scoop: '<path d="m3 4 4 10h10l4-10M9 14v6h6v-6M12 1v8m-3-3 3 3 3-3"/>',
  volume: '<path d="m3 9 4 0 5-5v16l-5-5H3zm12-1a6 6 0 0 1 0 8m2.8-10.6a10 10 0 0 1 0 13.2"/>',
  log: '<path d="M5 3h14v18H5zm3 5h8m-8 4h8m-8 4h5"/>',
  check: '<path d="m3 12 6 6L21 6"/>',
  alert: '<path d="M12 2 1.8 20h20.4zM12 8v5"/><circle cx="12" cy="16.5" r=".8" fill="currentColor"/>',
  location: '<path d="M19 10c0 5-7 12-7 12S5 15 5 10a7 7 0 1 1 14 0z"/><circle cx="12" cy="10" r="2.3"/>',
  repair: '<path d="m4 20 8-8a5.8 5.8 0 0 0 7-7l-3 3-3-1-1-3a6 6 0 0 0-4 7l-7 7z"/>',
  arrow: '<path d="M3 12h17m-6-6 6 6-6 6"/>',
};
export const icon = (name) =>
  '<svg aria-hidden="true" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round">' +
  (shapes[name] || '') +
  '</svg>';
export function addIcons(root = document) {
  root.querySelectorAll('[data-icon]').forEach((el) => {
    el.innerHTML = icon(el.dataset.icon);
  });
}
