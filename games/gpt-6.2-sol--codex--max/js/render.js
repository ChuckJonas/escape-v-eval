import { bodyState, clamp, distance, rangeText, STEP, TAU } from './flight.js';

const ORANGE = '#ff9b73';
const MINT = '#83e6d4';
const WHITE = '#f3f4f3';
const MUTED = '#a7b4cc';
const AMBER = '#ffd494';
const RED = '#ff8792';
const FONT = 'Plex, monospace';
const DISPLAY = 'Space, sans-serif';
const reducedMotion = matchMedia('(prefers-reduced-motion: reduce)');
const image = file => {
  const img = new Image();
  img.src = new URL('../assets/' + file, import.meta.url);
  return img;
};
const textures = { sky: image('deep-field.webp'), kepler: image('kepler.webp'), rock: image('iona.webp') };
const filledTextures = new Map();

function canvasScale(canvas) {
  const { width, height } = canvas.getBoundingClientRect();
  const dpr = Math.min(4, window.devicePixelRatio || 1);
  const realWidth = Math.max(1, Math.round(width * dpr));
  const realHeight = Math.max(1, Math.round(height * dpr));
  if (canvas.width !== realWidth || canvas.height !== realHeight) {
    canvas.width = realWidth;
    canvas.height = realHeight;
  }
  const ctx = canvas.getContext('2d');
  ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  return { ctx, width, height, dpr };
}

function text(ctx, value, x, y, { color = WHITE, size = 11, align = 'left', display = false, halo = false, track = 0 } = {}) {
  ctx.save();
  ctx.font = (display ? '700 ' : '') + size + 'px ' + (display ? DISPLAY : FONT);
  ctx.fillStyle = color;
  ctx.textAlign = align;
  ctx.letterSpacing = track + 'px';
  if (halo) {
    ctx.lineWidth = 3.6;
    ctx.strokeStyle = 'rgba(6,10,20,.91)';
    ctx.lineJoin = 'round';
    ctx.strokeText(value, x, y);
  }
  ctx.fillText(value, x, y);
  ctx.restore();
}

function ring(ctx, x, y, r, color, start = 0, end = TAU) {
  ctx.beginPath();
  ctx.arc(x, y, r, start, end);
  ctx.strokeStyle = color;
  ctx.stroke();
}

function line(ctx, x, y, toX, toY, color) {
  ctx.beginPath();
  ctx.moveTo(x, y);
  ctx.lineTo(toX, toY);
  ctx.strokeStyle = color;
  ctx.stroke();
}

function diamond(ctx, x, y, r, color, fill = false) {
  ctx.beginPath();
  ctx.moveTo(x, y - r);
  ctx.lineTo(x + r, y);
  ctx.lineTo(x, y + r);
  ctx.lineTo(x - r, y);
  ctx.closePath();
  if (fill) {
    ctx.fillStyle = color;
    ctx.fill();
  } else {
    ctx.strokeStyle = color;
    ctx.stroke();
  }
}

function corners(ctx, x, y, r, color, length) {
  ctx.strokeStyle = color;
  ctx.beginPath();
  for (const a of [-1, 1]) {
    for (const b of [-1, 1]) {
      const h = x + a * r;
      const v = y + b * r;
      ctx.moveTo(h - a * length, v);
      ctx.lineTo(h, v);
      ctx.lineTo(h, v - b * length);
    }
  }
  ctx.stroke();
}

function vector(ctx, x, y, theta, len, color, dashed = false) {
  const c = Math.cos(theta);
  const s = Math.sin(theta);
  const toX = x + len * c;
  const toY = y + len * s;
  if (dashed) ctx.setLineDash([3, 4]);
  line(ctx, x, y, toX, toY, color);
  ctx.setLineDash([]);
  ctx.beginPath();
  ctx.moveTo(toX - 6 * c - 3 * s, toY - 6 * s + 3 * c);
  ctx.lineTo(toX, toY);
  ctx.lineTo(toX - 6 * c + 3 * s, toY - 6 * s - 3 * c);
  ctx.strokeStyle = color;
  ctx.stroke();
}

function polygon(ctx, vertices, color, stroke) {
  ctx.beginPath();
  ctx.moveTo(vertices[0][0], vertices[0][1]);
  for (const [x, y] of vertices.slice(1)) ctx.lineTo(x, y);
  ctx.closePath();
  ctx.fillStyle = color;
  ctx.fill();
  if (stroke) {
    ctx.strokeStyle = stroke;
    ctx.stroke();
  }
}

function flame(ctx, x, y, angle, length, width, hot, cold) {
  if (length <= .15) return;
  ctx.save();
  ctx.translate(x, y);
  ctx.rotate(angle);
  const glow = ctx.createLinearGradient(0, 0, length, 0);
  glow.addColorStop(0, '#f4fbff');
  glow.addColorStop(.21, hot);
  glow.addColorStop(.58, cold);
  glow.addColorStop(1, 'transparent');
  ctx.beginPath();
  ctx.moveTo(0, -width / 2);
  ctx.quadraticCurveTo(length * .48, -width * .63, length, 0);
  ctx.quadraticCurveTo(length * .48, width * .63, 0, width / 2);
  ctx.closePath();
  ctx.fillStyle = glow;
  ctx.fill();
  ctx.restore();
}

function rocket(ctx, x, y, theta, scale, ship, time) {
  ctx.save();
  ctx.translate(x, y);
  ctx.rotate(theta);
  ctx.scale(scale, scale);
  const flutter = reducedMotion.matches ? 1 : 1 + .095 * Math.sin(time * 73) + .048 * Math.sin(time * 113);
  const power = ship.throttle;
  if (power > .002) {
    flame(ctx, -11, 0, Math.PI, (12 + power * 28) * power * flutter, 3.4 + power * 5, '#ffc08d', '#f76b4b');
    flame(ctx, -11, 0, Math.PI, (6 + 12 * power) * power * flutter, 2 + power * 2.1, '#b5e6ff', '#e796ab');
  }
  if (Math.abs(ship.rcs) > .01) {
    const side = Math.sign(ship.rcs);
    const thrust = Math.abs(ship.rcs);
    flame(ctx, 5, -side * 3.2, -side * Math.PI / 2, 10 * thrust * flutter, 2.5 + thrust, '#a7ffeb', '#5bcbf1');
    flame(ctx, -6.5, side * 4, side * Math.PI / 2, 10 * thrust * flutter, 2.5 + thrust, '#a7ffeb', '#5bcbf1');
  }
  ctx.lineWidth = .66;
  polygon(ctx, [[-10, -2.4], [-12, -2.9], [-12.3, 2.9], [-10, 2.4]], '#59667a', '#b5c1cb');
  polygon(ctx, [[-1.5, -2.5], [-5.8, -6.8], [-10.4, -7.5], [-9.2, -3]], '#e0dfd4', '#0d1926');
  polygon(ctx, [[-1.5, 2.5], [-5.8, 6.8], [-10.4, 7.5], [-9.2, 3]], '#a3b5bd', '#0d1926');
  const shell = ctx.createLinearGradient(0, -5.2, 0, 5.2);
  shell.addColorStop(0, '#fff2cd');
  shell.addColorStop(.5, '#e4e3d7');
  shell.addColorStop(1, '#8398a9');
  polygon(ctx, [[11.7, 0], [7.4, -2.35], [1, -4], [-8.7, -4], [-10.5, -2.2], [-10.5, 2.2], [-8.7, 4], [1, 4], [7.4, 2.35]], shell, '#101726');
  polygon(ctx, [[8.3, 0], [4, -1.65], [1.6, -1.6], [1.6, 1.6], [4, 1.65]], '#1d3549', '#43596d');
  line(ctx, -4, -3.6, -4, 3.6, '#ee8462');
  line(ctx, -7.9, -6.95, -7.9, -4.6, '#d87453');
  line(ctx, -7.9, 6.95, -7.9, 4.6, '#d87453');
  line(ctx, .2, -3.25, -2.9, -3.25, '#fff9df');
  ctx.restore();
}

function planetTexture(body) {
  const base = textures[body.asset];
  if (!base?.naturalWidth) return null;
  if (body.id === '0/home' || body.id === '0/relay') return base;
  const key = body.asset + body.palette.tint;
  if (!filledTextures.has(key)) {
    const canvas = document.createElement('canvas');
    canvas.width = canvas.height = 512;
    const ctx = canvas.getContext('2d');
    ctx.drawImage(base, 0, 0, 512, 512);
    ctx.globalCompositeOperation = 'source-atop';
    ctx.fillStyle = body.palette.tint + (body.asset === 'rock' ? '49' : '69');
    ctx.fillRect(0, 0, 512, 512);
    filledTextures.set(key, canvas);
  }
  return filledTextures.get(key);
}

function starDisk(ctx, x, y, r, body) {
  const cool = body.palette.light === '#a7d4ea';
  const haze = ctx.createRadialGradient(x, y, r * .56, x, y, r * 2.75);
  haze.addColorStop(0, cool ? '#acccf897' : '#ffa158ad');
  haze.addColorStop(.28, cool ? '#609efa3e' : '#ff6c404d');
  haze.addColorStop(.62, cool ? '#547eee0f' : '#ff783a15');
  haze.addColorStop(1, 'transparent');
  ctx.fillStyle = haze;
  ctx.fillRect(x - r * 2.75, y - r * 2.75, r * 5.5, r * 5.5);
  const surface = ctx.createRadialGradient(x - r * .25, y - r * .33, 0, x, y, r);
  surface.addColorStop(0, '#fff7de');
  surface.addColorStop(.68, cool ? '#bfdbff' : '#ffc681');
  surface.addColorStop(1, cool ? '#77a4f4' : '#f88b4a');
  ctx.fillStyle = surface;
  ctx.beginPath();
  ctx.arc(x, y, r, 0, TAU);
  ctx.fill();
  ring(ctx, x, y, r + .6, cool ? '#e6f1fe99' : '#ffdc9fb0');
}

function bodyDisk(ctx, x, y, radius, body, time, atmosphere = true) {
  const r = Math.max(.85, radius);
  if (!body.parent) {
    starDisk(ctx, x, y, r, body);
    return;
  }
  if (r < 3.4) {
    ctx.fillStyle = body.palette.light;
    ctx.beginPath();
    ctx.arc(x, y, r, 0, TAU);
    ctx.fill();
    return;
  }
  if (atmosphere && body.asset === 'kepler') {
    const glow = ctx.createRadialGradient(x, y, r * .957, x, y, r * 1.14);
    glow.addColorStop(0, body.palette.light + '55');
    glow.addColorStop(.27, body.palette.tint + '3e');
    glow.addColorStop(1, 'transparent');
    ctx.fillStyle = glow;
    ctx.fillRect(x - r * 1.14, y - r * 1.14, r * 2.28, r * 2.28);
  }
  if (body.rings) {
    ctx.save();
    ctx.translate(x, y);
    ctx.rotate(-.42);
    for (const [size, a] of [[1.43, '36'], [1.59, '62'], [1.74, '31']]) {
      ctx.beginPath();
      ctx.ellipse(0, 0, r * size, r * .34 * size, 0, 0, TAU);
      ctx.lineWidth = Math.max(.65, r * .036);
      ctx.strokeStyle = body.palette.light + a;
      ctx.stroke();
    }
    ctx.restore();
  }
  ctx.save();
  ctx.translate(x, y);
  ctx.beginPath();
  ctx.arc(0, 0, r, 0, TAU);
  ctx.clip();
  const sprite = planetTexture(body);
  if (sprite) {
    ctx.rotate(time * body.spin);
    ctx.drawImage(sprite, -r * 1.014, -r * 1.014, r * 2.028, r * 2.028);
  } else {
    const fill = ctx.createRadialGradient(r * .42, -r * .53, 0, 0, 0, r);
    fill.addColorStop(0, body.palette.light);
    fill.addColorStop(.73, body.palette.tint);
    fill.addColorStop(1, body.palette.shade);
    ctx.fillStyle = fill;
    ctx.fillRect(-r, -r, 2 * r, 2 * r);
  }
  ctx.restore();
  ctx.lineWidth = .8;
  ring(ctx, x, y, r, body.palette.light + '55', -2.58, .28);
}

function stellarGrid(ctx, w, h, x = 0, y = 0, block = 74) {
  ctx.lineWidth = 1;
  ctx.beginPath();
  for (let j = x % block; j < w; j += block) {
    ctx.moveTo(j, 0);
    ctx.lineTo(j, h);
  }
  for (let j = y % block; j < h; j += block) {
    ctx.moveTo(0, j);
    ctx.lineTo(w, j);
  }
  ctx.strokeStyle = '#a4b3ef09';
  ctx.stroke();
  ctx.fillStyle = '#94aad135';
  for (let i = x % block; i < w; i += block) {
    for (let j = y % block; j < h; j += block) ctx.fillRect(i - .5, j - .5, 1, 1);
  }
}

function targetBracket(ctx, x, y, r, label, detail, mass, w, h, compact) {
  const pad = clamp(r + (compact ? 6 : 10), 11, compact ? 52 : 107);
  const inset = compact ? 9 : 22;
  const top = compact ? 135 : 148;
  const bottom = h - (compact ? 73 : 45);
  ctx.lineWidth = 1.2;
  if (x < inset || x > w - inset || y < top || y > bottom) {
    const cx = w / 2;
    const cy = (top + bottom) / 2;
    const dx = x - cx;
    const dy = y - cy;
    const hit = Math.min((cx - inset) / Math.max(1, Math.abs(dx)), (cy - top) / Math.max(1, Math.abs(dy)), 1);
    const edgeX = clamp(cx + dx * hit, inset + 8, w - inset - 8);
    const edgeY = clamp(cy + dy * hit, top + 9, bottom - 8);
    const heading = Math.atan2(dy, dx);
    vector(ctx, edgeX - Math.cos(heading) * 13, edgeY - Math.sin(heading) * 13, heading, 13, ORANGE);
    const labelX = clamp(edgeX, compact ? 67 : 115, w - (compact ? 67 : 115));
    const labelY = edgeY < cy ? edgeY + 15 : edgeY - 25;
    text(ctx, label, labelX, labelY, { color: ORANGE, size: compact ? 10 : 13, align: 'center', halo: true, track: .6 });
    text(ctx, detail, labelX, labelY + 13, { color: WHITE, size: compact ? 8 : 10, align: 'center', halo: true });
    return;
  }
  corners(ctx, x, y, pad, ORANGE, compact ? 7 : 11);
  if (compact || x + pad + 163 > w) {
    const placeX = clamp(x, compact ? 72 : 100, w - (compact ? 72 : 100));
    text(ctx, label, placeX, y - pad - 22, { color: ORANGE, size: compact ? 12 : 16, align: 'center', display: true, halo: true, track: .9 });
    text(ctx, detail, placeX, y - pad - 9, { color: WHITE, size: compact ? 9 : 11, align: 'center', halo: true });
    if (mass) text(ctx, mass, placeX, y + pad + 15, { color: MUTED, size: compact ? 8 : 10, align: 'center', halo: true });
  } else {
    line(ctx, x + pad, y - 12, x + pad + 14, y - 12, ORANGE + '8d');
    text(ctx, label, x + pad + 21, y - 10, { color: ORANGE, size: 19, display: true, halo: true, track: .8 });
    text(ctx, detail, x + pad + 21, y + 8, { color: WHITE, size: 11, halo: true });
    if (mass) text(ctx, mass, x + pad + 21, y + 25, { color: MUTED, size: 10, halo: true });
  }
}

export function massText(body) {
  return body.mass < .1 ? body.mass.toFixed(3) + ' M₀' : body.mass.toFixed(2) + ' M₀';
}

export class View {
  constructor(canvas, attitudeCanvas) {
    this.canvas = canvas;
    this.attitudeCanvas = attitudeCanvas;
    this.camera = null;
    this.manual = null;
    this.systemHeld = false;
    this.w = 0;
    this.h = 0;
    this.compact = false;
    this.shownZoom = 1;
    this.sky = null;
    this.explosion = null;
  }

  reset() {
    this.camera = null;
    this.manual = null;
    this.explosion = null;
    this.attitudeTime = null;
  }

  systemScale(flight) {
    const bound = flight.system.extent * 2.22;
    return Math.min(this.w / bound, this.h * (this.compact ? .72 : .83) / bound);
  }

  adjustZoom(factor, flight) {
    if (!this.camera) return;
    this.manual = clamp((this.manual || this.camera.z) * factor, this.systemScale(flight) * .9, this.compact ? 1.8 : 3);
  }

  aim(flight, ship, target, elapsed, playTime) {
    const w = this.w;
    const h = this.h;
    const narrow = this.compact;
    const close = Math.min(w * .000825, h * .001045, 1.03);
    const defaultAnchor = { x: w * (narrow ? .285 : .405), y: h * (narrow ? .60 : .545) };
    let focusX = ship.x;
    let focusY = ship.y;
    let anchor = defaultAnchor;
    let auto = close;

    const danger = flight.forecast?.impact;
    const remaining = danger ? danger.time - playTime : Infinity;
    if (this.systemHeld) {
      const { system } = flight;
      const dx = ship.x - system.x;
      const dy = ship.y - system.y;
      auto = Math.min(this.systemScale(flight), w * .44 / Math.max(1, Math.abs(dx)), h * .39 / Math.max(1, Math.abs(dy)));
      focusX = system.x;
      focusY = system.y;
      anchor = { x: w * .5, y: h * (narrow ? .57 : .51) };
    } else if (this.manual !== null) {
      auto = this.manual;
      anchor = { x: w * .5, y: h * (narrow ? .59 : .52) };
    } else if (ship.landed) {
      if (target.x < ship.x) anchor = { x: w * (narrow ? .66 : .59), y: defaultAnchor.y };
    } else if (remaining < 5.3 && remaining > 0) {
      auto = close * (narrow ? 1.29 : 1.32);
      anchor = { x: w * .49, y: h * (narrow ? .59 : .51) };
      focusX += (danger.x - ship.x) * .23;
      focusY += (danger.y - ship.y) * .23;
    } else {
      const dx = target.x - ship.x;
      const dy = target.y - ship.y;
      const fitX = w * (narrow ? .61 : .66) / Math.max(1, Math.abs(dx));
      const fitY = h * (narrow ? .45 : .61) / Math.max(1, Math.abs(dy));
      auto = Math.max(this.systemScale(flight) * .74, Math.min(fitX, fitY, close));
      focusX = ship.x + dx * .38;
      focusY = ship.y + dy * .30;
      anchor = { x: w * .5, y: h * (narrow ? .56 : .53) };
    }

    const zoomEase = 1 - Math.exp(-elapsed * 6.2);
    const z = this.camera ? this.camera.z * (auto / this.camera.z) ** zoomEase : auto;
    const toX = focusX + (w * .5 - anchor.x) / z;
    const toY = focusY + (h * .5 - anchor.y) / z;
    const smooth = 1 - Math.exp(-elapsed * 4.8);
    const x = this.camera ? this.camera.x + (toX - this.camera.x) * smooth : toX;
    const y = this.camera ? this.camera.y + (toY - this.camera.y) * smooth : toY;
    const headingSpace = narrow ? Math.min(97, h * .23) : Math.min(96, h * .19);
    this.camera = {
      x: clamp(x, ship.x - (w * .5 - 22) / z, ship.x + (w * .5 - 22) / z),
      y: clamp(y, ship.y - (h * .5 - 38) / z, ship.y + (h * .5 - headingSpace) / z),
      z
    };
    this.shownZoom = z / close;
  }

  screen(p) {
    return {
      x: (p.x - this.camera.x) * this.camera.z + this.w / 2,
      y: (p.y - this.camera.y) * this.camera.z + this.h / 2
    };
  }

  drawSky(ctx, dpr) {
    const { w, h } = this;
    const resolution = Math.min(2, dpr);
    if (this.sky?.width !== w || this.sky?.height !== h || this.sky?.resolution !== resolution ||
        this.sky?.loaded !== Boolean(textures.sky.naturalWidth)) {
      const canvas = document.createElement('canvas');
      canvas.width = Math.ceil(w * resolution);
      canvas.height = Math.ceil(h * resolution);
      const c = canvas.getContext('2d');
      c.scale(resolution, resolution);
      c.fillStyle = '#0a101c';
      c.fillRect(0, 0, w, h);
      const source = textures.sky;
      if (source.naturalWidth) {
        const scale = Math.max(w / source.naturalWidth, h / source.naturalHeight);
        c.globalAlpha = .93;
        c.drawImage(source, (w - source.naturalWidth * scale) / 2, (h - source.naturalHeight * scale) / 2, source.naturalWidth * scale, source.naturalHeight * scale);
        c.globalAlpha = 1;
        c.fillStyle = '#141d432c';
        c.fillRect(0, 0, w, h);
      }
      this.sky = { canvas, width: w, height: h, resolution, loaded: Boolean(source.naturalWidth) };
    }
    ctx.drawImage(this.sky.canvas, 0, 0, w, h);
    stellarGrid(ctx, w, h, 24 - this.camera.x * this.camera.z * .017, 23 - this.camera.y * this.camera.z * .017, this.compact ? 46 : 77);
    ctx.strokeStyle = '#9baed634';
    ctx.lineWidth = 1;
    ctx.strokeRect(.5, .5, w - 1, h - 1);
  }

  draw(flight, elapsed, alpha, wallTime) {
    const { ctx, width, height, dpr } = canvasScale(this.canvas);
    this.w = width;
    this.h = height;
    this.compact = width <= 760;
    if (width < 1 || height < 1) return;
    const time = Math.max(0, flight.t - STEP * (1 - alpha));
    const s = flight.ship;
    const previous = flight.previous;
    const blending = s.landed === previous.landed && !flight.dead;
    const ship = blending ? {
      ...s, x: previous.x + (s.x - previous.x) * alpha, y: previous.y + (s.y - previous.y) * alpha,
      angle: previous.angle + Math.atan2(Math.sin(s.angle - previous.angle), Math.cos(s.angle - previous.angle)) * alpha
    } : s;
    const target = flight.targetData(time, ship);
    this.aim(flight, ship, target, elapsed, time);
    this.drawSky(ctx, dpr);

    const z = this.camera.z;
    const onScreen = this.screen(ship);
    const targetPoint = this.screen(target);
    const localFrame = bodyState(flight.reference, time);
    const localPos = this.screen(localFrame);
    const current = flight.system;
    const bodies = [];
    for (let n = Math.max(0, current.index - 1); n <= current.index + 1; n++) {
      const starSystem = flight.universe.system(n);
      for (const body of starSystem.bodies) {
        const world = bodyState(body, time);
        const point = this.screen(world);
        const r = body.r * z;
        const margin = r * (body.rings || !body.parent ? 2.4 : 1.14) + 38;
        const visible = point.x + margin >= 0 && point.x - margin <= width && point.y + margin >= 0 && point.y - margin <= height;
        if (visible) bodies.push({ body, point, r });
        if (!body.parent || n !== current.index || body.orbit * z < 26) continue;
        const anchor = this.screen(bodyState(body.parent, time));
        const orbit = body.orbit * z;
        if (distance(anchor.x - width / 2, anchor.y - height / 2) > orbit + Math.hypot(width, height)) continue;
        ctx.lineWidth = .9;
        ctx.setLineDash(body.id === target.body.id ? [3, 7] : []);
        const bright = this.systemHeld || body.id === target.body.id;
        ring(ctx, anchor.x, anchor.y, orbit, bright ? '#8295c147' : '#8295c126');
        ctx.setLineDash([]);
      }
    }

    if (!this.systemHeld && flight.reference.parent && flight.reference.r * z > 14) {
      ctx.lineWidth = .8;
      ctx.setLineDash([2, 5]);
      ring(ctx, localPos.x, localPos.y, (flight.reference.r + 37) * z, '#87dbd43f');
      ctx.setLineDash([]);
    }

    for (const { body, point, r } of bodies) {
      if (body.hazard && (this.systemHeld || r < 120) && r > 3) {
        ctx.lineWidth = .85;
        ctx.setLineDash([3, 6]);
        ring(ctx, point.x, point.y, r + body.hazard.width * z, '#e7876963');
        ctx.setLineDash([]);
      }
      bodyDisk(ctx, point.x, point.y, r, body, time);
      const inFocus = body.sector === current.index || !body.parent || r > 22;
      if (inFocus && body.id !== target.body.id && (this.systemHeld || r > 15) && point.x > 4 - r && point.x < width - 4 + r &&
          point.y > 101 - r && point.y < height - 32 + r) {
        this.bodyLabel(ctx, body, point, r);
      }
    }

    if (this.systemHeld) {
      for (const node of flight.universe.destinations(current.index).filter(b => b.virtual)) {
        const p = this.screen(node);
        if (p.x > 0 && p.x < width && p.y > 0 && p.y < height) diamond(ctx, p.x, p.y, 5, ORANGE);
      }
    }
    if (!flight.dead) {
      this.drawPaths(ctx, flight, ship, onScreen, localPos, time);
      if (!this.systemHeld) this.drawCue(ctx, flight, onScreen, targetPoint, time);
      const speed = flight.sense(time, ship);
      const local = speed.strongest;
      const rvX = ship.vx - local.vx;
      const rvY = ship.vy - local.vy;
      if (!ship.landed && distance(rvX, rvY) > 2 && !this.systemHeld) {
        vector(ctx, onScreen.x, onScreen.y, Math.atan2(rvY, rvX), this.compact ? 22 : 31, '#8fe9d49e', true);
      }
      const size = this.systemHeld ? .56 : clamp(.61 + z * .22, .67, 1.19);
      ctx.lineWidth = 1;
      const bracket = this.compact ? 12 : 17;
      corners(ctx, onScreen.x, onScreen.y, bracket, '#c6efe5b9', this.compact ? 4 : 5);
      rocket(ctx, onScreen.x, onScreen.y, ship.angle, size, ship, wallTime);
      if (ship.landed && !this.systemHeld) {
        text(ctx, 'LANDED', onScreen.x + bracket + 6, onScreen.y + bracket + 6, {
          color: MINT, size: this.compact ? 8 : 10, halo: true, track: .6
        });
      }
    } else {
      this.drawExplosion(ctx, onScreen, wallTime);
    }

    if (target.body.virtual) {
      diamond(ctx, targetPoint.x, targetPoint.y, Math.max(4, Math.min(target.body.r * z * .25, 14)), ORANGE);
    }
    const closing = Math.abs(target.closing) < .05 ? '0.0' : (target.closing > 0 ? '+' : '−') + Math.abs(target.closing).toFixed(1);
    targetBracket(ctx, targetPoint.x, targetPoint.y, target.body.virtual ? 9 : target.body.r * z, target.body.name.toUpperCase(),
      rangeText(target.range) + '  /  ' + closing + ' km/s',
      target.body.virtual ? 'SECTOR BOUNDARY' : massText(target.body) + '  ·  ' + target.body.kind.toUpperCase(),
      width, height, this.compact);
    this.drawInset(flight, ship, localFrame, wallTime);
  }

  bodyLabel(ctx, body, p, r) {
    const large = r > 85;
    const w = this.w;
    const h = this.h;
    const left = large && p.x - r > (this.compact ? 67 : 175);
    const direction = left ? -1 : 1;
    let x = p.x + (r + (this.compact ? 10 : 20)) * direction;
    let y = p.y + (large ? -r * .11 : r * .55 + 7);
    if (large && this.compact) {
      x = clamp(p.x + r * .47, 24, w - 122);
      y = clamp(p.y + r * .60, 170, h - 87);
    }
    if (x < 5 || x > w - 35 || y < 90 || y > h - 29) return;
    if (large && !this.compact) line(ctx, x - direction * 5, y - 4, x - direction * 20, y - 4, body.palette.light + '87');
    text(ctx, body.name.toUpperCase(), x, y, {
      color: large ? '#f1f0df' : body.palette.light, size: large ? (this.compact ? 14 : 19) : (this.compact ? 8 : 11),
      align: left ? 'right' : 'left', display: large, halo: true, track: large ? 1 : .3
    });
    if (large || this.systemHeld) {
      text(ctx, (large && !this.compact ? body.kind.toUpperCase() + '  ·  ' : '') + massText(body), x, y + (this.compact ? 12 : 16), {
        color: MUTED, size: this.compact ? 8 : 10, align: left ? 'right' : 'left', halo: true
      });
    }
  }

  drawPaths(ctx, flight, ship, start, localPos, time) {
    const forecast = flight.forecast;
    if (!forecast) return;
    const pts = forecast.points.filter(p => p.t >= time);
    if (pts.length < 2) return;
    ctx.lineWidth = this.systemHeld ? 1 : 1.35;
    ctx.beginPath();
    ctx.moveTo(start.x, start.y);
    for (const p of pts) {
      const s = this.screen(p);
      ctx.lineTo(s.x, s.y);
    }
    ctx.strokeStyle = ship.landed ? '#ffaf8575' : '#ffaf85dd';
    ctx.stroke();

    const marks = ship.landed ? [5, 10] : [5, 10, 20, 35, 50, 65];
    for (const marker of marks) {
      const p = pts.find(future => future.t >= time + marker);
      if (!p) continue;
      const pos = this.screen(p);
      if (pos.x < 14 || pos.x > this.w - 34 || pos.y < 119 || pos.y > this.h - 55) continue;
      diamond(ctx, pos.x, pos.y, 2.9, '#ffc5a6', true);
      if (!this.systemHeld || marker % 10 === 0) text(ctx, '+' + marker + 's', pos.x + 7, pos.y - 6, { color: '#ffc6a9', size: this.compact ? 8 : 10, halo: true });
    }

    if (!ship.landed && !this.systemHeld && flight.reference.id === forecast.local.id) {
      const z = this.camera.z;
      const localRange = distance(start.x - localPos.x, start.y - localPos.y) / z;
      if (localRange < Math.max(5.2 * flight.reference.r, 530)) {
        ctx.beginPath();
        ctx.moveTo(start.x, start.y);
        const limit = time + 15;
        for (const p of pts) {
          if (p.t > limit) break;
          ctx.lineTo(localPos.x + p.lx * z, localPos.y + p.ly * z);
        }
        ctx.setLineDash([4, 4]);
        ctx.strokeStyle = '#91ebd6c9';
        ctx.lineWidth = 1.15;
        ctx.stroke();
        ctx.setLineDash([]);
      }
    }

    const event = forecast.impact;
    if (event && event.time > time) {
      const at = this.screen(bodyState(event.body, time));
      const longitude = event.normal - event.body.spin * (event.time - time);
      const x = at.x + Math.cos(longitude) * event.body.r * this.camera.z;
      const y = at.y + Math.sin(longitude) * event.body.r * this.camera.z;
      if (x > 5 && x < this.w - 5 && y > 94 && y < this.h - 30) {
        const color = event.grade === 'safe' ? MINT : event.grade === 'risky' ? AMBER : RED;
        ctx.lineWidth = 1;
        ring(ctx, x, y, 7, color);
        line(ctx, x - 10, y, x + 10, y, color);
        line(ctx, x, y - 10, x, y + 10, color);
        const align = x > this.w * .63 ? 'right' : 'left';
        text(ctx, event.grade.toUpperCase() + ' · ' + (event.time - time).toFixed(1) + 's', x + (align === 'left' ? 13 : -13), y - 10,
          { align, color, size: this.compact ? 8 : 11, halo: true });
        text(ctx, event.speed.toFixed(1) + ' km/s', x + (align === 'left' ? 13 : -13), y + 4,
          { align, color: WHITE, size: this.compact ? 8 : 10, halo: true });
      }
    }

    const closest = forecast.closest;
    if (!ship.landed && closest && closest.t - time > 2.4 && forecast.impact?.body.id !== forecast.target.id) {
      const a = this.screen(closest);
      const b = this.screen({ x: closest.tx, y: closest.ty });
      const gap = Math.max(0, closest.distance - forecast.target.r);
      if (a.x > 38 && a.x < this.w - 48 && a.y > 150 && a.y < this.h - 49 && distance(b.x - a.x, b.y - a.y) > 9) {
        ctx.lineWidth = 1;
        ctx.setLineDash([2, 5]);
        line(ctx, a.x, a.y, b.x, b.y, '#ffac826d');
        ctx.setLineDash([]);
        diamond(ctx, b.x, b.y, 4, '#ffac827b');
        text(ctx, 'PASS ' + rangeText(gap) + ' · ' + Math.ceil(closest.t - time) + 's', a.x - 6, a.y - 8,
          { color: '#ebc3ab', size: this.compact ? 8 : 10, align: 'right', halo: true });
      }
    }
  }

  drawCue(ctx, flight, start, target, time) {
    const cue = flight.cue();
    if (cue.kind === 'coast' || cue.kind === 'brake') {
      const x = clamp(start.x, 92, this.w - 92);
      const y = start.y > this.h * .83 ? start.y - 23 : start.y + 31;
      text(ctx, cue.title, x, y, { color: cue.kind === 'brake' ? AMBER : MINT, size: this.compact ? 8 : 10, align: 'center', halo: true, track: .25 });
      return;
    }
    const end = this.screen(cue.point);
    const dx = end.x - start.x;
    const dy = end.y - start.y;
    const len = distance(dx, dy);
    if (len < 49) return;
    const ux = dx / len;
    const uy = dy / len;
    const extent = Math.min(len - 9, this.w * .53, this.h * .58);
    ctx.lineWidth = 1;
    ctx.setLineDash([3, 8]);
    line(ctx, start.x + ux * 25, start.y + uy * 25,
      start.x + ux * extent, start.y + uy * extent, flight.ship.landed ? '#efb29783' : '#e4a98a56');
    ctx.setLineDash([]);
    if (extent > 105 && (!this.compact || flight.ship.landed)) {
      const offset = clamp(extent * .48, 45, 230);
      text(ctx, cue.title, start.x + ux * offset, start.y + uy * offset - 9, {
        color: '#e0ab93', size: this.compact ? 8 : 10, align: 'center', halo: true, track: .65
      });
    }
    if (extent >= len - 11 && distance(end.x - target.x, end.y - target.y) > 15) {
      diamond(ctx, end.x, end.y, 4.5, '#ffb994ad');
      if (!this.compact && time < 2.5) text(ctx, 'LEAD', end.x + 8, end.y + 4, { color: '#ffbb9c', size: 9, halo: true });
    }
  }

  drawInset(flight, ship, frame, wallTime) {
    const { ctx, width: w, height: h } = canvasScale(this.attitudeCanvas);
    if (w < 2 || h < 2) return;
    ctx.clearRect(0, 0, w, h);
    const ref = flight.reference;
    const cx = w / 2;
    const cy = h / 2;
    const size = h * .39;
    const alt = distance(ship.x - frame.x, ship.y - frame.y) - ref.r;
    const normal = Math.atan2(ship.y - frame.y, ship.x - frame.x);

    if (alt < Math.max(45, ref.r * .25) && ref.parent) {
      ctx.save();
      ctx.translate(cx, cy);
      ctx.rotate(normal);
      const edge = -h * (.36 + .12 * clamp(alt / (ref.r * .25), 0, 1));
      const fill = ctx.createLinearGradient(edge - h * .45, 0, edge, 0);
      fill.addColorStop(0, '#18262d');
      fill.addColorStop(1, '#335052');
      ctx.beginPath();
      ctx.moveTo(-w, -w);
      ctx.lineTo(edge - h * .16, -w);
      ctx.quadraticCurveTo(edge + h * .15, 0, edge - h * .16, w);
      ctx.lineTo(-w, w);
      ctx.fillStyle = fill;
      ctx.fill();
      ctx.beginPath();
      ctx.moveTo(edge - h * .16, -w);
      ctx.quadraticCurveTo(edge + h * .15, 0, edge - h * .16, w);
      ctx.strokeStyle = '#81d3bf74';
      ctx.stroke();
      ctx.restore();
    }

    ctx.lineWidth = 1;
    ctx.setLineDash([1, 4]);
    ring(ctx, cx, cy, size, '#899cca66');
    ctx.setLineDash([]);
    for (let i = 0; i < 12; i++) {
      const a = i * TAU / 12;
      line(ctx, cx + Math.cos(a) * (size - 2), cy + Math.sin(a) * (size - 2), cx + Math.cos(a) * (size + 2),
        cy + Math.sin(a) * (size + 2), i % 3 ? '#8493b66f' : '#a3b0cdb2');
    }
    const local = ref.parent && alt < Math.max(2.4 * ref.r, 245);
    const vx = ship.vx - (local ? frame.vx : 0);
    const vy = ship.vy - (local ? frame.vy : 0);
    if (distance(vx, vy) > .5 && !ship.landed) {
      vector(ctx, cx, cy, Math.atan2(vy, vx), size - 2, MINT, true);
    }
    vector(ctx, cx, cy, ship.angle, size + 1, '#ffb3948f');
    if (!flight.dead) rocket(ctx, cx, cy, ship.angle, this.compact ? 1.12 : 1.74, ship, wallTime);
    if (!this.compact) {
      text(ctx, 'N', cx, 9, { color: MUTED, size: 7, align: 'center' });
      text(ctx, 'E', cx + size + 9, cy + 3, { color: MUTED, size: 7 });
    }
  }

  drawExplosion(ctx, ship, wallTime) {
    this.explosion ??= wallTime;
    const elapsed = wallTime - this.explosion;
    if (elapsed > .8) return;
    ctx.save();
    ctx.globalAlpha = 1 - elapsed / .8;
    ring(ctx, ship.x, ship.y, 6 + elapsed * 72, ORANGE);
    for (let i = 0; i < 12; i++) {
      const a = i * 2.39996;
      const r = elapsed * (36 + i * 13);
      line(ctx, ship.x + Math.cos(a) * r * .65, ship.y + Math.sin(a) * r * .65,
        ship.x + Math.cos(a) * r, ship.y + Math.sin(a) * r, i % 2 ? ORANGE : WHITE);
    }
    ctx.restore();
  }
}

export function drawChart(canvas, flight, selectedId) {
  const { ctx, width: w, height: h } = canvasScale(canvas);
  if (w < 2) return [];
  ctx.fillStyle = '#0a111e';
  ctx.fillRect(0, 0, w, h);
  stellarGrid(ctx, w, h, 13, 9, 28);
  const system = flight.system;
  const points = flight.universe.destinations(system.index).map(body => ({ body, world: bodyState(body, flight.t) }));
  const selectedBody = flight.universe.find(selectedId);
  if (selectedBody && !points.some(p => p.body.id === selectedId)) points.push({ body: selectedBody, world: bodyState(selectedBody, flight.t) });
  const z = Math.min(w / (system.edge * 1.135), (h - 24) / (system.extent * 2.04));
  const project = p => ({ x: (p.x - system.x) * z + w / 2, y: (p.y - system.y) * z + h / 2 });
  const selectedPoint = points.find(p => p.body.id === selectedId);
  if (selectedPoint) {
    const from = project(flight.ship);
    const to = project(selectedPoint.world);
    ctx.setLineDash([3, 4]);
    line(ctx, from.x, from.y, to.x, to.y, '#ffac8287');
    ctx.setLineDash([]);
  }
  const hits = [];
  for (const { body, world } of points) {
    const p = project(world);
    if (body.parent) {
      const parent = project(bodyState(body.parent, flight.t));
      ring(ctx, parent.x, parent.y, body.orbit * z, '#748bbe42');
    }
    const x = clamp(p.x, 9, w - 9);
    const y = clamp(p.y, 9, h - 9);
    hits.push({ id: body.id, x, y });
    if (body.virtual) diamond(ctx, x, y, 5, ORANGE);
    else bodyDisk(ctx, x, y, Math.max(3, body.r * z), body, flight.t, false);

    if (body.id === selectedId) {
      corners(ctx, x, y, Math.max(9, body.r * z + 4), ORANGE, 4);
      text(ctx, body.name.toUpperCase(), clamp(x, 41, w - 41), y > 24 ? y - 13 : y + 19, { color: ORANGE, size: 9, align: 'center', halo: true });
    } else if (!body.virtual && !body.parent?.parent) {
      text(ctx, body.name, clamp(x + 6, 4, w - 35), y + 13, { color: MUTED, size: 8, halo: true });
    }
  }
  const ship = project(flight.ship);
  const x = clamp(ship.x, 14, w - 14);
  const y = clamp(ship.y, 13, h - 13);
  rocket(ctx, x, y, flight.ship.angle, .55, { throttle: 0, rcs: 0 }, 0);
  text(ctx, 'YOU', clamp(x + 9, 6, w - 24), y - 7, { color: MINT, size: 8, halo: true });
  text(ctx, 'N', w - 14, 15, { color: MUTED, size: 8, align: 'center' });
  vector(ctx, w - 14, 31, -Math.PI / 2, 11, '#b1bfd7');
  return hits;
}
