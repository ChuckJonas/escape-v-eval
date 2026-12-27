import { DT, GEAR, TAU, clamp, dist, location, mix } from './world.js';
import { bodyType, formatDist, targetInfo, targetPosition } from './flight.js';
import { disk, makeSky, rocket } from './art.js';

const MINT = '#a2dac4',
  AMBER = '#edac79',
  CYAN = '#99c6df';
const mono = (size = 10) => size + 'px Plex, monospace';
const sans = (size, weight = 500) => weight + ' ' + size + 'px Space, sans-serif';

function line(ctx, x1, y1, x2, y2, color, width = 1, dash = []) {
  ctx.save();
  ctx.strokeStyle = color;
  ctx.lineWidth = width;
  ctx.setLineDash(dash);
  ctx.beginPath();
  ctx.moveTo(x1, y1);
  ctx.lineTo(x2, y2);
  ctx.stroke();
  ctx.restore();
}
function circle(ctx, x, y, r, color, fill = false, width = 1) {
  if (r <= 0 || !Number.isFinite(r)) return;
  ctx.beginPath();
  ctx.arc(x, y, r, 0, TAU);
  if (fill) {
    ctx.fillStyle = color;
    ctx.fill();
  } else {
    ctx.lineWidth = width;
    ctx.strokeStyle = color;
    ctx.stroke();
  }
}
function diamond(ctx, x, y, r, color, fill = false) {
  ctx.save();
  ctx.translate(x, y);
  ctx.rotate(Math.PI * 0.25);
  ctx.strokeStyle = color;
  ctx.fillStyle = color;
  ctx.lineWidth = 1;
  const a = r / Math.SQRT2;
  if (fill) ctx.fillRect(-a, -a, a * 2, a * 2);
  else ctx.strokeRect(-a, -a, a * 2, a * 2);
  ctx.restore();
}
function label(ctx, value, x, y, font, color, align = 'left') {
  ctx.save();
  ctx.font = font;
  ctx.fillStyle = color;
  ctx.textAlign = align;
  ctx.textBaseline = 'alphabetic';
  ctx.shadowBlur = 4;
  ctx.shadowColor = '#080e16';
  ctx.fillText(value, x, y);
  ctx.restore();
}
function bracket(ctx, x, y, size, color, length = 8) {
  ctx.strokeStyle = color;
  ctx.lineWidth = 1.2;
  for (const a of [-1, 1])
    for (const b of [-1, 1]) {
      ctx.beginPath();
      ctx.moveTo(x + a * (size - length), y + b * size);
      ctx.lineTo(x + a * size, y + b * size);
      ctx.lineTo(x + a * size, y + b * (size - length));
      ctx.stroke();
    }
}
export function setupCanvas(canvas, w, h, dpr = window.devicePixelRatio || 1) {
  const width = Math.max(1, Math.round(w * dpr)),
    height = Math.max(1, Math.round(h * dpr));
  if (canvas.width !== width || canvas.height !== height) {
    canvas.width = width;
    canvas.height = height;
  }
  const ctx = canvas.getContext('2d');
  ctx.setTransform(width / Math.max(1, w), 0, 0, height / Math.max(1, h), 0, 0);
  return ctx;
}

export class FlightView {
  constructor(canvas, scope, game) {
    this.el = canvas;
    this.scope = scope;
    this.game = game;
    this.cam = null;
    this.manual = null;
    this.overview = false;
    this.inset = false;
    this.resize();
  }
  resize() {
    const rect = this.el.getBoundingClientRect();
    this.w = Math.max(1, rect.width);
    this.h = Math.max(1, rect.height);
    this.mobile = this.w < 690;
    this.ctx = setupCanvas(this.el, this.w, this.h);
    this.sky = makeSky(this.w + 48, this.h + 48, this.game.world.seed, window.devicePixelRatio);
    this.camera(1, true);
  }
  setGame(game) {
    this.game = game;
    this.manual = null;
    this.overview = false;
    this.cam = null;
    this.resize();
  }
  measurePanels() {
    const origin = this.el.getBoundingClientRect();
    this.panels = ['telemetry', 'objective', 'comms', 'station-button', 'camera-tools', 'scope-card'].flatMap(
      (id) => {
        const box = document.getElementById(id).getBoundingClientRect();
        return box.width
          ? [
              {
                l: box.left - origin.left - 5,
                r: box.right - origin.left + 5,
                t: box.top - origin.top - 5,
                b: box.bottom - origin.top + 5,
              },
            ]
          : [];
      },
    );
  }
  clearBox(x, y, w, h) {
    return (
      x >= 6 &&
      y >= 6 &&
      x + w <= this.w - 6 &&
      y + h <= this.h - 6 &&
      !(this.panels || []).some((p) => x < p.r && x + w > p.l && y < p.b && y + h > p.t)
    );
  }
  get landingScale() {
    return (
      (this.mobile
        ? Math.min(this.w * 0.178, this.h * 0.182)
        : Math.min(this.h * 0.219, this.w * 0.148, 212)) / 108
    );
  }
  zoom(factor) {
    const sysScale = Math.min(this.w, this.h * 0.83) / (this.game.system.extent * 2);
    this.manual = clamp((this.manual ?? this.cam.scale) * factor, sysScale * 0.6, this.mobile ? 4 : 7);
  }
  camera(dt, instant = false) {
    const game = this.game,
      s = game.ship,
      w = this.w,
      h = this.h,
      sys = game.system,
      mobile = this.mobile;
    const tar = targetPosition(game.target, game.tick),
      nearest = s.landed || game.nearest,
      body = location(nearest, game.tick);
    const hit = !s.landed && this.prediction?.impact;
    const timeToHit = hit ? (hit.at - game.tick) * DT : Infinity;
    const closeBody = timeToHit < 7 ? hit.body : nearest,
      cp = closeBody === nearest ? body : location(closeBody, game.tick);
    const closeScale = this.landingScale * clamp(108 / closeBody.radius, 0.7, 1.65);
    const bx = mobile ? 0.293 : 0.424,
      by = mobile ? 0.55 : 0.571;
    // The ship and the contacted surface take priority on final approach.
    const padX = cp.x + ((0.5 - bx) * w) / closeScale,
      padY = cp.y + ((0.5 - by) * h) / closeScale;
    const dx = tar.x - s.x,
      dy = tar.y - s.y,
      tr = game.target.body?.radius || 0;
    let scale = Math.min(
      this.landingScale * 1.4,
      (w * (mobile ? 0.72 : 0.66)) / (Math.abs(dx) + tr * 1.7 + 40),
      (h * 0.49) / (Math.abs(dy) + tr * 1.7 + 40),
    );
    let x = s.x + dx * 0.43,
      y = s.y + dy * 0.43 - (h * 0.036) / scale;
    const nearMix = s.landed
      ? 1
      : Math.max(
          clamp(1 - game.altitude / (nearest.radius * 0.7 + 20), 0, 1),
          clamp(1 - timeToHit / 7, 0, 1),
        );
    scale = Math.exp(mix(Math.log(scale), Math.log(closeScale), nearMix));
    x = mix(x, padX, nearMix);
    y = mix(y, padY, nearMix);
    const extent = sys.extent,
      systemScale = Math.min((w * 0.88) / (extent * 2), (h * 0.84) / (extent * 2));
    if (this.manual !== null && !this.overview) {
      scale = this.manual;
      const toShip = clamp((scale / closeScale - 1) / 1.1, 0, 1);
      x = mix(x, s.x, toShip);
      y = mix(y, s.y, toShip);
      const toSystem = clamp((systemScale * 2.7 - scale) / (systemScale * 1.7), 0, 1);
      x = mix(x, sys.x, toSystem);
      y = mix(y, sys.y, toSystem);
    }
    if (this.overview) {
      const x0 = Math.min(sys.x - extent, s.x),
        x1 = Math.max(sys.x + extent, s.x);
      const y0 = Math.min(sys.y - extent, s.y),
        y1 = Math.max(sys.y + extent, s.y);
      scale = Math.min((w * 0.9) / (x1 - x0), (h * 0.82) / (y1 - y0));
      x = (x0 + x1) * 0.5;
      y = (y0 + y1) * 0.5;
    }
    if (!this.cam || instant) this.cam = { x, y, scale };
    else {
      const a = 1 - Math.exp(-dt * 5);
      this.cam.x = mix(this.cam.x, x, a);
      this.cam.y = mix(this.cam.y, y, a);
      this.cam.scale = Math.exp(mix(Math.log(this.cam.scale), Math.log(scale), a));
    }
    const sx = (w * (this.overview ? 0.47 : 0.41)) / this.cam.scale,
      sy = (h * (this.overview ? 0.46 : mobile ? 0.29 : 0.36)) / this.cam.scale;
    this.cam.x = clamp(this.cam.x, s.x - sx, s.x + sx);
    this.cam.y = clamp(this.cam.y, s.y - sy, s.y + sy);
    if (!this.overview) {
      // Reserve the actual panel footprints. Feather their side margins so the
      // camera already clears a panel before the ship reaches its corner.
      const p = this.pos(s);
      let top = 18,
        bottom = h - 18;
      for (const box of this.panels || []) {
        const gap = Math.max(box.l - p.x, p.x - box.r, 0);
        const weight = clamp((58 - gap) / 40, 0, 1);
        if (box.t < h * 0.14) top = Math.max(top, mix(18, box.b + 19, weight));
        if (box.b > h * 0.77) bottom = Math.min(bottom, mix(h - 18, box.t - 19, weight));
      }
      if (top <= bottom) this.cam.y += (p.y - clamp(p.y, top, bottom)) / this.cam.scale;
    }
    this.inset = this.cam.scale < (mobile ? 0.4 : 0.68);
  }
  pos(p) {
    return {
      x: this.w / 2 + (p.x - this.cam.x) * this.cam.scale,
      y: this.h / 2 + (p.y - this.cam.y) * this.cam.scale,
    };
  }
  visible(p, radius = 0) {
    return p.x > -radius && p.y > -radius && p.x < this.w + radius && p.y < this.h + radius;
  }
  draw(dt, prediction) {
    this.prediction = prediction;
    this.camera(dt);
    this.renderDelta = dt;
    const ctx = this.ctx,
      cam = this.cam,
      game = this.game,
      ship = game.ship,
      tick = game.tick;
    ctx.drawImage(
      this.sky,
      -24 - 10 * Math.sin(cam.x / 5000),
      -24 - 8 * Math.sin(cam.y / 5000),
      this.w + 48,
      this.h + 48,
    );
    this.drawGrid();
    const systems = [game.system];
    const nearEdge = dist(ship, game.system) > game.system.reach * 0.5;
    const candidates = [game.nearest.system, game.ref.system, game.target.body?.system || game.target.system];
    if (nearEdge || game.target.kind === 'sector' || cam.scale < this.landingScale * 0.24) {
      candidates.push(...game.world.neighbours(game.system));
    }
    for (const s of candidates) {
      if (s && !systems.includes(s) && this.visible(this.pos(s), s.extent * cam.scale)) systems.push(s);
    }
    const target = targetPosition(game.target, tick),
      tp = this.pos(target),
      sp = this.pos(ship),
      targetR = (game.target.body?.radius || 12) * cam.scale;
    for (const sys of systems) {
      for (const b of sys.bodies.slice(1)) {
        const parent = this.pos(location(sys.bodies[b.parent], tick)),
          r = b.orbit * cam.scale;
        if (!this.visible(parent, r + 1)) continue;
        ctx.save();
        ctx.setLineDash(b.parent === 0 ? [3, 6] : [3, 5]);
        circle(ctx, parent.x, parent.y, r, b.parent ? '#a1b8ba64' : '#859aab46', false, 0.9);
        ctx.restore();
      }
    }
    this.surveyZone(tp, sp);
    this.drawPrediction(prediction);
    this.bearing(sp, tp, targetR);
    const bodyLocations = [];
    for (const sys of systems)
      for (const b of sys.bodies) {
        const p = this.pos(location(b, tick)),
          r = b.radius * cam.scale;
        if (!this.visible(p, r * 1.9 + 10)) continue;
        disk(ctx, b, p.x, p.y, r);
        bodyLocations.push({ b, p, r });
      }
    const pad = game.startPad;
    if (systems.includes(pad.body.system)) this.drawPad(pad.body, pad.normal);
    if (ship.landed && (ship.landed !== pad.body || Math.abs(ship.normal - pad.normal) > 0.12))
      this.drawPad(ship.landed, ship.normal);
    for (const { b, p, r } of bodyLocations) {
      if (b === game.target.body) continue;
      if (b === ship.landed || b === game.nearest || (r > 4 && this.visible(p, -14))) this.bodyLabel(b, p, r);
    }
    const targetOnScreen = this.clearBox(tp.x - 3, tp.y - 3, 6, 6);
    if (game.target.kind === 'sector' && targetOnScreen) {
      diamond(ctx, tp.x, tp.y, Math.max(5, targetR * 0.55), AMBER);
      line(ctx, tp.x - 12, tp.y, tp.x - 5, tp.y, AMBER);
      line(ctx, tp.x + 5, tp.y, tp.x + 12, tp.y, AMBER);
    }
    if (targetOnScreen) this.targetLabel(tp, targetR, sp);
    this.drawShip(sp);
    if (!ship.landed && prediction?.impact) this.impactLabel(prediction.impact);
    if (!targetOnScreen) this.edgeTarget(sp, tp);
    this.drawScope();
  }
  drawGrid() {
    const { ctx, w, h, cam } = this,
      size = this.mobile ? 68 : 106;
    const xoff = (((-cam.x * cam.scale * 0.14) % size) + size) % size,
      yoff = (((-cam.y * cam.scale * 0.14) % size) + size) % size;
    for (let x = xoff; x < w; x += size) line(ctx, x, 0, x, h, '#91aac007', 0.7);
    for (let y = yoff; y < h; y += size) line(ctx, 0, y, w, y, '#91aac008', 0.7);
    ctx.fillStyle = '#9ba8bd26';
    for (let x = xoff; x < w; x += size)
      for (let y = yoff; y < h; y += size) {
        ctx.fillRect(x - 2.1, y, 4.2, 0.7);
        ctx.fillRect(x, y - 2.1, 0.7, 4.2);
      }
    for (let x = 18; x < w - 10; x += 25) {
      const l = Math.round((x - 18) / 25) % 4 ? 3 : 6;
      line(ctx, x, 0, x, l, '#8c9da23b', 0.7);
      line(ctx, x, h, x, h - l, '#8c9da237', 0.7);
    }
    for (let y = 21; y < h - 10; y += 25) {
      const l = Math.round((y - 21) / 25) % 4 ? 3 : 6;
      line(ctx, 0, y, l, y, '#8c9da237', 0.7);
      line(ctx, w, y, w - l, y, '#8c9da237', 0.7);
    }
  }
  drawPrediction(f) {
    if (!f) return;
    const { ctx, game } = this,
      ship = game.ship,
      tick = game.tick,
      sp = this.pos(ship);
    const points = f.points.filter((p) => p.tick > tick);
    if (!points.length) return;
    ctx.save();
    ctx.lineWidth = this.mobile ? 1 : 1.25;
    ctx.lineJoin = 'round';
    ctx.strokeStyle = ship.landed ? '#9acdb088' : '#9bdfbfdb';
    ctx.beginPath();
    ctx.moveTo(sp.x, sp.y);
    for (const p of points) {
      const v = this.pos(p);
      ctx.lineTo(v.x, v.y);
    }
    ctx.stroke();
    ctx.restore();
    let previousMark = sp;
    for (const p of f.marks) {
      if (p.tick <= tick + 22) continue;
      const v = this.pos(p);
      if (!this.visible(v, -12) || dist(previousMark, v) < (this.mobile ? 31 : 43)) continue;
      previousMark = v;
      circle(ctx, v.x, v.y, 2.3, '#9bc5b4', true);
      const left = v.x + 47 > this.w;
      const seconds = (p.tick - tick) * DT;
      label(
        ctx,
        '+' + seconds.toFixed(seconds < 4 ? 1 : 0) + 's',
        v.x + (left ? -6 : 6),
        v.y - 5,
        mono(this.mobile ? 9 : 10),
        '#abcaba',
        left ? 'right' : 'left',
      );
    }
    const ref = location(f.ref, tick);
    if (!ship.landed && f.ref === game.ref && dist(ship, ref) - f.ref.radius - GEAR < f.ref.radius * 4) {
      ctx.save();
      ctx.strokeStyle = '#82b6d1a0';
      ctx.setLineDash([2, 5]);
      ctx.lineWidth = 1.1;
      ctx.beginPath();
      ctx.moveTo(sp.x, sp.y);
      for (const p of points) {
        const v = this.pos({ x: ref.x + p.rx, y: ref.y + p.ry });
        ctx.lineTo(v.x, v.y);
      }
      ctx.stroke();
      ctx.restore();
    }
    const pass = f.closest;
    if (
      !ship.landed &&
      pass &&
      pass.tick > tick + 45 &&
      f.target === game.target &&
      pass.distance > 1 &&
      !f.beyondHorizon
    ) {
      const a = this.pos(pass),
        b = this.pos(pass.target);
      line(ctx, a.x, a.y, b.x, b.y, '#d9ad8069', 1, [2, 5]);
      diamond(ctx, b.x, b.y, 5, AMBER);
      circle(ctx, a.x, a.y, 3.5, MINT);
      if (
        dist(a, sp) > 42 &&
        !(f.impact && (f.impact.at - tick) * DT < 8) &&
        this.clearBox(a.x + 5, a.y, 60, 14)
      ) {
        label(
          ctx,
          'PASS +' + Math.round((pass.tick - tick) * DT) + 's',
          a.x + 6,
          a.y + 13,
          mono(this.mobile ? 9 : 10),
          '#d8b693',
        );
      }
    }
    if (f.thermalLoss) {
      const at = this.pos(f.thermalLoss);
      diamond(ctx, at.x, at.y, 4, '#e1aa85');
      label(ctx, 'THERMAL LIMIT', at.x + 8, at.y - 5, mono(9), '#dbb79a');
    }
  }
  surveyZone(tp, sp) {
    const { ctx, game, cam } = this,
      m = game.target;
    const stellar = m.kind === 'place' && m.body.kind === 'star';
    if (m.kind !== 'survey' && m.kind !== 'arc' && !stellar) return;
    const reach = stellar ? m.body.radius * 2.5 : m.kind === 'arc' ? m.high : game.scanRange;
    const r = (m.body.radius + GEAR + reach) * cam.scale;
    if (r < 20 || !this.visible(tp, r) || r > Math.max(this.w, this.h) * 1.4) return;
    ctx.save();
    ctx.setLineDash([1.5, 5]);
    circle(ctx, tp.x, tp.y, r, '#dbac7743', false, 0.9);
    ctx.restore();
    const angle = Math.atan2(sp.y - tp.y, sp.x - tp.x);
    const x = tp.x + r * Math.cos(angle),
      y = tp.y + r * Math.sin(angle);
    if (dist(sp, tp) > r + 15) {
      diamond(ctx, x, y, 3.4, '#d0a57d', true);
      if (!this.mobile && this.clearBox(x - 50, y + 5, 100, 17))
        label(ctx, 'SCAN LIMIT', x, y + 17, mono(9), '#bca78f', 'center');
    }
    if (m.kind === 'arc' && m.angle !== null) {
      ctx.beginPath();
      ctx.arc(tp.x, tp.y, r, m.angle - m.sweep, m.angle, m.sweep < 0);
      ctx.strokeStyle = MINT;
      ctx.lineWidth = 2;
      ctx.stroke();
    }
  }
  bearing(sp, tar, r) {
    const dx = tar.x - sp.x,
      dy = tar.y - sp.y,
      d = Math.hypot(dx, dy);
    if (d < r + 18) return;
    const ux = dx / d,
      uy = dy / d;
    line(
      this.ctx,
      sp.x + ux * 16,
      sp.y + uy * 16,
      tar.x - ux * (r + 11),
      tar.y - uy * (r + 11),
      '#e8a16f9c',
      1.2,
      [6, 7],
    );
    if (d > 90) {
      const x = sp.x + dx * 0.53,
        y = sp.y + dy * 0.53;
      const ctx = this.ctx;
      ctx.save();
      ctx.translate(x, y);
      ctx.rotate(Math.atan2(dy, dx));
      ctx.strokeStyle = '#e3ad82';
      ctx.lineWidth = 1.25;
      ctx.beginPath();
      ctx.moveTo(-3, -3);
      ctx.lineTo(1.5, 0);
      ctx.lineTo(-3, 3);
      ctx.stroke();
      ctx.restore();
    }
  }
  drawPad(body, normal) {
    const p = this.pos(location(body, this.game.tick)),
      r = body.radius * this.cam.scale,
      x = p.x + Math.cos(normal) * r,
      y = p.y + Math.sin(normal) * r;
    if (r < 22 || !this.visible({ x, y }, 20)) return;
    const ctx = this.ctx,
      z = clamp(this.cam.scale, 0.45, 3.2);
    ctx.save();
    ctx.translate(x, y);
    ctx.rotate(normal + Math.PI / 2);
    ctx.scale(z, z);
    ctx.fillStyle = '#293a3c';
    ctx.fillRect(-12, -0.5, 24, 2.4);
    ctx.fillStyle = '#a9bdb0';
    ctx.fillRect(-12, -1.2, 24, 1);
    for (const n of [-1, 1]) {
      ctx.fillStyle = '#657f79';
      ctx.fillRect(n * 10, -2.4, 1.2, 3.2);
      ctx.fillStyle = '#e9bd80';
      ctx.fillRect(n * 10, -3, 1.4, 1.2);
      ctx.fillStyle = '#55696b';
      ctx.fillRect(n * 6, 1, 1.6, 2.5);
    }
    ctx.restore();
  }
  bodyLabel(b, p, r) {
    const ctx = this.ctx,
      main = b === this.game.ship.landed || (b === this.game.nearest && r > 18);
    if (!main || r < 17) {
      if (!this.visible(p, -12)) return;
      label(ctx, b.name, p.x + r + 5, p.y + 4, sans(this.mobile ? 10 : 12), '#b8c6ce');
      if (!this.mobile || main)
        label(ctx, 'M ' + b.mass.toFixed(1), p.x + r + 5, p.y + 16, mono(8), '#8396a3');
      return;
    }
    const a = 2.42,
      lx = p.x + Math.cos(a) * (r + 4),
      ly = p.y + Math.sin(a) * (r + 4);
    let tx, ty, align;
    if (this.mobile) {
      tx = clamp(p.x - r * 0.68, 13, this.w - 116);
      ty = p.y + r + 30;
      align = 'left';
      line(ctx, lx, ly, tx - 5, ty - 15, '#a4b9be75');
      line(ctx, tx - 5, ty - 15, tx + 7, ty - 15, '#a4b9be75');
    } else {
      tx = Math.max(120, lx - 61);
      ty = ly + 33;
      align = 'right';
      line(ctx, lx, ly, lx - 21, ly + 21, '#afbfc17b');
      line(ctx, lx - 21, ly + 21, tx + 7, ly + 21, '#afbfc17b');
    }
    circle(ctx, lx, ly, 1.6, '#bed0c5', true);
    label(ctx, b.name, tx, ty, sans(this.mobile ? 18 : 25, 550), '#e0e8e6', align);
    label(
      ctx,
      bodyType(b).toUpperCase() + '  ·  M ' + b.mass.toFixed(1),
      tx,
      ty + (this.mobile ? 13 : 16),
      mono(this.mobile ? 8 : 9),
      '#a6b8be',
      align,
    );
  }
  targetLabel(p, radius, sp) {
    const { ctx, game, mobile, w, h } = this,
      r = Math.max(6, radius);
    bracket(ctx, p.x, p.y, r + (mobile ? 5 : 8), '#edac79b0', clamp(r * 0.22, 4, 13));
    const m = game.target,
      info = targetInfo(game.ship, m, game.tick),
      tagSize = mobile ? 9 : 10;
    const line2 =
      formatDist(info.distance) +
      '  /  ' +
      (info.closing >= 0 ? '+' : '−') +
      Math.abs(info.closing).toFixed(1) +
      ' m/s';
    ctx.font = mono(tagSize);
    const width = Math.max(ctx.measureText(line2).width + 2, m.name.length * (mobile ? 10 : 13), 78);
    const height = m.body ? (mobile ? 56 : 65) : 49,
      gap = mobile ? 10 : 16;
    const below = [clamp(p.x - width / 2, 9, w - width - 9), p.y + r + gap];
    const above = [below[0], p.y - r - gap - height];
    const right = [p.x + r + gap, p.y - height * 0.4],
      left = [p.x - r - gap - width, p.y - height * 0.4];
    const choices = mobile ? [below, above, left, right] : [right, left, below, above];
    const position =
      choices.find(
        ([x, y]) =>
          this.clearBox(x, y, width, height) &&
          !(sp.x > x - 9 && sp.x < x + width + 9 && sp.y > y - 7 && sp.y < y + height + 7),
      ) || below;
    const tx = clamp(position[0], 6, w - width - 6),
      ty = clamp(position[1], 8, h - height - 8);
    if (!this.tag || this.tag.target !== m) this.tag = { target: m, x: tx, y: ty };
    const a = 1 - Math.exp(-14 * this.renderDelta);
    this.tag.x = mix(this.tag.x, tx, a);
    this.tag.y = mix(this.tag.y, ty, a);
    const x = this.tag.x,
      y = this.tag.y;
    label(ctx, '◇  TARGET', x, y + 9, mono(tagSize), AMBER);
    label(ctx, m.name, x, y + (mobile ? 27 : 31), sans(mobile ? 19 : 24, 550), '#f1dec9');
    label(ctx, line2, x, y + (mobile ? 42 : 47), mono(tagSize), '#d5c0aa');
    if (m.body)
      label(ctx, 'M ' + m.body.mass.toFixed(1), x, y + (mobile ? 54 : 61), mono(mobile ? 8 : 9), '#aaaaa4');
  }
  drawShip(sp) {
    const { ctx, game, cam } = this,
      s = game.ship;
    const size = this.inset ? cam.scale * 0.95 : Math.max(this.mobile ? 1.0 : 1.14, cam.scale * 0.98);
    const correction = s.landed ? 9.4 * size - GEAR * cam.scale : 0;
    const sx = sp.x + Math.cos(s.angle) * correction,
      sy = sp.y + Math.sin(s.angle) * correction;
    rocket(ctx, sx, sy, s.angle, size, s.power, s.rcs, game.elapsed);
    if (this.inset) {
      bracket(ctx, sx, sy, 7.5, MINT, 3);
      const length = 10;
      line(
        ctx,
        sx + Math.cos(s.angle) * 8,
        sy + Math.sin(s.angle) * 8,
        sx + Math.cos(s.angle) * (8 + length),
        sy + Math.sin(s.angle) * (8 + length),
        MINT,
        1.5,
      );
    } else if (s.landed) {
      const n = this.mobile ? 12 : 22,
        x = sx - n - 8,
        y = sy - n - 7;
      line(ctx, sx - 4, sy - 6, x + 7, y, '#aac6b884');
      line(ctx, x + 7, y, x - 1, y, '#aac6b884');
      label(ctx, 'YOU', x - 5, y + 3, mono(this.mobile ? 8 : 10), '#c9e6d7', 'right');
    }
    if (!s.landed) {
      const ref = location(game.ref, game.tick),
        vx = s.vx - ref.vx,
        vy = s.vy - ref.vy,
        speed = Math.hypot(vx, vy);
      if (speed > 1.3) {
        const length = clamp(speed * 0.48 + 14, 18, 49),
          vx1 = sx + (vx / speed) * length,
          vy1 = sy + (vy / speed) * length;
        line(ctx, sx + (vx / speed) * 8, sy + (vy / speed) * 8, vx1, vy1, '#93c7df8a', 0.9);
        circle(ctx, vx1, vy1, 3.1, CYAN);
        line(ctx, vx1 - 5, vy1, vx1 - 3, vy1, CYAN);
        line(ctx, vx1 + 3, vy1, vx1 + 5, vy1, CYAN);
      }
    }
  }
  impactLabel(hit) {
    const t = Math.max(0, (hit.at - this.game.tick) * DT),
      b = hit.body,
      p = location(b, this.game.tick);
    const surface = this.pos({
      x: p.x + b.radius * Math.cos(hit.angle),
      y: p.y + b.radius * Math.sin(hit.angle),
    });
    const c =
      t < 6 && hit.result !== 'SAFE'
        ? hit.result === 'FATAL'
          ? '#f09888'
          : AMBER
        : hit.result === 'SAFE'
          ? MINT
          : '#c0cace';
    if (!this.visible(surface, 1)) return;
    const ctx = this.ctx,
      { x, y } = surface,
      sp = this.pos(this.game.ship);
    circle(ctx, x, y, 5.5, c);
    line(ctx, x - 3, y - 3, x + 3, y + 3, c);
    line(ctx, x - 3, y + 3, x + 3, y - 3, c);
    const speed = b.name + ' · ' + hit.speed.toFixed(1) + ' m/s',
      fs = this.mobile ? 9 : 10;
    ctx.font = mono(fs);
    const width = Math.ceil(ctx.measureText(speed).width) + 14,
      height = 34;
    const left = clamp(x - width / 2, 7, this.w - width - 7);
    const choices = [
      [left, y + 38],
      [left, y - height - 37],
      [x + 32, y - height - 8],
      [x - width - 32, y + 10],
    ];
    const position = choices.find(
      ([tx, ty]) =>
        this.clearBox(tx, ty, width, height) &&
        !(sp.x + 16 > tx && sp.x - 16 < tx + width && sp.y + 16 > ty && sp.y - 16 < ty + height),
    );
    if (!position) return;
    const [tx, ty] = position,
      edgeX = clamp(x, tx, tx + width),
      edgeY = clamp(y, ty, ty + height);
    line(ctx, x, y, edgeX, edgeY, c, 0.75);
    ctx.fillStyle = '#101a22ef';
    ctx.fillRect(tx, ty, width, height);
    ctx.strokeStyle = '#53646a';
    ctx.lineWidth = 0.7;
    ctx.strokeRect(tx, ty, width, height);
    label(ctx, hit.result + ' · ' + t.toFixed(1) + ' s', tx + 7, ty + 13, mono(fs + 1), c);
    label(ctx, speed, tx + 7, ty + 26, mono(fs), '#bdc9cc');
  }
  edgeTarget(sp, tp) {
    const { ctx, w, h, mobile } = this,
      dx = tp.x - sp.x,
      dy = tp.y - sp.y,
      length = Math.max(1, Math.hypot(dx, dy));
    const ux = dx / length,
      uy = dy / length,
      pad = mobile ? 14 : 24;
    const tx = Math.abs(ux) > 0.00001 ? ((ux > 0 ? w - pad : pad) - sp.x) / ux : 1e9;
    const ty = Math.abs(uy) > 0.00001 ? ((uy > 0 ? h - pad : pad) - sp.y) / uy : 1e9;
    let t = Math.min(tx, ty, length);
    // A HUD panel is also an edge of the usable plot. Put the bearing on its near side.
    for (const box of this.panels || []) {
      const ax = ux ? (box.l - 5 - sp.x) / ux : -Infinity,
        bx = ux ? (box.r + 5 - sp.x) / ux : Infinity;
      const ay = uy ? (box.t - 5 - sp.y) / uy : -Infinity,
        by = uy ? (box.b + 5 - sp.y) / uy : Infinity;
      if ((!ux && (sp.x < box.l || sp.x > box.r)) || (!uy && (sp.y < box.t || sp.y > box.b))) continue;
      const enter = Math.max(Math.min(ax, bx), Math.min(ay, by)),
        leave = Math.min(Math.max(ax, bx), Math.max(ay, by));
      if (enter > 12 && enter <= leave && enter < t) t = enter;
    }
    const x = sp.x + ux * t,
      y = sp.y + uy * t;
    ctx.save();
    ctx.translate(x, y);
    ctx.rotate(Math.atan2(dy, dx));
    ctx.fillStyle = AMBER;
    ctx.beginPath();
    ctx.moveTo(6, 0);
    ctx.lineTo(-6, -4.5);
    ctx.lineTo(-3, 0);
    ctx.lineTo(-6, 4.5);
    ctx.closePath();
    ctx.fill();
    ctx.restore();
    const info = targetInfo(this.game.ship, this.game.target, this.game.tick),
      name = this.game.target.name + ' · ' + formatDist(info.distance);
    const font = mono(mobile ? 10 : 11);
    ctx.font = font;
    const width = ctx.measureText(name).width + 4,
      lx = clamp(x - width / 2, 8, w - width - 8);
    const positions = [
      [lx, y + 9],
      [lx, y - 34],
      [x - width - 9, y - 11],
      [x + 9, y - 11],
    ];
    const [left, top] = positions.find(([a, b]) => this.clearBox(a, b, width, 25)) || [
      lx,
      clamp(y - uy * 35, 10, h - 35),
    ];
    label(ctx, name, left, top + 9, font, AMBER);
    label(
      ctx,
      (info.closing >= 0 ? '+' : '−') + Math.abs(info.closing).toFixed(1) + ' m/s',
      left,
      top + 22,
      mono(mobile ? 9 : 10),
      '#c6b8ab',
    );
  }
  drawScope() {
    const rect = this.scope.getBoundingClientRect();
    if (rect.width < 2 || rect.height < 2) return;
    if (!this.inset) {
      systemChart(this.scope, this.game, this.game.target, true);
      return;
    }
    const w = rect.width,
      h = rect.height,
      ctx = setupCanvas(this.scope, w, h),
      g = this.game,
      s = g.ship;
    ctx.fillStyle = '#0c131c';
    ctx.fillRect(0, 0, w, h);
    const near = g.nearest,
      p = location(near, g.tick),
      scale = clamp((Math.min(w, h) * 0.47) / (g.altitude + 14), 0.26, 1.8);
    if (g.altitude < 155)
      disk(ctx, near, w / 2 + (p.x - s.x) * scale, h * 0.5 + (p.y - s.y) * scale, near.radius * scale);
    const cx = w / 2,
      cy = h * 0.5,
      cr = h * 0.37;
    circle(ctx, cx, cy, cr, '#7190a44e', false, 0.8);
    for (let i = 0; i < 12; i++) {
      const a = (i * TAU) / 12;
      line(
        ctx,
        cx + Math.cos(a) * cr,
        cy + Math.sin(a) * cr,
        cx + Math.cos(a) * (cr + 2),
        cy + Math.sin(a) * (cr + 2),
        '#8297a880',
        0.75,
      );
    }
    const rp = location(g.ref, g.tick),
      va = Math.atan2(s.vy - rp.vy, s.vx - rp.vx);
    if (Math.hypot(s.vx - rp.vx, s.vy - rp.vy) > 0.2) {
      const x = cx + Math.cos(va) * cr,
        y = cy + Math.sin(va) * cr;
      circle(ctx, x, y, 3, CYAN);
      line(ctx, x - 5, y, x - 3, y, CYAN);
      line(ctx, x + 3, y, x + 5, y, CYAN);
    }
    rocket(ctx, cx, cy, s.angle, Math.min(1.7, h / 39), s.power, s.rcs, g.elapsed);
    label(ctx, Math.round(((s.angle * 180) / Math.PI + 450) % 360) + '°', 4, h - 4, mono(8), '#bbcfcb');
  }
}

export function systemChart(canvas, game, selected, mini = false) {
  const rect = canvas.getBoundingClientRect(),
    w = rect.width,
    h = rect.height;
  if (!w || !h) return [];
  const ctx = setupCanvas(canvas, w, h),
    sys = game.system,
    tick = game.tick,
    hits = [];
  const regional = !mini && (selected?.kind === 'sector' || (selected?.body && selected.body.system !== sys));
  const others = regional ? game.world.neighbours(sys) : [];
  const destination = selected?.system || selected?.body?.system;
  if (regional && destination !== sys && !others.includes(destination)) others.push(destination);
  const extent = regional ? Math.max(...others.map((n) => dist(n, sys))) * 1.07 : sys.extent;
  const scale = (mini ? Math.min(w * 0.85, h * 0.89) : Math.min(w * 0.9, h * 0.82)) / (2 * extent);
  const x0 = w * 0.5,
    y0 = h * (mini ? 0.5 : 0.53);
  const project = (p) => ({ x: x0 + (p.x - sys.x) * scale, y: y0 + (p.y - sys.y) * scale });
  ctx.fillStyle = '#0c131d';
  ctx.fillRect(0, 0, w, h);
  const lattice = mini ? 15 : 29;
  ctx.fillStyle = '#6c869636';
  for (let x = x0 % lattice; x < w; x += lattice)
    for (let y = y0 % lattice; y < h; y += lattice) ctx.fillRect(x, y, 1, 1);
  line(ctx, 0, y0, w, y0, '#849bb21b', 0.8, [3, 5]);
  line(ctx, x0, 0, x0, h, '#849bb21b', 0.8, [3, 5]);
  const colors = {
    ocean: '#95cabc',
    ochre: '#cda977',
    star: '#f5c483',
    ice: '#a6c1d4',
    ember: '#c68e78',
    stone: '#bcabc5',
  };
  const ship = project(game.ship);
  if (regional) {
    for (const s of [sys, ...others]) {
      const p = project(s);
      circle(ctx, p.x, p.y, s.bodies[4].orbit * scale, '#66849a49', false, 0.7);
      circle(ctx, p.x, p.y, 3.2, s === destination ? AMBER : '#c1b49e', true);
      label(ctx, s.name, p.x, p.y + 16, mono(10), '#c1cbd0', 'center');
      hits.push(s === sys ? { ...p, body: sys.star } : { ...p, system: s });
    }
    const t = project(targetPosition(selected, tick));
    line(ctx, ship.x, ship.y, t.x, t.y, '#c19b769b', 1, [3, 4]);
    diamond(ctx, t.x, t.y, 5.5, AMBER);
    label(ctx, selected.kind === 'sector' ? 'RELAY' : selected.name, t.x + 8, t.y - 4, mono(9), AMBER);
  } else {
    for (const b of sys.bodies.slice(1)) {
      const p = project(location(sys.bodies[b.parent], tick));
      circle(ctx, p.x, p.y, b.orbit * scale, mini ? '#788ca15c' : '#778da169', false, mini ? 0.7 : 1);
    }
    const nodes = [];
    for (const b of sys.bodies) {
      const p = project(location(b, tick)),
        r = mini ? (b.index ? 1.65 : 2.6) : Math.max(b.index ? 2.4 : 4, b.radius * scale * 0.98);
      circle(ctx, p.x, p.y, r, colors[b.kind], true);
      if (b === selected?.body) diamond(ctx, p.x, p.y, r + (mini ? 2.8 : 5), AMBER);
      nodes.push({ ...p, r, body: b });
      hits.push({ ...p, body: b });
    }
    if (!mini) {
      const zones = nodes.map((n) => ({
        x: n.x - n.r - 2,
        y: n.y - n.r - 2,
        w: n.r * 2 + 4,
        h: n.r * 2 + 4,
      }));
      const annotations = [
        { ...ship, r: 6, text: 'YOU', color: MINT },
        ...nodes.map((n) => ({
          ...n,
          text: n.body.name,
          color: n.body === selected?.body ? AMBER : '#bac5cd',
        })),
      ];
      for (const n of annotations) {
        const font = mono(9.5);
        ctx.font = font;
        const tw = ctx.measureText(n.text).width + 4,
          right = n.x + n.r + 4,
          left = n.x - n.r - tw - 3;
        const options = [
          [right, n.y - 14],
          [left, n.y - 14],
          [right, n.y + 3],
          [left, n.y + 3],
          [n.x - tw / 2, n.y + n.r + 7],
          [n.x - tw / 2, n.y - n.r - 19],
          [right + 5, n.y + 19],
          [left - 5, n.y - 24],
        ];
        const position = options.find(
          ([x, y]) =>
            x > 3 &&
            y > 2 &&
            x + tw < w - 3 &&
            y + 13 < h - 2 &&
            !zones.some((z) => x < z.x + z.w && x + tw > z.x && y < z.y + z.h && y + 12 > z.y),
        );
        if (!position) continue;
        const [x, y] = position;
        line(ctx, n.x, n.y, clamp(n.x, x, x + tw), clamp(n.y, y, y + 12), '#8c9ea65e', 0.65);
        label(ctx, n.text, x + 2, y + 10, font, n.color);
        zones.push({ x, y, w: tw, h: 13 });
      }
    }
  }
  bracket(ctx, ship.x, ship.y, mini ? 3.5 : 6.5, MINT, mini ? 1.7 : 3);
  if (!mini && regional) label(ctx, 'YOU', ship.x - 9, ship.y + 4, mono(9), MINT, 'right');
  return hits;
}
