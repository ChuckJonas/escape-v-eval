// Single stroke grid for the cockpit, station and map.
const paths = {
  planet: '<circle cx="12" cy="12" r="8"/><path d="M4 11C-5 19 5 19 14 15S26 3 19 8"/>',
  speed:
    '<path d="M3 19a10 10 0 1 1 18 0M12 14l5-6M5 15h1m0-6 1 1m5-5v2m6 8h1"/><circle cx="12" cy="15" r="1.6"/>',
  alt: '<path d="m2 19 6-10 4 6 2-3 5 7zM16 3l4 4m-4-4-4 4m4-4v8"/>',
  aim: '<circle cx="12" cy="12" r="8"/><path d="M12 1v5m0 12v5M1 12h5m12 0h5"/><circle cx="12" cy="12" r="2"/>',
  target:
    '<path d="M12 2 22 12 12 22 2 12z M12 0v5m0 14v5M0 12h5m14 0h5"/><path fill="currentColor" stroke="none" d="m12 8 4 4-4 4-4-4z"/>',
  next: '<path d="M4 10a8 8 0 0 1 14-3l2 2m0-5v5h-5M20 14a8 8 0 0 1-14 3l-2-2m0 5v-5h5"/>',
  cash: '<path d="M12 2 21 7v10l-9 5-9-5V7z"/><path d="M15 8h-4l-2 2v4l2 2h4M7 12h6"/>',
  pause: '<path stroke-width="4" stroke-linecap="butt" d="M8 5v14m8-14v14"/>',
  map: '<path d="m2 5 6-3 8 3 6-3v17l-6 3-8-3-6 3zM8 2v17m8-14v17"/>',
  orbit:
    '<circle cx="12" cy="12" r="3" fill="currentColor"/><circle cx="12" cy="12" r="9"/><circle fill="#080f21" cx="19" cy="6" r="2.6"/><path d="m3 20 3-3"/>',
  base: '<path d="M3 21V11l9-7 9 7v10zM8 21v-9h8v9M8 15h8m-8 3h8"/>',
  fuel: '<path d="M3 21h11M5 21V4q0-1 1-1h6q1 0 1 1v17M5 10h8m0 3h2q2 0 2 2v2a2 2 0 1 0 4 0V8l-4-4m1 2v3l3 2"/>',
  shield:
    '<path d="m12 2 9 4-1 8q-1 4-8 8-7-4-8-8L3 6z"/><path fill="currentColor" stroke="none" d="m12 6 5 2-1 6-4 4z"/>',
  thrust: '<path d="M12 2q6 7 5 13H7Q6 9 12 2zM7 10l-4 5v3l4-2m10-6 4 5v3l-4-2M9 19v1m3-2v4m3-3v1"/>',
  gyro: '<path d="M5 12a7 7 0 1 1 14 0M5 15a8 8 0 0 0 14 0M1 12h7l4-4 4 4h7M12 2v3m0 14v3"/>',
  warp: '<path d="m3 5 8 7-8 7m10-14 8 7-8 7"/>',
  left: '<path d="M19 12H5m6-7-7 7 7 7"/>',
  right: '<path d="M5 12h14m-6-7 7 7-7 7"/>',
  pro: '<circle cx="12" cy="13" r="6"/><path d="M12 2v5M1 13h5m12 0h5"/>',
  retro: '<circle cx="12" cy="11" r="6"/><path d="M12 17v5M1 11h5m12 0h5M8 7l8 8M8 15l8-8"/>',
  land: '<path d="M12 2v14m-6-6 6 6 6-6M3 18v3h18v-3"/>',
  tank: '<rect width="14" height="18" x="5" y="4" rx="5"/><path d="M9 2h6M5 11h14M5 15h14"/>',
  close: '<path d="m5 5 14 14M5 19 19 5"/>',
  play: '<path d="M7 4v16l13-8z"/>',
  sound: '<path d="M3 9h5l5-5v16l-5-5H3zM17 8q4 4 0 8m3-11q6 7 0 14"/>',
  wrench: '<path d="m14 3-5 5 2 5-8 6 2 2 7-7 6 1 4-5-5 1-3-3z"/>',
  relay: '<path d="m2 8 6 6 5-5-6-6zm9 10 6-6 5 5-5 5zM9 15l7-7m-1-4q5 0 5 5M4 20l4-4"/>',
}
export const icon = (n) =>
  '<svg viewBox="0 0 24 24" aria-hidden="true" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round">' +
  paths[n] +
  '</svg>'
export function mountIcons() {
  document.querySelectorAll('[data-icon]').forEach((i) => (i.innerHTML = icon(i.dataset.icon)))
}
