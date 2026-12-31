/** Line icons on a 24-pixel grid. */
const PATHS = {
  left: 'M20 17 A8.2 8.2 0 1 0 4.4 12.6 M1.6 8.2 L4.4 13.2 L9.6 10.8',
  right: 'M4 17 A8.2 8.2 0 1 1 19.6 12.6 M22.4 8.2 L19.6 13.2 L14.4 10.8',
  prograde: 'M12 6.5 a5.5 5.5 0 1 0 .01 0 M12 2 V6.5 M1.8 12 H6.5 M17.5 12 H22.2 M12 11.4 a.6 .6 0 1 0 .01 0',
  retrograde: 'M12 6.5 a5.5 5.5 0 1 0 .01 0 M8.4 8.4 L15.6 15.6 M15.6 8.4 L8.4 15.6 M12 17.5 V22 M7 7 L4 4 M17 7 L20 4',
  engine: 'M12 2.5 C15 6 16 9 16 13 H8 C8 9 9 6 12 2.5 Z M9.5 16 C9.5 19 12 21.5 12 21.5 C12 21.5 14.5 19 14.5 16',
  warp: 'M4 5 L11 12 L4 19 M12 5 L19 12 L12 19',
  stabilizer: 'M12 3 V21 M5 8 H19 M5 8 L2.5 14 H7.5 Z M19 8 L16.5 14 H21.5 Z',
  view: 'M12 9 a3 3 0 1 0 .01 0 M12 4.5 a7.5 7.5 0 1 0 .01 0 M19.5 12 h2.5 M2 12 h2.5',
  next: 'M4 12 H17 M12 6 L18 12 L12 18 M21 5 V19',
  map: 'M3 6 L9 3.5 L15 6 L21 3.5 V18 L15 20.5 L9 18 L3 20.5 Z M9 3.5 V18 M15 6 V20.5',
  station: 'M4 20 H20 M6 20 V11 L12 6 L18 11 V20 M10 20 V15 H14 V20 M12 6 V3',
  menu: 'M4 7 H20 M4 12 H20 M4 17 H20',
  autopilot: 'M12 4 a8 8 0 1 0 .01 0 M12 12 L16 8 M12 1.8 V5 M4 12 H7 M17 12 H20',
} as const;

export type IconName = keyof typeof PATHS;

export function icon(name: IconName): string {
  return `<svg viewBox="0 0 24 24" aria-hidden="true"><path d="${PATHS[name]}" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"/></svg>`;
}
