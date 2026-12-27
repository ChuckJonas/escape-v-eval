/**
 * Escape-V — Calm Retro-Technical HiDPI Canvas Renderer & Dual Guidance Display
 *
 * Renders:
 * - Multi-layer parallax starfield & polar system range grid
 * - Analytical orbital tracks, Flux Rings, debris clusters, Jump Gate corridors
 * - Stars (with thermal coronas), singularities (lensing rings), planets & moons
 *   (with mass/gravity contours, radiation belts, atmospheres, craters/bands, station beacons)
 * - Primary Guidance (heliocentric trajectory, time marks, target intercept bridge)
 * - Secondary Guidance (dominant-body relative path, PE/AP orbital cues, [BURN] braking pip)
 * - Surface Impact marker (time, speed, SAFE/RISKY/FATAL, imminent-only warning pulse)
 * - Target reticle & off-screen directional edge indicator (name, distance, closing speed)
 * - Mark-V Rocket with proportional main plume and 4 physically accurate RCS thruster jets
 * - Close View magnified scope inset when zoomed out (heading, travel vector, thrusters, surface)
 */

import { SIM, CAMERA, THEME } from './config.js';
import { BODY_STRIDE } from './ephemeris.js';
import {
  TAU,
  clamp,
  lerp,
  lerpAngle,
  wrapAngle,
  hypot2,
  formatDistance,
  formatSpeed,
  formatMass,
  createRng,
} from './math.js';
import { computeLocalOrbit } from './ephemeris.js';

export class Renderer {
  constructor(canvas) {
    this.canvas = canvas;
    this.ctx = canvas.getContext('2d', { alpha: false });
    this.width = 1280;
    this.height = 720;
    this.dpr = 1;

    // Camera state (world +x right, +y up; screen does NOT rotate)
    this.camX = 0;
    this.camY = 0;
    this.zoom = 1.6; // CSS pixels per meter
    this.autoZoomMode = true;
    this.manualZoomTarget = 1.0;
    this.closeInsetAlpha = 0;
    this.secGuidanceAlpha = 0;
    this.lastSecBodyIdx = -1;

    // Exhaust & explosion visual particles
    this.particles = [];
    this.stars = this._generateStarfield(240);

    this.resize();
  }

  _generateStarfield(count) {
    const rng = createRng(0x778899aa);
    const stars = [];
    for (let i = 0; i < count; i++) {
      stars.push({
        u: rng.next(),
        v: rng.next(),
        depth: rng.range(0.15, 1.0),
        size: rng.range(0.7, 1.9),
        tint: rng.pick(['#dce9fa', '#fff3db', '#b9d8ff', '#cbd5e1']),
      });
    }
    return stars;
  }

  resize() {
    const dpr = Math.min(window.devicePixelRatio || 1, 3);
    const w = window.innerWidth;
    const h = window.innerHeight;
    this.width = w;
    this.height = h;
    this.dpr = dpr;
    this.canvas.width = Math.max(1, Math.floor(w * dpr));
    this.canvas.height = Math.max(1, Math.floor(h * dpr));
    this.canvas.style.width = `${w}px`;
    this.canvas.style.height = `${h}px`;
  }

  worldToScreenX(wx) {
    return this.width * 0.5 + (wx - this.camX) * this.zoom;
  }

  worldToScreenY(wy) {
    return this.height * 0.5 - (wy - this.camY) * this.zoom;
  }

  resetCameraForShip(shipX, shipY, initialZoom = 1.85) {
    this.camX = shipX;
    this.camY = shipY;
    this.zoom = initialZoom;
    this.autoZoomMode = true;
    this.manualZoomTarget = initialZoom;
  }

  adjustManualZoom(factor) {
    if (this.autoZoomMode) {
      this.manualZoomTarget = this.zoom;
      this.autoZoomMode = false;
    }
    this.manualZoomTarget = clamp(this.manualZoomTarget * factor, CAMERA.MIN_ZOOM, CAMERA.MAX_ZOOM);
  }

  enableAutoZoom() {
    this.autoZoomMode = true;
  }

  /**
   * Smoothly update camera center & zoom according to View baseline rules:
   * - Hold V -> full star system view
   * - Auto view -> frames ship and target, OR zooms in close when landed / about to land or hit
   * - Manual zoom -> smooth player zoom while keeping ship comfortably in view
   */
  updateCamera(game, renderShip, interpBodies, targetInfo, trajectory, controls, realDt) {
    const isMobile = this.width <= 640 || this.height > this.width;
    // Usable clear middle area accounting for HUD margins & mobile bottom touch controls
    const usableW = this.width * (isMobile ? 0.78 : 0.74);
    const usableH = this.height * (isMobile ? 0.52 : 0.68);
    const minDim = Math.max(160, Math.min(usableW, usableH));

    // Check if ship is on ground or about to land / hit something
    const nearIdx = game.ship.nearestBodyIndex;
    const nearBody = nearIdx >= 0 ? game.system.bodies[nearIdx] : null;
    let nearBx = 0;
    let nearBy = 0;
    let nearAlt = Infinity;
    if (nearBody) {
      nearBx = interpBodies[nearIdx * BODY_STRIDE];
      nearBy = interpBodies[nearIdx * BODY_STRIDE + 1];
      nearAlt = hypot2(renderShip.x - nearBx, renderShip.y - nearBy) - nearBody.radius;
    }

    const imminentSurface =
      game.ship.landed ||
      nearAlt < 430 ||
      (trajectory && trajectory.impact && trajectory.impact.timeLeft < 9.5);

    let desiredZoom = this.zoom;
    let desiredX = renderShip.x;
    let desiredY = renderShip.y;

    if (controls.showSystem) {
      // Hold V: show the entire star system
      const sysR = game.system.heliopauseRadius * 1.12;
      desiredZoom = clamp((Math.min(this.width, this.height * 0.78) * 0.46) / sysR, CAMERA.MIN_ZOOM, CAMERA.MAX_ZOOM);
      desiredX = renderShip.x * 0.18;
      desiredY = renderShip.y * 0.18;
    } else if (this.autoZoomMode) {
      if (imminentSurface && nearBody) {
        // Close view on ship and nearby surface/impact point
        const distToSurf = Math.max(55, nearAlt + 42);
        desiredZoom = clamp((minDim * 0.42) / distToSurf, 0.55, 2.15);
        const nx = (renderShip.x - nearBx) / (hypot2(renderShip.x - nearBx, renderShip.y - nearBy) || 1);
        const ny = (renderShip.y - nearBy) / (hypot2(renderShip.x - nearBx, renderShip.y - nearBy) || 1);
        const surfX = nearBx + nx * nearBody.radius;
        const surfY = nearBy + ny * nearBody.radius;
        desiredX = lerp(renderShip.x, surfX, 0.28);
        desiredY = lerp(renderShip.y, surfY, 0.28);
      } else if (targetInfo) {
        // Frame ship and active target smoothly
        const dx = targetInfo.x - renderShip.x;
        const dy = targetInfo.y - renderShip.y;
        const spanX = Math.max(260, Math.abs(dx) + targetInfo.radius * 1.6);
        const spanY = Math.max(260, Math.abs(dy) + targetInfo.radius * 1.6);
        const zX = (usableW * 0.72) / spanX;
        const zY = (usableH * 0.72) / spanY;
        desiredZoom = clamp(Math.min(zX, zY), CAMERA.MIN_ZOOM * 1.3, 1.55);
        desiredX = renderShip.x + dx * 0.34;
        desiredY = renderShip.y + dy * 0.34;
      }
    } else {
      // Player manual zoom
      desiredZoom = this.manualZoomTarget;
      if (targetInfo && !imminentSurface) {
        const dx = targetInfo.x - renderShip.x;
        const dy = targetInfo.y - renderShip.y;
        // Gently bias toward target only as far as keeps ship comfortably inside inner 48% box
        const maxOffset = (minDim * 0.26) / desiredZoom;
        const d = hypot2(dx, dy) || 1;
        const lead = Math.min(d * 0.28, maxOffset);
        desiredX = renderShip.x + (dx / d) * lead;
        desiredY = renderShip.y + (dy / d) * lead;
      }
    }

    // Offset slightly upward in world space on mobile so bottom touch controls never cover ship
    if (isMobile) {
      const bottomShiftWorld = (this.height * 0.08) / desiredZoom;
      desiredY -= bottomShiftWorld;
    }

    // Smooth exponential damping in log-zoom space
    const alpha = 1 - Math.exp(-CAMERA.SMOOTH_SPEED * Math.min(realDt, 0.1));
    const logZoom = lerp(Math.log(this.zoom), Math.log(desiredZoom), alpha);
    this.zoom = clamp(Math.exp(logZoom), CAMERA.MIN_ZOOM, CAMERA.MAX_ZOOM);

    // Smooth camera position, then guarantee ship never leaves safe viewport bounds!
    this.camX = lerp(this.camX, desiredX, Math.min(1, alpha * 1.35));
    this.camY = lerp(this.camY, desiredY, Math.min(1, alpha * 1.35));

    const maxShipScreenDX = (usableW * 0.44) / this.zoom;
    const maxShipScreenDY = (usableH * 0.42) / this.zoom;
    this.camX = clamp(this.camX, renderShip.x - maxShipScreenDX, renderShip.x + maxShipScreenDX);
    this.camY = clamp(this.camY, renderShip.y - maxShipScreenDY, renderShip.y + maxShipScreenDY);

    // Smooth Close View inset fade when zoomed out
    const wantInset = !game.ship.destroyed && this.zoom < CAMERA.CLOSE_VIEW_ZOOM_THRESHOLD ? 1 : 0;
    this.closeInsetAlpha = lerp(this.closeInsetAlpha, wantInset, 1 - Math.exp(-10 * realDt));

    // Smooth Secondary Guidance fade
    const hasSec = trajectory && trajectory.secondaryBodyIndex >= 0 ? 1 : 0;
    if (trajectory && trajectory.secondaryBodyIndex >= 0) {
      this.lastSecBodyIdx = trajectory.secondaryBodyIndex;
    }
    this.secGuidanceAlpha = lerp(this.secGuidanceAlpha, hasSec, 1 - Math.exp(-8 * realDt));
  }

  /**
   * Spawn exhaust and crash particles in world coordinates.
   */
  updateParticles(game, renderShip, realDt) {
    const ship = game.ship;
    if (!ship.destroyed && ship.throttle > 0.05) {
      const count = ship.sputtering ? 1 : 2;
      for (let i = 0; i < count; i++) {
        const backX = -Math.cos(renderShip.angle);
        const backY = -Math.sin(renderShip.angle);
        const spread = (Math.random() - 0.5) * 0.28;
        const ejX = Math.cos(renderShip.angle + Math.PI + spread);
        const ejY = Math.sin(renderShip.angle + Math.PI + spread);
        const speed = (ship.sputtering ? 55 : 135) * (0.6 + 0.5 * ship.throttle);
        this.particles.push({
          x: renderShip.x + backX * 8.5,
          y: renderShip.y + backY * 8.5,
          vx: renderShip.vx + ejX * speed,
          vy: renderShip.vy + ejY * speed,
          life: 0,
          maxLife: ship.sputtering ? 0.24 : 0.36,
          size: ship.sputtering ? 1.8 : 2.6 + ship.throttle * 2.2,
          color: ship.sputtering
            ? '#7dd3fc'
            : game.stats.plumeStyle !== 'standard'
              ? '#67e8f9'
              : '#ffb347',
        });
      }
    }

    for (let i = this.particles.length - 1; i >= 0; i--) {
      const p = this.particles[i];
      p.life += realDt;
      if (p.life >= p.maxLife) {
        this.particles.splice(i, 1);
      } else {
        p.x += p.vx * realDt;
        p.y += p.vy * realDt;
      }
    }
  }

  spawnExplosion(x, y, vx, vy) {
    for (let i = 0; i < 42; i++) {
      const a = Math.random() * TAU;
      const s = 18 + Math.random() * 145;
      this.particles.push({
        x,
        y,
        vx: vx + Math.cos(a) * s,
        vy: vy + Math.sin(a) * s,
        life: 0,
        maxLife: 0.6 + Math.random() * 0.9,
        size: 2 + Math.random() * 3.8,
        color: i % 3 === 0 ? '#fff7ed' : i % 2 === 0 ? '#fb923c' : '#fb7185',
      });
    }
  }

  /**
   * Main frame render entry point.
   */
  render(game, renderShip, interpBodies, simTime, targetInfo, trajectory, realDt) {
    const ctx = this.ctx;
    ctx.save();
    ctx.setTransform(this.dpr, 0, 0, this.dpr, 0, 0);

    // 1. Deep Retro-Technical Space Background & Parallax Stars
    this._drawBackground(ctx);

    // 2. Polar Telemetry Range Rings & Heliopause Escape-V Boundary + Jump Gates
    this._drawSystemGridAndJumpGates(ctx, game.system, simTime);

    // 3. Body Orbital Tracks & Flux Ring Mass-Drivers + Debris
    this._drawOrbitsAndStructures(ctx, game, interpBodies, simTime);

    // 4. Guidance Paths (drawn behind ship & foreground UI labels so ship stays crisp)
    if (trajectory && !game.ship.destroyed) {
      this._drawGuidance(ctx, game, renderShip, interpBodies, targetInfo, trajectory, simTime);
    }

    // 5. Celestial Bodies (Stars, Singularities, Planets, Moons, Pods, Salvage)
    this._drawBodies(ctx, game, interpBodies, simTime);

    // 6. Impact Marker & Touchdown Corridor Overlay (on top of body surfaces!)
    if (trajectory && trajectory.impact && !game.ship.destroyed) {
      this._drawImpactMarker(ctx, game, renderShip, interpBodies, trajectory.impact, simTime);
    }

    // 7. Exhaust Particles & Mark-V Rocket (with proportional main plume & 4 RCS thrusters)
    this._drawParticles(ctx);
    if (!game.ship.destroyed) {
      this._drawShipWorld(ctx, game, renderShip);
    }

    // 8. Active Target Reticle & Off-Screen Edge Indicator
    if (targetInfo && !game.ship.destroyed) {
      this._drawTargetOverlay(ctx, game, targetInfo);
    }

    // 9. Interstellar Jump Transit Flash Overlay (if jumping)
    if (game.jumpTransitionTimer > 0) {
      this._drawJumpTransition(ctx, game.jumpTransitionTimer);
    }

    // 10. Close View Scope Inset (top-right when zoomed out)
    if (this.closeInsetAlpha > 0.02 && !game.ship.destroyed) {
      this._drawCloseViewInset(ctx, game, renderShip, interpBodies, trajectory);
    }

    ctx.restore();
  }

  _drawBackground(ctx) {
    const grad = ctx.createRadialGradient(
      this.width * 0.5,
      this.height * 0.45,
      40,
      this.width * 0.5,
      this.height * 0.5,
      Math.max(this.width, this.height) * 0.8
    );
    grad.addColorStop(0, THEME.bgVignette);
    grad.addColorStop(1, THEME.bgDeep);
    ctx.fillStyle = grad;
    ctx.fillRect(0, 0, this.width, this.height);

    // Subtle multi-layer parallax stars
    for (let i = 0; i < this.stars.length; i++) {
      const s = this.stars[i];
      const parallax = s.depth * 0.045;
      const sx = (((s.u * this.width - this.camX * parallax) % this.width) + this.width) % this.width;
      const sy = (((s.v * this.height + this.camY * parallax) % this.height) + this.height) % this.height;
      ctx.fillStyle = s.tint;
      ctx.globalAlpha = 0.25 + s.depth * 0.55;
      ctx.fillRect(sx, sy, s.size, s.size);
    }
    ctx.globalAlpha = 1;
  }

  _drawSystemGridAndJumpGates(ctx, system, simTime) {
    const cx = this.worldToScreenX(0);
    const cy = this.worldToScreenY(0);

    // Polar range rings every 5 km
    ctx.strokeStyle = THEME.gridLine;
    ctx.lineWidth = 1;
    for (let r = 5000; r < system.heliopauseRadius; r += 5000) {
      const sr = r * this.zoom;
      if (sr > 24 && sr < 8000) {
        ctx.beginPath();
        ctx.arc(cx, cy, sr, 0, TAU);
        ctx.stroke();
      }
    }

    // Heliopause / System Escape-V outer ring
    const helioPx = system.heliopauseRadius * this.zoom;
    if (helioPx > 20) {
      ctx.save();
      ctx.strokeStyle = 'rgba(92, 225, 230, 0.22)';
      ctx.setLineDash([8, 8]);
      ctx.lineWidth = 1.25;
      ctx.beginPath();
      ctx.arc(cx, cy, helioPx, 0, TAU);
      ctx.stroke();
      ctx.setLineDash([]);
      ctx.restore();
    }

    // Neighboring Star System Jump Gate Corridors
    for (const gate of system.jumpGates) {
      const gx = this.worldToScreenX(gate.x);
      const gy = this.worldToScreenY(gate.y);
      if (gx < -140 || gx > this.width + 140 || gy < -140 || gy > this.height + 140) continue;

      const rPx = Math.max(11, Math.min(34, 155 * this.zoom));
      const pulse = 0.65 + 0.35 * Math.sin(simTime * 2.6 + gate.bearing);

      ctx.save();
      ctx.translate(gx, gy);
      ctx.rotate(-gate.bearing); // Canvas y is down, so negate world angle

      ctx.strokeStyle = `rgba(92, 225, 230, ${0.42 + 0.3 * pulse})`;
      ctx.lineWidth = 1.5;
      ctx.beginPath();
      ctx.arc(0, 0, rPx, -0.9, 0.9);
      ctx.stroke();

      // Outward escape chevrons
      for (let c = 0; c < 2; c++) {
        const ox = c * 7 - 2;
        ctx.beginPath();
        ctx.moveTo(ox - 4, -5);
        ctx.lineTo(ox + 2, 0);
        ctx.lineTo(ox - 4, 5);
        ctx.stroke();
      }
      ctx.restore();

      if (this.zoom < 0.35) {
        ctx.font = '11px ui-monospace, SFMono-Regular, Menlo, Consolas, monospace';
        ctx.fillStyle = 'rgba(155, 228, 240, 0.82)';
        ctx.textAlign = 'center';
        ctx.fillText(`⇢ ${gate.targetName}`, gx, gy - rPx - 6);
      }
    }
  }

  _drawOrbitsAndStructures(ctx, game, interpBodies, simTime) {
    const { system } = game;
    const bodies = system.bodies;
    const sampleOut = new Float64Array(6);

    // Draw planetary & lunar Keplerian orbital tracks
    ctx.lineWidth = 1;
    for (let i = 0; i < bodies.length; i++) {
      const b = bodies[i];
      if (!b.orbit || b.orbit.a <= 0) continue;
      if (b.kind === 'salvage' && b.hiddenSignal && !b.discovered) continue;
      if ((b.kind === 'salvage' && b.collected) || (b.kind === 'pod' && b.rescued)) continue;

      const screenOrbitR = b.orbit.a * this.zoom;
      if (screenOrbitR < 10) continue;

      let px = 0;
      let py = 0;
      if (b.parentIndex >= 0) {
        px = interpBodies[b.parentIndex * BODY_STRIDE];
        py = interpBodies[b.parentIndex * BODY_STRIDE + 1];
      }

      ctx.strokeStyle =
        b.kind === 'pod'
          ? 'rgba(251, 146, 60, 0.22)'
          : b.kind === 'salvage'
            ? 'rgba(56, 189, 248, 0.20)'
            : THEME.orbitLine;

      ctx.beginPath();
      const segs = b.orbit.e > 0.01 ? 72 : 64;
      const period = b.orbit.n > 0 ? TAU / b.orbit.n : 1;
      for (let s = 0; s <= segs; s++) {
        computeLocalOrbit(b.orbit, (s / segs) * period, sampleOut);
        const sx = this.worldToScreenX(px + sampleOut[0]);
        const sy = this.worldToScreenY(py + sampleOut[1]);
        if (s === 0) ctx.moveTo(sx, sy);
        else ctx.lineTo(sx, sy);
      }
      ctx.stroke();
    }

    // Draw Flux Ring Mass-Driver Accelerators
    if (system.fluxRings) {
      for (const ring of system.fluxRings) {
        const ang = ring.phase0 + ring.n * simTime;
        const wx = ring.a * Math.cos(ang);
        const wy = ring.a * Math.sin(ang);
        const sx = this.worldToScreenX(wx);
        const sy = this.worldToScreenY(wy);
        if (sx < -80 || sx > this.width + 80 || sy < -80 || sy > this.height + 80) continue;

        const rPx = Math.max(9, ring.apertureRadius * this.zoom);
        const boostDir = ang + ring.aimOffset;

        ctx.save();
        ctx.translate(sx, sy);
        ctx.rotate(-boostDir);
        ctx.strokeStyle = '#38bdf8';
        ctx.lineWidth = 1.8;
        ctx.beginPath();
        ctx.ellipse(0, 0, rPx * 0.42, rPx, 0, 0, TAU);
        ctx.stroke();

        // Boost vector arrow
        ctx.strokeStyle = 'rgba(103, 232, 249, 0.85)';
        ctx.beginPath();
        ctx.moveTo(-4, 0);
        ctx.lineTo(rPx + 8, 0);
        ctx.lineTo(rPx + 2, -5);
        ctx.moveTo(rPx + 8, 0);
        ctx.lineTo(rPx + 2, 5);
        ctx.stroke();
        ctx.restore();

        if (this.zoom > 0.03) {
          ctx.font = '10px ui-monospace, SFMono-Regular, Menlo, Consolas, monospace';
          ctx.fillStyle = 'rgba(103, 232, 249, 0.8)';
          ctx.textAlign = 'center';
          ctx.fillText(ring.name, sx, sy - rPx - 5);
        }
      }
    }

    // Draw Physical Orbiting Debris Clusters
    if (system.debris) {
      ctx.fillStyle = '#94a3b8';
      ctx.strokeStyle = '#cbd5e1';
      ctx.lineWidth = 1;
      for (let i = 0; i < system.debris.length; i++) {
        const d = system.debris[i];
        let px = 0;
        let py = 0;
        if (d.parentIndex >= 0) {
          px = interpBodies[d.parentIndex * BODY_STRIDE];
          py = interpBodies[d.parentIndex * BODY_STRIDE + 1];
        }
        const ang = d.phase0 + d.n * simTime;
        const wx = px + d.a * Math.cos(ang);
        const wy = py + d.a * Math.sin(ang);
        const sx = this.worldToScreenX(wx);
        const sy = this.worldToScreenY(wy);
        if (sx < -20 || sx > this.width + 20 || sy < -20 || sy > this.height + 20) continue;

        const rPx = Math.max(2.2, d.size * this.zoom);
        ctx.beginPath();
        for (let v = 0; v < 6; v++) {
          const va = (v / 6) * TAU + i + simTime * 0.4;
          const vr = rPx * (v % 2 === 0 ? 1 : 0.72);
          const vx = sx + Math.cos(va) * vr;
          const vy = sy + Math.sin(va) * vr;
          if (v === 0) ctx.moveTo(vx, vy);
          else ctx.lineTo(vx, vy);
        }
        ctx.closePath();
        ctx.fill();
      }
    }
  }

  _drawBodies(ctx, game, interpBodies, simTime) {
    const { system, ship } = game;
    const bodies = system.bodies;

    for (let i = 0; i < bodies.length; i++) {
      const b = bodies[i];
      if ((b.kind === 'salvage' && b.collected) || (b.kind === 'pod' && b.rescued)) continue;
      if (b.kind === 'salvage' && b.hiddenSignal && !b.discovered) continue;

      const bx = interpBodies[i * BODY_STRIDE];
      const by = interpBodies[i * BODY_STRIDE + 1];
      const sx = this.worldToScreenX(bx);
      const sy = this.worldToScreenY(by);
      const rPx = b.radius * this.zoom;

      // Off-screen cull with generous halo margin
      const cullMargin = Math.max(120, (b.soiRadius || b.radius * 3) * this.zoom + 60);
      if (
        sx < -cullMargin ||
        sx > this.width + cullMargin ||
        sy < -cullMargin ||
        sy > this.height + cullMargin
      ) {
        continue;
      }

      // 1. Visual Mass Contours & Gravity Dominance (SOI) Boundary
      if (b.mu > 0 && b.kind !== 'star') {
        const isRef = i === ship.refBodyIndex;
        const soiPx = (b.soiRadius || b.radius * 2.5) * this.zoom;
        if (soiPx > 18 && soiPx < 2400) {
          ctx.save();
          ctx.strokeStyle = isRef
            ? 'rgba(74, 222, 128, 0.34)'
            : 'rgba(140, 185, 225, 0.11)';
          ctx.lineWidth = isRef ? 1.4 : 1;
          ctx.setLineDash([5, 6]);
          ctx.beginPath();
          ctx.arc(sx, sy, soiPx, 0, TAU);
          ctx.stroke();
          ctx.setLineDash([]);
          ctx.restore();
        }

        // Visual mass indicator: 1–3 subtle iso-gravity contour ticks scaled by mass
        const massRings = clamp(Math.round(Math.log10(Math.max(1e5, b.mu)) - 4.7), 1, 3);
        if (rPx > 7) {
          ctx.strokeStyle = 'rgba(148, 197, 235, 0.10)';
          ctx.lineWidth = 1;
          for (let mr = 1; mr <= massRings; mr++) {
            const cr = rPx * (1 + mr * 0.24);
            if (cr < soiPx * 0.88) {
              ctx.beginPath();
              ctx.arc(sx, sy, cr, -0.45, 0.45);
              ctx.stroke();
              ctx.beginPath();
              ctx.arc(sx, sy, cr, Math.PI - 0.45, Math.PI + 0.45);
              ctx.stroke();
            }
          }
        }
      }

      // 2. Magnetosphere Radiation Belt (outer-sector giants)
      if (b.radBeltOuter > 0) {
        const inPx = b.radBeltInner * this.zoom;
        const outPx = b.radBeltOuter * this.zoom;
        if (outPx > 12) {
          const radGrad = ctx.createRadialGradient(sx, sy, inPx, sx, sy, outPx);
          radGrad.addColorStop(0, 'rgba(192, 132, 252, 0.0)');
          radGrad.addColorStop(0.5, 'rgba(192, 132, 252, 0.17)');
          radGrad.addColorStop(1, 'rgba(192, 132, 252, 0.0)');
          ctx.fillStyle = radGrad;
          ctx.beginPath();
          ctx.arc(sx, sy, outPx, 0, TAU);
          ctx.fill();
        }
      }

      // 3. Render Specific Body Class
      if (b.kind === 'star') {
        const coronaPx = (b.coronaRadius || b.radius * 1.45) * this.zoom;
        const glow = ctx.createRadialGradient(sx, sy, Math.max(2, rPx * 0.6), sx, sy, Math.max(12, coronaPx * 1.35));
        glow.addColorStop(0, b.accent);
        glow.addColorStop(0.45, b.color);
        glow.addColorStop(0.8, 'rgba(251, 146, 60, 0.18)');
        glow.addColorStop(1, 'rgba(251, 146, 60, 0)');
        ctx.fillStyle = glow;
        ctx.beginPath();
        ctx.arc(sx, sy, Math.max(12, coronaPx * 1.35), 0, TAU);
        ctx.fill();

        // Thermal danger boundary ring
        if (coronaPx > 18) {
          ctx.save();
          ctx.strokeStyle = 'rgba(251, 113, 133, 0.28)';
          ctx.setLineDash([4, 6]);
          ctx.beginPath();
          ctx.arc(sx, sy, coronaPx, 0, TAU);
          ctx.stroke();
          ctx.restore();
        }

        ctx.fillStyle = b.accent;
        ctx.beginPath();
        ctx.arc(sx, sy, Math.max(4.5, rPx), 0, TAU);
        ctx.fill();
      } else if (b.kind === 'singularity') {
        const lensPx = Math.max(9, b.coronaRadius * this.zoom);
        const disk = ctx.createRadialGradient(sx, sy, Math.max(2, rPx * 0.9), sx, sy, lensPx * 1.3);
        disk.addColorStop(0, '#05030a');
        disk.addColorStop(0.45, '#a855f7');
        disk.addColorStop(0.75, 'rgba(56, 189, 248, 0.28)');
        disk.addColorStop(1, 'rgba(168, 85, 247, 0)');
        ctx.fillStyle = disk;
        ctx.beginPath();
        ctx.arc(sx, sy, lensPx * 1.3, 0, TAU);
        ctx.fill();

        ctx.fillStyle = '#030208';
        ctx.strokeStyle = '#e9d5ff';
        ctx.lineWidth = 1.5;
        ctx.beginPath();
        ctx.arc(sx, sy, Math.max(4, rPx), 0, TAU);
        ctx.fill();
        ctx.stroke();
      } else if (b.kind === 'pod' || b.kind === 'salvage') {
        const pulse = 0.5 + 0.5 * Math.sin(simTime * 5);
        ctx.strokeStyle = b.color;
        ctx.lineWidth = 1.4;
        ctx.beginPath();
        ctx.arc(sx, sy, 6 + pulse * 5, 0, TAU);
        ctx.stroke();
        ctx.fillStyle = b.accent;
        ctx.beginPath();
        ctx.arc(sx, sy, 3.2, 0, TAU);
        ctx.fill();
      } else {
        // Solid Planet or Moon
        const drawR = Math.max(3.5, rPx);

        // Planetary decorative ring (behind/around)
        if (b.hasVisualRing && drawR > 6) {
          ctx.strokeStyle = 'rgba(216, 206, 248, 0.24)';
          ctx.lineWidth = Math.max(1.5, drawR * 0.14);
          ctx.beginPath();
          ctx.arc(sx, sy, drawR * 1.78, 0, TAU);
          ctx.stroke();
        }

        // Atmosphere limb glow
        if (b.atmoColor && drawR > 6) {
          ctx.fillStyle = b.atmoColor;
          ctx.beginPath();
          ctx.arc(sx, sy, drawR * 1.12, 0, TAU);
          ctx.fill();
        }

        // Main sphere fill + subtle star-lit directional shading
        ctx.save();
        ctx.beginPath();
        ctx.arc(sx, sy, drawR, 0, TAU);
        ctx.fillStyle = b.color;
        ctx.fill();

        if (drawR > 12) {
          ctx.clip();
          // Latitude bands for giant / temperate worlds, craters for moons & rocky worlds
          if (b.biomeKey === 'giant' || b.biomeKey === 'temperate') {
            ctx.fillStyle = b.accent;
            ctx.globalAlpha = 0.24;
            ctx.fillRect(sx - drawR, sy - drawR * 0.48, drawR * 2, drawR * 0.22);
            ctx.fillRect(sx - drawR, sy + drawR * 0.14, drawR * 2, drawR * 0.28);
            ctx.globalAlpha = 1;
          } else {
            ctx.strokeStyle = 'rgba(15, 23, 42, 0.28)';
            ctx.lineWidth = Math.max(1, drawR * 0.04);
            for (let c = 0; c < 4; c++) {
              const ca = b.seed * 0.17 + c * 1.7;
              const cd = drawR * (0.28 + (c % 3) * 0.2);
              ctx.beginPath();
              ctx.arc(sx + Math.cos(ca) * cd, sy + Math.sin(ca) * cd, drawR * (0.12 + (c % 2) * 0.06), 0, TAU);
              ctx.stroke();
            }
          }

          // Night-side terminator shadow away from system center (0, 0)
          const sunAngle = Math.atan2(-by, -bx);
          const shX = sx - Math.cos(sunAngle) * drawR * 0.45;
          const shY = sy + Math.sin(sunAngle) * drawR * 0.45;
          const shade = ctx.createRadialGradient(
            sx + Math.cos(sunAngle) * drawR * 0.35,
            sy - Math.sin(sunAngle) * drawR * 0.35,
            drawR * 0.2,
            shX,
            shY,
            drawR * 1.25
          );
          shade.addColorStop(0, 'rgba(0, 0, 0, 0)');
          shade.addColorStop(1, 'rgba(4, 8, 16, 0.58)');
          ctx.fillStyle = shade;
          ctx.fillRect(sx - drawR, sy - drawR, drawR * 2, drawR * 2);
        }

        ctx.restore();

        // Crisp technical rim stroke
        ctx.strokeStyle = b.accent;
        ctx.lineWidth = 1.25;
        ctx.beginPath();
        ctx.arc(sx, sy, drawR, 0, TAU);
        ctx.stroke();

        // Lighted Station / Depot Beacon Pad on surface
        if (b.landable && drawR > 9) {
          const sa = b.stationAngle || 0;
          const padX = sx + Math.cos(sa) * drawR;
          const padY = sy - Math.sin(sa) * drawR;
          ctx.save();
          ctx.translate(padX, padY);
          ctx.rotate(-sa);
          ctx.strokeStyle = b.hasUpgrades ? '#f5b942' : '#5ce1e6';
          ctx.lineWidth = Math.max(2, Math.min(4, drawR * 0.04));
          ctx.beginPath();
          ctx.moveTo(0, -Math.min(14, drawR * 0.14));
          ctx.lineTo(0, Math.min(14, drawR * 0.14));
          ctx.stroke();

          // Beacon mast blink
          const blink = 0.45 + 0.55 * Math.sin(simTime * 4 + i);
          ctx.fillStyle = b.hasUpgrades
            ? `rgba(245, 185, 66, ${blink})`
            : `rgba(92, 225, 230, ${blink})`;
          ctx.beginPath();
          ctx.arc(3.5, 0, 2.4, 0, TAU);
          ctx.fill();
          ctx.restore();
        }
      }

      // 4. Body Technical Label + Mass/Gravity Readout
      const showLabel =
        b.kind === 'star' ||
        b.kind === 'singularity' ||
        b.kind === 'planet' ||
        rPx > 5.5 ||
        this.zoom > 0.08;

      if (showLabel) {
        const labelY = sy + Math.max(6, rPx) + 14;
        ctx.textAlign = 'center';
        ctx.font = '600 11px ui-monospace, SFMono-Regular, Menlo, Consolas, monospace';
        ctx.fillStyle = THEME.textPrimary;
        ctx.fillText(b.name, sx, labelY);

        if (b.mu > 0) {
          ctx.font = '10px ui-monospace, SFMono-Regular, Menlo, Consolas, monospace';
          ctx.fillStyle = THEME.textMuted;
          const gStr = b.surfGrav ? `${(b.surfGrav / SIM.STD_GRAVITY).toFixed(1)}G · ` : '';
          const upgTag = b.hasUpgrades ? ' · ⚙' : '';
          ctx.fillText(`${gStr}${formatMass(b.mu)}${upgTag}`, sx, labelY + 12);
        }
      }
    }
  }

  /**
   * Render Primary Guidance (system-center trajectory, time marks, target intercept bridge)
   * and Secondary Guidance (dominant-body relative path, PE/AP orbital markers, [BURN] pip).
   */
  _drawGuidance(ctx, game, renderShip, interpBodies, targetInfo, trajectory) {
    // --- A. Primary Guidance (Heliocentric / System-Center Relative) ---
    if (trajectory.primaryCount > 1) {
      const pts = trajectory.primaryPoints;
      const n = trajectory.primaryCount;

      ctx.save();
      ctx.strokeStyle = THEME.primaryPath;
      ctx.lineWidth = 1.65;
      ctx.globalAlpha = this.secGuidanceAlpha > 0.5 ? 0.58 : 0.88;
      ctx.beginPath();
      ctx.moveTo(this.worldToScreenX(renderShip.x), this.worldToScreenY(renderShip.y));
      for (let i = 1; i < n; i++) {
        const p3 = i * 3;
        ctx.lineTo(this.worldToScreenX(pts[p3]), this.worldToScreenY(pts[p3 + 1]));
      }
      ctx.stroke();
      ctx.restore();

      // Time Marks along Primary Guidance (+10s, +20s, +30s...)
      ctx.font = '10px ui-monospace, SFMono-Regular, Menlo, Consolas, monospace';
      ctx.textAlign = 'left';
      let lastMarkScreenX = -999;
      let lastMarkScreenY = -999;
      for (const tm of trajectory.timeMarks) {
        const mx = this.worldToScreenX(tm.x);
        const my = this.worldToScreenY(tm.y);
        if (hypot2(mx - lastMarkScreenX, my - lastMarkScreenY) < 42) continue;
        lastMarkScreenX = mx;
        lastMarkScreenY = my;

        ctx.fillStyle = THEME.primaryPath;
        ctx.beginPath();
        ctx.arc(mx, my, 2.5, 0, TAU);
        ctx.fill();
        ctx.fillStyle = 'rgba(180, 240, 246, 0.86)';
        ctx.fillText(`+${tm.seconds}s`, mx + 6, my - 4);
      }

      // Closest Approach (Target Intercept Bridge)
      const ca = trajectory.closestApproach;
      if (ca && ca.timeOffset > 1.2) {
        const shipCaX = this.worldToScreenX(ca.shipX);
        const shipCaY = this.worldToScreenY(ca.shipY);
        const targCaX = this.worldToScreenX(ca.targetX);
        const targCaY = this.worldToScreenY(ca.targetY);

        ctx.save();
        ctx.strokeStyle = 'rgba(245, 185, 66, 0.55)';
        ctx.setLineDash([4, 4]);
        ctx.lineWidth = 1.25;
        ctx.beginPath();
        ctx.moveTo(shipCaX, shipCaY);
        ctx.lineTo(targCaX, targCaY);
        ctx.stroke();
        ctx.setLineDash([]);

        // Target ghost ring at future intercept time
        const ghostR = Math.max(6, (targetInfo ? targetInfo.radius : 40) * this.zoom);
        ctx.strokeStyle = 'rgba(245, 185, 66, 0.45)';
        ctx.beginPath();
        ctx.arc(targCaX, targCaY, ghostR, 0, TAU);
        ctx.stroke();

        ctx.fillStyle = THEME.target;
        ctx.beginPath();
        ctx.arc(shipCaX, shipCaY, 3.2, 0, TAU);
        ctx.fill();

        ctx.font = '600 10px ui-monospace, SFMono-Regular, Menlo, Consolas, monospace';
        ctx.textAlign = 'center';
        const caTag =
          ca.distance < 80
            ? `INTERCEPT ${Math.round(ca.timeOffset)}s`
            : `CA ${formatDistance(ca.distance)} @ ${Math.round(ca.timeOffset)}s`;
        ctx.fillText(caTag, (shipCaX + targCaX) * 0.5, (shipCaY + targCaY) * 0.5 - 7);
        ctx.restore();
      }
    }

    // --- B. Secondary Guidance (Dominant Gravity Body Relative) ---
    const secIdx = trajectory.secondaryBodyIndex;
    if (secIdx >= 0 && trajectory.secondaryCount > 1 && this.secGuidanceAlpha > 0.04) {
      const bx = interpBodies[secIdx * BODY_STRIDE];
      const by = interpBodies[secIdx * BODY_STRIDE + 1];
      const sPts = trajectory.secondaryPoints;
      const sn = trajectory.secondaryCount;

      ctx.save();
      ctx.globalAlpha = this.secGuidanceAlpha * 0.95;
      ctx.strokeStyle = THEME.secondaryPath;
      ctx.lineWidth = 2.1;
      ctx.beginPath();
      ctx.moveTo(this.worldToScreenX(renderShip.x), this.worldToScreenY(renderShip.y));
      for (let i = 1; i < sn; i++) {
        const s3 = i * 3;
        ctx.lineTo(this.worldToScreenX(bx + sPts[s3]), this.worldToScreenY(by + sPts[s3 + 1]));
      }
      ctx.stroke();

      // Local Orbit Periapsis (PE) / Apoapsis (AP) & Circularize / Escape guidance tags
      const orb = trajectory.localOrbit;
      if (orb && orb.periapsisAlt > 12) {
        const pex = this.worldToScreenX(bx + orb.periapsisDx);
        const pey = this.worldToScreenY(by + orb.periapsisDy);
        ctx.fillStyle = THEME.secondaryPath;
        ctx.beginPath();
        ctx.arc(pex, pey, 3.5, 0, TAU);
        ctx.fill();

        ctx.font = '600 10px ui-monospace, SFMono-Regular, Menlo, Consolas, monospace';
        ctx.textAlign = 'left';
        const dvSign = orb.circDeltaV >= 0 ? '+' : '';
        const orbHint = orb.isClosedOrbit
          ? `PE ${formatDistance(orb.periapsisAlt)} · ORBIT`
          : `PE ${formatDistance(orb.periapsisAlt)} (CIRC ${dvSign}${Math.round(orb.circDeltaV)} m/s)`;
        ctx.fillText(orbHint, pex + 7, pey + 3);

        if (orb.isClosedOrbit && orb.apoapsisAlt > orb.periapsisAlt + 25) {
          const apx = this.worldToScreenX(bx + orb.apoapsisDx);
          const apy = this.worldToScreenY(by + orb.apoapsisDy);
          ctx.strokeStyle = THEME.secondaryPath;
          ctx.beginPath();
          ctx.arc(apx, apy, 3.2, 0, TAU);
          ctx.stroke();
          ctx.fillText(`AP ${formatDistance(orb.apoapsisAlt)}`, apx + 7, apy + 3);
        }
      }

      // Invented Guidance Aid: Braking Horizon Pip ("[BURN]") along body-relative descent path
      if (trajectory.brakingPip) {
        const pip = trajectory.brakingPip;
        const px = this.worldToScreenX(bx + pip.dx);
        const py = this.worldToScreenY(by + pip.dy);

        ctx.strokeStyle = '#f59e0b';
        ctx.fillStyle = '#0b1322';
        ctx.lineWidth = 1.8;
        ctx.beginPath();
        ctx.arc(px, py, 5.5, 0, TAU);
        ctx.fill();
        ctx.stroke();

        ctx.fillStyle = '#fbbf24';
        ctx.font = '700 10px ui-monospace, SFMono-Regular, Menlo, Consolas, monospace';
        ctx.textAlign = 'left';
        const burnLabel =
          pip.timeToBurn <= 0.6 ? '▶ BURN RETRO NOW' : `BRAKE IN ${pip.timeToBurn.toFixed(1)}s`;
        ctx.fillText(burnLabel, px + 9, py + 3);
      }

      ctx.restore();
    }
  }

  /**
   * Mark exact surface impact point on the body with time-to-impact, speed, and SAFE/RISKY/FATAL.
   * Escalates to pulsing warning ONLY when impact is imminent!
   */
  _drawImpactMarker(ctx, game, renderShip, interpBodies, imp, simTime) {
    const bIdx = imp.bodyIndex;
    const bxNow = interpBodies[bIdx * BODY_STRIDE];
    const byNow = interpBodies[bIdx * BODY_STRIDE + 1];

    // Exact surface contact point anchored on the body right now
    const surfX = this.worldToScreenX(bxNow + imp.relDx);
    const surfY = this.worldToScreenY(byNow + imp.relDy);
    const shipSX = this.worldToScreenX(renderShip.x);
    const shipSY = this.worldToScreenY(renderShip.y);

    const color =
      imp.severity === 'SAFE'
        ? THEME.safe
        : imp.severity === 'RISKY'
          ? THEME.risky
          : THEME.fatal;

    ctx.save();
    // If body is moving across space, also mark future heliocentric endpoint subtly
    const futX = this.worldToScreenX(imp.worldX);
    const futY = this.worldToScreenY(imp.worldY);
    if (hypot2(futX - surfX, futY - surfY) > 18) {
      ctx.strokeStyle = color;
      ctx.globalAlpha = 0.45;
      ctx.beginPath();
      ctx.arc(futX, futY, 4, 0, TAU);
      ctx.stroke();
      ctx.globalAlpha = 1;
    }

    // Surface X reticle on the body itself
    const size = imp.imminent ? 7 + 2.5 * Math.sin(simTime * 12) : 6;
    ctx.strokeStyle = color;
    ctx.lineWidth = imp.imminent ? 2.4 : 1.8;
    ctx.beginPath();
    ctx.moveTo(surfX - size, surfY - size);
    ctx.lineTo(surfX + size, surfY + size);
    ctx.moveTo(surfX + size, surfY - size);
    ctx.lineTo(surfX - size, surfY + size);
    ctx.stroke();

    if (imp.imminent) {
      ctx.beginPath();
      ctx.arc(surfX, surfY, size + 6, 0, TAU);
      ctx.stroke();
    }

    // Clean Telemetry Readout Pill beside the impact point (tucked inward onto body if ship is right above!)
    const sevText = imp.tilted && imp.severity !== 'FATAL' ? 'RISKY (TILT)' : imp.severity;
    const text = `T-${imp.timeLeft < 10 ? imp.timeLeft.toFixed(1) : Math.round(imp.timeLeft)}s · ${Math.round(imp.speed)} m/s · ${sevText}`;

    ctx.font = '700 11px ui-monospace, SFMono-Regular, Menlo, Consolas, monospace';
    const tw = ctx.measureText(text).width;
    const outDirX = Math.cos(imp.surfaceAngle);
    const outDirY = -Math.sin(imp.surfaceAngle);
    const bodyScreenR = game.system.bodies[bIdx].radius * this.zoom;
    const dirSign = hypot2(shipSX - (surfX + outDirX * 26), shipSY - (surfY + outDirY * 26)) < 58 && bodyScreenR > 35 ? -1 : 1;
    const lx = clamp(surfX + outDirX * 26 * dirSign, tw * 0.5 + 14, this.width - tw * 0.5 - 14);
    const ly = clamp(surfY + outDirY * 26 * dirSign, 72, this.height - 135);

    ctx.fillStyle = 'rgba(6, 10, 18, 0.86)';
    ctx.strokeStyle = color;
    ctx.lineWidth = imp.imminent ? 1.8 : 1.1;
    ctx.beginPath();
    ctx.roundRect(lx - tw * 0.5 - 8, ly - 11, tw + 16, 20, 4);
    ctx.fill();
    ctx.stroke();

    ctx.fillStyle = color;
    ctx.textAlign = 'center';
    ctx.fillText(text, lx, ly + 3);
    ctx.restore();
  }

  _drawParticles(ctx) {
    for (let i = 0; i < this.particles.length; i++) {
      const p = this.particles[i];
      const sx = this.worldToScreenX(p.x);
      const sy = this.worldToScreenY(p.y);
      const alpha = 1 - p.life / p.maxLife;
      ctx.fillStyle = p.color;
      ctx.globalAlpha = alpha * 0.85;
      const r = Math.max(1.2, p.size * Math.min(1.6, this.zoom * 0.85));
      ctx.beginPath();
      ctx.arc(sx, sy, r, 0, TAU);
      ctx.fill();
    }
    ctx.globalAlpha = 1;
  }

  _drawShipWorld(ctx, game, renderShip) {
    const sx = this.worldToScreenX(renderShip.x);
    const sy = this.worldToScreenY(renderShip.y);
    const scalePxPerM = this.zoom;

    if (scalePxPerM * 16 < 6) {
      // Far zoom: crisp tactical ship chevron diamond (Close View inset shows full rocket up close!)
      ctx.save();
      ctx.translate(sx, sy);
      ctx.rotate(-renderShip.angle);
      ctx.fillStyle = '#ffffff';
      ctx.strokeStyle = THEME.primaryPath;
      ctx.lineWidth = 1.5;
      ctx.beginPath();
      ctx.moveTo(7, 0);
      ctx.lineTo(-5, -4.5);
      ctx.lineTo(-3, 0);
      ctx.lineTo(-5, 4.5);
      ctx.closePath();
      ctx.fill();
      ctx.stroke();
      ctx.restore();
      return;
    }

    this._drawDetailedRocket(ctx, sx, sy, renderShip.angle, scalePxPerM, game.ship, game.stats);
  }

  /**
   * Draw the Mark-V Survey Rocket at arbitrary screen location & scale (shared by main view & Close View inset!).
   * Every firing thruster (main nozzle + 4 individual RCS ports) is drawn in its exact physical spot
   * and scaled in direct proportion to instantaneous power.
   */
  _drawDetailedRocket(ctx, sx, sy, worldAngle, pxPerMeter, ship, stats) {
    ctx.save();
    ctx.translate(sx, sy);
    ctx.rotate(-worldAngle); // +x forward along nose, +y starboard (down in rotated canvas)
    ctx.scale(pxPerMeter, pxPerMeter);

    // --- 1. Main Engine Exhaust Plume (at tail nozzle x = -6.8) ---
    if (ship.throttle > 0.01) {
      const pwr = ship.sputtering
        ? ship.throttle * 0.28 * (0.6 + 0.4 * Math.random())
        : ship.throttle;
      const flicker = 0.92 + 0.16 * Math.random();
      const len = (5 + 17 * pwr) * flicker;
      const halfW = 1.7 + 1.9 * pwr;

      const isIon = stats.plumeStyle === 'ion' || stats.plumeStyle === 'fusion' || ship.sputtering;
      ctx.fillStyle = isIon ? THEME.flameIonOuter : THEME.flameOuter;
      ctx.globalAlpha = 0.78;
      ctx.beginPath();
      ctx.moveTo(-6.6, -halfW);
      ctx.quadraticCurveTo(-6.6 - len * 0.55, -halfW * 0.65, -6.6 - len, 0);
      ctx.quadraticCurveTo(-6.6 - len * 0.55, halfW * 0.65, -6.6, halfW);
      ctx.closePath();
      ctx.fill();

      ctx.fillStyle = isIon ? THEME.flameIonMid : THEME.flameMid;
      ctx.globalAlpha = 0.92;
      ctx.beginPath();
      ctx.moveTo(-6.6, -halfW * 0.62);
      ctx.lineTo(-6.6 - len * 0.68, 0);
      ctx.lineTo(-6.6, halfW * 0.62);
      ctx.closePath();
      ctx.fill();

      ctx.fillStyle = THEME.flameCore;
      ctx.globalAlpha = 1;
      ctx.beginPath();
      ctx.moveTo(-6.6, -halfW * 0.32);
      ctx.lineTo(-6.6 - len * 0.35, 0);
      ctx.lineTo(-6.6, halfW * 0.32);
      ctx.closePath();
      ctx.fill();
    }

    // --- 2. Four Individual RCS Thruster Jets (Torque-Couple Fidelity!) ---
    // Note: in canvas rotated by -worldAngle:
    //   +x = Nose, -x = Tail, -y = Port (Left side of ship), +y = Starboard (Right side of ship).
    //   Counter-clockwise turn (Turn Left, ship.rcsTorque > 0) requires nose pushed toward Port (-y)
    //   -> Starboard-Nose jet fires outward (+y) AND Port-Tail jet fires outward (-y)!
    //   Clockwise turn (Turn Right, ship.rcsTorque < 0) requires nose pushed toward Starboard (+y)
    //   -> Port-Nose jet fires outward (-y) AND Starboard-Tail jet fires outward (+y)!
    const rcsMag = Math.abs(ship.rcsTorque);
    if (rcsMag > 0.02) {
      const jetLen = (1.6 + 4.4 * rcsMag) * (0.9 + 0.2 * Math.random());
      const jetW = 0.55 + 0.55 * rcsMag;
      const drawRcsCone = (px, py, dirY) => {
        ctx.fillStyle = 'rgba(224, 247, 255, 0.92)';
        ctx.beginPath();
        ctx.moveTo(px - jetW * 0.5, py);
        ctx.lineTo(px, py + dirY * jetLen);
        ctx.lineTo(px + jetW * 0.5, py);
        ctx.closePath();
        ctx.fill();
      };

      if (ship.rcsTorque > 0) {
        // Turning Left (CCW): Nose-Right (+y) fires +y; Tail-Left (-y) fires -y
        drawRcsCone(4.1, 2.35, 1);
        drawRcsCone(-4.4, -3.05, -1);
      } else {
        // Turning Right (CW): Nose-Left (-y) fires -y; Tail-Right (+y) fires +y
        drawRcsCone(4.1, -2.35, -1);
        drawRcsCone(-4.4, 3.05, 1);
      }
    }

    // --- 3. Upgrade Visual Attachments ---
    // Solar Ram-Scoop Gold Vanes
    if (stats.ramScoop) {
      ctx.strokeStyle = '#f5b942';
      ctx.fillStyle = 'rgba(245, 185, 66, 0.24)';
      ctx.lineWidth = 0.45;
      ctx.beginPath();
      ctx.moveTo(1.5, -2.8);
      ctx.lineTo(-1.8, -6.2);
      ctx.lineTo(-3.6, -3.2);
      ctx.closePath();
      ctx.fill();
      ctx.stroke();

      ctx.beginPath();
      ctx.moveTo(1.5, 2.8);
      ctx.lineTo(-1.8, 6.2);
      ctx.lineTo(-3.6, 3.2);
      ctx.closePath();
      ctx.fill();
      ctx.stroke();
    }

    // Conformal Propellant Saddle Tanks
    if (ship.upgrades.includes('drop_tanks')) {
      ctx.fillStyle = '#64748b';
      ctx.strokeStyle = '#cbd5e1';
      ctx.lineWidth = 0.35;
      ctx.beginPath();
      ctx.roundRect(-4.4, -4.1, 5.4, 1.3, 0.6);
      ctx.roundRect(-4.4, 2.8, 5.4, 1.3, 0.6);
      ctx.fill();
      ctx.stroke();
    }

    // Whipple Forward Debris Bumper Arc
    if (stats.debrisShieldSpeed > 0) {
      ctx.strokeStyle = '#38bdf8';
      ctx.lineWidth = 0.55;
      ctx.beginPath();
      ctx.arc(4.8, 0, 5.2, -0.68, 0.68);
      ctx.stroke();
    }

    // --- 4. Landing Struts (reach x = -8.5 so pad contact aligns to exact millimeter!) ---
    const wideGear = ship.upgrades.includes('shock_struts');
    const footSpread = wideGear ? 5.6 : 4.5;
    ctx.strokeStyle = wideGear ? '#f5b942' : '#94a3b8';
    ctx.lineWidth = wideGear ? 0.7 : 0.55;
    ctx.beginPath();
    // Port strut
    ctx.moveTo(-3.8, -2.8);
    ctx.lineTo(-8.3, -footSpread);
    ctx.moveTo(-8.45, -footSpread - 0.9);
    ctx.lineTo(-8.45, -footSpread + 0.9);
    // Starboard strut
    ctx.moveTo(-3.8, 2.8);
    ctx.lineTo(-8.3, footSpread);
    ctx.moveTo(-8.45, footSpread - 0.9);
    ctx.lineTo(-8.45, footSpread + 0.9);
    ctx.stroke();

    // --- 5. Engine Bell Nozzle ---
    ctx.fillStyle = '#475569';
    ctx.strokeStyle = '#94a3b8';
    ctx.lineWidth = 0.4;
    ctx.beginPath();
    ctx.moveTo(-5.0, -1.5);
    ctx.lineTo(-6.8, -2.2);
    ctx.lineTo(-6.8, 2.2);
    ctx.lineTo(-5.0, 1.5);
    ctx.closePath();
    ctx.fill();
    ctx.stroke();

    // --- 6. Primary Fuselage & RCS Pod Blisters ---
    ctx.fillStyle = THEME.shipHull;
    ctx.strokeStyle = '#334155';
    ctx.lineWidth = 0.42;
    ctx.beginPath();
    ctx.moveTo(8.4, 0); // Nose cone tip
    ctx.quadraticCurveTo(4.6, -2.5, -1.5, -3.0);
    ctx.lineTo(-5.1, -2.9);
    ctx.lineTo(-5.1, 2.9);
    ctx.lineTo(-1.5, 3.0);
    ctx.quadraticCurveTo(4.6, 2.5, 8.4, 0);
    ctx.closePath();
    ctx.fill();
    ctx.stroke();

    // Trim stripe & cockpit visor
    ctx.fillStyle = THEME.shipTrim;
    ctx.fillRect(-3.8, -2.85, 1.6, 5.7);

    ctx.fillStyle = '#0f172a';
    ctx.strokeStyle = '#5ce1e6';
    ctx.lineWidth = 0.35;
    ctx.beginPath();
    ctx.ellipse(2.5, 0, 1.9, 1.05, 0, 0, TAU);
    ctx.fill();
    ctx.stroke();

    // Four physical RCS nozzle ports on fuselage
    ctx.fillStyle = '#334155';
    ctx.fillRect(3.75, -2.55, 0.7, 0.4);
    ctx.fillRect(3.75, 2.15, 0.7, 0.4);
    ctx.fillRect(-4.75, -3.2, 0.7, 0.4);
    ctx.fillRect(-4.75, 2.8, 0.7, 0.4);

    ctx.restore();
  }

  /**
   * Mark the active Target on screen (with Name, Distance, and Closing Speed),
   * or show its directional chevron on the screen edge when outside the viewport.
   */
  _drawTargetOverlay(ctx, game, targetInfo) {
    const sx = this.worldToScreenX(targetInfo.x);
    const sy = this.worldToScreenY(targetInfo.y);
    const isMobile = this.width <= 640 || this.height > this.width;

    // Safe viewport margins dynamically clearing top and bottom HUD / comms / touch panels!
    const topEl = document.getElementById('hud-top');
    const bottomEl = document.getElementById('hud-bottom');
    const topBottom = topEl ? topEl.getBoundingClientRect().bottom : isMobile ? 140 : 78;
    const bottomTop = bottomEl ? bottomEl.getBoundingClientRect().top : isMobile ? this.height - 240 : this.height - 100;

    const padLeft = 28;
    const padRight = this.width - 28;
    const padTop = Math.max(48, topBottom + 18);
    const padBottom = Math.min(this.height - 48, bottomTop - 22);

    const inView = sx >= padLeft && sx <= padRight && sy >= padTop && sy <= padBottom;
    const approachSign = targetInfo.closingSpeed >= 0 ? 'CLOSING' : 'RECEDING';
    const speedStr = `${approachSign} ${formatSpeed(Math.abs(targetInfo.closingSpeed))}`;
    const distStr = formatDistance(targetInfo.distance);

    ctx.save();
    if (inView) {
      const boxR = Math.max(16, targetInfo.radius * this.zoom + 10);
      const corner = Math.min(11, boxR * 0.45);
      ctx.strokeStyle = THEME.target;
      ctx.lineWidth = 1.6;

      // Four technical corner brackets
      ctx.beginPath();
      // Top-left
      ctx.moveTo(sx - boxR, sy - boxR + corner);
      ctx.lineTo(sx - boxR, sy - boxR);
      ctx.lineTo(sx - boxR + corner, sy - boxR);
      // Top-right
      ctx.moveTo(sx + boxR - corner, sy - boxR);
      ctx.lineTo(sx + boxR, sy - boxR);
      ctx.lineTo(sx + boxR, sy - boxR + corner);
      // Bottom-right
      ctx.moveTo(sx + boxR, sy + boxR - corner);
      ctx.lineTo(sx + boxR, sy + boxR);
      ctx.lineTo(sx + boxR - corner, sy + boxR);
      // Bottom-left
      ctx.moveTo(sx - boxR + corner, sy + boxR);
      ctx.lineTo(sx - boxR, sy + boxR);
      ctx.lineTo(sx - boxR, sy + boxR - corner);
      ctx.stroke();

      // Target readout right above bracket
      const labelY = Math.max(padTop - 8, sy - boxR - 18);
      ctx.textAlign = 'center';
      ctx.font = '700 11px ui-monospace, SFMono-Regular, Menlo, Consolas, monospace';
      ctx.fillStyle = THEME.target;
      ctx.fillText(`${targetInfo.targetName} · ${distStr}`, sx, labelY);
      ctx.font = '10px ui-monospace, SFMono-Regular, Menlo, Consolas, monospace';
      ctx.fillStyle = 'rgba(245, 185, 66, 0.88)';
      ctx.fillText(speedStr, sx, labelY + 12);
    } else {
      // Off-Screen Edge Direction Indicator
      const cx = this.width * 0.5;
      const cy = (padTop + padBottom) * 0.5;
      const dx = sx - cx;
      const dy = sy - cy;
      const halfW = (padRight - padLeft) * 0.5;
      const halfH = (padBottom - padTop) * 0.5;
      const scaleX = Math.abs(dx) > 0.001 ? halfW / Math.abs(dx) : Infinity;
      const scaleY = Math.abs(dy) > 0.001 ? halfH / Math.abs(dy) : Infinity;
      const t = Math.min(scaleX, scaleY);

      const ex = cx + dx * t;
      const ey = cy + dy * t;
      const ang = Math.atan2(dy, dx);

      ctx.save();
      ctx.translate(ex, ey);
      ctx.rotate(ang);
      ctx.fillStyle = THEME.target;
      ctx.beginPath();
      ctx.moveTo(10, 0);
      ctx.lineTo(-5, -6);
      ctx.lineTo(-2, 0);
      ctx.lineTo(-5, 6);
      ctx.closePath();
      ctx.fill();
      ctx.restore();

      // Readout inset slightly toward center from chevron
      const alignLeft = ex < this.width * 0.35;
      const alignRight = ex > this.width * 0.65;
      ctx.textAlign = alignLeft ? 'left' : alignRight ? 'right' : 'center';
      const tx = alignLeft ? ex + 14 : alignRight ? ex - 14 : ex;
      const ty = ey > cy ? ey - 18 : ey + 15;

      ctx.font = '700 11px ui-monospace, SFMono-Regular, Menlo, Consolas, monospace';
      ctx.fillStyle = THEME.target;
      ctx.fillText(`${targetInfo.targetName} · ${distStr}`, tx, ty);
      ctx.font = '10px ui-monospace, SFMono-Regular, Menlo, Consolas, monospace';
      ctx.fillStyle = 'rgba(245, 185, 66, 0.88)';
      ctx.fillText(speedStr, tx, ty + 12);
    }
    ctx.restore();
  }

  /**
   * Close View Scope Inset:
   * Shown when main view is zoomed too far out to clearly read the ship's orientation.
   * Displays: up-close rocket, heading arrow, direction of travel (prograde/retrograde),
   * live main engine & 4 RCS thrusters firing, and any nearby surface!
   */
  _drawCloseViewInset(ctx, game, renderShip, interpBodies, trajectory) {
    const isMobile = this.width <= 640;
    const size = isMobile ? 96 : 128;
    const r = size * 0.5;
    const margin = isMobile ? 10 : 18;
    const cx = this.width - margin - r;
    const cy = (isMobile ? 94 : 74) + r;
    const insetScale = isMobile ? 2.45 : 3.2; // Magnified pixels per meter

    ctx.save();
    ctx.globalAlpha = this.closeInsetAlpha;

    // Scope circular backing & clip
    ctx.beginPath();
    ctx.arc(cx, cy, r, 0, TAU);
    ctx.fillStyle = 'rgba(7, 13, 24, 0.92)';
    ctx.fill();

    ctx.save();
    ctx.clip();

    // Subtle internal crosshairs
    ctx.strokeStyle = 'rgba(110, 175, 220, 0.14)';
    ctx.lineWidth = 1;
    ctx.beginPath();
    ctx.moveTo(cx - r, cy);
    ctx.lineTo(cx + r, cy);
    ctx.moveTo(cx, cy - r);
    ctx.lineTo(cx, cy + r);
    ctx.stroke();

    // Draw any nearby surface inside the magnified scope!
    const nearIdx = game.ship.nearestBodyIndex;
    let refVx = 0;
    let refVy = 0;
    if (game.ship.refBodyIndex >= 0) {
      refVx = interpBodies[game.ship.refBodyIndex * BODY_STRIDE + 2];
      refVy = interpBodies[game.ship.refBodyIndex * BODY_STRIDE + 3];
    }

    if (nearIdx >= 0) {
      const nb = game.system.bodies[nearIdx];
      const nbx = interpBodies[nearIdx * BODY_STRIDE];
      const nby = interpBodies[nearIdx * BODY_STRIDE + 1];
      const dx = nbx - renderShip.x;
      const dy = nby - renderShip.y;
      const surfAlt = hypot2(dx, dy) - nb.radius;
      if (surfAlt < (r / insetScale) * 1.4) {
        const sbx = cx + dx * insetScale;
        const sby = cy - dy * insetScale;
        const sbr = nb.radius * insetScale;
        ctx.fillStyle = nb.color;
        ctx.strokeStyle = nb.accent;
        ctx.lineWidth = 1.6;
        ctx.beginPath();
        ctx.arc(sbx, sby, sbr, 0, TAU);
        ctx.fill();
        ctx.stroke();
      }
    }

    // Draw magnified Rocket with live firing RCS & main engine
    this._drawDetailedRocket(ctx, cx, cy, renderShip.angle, insetScale, game.ship, game.stats);

    ctx.restore(); // Remove circular clip

    // Heading tick & Direction-of-Travel (Prograde) marker on outer bezel
    ctx.strokeStyle = 'rgba(92, 225, 230, 0.45)';
    ctx.lineWidth = 1.5;
    ctx.beginPath();
    ctx.arc(cx, cy, r, 0, TAU);
    ctx.stroke();

    // Heading pip (white triangle at ship nose direction)
    const hx = cx + Math.cos(renderShip.angle) * (r - 2);
    const hy = cy - Math.sin(renderShip.angle) * (r - 2);
    ctx.fillStyle = '#ffffff';
    ctx.beginPath();
    ctx.arc(hx, hy, 2.8, 0, TAU);
    ctx.fill();

    // Direction of travel (Prograde open emerald circle + velocity ray) relative to reference body
    const rvx = renderShip.vx - refVx;
    const rvy = renderShip.vy - refVy;
    const rSpeed = hypot2(rvx, rvy);
    if (rSpeed > 0.8 && !game.ship.landed) {
      const velAng = Math.atan2(rvy, rvx);
      const vxPx = cx + Math.cos(velAng) * (r - 7);
      const vyPx = cy - Math.sin(velAng) * (r - 7);

      ctx.strokeStyle = THEME.secondaryPath;
      ctx.lineWidth = 1.6;
      ctx.beginPath();
      ctx.arc(vxPx, vyPx, 3.8, 0, TAU);
      ctx.stroke();

      // Subtle velocity direction line from bezel inward
      ctx.beginPath();
      ctx.moveTo(cx + Math.cos(velAng) * (r - 16), cy - Math.sin(velAng) * (r - 16));
      ctx.lineTo(cx + Math.cos(velAng) * (r - 11), cy - Math.sin(velAng) * (r - 11));
      ctx.stroke();
    }

    // Scope caption & live Landing Safety status if close to touchdown
    ctx.font = '600 9px ui-monospace, SFMono-Regular, Menlo, Consolas, monospace';
    ctx.textAlign = 'center';
    if (trajectory && trajectory.impact && trajectory.impact.timeLeft < 8) {
      const sev = trajectory.impact.severity;
      ctx.fillStyle = sev === 'SAFE' ? THEME.safe : sev === 'RISKY' ? THEME.risky : THEME.fatal;
      ctx.fillText(`TOUCHDOWN: ${sev}`, cx, cy + r + 12);
    } else {
      ctx.fillStyle = THEME.textMuted;
      ctx.fillText('CLOSE VIEW', cx, cy + r + 12);
    }

    ctx.restore();
  }

  _drawJumpTransition(ctx, timer) {
    // 1.3s star-streak relativistic jump flash
    const t = clamp(1 - Math.abs(timer - 0.65) / 0.65, 0, 1);
    ctx.save();
    ctx.fillStyle = `rgba(140, 225, 255, ${t * 0.14})`;
    ctx.fillRect(0, 0, this.width, this.height);

    ctx.strokeStyle = `rgba(224, 249, 255, ${t * 0.85})`;
    ctx.lineWidth = 1.5;
    const cx = this.width * 0.5;
    const cy = this.height * 0.5;
    for (let i = 0; i < 36; i++) {
      const a = (i / 36) * TAU;
      const r1 = 40 + (1 - t) * 180;
      const r2 = r1 + 120 + t * 340;
      ctx.beginPath();
      ctx.moveTo(cx + Math.cos(a) * r1, cy + Math.sin(a) * r1);
      ctx.lineTo(cx + Math.cos(a) * r2, cy + Math.sin(a) * r2);
      ctx.stroke();
    }
    ctx.restore();
  }
}
