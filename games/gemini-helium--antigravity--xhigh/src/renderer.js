// Calm, retro-technical Canvas 2D renderer for Escape-V.
// Draws procedural starfield, drafting grid, real-time terminator-shaded bodies,
// shadow-clipped pulsar beams, boost rings, debris belts, primary & secondary
// orbital guidance, CPA calipers, impact markers, ship vector with upgrade visuals
// & exact RCS/main plumes, particles, off-screen target edge arrows, and close-up inset.

import { getBodyState, getOrbitalPointState, getBeltRockPos } from './universe.js';
import { isStarLike, getReferenceFrame } from './physics.js';
import {
  TAU,
  PI,
  clamp,
  wrapAngle,
  formatDist,
  formatMass,
  formatSpeed,
  formatTime,
  rgba,
} from './math.js';

const PALETTE = {
  ink: '#e8e2d0',
  inkDim: 'rgba(232, 226, 208, 0.55)',
  cyan: '#63c5da',
  cyanSoft: 'rgba(99, 197, 218, 0.28)',
  amber: '#f0a830',
  gold: '#e0bd6c',
  emerald: '#58d68d',
  coral: '#e85a4f',
  violet: '#a98bff',
  slate: '#2c3f56',
  glass: 'rgba(8, 14, 24, 0.84)',
};

export class Renderer {
  constructor(canvas) {
    this.canvas = canvas;
    this.ctx = canvas.getContext('2d');
    this.width = 1;
    this.height = 1;
    this.dpr = 1;
    this.stars = this.createStarfield();
    this.insetAlpha = 0;
  }

  createStarfield() {
    const out = [];
    // Deterministic starfield so visual frame feels steady across restarts
    let s = 133791;
    const rnd = () => {
      s = (Math.imul(s, 1664525) + 1013904223) >>> 0;
      return s / 4294967296;
    };
    const hues = ['#eef2f7', '#ffe8c2', '#c8e4ff', '#d8d2c6', '#ffd2b0'];
    for (let i = 0; i < 240; i++) {
      out.push({
        x: rnd(),
        y: rnd(),
        size: rnd() < 0.14 ? 1.85 : rnd() < 0.45 ? 1.25 : 0.85,
        alpha: 0.22 + rnd() * 0.58,
        parallax: 0.015 + rnd() * 0.045,
        twinklePhase: rnd() * TAU,
        color: hues[Math.floor(rnd() * hues.length)],
      });
    }
    return out;
  }

  resize() {
    const rect = this.canvas.getBoundingClientRect();
    const w = Math.max(1, Math.floor(rect.width));
    const h = Math.max(1, Math.floor(rect.height));
    const dpr = Math.min(3, Math.max(1, window.devicePixelRatio || 1));
    if (w !== this.width || h !== this.height || dpr !== this.dpr) {
      this.width = w;
      this.height = h;
      this.dpr = dpr;
      this.canvas.width = Math.round(w * dpr);
      this.canvas.height = Math.round(h * dpr);
    }
  }

  worldToScreen(wx, wy, cam) {
    return {
      x: (wx - cam.x) * cam.zoom + this.width * 0.5,
      y: (wy - cam.y) * cam.zoom + this.height * 0.5,
    };
  }

  screenToWorld(sx, sy, cam) {
    return {
      x: (sx - this.width * 0.5) / cam.zoom + cam.x,
      y: (sy - this.height * 0.5) / cam.zoom + cam.y,
    };
  }

  render(state, realTime) {
    const ctx = this.ctx;
    const { system, ship, stats, cam, guidance, particles, target, targetMission, safeInsets, time, shake, refBanner } = state;
    const w = this.width;
    const h = this.height;

    ctx.save();
    ctx.setTransform(this.dpr, 0, 0, this.dpr, 0, 0);

    // --- 1. Deep Backdrop ---
    ctx.fillStyle = system.archetype.bgTint || '#080e18';
    ctx.fillRect(0, 0, w, h);

    // Subtle radial ambient glow from center
    const centerScr = this.worldToScreen(0, 0, cam);
    const bgGlow = ctx.createRadialGradient(
      centerScr.x, centerScr.y, 10,
      centerScr.x, centerScr.y, Math.max(w, h) * 0.85,
    );
    bgGlow.addColorStop(0, rgba(system.archetype.rimColor || '#f0a830', 0.085));
    bgGlow.addColorStop(0.45, rgba('#1b2e47', 0.06));
    bgGlow.addColorStop(1, 'rgba(0,0,0,0)');
    ctx.fillStyle = bgGlow;
    ctx.fillRect(0, 0, w, h);

    // Subtle parallax stars
    for (let i = 0; i < this.stars.length; i++) {
      const st = this.stars[i];
      const sx = ((st.x * w - cam.x * st.parallax) % w + w) % w;
      const sy = ((st.y * h - cam.y * st.parallax) % h + h) % h;
      const tw = 0.82 + 0.18 * Math.sin(realTime * 1.4 + st.twinklePhase);
      ctx.globalAlpha = st.alpha * tw;
      ctx.fillStyle = st.color;
      ctx.fillRect(sx, sy, st.size, st.size);
    }
    ctx.globalAlpha = 1;

    // Camera micro-shake on impact/liftoff/damage
    const sxOff = shake > 0.01 ? (Math.random() * 2 - 1) * shake * 7 : 0;
    const syOff = shake > 0.01 ? (Math.random() * 2 - 1) * shake * 7 : 0;

    // --- 2. World Transform ---
    ctx.save();
    ctx.translate(w * 0.5 + sxOff, h * 0.5 + syOff);
    ctx.scale(cam.zoom, cam.zoom);
    ctx.translate(-cam.x, -cam.y);

    this.drawDraftingGrid(ctx, cam, w, h, system);
    this.drawOrbitPaths(ctx, system, time, cam.zoom);
    this.drawHazardZones(ctx, system, time, cam.zoom, realTime);
    this.drawDebrisBelts(ctx, system, time, cam.zoom);
    this.drawBoostRings(ctx, system, time, cam.zoom, realTime);
    this.drawJumpGate(ctx, system, time, cam.zoom, realTime);
    this.drawGuidanceLines(ctx, system, ship, guidance, cam, realTime);

    // Determine primary light source for terminator shading
    const lightBody = system.bodies.find((b) => isStarLike(b)) || system.bodies[0];
    const lightPos = getBodyState(system, lightBody, time);

    // Draw planets, moons, stars
    for (let i = 0; i < system.bodies.length; i++) {
      const b = system.bodies[i];
      this.drawBody(ctx, system, b, time, lightPos, cam.zoom, realTime, ship);
    }

    this.drawStations(ctx, system, time, cam.zoom, realTime);
    this.drawAnomalies(ctx, system, time, cam.zoom, realTime);

    // Reset per-frame screen-space label collision table
    this.placedRects = [];

    // Draw impact & CPA & AP/PE markers in world space (sized sharply in screen pixels!)
    this.drawGuidanceMarkers(ctx, system, ship, guidance, targetMission, time, cam, realTime);

    // Draw particles (exhaust dust, sparks, mission bursts)
    this.drawParticles(ctx, particles, cam.zoom);

    // Draw the ship itself (when zoom makes ship visible)
    if (ship.state !== 'destroyed') {
      const shipPx = stats.visualLength ? stats.visualLength * cam.zoom : 24 * cam.zoom;
      if (shipPx >= 7) {
        this.drawShipVector(ctx, ship, stats, 1, {
          alt: state.nearestAlt,
          showVectors: false,
          realTime,
          domBody: ship.dominantBody,
        });
      } else {
        // Tiny crisp beacon chevron at ship position so ship is always readable at max zoom-out
        const r = 6 / cam.zoom;
        ctx.save();
        ctx.translate(ship.x, ship.y);
        ctx.rotate(ship.angle);
        ctx.fillStyle = PALETTE.ink;
        ctx.strokeStyle = PALETTE.cyan;
        ctx.lineWidth = 1.4 / cam.zoom;
        ctx.beginPath();
        ctx.moveTo(r * 1.35, 0);
        ctx.lineTo(-r * 0.9, -r * 0.78);
        ctx.lineTo(-r * 0.45, 0);
        ctx.lineTo(-r * 0.9, r * 0.78);
        ctx.closePath();
        ctx.fill();
        ctx.stroke();
        ctx.restore();
      }
      // Subtle local prograde/retrograde diamond ticks around ship when flying
      if (ship.state === 'flying' && shipPx >= 11) {
        this.drawShipVelocityTicks(ctx, system, ship, time, cam.zoom);
      }
    }

    ctx.restore(); // End world transform

    // --- 3. Screen-Space crisp labels, target reticle, offscreen arrow, and close-up inset ---
    this.drawTargetOverlay(ctx, system, ship, guidance, target, targetMission, time, cam, safeInsets, realTime);
    this.drawBodyLabels(ctx, system, time, cam, ship, target, safeInsets);
    this.drawImminentWarningFrame(ctx, guidance, ship, realTime, w, h);

    if (refBanner && refBanner.timer > 0) {
      const alpha = clamp(refBanner.timer * 1.4, 0, 1);
      ctx.save();
      ctx.globalAlpha = alpha;
      const by = safeInsets.top + 54;
      ctx.font = '600 11px ui-monospace, SFMono-Regular, Consolas, monospace';
      const label = `REF FRAME → ${refBanner.to}`;
      const tw = ctx.measureText(label).width + 20;
      ctx.fillStyle = 'rgba(8, 16, 28, 0.88)';
      ctx.strokeStyle = PALETTE.cyan;
      ctx.lineWidth = 1;
      this.roundRect(ctx, w * 0.5 - tw * 0.5, by, tw, 22, 4);
      ctx.fill();
      ctx.stroke();
      ctx.fillStyle = PALETTE.cyan;
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.fillText(label, w * 0.5, by + 11.5);
      ctx.restore();
    }

    // Close-up ship attitude inset when main view is zoomed far out
    const wantInset = state.mode !== 'title' && ship.state !== 'destroyed' && 24 * cam.zoom < 12;
    this.insetAlpha = clamp(this.insetAlpha + (wantInset ? 1 : -1) * 0.09, 0, 1);
    if (this.insetAlpha > 0.02 && ship.state !== 'destroyed') {
      this.drawCloseUpInset(ctx, system, ship, stats, safeInsets, time, realTime, state.nearestInfo);
    }

    // Damage flash vignette
    if (ship.damageFlash > 0.02) {
      const g = ctx.createRadialGradient(w * 0.5, h * 0.5, Math.min(w, h) * 0.25, w * 0.5, h * 0.5, Math.max(w, h) * 0.72);
      g.addColorStop(0, 'rgba(232,90,79,0)');
      g.addColorStop(1, `rgba(232,90,79,${ship.damageFlash * 0.38})`);
      ctx.fillStyle = g;
      ctx.fillRect(0, 0, w, h);
    }

    // Subtle warp streak vignette when holding W
    if (state.warpFactor > 1.05) {
      ctx.save();
      const intensity = clamp((state.warpFactor - 1) / 7, 0, 1);
      const vg = ctx.createRadialGradient(w * 0.5, h * 0.5, Math.min(w, h) * 0.35, w * 0.5, h * 0.5, Math.max(w, h) * 0.7);
      vg.addColorStop(0, 'rgba(99,197,218,0)');
      vg.addColorStop(1, `rgba(99,197,218,${0.08 + intensity * 0.08})`);
      ctx.fillStyle = vg;
      ctx.fillRect(0, 0, w, h);
      ctx.restore();
    }

    ctx.restore();
  }

  drawDraftingGrid(ctx, cam, w, h, system) {
    // Choose a clean drafting grid spacing adapted to zoom so lines stay calm & crisp
    const targetPx = 110;
    const raw = targetPx / cam.zoom;
    const pow = Math.pow(10, Math.floor(Math.log10(raw)));
    const norm = raw / pow;
    const step = norm < 2 ? pow * 2 : norm < 5 ? pow * 5 : pow * 10;

    const halfW = (w * 0.5) / cam.zoom;
    const halfH = (h * 0.5) / cam.zoom;
    const minX = Math.floor((cam.x - halfW) / step) * step;
    const maxX = Math.ceil((cam.x + halfW) / step) * step;
    const minY = Math.floor((cam.y - halfH) / step) * step;
    const maxY = Math.ceil((cam.y + halfH) / step) * step;

    ctx.save();
    ctx.strokeStyle = 'rgba(130, 165, 200, 0.06)';
    ctx.lineWidth = 1 / cam.zoom;
    ctx.beginPath();
    for (let x = minX; x <= maxX; x += step) {
      ctx.moveTo(x, minY);
      ctx.lineTo(x, maxY);
    }
    for (let y = minY; y <= maxY; y += step) {
      ctx.moveTo(minX, y);
      ctx.lineTo(maxX, y);
    }
    ctx.stroke();

    // Subtle concentric polar range rings from system center
    ctx.strokeStyle = 'rgba(130, 175, 215, 0.05)';
    ctx.setLineDash([6 / cam.zoom, 10 / cam.zoom]);
    for (let r = 1000; r <= system.outerRadius + 500; r += 1000) {
      ctx.beginPath();
      ctx.arc(0, 0, r, 0, TAU);
      ctx.stroke();
    }
    ctx.setLineDash([]);
    ctx.restore();
  }

  drawOrbitPaths(ctx, system, t, zoom) {
    ctx.save();
    ctx.lineWidth = 1 / zoom;
    for (let i = 0; i < system.bodies.length; i++) {
      const b = system.bodies[i];
      if (!b.semiMajor || b.semiMajor <= 0) continue;

      let ox = 0;
      let oy = 0;
      if (b.parentId) {
        const ps = getBodyState(system, system.bodyById[b.parentId], t);
        ox = ps.x;
        oy = ps.y;
      }

      const a = b.semiMajor;
      const e = b.ecc || 0;
      const c = a * e;
      const semiMinor = a * Math.sqrt(1 - e * e);

      ctx.save();
      ctx.translate(ox, oy);
      ctx.rotate(b.argPeriapsis || 0);
      ctx.beginPath();
      ctx.ellipse(-c, 0, a, semiMinor, 0, 0, TAU);
      ctx.strokeStyle = b.parentId
        ? 'rgba(150, 185, 215, 0.14)'
        : b.isComet
          ? 'rgba(140, 232, 244, 0.18)'
          : 'rgba(150, 185, 215, 0.13)';
      if (b.isComet) ctx.setLineDash([5 / zoom, 5 / zoom]);
      ctx.stroke();
      ctx.restore();
    }

    // Subtle SOI gravity well contour around planets & moons
    for (let i = 0; i < system.bodies.length; i++) {
      const b = system.bodies[i];
      if (isStarLike(b)) continue;
      const bs = getBodyState(system, b, t);
      ctx.strokeStyle = b.parentId ? 'rgba(99, 197, 218, 0.08)' : 'rgba(99, 197, 218, 0.10)';
      ctx.setLineDash([4 / zoom, 8 / zoom]);
      ctx.beginPath();
      ctx.arc(bs.x, bs.y, b.soiRadius, 0, TAU);
      ctx.stroke();
    }
    ctx.setLineDash([]);
    ctx.restore();
  }

  drawHazardZones(ctx, system, t, zoom, realTime) {
    for (let i = 0; i < system.bodies.length; i++) {
      const b = system.bodies[i];
      const bs = getBodyState(system, b, t);

      if (b.heatRadius) {
        const g = ctx.createRadialGradient(bs.x, bs.y, b.radius, bs.x, bs.y, b.heatRadius);
        g.addColorStop(0, rgba(b.atmosphereColor || '#ff9c42', 0.24));
        g.addColorStop(0.65, rgba('#f07232', 0.08));
        g.addColorStop(1, 'rgba(240, 114, 50, 0)');
        ctx.fillStyle = g;
        ctx.beginPath();
        ctx.arc(bs.x, bs.y, b.heatRadius, 0, TAU);
        ctx.fill();

        ctx.save();
        ctx.strokeStyle = 'rgba(240, 140, 62, 0.26)';
        ctx.lineWidth = 1.1 / zoom;
        ctx.setLineDash([8 / zoom, 6 / zoom]);
        ctx.beginPath();
        ctx.arc(bs.x, bs.y, b.heatRadius, 0, TAU);
        ctx.stroke();
        ctx.restore();
      }

      if (b.radRadius && b.radIntensity > 0) {
        const pulse = 0.09 + 0.04 * Math.sin(realTime * 2.5 + i);
        const g = ctx.createRadialGradient(bs.x, bs.y, b.radius, bs.x, bs.y, b.radRadius);
        g.addColorStop(0, rgba('#a98bff', pulse + 0.05));
        g.addColorStop(1, 'rgba(169, 139, 255, 0)');
        ctx.fillStyle = g;
        ctx.beginPath();
        ctx.arc(bs.x, bs.y, b.radRadius, 0, TAU);
        ctx.fill();

        ctx.save();
        ctx.strokeStyle = 'rgba(180, 135, 255, 0.28)';
        ctx.lineWidth = 1 / zoom;
        ctx.setLineDash([3 / zoom, 7 / zoom]);
        ctx.beginPath();
        ctx.arc(bs.x, bs.y, b.radRadius, 0, TAU);
        ctx.stroke();
        ctx.restore();
      }

      // Pulsar sweeping twin radiation beams (with planetary shadow gaps!)
      if (b.kind === 'pulsar') {
        const beamAngle = b.beamSpeed * t;
        for (const offset of [0, PI]) {
          const ang = beamAngle + offset;
          ctx.save();
          // Build wedge fan subtracting occluded rays so planet shadows show visibly!
          const slices = 20;
          const range = b.beamRange;
          const startA = ang - b.beamHalfWidth;
          const endA = ang + b.beamHalfWidth;
          const grad = ctx.createRadialGradient(bs.x, bs.y, b.radius, bs.x, bs.y, range);
          grad.addColorStop(0, 'rgba(185, 240, 255, 0.50)');
          grad.addColorStop(0.55, 'rgba(140, 125, 255, 0.16)');
          grad.addColorStop(1, 'rgba(140, 125, 255, 0)');
          ctx.fillStyle = grad;
          ctx.beginPath();
          ctx.moveTo(bs.x, bs.y);
          for (let s = 0; s <= slices; s++) {
            const ra = startA + ((endA - startA) * s) / slices;
            const nx = Math.cos(ra);
            const ny = Math.sin(ra);
            let maxD = range;
            for (let j = 0; j < system.bodies.length; j++) {
              const p = system.bodies[j];
              if (p.id === b.id || isStarLike(p)) continue;
              const ps = getBodyState(system, p, t);
              const ox = ps.x - bs.x;
              const oy = ps.y - bs.y;
              const proj = ox * nx + oy * ny;
              if (proj <= 0 || proj >= maxD) continue;
              const perp = Math.abs(ox * (-ny) + oy * nx);
              if (perp < p.radius * 0.96) {
                maxD = Math.min(maxD, Math.max(b.radius, proj));
              }
            }
            ctx.lineTo(bs.x + nx * maxD, bs.y + ny * maxD);
          }
          ctx.closePath();
          ctx.fill();
          ctx.restore();
        }
      }
    }
  }

  drawDebrisBelts(ctx, system, t, zoom) {
    for (let bi = 0; bi < system.debrisBelts.length; bi++) {
      const belt = system.debrisBelts[bi];
      ctx.save();
      ctx.strokeStyle = 'rgba(205, 185, 150, 0.08)';
      ctx.lineWidth = (belt.outerR - belt.innerR);
      ctx.beginPath();
      ctx.arc(0, 0, (belt.innerR + belt.outerR) * 0.5, 0, TAU);
      ctx.stroke();

      ctx.fillStyle = '#8b8378';
      ctx.strokeStyle = '#c5baab';
      ctx.lineWidth = Math.max(0.7, 1 / zoom);
      for (let i = 0; i < belt.rocks.length; i++) {
        const rock = belt.rocks[i];
        const rp = getBeltRockPos(belt, rock, t);
        ctx.save();
        ctx.translate(rp.x, rp.y);
        ctx.rotate(rock.rot + rock.rotSpeed * t);
        ctx.beginPath();
        const n = rock.verts.length;
        for (let k = 0; k < n; k++) {
          const a = (k / n) * TAU;
          const r = rock.size * rock.verts[k];
          if (k === 0) ctx.moveTo(Math.cos(a) * r, Math.sin(a) * r);
          else ctx.lineTo(Math.cos(a) * r, Math.sin(a) * r);
        }
        ctx.closePath();
        ctx.fill();
        ctx.stroke();
        ctx.restore();
      }
      ctx.restore();
    }
  }

  drawBoostRings(ctx, system, t, zoom, realTime) {
    for (let i = 0; i < system.boostRings.length; i++) {
      const ring = system.boostRings[i];
      const ang = ring.meanAnomaly0 + ring.meanMotion * t * ring.orbitDir;
      const rx = Math.cos(ang) * ring.orbitRadius;
      const ry = Math.sin(ang) * ring.orbitRadius;
      const dir = ang + (ring.orbitDir < 0 ? -PI * 0.5 : PI * 0.5);
      const pulse = 0.72 + 0.28 * Math.sin(realTime * 4 + i);

      ctx.save();
      ctx.translate(rx, ry);
      ctx.rotate(dir);

      ctx.strokeStyle = rgba(PALETTE.gold, 0.55 + pulse * 0.35);
      ctx.lineWidth = Math.max(2, 3.2 / zoom);
      ctx.beginPath();
      ctx.ellipse(0, 0, ring.width * 0.25, ring.width * 0.62, 0, 0, TAU);
      ctx.stroke();

      // Inner chevron arrows showing boost direction
      ctx.strokeStyle = PALETTE.cyan;
      ctx.lineWidth = Math.max(1.2, 2 / zoom);
      for (const ox of [-10, 8]) {
        ctx.beginPath();
        ctx.moveTo(ox - 8, -12);
        ctx.lineTo(ox + 6, 0);
        ctx.lineTo(ox - 8, 12);
        ctx.stroke();
      }
      ctx.restore();
    }
  }

  drawJumpGate(ctx, system, t, zoom, realTime) {
    const g = system.jumpGate;
    if (!g) return;
    const gs = getOrbitalPointState(system, g, t);
    const r = g.triggerRadius;

    ctx.save();
    ctx.translate(gs.x, gs.y);

    // Portal glow
    const grad = ctx.createRadialGradient(0, 0, r * 0.12, 0, 0, r * 1.15);
    grad.addColorStop(0, 'rgba(99, 232, 245, 0.42)');
    grad.addColorStop(0.55, 'rgba(130, 115, 255, 0.18)');
    grad.addColorStop(1, 'rgba(99, 197, 218, 0)');
    ctx.fillStyle = grad;
    ctx.beginPath();
    ctx.arc(0, 0, r * 1.15, 0, TAU);
    ctx.fill();

    // Rotating technical aperture rings
    ctx.strokeStyle = PALETTE.gold;
    ctx.lineWidth = Math.max(2.2, 3 / zoom);
    ctx.save();
    ctx.rotate(realTime * 0.55);
    for (let k = 0; k < 4; k++) {
      ctx.beginPath();
      ctx.arc(0, 0, r, k * PI * 0.5 + 0.18, k * PI * 0.5 + PI * 0.5 - 0.18);
      ctx.stroke();
    }
    ctx.restore();

    ctx.strokeStyle = PALETTE.cyan;
    ctx.lineWidth = Math.max(1.4, 2 / zoom);
    ctx.save();
    ctx.rotate(-realTime * 0.9);
    ctx.setLineDash([12, 10]);
    ctx.beginPath();
    ctx.arc(0, 0, r * 0.72, 0, TAU);
    ctx.stroke();
    ctx.setLineDash([]);
    ctx.restore();

    ctx.restore();
  }

  drawBody(ctx, system, b, t, lightPos, zoom, realTime, ship) {
    const bs = getBodyState(system, b, t);
    const r = b.radius;

    ctx.save();
    ctx.translate(bs.x, bs.y);

    // Comet solar-wind tail pointing directly away from primary star
    if (b.isComet) {
      const lx = bs.x - lightPos.x;
      const ly = bs.y - lightPos.y;
      const tailAng = Math.atan2(ly, lx);
      ctx.save();
      ctx.rotate(tailAng);
      const tg = ctx.createLinearGradient(0, 0, r * 7.5, 0);
      tg.addColorStop(0, 'rgba(155, 240, 250, 0.34)');
      tg.addColorStop(1, 'rgba(155, 240, 250, 0)');
      ctx.fillStyle = tg;
      ctx.beginPath();
      ctx.moveTo(0, -r * 0.75);
      ctx.lineTo(r * 7.5, -r * 2.1);
      ctx.lineTo(r * 7.5, r * 2.1);
      ctx.lineTo(0, r * 0.75);
      ctx.closePath();
      ctx.fill();
      ctx.restore();
    }

    // Back half of planetary ring
    if (b.ringInner && b.ringOuter) {
      ctx.save();
      ctx.rotate(-0.32);
      ctx.strokeStyle = rgba(b.ringColor || '#d0d0c0', 0.32);
      ctx.lineWidth = (b.ringOuter - b.ringInner) * 0.65;
      ctx.beginPath();
      ctx.ellipse(0, 0, (b.ringInner + b.ringOuter) * 0.5, (b.ringInner + b.ringOuter) * 0.19, 0, PI, TAU);
      ctx.stroke();
      ctx.restore();
    }

    // Black hole accretion disk
    if (b.kind === 'blackhole') {
      ctx.save();
      const pulse = 0.85 + 0.15 * Math.sin(realTime * 3.1);
      const ag = ctx.createRadialGradient(0, 0, r * 0.92, 0, 0, b.atmoRadius * pulse);
      ag.addColorStop(0, 'rgba(255, 232, 165, 0.95)');
      ag.addColorStop(0.28, 'rgba(240, 145, 48, 0.65)');
      ag.addColorStop(0.65, 'rgba(180, 75, 45, 0.18)');
      ag.addColorStop(1, 'rgba(0,0,0,0)');
      ctx.fillStyle = ag;
      ctx.beginPath();
      ctx.arc(0, 0, b.atmoRadius * pulse, 0, TAU);
      ctx.fill();

      // Event horizon disk
      ctx.fillStyle = '#030306';
      ctx.beginPath();
      ctx.arc(0, 0, r, 0, TAU);
      ctx.fill();
      ctx.strokeStyle = '#ffcf7a';
      ctx.lineWidth = Math.max(1.8, 2.5 / zoom);
      ctx.stroke();
      ctx.restore();
      ctx.restore();
      return;
    }

    // Star / Pulsar corona
    if (b.kind === 'star' || b.kind === 'pulsar') {
      const corona = ctx.createRadialGradient(0, 0, r * 0.85, 0, 0, b.atmoRadius);
      corona.addColorStop(0, rgba(b.color, 0.95));
      corona.addColorStop(0.45, rgba(b.atmosphereColor || b.color2, 0.35));
      corona.addColorStop(1, rgba(b.atmosphereColor || b.color2, 0));
      ctx.fillStyle = corona;
      ctx.beginPath();
      ctx.arc(0, 0, b.atmoRadius, 0, TAU);
      ctx.fill();

      const bodyG = ctx.createRadialGradient(-r * 0.2, -r * 0.2, r * 0.1, 0, 0, r);
      bodyG.addColorStop(0, '#fffaf0');
      bodyG.addColorStop(0.55, b.color);
      bodyG.addColorStop(1, b.color2);
      ctx.fillStyle = bodyG;
      ctx.beginPath();
      ctx.arc(0, 0, r, 0, TAU);
      ctx.fill();
      ctx.restore();
      return;
    }

    // Atmosphere halo
    if (b.atmoRadius && b.atmosphereColor) {
      const atmo = ctx.createRadialGradient(0, 0, r * 0.94, 0, 0, b.atmoRadius);
      atmo.addColorStop(0, rgba(b.atmosphereColor, 0.36));
      atmo.addColorStop(1, rgba(b.atmosphereColor, 0));
      ctx.fillStyle = atmo;
      ctx.beginPath();
      ctx.arc(0, 0, b.atmoRadius, 0, TAU);
      ctx.fill();
    }

    // Subtle concentric gravity mass contour ticks right outside the planet
    if (b.mu > 200_000) {
      ctx.strokeStyle = 'rgba(232, 226, 208, 0.12)';
      ctx.lineWidth = Math.max(0.8, 1 / zoom);
      ctx.setLineDash([3 / zoom, 9 / zoom]);
      ctx.beginPath();
      ctx.arc(0, 0, r * 1.18, 0, TAU);
      ctx.stroke();
      ctx.setLineDash([]);
    }

    // Solid body clipped render
    ctx.save();
    ctx.beginPath();
    ctx.arc(0, 0, r, 0, TAU);
    ctx.clip();

    const baseG = ctx.createRadialGradient(-r * 0.28, -r * 0.28, r * 0.1, 0, 0, r * 1.15);
    baseG.addColorStop(0, b.color);
    baseG.addColorStop(1, b.color2);
    ctx.fillStyle = baseG;
    ctx.fillRect(-r, -r, r * 2, r * 2);

    // Procedural surface features (gas bands / craters / ice cracks)
    if (b.kind === 'gas') {
      for (let i = 0; i < b.features.length; i++) {
        const f = b.features[i];
        const y = (f.radFrac * 2 - 1) * r * 0.85;
        const h = r * f.sizeFrac * 0.9;
        ctx.fillStyle = f.tone > 0 ? 'rgba(255,255,255,0.09)' : 'rgba(10,18,30,0.14)';
        ctx.fillRect(-r, y - h * 0.5, r * 2, h);
      }
    } else {
      for (let i = 0; i < b.features.length; i++) {
        const f = b.features[i];
        const fx = Math.cos(f.angle) * r * f.radFrac;
        const fy = Math.sin(f.angle) * r * f.radFrac;
        const fr = r * f.sizeFrac;
        ctx.fillStyle = f.tone > 0 ? 'rgba(255,255,255,0.07)' : 'rgba(8,12,20,0.22)';
        ctx.beginPath();
        ctx.arc(fx, fy, fr, 0, TAU);
        ctx.fill();
        if (b.kind === 'rock' || b.kind === 'desert') {
          ctx.strokeStyle = 'rgba(255,255,255,0.06)';
          ctx.lineWidth = Math.max(0.8, 1.2 / zoom);
          ctx.stroke();
        }
      }
    }

    // Real-time terminator daylight shadow facing away from live star
    const lx = lightPos.x - bs.x;
    const ly = lightPos.y - bs.y;
    const lightAng = Math.atan2(ly, lx);
    ctx.rotate(lightAng);
    const sh = ctx.createLinearGradient(r * 0.85, 0, -r * 0.95, 0);
    sh.addColorStop(0, 'rgba(255, 245, 220, 0.14)');
    sh.addColorStop(0.45, 'rgba(6, 10, 18, 0.0)');
    sh.addColorStop(0.75, 'rgba(6, 10, 18, 0.55)');
    sh.addColorStop(1, 'rgba(4, 8, 16, 0.78)');
    ctx.fillStyle = sh;
    ctx.fillRect(-r, -r, r * 2, r * 2);

    ctx.restore(); // End clip

    // Crisp rim outline
    ctx.strokeStyle = rgba(b.atmosphereColor || PALETTE.ink, b.hasDepot ? 0.45 : 0.25);
    ctx.lineWidth = Math.max(1.0, 1.5 / zoom);
    ctx.beginPath();
    ctx.arc(0, 0, r, 0, TAU);
    ctx.stroke();

    // Depot landing pads & blinking beacon mast on inhabited planets!
    if (b.hasDepot && b.landable) {
      const padAngles = b.isHome ? [-PI / 2, 0.35] : [b.padAngle || -PI / 2];
      for (const pa of padAngles) {
        ctx.save();
        ctx.rotate(pa);
        ctx.fillStyle = PALETTE.gold;
        ctx.fillRect(r - 2, -10, 5, 20);
        const blink = Math.sin(realTime * 4.5) > 0;
        ctx.fillStyle = blink ? PALETTE.emerald : PALETTE.amber;
        ctx.beginPath();
        ctx.arc(r + 12, -12, 2.5, 0, TAU);
        ctx.fill();
        ctx.strokeStyle = rgba(PALETTE.ink, 0.65);
        ctx.lineWidth = 1.2;
        ctx.beginPath();
        ctx.moveTo(r, -12);
        ctx.lineTo(r + 11, -12);
        ctx.stroke();
        ctx.restore();
      }
      // Subtle highlight ring around pad where ship is parked if landed here
      if (ship.state === 'landed' && ship.landedBodyId === b.id) {
        ctx.save();
        ctx.rotate(ship.landedAngle);
        ctx.strokeStyle = rgba(PALETTE.emerald, 0.65);
        ctx.lineWidth = 1.4;
        ctx.beginPath();
        ctx.moveTo(r + 1, -16);
        ctx.lineTo(r + 1, 16);
        ctx.stroke();
        ctx.restore();
      }
    }

    // Front half of planetary ring
    if (b.ringInner && b.ringOuter) {
      ctx.save();
      ctx.rotate(-0.32);
      ctx.strokeStyle = rgba(b.ringColor || '#d0d0c0', 0.45);
      ctx.lineWidth = (b.ringOuter - b.ringInner) * 0.65;
      ctx.beginPath();
      ctx.ellipse(0, 0, (b.ringInner + b.ringOuter) * 0.5, (b.ringInner + b.ringOuter) * 0.19, 0, 0, PI);
      ctx.stroke();
      ctx.restore();
    }

    ctx.restore();
  }

  drawStations(ctx, system, t, zoom, realTime) {
    for (let i = 0; i < system.stations.length; i++) {
      const st = system.stations[i];
      const s = getOrbitalPointState(system, st, t);
      ctx.save();
      ctx.translate(s.x, s.y);

      // Docking zone dashed ring
      ctx.strokeStyle = rgba(PALETTE.emerald, 0.45);
      ctx.lineWidth = Math.max(1, 1.4 / zoom);
      ctx.setLineDash([5 / zoom, 5 / zoom]);
      ctx.beginPath();
      ctx.arc(0, 0, st.dockRadius, 0, TAU);
      ctx.stroke();
      ctx.setLineDash([]);

      // Rotating retro ring station silhouette
      ctx.rotate(realTime * 0.25);
      ctx.strokeStyle = PALETTE.ink;
      ctx.lineWidth = Math.max(2, 2.8 / zoom);
      ctx.beginPath();
      ctx.arc(0, 0, 14, 0, TAU);
      ctx.stroke();
      ctx.beginPath();
      ctx.moveTo(-14, 0); ctx.lineTo(14, 0);
      ctx.moveTo(0, -14); ctx.lineTo(0, 14);
      ctx.stroke();
      ctx.fillStyle = PALETTE.amber;
      ctx.beginPath();
      ctx.arc(0, 0, 4.5, 0, TAU);
      ctx.fill();
      ctx.restore();
    }
  }

  drawAnomalies(ctx, system, t, zoom, realTime) {
    for (let i = 0; i < system.anomalies.length; i++) {
      const an = system.anomalies[i];
      const s = getOrbitalPointState(system, an, t);
      const pulse = 0.65 + 0.35 * Math.sin(realTime * 3.8 + i * 2);
      ctx.save();
      ctx.translate(s.x, s.y);
      ctx.strokeStyle = rgba(PALETTE.violet, 0.45 * pulse);
      ctx.lineWidth = Math.max(1, 1.5 / zoom);
      ctx.beginPath();
      ctx.arc(0, 0, an.scanRadius * (0.4 + 0.35 * pulse), 0, TAU);
      ctx.stroke();

      ctx.rotate(realTime * 0.8);
      ctx.fillStyle = PALETTE.violet;
      ctx.fillRect(-5, -5, 10, 10);
      ctx.restore();
    }
  }

  drawGuidanceLines(ctx, system, ship, guidance, cam, realTime) {
    if (!guidance || ship.state === 'destroyed') return;
    const zoom = cam.zoom;

    // 1. Primary Solar-System Coast Path (always shown relative to star system!)
    if (guidance.primaryPath.length > 1) {
      ctx.save();
      const alpha = guidance.isLocal ? 0.34 : 0.78;
      ctx.strokeStyle = rgba(PALETTE.cyan, alpha);
      ctx.lineWidth = Math.max(1.2, (guidance.isLocal ? 1.3 : 2.0) / zoom);
      if (guidance.isLocal) ctx.setLineDash([7 / zoom, 6 / zoom]);
      ctx.beginPath();
      const pts = guidance.primaryPath;
      ctx.moveTo(pts[0].x, pts[0].y);
      for (let i = 1; i < pts.length; i++) {
        ctx.lineTo(pts[i].x, pts[i].y);
      }
      ctx.stroke();
      ctx.setLineDash([]);
      ctx.restore();
    }

    // 2. Secondary Body-Centered Local Orbit Path (crisp ivory-emerald curve around dominant planet/moon!)
    // Fade subtly in extreme star-system zoom so primary solar path stays crisp and dominant!
    if (guidance.isLocal && guidance.localPath.length > 1) {
      ctx.save();
      const locAlpha = zoom < 0.14 ? 0.30 : 0.86;
      ctx.strokeStyle = rgba(PALETTE.emerald, locAlpha);
      ctx.lineWidth = Math.max(1.3, 2.2 / zoom);
      ctx.beginPath();
      const lpts = guidance.localPath;
      ctx.moveTo(lpts[0].x, lpts[0].y);
      for (let i = 1; i < lpts.length; i++) {
        ctx.lineTo(lpts[i].x, lpts[i].y);
      }
      ctx.stroke();
      ctx.restore();
    }

    // 3. Time Marks along active curve
    for (let i = 0; i < guidance.timeMarks.length; i++) {
      const m = guidance.timeMarks[i];
      const mx = guidance.isLocal ? m.localX : m.x;
      const my = guidance.isLocal ? m.localY : m.y;
      ctx.save();
      ctx.fillStyle = guidance.isLocal ? PALETTE.emerald : PALETTE.cyan;
      ctx.beginPath();
      ctx.arc(mx, my, 2.8 / zoom, 0, TAU);
      ctx.fill();
      ctx.restore();
    }

    // 4. CPA Caliper Line + Ghost Moving Target Position at t_cpa
    if (guidance.cpa && guidance.cpa.dist < 1400 && guidance.cpa.eta > 0.6) {
      const c = guidance.cpa;
      ctx.save();
      ctx.strokeStyle = rgba(PALETTE.gold, 0.58);
      ctx.lineWidth = Math.max(1, 1.35 / zoom);
      ctx.setLineDash([4 / zoom, 4 / zoom]);
      ctx.beginPath();
      ctx.moveTo(c.shipX, c.shipY);
      ctx.lineTo(c.tgtX, c.tgtY);
      ctx.stroke();
      ctx.setLineDash([]);

      // Moving target future ghost ring
      ctx.strokeStyle = rgba(PALETTE.gold, 0.55);
      ctx.beginPath();
      ctx.arc(c.tgtX, c.tgtY, 10 / zoom, 0, TAU);
      ctx.stroke();
      ctx.fillStyle = PALETTE.gold;
      ctx.beginPath();
      ctx.arc(c.shipX, c.shipY, 3.6 / zoom, 0, TAU);
      ctx.fill();
      ctx.restore();
    }

    // 5. Subtle Transfer Lead Cue (interplanetary flight!)
    if (guidance.transferCue && !guidance.isLocal) {
      const tc = guidance.transferCue;
      const pulse = 0.35 + 0.15 * Math.sin(realTime * 2.5);
      ctx.save();
      ctx.strokeStyle = rgba(PALETTE.amber, pulse);
      ctx.lineWidth = 1.2 / zoom;
      ctx.setLineDash([3 / zoom, 4 / zoom]);
      ctx.beginPath();
      ctx.arc(tc.leadX, tc.leadY, 14 / zoom, 0, TAU);
      ctx.stroke();
      ctx.restore();
    }
  }

  rectsOverlap(a, b, pad = 4) {
    return !(a.x + a.w + pad < b.x || b.x + b.w + pad < a.x || a.y + a.h + pad < b.y || b.y + b.h + pad < a.y);
  }

  tryClaimRect(rx, ry, rw, rh) {
    const r = { x: rx, y: ry, w: rw, h: rh };
    for (let i = 0; i < this.placedRects.length; i++) {
      if (this.rectsOverlap(r, this.placedRects[i], 3)) return false;
    }
    this.placedRects.push(r);
    return true;
  }

  drawGuidanceMarkers(ctx, system, ship, guidance, targetMission, time, cam, realTime) {
    if (!guidance || ship.state === 'destroyed') return;
    const zoom = cam.zoom;
    ctx.save();

    const drawWorldTag = (wx, wy, text, color, offY = -12, offX = 0, priority = false) => {
      const sp = this.worldToScreen(wx, wy, cam);
      ctx.save();
      ctx.font = '600 10px ui-monospace, SFMono-Regular, Consolas, monospace';
      const tw = ctx.measureText(text).width + 8;
      const th = 15;
      const sx = sp.x + offX - tw * 0.5;
      const sy = sp.y + offY - 8;
      ctx.restore();

      if (!priority && !this.tryClaimRect(sx, sy, tw, th)) return;
      if (priority) this.placedRects.push({ x: sx, y: sy, w: tw, h: th });

      ctx.save();
      ctx.translate(wx, wy);
      ctx.scale(1 / zoom, 1 / zoom);
      ctx.font = '600 10px ui-monospace, SFMono-Regular, Consolas, monospace';
      ctx.fillStyle = 'rgba(7, 12, 22, 0.88)';
      ctx.strokeStyle = rgba(color, 0.7);
      ctx.lineWidth = 1;
      this.roundRect(ctx, offX - tw * 0.5, offY - 8, tw, th, 3);
      ctx.fill();
      ctx.stroke();
      ctx.fillStyle = color;
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.fillText(text, offX, offY - 0.5);
      ctx.restore();
    };

    // High-priority impact marker drawn first so it always claims its spot cleanly!
    if (guidance.impact) {
      const imp = guidance.impact;
      const bodyNow = getBodyState(system, imp.body, time);
      const surfX = bodyNow.x + Math.cos(imp.surfAngle) * imp.body.radius;
      const surfY = bodyNow.y + Math.sin(imp.surfAngle) * imp.body.radius;
      const color = imp.grade.level === 'safe' ? PALETTE.emerald : imp.grade.level === 'risky' ? PALETTE.amber : PALETTE.coral;

      // Subtle dashed ghost circle showing where body will be at impact if it moves far
      if (Math.hypot(imp.bodyX - bodyNow.x, imp.bodyY - bodyNow.y) > imp.body.radius * 0.35) {
        ctx.save();
        ctx.strokeStyle = rgba(color, 0.25);
        ctx.lineWidth = 1 / zoom;
        ctx.setLineDash([4 / zoom, 4 / zoom]);
        ctx.beginPath();
        ctx.arc(imp.bodyX, imp.bodyY, imp.body.radius, 0, TAU);
        ctx.stroke();
        ctx.restore();
      }

      // Draw crisp cross mark on moving body's surface
      ctx.save();
      ctx.translate(surfX, surfY);
      ctx.scale(1 / zoom, 1 / zoom);
      if (imp.imminent) {
        const pulse = 8 + Math.abs(Math.sin(realTime * 7)) * 9;
        ctx.strokeStyle = rgba(color, 0.72);
        ctx.lineWidth = 1.6;
        ctx.beginPath();
        ctx.arc(0, 0, pulse, 0, TAU);
        ctx.stroke();
      }
      ctx.strokeStyle = color;
      ctx.lineWidth = 2.4;
      ctx.beginPath();
      ctx.moveTo(-6, -6); ctx.lineTo(6, 6);
      ctx.moveTo(6, -6); ctx.lineTo(-6, 6);
      ctx.stroke();
      ctx.restore();

      const impLabel = `${imp.grade.label} · ${Math.round(imp.speed)}m/s · T-${formatTime(imp.eta)}`;
      drawWorldTag(surfX, surfY, impLabel, color, -32, 0, true);

      // Suicide-Burn Countdown badge neatly offset right of ship so prograde arrow stays clean!
      if (guidance.brakeInfo && imp.eta < 22) {
        const bi = guidance.brakeInfo;
        const bText = bi.brakeNow ? '▲ BRAKE NOW' : `BRAKE IN ${bi.timeToBurn.toFixed(1)}s`;
        const bCol = bi.brakeNow ? PALETTE.coral : bi.fuelEnough ? PALETTE.amber : PALETTE.coral;
        drawWorldTag(ship.x, ship.y, bText, bCol, -4, -68, true);
      }
    }

    // CPA label (drawn even at mid zoom, skips only if colliding with impact tag)
    if (guidance.cpa && guidance.cpa.dist < 1400 && guidance.cpa.eta > 0.6 && zoom >= 0.14) {
      const c = guidance.cpa;
      drawWorldTag(
        (c.shipX + c.tgtX) * 0.5,
        (c.shipY + c.tgtY) * 0.5,
        `CPA ${formatDist(c.dist)} · T+${formatTime(c.eta)}`,
        PALETTE.gold,
        -12,
        0,
        false,
      );
    }

    // Apoapsis / Periapsis diamonds in local orbit frame (hidden in extreme system zoom-out)
    if (guidance.isLocal && zoom >= 0.16 && guidance.refAp && guidance.refAp.alt > 8) {
      const p = guidance.refAp;
      ctx.save();
      ctx.translate(p.x, p.y);
      ctx.scale(1 / zoom, 1 / zoom);
      ctx.strokeStyle = PALETTE.cyan;
      ctx.fillStyle = '#08101c';
      ctx.lineWidth = 1.6;
      ctx.beginPath();
      ctx.moveTo(0, -5); ctx.lineTo(5, 0); ctx.lineTo(0, 5); ctx.lineTo(-5, 0); ctx.closePath();
      ctx.fill(); ctx.stroke();
      ctx.restore();
      drawWorldTag(p.x, p.y, `AP ${formatDist(p.alt)}`, PALETTE.cyan, -14, 0, false);
    }
    if (guidance.isLocal && zoom >= 0.16 && guidance.refPe && guidance.refPe.alt > 4) {
      const p = guidance.refPe;
      ctx.save();
      ctx.translate(p.x, p.y);
      ctx.scale(1 / zoom, 1 / zoom);
      ctx.strokeStyle = PALETTE.emerald;
      ctx.fillStyle = '#08101c';
      ctx.lineWidth = 1.6;
      ctx.beginPath();
      ctx.moveTo(0, -5); ctx.lineTo(5, 0); ctx.lineTo(0, 5); ctx.lineTo(-5, 0); ctx.closePath();
      ctx.fill(); ctx.stroke();
      ctx.restore();
      drawWorldTag(p.x, p.y, `PE ${formatDist(p.alt)}`, PALETTE.emerald, 16, 0, false);
    }

    // Time mark labels (decluttered by both zoom and screen-space collision check!)
    if (zoom >= 0.15) {
      for (let i = 0; i < guidance.timeMarks.length; i++) {
        const m = guidance.timeMarks[i];
        const mx = guidance.isLocal ? m.localX : m.x;
        const my = guidance.isLocal ? m.localY : m.y;
        drawWorldTag(mx, my, `+${m.sec}s`, guidance.isLocal ? PALETTE.emerald : PALETTE.cyan, 16, 0, false);
      }
    }

    // Active survey/hold mission progress ring
    if (targetMission && targetMission.progress > 0.01 && guidance.targetNow) {
      const tp = guidance.targetNow;
      ctx.save();
      ctx.strokeStyle = PALETTE.emerald;
      ctx.lineWidth = 3 / zoom;
      const rad = (targetMission.scanDist || tp.radius || 75);
      ctx.beginPath();
      ctx.arc(tp.x, tp.y, rad, -PI / 2, -PI / 2 + TAU * clamp(targetMission.progress, 0, 1));
      ctx.stroke();
      ctx.restore();
    }

    ctx.restore();
  }

  drawShipVelocityTicks(ctx, system, ship, t, zoom) {
    const ref = getReferenceFrame(system, ship.dominantBody, t);
    const rvx = ship.vx - ref.vx;
    const rvy = ship.vy - ref.vy;
    const spd = Math.hypot(rvx, rvy);
    if (spd < 1.2) return;
    const proAng = Math.atan2(rvy, rvx);
    const rad = Math.max(30, 34 / zoom);

    ctx.save();
    ctx.translate(ship.x, ship.y);

    // Prograde marker (emerald circle + cross fins)
    ctx.save();
    ctx.translate(Math.cos(proAng) * rad, Math.sin(proAng) * rad);
    ctx.scale(1 / zoom, 1 / zoom);
    ctx.strokeStyle = PALETTE.emerald;
    ctx.lineWidth = 1.6;
    ctx.beginPath();
    ctx.arc(0, 0, 4.5, 0, TAU);
    ctx.moveTo(0, -4.5); ctx.lineTo(0, -8);
    ctx.moveTo(-4.5, 0); ctx.lineTo(-8, 0);
    ctx.moveTo(4.5, 0); ctx.lineTo(8, 0);
    ctx.stroke();
    ctx.restore();

    // Retrograde marker (amber circle + X)
    const retAng = proAng + PI;
    ctx.save();
    ctx.translate(Math.cos(retAng) * rad, Math.sin(retAng) * rad);
    ctx.scale(1 / zoom, 1 / zoom);
    ctx.strokeStyle = PALETTE.amber;
    ctx.lineWidth = 1.4;
    ctx.beginPath();
    ctx.arc(0, 0, 4, 0, TAU);
    ctx.moveTo(-2.8, -2.8); ctx.lineTo(2.8, 2.8);
    ctx.moveTo(2.8, -2.8); ctx.lineTo(-2.8, 2.8);
    ctx.stroke();
    ctx.restore();

    ctx.restore();
  }

  // Reusable exact ship vector + live thrusters + visible upgrades.
  // Used in BOTH main view and close-up inset!
  drawShipVector(ctx, ship, stats, scaleMul = 1, opts = {}) {
    const t = opts.realTime || 0;
    const alt = opts.alt !== undefined ? opts.alt : 999;
    const legsDeploy = ship.state === 'landed' ? 1 : clamp(1 - (alt - 16) / 68, 0, 1);

    ctx.save();
    ctx.translate(ship.x, ship.y);
    ctx.rotate(ship.angle);
    ctx.scale(scaleMul, scaleMul);

    // 1. Main Engine Plume (proportional to live throttle + thruster tier!)
    if (ship.throttle > 0.02) {
      const th = ship.throttle;
      const tierMul = 1 + (stats.thrusterTier || 0) * 0.16;
      const flicker = 0.88 + 0.24 * Math.sin(t * 68 + Math.random() * 1.4);
      const len = (10 + th * 28 * tierMul) * flicker;
      const wide = 4.6 + th * 3.2 + (stats.thrusterTier || 0) * 0.9;

      // Outer amber plume
      const pg = ctx.createLinearGradient(-10, 0, -10 - len, 0);
      pg.addColorStop(0, 'rgba(255, 245, 200, 0.96)');
      pg.addColorStop(0.32, stats.thrusterTier >= 2 ? 'rgba(99, 210, 255, 0.88)' : 'rgba(248, 168, 56, 0.85)');
      pg.addColorStop(1, 'rgba(240, 90, 40, 0)');
      ctx.fillStyle = pg;
      ctx.beginPath();
      ctx.moveTo(-10, -wide * 0.72);
      ctx.lineTo(-10 - len, 0);
      ctx.lineTo(-10, wide * 0.72);
      ctx.closePath();
      ctx.fill();

      // Inner white shock core
      ctx.fillStyle = 'rgba(255, 252, 240, 0.92)';
      ctx.beginPath();
      ctx.moveTo(-10, -wide * 0.34);
      ctx.lineTo(-10 - len * 0.52, 0);
      ctx.lineTo(-10, wide * 0.34);
      ctx.closePath();
      ctx.fill();
    }

    // 2. RCS Thruster Plumes at exact physical nozzle quads, scaled by |rcsPower|!
    const rp = ship.rcsPower || 0;
    if (Math.abs(rp) > 0.05) {
      const p = clamp(Math.abs(rp), 0.15, 1);
      const rLen = (4.5 + p * 11.5) * (0.85 + 0.3 * Math.sin(t * 95));
      const rCol = `rgba(195, 240, 255, ${0.42 + p * 0.52})`;
      ctx.fillStyle = rCol;

      const drawPuff = (nx, ny, dirY) => {
        ctx.beginPath();
        ctx.moveTo(nx - 1.4, ny);
        ctx.lineTo(nx, ny + dirY * rLen);
        ctx.lineTo(nx + 1.4, ny);
        ctx.closePath();
        ctx.fill();
      };

      if (rp < 0) {
        // CCW (Turn Left): front pushes up (-Y), aft pushes down (+Y)
        drawPuff(6.5, 4.6, 1);   // front-starboard venting down -> nose up
        drawPuff(-6.5, -4.6, -1); // aft-port venting up -> tail down
      } else {
        // CW (Turn Right): front pushes down (+Y), aft pushes up (-Y)
        drawPuff(6.5, -4.6, -1);
        drawPuff(-6.5, 4.6, 1);
      }
    }

    // 3. Landing legs (smoothly deployed near surface!)
    if (legsDeploy > 0.02) {
      const span = 5.5 + legsDeploy * 5.2;
      const footX = -9.5 - legsDeploy * 3.5;
      ctx.strokeStyle = stats.hullTier > 0 ? '#b9c2cc' : '#8a94a0';
      ctx.lineWidth = stats.hullTier > 0 ? 1.8 : 1.3;
      ctx.beginPath();
      ctx.moveTo(-4, -5.2); ctx.lineTo(footX, -span);
      ctx.moveTo(footX, -span - 2.3); ctx.lineTo(footX, -span + 2.3);
      ctx.moveTo(-4, 5.2); ctx.lineTo(footX, span);
      ctx.moveTo(footX, span - 2.3); ctx.lineTo(footX, span + 2.3);
      ctx.stroke();
    }

    // 4. Solar Scoop fins (upgrade visible!)
    if (stats.scoopTier > 0) {
      ctx.fillStyle = stats.scoopTier >= 2 ? '#5bc6e0' : '#d8b464';
      ctx.strokeStyle = '#1d2d3d';
      ctx.lineWidth = 0.7;
      for (const s of [-1, 1]) {
        ctx.beginPath();
        ctx.moveTo(-2, s * 5.6);
        ctx.lineTo(-8.5, s * (10 + stats.scoopTier * 2.2));
        ctx.lineTo(-10.5, s * (7.5 + stats.scoopTier * 1.5));
        ctx.lineTo(-6, s * 5.2);
        ctx.closePath();
        ctx.fill();
        ctx.stroke();
      }
    }

    // 5. External Pannier Fuel Tanks (upgrade visible!)
    if (stats.fuelTankTier > 0) {
      const tLen = 7.5 + stats.fuelTankTier * 2.1;
      const tW = 2.4 + stats.fuelTankTier * 0.45;
      ctx.fillStyle = '#d99838';
      ctx.strokeStyle = '#202b38';
      ctx.lineWidth = 0.8;
      for (const s of [-1, 1]) {
        this.roundRect(ctx, -7.2, s * (5.2 + tW * 0.5) - tW * 0.5, tLen, tW, 1.3);
        ctx.fill();
        ctx.stroke();
      }
    }

    // 6. Main Engine Bell (scales wider with thruster tier!)
    const bellW = 3.6 + (stats.thrusterTier || 0) * 1.05;
    ctx.fillStyle = stats.thrusterTier >= 2 ? '#58697d' : '#435163';
    ctx.strokeStyle = '#1a232e';
    ctx.lineWidth = 0.9;
    ctx.beginPath();
    ctx.moveTo(-7.2, -2.8);
    ctx.lineTo(-11.2, -bellW);
    ctx.lineTo(-11.2, bellW);
    ctx.lineTo(-7.2, 2.8);
    ctx.closePath();
    ctx.fill();
    ctx.stroke();

    // 7. Main Fuselage (calm Apollo ivory!)
    ctx.fillStyle = PALETTE.ink;
    ctx.strokeStyle = '#1d2735';
    ctx.lineWidth = 1.0;
    ctx.beginPath();
    ctx.moveTo(13, 0);
    ctx.quadraticCurveTo(9, -5.8, 1.5, -6.0);
    ctx.lineTo(-7.5, -5.4);
    ctx.lineTo(-7.5, 5.4);
    ctx.lineTo(1.5, 6.0);
    ctx.quadraticCurveTo(9, 5.8, 13, 0);
    ctx.closePath();
    ctx.fill();
    ctx.stroke();

    // Hull Armor stripe (dark ceramic rib)
    ctx.fillStyle = stats.hullTier > 0 ? '#324256' : '#c95e42';
    ctx.fillRect(-3.8, -5.4, stats.hullTier > 0 ? 4.2 : 2.2, 10.8);

    // Thermal/Rad Shield brass belly foil trim
    if (stats.shieldTier > 0) {
      ctx.strokeStyle = PALETTE.gold;
      ctx.lineWidth = 1.2 + stats.shieldTier * 0.35;
      ctx.beginPath();
      ctx.moveTo(12.8, 0);
      ctx.quadraticCurveTo(8, -6.5, 1.2, -6.5);
      ctx.moveTo(12.8, 0);
      ctx.quadraticCurveTo(8, 6.5, 1.2, 6.5);
      ctx.stroke();
    }

    // RCS Vernier nozzle pods
    if (stats.rcsTier > 0) {
      ctx.fillStyle = '#c8d6e3';
      ctx.fillRect(5.6, -5.6, 2.0, 1.6);
      ctx.fillRect(5.6, 4.0, 2.0, 1.6);
      ctx.fillRect(-7.5, -5.6, 2.0, 1.6);
      ctx.fillRect(-7.5, 4.0, 2.0, 1.6);
    }

    // Cockpit window
    ctx.fillStyle = ship.assistMode ? PALETTE.emerald : '#1e354d';
    ctx.strokeStyle = '#79cbe0';
    ctx.lineWidth = 0.8;
    ctx.beginPath();
    ctx.ellipse(5.2, 0, 2.7, 2.1, 0, 0, TAU);
    ctx.fill();
    ctx.stroke();

    // Avionics mast (Lander OS / Kepler OS)
    if (stats.hasLanderOs || stats.hasKeplerOs) {
      ctx.strokeStyle = stats.hasKeplerOs ? PALETTE.cyan : PALETTE.emerald;
      ctx.lineWidth = 1.0;
      ctx.beginPath();
      ctx.moveTo(12.5, 0);
      ctx.lineTo(16.2, 0);
      ctx.stroke();
    }

    ctx.restore();
  }

  drawParticles(ctx, particles, zoom) {
    for (let i = 0; i < particles.length; i++) {
      const p = particles[i];
      const alpha = clamp(p.life / p.maxLife, 0, 1);
      ctx.globalAlpha = alpha * (p.alpha || 0.9);
      ctx.fillStyle = p.color;
      ctx.beginPath();
      ctx.arc(p.x, p.y, Math.max(p.size, 1.2 / zoom), 0, TAU);
      ctx.fill();
    }
    ctx.globalAlpha = 1;
  }

  drawBodyLabels(ctx, system, t, cam, ship, target, safeInsets) {
    const w = this.width;
    const h = this.height;
    ctx.save();
    ctx.textAlign = 'center';
    ctx.textBaseline = 'top';

    for (let i = 0; i < system.bodies.length; i++) {
      const b = system.bodies[i];
      const bs = getBodyState(system, b, t);
      const sp = this.worldToScreen(bs.x, bs.y, cam);
      const rPx = b.radius * cam.zoom;
      // Skip label if off-screen or already labelled prominently as active target
      if (sp.x < -80 || sp.x > w + 80 || sp.y < safeInsets.top - 40 || sp.y > h + 40) continue;
      if (target && target.kind === 'body' && target.refId === b.id && rPx < 160) continue;
      if (ship.state === 'landed' && ship.landedBodyId === b.id && rPx > 140) continue;
      // Hide tiny moon labels when zoomed way out
      if (b.parentId && cam.zoom < 0.11) continue;

      const labelY = sp.y + Math.max(rPx + 7, 14);
      ctx.font = '600 10px ui-monospace, SFMono-Regular, Consolas, monospace';
      const massTxt = b.mu > 0 ? ` ${formatMass(b.mu)}` : '';
      const depotDot = b.hasDepot ? ' ◆' : '';
      const line = `${b.name}${depotDot}`;
      const subLine = `${formatMass(b.mu)}${b.landable ? ` · ${Math.round(b.surfaceG)}g` : ''}`;
      const lw = Math.max(ctx.measureText(line).width, massTxt ? ctx.measureText(subLine).width * 0.92 : 0) + 6;
      const lh = massTxt ? 21 : 12;
      if (this.placedRects && !this.tryClaimRect(sp.x - lw * 0.5, labelY, lw, lh)) continue;
      ctx.fillStyle = b.hasDepot ? 'rgba(224, 189, 108, 0.90)' : 'rgba(232, 226, 208, 0.72)';
      ctx.fillText(line, sp.x, labelY);
      if (massTxt) {
        ctx.font = '500 9px ui-monospace, SFMono-Regular, Consolas, monospace';
        ctx.fillStyle = 'rgba(130, 185, 210, 0.62)';
        ctx.fillText(subLine, sp.x, labelY + 11);
      }
    }

    // Station labels
    for (let i = 0; i < system.stations.length; i++) {
      const st = system.stations[i];
      if (target && target.kind === 'station' && target.refId === st.id) continue;
      const s = getOrbitalPointState(system, st, t);
      const sp = this.worldToScreen(s.x, s.y, cam);
      if (sp.x < -50 || sp.x > w + 50 || sp.y < safeInsets.top || sp.y > h) continue;
      ctx.font = '600 9.5px ui-monospace, SFMono-Regular, Consolas, monospace';
      const stLine = `◆ ${st.name}`;
      const stW = ctx.measureText(stLine).width + 6;
      if (this.placedRects && !this.tryClaimRect(sp.x - stW * 0.5, sp.y + 18, stW, 13)) continue;
      ctx.fillStyle = PALETTE.emerald;
      ctx.fillText(stLine, sp.x, sp.y + 18);
    }

    // Jump Gate label
    if (system.jumpGate && !(target && target.kind === 'gate')) {
      const gs = getOrbitalPointState(system, system.jumpGate, t);
      const sp = this.worldToScreen(gs.x, gs.y, cam);
      if (sp.x > -40 && sp.x < w + 40 && sp.y > safeInsets.top && sp.y < h) {
        ctx.font = '600 10px ui-monospace, SFMono-Regular, Consolas, monospace';
        ctx.fillStyle = PALETTE.gold;
        ctx.fillText(`⬡ ${system.jumpGate.name}`, sp.x, sp.y + system.jumpGate.triggerRadius * cam.zoom + 10);
      }
    }

    ctx.restore();
  }

  drawTargetOverlay(ctx, system, ship, guidance, target, targetMission, time, cam, safeInsets, realTime) {
    if (!target || !guidance || !guidance.targetNow) return;
    const tn = guidance.targetNow;
    const sp = this.worldToScreen(tn.x, tn.y, cam);
    const w = this.width;
    const h = this.height;
    const padX = 28;
    const minY = safeInsets.top + 28;
    const maxY = h - safeInsets.bottom - 28;
    const onScreen = sp.x >= padX && sp.x <= w - padX && sp.y >= minY && sp.y <= maxY;

    const app = guidance.closingSpeed;
    const appText = app >= 0 ? `APP ${formatSpeed(app)}` : `REC ${formatSpeed(-app)}`;
    const distText = formatDist(guidance.targetDist);
    const nameText = tn.name || 'TARGET';
    const accent = targetMission && targetMission.slot === 'main' ? PALETTE.amber : PALETTE.cyan;

    ctx.save();
    if (onScreen) {
      const rad = clamp((tn.radius || 28) * cam.zoom + 9, 18, 120);
      const pulse = 1 + 0.04 * Math.sin(realTime * 4);
      const br = rad * pulse;
      const cl = Math.min(14, br * 0.42);
      ctx.strokeStyle = accent;
      ctx.lineWidth = 2;

      // Four crisp technical corner brackets around target
      for (const sx of [-1, 1]) {
        for (const sy of [-1, 1]) {
          ctx.beginPath();
          ctx.moveTo(sp.x + sx * br, sp.y + sy * (br - cl));
          ctx.lineTo(sp.x + sx * br, sp.y + sy * br);
          ctx.lineTo(sp.x + sx * (br - cl), sp.y + sy * br);
          ctx.stroke();
        }
      }

      // Target tag card placed cleanly below/above target
      const tagY = sp.y + br + 8 > maxY - 22 ? sp.y - br - 30 : sp.y + br + 6;
      this.drawMiniTag(ctx, sp.x, tagY, nameText, `${distText} · ${appText}`, accent);
    } else {
      // Off-screen directional indicator clamped cleanly along viewport safe edge
      const cx = w * 0.5;
      const cy = (minY + maxY) * 0.5;
      const dx = sp.x - cx;
      const dy = sp.y - cy;
      const ang = Math.atan2(dy, dx);
      const halfW = cx - padX - 24;
      const halfH = (maxY - minY) * 0.5 - 18;
      const scaleX = Math.abs(Math.cos(ang)) > 1e-4 ? halfW / Math.abs(Math.cos(ang)) : Infinity;
      const scaleY = Math.abs(Math.sin(ang)) > 1e-4 ? halfH / Math.abs(Math.sin(ang)) : Infinity;
      const tEdge = Math.min(scaleX, scaleY);
      const ex = cx + Math.cos(ang) * tEdge;
      const ey = cy + Math.sin(ang) * tEdge;

      ctx.save();
      ctx.translate(ex, ey);
      ctx.rotate(ang);
      ctx.fillStyle = accent;
      ctx.beginPath();
      ctx.moveTo(12, 0);
      ctx.lineTo(-7, -7);
      ctx.lineTo(-3.5, 0);
      ctx.lineTo(-7, 7);
      ctx.closePath();
      ctx.fill();
      ctx.restore();

      const lx = clamp(ex - Math.cos(ang) * 44, 72, w - 72);
      const ly = clamp(ey - Math.sin(ang) * 26, minY + 14, maxY - 24);
      this.drawMiniTag(ctx, lx, ly - 10, nameText, `${distText} · ${appText}`, accent);
    }
    ctx.restore();
  }

  drawMiniTag(ctx, cx, topY, line1, line2, color) {
    ctx.save();
    ctx.font = '700 10px ui-monospace, SFMono-Regular, Consolas, monospace';
    const w1 = ctx.measureText(line1).width;
    ctx.font = '500 9.5px ui-monospace, SFMono-Regular, Consolas, monospace';
    const w2 = ctx.measureText(line2).width;
    const bw = Math.max(w1, w2) + 14;
    const bh = 28;
    const x = clamp(cx - bw * 0.5, 6, this.width - bw - 6);
    const y = clamp(topY, 6, this.height - bh - 6);

    ctx.fillStyle = PALETTE.glass;
    ctx.strokeStyle = rgba(color, 0.72);
    ctx.lineWidth = 1;
    this.roundRect(ctx, x, y, bw, bh, 4);
    ctx.fill();
    ctx.stroke();

    ctx.textAlign = 'center';
    ctx.textBaseline = 'top';
    ctx.fillStyle = color;
    ctx.font = '700 10px ui-monospace, SFMono-Regular, Consolas, monospace';
    ctx.fillText(line1, x + bw * 0.5, y + 4);
    ctx.fillStyle = PALETTE.ink;
    ctx.font = '500 9.5px ui-monospace, SFMono-Regular, Consolas, monospace';
    ctx.fillText(line2, x + bw * 0.5, y + 15);
    if (this.placedRects) {
      this.placedRects.push({ x, y, w: bw, h: bh });
    }
    ctx.restore();
  }

  drawCloseUpInset(ctx, system, ship, stats, safeInsets, time, realTime, nearestInfo) {
    const mobile = this.width < 600;
    const r = mobile ? 44 : 58;
    const cx = mobile ? r + 14 : r + 20;
    const cy = this.height - safeInsets.bottom - r - (mobile ? 52 : 24);

    ctx.save();
    ctx.globalAlpha = this.insetAlpha;

    // Circular radar bezel
    ctx.fillStyle = 'rgba(7, 13, 24, 0.90)';
    ctx.beginPath();
    ctx.arc(cx, cy, r, 0, TAU);
    ctx.fill();

    // Clip contents inside circle
    ctx.save();
    ctx.beginPath();
    ctx.arc(cx, cy, r - 2, 0, TAU);
    ctx.clip();

    // Crosshairs
    ctx.strokeStyle = 'rgba(120, 175, 210, 0.16)';
    ctx.lineWidth = 1;
    ctx.beginPath();
    ctx.moveTo(cx - r, cy); ctx.lineTo(cx + r, cy);
    ctx.moveTo(cx, cy - r); ctx.lineTo(cx, cy + r);
    ctx.stroke();

    // Nearby planet/moon horizon surface arc!
    if (nearestInfo && nearestInfo.altitude < nearestInfo.body.radius * 0.95) {
      const b = nearestInfo.body;
      const bs = nearestInfo.state;
      const dx = bs.x - ship.x;
      const dy = bs.y - ship.y;
      const distC = Math.hypot(dx, dy);
      const scale = mobile ? 1.05 : 1.3;
      const surfDist = Math.max(8, (distC - b.radius) * scale);
      if (surfDist < r + 40) {
        const ang = Math.atan2(dy, dx);
        const radScaled = Math.max(36, b.radius * scale * 0.65);
        ctx.fillStyle = rgba(b.color2 || b.color, 0.8);
        ctx.strokeStyle = rgba(b.atmosphereColor || b.color, 0.85);
        ctx.lineWidth = 2;
        ctx.beginPath();
        ctx.arc(
          cx + Math.cos(ang) * (surfDist + radScaled),
          cy + Math.sin(ang) * (surfDist + radScaled),
          radScaled,
          0,
          TAU,
        );
        ctx.fill();
        ctx.stroke();
      }
    }

    // Prograde/Retrograde ticks around inset rim
    const ref = getReferenceFrame(system, ship.dominantBody, time);
    const rvx = ship.vx - ref.vx;
    const rvy = ship.vy - ref.vy;
    const spd = Math.hypot(rvx, rvy);
    if (spd > 0.8) {
      const pa = Math.atan2(rvy, rvx);
      const px = cx + Math.cos(pa) * (r - 10);
      const py = cy + Math.sin(pa) * (r - 10);
      ctx.fillStyle = PALETTE.emerald;
      ctx.beginPath();
      ctx.arc(px, py, 3.6, 0, TAU);
      ctx.fill();

      const rx = cx - Math.cos(pa) * (r - 10);
      const ry = cy - Math.sin(pa) * (r - 10);
      ctx.strokeStyle = PALETTE.amber;
      ctx.lineWidth = 1.4;
      ctx.beginPath();
      ctx.arc(rx, ry, 3.2, 0, TAU);
      ctx.stroke();
    }

    // Magnified ship at center showing live heading, RCS & engine flames!
    const fakeShip = { ...ship, x: cx, y: cy };
    this.drawShipVector(ctx, fakeShip, stats, mobile ? 1.15 : 1.5, {
      alt: nearestInfo ? nearestInfo.altitude : 999,
      realTime,
    });

    ctx.restore(); // End clip

    // Outer technical bezel & ticks
    ctx.strokeStyle = PALETTE.cyan;
    ctx.lineWidth = 1.5;
    ctx.beginPath();
    ctx.arc(cx, cy, r, 0, TAU);
    ctx.stroke();

    ctx.font = '600 8.5px ui-monospace, SFMono-Regular, Consolas, monospace';
    ctx.fillStyle = PALETTE.cyan;
    ctx.textAlign = 'center';
    ctx.textBaseline = 'bottom';
    ctx.fillText('ATTITUDE INSET', cx, cy - r - 3);
    ctx.restore();
  }

  drawImminentWarningFrame(ctx, guidance, ship, realTime, w, h) {
    if (!guidance || !guidance.impact || !guidance.impact.imminent || ship.state === 'landed') return;
    const fatal = guidance.impact.grade.level === 'fatal';
    const pulse = 0.25 + 0.35 * Math.abs(Math.sin(realTime * (fatal ? 7.5 : 4.2)));
    const col = fatal ? PALETTE.coral : PALETTE.amber;
    ctx.save();
    ctx.strokeStyle = rgba(col, pulse);
    ctx.lineWidth = 3;
    ctx.strokeRect(2, 2, w - 4, h - 4);
    ctx.restore();
  }

  roundRect(ctx, x, y, w, h, r) {
    ctx.beginPath();
    ctx.moveTo(x + r, y);
    ctx.lineTo(x + w - r, y);
    ctx.quadraticCurveTo(x + w, y, x + w, y + r);
    ctx.lineTo(x + w, y + h - r);
    ctx.quadraticCurveTo(x + w, y + h, x + w - r, y + h);
    ctx.lineTo(x + r, y + h);
    ctx.quadraticCurveTo(x, y + h, x, y + h - r);
    ctx.lineTo(x, y + r);
    ctx.quadraticCurveTo(x, y, x + r, y);
    ctx.closePath();
  }
}

export { wrapAngle };
