// Static maps for the menus: the current system, and the neighbourhood of stars.
import { TAU, hypot } from '../util.js';
import { COLORS } from '../config.js';
import { cellXY, ringOf, systemName } from '../world/generate.js';
import { circle, label } from '../view/world.js';

/** Size the backing store to the element at device resolution; returns CSS-pixel size. */
function prepare(canvas, mini) {
  const dpr = window.devicePixelRatio || 1;
  const w = canvas.clientWidth || (mini ? 84 : 600), h = canvas.clientHeight || (mini ? 84 : 300);
  canvas.width = Math.round(w * dpr); canvas.height = Math.round(h * dpr);
  const ctx = canvas.getContext('2d');
  ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  ctx.fillStyle = COLORS.bg; ctx.fillRect(0, 0, w, h);
  return { ctx, w, h };
}

export function drawSystemMap(canvas, game, { highlight, spots, mini = false }) {
  const { ctx, w, h } = prepare(canvas, mini);
  const sys = game.sys, t = game.ship.t;
  // Radial compression (r^0.6) so inner planets and outer ones are both readable.
  const size = Math.min(w, h) / 2 - (mini ? 4 : 16);
  const warp = (x, y) => {
    const r = hypot(x, y) || 1, k = (Math.pow(Math.min(r / sys.edge, 1.15), 0.6) * size) / r;
    return [w / 2 + x * k, h / 2 + y * k];
  };
  // Moons are spread out around their planet so they can be told apart and tapped.
  const place = (i) => {
    const b = sys.bodies[i], p = sys.body(i, t);
    if (b.parent < 0) return warp(p.x, p.y);
    const c = sys.body(b.parent, t), [cx, cy] = warp(c.x, c.y);
    const a = Math.atan2(p.y - c.y, p.x - c.x), r = (mini ? 6 : 17) + b.orbitR * (mini ? 0.002 : 0.009);
    return [cx + Math.cos(a) * r, cy + Math.sin(a) * r];
  };
  for (const b of sys.bodies) if (b.parent < 0 && b.orbitR) circle(ctx, w / 2, h / 2, Math.pow(b.orbitR / sys.edge, 0.6) * size, null, '#1e2a40');
  ctx.setLineDash([4, 5]);
  circle(ctx, w / 2, h / 2, size, null, 'rgba(183,156,255,0.4)');
  ctx.setLineDash([]);
  for (const belt of sys.belts) if (belt.parent < 0) circle(ctx, w / 2, h / 2, Math.pow(belt.r / sys.edge, 0.6) * size, null, 'rgba(140,142,160,0.3)', 4);
  if (spots) spots.length = 0;
  for (const b of sys.bodies) {
    const [x, y] = place(b.index);
    const r = b.isStar ? 7 : Math.max(2, Math.sqrt(b.R) * (mini ? 0.14 : 0.33));
    circle(ctx, x, y, r, b.color, b.station ? COLORS.teal : null, 1.5);
    spots?.push({ x, y, ref: { type: 'body', sysId: sys.id, index: b.index } });
    if (!mini) label(ctx, `${b.name}${b.station ? ' ⌂' : ''}`, x, y + r + 8, COLORS.ink, 10);
  }
  for (const o of sys.objects) {
    if (o.hidden) continue;
    const s = sys.objectAt(o, t), [x, y] = warp(s.x, s.y);
    circle(ctx, x, y, mini ? 1.5 : 3, COLORS.violet);
    spots?.push({ x, y, ref: { type: 'object', sysId: sys.id, id: o.id } });
  }
  const [sx, sy] = warp(game.ship.x, game.ship.y);
  circle(ctx, sx, sy, mini ? 3 : 4, COLORS.green);
  if (!mini) label(ctx, 'YOU', sx, sy - 11, COLORS.green, 10);
  if (highlight) {
    let x, y;
    if (highlight.body !== undefined) [x, y] = place(highlight.body);
    else { const p = highlight.at(t); [x, y] = warp(p.x, p.y); }
    circle(ctx, x, y, mini ? 8 : 13, null, COLORS.amber, 2);
    ctx.setLineDash([3, 4]); ctx.strokeStyle = COLORS.amber; ctx.lineWidth = 1;
    ctx.beginPath(); ctx.moveTo(sx, sy); ctx.lineTo(x, y); ctx.stroke(); ctx.setLineDash([]);
  }
}

export function drawGalaxyMap(canvas, game, { highlight, mini = false }) {
  const { ctx, w, h } = prepare(canvas, mini);
  const here = game.sys, at = cellXY(here.q, here.r);
  const step = mini ? 24 : 58;
  const pos = (q, r) => { const p = cellXY(q, r); return [w / 2 + (p.x - at.x) * step, h / 2 + (p.y - at.y) * step]; };
  const colors = { 0: COLORS.teal, 1: COLORS.ink, 2: COLORS.amber };
  for (let q = here.q - 6; q <= here.q + 6; q++) {
    for (let r = here.r - 4; r <= here.r + 4; r++) {
      const [x, y] = pos(q, r);
      if (x < -20 || x > w + 20 || y < -20 || y > h + 20) continue;
      const ring = ringOf(q, r);
      circle(ctx, x, y, game.visited.has(`${q},${r}`) ? 4 : 2.5, colors[ring] || COLORS.red);
      if (!mini && Math.abs(q - here.q) + Math.abs(r - here.r) <= 3) label(ctx, systemName(game.seed, q, r), x, y + 12, COLORS.dim, 9);
    }
  }
  circle(ctx, w / 2, h / 2, 8, null, COLORS.green, 1.5);
  if (highlight) {
    const [x, y] = pos(highlight.q, highlight.r);
    circle(ctx, x, y, 9, null, COLORS.amber, 2);
    ctx.strokeStyle = COLORS.amber; ctx.setLineDash([3, 4]);
    ctx.beginPath(); ctx.moveTo(w / 2, h / 2); ctx.lineTo(x, y); ctx.stroke(); ctx.setLineDash([]);
  }
  if (!mini) label(ctx, 'teal home · white ring 1 · amber ring 2 · red beyond', w / 2, h - 9, COLORS.dim, 9);
}
