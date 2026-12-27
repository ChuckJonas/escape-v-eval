/**
 * High-DPI Canvas 2D retro-technical renderer.
 * Draws starfield, solar system bodies, hazards, trajectories, CPA intercepts,
 * impact/safe-landing indicators, proportional thrusters, and close-view inset PIP.
 */

import { BODY_KIND, COLORS, SHIP_BASE, VIEW_CONFIG } from './constants.js';
import { clamp, createRng, dot, formatDistance, formatSpeed, hypot, lerp } from './math.js';
import { evaluateSystemBodies, getBodySurfaceG } from './universe.js';
import { getBodySoiRadius } from './physics.js';

export class Renderer {
  constructor(canvas) {
    this.canvas = canvas;
    this.ctx = canvas.getContext('2d');
    this.width = 1280;
    this.height = 720;
    this.dpr = 1;

    this.particles = [];
    this.starsBg = this._createStarfield();
    this.insetBlend = 0;
    this.secondaryBlend = 0;
  }

  _createStarfield() {
    const rng = createRng(481516);
    const stars = [];
    for (let i = 0; i < 240; i++) {
      stars.push({
        x: rng(),
        y: rng(),
        r: 0.5 + rng() * 1.35,
        depth: 0.04 + rng() * 0.14,
        alpha: 0.25 + rng() * 0.65,
        tint: rng() < 0.15 ? '#ffd9a0' : rng() < 0.3 ? '#b8e0ff' : '#dce7f5',
      });
    }
    return stars;
  }

  resize() {
    const rect = this.canvas.getBoundingClientRect();
    const w = Math.max(1, Math.round(rect.width || window.innerWidth));
    const h = Math.max(1, Math.round(rect.height || window.innerHeight));
    const dpr = Math.min(window.devicePixelRatio || 1, 3);
    if (this.width !== w || this.height !== h || this.dpr !== dpr || this.canvas.width !== Math.round(w * dpr)) {
      this.width = w;
      this.height = h;
      this.dpr = dpr;
      this.canvas.width = Math.round(w * dpr);
      this.canvas.height = Math.round(h * dpr);
    }
  }

  spawnExhaustParticles(ship, renderPos, dt, specs) {
    if (!ship.alive) return;
    if (ship.enginePower > 0.05 && Math.random() < 0.85) {
      const cosA = Math.cos(ship.angle);
      const sinA = Math.sin(ship.angle);
      const nozzleX = renderPos.x - cosA * 11;
      const nozzleY = renderPos.y - sinA * 11;
      const jitter = (Math.random() - 0.5) * 0.32;
      const ejSpeed = (75 + ship.enginePower * 120) * (specs.thrustAccel / SHIP_BASE.thrustAccel);
      this.particles.push({
        x: nozzleX,
        y: nozzleY,
        vx: ship.vx - Math.cos(ship.angle + jitter) * ejSpeed,
        vy: ship.vy - Math.sin(ship.angle + jitter) * ejSpeed,
        life: 0,
        maxLife: 0.22 + Math.random() * 0.2,
        size: 1.8 + ship.enginePower * 2.5,
        color: Math.random() < 0.45 ? COLORS.flameCore : COLORS.flameOuter,
      });
    }

    if (this.particles.length > 260) {
      this.particles.splice(0, this.particles.length - 260);
    }
    for (let i = this.particles.length - 1; i >= 0; i--) {
      const p = this.particles[i];
      p.life += dt;
      if (p.life >= p.maxLife) {
        this.particles.splice(i, 1);
      } else {
        p.x += p.vx * dt;
        p.y += p.vy * dt;
      }
    }
  }

  clearParticles() {
    this.particles.length = 0;
  }

  worldToScreen(wx, wy, cam) {
    return {
      x: this.width * 0.5 + (wx - cam.x) * cam.zoom,
      y: this.height * 0.5 + (wy - cam.y) * cam.zoom,
    };
  }

  render(state) {
    this.resize();
    const ctx = this.ctx;
    ctx.setTransform(this.dpr, 0, 0, this.dpr, 0, 0);

    const {
      system,
      ship,
      renderShip,
      renderTime,
      camera,
      prediction,
      target,
      activeMission,
      specs,
      uiInsets,
      realDt,
    } = state;

    const bodyStates = evaluateSystemBodies(system, renderTime);

    // Smooth visual blends
    const targetInset = camera.zoom < VIEW_CONFIG.closeInsetThreshold ? 1 : 0;
    this.insetBlend += (targetInset - this.insetBlend) * (1 - Math.exp(-8 * realDt));
    const targetSec = prediction?.hasSecondary ? 1 : 0;
    this.secondaryBlend += (targetSec - this.secondaryBlend) * (1 - Math.exp(-6 * realDt));

    // --- 1. Deep Void Background & Parallax Stars ---
    ctx.fillStyle = COLORS.bgDeep;
    ctx.fillRect(0, 0, this.width, this.height);
    this._drawParallaxStars(ctx, camera);

    // --- 2. World Transform ---
    ctx.save();
    ctx.translate(this.width * 0.5, this.height * 0.5);
    ctx.scale(camera.zoom, camera.zoom);
    ctx.translate(-camera.x, -camera.y);

    this._drawSolarGridAndHorizon(ctx, system, camera);
    this._drawHazards(ctx, system, renderTime, camera);
    this._drawOrbits(ctx, system, bodyStates, camera, prediction);
    this._drawSalvageNodes(ctx, system, renderTime, camera);
    this._drawBodies(ctx, system, bodyStates, camera, prediction, renderTime, target);
    this._drawGuidanceTrajectories(ctx, system, bodyStates, renderShip, prediction, target, camera, specs);
    this._drawMissionWaypoints(ctx, system, bodyStates, activeMission, camera);
    this._drawParticles(ctx);

    if (ship.alive) {
      this._drawShip(ctx, renderShip, ship, 1 / Math.max(camera.zoom, 0.35), false, camera.zoom);
    }
    ctx.restore();

    // --- 3. Screen-Space Target Marker & Offscreen Chevron ---
    if (target) {
      this._drawTargetMarker(ctx, system, bodyStates, renderTime, target, renderShip, ship, camera, uiInsets);
    }

    // --- 4. Close-View Inset PIP ---
    if (this.insetBlend > 0.04 && ship.alive) {
      this._drawCloseInset(ctx, system, bodyStates, ship, renderShip, prediction, camera, uiInsets, this.insetBlend);
    }
  }

  _drawParallaxStars(ctx, camera) {
    const w = this.width;
    const h = this.height;
    for (const s of this.starsBg) {
      let sx = (s.x * w - camera.x * s.depth) % w;
      let sy = (s.y * h - camera.y * s.depth) % h;
      if (sx < 0) sx += w;
      if (sy < 0) sy += h;
      ctx.globalAlpha = s.alpha;
      ctx.fillStyle = s.tint;
      ctx.fillRect(sx, sy, s.r, s.r);
    }
    ctx.globalAlpha = 1;
  }

  _drawSolarGridAndHorizon(ctx, system, camera) {
    const lineW = 1 / camera.zoom;

    // Subtle concentric reference rings around system origin
    ctx.strokeStyle = COLORS.bgGrid;
    ctx.lineWidth = lineW;
    const step = system.escapeRadius > 7000 ? 1500 : 1000;
    for (let r = step; r < system.escapeRadius; r += step) {
      ctx.beginPath();
      ctx.arc(0, 0, r, 0, Math.PI * 2);
      ctx.stroke();
    }

    // Escape horizon boundary
    ctx.save();
    ctx.setLineDash([28 * lineW, 18 * lineW]);
    ctx.strokeStyle = COLORS.escapeRing;
    ctx.lineWidth = 1.5 * lineW;
    ctx.beginPath();
    ctx.arc(0, 0, system.escapeRadius, 0, Math.PI * 2);
    ctx.stroke();
    ctx.restore();

    if (camera.zoom < 0.35) {
      ctx.fillStyle = 'rgba(242, 184, 75, 0.52)';
      ctx.font = `${12 * lineW}px ui-monospace, monospace`;
      ctx.textAlign = 'center';
      ctx.fillText('ESCAPE HORIZON', 0, -system.escapeRadius - 14 * lineW);
    }
  }

  _drawHazards(ctx, system, renderTime, camera) {
    const lineW = 1 / camera.zoom;

    // Heat zones
    for (const hz of system.hazards?.heatZones || []) {
      const grad = ctx.createRadialGradient(0, 0, hz.radius * 0.2, 0, 0, hz.radius);
      grad.addColorStop(0, 'rgba(255, 110, 52, 0.16)');
      grad.addColorStop(1, 'rgba(255, 110, 52, 0.0)');
      ctx.fillStyle = grad;
      ctx.beginPath();
      ctx.arc(0, 0, hz.radius, 0, Math.PI * 2);
      ctx.fill();

      ctx.save();
      ctx.setLineDash([12 * lineW, 10 * lineW]);
      ctx.strokeStyle = 'rgba(255, 120, 64, 0.38)';
      ctx.lineWidth = 1.2 * lineW;
      ctx.beginPath();
      ctx.arc(0, 0, hz.radius, 0, Math.PI * 2);
      ctx.stroke();
      ctx.restore();
    }

    // Radiation belts
    for (const rb of system.hazards?.radiationBelts || []) {
      const mid = (rb.innerRadius + rb.outerRadius) * 0.5;
      const thick = rb.outerRadius - rb.innerRadius;
      ctx.strokeStyle = 'rgba(130, 224, 255, 0.11)';
      ctx.lineWidth = thick;
      ctx.beginPath();
      ctx.arc(0, 0, mid, 0, Math.PI * 2);
      ctx.stroke();

      ctx.save();
      ctx.setLineDash([14 * lineW, 12 * lineW]);
      ctx.strokeStyle = 'rgba(130, 224, 255, 0.34)';
      ctx.lineWidth = 1.1 * lineW;
      ctx.beginPath();
      ctx.arc(0, 0, rb.innerRadius, 0, Math.PI * 2);
      ctx.stroke();
      ctx.beginPath();
      ctx.arc(0, 0, rb.outerRadius, 0, Math.PI * 2);
      ctx.stroke();
      ctx.restore();
    }

    // Debris asteroid belts
    for (const ring of system.hazards?.debrisRings || []) {
      ctx.strokeStyle = 'rgba(180, 158, 130, 0.12)';
      ctx.lineWidth = ring.width;
      ctx.beginPath();
      ctx.arc(0, 0, ring.orbitRadius, 0, Math.PI * 2);
      ctx.stroke();

      ctx.fillStyle = '#8b837b';
      ctx.strokeStyle = '#c4bab0';
      ctx.lineWidth = lineW;
      for (const rock of ring.rocks) {
        const ang = rock.angle0 + ring.omega * renderTime;
        const rx = Math.cos(ang) * (ring.orbitRadius + rock.radialJitter);
        const ry = Math.sin(ang) * (ring.orbitRadius + rock.radialJitter);
        ctx.beginPath();
        for (let k = 0; k < 6; k++) {
          const ka = (k / 6) * Math.PI * 2 + rock.angle0;
          const kr = rock.size * (k % 2 === 0 ? 1.0 : 0.72);
          const px = rx + Math.cos(ka) * kr;
          const py = ry + Math.sin(ka) * kr;
          if (k === 0) ctx.moveTo(px, py);
          else ctx.lineTo(px, py);
        }
        ctx.closePath();
        ctx.fill();
        ctx.stroke();
      }
    }

    // Slipstream accelerators
    for (const sl of system.hazards?.slipstreams || []) {
      const ang = sl.phase0 + sl.omega * renderTime;
      const sx = Math.cos(ang) * sl.orbitRadius;
      const sy = Math.sin(ang) * sl.orbitRadius;
      const dirAng = sl.radialBoost ? ang : ang + Math.PI * 0.5;

      ctx.save();
      ctx.translate(sx, sy);
      ctx.rotate(dirAng);
      ctx.strokeStyle = 'rgba(66, 227, 180, 0.42)';
      ctx.lineWidth = Math.max(1.5 * lineW, 1.5);
      ctx.beginPath();
      ctx.arc(0, 0, sl.radius, 0, Math.PI * 2);
      ctx.stroke();

      // Forward boost chevrons
      const pulse = (renderTime * 1.8) % 1;
      for (let c = -1; c <= 1; c++) {
        const ox = (c + pulse - 0.5) * 34;
        ctx.strokeStyle = 'rgba(88, 204, 255, 0.72)';
        ctx.lineWidth = Math.max(2 * lineW, 1.6);
        ctx.beginPath();
        ctx.moveTo(ox - 12, -24);
        ctx.lineTo(ox + 14, 0);
        ctx.lineTo(ox - 12, 24);
        ctx.stroke();
      }
      ctx.restore();
    }
  }

  _drawOrbits(ctx, system, bodyStates, camera, prediction) {
    const lineW = 1 / camera.zoom;
    for (let i = 0; i < system.bodies.length; i++) {
      const b = system.bodies[i];
      if (!b.orbitRadius || b.orbitRadius <= 0) continue;
      const center = b.parentIndex >= 0 ? bodyStates[b.parentIndex] : { x: 0, y: 0 };

      ctx.save();
      ctx.strokeStyle = b.parentIndex >= 0 ? 'rgba(130, 168, 204, 0.17)' : COLORS.bgOrbitRing;
      ctx.lineWidth = lineW;
      if (b.eccentricity && b.eccentricity > 1e-4) {
        const a = b.orbitRadius;
        const e = b.eccentricity;
        const bAx = a * Math.sqrt(1 - e * e);
        ctx.translate(center.x, center.y);
        ctx.rotate(b.argPeriapsis || 0);
        ctx.beginPath();
        ctx.ellipse(-a * e, 0, a, bAx, 0, 0, Math.PI * 2);
        ctx.stroke();
      } else {
        ctx.beginPath();
        ctx.arc(center.x, center.y, b.orbitRadius, 0, Math.PI * 2);
        ctx.stroke();
      }
      ctx.restore();
    }

    // Highlight dominant body SOI boundary cleanly
    if (prediction?.domNow && prediction.domNow.domBody.kind !== BODY_KIND.STAR && prediction.domNow.domBody.kind !== BODY_KIND.BLACK_HOLE) {
      const domIdx = prediction.domNow.domIndex;
      const bs = bodyStates[domIdx];
      const soi = getBodySoiRadius(system, domIdx);
      ctx.save();
      ctx.setLineDash([10 * lineW, 8 * lineW]);
      ctx.strokeStyle = COLORS.soiRing;
      ctx.lineWidth = 1.4 * lineW;
      ctx.beginPath();
      ctx.arc(bs.x, bs.y, soi, 0, Math.PI * 2);
      ctx.stroke();
      ctx.restore();
    }
  }

  _drawSalvageNodes(ctx, system, renderTime, camera) {
    const lineW = 1 / camera.zoom;
    for (const sal of system.salvageNodes || []) {
      if (sal.collected) continue;
      const ang = sal.phase0 + sal.omega * renderTime;
      const sx = Math.cos(ang) * sal.orbitRadius;
      const sy = Math.sin(ang) * sal.orbitRadius;
      const pulse = 0.65 + 0.35 * Math.sin(renderTime * 4);

      ctx.save();
      ctx.translate(sx, sy);
      ctx.strokeStyle = `rgba(242, 184, 75, ${pulse})`;
      ctx.lineWidth = 1.5 * lineW;
      const r = Math.max(12, 10 * lineW);
      ctx.beginPath();
      ctx.moveTo(0, -r);
      ctx.lineTo(r, 0);
      ctx.lineTo(0, r);
      ctx.lineTo(-r, 0);
      ctx.closePath();
      ctx.stroke();

      if (camera.zoom > 0.14) {
        ctx.fillStyle = 'rgba(242, 184, 75, 0.85)';
        ctx.font = `${Math.max(10, 10 * lineW)}px ui-monospace, monospace`;
        ctx.textAlign = 'center';
        ctx.fillText(sal.name, 0, -r - 6 * lineW);
      }
      ctx.restore();
    }
  }

  _drawBodies(ctx, system, bodyStates, camera, prediction, renderTime, target) {
    const lineW = 1 / camera.zoom;
    for (let i = 0; i < system.bodies.length; i++) {
      const b = system.bodies[i];
      const s = bodyStates[i];
      const r = b.radius;

      // Subtle mass/gravity-well visual indicator rings (tier 1..5 -> 1..3 outer rings)
      if (b.kind !== BODY_KIND.STATION) {
        const ringCount = b.massTier >= 4 ? 2 : b.massTier >= 2 ? 1 : 0;
        for (let m = 1; m <= ringCount; m++) {
          ctx.strokeStyle = b.kind === BODY_KIND.STAR || b.kind === BODY_KIND.BLACK_HOLE
            ? 'rgba(255, 200, 100, 0.09)'
            : 'rgba(138, 180, 220, 0.09)';
          ctx.lineWidth = lineW;
          ctx.beginPath();
          ctx.arc(s.x, s.y, r * (1.28 + m * 0.25), 0, Math.PI * 2);
          ctx.stroke();
        }
      }

      if (b.kind === BODY_KIND.STAR) {
        // Corona halo
        const cRad = b.coronaRadius || r * 1.8;
        const grad = ctx.createRadialGradient(s.x, s.y, r * 0.7, s.x, s.y, cRad);
        grad.addColorStop(0, b.coreColor || '#fff8de');
        grad.addColorStop(0.45, b.color);
        grad.addColorStop(0.75, 'rgba(255, 160, 60, 0.25)');
        grad.addColorStop(1, 'rgba(255, 140, 40, 0)');
        ctx.fillStyle = grad;
        ctx.beginPath();
        ctx.arc(s.x, s.y, cRad, 0, Math.PI * 2);
        ctx.fill();

        ctx.fillStyle = b.coreColor || '#fff8de';
        ctx.beginPath();
        ctx.arc(s.x, s.y, r, 0, Math.PI * 2);
        ctx.fill();
      } else if (b.kind === BODY_KIND.BLACK_HOLE) {
        const aRad = b.accretionOuter || r * 2.5;
        const grad = ctx.createRadialGradient(s.x, s.y, r * 0.9, s.x, s.y, aRad);
        grad.addColorStop(0, '#000000');
        grad.addColorStop(0.42, 'rgba(170, 118, 255, 0.85)');
        grad.addColorStop(0.7, 'rgba(255, 175, 95, 0.35)');
        grad.addColorStop(1, 'rgba(80, 40, 140, 0)');
        ctx.fillStyle = grad;
        ctx.beginPath();
        ctx.arc(s.x, s.y, aRad, 0, Math.PI * 2);
        ctx.fill();

        ctx.fillStyle = '#030408';
        ctx.strokeStyle = '#d3b8ff';
        ctx.lineWidth = Math.max(2 * lineW, 1.5);
        ctx.beginPath();
        ctx.arc(s.x, s.y, r, 0, Math.PI * 2);
        ctx.fill();
        ctx.stroke();
      } else if (b.kind === BODY_KIND.STATION) {
        // Retro-technical octagonal orbital dock
        ctx.save();
        ctx.translate(s.x, s.y);
        ctx.fillStyle = '#1b2838';
        ctx.strokeStyle = '#8ecdf7';
        ctx.lineWidth = Math.max(1.5 * lineW, 1.4);
        ctx.beginPath();
        ctx.arc(0, 0, r, 0, Math.PI * 2);
        ctx.fill();
        ctx.stroke();

        // Docking struts & beacon
        ctx.strokeStyle = '#58ccff';
        ctx.beginPath();
        ctx.moveTo(-r * 1.25, 0);
        ctx.lineTo(r * 1.25, 0);
        ctx.moveTo(0, -r * 1.25);
        ctx.lineTo(0, r * 1.25);
        ctx.stroke();
        ctx.restore();
      } else {
        // Planetary atmosphere halo
        if (b.hasAtmosphere) {
          const atmo = ctx.createRadialGradient(s.x, s.y, r * 0.92, s.x, s.y, r * 1.24);
          atmo.addColorStop(0, 'rgba(130, 200, 255, 0.24)');
          atmo.addColorStop(1, 'rgba(130, 200, 255, 0)');
          ctx.fillStyle = atmo;
          ctx.beginPath();
          ctx.arc(s.x, s.y, r * 1.24, 0, Math.PI * 2);
          ctx.fill();
        }

        // Gas giant rings behind/around body
        if (b.hasRings) {
          ctx.save();
          ctx.translate(s.x, s.y);
          ctx.rotate(0.28);
          ctx.strokeStyle = 'rgba(205, 224, 232, 0.34)';
          ctx.lineWidth = r * 0.22;
          ctx.beginPath();
          ctx.ellipse(0, 0, r * 1.85, r * 0.42, 0, 0, Math.PI * 2);
          ctx.stroke();
          ctx.restore();
        }

        // Planet core with subtle star-side lighting gradient
        const toStarLen = Math.max(hypot(s.x, s.y), 1);
        const lx = s.x - (s.x / toStarLen) * r * 0.45;
        const ly = s.y - (s.y / toStarLen) * r * 0.45;
        const pGrad = ctx.createRadialGradient(lx, ly, r * 0.15, s.x, s.y, r * 1.1);
        pGrad.addColorStop(0, b.color);
        pGrad.addColorStop(1, b.secondaryColor || '#1b2633');
        ctx.fillStyle = pGrad;
        ctx.beginPath();
        ctx.arc(s.x, s.y, r, 0, Math.PI * 2);
        ctx.fill();

        ctx.strokeStyle = 'rgba(235, 245, 255, 0.28)';
        ctx.lineWidth = Math.max(1.2 * lineW, 1.1);
        ctx.stroke();

        // Deterministic surface craters/detailing
        if (b.craterSeed && r * camera.zoom > 14) {
          this._drawBodyCraters(ctx, b, s);
        }

        // Surface station pad marker
        if (b.station) {
          const pa = b.station.padAngle;
          const px = s.x + Math.cos(pa) * r;
          const py = s.y + Math.sin(pa) * r;
          ctx.save();
          ctx.translate(px, py);
          ctx.rotate(pa + Math.PI * 0.5);
          ctx.fillStyle = b.station.hasUpgrades ? COLORS.accentGold : COLORS.accentMint;
          const padW = Math.max(14, 10 * lineW);
          const padH = Math.max(4, 3 * lineW);
          ctx.fillRect(-padW * 0.5, -padH * 0.5, padW, padH);
          // Beacon pulse
          const blink = 0.5 + 0.5 * Math.sin(renderTime * 5 + i);
          ctx.fillStyle = `rgba(255, 232, 160, ${blink})`;
          ctx.beginPath();
          ctx.arc(0, -padH * 1.6, Math.max(2.5, 2 * lineW), 0, Math.PI * 2);
          ctx.fill();
          ctx.restore();
        }
      }

      // Label + Mass / Gravity Indicator (visible cleanly without clutter)
      const screenRad = r * camera.zoom;
      const isMoonFar = b.kind === BODY_KIND.MOON && camera.zoom < 0.16 && target?.bodyId !== b.id;
      if (!isMoonFar && (screenRad > 3 || b.kind === BODY_KIND.STAR || b.kind === BODY_KIND.BLACK_HOLE || (prediction?.domNow?.domIndex === i))) {
        const fontSize = Math.max(11 * lineW, 9 * lineW);
        ctx.font = `600 ${fontSize}px ui-monospace, monospace`;
        ctx.textAlign = 'center';
        const gSurf = getBodySurfaceG(b);
        const massLabel = b.kind === BODY_KIND.STATION ? 'DOCK' : `${Math.round(gSurf)}G`;
        const textY = s.y + r + 15 * lineW;
        ctx.fillStyle = 'rgba(231, 238, 246, 0.85)';
        ctx.fillText(b.name, s.x, textY);

        if (camera.zoom > 0.08) {
          ctx.font = `${9.5 * lineW}px ui-monospace, monospace`;
          ctx.fillStyle = 'rgba(142, 165, 188, 0.8)';
          const massBars = '▪'.repeat(b.massTier || 1);
          ctx.fillText(`${massBars} ${massLabel}`, s.x, textY + 12 * lineW);
        }
      }
    }
  }

  _drawBodyCraters(ctx, body, pos) {
    const rng = createRng(body.craterSeed);
    ctx.save();
    ctx.beginPath();
    ctx.arc(pos.x, pos.y, body.radius - 1, 0, Math.PI * 2);
    ctx.clip();
    ctx.fillStyle = 'rgba(12, 18, 28, 0.18)';
    for (let k = 0; k < 5; k++) {
      const a = rng() * Math.PI * 2;
      const dist = rng() * body.radius * 0.72;
      const cr = body.radius * (0.09 + rng() * 0.13);
      ctx.beginPath();
      ctx.arc(pos.x + Math.cos(a) * dist, pos.y + Math.sin(a) * dist, cr, 0, Math.PI * 2);
      ctx.fill();
    }
    ctx.restore();
  }

  _drawGuidanceTrajectories(ctx, system, bodyStates, renderShip, prediction, target, camera, specs) {
    if (!prediction || prediction.primaryPoints.length < 2) return;
    const lineW = 1 / camera.zoom;

    // --- 1. Primary Guidance (Solar Coast Path) ---
    ctx.save();
    ctx.lineCap = 'round';
    ctx.lineJoin = 'round';
    const primAlpha = prediction.hasSecondary ? lerp(0.82, 0.34, this.secondaryBlend) : 0.85;
    ctx.strokeStyle = `rgba(88, 204, 255, ${primAlpha})`;
    ctx.lineWidth = 2.0 * lineW;
    ctx.setLineDash([7 * lineW, 5 * lineW]);
    ctx.beginPath();
    ctx.moveTo(renderShip.x, renderShip.y);
    for (let i = 1; i < prediction.primaryPoints.length; i++) {
      ctx.lineTo(prediction.primaryPoints[i].x, prediction.primaryPoints[i].y);
    }
    ctx.stroke();
    ctx.restore();

    // Primary time ticks
    if (!prediction.hasSecondary || camera.zoom < 0.4) {
      ctx.fillStyle = 'rgba(88, 204, 255, 0.88)';
      ctx.font = `${10 * lineW}px ui-monospace, monospace`;
      ctx.textAlign = 'left';
      for (const tick of prediction.timeTicks) {
        ctx.beginPath();
        ctx.arc(tick.x, tick.y, 2.6 * lineW, 0, Math.PI * 2);
        ctx.fill();
        ctx.fillText(tick.dtLabel, tick.x + 6 * lineW, tick.y + 3 * lineW);
      }
    }

    // --- 2. Closest Approach (CPA) Intercept Marker ---
    if (
      prediction.cpa &&
      prediction.cpa.timeToCpa > 0.35 &&
      (!prediction.impact || prediction.impact.bodyId !== target?.bodyId)
    ) {
      const cpa = prediction.cpa;
      ctx.save();
      ctx.setLineDash([4 * lineW, 4 * lineW]);
      ctx.strokeStyle = COLORS.cpaLine;
      ctx.lineWidth = 1.5 * lineW;
      ctx.beginPath();
      ctx.moveTo(cpa.shipX, cpa.shipY);
      ctx.lineTo(cpa.targetX, cpa.targetY);
      ctx.stroke();
      ctx.restore();

      // Ghost ring where target will be at CPA
      ctx.strokeStyle = COLORS.accentGold;
      ctx.lineWidth = 1.6 * lineW;
      ctx.beginPath();
      ctx.arc(cpa.targetX, cpa.targetY, 10 * lineW, 0, Math.PI * 2);
      ctx.stroke();

      // Ship node at CPA
      ctx.fillStyle = COLORS.accentGold;
      ctx.beginPath();
      ctx.arc(cpa.shipX, cpa.shipY, 3.6 * lineW, 0, Math.PI * 2);
      ctx.fill();

      ctx.font = `600 ${10.5 * lineW}px ui-monospace, monospace`;
      ctx.fillStyle = COLORS.accentGold;
      ctx.textAlign = 'left';
      const cpaLabel = cpa.dist < 15
        ? `INTERCEPT T+${cpa.timeToCpa.toFixed(1)}s`
        : `CPA ${formatDistance(cpa.dist)} · +${cpa.timeToCpa.toFixed(0)}s`;
      ctx.fillText(cpaLabel, cpa.shipX + 8 * lineW, cpa.shipY - 6 * lineW);
    }

    // --- 3. Slingshot Gravity Assist Bonus Callout ---
    if (prediction.slingshotBonus > 16 && prediction.primaryPoints.length > 6) {
      const midPt = prediction.primaryPoints[Math.floor(prediction.primaryPoints.length * 0.45)];
      ctx.fillStyle = COLORS.accentMint;
      ctx.font = `600 ${10.5 * lineW}px ui-monospace, monospace`;
      ctx.textAlign = 'center';
      ctx.fillText(`GRAVITY ASSIST +${prediction.slingshotBonus} m/s`, midPt.x, midPt.y - 14 * lineW);
    }

    // --- 4. Secondary Guidance (Dominant Body Relative) ---
    if (prediction.hasSecondary && prediction.secondaryPoints.length >= 2 && this.secondaryBlend > 0.05) {
      const domPos = bodyStates[prediction.domNow.domIndex];
      ctx.save();
      ctx.globalAlpha = this.secondaryBlend;
      ctx.strokeStyle = COLORS.secondaryPath;
      ctx.lineWidth = 2.2 * lineW;
      ctx.beginPath();
      ctx.moveTo(renderShip.x, renderShip.y);
      for (let i = 1; i < prediction.secondaryPoints.length; i++) {
        const pt = prediction.secondaryPoints[i];
        ctx.lineTo(domPos.x + pt.x, domPos.y + pt.y);
      }
      ctx.stroke();

      // Secondary time ticks
      ctx.fillStyle = COLORS.accentMint;
      ctx.font = `${10 * lineW}px ui-monospace, monospace`;
      ctx.textAlign = 'left';
      for (const tick of prediction.timeTicks.slice(0, 4)) {
        const tx = domPos.x + tick.secX;
        const ty = domPos.y + tick.secY;
        ctx.beginPath();
        ctx.arc(tx, ty, 2.5 * lineW, 0, Math.PI * 2);
        ctx.fill();
        ctx.fillText(tick.dtLabel, tx + 6 * lineW, ty + 3 * lineW);
      }

      // AP / PE Orbital Nodes (when not impacting immediately)
      const st = prediction.secondaryStats;
      if (st) {
        if (st.peNode && st.minAlt > 2 && (!prediction.impact || !prediction.impact.isDomBody)) {
          const px = domPos.x + st.peNode.x;
          const py = domPos.y + st.peNode.y;
          this._drawOrbitalNode(ctx, px, py, `PE ${Math.round(st.minAlt)}m`, COLORS.accentMint, lineW);
        }
        if (st.apNode && !st.isEscaping && st.maxAlt < prediction.domNow.domSoi * 1.4) {
          const ax = domPos.x + st.apNode.x;
          const ay = domPos.y + st.apNode.y;
          this._drawOrbitalNode(ctx, ax, ay, `AP ${Math.round(st.maxAlt)}m`, COLORS.accentCyan, lineW);
        }
      }
      ctx.restore();
    }

    // --- 5. Impact Point & Safety Readout ---
    if (prediction.impact) {
      const imp = prediction.impact;
      const impState = bodyStates[imp.bodyIndex];
      // Show on the actual body's current surface when approaching/secondary, AND on primary end if distant
      const onBodyX = impState.x + imp.relOffsetX;
      const onBodyY = impState.y + imp.relOffsetY;
      const cls = imp.classification;
      const col = cls.status === 'SAFE'
        ? COLORS.accentMint
        : cls.status === 'RISKY'
          ? COLORS.accentAmber
          : COLORS.accentRed;

      const imminent = imp.timeToImpact <= SHIP_BASE.imminentImpactTime && cls.status !== 'SAFE';
      const pulse = imminent ? 1 + 0.28 * Math.sin(performance.now() * 0.014) : 1;

      // Primary future impact point if body moves significantly before impact
      if (hypot(imp.worldX - onBodyX, imp.worldY - onBodyY) > 18) {
        ctx.save();
        ctx.strokeStyle = col;
        ctx.globalAlpha = 0.45;
        ctx.lineWidth = 1.4 * lineW;
        ctx.setLineDash([4 * lineW, 4 * lineW]);
        ctx.beginPath();
        ctx.arc(imp.bodyFutureX, imp.bodyFutureY, system.bodies[imp.bodyIndex].radius, 0, Math.PI * 2);
        ctx.stroke();
        ctx.restore();
      }

      // Surface crosshair directly on the target body
      ctx.save();
      ctx.translate(onBodyX, onBodyY);
      ctx.strokeStyle = col;
      ctx.lineWidth = 2.0 * lineW;
      const cr = 7.5 * lineW * pulse;
      ctx.beginPath();
      ctx.moveTo(-cr, -cr);
      ctx.lineTo(cr, cr);
      ctx.moveTo(cr, -cr);
      ctx.lineTo(-cr, cr);
      ctx.stroke();
      ctx.beginPath();
      ctx.arc(0, 0, cr * 1.15, 0, Math.PI * 2);
      ctx.stroke();

      ctx.font = `700 ${11 * lineW}px ui-monospace, monospace`;
      ctx.fillStyle = col;
      ctx.textAlign = 'left';
      const statusTxt = `${cls.status} ${Math.round(imp.impactSpeed)}m/s · T-${imp.timeToImpact.toFixed(1)}s`;
      ctx.fillText(statusTxt, cr * 1.6, -4 * lineW);

      if (prediction.brakingInfo && cls.status !== 'SAFE') {
        const b = prediction.brakingInfo;
        const brkMsg = b.margin <= 0.6
          ? `BURN NOW (${b.burnTime.toFixed(1)}s)`
          : `BRK ${b.burnTime.toFixed(1)}s · MRG +${b.margin.toFixed(1)}s`;
        ctx.font = `600 ${10 * lineW}px ui-monospace, monospace`;
        ctx.fillStyle = b.urgent ? COLORS.accentRed : COLORS.textPrimary;
        ctx.fillText(brkMsg, cr * 1.6, 10 * lineW);
      }
      ctx.restore();
    }
  }

  _drawOrbitalNode(ctx, x, y, label, color, lineW) {
    ctx.save();
    ctx.translate(x, y);
    ctx.fillStyle = color;
    const s = 4 * lineW;
    ctx.beginPath();
    ctx.moveTo(0, -s);
    ctx.lineTo(s, 0);
    ctx.lineTo(0, s);
    ctx.lineTo(-s, 0);
    ctx.closePath();
    ctx.fill();
    ctx.font = `600 ${10 * lineW}px ui-monospace, monospace`;
    ctx.textAlign = 'left';
    ctx.fillText(label, s + 4 * lineW, 3 * lineW);
    ctx.restore();
  }

  _drawMissionWaypoints(ctx, system, bodyStates, mission, camera) {
    if (!mission || mission.completed) return;
    if ((mission.type === 'flyby' || mission.type === 'hazard_skim') && mission.targetBodyId) {
      const idx = system.bodies.findIndex((b) => b.id === mission.targetBodyId);
      if (idx < 0) return;
      const bs = bodyStates[idx];
      const lineW = 1 / camera.zoom;
      ctx.save();
      ctx.setLineDash([8 * lineW, 6 * lineW]);
      ctx.strokeStyle = mission.type === 'hazard_skim' ? COLORS.accentAmber : COLORS.accentMint;
      ctx.lineWidth = 1.8 * lineW;
      ctx.beginPath();
      ctx.arc(bs.x, bs.y, mission.scanDistance, 0, Math.PI * 2);
      ctx.stroke();
      ctx.restore();
    }
  }

  _drawParticles(ctx) {
    for (const p of this.particles) {
      const alpha = clamp(1 - p.life / p.maxLife, 0, 1);
      ctx.globalAlpha = alpha;
      ctx.fillStyle = p.color;
      ctx.beginPath();
      ctx.arc(p.x, p.y, p.size, 0, Math.PI * 2);
      ctx.fill();
    }
    ctx.globalAlpha = 1;
  }

  /**
   * Draws the ship and all proportional thrusters at their exact physical nozzles.
   * Local coordinates: +X is nose (forward), -X is tail (engine nozzle),
   * -Y is port (left side of ship), +Y is starboard (right side of ship).
   */
  _drawShip(ctx, renderShip, ship, scaleBoost = 1, isInset = false, worldZoom = 1) {
    ctx.save();
    ctx.translate(renderShip.x, renderShip.y);
    ctx.rotate(renderShip.angle);

    // Subtle visual clamp so ship remains readable even at system zoom
    const drawScale = isInset ? 1.55 : clamp(worldZoom * 1.0, 0.45, 1.45) / Math.max(worldZoom, 0.001);
    const s = isInset ? 1.65 : Math.max(1, drawScale * 0.85);
    ctx.scale(s, s);

    // 1. Main Engine Exhaust Flame (proportional to enginePower)
    if (ship.enginePower > 0.01) {
      const len = 8 + ship.enginePower * 24 + (Math.random() - 0.5) * 4 * ship.enginePower;
      const wid = 3.2 + ship.enginePower * 3.4;

      ctx.fillStyle = COLORS.flameOuter;
      ctx.beginPath();
      ctx.moveTo(-10, -wid);
      ctx.lineTo(-10 - len, 0);
      ctx.lineTo(-10, wid);
      ctx.closePath();
      ctx.fill();

      ctx.fillStyle = COLORS.flameCore;
      ctx.beginPath();
      ctx.moveTo(-10, -wid * 0.55);
      ctx.lineTo(-10 - len * 0.65, 0);
      ctx.lineTo(-10, wid * 0.55);
      ctx.closePath();
      ctx.fill();
    }

    // 2. Proportional RCS Thrusters at exact bow/stern port/starboard nozzles
    if (ship.rcsTorqueRatio > 0.04 && ship.rcsNozzleDir !== 0) {
      const rLen = 4 + ship.rcsTorqueRatio * 10;
      const rWid = 1.6 + ship.rcsTorqueRatio * 1.5;
      ctx.fillStyle = COLORS.rcsGas;

      if (ship.rcsNozzleDir < 0) {
        // Turning LEFT (CCW on screen): nose swings -Y, tail swings +Y
        // -> Nose starboard (+Y) vents downward (+Y); Tail port (-Y) vents upward (-Y)
        this._drawRcsPlume(ctx, 7.5, 3.4, 0, 1, rLen, rWid);
        this._drawRcsPlume(ctx, -7.5, -4.6, 0, -1, rLen, rWid);
      } else {
        // Turning RIGHT (CW on screen): nose swings +Y, tail swings -Y
        // -> Nose port (-Y) vents upward (-Y); Tail starboard (+Y) vents downward (+Y)
        this._drawRcsPlume(ctx, 7.5, -3.4, 0, -1, rLen, rWid);
        this._drawRcsPlume(ctx, -7.5, 4.6, 0, 1, rLen, rWid);
      }
    }

    // 3. Landing Struts
    ctx.strokeStyle = '#9db3c7';
    ctx.lineWidth = 1.4;
    ctx.beginPath();
    ctx.moveTo(-5, -5);
    ctx.lineTo(-9.5, -8.5);
    ctx.moveTo(-5, 5);
    ctx.lineTo(-9.5, 8.5);
    ctx.stroke();

    // 4. Main Engine Bell
    ctx.fillStyle = '#4f6275';
    ctx.beginPath();
    ctx.moveTo(-7.5, -3.2);
    ctx.lineTo(-10.5, -4.4);
    ctx.lineTo(-10.5, 4.4);
    ctx.lineTo(-7.5, 3.2);
    ctx.closePath();
    ctx.fill();

    // 5. Hull Body (retro-technical cream-white with slate trim)
    ctx.fillStyle = '#e8eff6';
    ctx.strokeStyle = '#53687e';
    ctx.lineWidth = 1.1;
    ctx.beginPath();
    ctx.moveTo(12, 0);
    ctx.lineTo(4, -4.6);
    ctx.lineTo(-7.5, -4.6);
    ctx.lineTo(-7.5, 4.6);
    ctx.lineTo(4, 4.6);
    ctx.closePath();
    ctx.fill();
    ctx.stroke();

    // Cockpit / Sensor Window & Accent Stripe
    ctx.fillStyle = ship.autopilotOn ? COLORS.accentMint : COLORS.accentCyan;
    ctx.beginPath();
    ctx.arc(3.5, 0, 2.0, 0, Math.PI * 2);
    ctx.fill();

    ctx.fillStyle = COLORS.accentGold;
    ctx.fillRect(-3.5, -4.4, 2.4, 8.8);

    ctx.restore();
  }

  _drawRcsPlume(ctx, nx, ny, dx, dy, len, wid) {
    ctx.beginPath();
    if (dy !== 0) {
      ctx.moveTo(nx - wid, ny);
      ctx.lineTo(nx, ny + dy * len);
      ctx.lineTo(nx + wid, ny);
    } else {
      ctx.moveTo(nx, ny - wid);
      ctx.lineTo(nx + dx * len, ny);
      ctx.lineTo(nx, ny + wid);
    }
    ctx.closePath();
    ctx.fill();
  }

  _drawTargetMarker(ctx, system, bodyStates, renderTime, target, renderShip, ship, camera, uiInsets) {
    const pos = resolveTargetWorldState(system, bodyStates, renderTime, target, renderShip);
    if (!pos) return;

    const dx = pos.x - renderShip.x;
    const dy = pos.y - renderShip.y;
    const dist = Math.max(0, hypot(dx, dy) - (pos.radius || 0));
    const dirX = dx / Math.max(hypot(dx, dy), 1);
    const dirY = dy / Math.max(hypot(dx, dy), 1);
    const relVx = ship.vx - pos.vx;
    const relVy = ship.vy - pos.vy;
    // Closing speed positive when approaching target (-d(dist)/dt)
    const closingSpeed = dot(relVx, relVy, dirX, dirY);
    const closingStr = `${closingSpeed >= 0 ? '+' : ''}${formatSpeed(closingSpeed)} m/s`;
    const distStr = formatDistance(dist);

    const screen = this.worldToScreen(pos.x, pos.y, camera);
    const padLeft = 18;
    const padRight = 18;
    const padTop = (uiInsets?.top || 82) + 12;
    const padBottom = (uiInsets?.bottom || 74) + 14;

    const onScreen =
      screen.x >= padLeft &&
      screen.x <= this.width - padRight &&
      screen.y >= padTop &&
      screen.y <= this.height - padBottom;

    ctx.save();
    if (onScreen) {
      const rPx = Math.max(16, (pos.radius || 14) * camera.zoom + 8);
      ctx.strokeStyle = COLORS.accentGold;
      ctx.lineWidth = 1.6;
      const bLen = Math.min(10, rPx * 0.45);
      // Four corner target brackets
      const drawBracket = (sx, sy) => {
        ctx.beginPath();
        ctx.moveTo(screen.x + sx * rPx, screen.y + sy * (rPx - bLen));
        ctx.lineTo(screen.x + sx * rPx, screen.y + sy * rPx);
        ctx.lineTo(screen.x + sx * (rPx - bLen), screen.y + sy * rPx);
        ctx.stroke();
      };
      drawBracket(-1, -1);
      drawBracket(1, -1);
      drawBracket(-1, 1);
      drawBracket(1, 1);

      ctx.font = '600 11px ui-monospace, monospace';
      ctx.fillStyle = COLORS.accentGold;
      ctx.textAlign = 'center';
      ctx.fillText(`${target.label}`, screen.x, screen.y - rPx - 16);
      ctx.font = '500 10px ui-monospace, monospace';
      ctx.fillStyle = COLORS.textPrimary;
      ctx.fillText(`${distStr} · ${closingStr}`, screen.x, screen.y - rPx - 4);
    } else {
      // Clamp direction chevron cleanly along screen safe margin
      const cx = this.width * 0.5;
      const cy = this.height * 0.5;
      const ang = Math.atan2(screen.y - cy, screen.x - cx);
      const halfW = this.width * 0.5 - 48;
      const safeBottomY = this.height - padBottom - 34;
      const safeTopY = padTop + 22;
      const halfH = Math.max(40, Math.min(cy - safeTopY, safeBottomY - cy));
      const cos = Math.cos(ang);
      const sin = Math.sin(ang);
      const tx = cos !== 0 ? halfW / Math.abs(cos) : Infinity;
      const ty = sin !== 0 ? halfH / Math.abs(sin) : Infinity;
      const tEdge = Math.min(tx, ty);
      const ex = clamp(cx + cos * tEdge, 44, this.width - 44);
      const ey = clamp(cy + sin * tEdge, safeTopY, safeBottomY);

      ctx.save();
      ctx.translate(ex, ey);
      ctx.rotate(ang);
      ctx.fillStyle = COLORS.accentGold;
      ctx.beginPath();
      ctx.moveTo(10, 0);
      ctx.lineTo(-6, -6);
      ctx.lineTo(-3, 0);
      ctx.lineTo(-6, 6);
      ctx.closePath();
      ctx.fill();
      ctx.restore();

      ctx.font = '600 11px ui-monospace, monospace';
      ctx.fillStyle = COLORS.accentGold;
      ctx.textAlign = ex > this.width * 0.65 ? 'right' : ex < this.width * 0.35 ? 'left' : 'center';
      const labelX = ex > this.width * 0.65 ? ex - 14 : ex < this.width * 0.35 ? ex + 14 : ex;
      const labelY = ey > safeBottomY - 40 ? ey - 22 : ey + 18;
      ctx.fillText(`${target.label}`, labelX, labelY);
      ctx.font = '500 10px ui-monospace, monospace';
      ctx.fillStyle = COLORS.textPrimary;
      ctx.fillText(`${distStr} · ${closingStr}`, labelX, labelY + 12);
    }
    ctx.restore();
  }

  /**
   * Close-View Inset PIP when main view is zoomed out far.
   * Shows ship orientation, prograde/retrograde vectors, RCS & main engine flames, and nearby surface.
   */
  _drawCloseInset(ctx, system, bodyStates, ship, renderShip, prediction, camera, uiInsets, alpha) {
    const isNarrow = this.width < 600;
    const size = isNarrow ? 112 : 148;
    const half = size * 0.5;
    const margin = 14;
    const cx = isNarrow ? this.width - half - margin : margin + half;
    const cy = this.height - (uiInsets?.bottom || 74) - half - 14;

    ctx.save();
    ctx.globalAlpha = alpha;

    // Frame backdrop
    ctx.fillStyle = 'rgba(8, 14, 24, 0.9)';
    ctx.strokeStyle = 'rgba(88, 204, 255, 0.55)';
    ctx.lineWidth = 1.6;
    ctx.beginPath();
    ctx.arc(cx, cy, half, 0, Math.PI * 2);
    ctx.fill();
    ctx.stroke();

    // Clip inside circle
    ctx.save();
    ctx.beginPath();
    ctx.arc(cx, cy, half - 2, 0, Math.PI * 2);
    ctx.clip();

    // Draw nearby surface if within ~220u of nearest body
    const dom = prediction?.domNow;
    const nearBody = dom?.nearestBody;
    const nearState = dom?.nearestState;
    const insetZoom = isNarrow ? 0.9 : 1.15;

    if (nearBody && nearState) {
      const alt = hypot(renderShip.x - nearState.x, renderShip.y - nearState.y) - nearBody.radius;
      if (alt < 480) {
        const bx = cx + (nearState.x - renderShip.x) * insetZoom;
        const by = cy + (nearState.y - renderShip.y) * insetZoom;
        const br = nearBody.radius * insetZoom;
        if (hypot(bx - cx, by - cy) - br < half) {
          ctx.fillStyle = nearBody.secondaryColor || '#3b4f64';
          ctx.strokeStyle = nearBody.color || '#8cb4d9';
          ctx.lineWidth = 2;
          ctx.beginPath();
          ctx.arc(bx, by, br, 0, Math.PI * 2);
          ctx.fill();
          ctx.stroke();
        } else {
          // Subtle horizon arc indicator along rim toward nearby surface
          const angToBody = Math.atan2(nearState.y - renderShip.y, nearState.x - renderShip.x);
          ctx.strokeStyle = 'rgba(255, 170, 59, 0.65)';
          ctx.lineWidth = 3;
          ctx.beginPath();
          ctx.arc(cx, cy, half - 6, angToBody - 0.55, angToBody + 0.55);
          ctx.stroke();
        }
      }
    }

    // Heading indicator line
    const hCos = Math.cos(renderShip.angle);
    const hSin = Math.sin(renderShip.angle);
    ctx.strokeStyle = 'rgba(231, 238, 246, 0.35)';
    ctx.lineWidth = 1;
    ctx.beginPath();
    ctx.moveTo(cx + hCos * 18, cy + hSin * 18);
    ctx.lineTo(cx + hCos * (half - 8), cy + hSin * (half - 8));
    ctx.stroke();

    // Direction of travel (Prograde & Retrograde relative to dominant body)
    if (dom) {
      const vxRel = ship.vx - dom.domState.vx;
      const vyRel = ship.vy - dom.domState.vy;
      const spd = hypot(vxRel, vyRel);
      if (spd > 1.5) {
        const pAng = Math.atan2(vyRel, vxRel);
        const px = cx + Math.cos(pAng) * (half - 16);
        const py = cy + Math.sin(pAng) * (half - 16);
        ctx.strokeStyle = COLORS.accentMint;
        ctx.lineWidth = 1.6;
        ctx.beginPath();
        ctx.moveTo(cx, cy);
        ctx.lineTo(px, py);
        ctx.stroke();
        ctx.beginPath();
        ctx.arc(px, py, 4, 0, Math.PI * 2);
        ctx.stroke();

        // Retrograde tick
        const rx = cx - Math.cos(pAng) * (half - 16);
        const ry = cy - Math.sin(pAng) * (half - 16);
        ctx.strokeStyle = COLORS.accentAmber;
        ctx.beginPath();
        ctx.moveTo(rx - 3, ry - 3);
        ctx.lineTo(rx + 3, ry + 3);
        ctx.moveTo(rx + 3, ry - 3);
        ctx.lineTo(rx - 3, ry + 3);
        ctx.stroke();
      }
    }

    // Draw Ship centered in inset with true orientation & thrusters
    this._drawShip(ctx, { x: cx, y: cy, angle: renderShip.angle }, ship, 1, true, 1);

    ctx.restore();

    // Label
    ctx.fillStyle = COLORS.accentCyan;
    ctx.font = '600 9.5px ui-monospace, monospace';
    ctx.textAlign = 'center';
    ctx.fillText('CLOSE VIEW', cx, cy - half - 5);
    ctx.restore();
  }
}

/**
 * Resolves current world coordinates & velocity of any target object.
 */
export function resolveTargetWorldState(system, bodyStates, renderTime, target, shipPos) {
  if (!target) return null;
  if (target.kind === 'body') {
    const idx = system.bodies.findIndex((b) => b.id === target.bodyId);
    if (idx < 0) return null;
    const bs = bodyStates[idx];
    return { x: bs.x, y: bs.y, vx: bs.vx, vy: bs.vy, radius: system.bodies[idx].radius };
  }
  if (target.kind === 'salvage') {
    const sal = system.salvageNodes.find((s) => s.id === target.salvageId);
    if (!sal || sal.collected) return null;
    const ang = sal.phase0 + sal.omega * renderTime;
    const x = Math.cos(ang) * sal.orbitRadius;
    const y = Math.sin(ang) * sal.orbitRadius;
    const spd = sal.orbitRadius * sal.omega;
    return { x, y, vx: -Math.sin(ang) * spd, vy: Math.cos(ang) * spd, radius: 14 };
  }
  if (target.kind === 'sector') {
    // Point outward on the escape horizon in the sector's galactic direction (or current outward dir)
    const ang = target.directionAngle ?? Math.atan2(shipPos.y, shipPos.x);
    return {
      x: Math.cos(ang) * system.escapeRadius,
      y: Math.sin(ang) * system.escapeRadius,
      vx: 0,
      vy: 0,
      radius: 24,
    };
  }
  return null;
}
