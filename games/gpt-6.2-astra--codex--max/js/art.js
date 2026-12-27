import { TAU, clamp, hash, mix, randomFrom } from './world.js';

function canvas(w, h = w) {
  const el = document.createElement('canvas');
  el.width = w;
  el.height = h;
  return el;
}
const fade = (n) => n * n * (3 - 2 * n);
const ordered = [0, 8, 2, 10, 12, 4, 14, 6, 3, 11, 1, 9, 15, 7, 13, 5];
function noiseSource(seed) {
  const noise = new Float32Array(65536),
    rng = randomFrom(seed);
  for (let i = 0; i < noise.length; i++) noise[i] = rng();
  const sample = (x, y, z) => {
    const ix = Math.floor(x),
      iy = Math.floor(y),
      iz = Math.floor(z);
    const fx = fade(x - ix),
      fy = fade(y - iy),
      fz = fade(z - iz);
    const i = (ix * 113 + iy * 391 + iz * 977) & 65535;
    const a = mix(noise[i], noise[(i + 113) & 65535], fx),
      b = mix(noise[(i + 391) & 65535], noise[(i + 504) & 65535], fx);
    const c = mix(noise[(i + 977) & 65535], noise[(i + 1090) & 65535], fx),
      d = mix(noise[(i + 1368) & 65535], noise[(i + 1481) & 65535], fx);
    return mix(mix(a, b, fy), mix(c, d, fy), fz);
  };
  return (x, y, z) =>
    sample(x, y, z) * 0.52 +
    sample(x * 2.09 + 13, y * 2.09, z * 2.09) * 0.27 +
    sample(x * 4.21, y * 4.21 + 22, z * 4.21) * 0.135 +
    sample(x * 8.6, y * 8.6, z * 8.6 + 39) * 0.075;
}
function craterRelief(size, rng) {
  const relief = new Float32Array(size * size),
    radius = size / 2;
  for (let i = 0; i < 130; i++) {
    const a = rng() * TAU,
      d = Math.sqrt(rng()) * 0.99;
    const cx = radius * (1 + Math.cos(a) * d),
      cy = radius * (1 + Math.sin(a) * d);
    const r = radius * (0.013 + 0.19 * rng() ** 3),
      squash = Math.max(0.25, Math.sqrt(1 - d * d));
    const ux = Math.cos(a),
      uy = Math.sin(a);
    for (let y = Math.max(0, Math.floor(cy - r * 1.35)); y < Math.min(size, cy + r * 1.35); y++) {
      for (let x = Math.max(0, Math.floor(cx - r * 1.35)); x < Math.min(size, cx + r * 1.35); x++) {
        const dx = (x - cx) / r,
          dy = (y - cy) / r;
        const v = Math.hypot((dx * ux + dy * uy) / squash, -dx * uy + dy * ux);
        if (v >= 1.3) continue;
        const slope = dx * 0.55 + dy * 0.75,
          rim = Math.exp(-((v - 0.95) ** 2) / 0.012);
        relief[y * size + x] += (v < 0.9 ? -0.135 + slope * 0.35 : 0) + rim * (0.12 - slope * 0.33);
      }
    }
  }
  return relief;
}
const textures = new Map();
export function planetTexture(body) {
  const key = body.seed + body.kind;
  if (textures.has(key)) return textures.get(key);
  const size = body.kind === 'ocean' || body.kind === 'ice' ? 400 : 240;
  const result = canvas(size),
    ctx = result.getContext('2d'),
    pixels = ctx.createImageData(size, size);
  const f = noiseSource(body.seed),
    fine = noiseSource(body.seed + 1331),
    rng = randomFrom(body.seed + 7);
  const rocky = body.kind === 'ochre' || body.kind === 'stone' || body.kind === 'ember';
  const craters = rocky ? craterRelief(size, rng) : null;
  const phase = rng() * 5,
    half = size / 2;
  const stormX = -0.48 + rng() * 0.68,
    stormY = -0.58 + rng() * 0.75;
  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      const nx = (x + 0.5 - half) / half,
        ny = (y + 0.5 - half) / half,
        sq = nx * nx + ny * ny;
      if (sq >= 1) continue;
      const nz = Math.sqrt(1 - sq),
        u = nx * 0.91 + nz * 0.415,
        v = ny + phase,
        w = nz * 0.91 - nx * 0.415;
      const n = f(u * 3.15, v * 3, w * 3.3);
      const warp = fine(u * 2.2, v * 2.2, w * 2.2);
      const terrain = f(u * 4.1 + warp * 3, v * 3.6 + n * 0.8, w * 3.9 + warp);
      const grit = fine(u * 30, v * 29, w * 30);
      const sun = -nx * 0.59 - ny * 0.65 + nz * 0.48;
      const lit = clamp((sun + 0.1) / 0.68, 0, 1),
        grain = (rng() - 0.5) * 6;
      let r, g, b;
      if (body.kind === 'ocean') {
        const land = terrain + (n - 0.5) * 0.43 + (grit - 0.5) * 0.074;
        if (land < 0.518) {
          const shelf = clamp((land - 0.35) / 0.168, 0, 1),
            streak = (grit - 0.5) * 17;
          r = 25 + shelf ** 2 * 55 + streak;
          g = 83 + shelf * 89 + streak;
          b = 142 + shelf * 37 + streak;
        } else {
          const ridge = 1 - Math.abs(fine(u * 13, v * 16, w * 13) * 2 - 1);
          const high = clamp((land - 0.518) * 6.1 + (grit - 0.5) * 0.8, 0, 1);
          r = 94 + high * 75 + 23 * ridge;
          g = 145 + high * 42 + 13 * ridge;
          b = 109 + high * 24 + 15 * ridge;
          if (land < 0.531) {
            r += 40;
            g += 27;
            b += 18;
          }
        }
        const sx = nx - stormX,
          sy = ny - stormY,
          spin = 2.85 * Math.exp(-(sx * sx + sy * sy) * 10.2);
        const cx = sx * Math.cos(spin) - sy * Math.sin(spin),
          cy = sx * Math.sin(spin) + sy * Math.cos(spin);
        const flow = 1.8 * fine(cx * 2.3, cy * 2.3, w);
        const clouds = f(cx * 3.9 + flow, cy * 13.2 + nz * 4 + flow * 2.7, w * 3 + flow);
        const cap = clamp((Math.abs(ny) + 0.33 * (n - 0.5) - 0.83) * 7, 0, 0.89);
        const cover = Math.max(cap, clamp((clouds - 0.48) * 5.4, 0, 0.96) * (0.86 + 0.14 * grit));
        r = mix(r, 234, cover);
        g = mix(g, 242, cover);
        b = mix(b, 234, cover);
      } else if (body.kind === 'ice') {
        const strata = 0.5 + 0.5 * Math.sin(ny * 22 + n * 14 + warp * 8);
        const cracks = Math.max(0, 1 - Math.abs(terrain - 0.48) * 65);
        r = 91 + terrain * 106 + 20 * strata - cracks * 35;
        g = 122 + terrain * 91 + 14 * strata - cracks * 30;
        b = 153 + terrain * 66 + 21 * strata - cracks * 21;
      } else if (body.kind === 'star') {
        const filaments = Math.abs(fine(u * 14 + n * 7, v * 12, w * 14) - 0.51);
        if (body.system.profile === 'Ice belt') {
          r = 145 + terrain * 115 - filaments * 83;
          g = 190 + n * 81;
          b = 255;
        } else {
          r = 255;
          g = 153 + terrain * 115 - filaments * 90;
          b = 62 + n * 120 - filaments * 150;
        }
      } else {
        const base = n * 0.26 + terrain * 0.55 + grit * 0.19 + craters[y * size + x];
        if (body.kind === 'ochre') {
          r = 133 + base * 134;
          g = 83 + base * 124;
          b = 45 + base * 93;
        } else if (body.kind === 'stone') {
          r = 102 + base * 142;
          g = 105 + base * 126;
          b = 129 + base * 115;
        } else {
          const lava = Math.max(0, 1 - Math.abs(terrain - 0.48) * 80);
          r = 82 + base * 126 + lava * 80;
          g = 49 + base * 97 + lava * 28;
          b = 51 + base * 85;
        }
      }
      if (body.kind !== 'star') {
        const shade = (0.11 + 0.89 * lit) * (0.79 + 0.21 * Math.max(0, sun));
        const rim = (1 - nz) ** 6 * clamp((sun + 0.42) * 1.3, 0.1, 1);
        r = r * shade + (1 - lit) * 7 + rim * 66;
        g = g * shade + (1 - lit) * 13 + rim * 88;
        b = b * shade + (1 - lit) * 22 + rim * 88;
      }
      const delta = (ordered[(y % 4) * 4 + (x % 4)] / 15 - 0.5) * 7 + grain;
      const i = (y * size + x) * 4,
        data = pixels.data;
      data[i] = Math.round((r + delta) / 4) * 4;
      data[i + 1] = Math.round((g + delta) / 4) * 4;
      data[i + 2] = Math.round((b + delta) / 4) * 4;
      data[i + 3] = clamp((1 - Math.sqrt(sq)) * half, 0, 1) * 255;
    }
  }
  ctx.putImageData(pixels, 0, 0);
  if (textures.size > 45) textures.delete(textures.keys().next().value);
  textures.set(key, result);
  return result;
}

export function makeSky(w, h, seed, ratio = 1) {
  const quality = Math.min(2, ratio),
    out = canvas(Math.round(w * quality), Math.round(h * quality));
  const ctx = out.getContext('2d');
  ctx.scale(quality, quality);
  const nw = Math.ceil(w / 3),
    nh = Math.ceil(h / 3),
    mist = canvas(nw, nh),
    mc = mist.getContext('2d');
  const im = mc.createImageData(nw, nh),
    f = noiseSource(12948),
    rng = randomFrom(hash(seed, 3, 18));
  for (let y = 0; y < nh; y++)
    for (let x = 0; x < nw; x++) {
      const u = x / nw,
        v = y / nh,
        z = f(u * 4.8, v * 2.9, 4.2);
      const filament = f(u * 9 + z * 3, v * 6.5 + z * 5, 8);
      const band = Math.exp(-Math.pow((v - 0.82 + 0.62 * u + (z - 0.5) * 0.7) / 0.27, 2));
      const dust = Math.max(0, z * 0.6 + filament * 0.64 - 0.33) * band;
      const vignette = Math.max(0.5, 1 - 0.58 * Math.hypot((u - 0.5) * 1.4, v - 0.5));
      const d = (y * nw + x) * 4,
        noise = (rng() - 0.5) * 2;
      im.data[d] = 8 + dust * (55 + 19 * filament) * vignette + noise;
      im.data[d + 1] = 12 + dust * (48 + 12 * z) * vignette + noise;
      im.data[d + 2] = 21 + dust * 97 * vignette + noise;
      im.data[d + 3] = 255;
    }
  mc.putImageData(im, 0, 0);
  ctx.drawImage(mist, 0, 0, w, h);
  const count = Math.floor((w * h) / 312);
  const colors = ['#c6d7dc', '#9ebbc9', '#d6c7b8', '#c9d2ef', '#adb5c7'];
  for (let i = 0; i < count; i++) {
    const x = rng() * w,
      y = rng() * h,
      v = rng(),
      a = rng();
    ctx.fillStyle = colors[i % colors.length];
    ctx.globalAlpha = 0.19 + 0.72 * a ** 1.5;
    const r = v > 0.982 ? 1.8 : v > 0.74 ? 1.1 : 0.68;
    ctx.fillRect(Math.round(x), Math.round(y), r, r);
    if (v > 0.992) {
      const length = 2.3 + rng() * 2;
      ctx.globalAlpha = 0.3 + a * 0.32;
      ctx.fillRect(x - length, y + 0.35, length * 2 + 1, 0.65);
      ctx.fillRect(x + 0.35, y - length, 0.65, 2 * length + 1);
      const grad = ctx.createRadialGradient(x, y, 0, x, y, 7);
      grad.addColorStop(0, '#b0d9ed55');
      grad.addColorStop(1, '#8bbce600');
      ctx.fillStyle = grad;
      ctx.fillRect(x - 7, y - 7, 14, 14);
    }
  }
  ctx.globalAlpha = 1;
  return out;
}

function polygon(ctx, color, points) {
  ctx.fillStyle = color;
  ctx.beginPath();
  for (let i = 0; i < points.length; i += 2)
    i ? ctx.lineTo(points[i], points[i + 1]) : ctx.moveTo(points[i], points[i + 1]);
  ctx.closePath();
  ctx.fill();
}
export function rocket(ctx, x, y, heading, scale, power = 0, rcs = 0, time = 0) {
  ctx.save();
  ctx.translate(x, y);
  ctx.rotate(heading + Math.PI / 2);
  ctx.scale(scale, scale);
  if (power > 0) {
    ctx.save();
    ctx.translate(0, 9);
    ctx.scale(0.7 + 0.3 * power, Math.sqrt(power));
    ctx.translate(0, -9);
    const tail = 7 + power * (24 + 3 * Math.sin(time * 47));
    ctx.save();
    ctx.globalAlpha = 0.13 * power;
    ctx.fillStyle = '#ff9a45';
    ctx.beginPath();
    ctx.ellipse(0, 9 + tail / 2, 7, tail * 0.8, 0, 0, TAU);
    ctx.fill();
    ctx.restore();
    polygon(ctx, '#d96435', [-3.7, 8, 3.7, 8, 3.1, 14, 0.7, 9 + tail, -2.7, 17]);
    polygon(ctx, '#ffd47d', [-2.6, 8, 2.7, 8, 1.4, 15, -0.3, 11 + tail * 0.67, -1.7, 14]);
    polygon(ctx, '#eaffef', [-1.8, 8, 1.8, 8, 0, 11 + tail * 0.28]);
    ctx.restore();
  }
  if (Math.abs(rcs) > 1e-8) {
    const sign = Math.sign(rcs),
      length = 3 + 8 * Math.abs(rcs);
    ctx.save();
    ctx.globalAlpha = 0.25 + 0.75 * Math.sqrt(Math.abs(rcs));
    for (const [px, py, side] of [
      [3.5, -6.2, -sign],
      [8.6, 5.8, sign],
    ]) {
      const sx = Math.abs(px) * side;
      polygon(ctx, '#80e4ed', [
        sx,
        py - 1.35,
        sx,
        py + 1.35,
        sx + side * length,
        py + Math.sin(time * 47) * 0.35,
      ]);
      polygon(ctx, '#e0ffff', [sx, py - 0.7, sx, py + 0.7, sx + side * length * 0.47, py]);
    }
    ctx.restore();
  }
  polygon(ctx, '#293743', [-4.5, 1, -9.4, 6.5, -10, 11.3, -4.5, 8, 4.5, 8, 10, 11.3, 9.4, 6.5, 4.5, 1]);
  polygon(ctx, '#d07c4e', [-3, -0.6, -8.4, 4.2, -9.3, 9.6, -4.2, 6.7, -2.5, 5.5]);
  polygon(ctx, '#a6583d', [3, -0.6, 8.4, 4.2, 9.3, 9.6, 4.2, 6.7, 2.5, 5.5]);
  polygon(ctx, '#eab590', [-8.4, 4.2, -3, -0.6, -3.7, 1.6, -8.7, 6.3]);
  polygon(ctx, '#7d8c95', [-2.9, 6.1, 2.9, 6.1, 3.6, 9.4, -3.6, 9.4]);
  polygon(
    ctx,
    '#adb7b6',
    [-1.1, -14.1, 1.3, -13.1, 4.3, -4.7, 4.7, 3.8, 2.7, 6.9, -2.7, 6.9, -4.7, 3.8, -4.4, -4.7],
  );
  polygon(ctx, '#f0eade', [-1.1, -14.1, 0.1, -13.9, 1.5, -4, 1.0, 4.6, -2, 6.8, -3.9, 3.1, -3.8, -5.4]);
  polygon(ctx, '#ee9c68', [-1.1, -14.1, 1.3, -13.1, 2.7, -9.3, -2.8, -9.3]);
  polygon(ctx, '#334852', [-1.7, -7.1, 1.2, -7.1, 2, -4.5, 1, -2.8, -1.8, -3.1, -2.3, -5.3]);
  polygon(ctx, '#80baca', [-1.4, -6.4, 0.5, -6.4, 0.9, -4.7, -1.4, -4]);
  ctx.fillStyle = '#ba704b';
  ctx.fillRect(-3, 0.1, 6.3, 1.65);
  ctx.fillStyle = '#52606b';
  ctx.fillRect(-3.2, 5.7, 6.4, 1.4);
  ctx.fillStyle = '#d3d6cb';
  ctx.fillRect(-3.4, 8.2, 6.8, 0.75);
  ctx.fillStyle = '#697d85';
  for (const side of [-1, 1]) {
    ctx.fillRect(side * 3.5 - 0.45, -6.8, 0.9, 1.2);
    ctx.fillRect(side * 8.6 - 0.45, 5.2, 0.9, 1.2);
  }
  ctx.restore();
}

export function disk(ctx, body, x, y, r, thumbnail = false) {
  if (r < 2.1) {
    ctx.fillStyle = body.kind === 'star' ? '#ffd397' : body.kind === 'ocean' ? '#86c6cc' : '#cdaf9b';
    ctx.beginPath();
    ctx.arc(x, y, Math.max(1.1, r), 0, TAU);
    ctx.fill();
    return;
  }
  const star = body.kind === 'star',
    icy = body.kind === 'ice',
    air = body.kind === 'ocean' || icy;
  if (r > 4) {
    const extent = star ? r * 2.0 : r * (air ? 1.18 : 1.1);
    const g = ctx.createRadialGradient(x, y, r * 0.9, x, y, extent);
    g.addColorStop(0, star ? '#ffc778a0' : air ? '#6ba8c34b' : '#dfa66938');
    g.addColorStop(star ? 0.43 : 0.45, star ? '#db8a3731' : air ? '#48859d12' : '#d0a36c09');
    g.addColorStop(1, '#202a3600');
    ctx.fillStyle = g;
    ctx.fillRect(x - extent, y - extent, extent * 2, extent * 2);
  }
  if (body.rings && !thumbnail && r > 5) ring(ctx, x, y, r, false);
  ctx.save();
  ctx.imageSmoothingEnabled = r < 48 || r > 340;
  ctx.drawImage(planetTexture(body), x - r, y - r, r * 2, r * 2);
  ctx.restore();
  ctx.lineWidth = r > 28 ? 1 : 0.6;
  ctx.strokeStyle = air ? '#a9e0e459' : '#f0ceaa37';
  ctx.beginPath();
  ctx.arc(x, y, r - 0.35, 0, TAU);
  ctx.stroke();
  if (body.rings && !thumbnail && r > 5) ring(ctx, x, y, r, true);
}
function ring(ctx, x, y, r, front) {
  ctx.save();
  ctx.translate(x, y);
  ctx.rotate(-0.32);
  for (const [size, opacity, width] of [
    [1.42, 0.26, 0.06],
    [1.55, 0.36, 0.074],
    [1.67, 0.19, 0.026],
  ]) {
    ctx.beginPath();
    ctx.ellipse(0, 0, r * size, r * size * 0.26, 0, front ? 0 : Math.PI, front ? Math.PI : TAU);
    ctx.strokeStyle = 'rgba(174,193,194,' + opacity + ')';
    ctx.lineWidth = Math.max(0.65, r * width);
    ctx.stroke();
  }
  ctx.restore();
}
