/** Colours of the whole game. Each kind of guidance has one colour, everywhere. */
export const COLORS = {
  space: '#0a0e17',
  spaceDeep: '#06090f',
  grid: '130, 165, 190',
  ink: '#ece5d3',
  inkDim: '#9aa7ad',
  /** Primary guidance: the path through the solar system. */
  primary: '#7fd6db',
  /** Secondary guidance: motion relative to the body nearby. */
  secondary: '#f4b860',
  /** The target, and the way to it. */
  target: '#ff8f70',
  needle: '#ffd75e',
  safe: '#8fdc9a',
  risky: '#f6c453',
  fatal: '#ff6464',
  ship: '#f1e9d6',
  shipShade: '#c3b9a2',
  shipAccent: '#d9593d',
  shipDark: '#2c333d',
  radiation: '#b6e86a',
  heat: '#ff7a45',
} as const;

export const FONT = "'B612 Mono', ui-monospace, Menlo, Consolas, monospace";

/** Adds an alpha channel to a #rrggbb colour. */
export function alpha(hex: string, a: number): string {
  const n = parseInt(hex.slice(1), 16);
  return `rgba(${n >> 16}, ${(n >> 8) & 255}, ${n & 255}, ${Math.max(0, Math.min(1, a)).toFixed(3)})`;
}

/** Blends two #rrggbb colours. */
export function mix(a: string, b: string, t: number): string {
  const x = parseInt(a.slice(1), 16);
  const y = parseInt(b.slice(1), 16);
  const channel = (shift: number) => {
    const from = (x >> shift) & 255;
    const to = (y >> shift) & 255;
    return Math.round(from + (to - from) * t) << shift;
  };
  return `#${(channel(16) | channel(8) | channel(0)).toString(16).padStart(6, '0')}`;
}
