// Colours, fonts and small drawing helpers shared by everything on the canvas.

export const C = {
  bg: '#060a13',
  ink: '#d7e3f4',
  dim: '#8494b0',
  faint: '#33405c',
  amber: '#ffb454', // targets and guidance
  cyan: '#62d9ff', // the path through the system
  violet: '#c7a6ff', // motion relative to the nearest world
  green: '#7fe0a0', // safe
  yellow: '#ffd866', // risky
  red: '#ff5f6d', // fatal
  white: '#f3f7ff',
};

export const FONT = 'ui-monospace, "SFMono-Regular", "SF Mono", Menlo, Consolas, "DejaVu Sans Mono", monospace';

let textScale = 1;

/** Text on the canvas grows with the interface on large screens. */
export function setTextScale(scale) {
  textScale = scale;
}

export const scaled = (px) => Math.round(px * textScale);

export const font = (size, weight = 400) => `${weight} ${scaled(size)}px ${FONT}`;

/** Text with a dark halo, so it stays readable over planets and paths. */
export function label(ctx, text, x, y, color = C.ink, align = 'left', size = 12, weight = 400) {
  ctx.font = font(size, weight);
  ctx.textAlign = align;
  ctx.textBaseline = 'middle';
  ctx.lineJoin = 'round';
  ctx.lineWidth = 3;
  ctx.strokeStyle = 'rgba(4, 7, 14, 0.85)';
  ctx.strokeText(text, x, y);
  ctx.fillStyle = color;
  ctx.fillText(text, x, y);
}

export function circle(ctx, x, y, r) {
  ctx.beginPath();
  ctx.arc(x, y, r, 0, Math.PI * 2);
}

/** "#rrggbb" with an alpha channel. */
export function alpha(hex, a) {
  const n = parseInt(hex.slice(1), 16);
  return `rgba(${n >> 16}, ${(n >> 8) & 255}, ${n & 255}, ${a})`;
}

/** Mixes two "#rrggbb" colours. */
export function mix(a, b, f) {
  const p = parseInt(a.slice(1), 16);
  const q = parseInt(b.slice(1), 16);
  const ch = (shift) => Math.round(((p >> shift) & 255) * (1 - f) + ((q >> shift) & 255) * f);
  return `#${((ch(16) << 16) | (ch(8) << 8) | ch(0)).toString(16).padStart(6, '0')}`;
}
