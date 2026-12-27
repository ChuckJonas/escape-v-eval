/** Colours, fonts and small canvas helpers shared by all drawing code. */

export const C = {
  bg: '#05090f',
  /** Dim technical lines: orbits, rings. */
  line: 'rgba(120, 160, 200, 0.22)',
  lineStrong: 'rgba(150, 190, 225, 0.45)',
  text: '#d3e4f0',
  textDim: '#7d94a8',
  /** Primary guidance: the path relative to the star system. */
  primary: '#5fcdf4',
  /** Secondary guidance: the path relative to the nearby body. */
  secondary: '#f4b566',
  target: '#ff7fbe',
  safe: '#76e3a2',
  risky: '#ffd660',
  fatal: '#ff6359',
  ship: '#eaf2f8',
  shipFill: '#0c141c',
  flame: '#ffa040',
  flameCore: '#fff4cc',
  rcs: '#bfe6ff',
  heat: '#ff7a4a',
  radiation: '#b58cff',
  debris: '#b9a98f',
  gate: '#9be7ff',
} as const;

export const FONT = '"B612 Mono", ui-monospace, "SF Mono", Menlo, Consolas, "DejaVu Sans Mono", monospace';

export function font(size: number, bold = false): string {
  return `${bold ? '700 ' : ''}${size}px ${FONT}`;
}

export interface LabelStyle {
  color?: string;
  size?: number;
  bold?: boolean;
  align?: CanvasTextAlign;
  baseline?: CanvasTextBaseline;
  alpha?: number;
}

/** Text with a dark halo so it stays readable over anything. */
export function label(ctx: CanvasRenderingContext2D, text: string, x: number, y: number, style: LabelStyle = {}): void {
  ctx.font = font(style.size ?? 12, style.bold);
  ctx.textAlign = style.align ?? 'center';
  ctx.textBaseline = style.baseline ?? 'middle';
  const alpha = style.alpha ?? 1;
  ctx.globalAlpha = alpha * 0.85;
  ctx.lineWidth = 3;
  ctx.lineJoin = 'round';
  ctx.strokeStyle = C.bg;
  ctx.strokeText(text, x, y);
  ctx.globalAlpha = alpha;
  ctx.fillStyle = style.color ?? C.text;
  ctx.fillText(text, x, y);
  ctx.globalAlpha = 1;
}

/** Colour for a touchdown / impact class. */
export function classColor(cls: 'safe' | 'risky' | 'fatal'): string {
  return cls === 'safe' ? C.safe : cls === 'risky' ? C.risky : C.fatal;
}

/** "#rrggbb" with an alpha, as an rgba() string. */
export function withAlpha(hex: string, alpha: number): string {
  const n = parseInt(hex.slice(1), 16);
  return `rgba(${(n >> 16) & 255}, ${(n >> 8) & 255}, ${n & 255}, ${alpha})`;
}

/** Distances: metres below 1 km, then kilometres. */
export function fmtDist(m: number): string {
  const a = Math.abs(m);
  if (!isFinite(m)) return '--';
  if (a < 1000) return `${Math.round(m)} m`;
  if (a < 10000) return `${(m / 1000).toFixed(2)} km`;
  if (a < 100000) return `${(m / 1000).toFixed(1)} km`;
  return `${Math.round(m / 1000)} km`;
}

export function fmtSpeed(v: number): string {
  if (!isFinite(v)) return '--';
  return Math.abs(v) < 100 ? `${v.toFixed(1)} m/s` : `${Math.round(v)} m/s`;
}

/** Durations: seconds, then m:ss. */
export function fmtTime(s: number): string {
  if (!isFinite(s)) return '--';
  if (s < 0) s = 0;
  if (s < 60) return s < 10 ? `${s.toFixed(1)} s` : `${Math.round(s)} s`;
  const m = Math.floor(s / 60);
  const r = Math.floor(s - m * 60);
  return `${m}:${r < 10 ? '0' : ''}${r}`;
}

export function fmtMoney(v: number): string {
  const sign = v < 0 ? '-' : '';
  return `${sign}${Math.round(Math.abs(v)).toLocaleString('en-US')}`;
}

/** Mass of a body for display: its gravitational parameter in units of 1000 m³/s². */
export function fmtMass(gm: number): string {
  const m = gm / 1000;
  if (m < 10) return m.toFixed(1);
  return Math.round(m).toLocaleString('en-US');
}
