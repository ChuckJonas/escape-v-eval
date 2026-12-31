/** Text formatting for distances, speeds, times, and money. */

export function formatDistance(metres: number): string {
  const m = Math.max(0, metres);
  if (m < 1000) return `${Math.round(m)} m`;
  if (m < 10000) return `${(m / 1000).toFixed(2)} km`;
  return `${(m / 1000).toFixed(1)} km`;
}

export function formatSpeed(mps: number): string {
  const a = Math.abs(mps);
  return a < 9.95 ? mps.toFixed(1) : Math.round(mps).toString();
}

export function formatTime(seconds: number): string {
  const s = Math.max(0, Math.round(seconds));
  if (s < 100) return `${s} s`;
  const m = Math.floor(s / 60);
  return `${m}:${String(s % 60).padStart(2, '0')}`;
}

export function formatMoney(credits: number): string {
  const sign = credits < 0 ? '−' : '';
  return `${sign}${Math.abs(Math.round(credits)).toLocaleString('en-US')} cr`;
}
