import { RNG, clamp, lerp, formatDistance, TAU } from "./util.js";
import { landingClass } from "./physics.js";

const CYAN = "#77e7dc",
  MINT = "#bbf8e7",
  AMBER = "#ffb66e",
  RED = "#ff7378",
  INK = "#071018";

export class Renderer {
  constructor(canvas, game) {
    this.canvas = canvas;
    this.ctx = canvas.getContext("2d");
    this.game = game;
    this.width = 0;
    this.height = 0;
    this.dpr = 1;
    this.coarse = false;
    this.stars = [];
    this.reseed();
  }

  reseed() {
    const rng = new RNG(this.game.seed ^ 0x8821);
    this.stars = Array.from({ length: 240 }, () => ({
      x: rng.next(),
      y: rng.next(),
      a: rng.range(0.13, 0.62),
      r: rng.range(0.35, 1.2),
      depth: rng.range(0.05, 0.6),
    }));
  }

  resize(width, height, dpr, coarse) {
    this.width = width;
    this.height = height;
    this.coarse = coarse;
    this.dpr = Math.min(dpr || 1, 2.5);
    this.canvas.width = Math.round(width * this.dpr);
    this.canvas.height = Math.round(height * this.dpr);
    this.canvas.style.width = `${width}px`;
    this.canvas.style.height = `${height}px`;
  }

  world(point, view = this.game.viewport) {
    return {
      x: this.width * 0.5 + (point.x - view.x) * view.zoom,
      y: this.height * 0.5 - (point.y - view.y) * view.zoom,
    };
  }

  draw() {
    const ctx = this.ctx,
      g = this.game,
      w = this.width,
      h = this.height;
    ctx.setTransform(this.dpr, 0, 0, this.dpr, 0, 0);
    ctx.clearRect(0, 0, w, h);
    this.background();
    this.labelBoxes = [];
    this.drawOrbits();
    if (g.prediction?.samples.length) this.drawPrediction();
    this.drawBodies();
    this.drawTarget();
    this.drawShipAt(
      this.world(g.ship),
      -g.ship.angle,
      Math.max(0.72, Math.min(1.3, g.viewport.zoom)),
      g.ship,
      false,
    );
    this.drawVelocity();
    this.drawImpact();
    this.drawLandingAssist();
    this.drawInset();
    this.drawVignette();
  }

  background() {
    const { ctx, width: w, height: h, game: g } = this;
    const gradient = ctx.createRadialGradient(
      w * 0.58,
      h * 0.4,
      0,
      w * 0.5,
      h * 0.5,
      Math.max(w, h) * 0.8,
    );
    gradient.addColorStop(0, "#10212b");
    gradient.addColorStop(0.5, "#08131d");
    gradient.addColorStop(1, "#040910");
    ctx.fillStyle = gradient;
    ctx.fillRect(0, 0, w, h);
    const driftX = g.camera.x * g.camera.zoom * 0.006,
      driftY = g.camera.y * g.camera.zoom * 0.006;
    for (const s of this.stars) {
      const x = (((s.x * w - driftX * s.depth) % w) + w) % w;
      const y = (((s.y * h + driftY * s.depth) % h) + h) % h;
      ctx.globalAlpha = s.a;
      ctx.fillStyle = s.depth > 0.5 ? "#c9eee8" : "#9fb7c6";
      ctx.fillRect(x, y, s.r, s.r);
    }
    ctx.globalAlpha = 1;
    // Subtle technical reticle: fixed to the screen, never to ship attitude.
    ctx.strokeStyle = "rgba(119,231,220,0.055)";
    ctx.lineWidth = 1;
    ctx.beginPath();
    ctx.moveTo(w / 2 - 15, h / 2);
    ctx.lineTo(w / 2 + 15, h / 2);
    ctx.moveTo(w / 2, h / 2 - 15);
    ctx.lineTo(w / 2, h / 2 + 15);
    ctx.stroke();
  }

  drawOrbits() {
    const { ctx, game: g } = this;
    if (g.viewport.zoom > 2.1 && !g.camera.systemView) return;
    const systems = g.universe.relevantSystems(g.camera, 700);
    ctx.lineWidth = 1;
    for (const system of systems) {
      const states = g.universe.sampleSystem(system, g.time);
      for (const body of system.bodies) {
        if (!body.orbit) continue;
        if (body.kind === "moon" && g.viewport.zoom < 0.55) continue;
        const parent = states.get(body.parentId);
        const o = body.orbit;
        ctx.strokeStyle =
          body.id === g.targetId
            ? "rgba(255,182,110,0.32)"
            : body.kind === "moon"
              ? "rgba(148,184,195,0.13)"
              : "rgba(119,190,198,0.18)";
        ctx.setLineDash(body.kind === "moon" ? [2, 5] : []);
        ctx.beginPath();
        for (let i = 0; i <= 96; i++) {
          const E = (i / 96) * TAU;
          const lx = o.a * (Math.cos(E) - o.e),
            ly = o.a * Math.sqrt(1 - o.e * o.e) * Math.sin(E);
          const co = Math.cos(o.node),
            si = Math.sin(o.node);
          const p = this.world({
            x: parent.x + lx * co - ly * si,
            y: parent.y + lx * si + ly * co,
          });
          i ? ctx.lineTo(p.x, p.y) : ctx.moveTo(p.x, p.y);
        }
        ctx.stroke();
      }
    }
    ctx.setLineDash([]);
  }

  drawPrediction() {
    const { ctx, game: g } = this,
      prediction = g.prediction;
    const samples = prediction.samples;
    const start = this.world(g.ship);
    const primary = samples.map((s) => this.world(s));
    const localState = g.bodyState(prediction.localId);
    const secondary = samples
      .filter((_, i) => i % 2 === 0)
      .map((s) => {
        const ref = g.bodyState(s.localId || prediction.localId);
        return this.world({
          x: ref ? ref.x + (s.rx ?? s.lx) : localState.x + s.lx,
          y: ref ? ref.y + (s.ry ?? s.ly) : localState.y + s.ly,
        });
      });
    ctx.lineCap = "round";
    ctx.lineJoin = "round";
    this.path([start, ...primary], CYAN, 1.6, [], 0.74);
    if (secondary.length > 1)
      this.path(
        [this.world(g.ship), ...secondary],
        "#f6e5ba",
        1.05,
        [4, 5],
        0.65,
      );
    ctx.fillStyle = CYAN;
    ctx.font = '10px "DejaVu Sans Mono", monospace';
    for (const mark of [10, 30, 60]) {
      const s = samples.find((p) => p.time >= mark);
      if (!s) continue;
      const p = this.world(s);
      ctx.globalAlpha = 0.85;
      ctx.beginPath();
      ctx.arc(p.x, p.y, 2.2, 0, TAU);
      ctx.fill();
      if (!this.coarse || mark === 30)
        ctx.fillText(`+${mark}s`, p.x + 7, p.y - 5);
    }
    ctx.globalAlpha = 1;
    if (
      prediction.closest &&
      prediction.closest.distance > (g.targetBody?.radius || 0) + 2
    ) {
      const c = prediction.closest;
      const a = this.world(c),
        b = this.world({ x: c.targetX, y: c.targetY });
      ctx.strokeStyle = "rgba(255,182,110,0.45)";
      ctx.setLineDash([2, 4]);
      ctx.beginPath();
      ctx.moveTo(a.x, a.y);
      ctx.lineTo(b.x, b.y);
      ctx.stroke();
      ctx.setLineDash([]);
      ctx.strokeStyle = AMBER;
      ctx.strokeRect(a.x - 4, a.y - 4, 8, 8);
    }
  }

  path(points, color, width, dash, alpha) {
    if (points.length < 2) return;
    const ctx = this.ctx;
    ctx.globalAlpha = alpha;
    ctx.strokeStyle = color;
    ctx.lineWidth = width;
    ctx.setLineDash(dash);
    ctx.beginPath();
    ctx.moveTo(points[0].x, points[0].y);
    for (let i = 1; i < points.length; i++)
      ctx.lineTo(points[i].x, points[i].y);
    ctx.stroke();
    ctx.setLineDash([]);
    ctx.globalAlpha = 1;
  }

  drawBodies() {
    const { game: g } = this;
    const systems = g.universe.relevantSystems(g.camera, 800);
    for (const system of systems) {
      const states = g.universe.sampleSystem(system, g.time);
      for (const body of system.bodies)
        this.drawBody(body, states.get(body.id));
    }
  }

  drawBody(body, state) {
    const { ctx, game: g } = this,
      p = this.world(state),
      r = Math.max(0.7, body.radius * g.viewport.zoom);
    if (
      p.x + r < -100 ||
      p.x - r > this.width + 100 ||
      p.y + r < -100 ||
      p.y - r > this.height + 100
    )
      return;
    ctx.save();
    ctx.translate(p.x, p.y);
    if (body.kind === "star") {
      const glow = ctx.createRadialGradient(
        0,
        0,
        r * 0.1,
        0,
        0,
        r * (body.heatRadius + 0.6),
      );
      glow.addColorStop(0, body.color);
      glow.addColorStop(Math.min(0.6, 1 / body.heatRadius), `${body.color}55`);
      glow.addColorStop(1, "rgba(255,150,80,0)");
      ctx.fillStyle = glow;
      ctx.beginPath();
      ctx.arc(0, 0, r * (body.heatRadius + 0.6), 0, TAU);
      ctx.fill();
      ctx.fillStyle = body.color;
      ctx.shadowColor = body.color;
      ctx.shadowBlur = 24;
      ctx.beginPath();
      ctx.arc(0, 0, r, 0, TAU);
      ctx.fill();
      ctx.shadowBlur = 0;
      ctx.strokeStyle = "rgba(255,255,255,0.45)";
      ctx.lineWidth = Math.max(1, r * 0.025);
      ctx.beginPath();
      ctx.arc(0, 0, r * 0.82, 0, TAU);
      ctx.stroke();
    } else {
      if (body.ring) this.drawRing(body, r);
      const palette = body.palette;
      const grad = ctx.createRadialGradient(
        -r * 0.35,
        -r * 0.35,
        r * 0.05,
        0,
        0,
        r * 1.15,
      );
      grad.addColorStop(0, palette[0]);
      grad.addColorStop(0.58, palette[1]);
      grad.addColorStop(1, palette[2]);
      ctx.fillStyle = grad;
      ctx.beginPath();
      ctx.arc(0, 0, r, 0, TAU);
      ctx.fill();
      if (r > 5) {
        ctx.save();
        ctx.beginPath();
        ctx.arc(0, 0, r * 0.98, 0, TAU);
        ctx.clip();
        ctx.rotate(-body.spin * g.time);
        ctx.globalAlpha = 0.18;
        ctx.strokeStyle = palette[0];
        ctx.lineWidth = Math.max(1, r * 0.12);
        for (let i = -2; i <= 2; i++) {
          ctx.beginPath();
          ctx.arc(
            r * 0.15,
            r * (i * 0.38),
            r * (0.64 + Math.abs(i) * 0.1),
            0.2,
            2.95,
          );
          ctx.stroke();
        }
        ctx.globalAlpha = 0.24;
        ctx.fillStyle = "#06121c";
        ctx.beginPath();
        ctx.arc(r * 0.65, 0, r * 0.92, -Math.PI / 2, Math.PI / 2);
        ctx.fill();
        ctx.restore();
      }
      ctx.strokeStyle =
        body.id === g.targetId ? AMBER : "rgba(195,233,228,0.28)";
      ctx.lineWidth = body.id === g.targetId ? 1.2 : 0.7;
      ctx.beginPath();
      ctx.arc(0, 0, r, 0, TAU);
      ctx.stroke();
      const scanMission =
        g.mission?.type === "SURVEY" && g.targetId === body.id;
      if (scanMission) {
        const scanR =
          (body.radius + Math.max(14, body.radius * 0.6)) * g.viewport.zoom;
        ctx.strokeStyle = "rgba(119,231,220,0.40)";
        ctx.setLineDash([3, 6]);
        ctx.beginPath();
        ctx.arc(0, 0, scanR, 0, TAU);
        ctx.stroke();
        ctx.setLineDash([]);
      }
      if (g.ship.landed === body.id && r > 3) this.drawPad(body, r);
    }
    ctx.restore();
    if (
      (r > 6 && g.viewport.zoom < 2.6) ||
      body.id === g.targetId ||
      body.kind === "star"
    ) {
      const name = body.id === g.targetId ? body.name.toUpperCase() : body.name;
      this.label(
        `${name}  ·  M ${this.mass(body.mu)}`,
        p.x + r + 7,
        p.y - r - 5,
        body.id === g.targetId ? AMBER : "#92a9b4",
        10,
      );
    }
  }

  drawRing(body, r) {
    const ctx = this.ctx,
      scale = this.game.viewport.zoom;
    ctx.strokeStyle = "rgba(200,187,159,0.22)";
    ctx.lineWidth = Math.max(
      1,
      (body.ring.outer - body.ring.inner) * scale * 0.22,
    );
    ctx.beginPath();
    ctx.arc(0, 0, (body.ring.inner + body.ring.outer) * 0.5 * scale, 0, TAU);
    ctx.stroke();
    ctx.strokeStyle = "rgba(226,205,170,0.38)";
    ctx.lineWidth = 0.7;
    for (const rr of [body.ring.inner, body.ring.outer]) {
      ctx.beginPath();
      ctx.arc(0, 0, rr * scale, 0, TAU);
      ctx.stroke();
    }
  }

  drawPad(body, r) {
    const ctx = this.ctx,
      a = this.game.ship.groundAngle + body.spin * this.game.time;
    ctx.save();
    ctx.rotate(-a);
    ctx.strokeStyle = "#c9f5de";
    ctx.lineWidth = 2;
    ctx.beginPath();
    ctx.moveTo(r + 2, -4);
    ctx.lineTo(r + 2, 4);
    ctx.stroke();
    ctx.fillStyle = AMBER;
    ctx.fillRect(r + 3, -1, 2, 2);
    ctx.restore();
  }

  mass(mu) {
    return mu >= 10000
      ? `${(mu / 1000).toFixed(0)}k`
      : mu >= 1000
        ? `${(mu / 1000).toFixed(1)}k`
        : mu.toFixed(0);
  }

  drawTarget() {
    const { ctx, game: g } = this,
      body = g.targetBody,
      state = g.targetState();
    if (!body || !state) return;
    const raw = this.world(state),
      margin = this.coarse ? 27 : 38;
    const onScreen =
      raw.x > margin &&
      raw.x < this.width - margin &&
      raw.y > 70 &&
      raw.y < this.height - (this.coarse ? 205 : 90);
    const targetState = state,
      dx = g.ship.x - targetState.x,
      dy = g.ship.y - targetState.y;
    const d = Math.hypot(dx, dy),
      approach =
        d > 0
          ? -(
              (g.ship.vx - targetState.vx) * dx +
              (g.ship.vy - targetState.vy) * dy
            ) / d
          : 0;
    if (onScreen) {
      const r = Math.max(16, body.radius * g.viewport.zoom + 18),
        x = raw.x,
        y = raw.y;
      ctx.strokeStyle = AMBER;
      ctx.lineWidth = 1;
      const q = Math.min(7, r * 0.4);
      ctx.beginPath();
      ctx.moveTo(x - r, y - r + q);
      ctx.lineTo(x - r, y - r);
      ctx.lineTo(x - r + q, y - r);
      ctx.moveTo(x + r - q, y - r);
      ctx.lineTo(x + r, y - r);
      ctx.lineTo(x + r, y - r + q);
      ctx.moveTo(x - r, y + r - q);
      ctx.lineTo(x - r, y + r);
      ctx.lineTo(x - r + q, y + r);
      ctx.moveTo(x + r - q, y + r);
      ctx.lineTo(x + r, y + r);
      ctx.lineTo(x + r, y + r - q);
      ctx.stroke();
      const textY = Math.min(
        this.height - (this.coarse ? 220 : 100),
        y + r + 18,
      );
      this.label(
        `${formatDistance(Math.max(0, d - body.radius))}  ·  ${approach >= 0 ? "−" : "+"}${Math.abs(approach).toFixed(1)} km/s`,
        x,
        textY,
        AMBER,
        10,
        "center",
      );
    } else this.edgeTarget(raw, body, d, approach);
  }

  edgeTarget(raw, body, d, approach) {
    const { ctx, width: w, height: h } = this;
    const cx = w / 2,
      cy = h / 2,
      dx = raw.x - cx,
      dy = raw.y - cy;
    const top = this.coarse ? 175 : 85,
      bottom = this.coarse ? 205 : 95,
      side = this.coarse ? 24 : 45;
    const scale = Math.min(
      (w / 2 - side) / Math.max(1, Math.abs(dx)),
      (h - top - bottom) / 2 / Math.max(1, Math.abs(dy)),
      1,
    );
    const x = cx + dx * scale,
      y = cy + dy * scale,
      a = Math.atan2(dy, dx);
    ctx.save();
    ctx.translate(x, y);
    ctx.rotate(a);
    ctx.fillStyle = AMBER;
    ctx.beginPath();
    ctx.moveTo(12, 0);
    ctx.lineTo(-5, -7);
    ctx.lineTo(-2, 0);
    ctx.lineTo(-5, 7);
    ctx.closePath();
    ctx.fill();
    ctx.restore();
    const label = `${body.name.toUpperCase()} ${formatDistance(d)}\n${approach >= 0 ? "CLOSING" : "OPENING"} ${Math.abs(approach).toFixed(1)}`;
    const lx = clamp(x - 60, 8, w - 128),
      ly = clamp(y + (y < h / 2 ? 18 : -31), 80, h - 210);
    this.label(label, lx, ly, AMBER, 9);
  }

  drawShipAt(p, rotation, scale, ship, inset) {
    const ctx = this.ctx,
      size = inset ? 1.2 : scale;
    ctx.save();
    ctx.translate(p.x, p.y);
    ctx.rotate(rotation);
    ctx.scale(size, size);
    if (ship.power > 0.01) {
      const len =
        10 + ship.power * 22 + Math.sin(this.game.elapsedReal * 43) * 2;
      const grad = ctx.createLinearGradient(-8, 0, -8 - len, 0);
      grad.addColorStop(0, "#e8fff4");
      grad.addColorStop(0.3, "#ffce7c");
      grad.addColorStop(1, "rgba(255,127,75,0)");
      ctx.fillStyle = grad;
      ctx.beginPath();
      ctx.moveTo(-7, -2.4);
      ctx.lineTo(-8 - len, 0);
      ctx.lineTo(-7, 2.4);
      ctx.closePath();
      ctx.fill();
    }
    if (Math.abs(ship.rcsPower) > 0.03) {
      const s = Math.sign(ship.rcs || ship.rcsPower),
        l = 3 + 6 * ship.rcsPower;
      ctx.strokeStyle = "#aaf7e6";
      ctx.lineWidth = 1.3;
      ctx.beginPath();
      ctx.moveTo(4, 3 * s);
      ctx.lineTo(4, (3 + l) * s);
      ctx.moveTo(-5, -3 * s);
      ctx.lineTo(-5, -(3 + l) * s);
      ctx.stroke();
    }
    ctx.fillStyle = "#e7eee5";
    ctx.strokeStyle = "#0b1820";
    ctx.lineWidth = 0.7;
    ctx.beginPath();
    ctx.moveTo(9, 0);
    ctx.lineTo(2.5, -3.5);
    ctx.lineTo(-6, -3);
    ctx.lineTo(-8, -1.6);
    ctx.lineTo(-8, 1.6);
    ctx.lineTo(-6, 3);
    ctx.lineTo(2.5, 3.5);
    ctx.closePath();
    ctx.fill();
    ctx.stroke();
    ctx.fillStyle = "#f1a563";
    ctx.beginPath();
    ctx.moveTo(0, -3.3);
    ctx.lineTo(-4, -7);
    ctx.lineTo(-7, -6.5);
    ctx.lineTo(-5.5, -2.5);
    ctx.moveTo(0, 3.3);
    ctx.lineTo(-4, 7);
    ctx.lineTo(-7, 6.5);
    ctx.lineTo(-5.5, 2.5);
    ctx.fill();
    ctx.fillStyle = "#163743";
    ctx.beginPath();
    ctx.arc(2.5, 0, 1.65, 0, TAU);
    ctx.fill();
    ctx.fillStyle = "#ffbc70";
    ctx.fillRect(-7.5, -2, 2, 4);
    ctx.restore();
    if (!inset) {
      ctx.strokeStyle = "rgba(237,255,247,0.5)";
      ctx.lineWidth = 1;
      ctx.beginPath();
      ctx.arc(p.x, p.y, 12, 0, TAU);
      ctx.stroke();
      ctx.fillStyle = "#e6f5ed";
      ctx.beginPath();
      ctx.arc(p.x, p.y, 1.5, 0, TAU);
      ctx.fill();
    }
  }

  drawVelocity() {
    const { ctx, game: g } = this,
      ref = g.gravity?.strongest?.state;
    if (!ref) return;
    const vx = g.ship.vx - ref.vx,
      vy = g.ship.vy - ref.vy,
      speed = Math.hypot(vx, vy);
    if (speed < 0.2) return;
    const p = this.world(g.ship),
      x = p.x + (vx / speed) * 24,
      y = p.y - (vy / speed) * 24;
    ctx.strokeStyle = "rgba(119,231,220,0.75)";
    ctx.lineWidth = 1;
    ctx.beginPath();
    ctx.moveTo(p.x + (vx / speed) * 14, p.y - (vy / speed) * 14);
    ctx.lineTo(x, y);
    ctx.stroke();
    ctx.fillStyle = CYAN;
    ctx.beginPath();
    ctx.arc(x, y, 2, 0, TAU);
    ctx.fill();
  }

  drawImpact() {
    const { ctx, game: g } = this,
      impact = g.prediction?.impact;
    if (!impact) return;
    const remaining = impact.duration - g.time;
    const current = g.bodyState(impact.body.id);
    if (!current) return;
    const a = impact.normal - impact.body.spin * (impact.duration - g.time);
    const point = {
      x: current.x + Math.cos(a) * impact.body.radius,
      y: current.y + Math.sin(a) * impact.body.radius,
    };
    const p = this.world(point),
      category = landingClass(
        { ...impact, upright: Math.cos(g.ship.angle - a) },
        g.safeLanding,
      );
    const color =
      category === "safe" ? CYAN : category === "risky" ? AMBER : RED;
    ctx.strokeStyle = color;
    ctx.lineWidth = category !== "safe" && remaining < 12 ? 2 : 1;
    ctx.beginPath();
    ctx.moveTo(p.x - 6, p.y - 6);
    ctx.lineTo(p.x + 6, p.y + 6);
    ctx.moveTo(p.x + 6, p.y - 6);
    ctx.lineTo(p.x - 6, p.y + 6);
    ctx.stroke();
    if (p.x > 20 && p.x < this.width - 20 && p.y > 70 && p.y < this.height - 80)
      this.label(
        `${category.toUpperCase()} · ${remaining.toFixed(1)}s · ${impact.speed.toFixed(1)} km/s`,
        p.x + 12,
        p.y - 10,
        color,
        10,
      );
  }

  drawLandingAssist() {
    const { ctx, game: g } = this,
      hint = g.ship.touchdownHint;
    if (!hint || !g.ship.safeApproach) return;
    const category = landingClass(
      { speed: hint.speed, normalSpeed: hint.speed, upright: hint.upright },
      g.safeLanding,
    );
    const color =
      category === "safe" ? CYAN : category === "risky" ? AMBER : RED;
    const p = this.world(g.ship),
      x = Math.min(this.width - (this.coarse ? 168 : 210), p.x + 28),
      y = p.y + 28;
    this.label(
      `${category === "safe" ? "SAFE TO LAND" : category === "risky" ? "ROUGH APPROACH" : "TOO FAST / ATTITUDE"}\nREL ${hint.speed.toFixed(1)} km/s · UPRIGHT ${Math.round((Math.acos(clamp(hint.upright, -1, 1)) * 180) / Math.PI)}°`,
      x,
      y,
      color,
      this.coarse ? 9 : 11,
    );
  }

  drawInset() {
    const { ctx, game: g } = this;
    if (
      g.viewport.zoom >= 1.25 ||
      (g.camera.systemView && g.viewport.zoom > 0.9)
    )
      return;
    const r = this.coarse ? 43 : 59,
      x = this.width - r - (this.coarse ? 12 : 24),
      y = this.coarse ? Math.min(this.height * 0.49, 380) : r + 304;
    ctx.fillStyle = "rgba(6,16,24,0.90)";
    ctx.strokeStyle = "rgba(130,204,200,0.28)";
    ctx.lineWidth = 1;
    ctx.beginPath();
    ctx.arc(x, y, r, 0, TAU);
    ctx.fill();
    ctx.stroke();
    ctx.save();
    ctx.beginPath();
    ctx.arc(x, y, r - 3, 0, TAU);
    ctx.clip();
    const near = g.gravity?.nearest;
    if (near && near.altitude < 65) {
      const dx = g.ship.x - near.state.x,
        dy = g.ship.y - near.state.y,
        d = Math.hypot(dx, dy) || 1;
      const nx = dx / d,
        ny = -dy / d;
      const sx = x - nx * Math.min(r + 25, 17 + near.altitude * 1.1),
        sy = y - ny * Math.min(r + 25, 17 + near.altitude * 1.1);
      ctx.strokeStyle = "#5d8b84";
      ctx.lineWidth = 5;
      ctx.beginPath();
      ctx.moveTo(sx + ny * r, sy - nx * r);
      ctx.lineTo(sx - ny * r, sy + nx * r);
      ctx.stroke();
    }
    this.drawShipAt({ x, y }, -g.ship.angle, 1.55, g.ship, true);
    const ref = g.gravity?.strongest?.state || { vx: 0, vy: 0 };
    const vx = g.ship.vx - ref.vx,
      vy = g.ship.vy - ref.vy,
      speed = Math.hypot(vx, vy);
    if (speed > 0.15) {
      ctx.strokeStyle = CYAN;
      ctx.beginPath();
      ctx.moveTo(x, y);
      ctx.lineTo(x + (vx / speed) * (r - 9), y - (vy / speed) * (r - 9));
      ctx.stroke();
    }
    ctx.restore();
    this.label("ATTITUDE / LOCAL", x, y + r + 14, "#8faab0", 9, "center");
  }

  label(text, x, y, color, size = 10, align = "left", avoid = true) {
    const ctx = this.ctx,
      lines = String(text).split("\n");
    ctx.font = `${size}px "DejaVu Sans Mono", monospace`;
    ctx.textAlign = align;
    ctx.fillStyle = color;
    const width = Math.max(...lines.map((line) => ctx.measureText(line).width)),
      height = lines.length * (size + 4);
    const left =
      x - (align === "center" ? width / 2 : align === "right" ? width : 0);
    if (avoid && this.labelBoxes) {
      for (let n = 0; n < 3; n++) {
        const hit = this.labelBoxes.find(
          (box) =>
            left < box.right + 4 &&
            left + width + 4 > box.left &&
            y - size < box.bottom + 4 &&
            y - size + height + 4 > box.top,
        );
        if (!hit) break;
        y = hit.bottom + size + 7;
      }
      this.labelBoxes.push({
        left,
        right: left + width,
        top: y - size,
        bottom: y - size + height,
      });
    }
    lines.forEach((line, i) => ctx.fillText(line, x, y + i * (size + 4)));
    ctx.textAlign = "left";
  }

  drawVignette() {
    const { ctx, width: w, height: h, game: g } = this;
    if (g.ship.heat > 0.03) {
      const heat = ctx.createRadialGradient(
        w / 2,
        h / 2,
        Math.min(w, h) * 0.25,
        w / 2,
        h / 2,
        Math.max(w, h) * 0.65,
      );
      heat.addColorStop(0, "rgba(255,80,40,0)");
      heat.addColorStop(1, `rgba(255,75,40,${g.ship.heat * 0.32})`);
      ctx.fillStyle = heat;
      ctx.fillRect(0, 0, w, h);
    }
    if (performance.now() / 1000 - g.lastDamage < 0.28) {
      ctx.fillStyle = "rgba(255,70,75,0.10)";
      ctx.fillRect(0, 0, w, h);
    }
  }
}
