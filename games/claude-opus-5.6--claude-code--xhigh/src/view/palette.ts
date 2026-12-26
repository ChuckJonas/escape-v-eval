/**
 * One colour, one meaning, as in a cockpit: cyan is the path around the star,
 * cream is the path around the nearby body, magenta is the target and the
 * advice how to reach it. Green, amber, and red rate danger, and nothing else.
 */
export const C = {
  space: '#080b11',
  ink: '#ece4d2',
  path: '#6cc4e0',
  local: '#f3e6bd',
  target: '#f47fcb',
  safe: '#86d993',
  risky: '#f4b74c',
  fatal: '#ff6350',
  mailRed: '#d9483b',
  mailBlue: '#4679b8',
  steel: '#8fa1ad',
} as const;

export const RATING_COLOR = { safe: C.safe, risky: C.risky, fatal: C.fatal } as const;

const cache = new Map<string, string>();

/** `#rrggbb` with an alpha. */
export function alpha(hex: string, a: number): string {
  const step = Math.round(Math.max(0, Math.min(1, a)) * 100);
  const key = hex + step;
  let value = cache.get(key);
  if (!value) {
    const n = parseInt(hex.slice(1), 16);
    value = `rgba(${n >> 16},${(n >> 8) & 255},${n & 255},${step / 100})`;
    cache.set(key, value);
  }
  return value;
}

export const FONT = '"B612 Mono", ui-monospace, Menlo, Consolas, monospace';
