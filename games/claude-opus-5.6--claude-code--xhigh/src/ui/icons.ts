/** Line icons, 24 by 24, drawn with the current text colour. */
const PATHS = {
  map: 'M3 6l6-2 6 2 6-2v14l-6 2-6-2-6 2zM9 4v14M15 6v14',
  pause: 'M8 5v14M16 5v14',
  next: 'M4 7h9M4 12h9M4 17h9M16 8l4 4-4 4',
  station: 'M4 20h16M6 20V9l6-4 6 4v11M10 20v-6h4v6',
  auto: 'M12 3a9 9 0 1 0 9 9M12 7v5l4 2M17 3l4 0 0 4',
  left: 'M2 4v6h6M4 15a9 9 0 1 0 2-9L2 10',
  right: 'M22 4v6h-6M20 15a9 9 0 1 1-2-9l4 4',
  prograde: 'M12 7a5 5 0 1 0 .01 0M12 2v5M12 11.9v.2',
  retrograde: 'M12 7a5 5 0 1 0 .01 0M12 17v5M8.8 8.8l6.4 6.4M15.2 8.8l-6.4 6.4',
  system: 'M12 10a2 2 0 1 0 .01 0M12 5a7 7 0 1 0 .01 0M19 12a.6.6 0 1 0 .01 0M12 1a11 11 0 1 0 .01 0',
  stabilizer: 'M12 4v16M6 8l-3 4 3 4M18 8l3 4-3 4M3 12h18',
  warp: 'M4 5l7 7-7 7M13 5l7 7-7 7',
  close: 'M5 5l14 14M19 5L5 19',
  drone: 'M7 12a5 5 0 1 0 10 0a5 5 0 1 0-10 0M2 12h5M17 12h5M12 17v4',
  whale: 'M2 12c2-6 14-7 17 0l3-3v6l-3-1c-3 5-14 5-17-2zM6 11h.01M8 16c1 2 3 3 5 3',
  sound: 'M4 9v6h4l5 4V5L8 9zM16 9a4 4 0 0 1 0 6M19 6a8 8 0 0 1 0 12',
} as const;

export type IconName = keyof typeof PATHS;

export function icon(name: IconName): SVGSVGElement {
  const NS = 'http://www.w3.org/2000/svg';
  const svg = document.createElementNS(NS, 'svg');
  svg.setAttribute('viewBox', '0 0 24 24');
  svg.setAttribute('class', 'icon');
  svg.setAttribute('aria-hidden', 'true');
  const path = document.createElementNS(NS, 'path');
  path.setAttribute('d', PATHS[name]);
  svg.append(path);
  return svg;
}
