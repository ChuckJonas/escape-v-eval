/** Text formatting for the instruments. One world unit is shown as one metre. */

export function distance(v: number): string {
  const d = Math.max(0, v);
  if (d < 1000) return `${Math.round(d)} m`;
  if (d < 100_000) return `${(d / 1000).toFixed(d < 10_000 ? 2 : 1)} km`;
  return `${Math.round(d / 1000)} km`;
}

export const speed = (v: number): string => `${Math.round(v)} m/s`;

export function signedSpeed(v: number): string {
  const r = Math.round(v);
  return `${r > 0 ? '+' : r < 0 ? '−' : ''}${Math.abs(r)} m/s`;
}

export function duration(seconds: number): string {
  const s = Math.max(0, Math.round(seconds));
  if (s < 60) return `${s}s`;
  const m = Math.floor(s / 60);
  return `${m}m${String(s % 60).padStart(2, '0')}`;
}

export const money = (v: number): string => `${v < 0 ? '−' : ''}$${Math.abs(Math.round(v)).toLocaleString('en-US')}`;

/** Mass in units of the home planet. */
export function mass(m: number): string {
  return `${m < 0.01 ? m.toFixed(3) : m < 10 ? m.toFixed(2) : m.toFixed(0)} M`;
}
