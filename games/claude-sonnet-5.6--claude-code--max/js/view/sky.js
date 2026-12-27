// The backdrop: three layers of stars with a little parallax, over faint clouds
// tinted per system. The clouds are painted once, at the screen's own
// resolution, and copied each frame; the stars are cached paths. Scaling or
// blending full-screen images every frame would cost far more.

import { Rng, hashSeed } from '../core/rng.js';
import { alpha, C } from './theme.js';

const TILE = 700; // CSS pixels
const LAYERS = [
  { count: 130, size: [0.4, 0.9], alpha: 0.35, parallax: 0.0015 },
  { count: 60, size: [0.6, 1.3], alpha: 0.55, parallax: 0.005 },
  { count: 16, size: [1.1, 1.8], alpha: 0.85, parallax: 0.012 },
];
const CLOUDS = ['#1d3b66', '#2c2459', '#123f4a', '#3d2338', '#1f2d55', '#27405e'];
const STAR_TINTS = ['#ffffff', '#cfe0ff', '#ffe6c4', '#ffd2c4'];
const BRIGHTNESS = [0.6, 0.9]; // of the layer's alpha

/** One repeating tile of a layer, as a path for each colour it uses. */
function starPaths(layer, rng) {
  const paths = new Map();
  for (let i = 0; i < layer.count; i++) {
    const colour = alpha(rng.pick(STAR_TINTS), layer.alpha * rng.pick(BRIGHTNESS));
    if (!paths.has(colour)) paths.set(colour, new Path2D());
    const x = rng.range(2, TILE - 2);
    const y = rng.range(2, TILE - 2);
    const r = rng.range(...layer.size);
    paths.get(colour).moveTo(x + r, y);
    paths.get(colour).arc(x, y, r, 0, Math.PI * 2);
  }
  return [...paths];
}

export class Sky {
  constructor() {
    const rng = new Rng(hashSeed('sky'));
    this.layers = LAYERS.map((layer) => ({ parallax: layer.parallax, paths: starPaths(layer, rng) }));
    this.clouds = document.createElement('canvas');
    this.cloudKey = '';
  }

  buildClouds(w, h, dpr, systemId) {
    this.clouds.width = Math.round(w * dpr);
    this.clouds.height = Math.round(h * dpr);
    const ctx = this.clouds.getContext('2d', { alpha: false });
    ctx.scale(dpr, dpr);
    ctx.fillStyle = C.bg;
    ctx.fillRect(0, 0, w, h);
    const rng = new Rng(hashSeed('clouds', systemId));
    const size = Math.max(w, h);
    for (let i = 0; i < 4; i++) {
      const x = rng.range(0, w);
      const y = rng.range(0, h);
      const r = size * rng.range(0.3, 0.75);
      const tint = rng.pick(CLOUDS);
      const g = ctx.createRadialGradient(x, y, 0, x, y, r);
      g.addColorStop(0, alpha(tint, 0.3));
      g.addColorStop(1, alpha(tint, 0));
      ctx.fillStyle = g;
      ctx.fillRect(0, 0, w, h);
    }
  }

  draw(ctx, camera, systemId, dpr) {
    const { w, h } = camera;
    const key = `${systemId}:${w}x${h}@${dpr}`;
    if (key !== this.cloudKey) {
      this.cloudKey = key;
      this.buildClouds(w, h, dpr, systemId);
    }
    ctx.drawImage(this.clouds, 0, 0, w, h);
    for (const { parallax, paths } of this.layers) {
      const ox = (((-camera.x * parallax) % TILE) + TILE) % TILE;
      const oy = (((camera.y * parallax) % TILE) + TILE) % TILE;
      for (let x = ox - TILE; x < w; x += TILE) {
        for (let y = oy - TILE; y < h; y += TILE) {
          ctx.setTransform(dpr, 0, 0, dpr, x * dpr, y * dpr);
          for (const [colour, path] of paths) {
            ctx.fillStyle = colour;
            ctx.fill(path);
          }
        }
      }
    }
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  }
}
