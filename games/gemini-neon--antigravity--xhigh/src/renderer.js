/**
 * Escape-V — High-DPI Retro-Technical Canvas Renderer.
 *
 * Renders:
 *  - Parallax starfield & calm system nebula
 *  - Cached procedural planet/moon surfaces with dynamic star-lit terminators
 *  - Stars, binary pairs, pulsars with sweeping beams, black holes with accretion disks
 *  - Visual gravity-well mass rings & technical body telemetry
 *  - Primary heliocentric trajectory, time marks, target intercept ghost, slingshot & [BRAKE] cues
 *  - Secondary body-relative trajectory, AP/PE, circularize cue, & landing director
 *  - Impact markers (safe/risky/fatal) with imminent-only pulsing warnings
 *  - Target reticle & offscreen edge directional pointer
 *  - Detailed ship with visual upgrades, main engine plume, exact 4-corner RCS jets, & particles
 *  - Close-up non-rotating Attitude Scope inset when zoomed out
 */

import { PALETTE, SHIP } from './config.js';
import { PRNG } from './rng.js';
import { MISSION_TYPES } from './missions.js';
import { angleDiff } from './physics.js';

export function formatDist(m) {
  if (m >= 1000) return `${(m / 1000).toFixed(2)} km`;
  return `${Math.round(m)} m`;
}

export class Renderer {
  constructor(canvas) {
    this.canvas = canvas;
    this.ctx = canvas.getContext('2d', { alpha: false });
    this.width = 1;
    this.height = 1;
    this.dpr = 1;
    this.bodyTextureCache = new Map();
    this.starsBg = [];
    this.particles = [];
    this.insetAlpha = 0;
    this._initStarfield();
  }

  _initStarfield() {
    const rng = new PRNG(20261227);
    this.starsBg = [];
    for (let i = 0; i < 240; i++) {
      const layer = i < 120 ? 0 : i < 195 ? 1 : 2;
      this.starsBg.push({
        u: rng.next(),
        v: rng.next(),
        size: layer === 0 ? 0.9 : layer === 1 ? 1.35 : 1.85,
        alpha: layer === 0 ? rng.range(0.18, 0.42) : layer === 1 ? rng.range(0.35, 0.65) : rng.range(0.55, 0.9),
        parallax: layer === 0 ? 0.015 : layer === 1 ? 0.038 : 0.075,
        hue: rng.chance(0.25) ? rng.pick([195, 38, 220, 15]) : 210,
        twinklePhase: rng.range(0, Math.PI * 2),
      });
    }
  }

  clearSystemCache() {
    this.bodyTextureCache.clear();
    this.particles.length = 0;
  }

  resize() {
    const dpr = Math.min(window.devicePixelRatio || 1, 3);
    const w = window.innerWidth;
    const h = window.innerHeight;
    if (w !== this.width || h !== this.height || dpr !== this.dpr) {
      this.width = w;
      this.height = h;
      this.dpr = dpr;
      this.canvas.width = Math.round(w * dpr);
      this.canvas.height = Math.round(h * dpr);
      this.canvas.style.width = `${w}px`;
      this.canvas.style.height = `${h}px`;
    }
  }

  spawnExhaust(x, y, vx, vy, throttle, isDust = false) {
    if (this.particles.length > 260) return;
    this.particles.push({
      x,
      y,
      vx,
      vy,
      life: isDust ? 0.45 + Math.random() * 0.35 : 0.22 + Math.random() * 0.24,
      maxLife: isDust ? 0.8 : 0.46,
      size: isDust ? 2.4 + Math.random() * 2.5 : 1.6 + throttle * 2.4,
      color: isDust ? '#c9b79c' : (Math.random() < 0.45 ? '#8ff4ff' : '#ffb861'),
    });
  }

  spawnExplosion(x, y, count = 48) {
    for (let i = 0; i < count; i++) {
      const a = Math.random() * Math.PI * 2;
      const spd = 25 + Math.random() * 175;
      this.particles.push({
        x,
        y,
        vx: Math.cos(a) * spd,
        vy: Math.sin(a) * spd,
        life: 0.55 + Math.random() * 0.95,
        maxLife: 1.5,
        size: 1.8 + Math.random() * 3.8,
        color: i % 3 === 0 ? '#ffffff' : i % 3 === 1 ? '#ff9d42' : '#ff5a5f',
      });
    }
  }

  spawnSparks(x, y, nx, ny, count = 16) {
    for (let i = 0; i < count; i++) {
      const spread = (Math.random() - 0.5) * 1.9;
      const baseA = Math.atan2(ny, nx) + spread;
      const spd = 20 + Math.random() * 90;
      this.particles.push({
        x,
        y,
        vx: Math.cos(baseA) * spd,
        vy: Math.sin(baseA) * spd,
        life: 0.28 + Math.random() * 0.35,
        maxLife: 0.63,
        size: 1.4 + Math.random() * 1.8,
        color: Math.random() < 0.5 ? '#ffd485' : '#ff7b54',
      });
    }
  }

  updateParticles(dt) {
    for (let i = this.particles.length - 1; i >= 0; i--) {
      const p = this.particles[i];
      p.x += p.vx * dt;
      p.y += p.vy * dt;
      p.life -= dt;
      if (p.life <= 0) {
        this.particles.splice(i, 1);
      }
    }
  }

  _getPlanetTexture(body) {
    let tex = this.bodyTextureCache.get(body.id);
    if (tex) return tex;

    const size = 256;
    const half = size * 0.5;
    const r = half - 4;
    const off = document.createElement('canvas');
    off.width = size;
    off.height = size;
    const c = off.getContext('2d');
    const rng = new PRNG(body.seed || 777);
    const th = body.theme || { base: '#6f7c8a', accent: '#9ba8b8', dark: '#2c3440' };

    c.save();
    c.beginPath();
    c.arc(half, half, r, 0, Math.PI * 2);
    c.clip();

    // Base fill gradient
    const bgGrad = c.createRadialGradient(half - r * 0.25, half - r * 0.25, r * 0.1, half, half, r);
    bgGrad.addColorStop(0, th.accent);
    bgGrad.addColorStop(0.55, th.base);
    bgGrad.addColorStop(1, th.dark);
    c.fillStyle = bgGrad;
    c.fillRect(0, 0, size, size);

    if (body.isGasGiant) {
      // Smooth atmospheric cloud bands & subtle storm ovals
      for (let i = 0; i < 16; i++) {
        const y = rng.range(12, size - 12);
        const h = rng.range(6, 22);
        c.fillStyle = i % 2 === 0 ? th.accent : th.dark;
        c.globalAlpha = rng.range(0.14, 0.34);
        c.fillRect(0, y, size, h);
      }
      c.globalAlpha = 0.28;
      c.fillStyle = '#fff5df';
      c.beginPath();
      c.ellipse(half + rng.range(-30, 30), half + rng.range(-35, 35), 24, 10, 0.08, 0, Math.PI * 2);
      c.fill();
    } else if (th.biome === 'Temperate') {
      // Continents & subtle coastal shelves
      for (let i = 0; i < 12; i++) {
        c.fillStyle = i % 3 === 0 ? '#73be94' : th.accent;
        c.globalAlpha = rng.range(0.42, 0.72);
        c.beginPath();
        c.ellipse(
          half + rng.range(-r * 0.75, r * 0.75),
          half + rng.range(-r * 0.75, r * 0.75),
          rng.range(18, 46),
          rng.range(14, 34),
          rng.range(0, Math.PI),
          0,
          Math.PI * 2
        );
        c.fill();
      }
      // Subtle wispy clouds
      c.fillStyle = '#eaf6ff';
      for (let i = 0; i < 7; i++) {
        c.globalAlpha = rng.range(0.12, 0.24);
        c.beginPath();
        c.ellipse(
          half + rng.range(-r * 0.65, r * 0.65),
          half + rng.range(-r * 0.65, r * 0.65),
          rng.range(24, 52),
          rng.range(5, 11),
          rng.range(-0.3, 0.3),
          0,
          Math.PI * 2
        );
        c.fill();
      }
    } else if (th.biome === 'Volcanic') {
      // Dark crust plates + glowing magma fissures
      c.strokeStyle = '#ff6d3b';
      c.lineWidth = 2.4;
      for (let i = 0; i < 11; i++) {
        c.globalAlpha = rng.range(0.45, 0.85);
        c.beginPath();
        let px = half + rng.range(-r * 0.7, r * 0.7);
        let py = half + rng.range(-r * 0.7, r * 0.7);
        c.moveTo(px, py);
        for (let s = 0; s < 4; s++) {
          px += rng.range(-26, 26);
          py += rng.range(-26, 26);
          c.lineTo(px, py);
        }
        c.stroke();
      }
    } else if (th.biome === 'Cryo Crust') {
      // Crisp tectonic ice fracture lines
      c.strokeStyle = '#e8f7ff';
      c.lineWidth = 1.6;
      for (let i = 0; i < 16; i++) {
        c.globalAlpha = rng.range(0.22, 0.55);
        c.beginPath();
        const x1 = half + rng.range(-r, r);
        const y1 = half + rng.range(-r, r);
        c.moveTo(x1, y1);
        c.lineTo(x1 + rng.range(-65, 65), y1 + rng.range(-65, 65));
        c.stroke();
      }
    } else {
      // Cratered rock / ochre / iron world
      const craterCount = body.kind === 'moon' ? 14 : 18;
      for (let i = 0; i < craterCount; i++) {
        const cx = half + rng.range(-r * 0.78, r * 0.78);
        const cy = half + rng.range(-r * 0.78, r * 0.78);
        const cr = rng.range(5, 22);
        c.globalAlpha = 0.28;
        c.fillStyle = th.dark;
        c.beginPath();
        c.arc(cx, cy, cr, 0, Math.PI * 2);
        c.fill();
        c.globalAlpha = 0.22;
        c.strokeStyle = th.accent;
        c.lineWidth = 1.5;
        c.beginPath();
        c.arc(cx - 1.2, cy - 1.2, cr, 0, Math.PI * 2);
        c.stroke();
      }
    }

    // Technical surface latitude/longitude micro-grid very subtly etched for retro-tech flair
    c.globalAlpha = 0.08;
    c.strokeStyle = '#ffffff';
    c.lineWidth = 1;
    c.beginPath();
    c.arc(half, half, r * 0.99, 0, Math.PI * 2);
    c.stroke();

    c.restore();
    this.bodyTextureCache.set(body.id, off);
    return off;
  }

  /**
   * Main render entry point (runs at native 30–240 FPS with interpolated ship coords).
   */
  render({
    system,
    ship,
    shipX,
    shipY,
    shipAngle,
    specs,
    installedUpgrades,
    camera,
    prediction,
    nav,
    targetObj,
    activeMissions,
    simTime,
    realTime,
    realDt,
    safeInsets,
    isMobile,
  }) {
    this.resize();
    const ctx = this.ctx;
    const W = this.width;
    const H = this.height;
    const { ox, oy } = camera.getRenderOffset();

    ctx.save();
    ctx.scale(this.dpr, this.dpr);

    // --- 1. Deep Space Background + Subtle Nebula ---
    this._drawBackground(ctx, W, H, system, camera, realTime);

    // --- 2. World-Space Layer ---
    ctx.save();
    ctx.translate(W * 0.5 + ox, H * 0.5 + oy);
    ctx.scale(camera.zoom, camera.zoom);
    ctx.translate(-camera.x, -camera.y);

    const invZ = 1 / Math.max(0.02, camera.zoom);

    // Subtle heliocentric radar range circles when zoomed out
    if (camera.zoom < 0.32) {
      this._drawSystemRadarGrid(ctx, system, invZ);
    }

    // Orbit tracks
    this._drawOrbitTracks(ctx, system, invZ);

    // Environmental hazard fields (pulsar beams, star coronas, radiation belts)
    this._drawHazardFields(ctx, system, simTime, invZ);

    // Active mission zones (orbit scan bands, flyby zones)
    this._drawMissionZones(ctx, system, activeMissions, invZ, realTime);

    // Gravity-well mass contour rings (visual mass indicator)
    this._drawMassGravityRings(ctx, system, camera.zoom, invZ);

    // Slipstream accelerator rings, debris, salvage pods
    this._drawBoosters(ctx, system, invZ, realTime);
    this._drawDebris(ctx, system, invZ);
    this._drawDerelicts(ctx, system, invZ, realTime);

    // Celestial bodies (stars, planets, moons, stations, gates)
    this._drawCelestialBodies(ctx, system, simTime, realTime, camera.zoom, invZ);

    // Guidance trajectories (Secondary + Primary + AP/PE + Closest Approach + Slingshot + Brake + Impact)
    if (ship.alive && !ship.landed && prediction) {
      this._drawSecondaryGuidance(ctx, system, ship, shipX, shipY, prediction, nav, specs, camera.zoom, invZ, realTime);
      this._drawPrimaryGuidance(ctx, system, prediction, targetObj, camera.zoom, invZ, realTime);
    }

    // Exhaust / sparks / explosion particles
    this._drawParticles(ctx);

    // Player Ship + local velocity markers
    if (ship.alive) {
      this._drawShipWorld(ctx, ship, shipX, shipY, shipAngle, installedUpgrades, nav, specs, camera.zoom, invZ);
    }

    ctx.restore();

    // --- 3. Screen-Space Overlays (Crisp 1:1 CSS Pixel Text & Markers) ---
    this._drawBodyScreenLabels(ctx, system, camera, W, H, targetObj, isMobile);

    if (ship.alive && !ship.landed && prediction) {
      this._drawGuidanceScreenLabels(ctx, system, ship, shipX, shipY, specs, prediction, nav, camera, W, H, realTime, isMobile);
    }

    if (targetObj) {
      this._drawTargetMarker(ctx, targetObj, shipX, shipY, ship.vx, ship.vy, camera, W, H, safeInsets, realTime, isMobile);
    }

    // --- 4. Close-Up Attitude Scope Inset (when main view is too far out to read ship orientation) ---
    const wantInset = ship.alive && camera.zoom < (isMobile ? 0.65 : 0.72);
    const targetAlpha = wantInset ? 1 : 0;
    this.insetAlpha += (targetAlpha - this.insetAlpha) * (1 - Math.exp(-8 * realDt));
    if (this.insetAlpha > 0.02) {
      this._drawCloseUpInset(ctx, {
        system,
        ship,
        shipX,
        shipY,
        shipAngle,
        installedUpgrades,
        nav,
        W,
        H,
        safeInsets,
        isMobile,
        alpha: this.insetAlpha,
      });
    }

    // --- 5. Subtle Imminent Warning / Hazard Screen Edge Vignette ---
    const imminentImp = ship.alive && prediction && prediction.impact && prediction.impact.imminent;
    const hotOrRad = ship.alive && (ship.heat > 45 || ship.radiation > 45);
    if (imminentImp || hotOrRad) {
      const pulse = 0.5 + 0.5 * Math.sin(realTime * 9);
      const col = imminentImp && prediction.impact.severity === 'fatal'
        ? `rgba(255, 76, 86, ${(0.08 + pulse * 0.14).toFixed(3)})`
        : ship.radiation > 45
          ? `rgba(179, 136, 255, ${(0.07 + pulse * 0.12).toFixed(3)})`
          : `rgba(245, 166, 65, ${(0.07 + pulse * 0.11).toFixed(3)})`;
      const grad = ctx.createRadialGradient(W * 0.5, H * 0.5, Math.min(W, H) * 0.34, W * 0.5, H * 0.5, Math.max(W, H) * 0.72);
      grad.addColorStop(0, 'rgba(0,0,0,0)');
      grad.addColorStop(1, col);
      ctx.fillStyle = grad;
      ctx.fillRect(0, 0, W, H);
    }

    ctx.restore();
  }

  _drawBackground(ctx, W, H, system, camera, realTime) {
    const hue = system ? system.nebulaHue : 210;
    const bgGrad = ctx.createRadialGradient(W * 0.5, H * 0.45, 20, W * 0.5, H * 0.5, Math.max(W, H) * 0.85);
    bgGrad.addColorStop(0, `hsl(${hue}, 38%, 9%)`);
    bgGrad.addColorStop(0.55, `hsl(${hue}, 36%, 5.5%)`);
    bgGrad.addColorStop(1, '#050810');
    ctx.fillStyle = bgGrad;
    ctx.fillRect(0, 0, W, H);

    // Subtle soft nebula accent near star screen position
    const starSc = camera.worldToScreen(0, 0, W, H);
    const nebR = Math.min(W, H) * 0.72;
    const neb = ctx.createRadialGradient(starSc.x, starSc.y, 10, starSc.x, starSc.y, nebR);
    neb.addColorStop(0, `hsla(${hue}, 65%, 45%, 0.085)`);
    neb.addColorStop(1, 'rgba(0,0,0,0)');
    ctx.fillStyle = neb;
    ctx.fillRect(0, 0, W, H);

    // Parallax stars
    for (const s of this.starsBg) {
      let sx = (s.u * W - camera.x * s.parallax) % W;
      let sy = (s.v * H - camera.y * s.parallax) % H;
      if (sx < 0) sx += W;
      if (sy < 0) sy += H;
      const tw = 0.85 + 0.15 * Math.sin(realTime * 1.6 + s.twinklePhase);
      ctx.fillStyle = `hsla(${s.hue}, 55%, 88%, ${(s.alpha * tw).toFixed(3)})`;
      ctx.fillRect(sx, sy, s.size, s.size);
    }
  }

  _drawSystemRadarGrid(ctx, system, invZ) {
    ctx.save();
    ctx.strokeStyle = 'rgba(110, 155, 205, 0.065)';
    ctx.lineWidth = 1 * invZ;
    const step = 1000;
    const maxR = Math.ceil(system.systemOuterRadius / step) * step;
    for (let r = step; r <= maxR; r += step) {
      ctx.beginPath();
      ctx.arc(0, 0, r, 0, Math.PI * 2);
      ctx.stroke();
    }
    ctx.beginPath();
    ctx.moveTo(-maxR, 0);
    ctx.lineTo(maxR, 0);
    ctx.moveTo(0, -maxR);
    ctx.lineTo(0, maxR);
    ctx.stroke();
    ctx.restore();
  }

  _drawOrbitTracks(ctx, system, invZ) {
    ctx.save();
    for (const b of system.bodies) {
      if (b.orbitRadius <= 0) continue;
      let cx = 0;
      let cy = 0;
      if (b.parentId) {
        const p = system.bodyById.get(b.parentId);
        if (p) {
          cx = p.x;
          cy = p.y;
        }
      }
      ctx.beginPath();
      ctx.arc(cx, cy, b.orbitRadius, 0, Math.PI * 2);
      if (b.kind === 'gate') {
        ctx.strokeStyle = 'rgba(76, 224, 210, 0.14)';
        ctx.setLineDash([8 * invZ, 10 * invZ]);
      } else if (b.kind === 'station') {
        ctx.strokeStyle = 'rgba(75, 227, 138, 0.18)';
        ctx.setLineDash([4 * invZ, 6 * invZ]);
      } else if (b.kind === 'moon') {
        ctx.strokeStyle = 'rgba(155, 190, 225, 0.16)';
        ctx.setLineDash([]);
      } else if (b.kind === 'star') {
        ctx.strokeStyle = 'rgba(255, 200, 110, 0.22)';
        ctx.setLineDash([5 * invZ, 5 * invZ]);
      } else {
        ctx.strokeStyle = 'rgba(130, 175, 220, 0.13)';
        ctx.setLineDash([]);
      }
      ctx.lineWidth = Math.max(0.8, 1.1) * invZ;
      ctx.stroke();
    }
    ctx.setLineDash([]);
    ctx.restore();
  }

  _drawHazardFields(ctx, system, simTime, invZ) {
    ctx.save();
    // Star thermal corona boundary
    for (const star of system.stars) {
      if (star.heatRadius > star.radius) {
        const grad = ctx.createRadialGradient(star.x, star.y, star.radius * 0.9, star.x, star.y, star.heatRadius);
        grad.addColorStop(0, star.starType === 'black_hole' ? 'rgba(255, 116, 48, 0.28)' : 'rgba(255, 146, 72, 0.22)');
        grad.addColorStop(1, 'rgba(255, 100, 48, 0)');
        ctx.fillStyle = grad;
        ctx.beginPath();
        ctx.arc(star.x, star.y, star.heatRadius, 0, Math.PI * 2);
        ctx.fill();

        ctx.strokeStyle = 'rgba(255, 132, 76, 0.28)';
        ctx.setLineDash([6 * invZ, 6 * invZ]);
        ctx.lineWidth = 1.2 * invZ;
        ctx.beginPath();
        ctx.arc(star.x, star.y, star.heatRadius, 0, Math.PI * 2);
        ctx.stroke();
      }
    }

    // Gas giant radiation belts
    for (const b of system.bodies) {
      if (b.radRadius > b.radius) {
        const grad = ctx.createRadialGradient(b.x, b.y, b.radius * 1.05, b.x, b.y, b.radRadius);
        grad.addColorStop(0, 'rgba(179, 136, 255, 0.24)');
        grad.addColorStop(1, 'rgba(179, 136, 255, 0)');
        ctx.fillStyle = grad;
        ctx.beginPath();
        ctx.arc(b.x, b.y, b.radRadius, 0, Math.PI * 2);
        ctx.fill();

        ctx.strokeStyle = 'rgba(179, 136, 255, 0.38)';
        ctx.setLineDash([5 * invZ, 5 * invZ]);
        ctx.lineWidth = 1.3 * invZ;
        ctx.beginPath();
        ctx.arc(b.x, b.y, b.radRadius, 0, Math.PI * 2);
        ctx.stroke();
      }
    }

    // Sweeping Pulsar Radiation Beams
    if (system.pulsarBeams) {
      const pb = system.pulsarBeams;
      const star = system.stars[0];
      const ang = pb.phase0 + pb.omega * simTime;
      for (const dir of [ang, ang + Math.PI]) {
        const grad = ctx.createRadialGradient(star.x, star.y, star.radius, star.x, star.y, pb.maxRange);
        grad.addColorStop(0, 'rgba(162, 198, 255, 0.42)');
        grad.addColorStop(0.55, 'rgba(148, 128, 255, 0.18)');
        grad.addColorStop(1, 'rgba(148, 128, 255, 0)');
        ctx.fillStyle = grad;
        ctx.beginPath();
        ctx.moveTo(star.x, star.y);
        ctx.arc(star.x, star.y, pb.maxRange, dir - pb.halfWidth, dir + pb.halfWidth);
        ctx.closePath();
        ctx.fill();

        ctx.strokeStyle = 'rgba(182, 212, 255, 0.45)';
        ctx.setLineDash([]);
        ctx.lineWidth = 1.2 * invZ;
        ctx.beginPath();
        ctx.moveTo(star.x, star.y);
        ctx.lineTo(star.x + Math.cos(dir) * pb.maxRange, star.y + Math.sin(dir) * pb.maxRange);
        ctx.stroke();
      }
    }
    ctx.setLineDash([]);
    ctx.restore();
  }

  _drawMissionZones(ctx, system, activeMissions, invZ, realTime) {
    ctx.save();
    const pulse = 0.65 + 0.35 * Math.sin(realTime * 3.5);
    for (const m of activeMissions) {
      if (m.completed) continue;
      if (m.type === MISSION_TYPES.ORBIT_SCAN) {
        const b = system.bodyById.get(m.targetId);
        if (!b) continue;
        // Translucent target altitude annulus
        ctx.beginPath();
        ctx.arc(b.x, b.y, m.bandMax, 0, Math.PI * 2);
        ctx.arc(b.x, b.y, m.bandMin, 0, Math.PI * 2, true);
        ctx.fillStyle = `rgba(75, 227, 138, ${(0.06 + pulse * 0.04).toFixed(3)})`;
        ctx.fill();

        ctx.strokeStyle = 'rgba(75, 227, 138, 0.5)';
        ctx.setLineDash([7 * invZ, 5 * invZ]);
        ctx.lineWidth = 1.4 * invZ;
        ctx.beginPath();
        ctx.arc(b.x, b.y, m.bandMin, 0, Math.PI * 2);
        ctx.stroke();
        ctx.beginPath();
        ctx.arc(b.x, b.y, m.bandMax, 0, Math.PI * 2);
        ctx.stroke();

        // Live progress arc!
        if (m.progress > 0) {
          const pct = Math.min(1, m.progress / m.duration);
          ctx.setLineDash([]);
          ctx.strokeStyle = PALETTE.emerald;
          ctx.lineWidth = 3.2 * invZ;
          ctx.beginPath();
          ctx.arc(b.x, b.y, (m.bandMin + m.bandMax) * 0.5, -Math.PI / 2, -Math.PI / 2 + pct * Math.PI * 2);
          ctx.stroke();
        }
      } else if (m.type === MISSION_TYPES.FLYBY) {
        const b = system.bodyById.get(m.targetId);
        if (!b) continue;
        ctx.strokeStyle = `rgba(245, 176, 65, ${(0.36 + pulse * 0.25).toFixed(3)})`;
        ctx.setLineDash([8 * invZ, 6 * invZ]);
        ctx.lineWidth = 1.6 * invZ;
        ctx.beginPath();
        ctx.arc(b.x, b.y, m.passRadius, 0, Math.PI * 2);
        ctx.stroke();
      } else if (m.type === MISSION_TYPES.SALVAGE) {
        const pod = system.derelicts.find((p) => p.id === m.targetId);
        if (!pod || pod.salvaged) continue;
        ctx.strokeStyle = `rgba(245, 176, 65, ${(0.45 + pulse * 0.3).toFixed(3)})`;
        ctx.setLineDash([5 * invZ, 4 * invZ]);
        ctx.lineWidth = 1.5 * invZ;
        ctx.beginPath();
        ctx.arc(pod.x, pod.y, m.pickupRadius, 0, Math.PI * 2);
        ctx.stroke();
        if (m.progress > 0) {
          const pct = Math.min(1, m.progress / m.duration);
          ctx.setLineDash([]);
          ctx.strokeStyle = PALETTE.emerald;
          ctx.lineWidth = 3 * invZ;
          ctx.beginPath();
          ctx.arc(pod.x, pod.y, m.pickupRadius, -Math.PI / 2, -Math.PI / 2 + pct * Math.PI * 2);
          ctx.stroke();
        }
      }
    }
    ctx.setLineDash([]);
    ctx.restore();
  }

  /**
   * Visual Mass System: subtle concentric dashed gravity-well contours showing each body's
   * Sphere of Influence & mass class without visual clutter.
   */
  _drawMassGravityRings(ctx, system, zoom, invZ) {
    ctx.save();
    for (const b of system.bodies) {
      if (b.kind === 'star' || b.kind === 'station' || b.kind === 'gate') continue;
      if (b.soiRadius * zoom < 14) continue;

      const rings = Math.min(3, Math.max(1, b.massClass - 1));
      ctx.strokeStyle = b.isGasGiant
        ? 'rgba(130, 224, 222, 0.13)'
        : b.gravityG >= 1.25
          ? 'rgba(245, 176, 65, 0.14)'
          : 'rgba(120, 175, 225, 0.11)';
      ctx.lineWidth = 1 * invZ;
      ctx.setLineDash([4 * invZ, 8 * invZ]);

      for (let k = 1; k <= rings; k++) {
        const frac = k / rings;
        const r = b.radius + (b.soiRadius - b.radius) * frac;
        ctx.beginPath();
        ctx.arc(b.x, b.y, r, 0, Math.PI * 2);
        ctx.stroke();
      }
    }
    ctx.setLineDash([]);
    ctx.restore();
  }

  _drawBoosters(ctx, system, invZ, realTime) {
    ctx.save();
    for (const b of system.boosters) {
      const ang = Math.atan2(b.dirY, b.dirX);
      ctx.save();
      ctx.translate(b.x, b.y);
      ctx.rotate(ang);

      const pulse = 0.7 + 0.3 * Math.sin(realTime * 5 + b.phase0);
      ctx.strokeStyle = `rgba(76, 224, 210, ${(0.55 + pulse * 0.35).toFixed(3)})`;
      ctx.lineWidth = Math.max(1.6, 2.2 * invZ);
      ctx.beginPath();
      ctx.ellipse(0, 0, b.radius * 0.42, b.radius, 0, 0, Math.PI * 2);
      ctx.stroke();

      // Forward direction chevrons
      ctx.strokeStyle = '#9efbf2';
      ctx.lineWidth = Math.max(1.4, 1.8 * invZ);
      for (const ox of [-10, 4]) {
        ctx.beginPath();
        ctx.moveTo(ox - 5, -9);
        ctx.lineTo(ox + 5, 0);
        ctx.lineTo(ox - 5, 9);
        ctx.stroke();
      }
      ctx.restore();
    }
    ctx.restore();
  }

  _drawDebris(ctx, system, invZ) {
    if (system.debris.length === 0) return;
    ctx.save();
    ctx.fillStyle = '#6f6b66';
    ctx.strokeStyle = '#a89f96';
    ctx.lineWidth = Math.max(0.9, 1.1 * invZ);

    for (const r of system.debris) {
      ctx.save();
      ctx.translate(r.x, r.y);
      ctx.rotate(r.rot);
      ctx.beginPath();
      const sides = 7;
      for (let i = 0; i < sides; i++) {
        const a = (i / sides) * Math.PI * 2;
        const rad = r.radius * (0.78 + 0.28 * Math.sin(r.shapeSeed + i * 2.3));
        const px = Math.cos(a) * rad;
        const py = Math.sin(a) * rad;
        if (i === 0) ctx.moveTo(px, py);
        else ctx.lineTo(px, py);
      }
      ctx.closePath();
      ctx.fill();
      ctx.stroke();
      ctx.restore();
    }
    ctx.restore();
  }

  _drawDerelicts(ctx, system, invZ, realTime) {
    ctx.save();
    for (const pod of system.derelicts) {
      if (pod.salvaged) continue;
      ctx.save();
      ctx.translate(pod.x, pod.y);
      ctx.rotate(realTime * 0.7 + pod.phase0);

      ctx.strokeStyle = PALETTE.amber;
      ctx.fillStyle = '#253244';
      ctx.lineWidth = Math.max(1.2, 1.5 * invZ);
      ctx.beginPath();
      ctx.rect(-7, -5, 14, 10);
      ctx.fill();
      ctx.stroke();

      // Blinking beacon dot
      if (Math.sin(realTime * 6 + pod.phase0) > 0) {
        ctx.fillStyle = '#ffda7a';
        ctx.beginPath();
        ctx.arc(0, 0, Math.max(2.5, 3 * invZ), 0, Math.PI * 2);
        ctx.fill();
      }
      ctx.restore();
    }
    ctx.restore();
  }

  _drawCelestialBodies(ctx, system, simTime, realTime, zoom, invZ) {
    const primaryStar = system.stars[0];

    for (const b of system.bodies) {
      if (b.kind === 'star') {
        this._drawStar(ctx, b, realTime, invZ);
      } else if (b.kind === 'station') {
        this._drawStation(ctx, b, realTime, invZ);
      } else if (b.kind === 'gate') {
        this._drawJumpGate(ctx, b, realTime, invZ);
      } else {
        this._drawPlanetOrMoon(ctx, b, primaryStar, zoom, invZ);
      }
    }
  }

  _drawStar(ctx, star, realTime, invZ) {
    ctx.save();
    ctx.translate(star.x, star.y);

    if (star.starType === 'black_hole') {
      // Swirling glowing accretion disk
      const outer = star.accretionOuter || star.radius * 2.8;
      const accGrad = ctx.createRadialGradient(0, 0, star.radius * 0.95, 0, 0, outer);
      accGrad.addColorStop(0, 'rgba(255, 240, 200, 0.95)');
      accGrad.addColorStop(0.14, 'rgba(255, 148, 62, 0.75)');
      accGrad.addColorStop(0.45, 'rgba(175, 86, 210, 0.34)');
      accGrad.addColorStop(1, 'rgba(80, 30, 120, 0)');
      ctx.fillStyle = accGrad;
      ctx.beginPath();
      ctx.arc(0, 0, outer, 0, Math.PI * 2);
      ctx.fill();

      // Rotating relativistic plasma arcs
      ctx.rotate(realTime * 0.45);
      ctx.strokeStyle = 'rgba(255, 198, 120, 0.42)';
      ctx.lineWidth = Math.max(2, 2.5 * invZ);
      for (let i = 0; i < 4; i++) {
        const rr = star.radius * (1.28 + i * 0.32);
        ctx.beginPath();
        ctx.arc(0, 0, rr, i * 1.4, i * 1.4 + 2.1);
        ctx.stroke();
      }

      // Pitch-black event horizon + razor photon ring
      ctx.fillStyle = '#030408';
      ctx.beginPath();
      ctx.arc(0, 0, star.radius, 0, Math.PI * 2);
      ctx.fill();

      ctx.strokeStyle = '#ffdf9e';
      ctx.lineWidth = Math.max(2, 2.5 * invZ);
      ctx.beginPath();
      ctx.arc(0, 0, star.radius, 0, Math.PI * 2);
      ctx.stroke();
    } else {
      const pulse = 1 + 0.025 * Math.sin(realTime * 2.4);
      const glowR = star.radius * 2.4 * pulse;
      const g = ctx.createRadialGradient(0, 0, star.radius * 0.75, 0, 0, glowR);
      g.addColorStop(0, star.color);
      g.addColorStop(0.35, star.glowColor);
      g.addColorStop(1, 'rgba(0,0,0,0)');
      ctx.fillStyle = g;
      ctx.beginPath();
      ctx.arc(0, 0, glowR, 0, Math.PI * 2);
      ctx.fill();

      // Photosphere core
      const core = ctx.createRadialGradient(-star.radius * 0.2, -star.radius * 0.2, star.radius * 0.1, 0, 0, star.radius);
      core.addColorStop(0, '#ffffff');
      core.addColorStop(0.55, star.color);
      core.addColorStop(1, star.glowColor);
      ctx.fillStyle = core;
      ctx.beginPath();
      ctx.arc(0, 0, star.radius, 0, Math.PI * 2);
      ctx.fill();
    }

    ctx.restore();
  }

  _drawPlanetOrMoon(ctx, body, star, zoom, invZ) {
    ctx.save();
    ctx.translate(body.x, body.y);

    // Back ring half (subtle planetary ring)
    if (body.rings) {
      ctx.save();
      ctx.strokeStyle = body.rings.color;
      ctx.lineWidth = body.rings.outer - body.rings.inner;
      ctx.beginPath();
      ctx.arc(0, 0, (body.rings.inner + body.rings.outer) * 0.5, 0, Math.PI * 2);
      ctx.stroke();
      ctx.restore();
    }

    // Atmosphere outer rim halo
    if (body.theme && body.theme.atmo) {
      const atmoR = body.radius * 1.16;
      const g = ctx.createRadialGradient(0, 0, body.radius * 0.88, 0, 0, atmoR);
      g.addColorStop(0, body.theme.atmo);
      g.addColorStop(1, 'rgba(0,0,0,0)');
      ctx.fillStyle = g;
      ctx.beginPath();
      ctx.arc(0, 0, atmoR, 0, Math.PI * 2);
      ctx.fill();
    }

    // Cached procedural surface texture
    const tex = this._getPlanetTexture(body);
    ctx.drawImage(tex, -body.radius, -body.radius, body.radius * 2, body.radius * 2);

    // Dynamic star-lit terminator shadow!
    if (star) {
      const sunAng = Math.atan2(star.y - body.y, star.x - body.x);
      ctx.save();
      ctx.rotate(sunAng);
      ctx.beginPath();
      ctx.arc(0, 0, body.radius, 0, Math.PI * 2);
      ctx.clip();

      const shade = ctx.createLinearGradient(body.radius * 0.8, 0, -body.radius * 0.95, 0);
      shade.addColorStop(0, 'rgba(255, 250, 235, 0.08)');
      shade.addColorStop(0.5, 'rgba(5, 10, 20, 0.14)');
      shade.addColorStop(1, 'rgba(4, 8, 18, 0.64)');
      ctx.fillStyle = shade;
      ctx.fillRect(-body.radius, -body.radius, body.radius * 2, body.radius * 2);
      ctx.restore();
    }

    // Crisp rim outline
    ctx.strokeStyle = body.services && body.services.shipyard
      ? 'rgba(76, 224, 210, 0.5)'
      : body.isGasGiant
        ? 'rgba(255, 165, 110, 0.35)'
        : 'rgba(180, 210, 240, 0.32)';
    ctx.lineWidth = Math.max(1, 1.3 * invZ);
    ctx.beginPath();
    ctx.arc(0, 0, body.radius, 0, Math.PI * 2);
    ctx.stroke();

    // Service Port Beacons (small glowing pad markers around surface when planet has station services!)
    if (body.landable && body.services && (body.services.fuel || body.services.shipyard) && body.radius * zoom > 16) {
      const count = body.services.shipyard ? 4 : 2;
      for (let i = 0; i < count; i++) {
        const a = -Math.PI * 0.5 + (i * Math.PI * 2) / count;
        const bx = Math.cos(a) * (body.radius + 1);
        const by = Math.sin(a) * (body.radius + 1);
        ctx.fillStyle = body.services.shipyard ? PALETTE.cyan : PALETTE.emerald;
        ctx.beginPath();
        ctx.arc(bx, by, Math.max(2, 2.4 * invZ), 0, Math.PI * 2);
        ctx.fill();
      }
    }

    ctx.restore();
  }

  _drawStation(ctx, st, realTime, invZ) {
    ctx.save();
    ctx.translate(st.x, st.y);
    ctx.rotate(realTime * 0.25);

    const r = st.radius;
    // Outer docking ring
    ctx.strokeStyle = '#9fd8e8';
    ctx.fillStyle = '#182638';
    ctx.lineWidth = Math.max(2, 2.2 * invZ);
    ctx.beginPath();
    ctx.arc(0, 0, r, 0, Math.PI * 2);
    ctx.fill();
    ctx.stroke();

    // Inner spokes & hub
    ctx.strokeStyle = '#6288a8';
    ctx.lineWidth = Math.max(1.4, 1.5 * invZ);
    for (let i = 0; i < 4; i++) {
      const a = (i * Math.PI) / 2;
      ctx.beginPath();
      ctx.moveTo(Math.cos(a) * r * 0.35, Math.sin(a) * r * 0.35);
      ctx.lineTo(Math.cos(a) * r * 0.96, Math.sin(a) * r * 0.96);
      ctx.stroke();
    }
    ctx.fillStyle = PALETTE.emerald;
    ctx.beginPath();
    ctx.arc(0, 0, r * 0.3, 0, Math.PI * 2);
    ctx.fill();

    // Docking perimeter strobe dots
    for (let i = 0; i < 4; i++) {
      const a = (i * Math.PI) / 2 + Math.PI / 4;
      ctx.fillStyle = PALETTE.cyan;
      ctx.beginPath();
      ctx.arc(Math.cos(a) * r, Math.sin(a) * r, Math.max(2, 2.2 * invZ), 0, Math.PI * 2);
      ctx.fill();
    }
    ctx.restore();
  }

  _drawJumpGate(ctx, gate, realTime, invZ) {
    ctx.save();
    ctx.translate(gate.x, gate.y);
    const isRisk = gate.jumpMeta && gate.jumpMeta.routeRisk > 0;
    const primaryCol = isRisk ? PALETTE.amber : PALETTE.cyan;
    const coreCol = isRisk ? 'rgba(245, 176, 65, 0.34)' : 'rgba(76, 224, 210, 0.34)';

    // Portal glow
    const g = ctx.createRadialGradient(0, 0, 4, 0, 0, gate.radius * 1.8);
    g.addColorStop(0, coreCol);
    g.addColorStop(1, 'rgba(0,0,0,0)');
    ctx.fillStyle = g;
    ctx.beginPath();
    ctx.arc(0, 0, gate.radius * 1.8, 0, Math.PI * 2);
    ctx.fill();

    // Counter-rotating slipstream rings
    ctx.save();
    ctx.rotate(realTime * 0.8);
    ctx.strokeStyle = primaryCol;
    ctx.lineWidth = Math.max(2.2, 2.6 * invZ);
    ctx.setLineDash([12, 6]);
    ctx.beginPath();
    ctx.arc(0, 0, gate.radius, 0, Math.PI * 2);
    ctx.stroke();
    ctx.restore();

    ctx.save();
    ctx.rotate(-realTime * 1.15);
    ctx.strokeStyle = '#ffffff';
    ctx.lineWidth = Math.max(1.2, 1.5 * invZ);
    ctx.setLineDash([6, 8]);
    ctx.beginPath();
    ctx.arc(0, 0, gate.radius * 0.68, 0, Math.PI * 2);
    ctx.stroke();
    ctx.restore();

    ctx.setLineDash([]);
    ctx.restore();
  }

  /**
   * PRIMARY GUIDANCE (Heliocentric coast trajectory, time marks, target intercept ghost,
   * slingshot Δv callout, braking point cue, and impact point).
   */
  _drawPrimaryGuidance(ctx, system, prediction, targetObj, zoom, invZ, realTime) {
    const pts = prediction.primaryPoints;
    if (pts.length < 2) return;

    ctx.save();

    // Smooth segmented tapering primary trajectory line
    const segCount = pts.length - 1;
    const batch = 24;
    ctx.lineCap = 'round';
    ctx.lineJoin = 'round';
    for (let i = 0; i < segCount; i += batch) {
      const end = Math.min(segCount, i + batch);
      const frac = 1 - i / Math.max(1, segCount);
      ctx.strokeStyle = `rgba(76, 224, 210, ${(0.18 + frac * 0.72).toFixed(3)})`;
      ctx.lineWidth = Math.max(1.5, 2.1) * invZ;
      ctx.beginPath();
      ctx.moveTo(pts[i].x, pts[i].y);
      for (let k = i + 1; k <= end; k++) {
        ctx.lineTo(pts[k].x, pts[k].y);
      }
      ctx.stroke();
    }

    // Time mark dots along primary path
    ctx.fillStyle = '#9cfbf0';
    for (const m of prediction.timeMarks) {
      ctx.beginPath();
      ctx.arc(m.x, m.y, 3.3 * invZ, 0, Math.PI * 2);
      ctx.fill();
    }

    // Target Closest Approach (Intercept Ghost!)
    const ca = prediction.targetClosestApproach;
    if (ca && targetObj) {
      // Faint arc showing where the target moves from now until t_ca
      if (targetObj.orbitRadius > 0) {
        let pcx = 0, pcy = 0;
        if (targetObj.parentId) {
          const p = system.bodyById.get(targetObj.parentId);
          if (p) { pcx = p.x; pcy = p.y; }
        }
        const a0 = Math.atan2(targetObj.y - pcy, targetObj.x - pcx);
        const a1 = a0 + targetObj.omega * ca.t;
        if (!targetObj.parentId) {
          ctx.strokeStyle = 'rgba(245, 176, 65, 0.34)';
          ctx.setLineDash([4 * invZ, 4 * invZ]);
          ctx.lineWidth = 1.4 * invZ;
          ctx.beginPath();
          ctx.arc(pcx, pcy, targetObj.orbitRadius, a0, a1, targetObj.omega < 0);
          ctx.stroke();
        }
      }

      // Dashed connector between Ship@t_ca and Target@t_ca
      ctx.strokeStyle = ca.dist < 80 ? 'rgba(75, 227, 138, 0.72)' : 'rgba(245, 176, 65, 0.55)';
      ctx.setLineDash([5 * invZ, 5 * invZ]);
      ctx.lineWidth = 1.4 * invZ;
      ctx.beginPath();
      ctx.moveTo(ca.shipX, ca.shipY);
      ctx.lineTo(ca.targetX, ca.targetY);
      ctx.stroke();
      ctx.setLineDash([]);

      // Target Ghost Ring at future encounter position!
      const ghostR = Math.max(10 * invZ, targetObj.radius || 18);
      ctx.strokeStyle = ca.dist < 80 ? PALETTE.emerald : PALETTE.amber;
      ctx.lineWidth = 1.6 * invZ;
      ctx.setLineDash([4 * invZ, 3 * invZ]);
      ctx.beginPath();
      ctx.arc(ca.targetX, ca.targetY, ghostR, 0, Math.PI * 2);
      ctx.stroke();
      ctx.setLineDash([]);

      // Ship diamond at closest approach!
      const ds = 6 * invZ;
      ctx.fillStyle = ca.dist < 80 ? PALETTE.emerald : PALETTE.cyan;
      ctx.beginPath();
      ctx.moveTo(ca.shipX, ca.shipY - ds);
      ctx.lineTo(ca.shipX + ds, ca.shipY);
      ctx.lineTo(ca.shipX, ca.shipY + ds);
      ctx.lineTo(ca.shipX - ds, ca.shipY);
      ctx.closePath();
      ctx.fill();
    }

    // Braking Point Cue [BRAKE] on trajectory!
    if (prediction.brakeCue) {
      const bc = prediction.brakeCue;
      const r = 7 * invZ;
      ctx.strokeStyle = bc.burnIn < 0.8 ? PALETTE.coral : PALETTE.amber;
      ctx.lineWidth = 2.2 * invZ;
      ctx.beginPath();
      ctx.arc(bc.x, bc.y, r, 0, Math.PI * 2);
      ctx.stroke();
    }

    // Slingshot Periapsis Indicator!
    if (prediction.slingshot) {
      const sl = prediction.slingshot;
      ctx.strokeStyle = sl.deltaV > 0 ? PALETTE.emerald : PALETTE.amber;
      ctx.lineWidth = 2 * invZ;
      ctx.beginPath();
      ctx.arc(sl.x, sl.y, 7.5 * invZ, 0, Math.PI * 2);
      ctx.stroke();
    }

    // Impact Point Marker (Primary world location + Surface-mapped location on body!)
    if (prediction.impact) {
      const imp = prediction.impact;
      const col = imp.severity === 'safe' ? PALETTE.emerald : imp.severity === 'risky' ? PALETTE.amber : PALETTE.coral;
      const pulse = imp.imminent ? (1 + 0.35 * Math.sin(realTime * 11)) : 1;

      const drawCross = (x, y) => {
        const s = 7.5 * invZ * pulse;
        ctx.strokeStyle = col;
        ctx.lineWidth = 2.2 * invZ;
        ctx.beginPath();
        ctx.moveTo(x - s, y - s);
        ctx.lineTo(x + s, y + s);
        ctx.moveTo(x + s, y - s);
        ctx.lineTo(x - s, y + s);
        ctx.stroke();
        ctx.beginPath();
        ctx.arc(x, y, s * 1.15, 0, Math.PI * 2);
        ctx.stroke();
      };

      // Mark at predicted heliocentric impact spot
      drawCross(imp.worldX, imp.worldY);

      // ALSO mark directly ON the impacted body's current surface at exact landing angle!
      const hitBody = system.bodyById.get(imp.bodyId);
      if (hitBody) {
        const sx = hitBody.x + Math.cos(imp.localAngle) * (hitBody.radius + 2);
        const sy = hitBody.y + Math.sin(imp.localAngle) * (hitBody.radius + 2);
        if (Math.hypot(sx - imp.worldX, sy - imp.worldY) > 12 * invZ) {
          drawCross(sx, sy);
        }
      }
    }

    ctx.restore();
  }

  /**
   * SECONDARY GUIDANCE (Body-relative predicted trajectory, AP/PE markers,
   * circular orbit reference altitude ring, and surface alignment arc).
   */
  _drawSecondaryGuidance(ctx, system, ship, shipX, shipY, prediction, nav, specs, zoom, invZ, realTime) {
    if (!prediction.dominantBodyId) return;
    const dom = system.bodyById.get(prediction.dominantBodyId);
    if (!dom) return;

    const pts = prediction.secondaryPoints;
    ctx.save();

    // Subtle circular-orbit reference ring at ship's current altitude (teaches circularizing!)
    const curR = Math.hypot(shipX - dom.x, shipY - dom.y);
    if (dom.kind !== 'station' && dom.kind !== 'gate' && curR > dom.radius + 14 && curR < dom.soiRadius * 0.92) {
      ctx.strokeStyle = 'rgba(75, 227, 138, 0.14)';
      ctx.setLineDash([3 * invZ, 7 * invZ]);
      ctx.lineWidth = 1.1 * invZ;
      ctx.beginPath();
      ctx.arc(dom.x, dom.y, curR, 0, Math.PI * 2);
      ctx.stroke();
    }

    // Body-relative predicted curve anchored on the body's live position!
    if (pts.length >= 2) {
      ctx.strokeStyle = 'rgba(75, 227, 138, 0.78)';
      ctx.setLineDash([7 * invZ, 4 * invZ]);
      ctx.lineWidth = Math.max(1.6, 2.0) * invZ;
      ctx.beginPath();
      ctx.moveTo(dom.x + pts[0].dx, dom.y + pts[0].dy);
      for (let i = 1; i < pts.length; i++) {
        ctx.lineTo(dom.x + pts[i].dx, dom.y + pts[i].dy);
      }
      ctx.stroke();
      ctx.setLineDash([]);
    }

    // Periapsis & Apoapsis nodes on local orbit
    const drawNode = (node, color) => {
      if (!node) return;
      const nx = dom.x + node.dx;
      const ny = dom.y + node.dy;
      ctx.fillStyle = color;
      ctx.beginPath();
      ctx.arc(nx, ny, 4.2 * invZ, 0, Math.PI * 2);
      ctx.fill();
    };
    drawNode(prediction.periapsis, PALETTE.emerald);
    drawNode(prediction.apoapsis, '#7ee8fa');

    // Close-in Landing Upright Alignment Arc around the ship when near a landable surface!
    const alt = curR - dom.radius - SHIP.FOOT_OFFSET;
    if (dom.landable && alt < Math.max(150, dom.radius * 1.4) && zoom >= 0.45) {
      const upAngle = Math.atan2(shipY - dom.y, shipX - dom.x);
      const tiltErr = Math.abs(angleDiff(ship.angle, upAngle));
      const isDock = dom.kind === 'station' || dom.kind === 'gate';
      const aligned = isDock || tiltErr <= specs.safeTilt;
      const arcR = 26 * invZ;

      // Safe upright sector wedge around ship
      ctx.strokeStyle = aligned ? 'rgba(75, 227, 138, 0.5)' : 'rgba(245, 176, 65, 0.65)';
      ctx.lineWidth = 2.4 * invZ;
      ctx.beginPath();
      ctx.arc(shipX, shipY, arcR, upAngle - specs.safeTilt, upAngle + specs.safeTilt);
      ctx.stroke();

      // Local vertical UP tick
      ctx.strokeStyle = 'rgba(230, 238, 248, 0.6)';
      ctx.lineWidth = 1.4 * invZ;
      ctx.beginPath();
      ctx.moveTo(shipX + Math.cos(upAngle) * (arcR - 3 * invZ), shipY + Math.sin(upAngle) * (arcR - 3 * invZ));
      ctx.lineTo(shipX + Math.cos(upAngle) * (arcR + 5 * invZ), shipY + Math.sin(upAngle) * (arcR + 5 * invZ));
      ctx.stroke();
    }

    ctx.restore();
  }

  _drawParticles(ctx) {
    for (const p of this.particles) {
      const a = Math.max(0, p.life / p.maxLife);
      ctx.globalAlpha = a;
      ctx.fillStyle = p.color;
      ctx.beginPath();
      ctx.arc(p.x, p.y, p.size * (0.4 + 0.6 * a), 0, Math.PI * 2);
      ctx.fill();
    }
    ctx.globalAlpha = 1;
  }

  /**
   * Draws the V-09 rocket with exact main engine plume, exact 4-corner RCS thruster jets,
   * visual upgrade attachments, and subtle prograde/retrograde pips.
   */
  _drawShipShape(ctx, ship, installedSet, scaleBoost = 1) {
    ctx.save();
    ctx.scale(scaleBoost, scaleBoost);

    // 1. Main Engine Exhaust Plume (proportional to throttle!)
    if (ship.throttle > 0.01) {
      const t = ship.throttle;
      const flicker = 0.88 + Math.random() * 0.24;
      const len = (10 + t * 28) * flicker;
      const wid = 3.0 + t * 3.8;

      // Outer luminous envelope
      const grad = ctx.createLinearGradient(-8, 0, -8 - len, 0);
      grad.addColorStop(0, 'rgba(130, 245, 255, 0.95)');
      grad.addColorStop(0.38, 'rgba(255, 186, 86, 0.78)');
      grad.addColorStop(1, 'rgba(255, 90, 40, 0)');
      ctx.fillStyle = grad;
      ctx.beginPath();
      ctx.moveTo(-7.5, -wid * 0.68);
      ctx.lineTo(-8 - len, 0);
      ctx.lineTo(-7.5, wid * 0.68);
      ctx.closePath();
      ctx.fill();

      // White-hot shock core
      ctx.fillStyle = 'rgba(255, 255, 255, 0.95)';
      ctx.beginPath();
      ctx.moveTo(-7.5, -wid * 0.32);
      ctx.lineTo(-8 - len * 0.45, 0);
      ctx.lineTo(-7.5, wid * 0.32);
      ctx.closePath();
      ctx.fill();
    }

    // 2. Exact 4-Corner RCS Thruster Plumes (proportional to |rcsCmd|!)
    // Local coords: +x = nose, +y = starboard (right, CW direction), -y = port (left, CCW direction).
    // Turning LEFT (CCW, rcsCmd < 0): starboard-nose fires +y AND port-tail fires -y!
    // Turning RIGHT (CW, rcsCmd > 0): port-nose fires -y AND starboard-tail fires +y!
    const rcsMag = Math.abs(ship.rcsCmd);
    if (rcsMag > 0.025) {
      const jetLen = (4.5 + rcsMag * 10.5) * (0.88 + Math.random() * 0.24);
      const drawRcsJet = (px, py, dirY) => {
        const g = ctx.createLinearGradient(px, py, px, py + dirY * jetLen);
        g.addColorStop(0, 'rgba(225, 252, 255, 0.95)');
        g.addColorStop(0.5, 'rgba(100, 224, 240, 0.62)');
        g.addColorStop(1, 'rgba(100, 224, 240, 0)');
        ctx.fillStyle = g;
        ctx.beginPath();
        ctx.moveTo(px - 1.4, py);
        ctx.lineTo(px, py + dirY * jetLen);
        ctx.lineTo(px + 1.4, py);
        ctx.closePath();
        ctx.fill();
      };

      if (ship.rcsCmd < 0) {
        // CCW (Turn Left): Starboard nose fires +Y, Port tail fires -Y
        drawRcsJet(4.6, 3.2, +1);
        drawRcsJet(-5.0, -4.4, -1);
      } else {
        // CW (Turn Right): Port nose fires -Y, Starboard tail fires +Y
        drawRcsJet(4.6, -3.2, -1);
        drawRcsJet(-5.0, 4.4, +1);
      }
    }

    // 3. Visual Upgrade Attachments
    const hasTanks = installedSet.has('fuel_2') || installedSet.has('fuel_3');
    const hasHeavyBell = installedSet.has('thruster_2') || installedSet.has('thruster_3');
    const hasShield = installedSet.has('shield_1');
    const hasScoop = installedSet.has('scoop_1');
    const hasHull = installedSet.has('hull_2');

    // Solar Scoop collector fins
    if (hasScoop) {
      ctx.strokeStyle = '#6ce8ff';
      ctx.lineWidth = 1.2;
      ctx.beginPath();
      ctx.moveTo(0, -4.8);
      ctx.lineTo(-2.2, -8.5);
      ctx.moveTo(0, 4.8);
      ctx.lineTo(-2.2, 8.5);
      ctx.stroke();
    }

    // Cryo saddle fuel tanks
    if (hasTanks) {
      ctx.fillStyle = '#c88b4a';
      ctx.strokeStyle = '#253244';
      ctx.lineWidth = 0.8;
      ctx.fillRect(-4.6, -6.2, 6.2, 2.2);
      ctx.fillRect(-4.6, 4.0, 6.2, 2.2);
    }

    // Twin Landing Struts (extending to x = -8.5 = FOOT_OFFSET)
    ctx.strokeStyle = hasHull ? '#f2c166' : '#9ab0c7';
    ctx.lineWidth = hasHull ? 1.7 : 1.3;
    ctx.beginPath();
    ctx.moveTo(-4.2, -4.2);
    ctx.lineTo(-8.4, -7.2);
    ctx.moveTo(-8.4, -8.4);
    ctx.lineTo(-8.4, -6.0);
    ctx.moveTo(-4.2, 4.2);
    ctx.lineTo(-8.4, 7.2);
    ctx.moveTo(-8.4, 8.4);
    ctx.lineTo(-8.4, 6.0);
    ctx.stroke();

    // Main Engine Bell Nozzle
    ctx.fillStyle = hasHeavyBell ? '#46586e' : '#3a4657';
    ctx.strokeStyle = '#9db2c8';
    ctx.lineWidth = 0.9;
    ctx.beginPath();
    ctx.moveTo(-5.5, -2.5);
    ctx.lineTo(-8.2, hasHeavyBell ? -4.1 : -3.3);
    ctx.lineTo(-8.2, hasHeavyBell ? 4.1 : 3.3);
    ctx.lineTo(-5.5, 2.5);
    ctx.closePath();
    ctx.fill();
    ctx.stroke();

    // Main Hull Silhouette (crisp retro-technical capsule + service module)
    ctx.fillStyle = '#dce7f5';
    ctx.strokeStyle = hasShield ? PALETTE.amber : '#243447';
    ctx.lineWidth = hasShield ? 1.4 : 1.0;
    ctx.beginPath();
    ctx.moveTo(9.2, 0); // Nose tip
    ctx.lineTo(3.2, -4.1);
    ctx.lineTo(-5.8, -4.5);
    ctx.lineTo(-6.2, 4.5);
    ctx.lineTo(3.2, 4.1);
    ctx.closePath();
    ctx.fill();
    ctx.stroke();

    // Service stripe & cockpit viewport
    ctx.fillStyle = '#253952';
    ctx.fillRect(-4.6, -4.1, 2.4, 8.2);
    ctx.fillStyle = '#53e2d8';
    ctx.beginPath();
    ctx.ellipse(3.3, 0, 1.9, 1.5, 0, 0, Math.PI * 2);
    ctx.fill();

    // 4 visible RCS thruster blocks on hull corners
    ctx.fillStyle = '#6f859e';
    ctx.fillRect(3.6, -3.9, 2.0, 1.2);
    ctx.fillRect(3.6, 2.7, 2.0, 1.2);
    ctx.fillRect(-5.8, -5.0, 1.8, 1.2);
    ctx.fillRect(-5.8, 3.8, 1.8, 1.2);

    ctx.restore();
  }

  _drawShipWorld(ctx, ship, shipX, shipY, shipAngle, installedUpgrades, nav, specs, zoom, invZ) {
    const installedSet = new Set(installedUpgrades);

    // Local Prograde / Retrograde directional pippers around ship in flight
    if (!ship.landed) {
      const refBody = nav && nav.dominantBody ? nav.dominantBody : null;
      const rvx = refBody ? ship.vx - refBody.vx : ship.vx;
      const rvy = refBody ? ship.vy - refBody.vy : ship.vy;
      const spd = Math.hypot(rvx, rvy);
      if (spd > 2.5) {
        const proAng = Math.atan2(rvy, rvx);
        const pipDist = Math.max(24, 34 * invZ);
        const pipR = Math.max(3.2, 4.2 * invZ);

        // Prograde circle-plus (cyan)
        const px = shipX + Math.cos(proAng) * pipDist;
        const py = shipY + Math.sin(proAng) * pipDist;
        ctx.strokeStyle = 'rgba(76, 224, 210, 0.85)';
        ctx.lineWidth = 1.4 * invZ;
        ctx.beginPath();
        ctx.arc(px, py, pipR, 0, Math.PI * 2);
        ctx.stroke();

        // Retrograde circle-cross (amber)
        const rx = shipX - Math.cos(proAng) * pipDist;
        const ry = shipY - Math.sin(proAng) * pipDist;
        ctx.strokeStyle = 'rgba(245, 176, 65, 0.78)';
        ctx.beginPath();
        ctx.arc(rx, ry, pipR, 0, Math.PI * 2);
        ctx.moveTo(rx - pipR * 0.65, ry - pipR * 0.65);
        ctx.lineTo(rx + pipR * 0.65, ry + pipR * 0.65);
        ctx.moveTo(rx + pipR * 0.65, ry - pipR * 0.65);
        ctx.lineTo(rx - pipR * 0.65, ry + pipR * 0.65);
        ctx.stroke();
      }
    }

    // Draw actual ship (with subtle screen-space minimum marker ring when zoomed very far out)
    ctx.save();
    ctx.translate(shipX, shipY);
    ctx.rotate(shipAngle);
    this._drawShipShape(ctx, ship, installedSet, 1);
    ctx.restore();

    if (zoom < 0.55) {
      // Clean ship position beacon ring so the ship NEVER vanishes at star-system scale!
      ctx.save();
      ctx.translate(shipX, shipY);
      ctx.strokeStyle = '#ffffff';
      ctx.lineWidth = 1.6 * invZ;
      ctx.beginPath();
      ctx.arc(0, 0, 9 * invZ, 0, Math.PI * 2);
      ctx.stroke();
      // Tiny heading tick
      ctx.strokeStyle = PALETTE.cyan;
      ctx.beginPath();
      ctx.moveTo(Math.cos(shipAngle) * 9 * invZ, Math.sin(shipAngle) * 9 * invZ);
      ctx.lineTo(Math.cos(shipAngle) * 16 * invZ, Math.sin(shipAngle) * 16 * invZ);
      ctx.stroke();
      ctx.restore();
    }
  }

  _drawBodyScreenLabels(ctx, system, camera, W, H, targetObj, isMobile) {
    ctx.save();
    const fontSize = isMobile ? 10 : 11;
    ctx.font = `600 ${fontSize}px ui-monospace, SFMono-Regular, Menlo, Consolas, monospace`;
    ctx.textAlign = 'center';

    for (const b of system.bodies) {
      const sc = camera.worldToScreen(b.x, b.y, W, H);
      if (sc.x < -80 || sc.x > W + 80 || sc.y < -80 || sc.y > H + 80) continue;

      const screenR = b.radius * camera.zoom;
      // Hide tiny moon/station labels when zoomed far out unless it's the target
      const isTarget = targetObj && targetObj.id === b.id;
      if (!isTarget && (b.kind === 'moon' || b.kind === 'station') && camera.zoom < 0.22) continue;

      const ly = sc.y + Math.max(screenR, 8) + 14;
      ctx.fillStyle = isTarget
        ? PALETTE.amber
        : b.kind === 'gate'
          ? PALETTE.cyan
          : b.kind === 'station'
            ? PALETTE.emerald
            : 'rgba(218, 232, 248, 0.86)';
      ctx.fillText(b.name.toUpperCase(), sc.x, ly);

      // Mass & Surface Gravity Tag (clear visual mass system!)
      if (b.kind !== 'station' && b.kind !== 'gate' && (screenR > 10 || isTarget || b.kind === 'planet')) {
        const pips = '●'.repeat(b.massClass) + '○'.repeat(5 - b.massClass);
        const sub = b.kind === 'star'
          ? (b.starType === 'black_hole' ? `SINGULARITY · ${pips}` : `STAR · ${pips}`)
          : b.isGasGiant
            ? `GAS GIANT · ${pips}`
            : `${b.gravityG.toFixed(2)}G · ${pips}`;
        ctx.font = `500 ${fontSize - 1}px ui-monospace, SFMono-Regular, Menlo, Consolas, monospace`;
        ctx.fillStyle = 'rgba(148, 174, 205, 0.78)';
        ctx.fillText(sub, sc.x, ly + 12);
        ctx.font = `600 ${fontSize}px ui-monospace, SFMono-Regular, Menlo, Consolas, monospace`;
      }
    }
    ctx.restore();
  }

  _drawTag(ctx, x, y, text, color, bg = 'rgba(7, 13, 24, 0.84)', align = 'left') {
    const padX = 5;
    const h = 16;
    const w = ctx.measureText(text).width + padX * 2;
    let rx = align === 'center' ? x - w * 0.5 : align === 'right' ? x - w : x;
    let ry = y - h * 0.5;
    rx = Math.max(8, Math.min(this.width - w - 8, rx));
    ry = Math.max(8, Math.min(this.height - h - 8, ry));
    ctx.fillStyle = bg;
    ctx.fillRect(rx, ry, w, h);
    ctx.strokeStyle = color;
    ctx.lineWidth = 1;
    ctx.strokeRect(rx + 0.5, ry + 0.5, w - 1, h - 1);
    ctx.fillStyle = color;
    ctx.textAlign = 'left';
    ctx.textBaseline = 'middle';
    ctx.fillText(text, rx + padX, ry + h * 0.5 + 0.5);
  }

  _drawGuidanceScreenLabels(ctx, system, ship, shipX, shipY, specs, prediction, nav, camera, W, H, realTime, isMobile) {
    ctx.save();
    ctx.font = `600 ${isMobile ? 10 : 11}px ui-monospace, SFMono-Regular, Menlo, Consolas, monospace`;

    // 1. Primary Trajectory Time Marks (+5s, +10s, +20s...)
    let lastLx = -999, lastLy = -999;
    for (const m of prediction.timeMarks) {
      const sc = camera.worldToScreen(m.x, m.y, W, H);
      if (sc.x < 24 || sc.x > W - 24 || sc.y < 24 || sc.y > H - 24) continue;
      if (Math.hypot(sc.x - lastLx, sc.y - lastLy) < 44) continue;
      lastLx = sc.x;
      lastLy = sc.y;
      ctx.fillStyle = 'rgba(156, 251, 240, 0.85)';
      ctx.textAlign = 'left';
      ctx.textBaseline = 'middle';
      ctx.fillText(`+${m.t}s`, sc.x + 6, sc.y - 6);
    }

    // 2. Closest Approach Callout
    if (prediction.targetClosestApproach) {
      const ca = prediction.targetClosestApproach;
      const sc = camera.worldToScreen(ca.shipX, ca.shipY, W, H);
      if (sc.x > 20 && sc.x < W - 20 && sc.y > 40 && sc.y < H - 40) {
        const col = ca.dist < 80 ? PALETTE.emerald : PALETTE.amber;
        this._drawTag(
          ctx,
          sc.x + 10,
          sc.y - 12,
          `CA ${formatDist(ca.dist)} · +${ca.t.toFixed(1)}s · ΔV ${Math.round(ca.relSpeed)}`,
          col
        );
      }
    }

    // 3. Slingshot Gravity-Assist Callout!
    if (prediction.slingshot) {
      const sl = prediction.slingshot;
      const sc = camera.worldToScreen(sl.x, sl.y, W, H);
      if (sc.x > 20 && sc.x < W - 20 && sc.y > 40 && sc.y < H - 40) {
        const sign = sl.deltaV >= 0 ? '+' : '';
        const label = sl.deltaV >= 0 ? `SLINGSHOT ${sign}${Math.round(sl.deltaV)} m/s` : `GRAV BRAKE ${Math.round(sl.deltaV)} m/s`;
        this._drawTag(ctx, sc.x + 10, sc.y + 12, label, sl.deltaV >= 0 ? PALETTE.emerald : PALETTE.amber);
      }
    }

    // 4. Braking Point Cue [BRAKE]!
    if (prediction.brakeCue) {
      const bc = prediction.brakeCue;
      const sc = camera.worldToScreen(bc.x, bc.y, W, H);
      if (sc.x > 20 && sc.x < W - 20 && sc.y > 40 && sc.y < H - 40) {
        const urgent = bc.burnIn < 0.9;
        const txt = urgent ? 'BRAKE NOW!' : `BRAKE IN ${bc.burnIn.toFixed(1)}s`;
        this._drawTag(ctx, sc.x + 10, sc.y, txt, urgent ? PALETTE.coral : PALETTE.amber);
      }
    }

    // 5. Secondary Guidance AP / PE + Orbital Regime / Circularize Speed
    if (prediction.dominantBodyId) {
      const dom = system.bodyById.get(prediction.dominantBodyId);
      if (dom) {
        if (prediction.periapsis) {
          const sc = camera.worldToScreen(dom.x + prediction.periapsis.dx, dom.y + prediction.periapsis.dy, W, H);
          if (sc.x > 20 && sc.x < W - 20 && sc.y > 30 && sc.y < H - 30) {
            this._drawTag(ctx, sc.x + 8, sc.y - 8, `PE ${Math.round(prediction.periapsis.alt)}m`, PALETTE.emerald);
          }
        }
        if (prediction.apoapsis) {
          const sc = camera.worldToScreen(dom.x + prediction.apoapsis.dx, dom.y + prediction.apoapsis.dy, W, H);
          if (sc.x > 20 && sc.x < W - 20 && sc.y > 30 && sc.y < H - 30) {
            this._drawTag(ctx, sc.x + 8, sc.y - 8, `AP ${Math.round(prediction.apoapsis.alt)}m`, '#7ee8fa');
          }
        }

        // Local Descent / Orbit Director right beside the ship!
        const shipSc = camera.worldToScreen(shipX, shipY, W, H);
        const dx = shipX - dom.x;
        const dy = shipY - dom.y;
        const dist = Math.hypot(dx, dy) || 1;
        const alt = Math.max(0, dist - dom.radius - SHIP.FOOT_OFFSET);
        const rvx = ship.vx - dom.vx;
        const rvy = ship.vy - dom.vy;
        const relSpd = Math.hypot(rvx, rvy);
        const vRad = (rvx * dx + rvy * dy) / dist;
        const vTan = Math.abs((-rvx * dy + rvy * dx) / dist);
        const vCirc = Math.sqrt(dom.mu / Math.max(dist, dom.radius + 1));

        if (dom.landable && alt < Math.max(150, dom.radius * 1.45)) {
          const upAng = Math.atan2(dy, dx);
          const tiltErr = Math.abs(angleDiff(ship.angle, upAng));
          const isDock = dom.kind === 'station' || dom.kind === 'gate';
          const safeSpd = specs.safeLandSpeed + (isDock ? SHIP.DOCK_EXTRA_SPEED : 0);
          const fatalSpd = specs.fatalLandSpeed + (isDock ? 14 : 0);
          const tiltOk = isDock || tiltErr <= specs.safeTilt;
          let status = 'SAFE TOUCHDOWN';
          let col = PALETTE.emerald;
          if (relSpd > fatalSpd || (!isDock && tiltErr > specs.fatalTilt && relSpd > 14)) {
            status = 'FATAL SPEED';
            col = PALETTE.coral;
          } else if (relSpd > safeSpd || !tiltOk) {
            status = !tiltOk ? 'LEVEL UP!' : 'SLOW DOWN';
            col = PALETTE.amber;
          }
          const tx = Math.min(W - 145, Math.max(16, shipSc.x + 28));
          const ty = Math.min(H - 130, Math.max(90, shipSc.y - 10));
          this._drawTag(ctx, tx, ty, `${status}`, col);
          this._drawTag(ctx, tx, ty + 18, `V/S ${vRad >= 0 ? '+' : ''}${Math.round(vRad)} · H/S ${Math.round(vTan)}`, '#c6daee');
        } else if (dom.kind !== 'station' && dom.kind !== 'gate' && prediction.orbitalRegime) {
          const tx = Math.min(W - 155, Math.max(16, shipSc.x + 26));
          const ty = Math.min(H - 130, Math.max(90, shipSc.y - 26));
          const regCol = prediction.orbitalRegime === 'ORBIT'
            ? PALETTE.emerald
            : prediction.orbitalRegime === 'ESCAPE'
              ? PALETTE.cyan
              : PALETTE.amber;
          this._drawTag(ctx, tx, ty, `${prediction.orbitalRegime} · Vc ${Math.round(vCirc)} m/s`, regCol);
        }
      }
    }

    // 6. Impact Telemetry Callout
    if (prediction.impact) {
      const imp = prediction.impact;
      const col = imp.severity === 'safe' ? PALETTE.emerald : imp.severity === 'risky' ? PALETTE.amber : PALETTE.coral;
      const sc = camera.worldToScreen(imp.worldX, imp.worldY, W, H);
      if (sc.x > 16 && sc.x < W - 16 && sc.y > 40 && sc.y < H - 40) {
        const tag = imp.severity.toUpperCase();
        const prefix = imp.imminent ? '⚠ ' : '';
        this._drawTag(
          ctx,
          Math.min(W - 165, Math.max(12, sc.x + 12)),
          Math.min(H - 80, Math.max(54, sc.y + 14)),
          `${prefix}${tag} · T-${imp.t.toFixed(1)}s · ${Math.round(imp.speed)} m/s`,
          col
        );
      }
    }

    ctx.restore();
  }

  /**
   * Target Reticle (on-screen) & Edge Pointer (off-screen) with Name, Distance, and Approach Speed.
   */
  _drawTargetMarker(ctx, target, shipX, shipY, shipVx, shipVy, camera, W, H, safeInsets, realTime, isMobile) {
    const dx = target.x - shipX;
    const dy = target.y - shipY;
    const distCenter = Math.hypot(dx, dy) || 1;
    const distSurf = Math.max(0, distCenter - (target.radius || 0));
    const ux = dx / distCenter;
    const uy = dy / distCenter;
    // Closing speed (> 0 means approaching target!)
    const tvx = target.vx || 0;
    const tvy = target.vy || 0;
    const closingSpeed = (shipVx - tvx) * ux + (shipVy - tvy) * uy;
    const closeStr = `${closingSpeed >= 0 ? '+' : ''}${Math.round(closingSpeed)} m/s`;
    const closeCol = closingSpeed > 1 ? PALETTE.emerald : closingSpeed < -1 ? PALETTE.amber : PALETTE.muted;

    const sc = camera.worldToScreen(target.x, target.y, W, H);
    const padL = safeInsets.left + 18;
    const padR = W - safeInsets.right - 18;
    const padT = safeInsets.top + 18;
    const padB = H - safeInsets.bottom - 18;

    const onScreen = sc.x >= padL && sc.x <= padR && sc.y >= padT && sc.y <= padB;
    const pulse = 1 + 0.08 * Math.sin(realTime * 5);

    ctx.save();
    ctx.font = `600 ${isMobile ? 10 : 11}px ui-monospace, SFMono-Regular, Menlo, Consolas, monospace`;

    if (onScreen) {
      const r = Math.max(16, (target.radius || 18) * camera.zoom + 9) * pulse;
      const b = Math.min(11, r * 0.42);
      ctx.strokeStyle = PALETTE.amber;
      ctx.lineWidth = 1.8;

      // 4 crisp corner brackets
      const corners = [[-1, -1], [1, -1], [1, 1], [-1, 1]];
      for (const [cx, cy] of corners) {
        ctx.beginPath();
        ctx.moveTo(sc.x + cx * r, sc.y + cy * (r - b));
        ctx.lineTo(sc.x + cx * r, sc.y + cy * r);
        ctx.lineTo(sc.x + cx * (r - b), sc.y + cy * r);
        ctx.stroke();
      }

      const tagY = Math.max(padT + 10, sc.y - r - 12);
      this._drawTag(
        ctx,
        sc.x,
        tagY,
        `${target.name.toUpperCase()} · ${formatDist(distSurf)} · ${closeStr}`,
        PALETTE.amber,
        'rgba(8, 14, 26, 0.85)',
        'center'
      );
    } else {
      // Edge directional pointer clamped to safe viewport boundary!
      const cx = (padL + padR) * 0.5;
      const cy = (padT + padB) * 0.5;
      const vx = sc.x - cx;
      const vy = sc.y - cy;
      const halfW = (padR - padL) * 0.5 - 12;
      const halfH = (padB - padT) * 0.5 - 12;
      const scale = Math.min(
        halfW / Math.max(1, Math.abs(vx)),
        halfH / Math.max(1, Math.abs(vy))
      );
      const ex = cx + vx * scale;
      const ey = cy + vy * scale;
      const ang = Math.atan2(vy, vx);

      ctx.save();
      ctx.translate(ex, ey);
      ctx.rotate(ang);
      ctx.fillStyle = PALETTE.amber;
      ctx.beginPath();
      ctx.moveTo(11, 0);
      ctx.lineTo(-6, -7);
      ctx.lineTo(-3, 0);
      ctx.lineTo(-6, 7);
      ctx.closePath();
      ctx.fill();
      ctx.restore();

      const labelAlign = ex > W * 0.65 ? 'right' : ex < W * 0.35 ? 'left' : 'center';
      const lx = labelAlign === 'right' ? ex - 16 : labelAlign === 'left' ? ex + 16 : ex;
      const ly = ey < H * 0.25 ? ey + 18 : ey > H * 0.75 ? ey - 18 : ey;
      this._drawTag(ctx, lx, ly - 9, `${target.name.toUpperCase()}`, PALETTE.amber, 'rgba(8,14,26,0.88)', labelAlign);
      this._drawTag(ctx, lx, ly + 9, `${formatDist(distSurf)} · ${closeStr}`, closeCol, 'rgba(8,14,26,0.88)', labelAlign);
    }

    ctx.restore();
  }

  /**
   * Close-Up Attitude Scope Inset (PiP).
   * Shown automatically when the main view is too far out to clearly read ship orientation.
   * Non-rotating: shows heading, direction of travel, engine & RCS firing, and any nearby surface!
   */
  _drawCloseUpInset(ctx, { system, ship, shipX, shipY, shipAngle, installedUpgrades, nav, W, H, safeInsets, isMobile, alpha }) {
    const size = isMobile ? 104 : 138;
    const insetZoom = isMobile ? 1.85 : 2.35;
    const margin = isMobile ? 10 : 16;

    // Place cleanly away from HUD & touch buttons using live measured safeInsets:
    // Desktop: bottom-left above ship condition bar; Mobile: upper-left cleanly below Objective bar!
    const x = margin;
    const y = isMobile
      ? safeInsets.top + 8
      : Math.max(safeInsets.top + 12, H - safeInsets.bottom - size - 16);
    const cx = x + size * 0.5;
    const cy = y + size * 0.5;
    const r = size * 0.5;

    ctx.save();
    ctx.globalAlpha = alpha;

    // Chamfered dark radar bezel
    ctx.fillStyle = 'rgba(7, 13, 25, 0.9)';
    ctx.beginPath();
    ctx.arc(cx, cy, r, 0, Math.PI * 2);
    ctx.fill();

    // Clip inside scope circle
    ctx.save();
    ctx.beginPath();
    ctx.arc(cx, cy, r - 1.5, 0, Math.PI * 2);
    ctx.clip();

    // Subtle range rings (20m and 40m)
    ctx.strokeStyle = 'rgba(110, 165, 215, 0.16)';
    ctx.lineWidth = 1;
    ctx.beginPath();
    ctx.arc(cx, cy, 20 * insetZoom, 0, Math.PI * 2);
    ctx.stroke();
    ctx.beginPath();
    ctx.moveTo(cx - r, cy);
    ctx.lineTo(cx + r, cy);
    ctx.moveTo(cx, cy - r);
    ctx.lineTo(cx, cy + r);
    ctx.stroke();

    // Render ANY nearby surface within scope range!
    const scopeWorldR = r / insetZoom;
    for (const b of system.bodies) {
      const dist = Math.hypot(b.x - shipX, b.y - shipY);
      if (dist - b.radius < scopeWorldR + 18) {
        const bx = cx + (b.x - shipX) * insetZoom;
        const by = cy + (b.y - shipY) * insetZoom;
        const br = b.radius * insetZoom;
        ctx.fillStyle = b.theme ? b.theme.base : (b.color || '#5d6b7c');
        ctx.strokeStyle = b.fatal ? PALETTE.coral : PALETTE.emerald;
        ctx.lineWidth = 1.6;
        ctx.beginPath();
        ctx.arc(bx, by, br, 0, Math.PI * 2);
        ctx.fill();
        ctx.stroke();
      }
    }

    // Heading line (white dashed)
    ctx.strokeStyle = 'rgba(230, 238, 248, 0.45)';
    ctx.setLineDash([3, 3]);
    ctx.lineWidth = 1.2;
    ctx.beginPath();
    ctx.moveTo(cx, cy);
    ctx.lineTo(cx + Math.cos(shipAngle) * (r - 8), cy + Math.sin(shipAngle) * (r - 8));
    ctx.stroke();
    ctx.setLineDash([]);

    // Direction of Travel (Prograde cyan arrow + Retrograde amber tick)
    const refBody = nav && nav.dominantBody ? nav.dominantBody : null;
    const rvx = refBody ? ship.vx - refBody.vx : ship.vx;
    const rvy = refBody ? ship.vy - refBody.vy : ship.vy;
    const spd = Math.hypot(rvx, rvy);
    if (spd > 1.5) {
      const proAng = Math.atan2(rvy, rvx);
      const len = Math.min(r - 12, 22 + spd * 0.22);
      const px = cx + Math.cos(proAng) * len;
      const py = cy + Math.sin(proAng) * len;
      ctx.strokeStyle = PALETTE.cyan;
      ctx.lineWidth = 1.8;
      ctx.beginPath();
      ctx.moveTo(cx, cy);
      ctx.lineTo(px, py);
      ctx.stroke();
      ctx.fillStyle = PALETTE.cyan;
      ctx.beginPath();
      ctx.arc(px, py, 3, 0, Math.PI * 2);
      ctx.fill();

      // Retrograde tick on bezel
      const rx = cx - Math.cos(proAng) * (r - 7);
      const ry = cy - Math.sin(proAng) * (r - 7);
      ctx.fillStyle = PALETTE.amber;
      ctx.beginPath();
      ctx.arc(rx, ry, 2.5, 0, Math.PI * 2);
      ctx.fill();
    }

    // Detailed Ship up close (with real main flame & 4-corner RCS jets!)
    ctx.save();
    ctx.translate(cx, cy);
    ctx.rotate(shipAngle);
    this._drawShipShape(ctx, ship, new Set(installedUpgrades), insetZoom);
    ctx.restore();

    ctx.restore(); // End clip

    // Outer scope ring bezel
    ctx.strokeStyle = 'rgba(76, 224, 210, 0.55)';
    ctx.lineWidth = 1.6;
    ctx.beginPath();
    ctx.arc(cx, cy, r, 0, Math.PI * 2);
    ctx.stroke();

    // Clean label under scope
    ctx.font = `600 ${isMobile ? 9 : 10}px ui-monospace, SFMono-Regular, Menlo, Consolas, monospace`;
    ctx.textAlign = 'center';
    ctx.fillStyle = 'rgba(160, 198, 230, 0.85)';
    const refTag = refBody ? `SCOPE · ${refBody.name.toUpperCase()}` : 'SCOPE · SYSTEM';
    ctx.fillText(refTag, cx, y + size + 11);

    ctx.restore();
  }
}
