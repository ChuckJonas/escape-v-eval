// Human readable numbers for the HUD and menus.

export function fmtDistance(m) {
  const a = Math.abs(m);
  if (a < 995) return `${Math.round(m)} m`;
  if (a < 99500) return `${(m / 1000).toFixed(1)} km`;
  return `${Math.round(m / 1000)} km`;
}

export function fmtSpeed(v) {
  const a = Math.abs(v);
  return a < 9.95 ? `${v.toFixed(1)} m/s` : `${Math.round(v)} m/s`;
}

export function fmtTime(s) {
  if (s < 60) return `${s < 9.95 ? s.toFixed(1) : Math.round(s)} s`;
  const m = Math.floor(s / 60);
  return `${m}:${String(Math.floor(s % 60)).padStart(2, '0')}`;
}

export function fmtMoney(n) {
  const v = Math.round(n);
  const sign = v < 0 ? '-' : '';
  return `${sign}$${Math.abs(v).toLocaleString('en-US')}`;
}

export function fmtLightYears(ly) {
  return `${ly.toFixed(1)} ly`;
}
