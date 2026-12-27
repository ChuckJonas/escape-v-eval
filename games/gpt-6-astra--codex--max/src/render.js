import { random, TAU } from "./universe.js";
import { clamp, wrap } from "./physics.js";

const C = {
  cream: "#e4e7d8",
  muted: "#8aa095",
  green: "#a5bba6",
  orange: "#ed9a72",
  line: "#8aab9730",
};
export const distanceText = (d) =>
  d >= 1000
    ? (d / 1000).toFixed(d < 10000 ? 2 : 1) + " km"
    : Math.max(0, Math.round(d)) + " m";

export class Renderer {
  constructor(game) {
    this.g = game;
    this.canvas = game.canvas;
    this.ctx = this.canvas.getContext("2d");
    this.scope = document.querySelector("#attitude");
    this.sc = this.scope.getContext("2d");
    const r = random(9813);
    this.stars = Array.from({ length: 750 }, () => ({
      x: r(),
      y: r(),
      s: r(),
      a: r(),
      warm: r() > 0.84,
    }));
    this.planetTextures = new Map();
    this.camera = { x: game.ship.x, y: game.ship.y, scale: 1 };
    this.reset = true;
    this.resize();
    window.addEventListener("resize", () => this.resize());
  }
  resize() {
    this.w = innerWidth;
    this.h = innerHeight;
    this.mobile = this.w <= 700;
    this.dpr = Math.min(devicePixelRatio || 1, this.mobile ? 3 : 2);
    this.canvas.width = Math.round(this.w * this.dpr);
    this.canvas.height = Math.round(this.h * this.dpr);
    this.ctx.setTransform(this.dpr, 0, 0, this.dpr, 0, 0);
    this.reset = true;
  }
  resetCamera() {
    this.reset = true;
  }
  project(x, y) {
    return {
      x: (x - this.camera.x) * this.camera.scale + this.anchor.x,
      y: (y - this.camera.y) * this.camera.scale + this.anchor.y,
    };
  }
  cameraUpdate(dt) {
    const g = this.g,
      s = g.ship,
      ref = g.ref,
      b = ref.nearest,
      p = g.universe.state(g.target, g.time),
      impact = g.prediction.impact;
    this.anchor = { x: this.w * 0.49, y: this.h * (this.mobile ? 0.56 : 0.51) };
    let x = s.x + (p.x - s.x) * 0.45,
      y = s.y + (p.y - s.y) * 0.45;
    const aw = this.mobile ? this.w - 70 : this.w - 560,
      ah = this.mobile ? this.h * 0.34 : this.h - 330;
    let scale = Math.min(
      aw / (Math.abs(p.x - s.x) + 250),
      ah / (Math.abs(p.y - s.y) + 220),
      2.3,
    );
    const closingNear = ref.altitude < 95 && ref.radialSpeed < 8;
    if (
      s.landed ||
      closingNear ||
      (impact && impact.time - (g.time - g.predictionAt) < 7)
    ) {
      const near =
        impact && impact.time - (g.time - g.predictionAt) < 7
          ? g.universe.state(impact.body, g.time)
          : b;
      const dx = s.x - near.x,
        dy = s.y - near.y,
        d = Math.hypot(dx, dy) || 1;
      x = s.x - (dx / d) * 55;
      y = s.y - (dy / d) * 55;
      const size = near.body.radius * 2 + 110;
      scale = Math.min(
        (this.w * (this.mobile ? 0.82 : 0.66)) / size,
        (this.h * (this.mobile ? 0.37 : 0.66)) / size,
        3,
      );
    }
    let targetScale = scale * g.playerZoom;
    if (g.zoomManual) {
      x = s.x + (x - s.x) * Math.min(1, 1 / g.playerZoom);
      y = s.y + (y - s.y) * Math.min(1, 1 / g.playerZoom);
    }
    if (g.input.view) {
      const sys = g.system,
        extent = Math.max(
          sys.radius,
          Math.hypot(s.x - sys.x, s.y - sys.y) + 200,
        );
      x = sys.x;
      y = sys.y;
      targetScale = Math.min(
        (this.w - 65) / (extent * 2.1),
        (this.h * (this.mobile ? 0.49 : 0.73)) / (extent * 2.1),
      );
    }
    targetScale = clamp(targetScale, 0.012, 6);
    const k = this.reset ? 1 : 1 - Math.exp(-dt * 3.5);
    this.camera.x += (x - this.camera.x) * k;
    this.camera.y += (y - this.camera.y) * k;
    this.camera.scale += (targetScale - this.camera.scale) * k;
    // The camera never sacrifices the ship to keep the destination visible.
    const shipScreen = this.project(s.x, s.y),
      marginX = this.mobile ? 48 : 290,
      top = this.mobile ? 370 : 190,
      bottom = this.h - (this.mobile ? 310 : 220);
    const safeTop = Math.min(top, this.h * 0.49),
      safeBottom = Math.max(bottom, this.h * 0.54);
    if (shipScreen.x < marginX)
      this.camera.x += (shipScreen.x - marginX) / this.camera.scale;
    if (shipScreen.x > this.w - marginX)
      this.camera.x += (shipScreen.x - (this.w - marginX)) / this.camera.scale;
    if (shipScreen.y < safeTop)
      this.camera.y += (shipScreen.y - safeTop) / this.camera.scale;
    if (shipScreen.y > safeBottom)
      this.camera.y += (shipScreen.y - safeBottom) / this.camera.scale;
    this.reset = false;
  }
  draw(dt) {
    this.cameraUpdate(dt);
    const c = this.ctx;
    c.setTransform(this.dpr, 0, 0, this.dpr, 0, 0);
    c.clearRect(0, 0, this.w, this.h);
    this.background();
    this.orbits();
    this.paths();
    const visible = this.g.states.filter((p) => {
      const q = this.project(p.x, p.y),
        r = p.body.radius * this.camera.scale * 2.1;
      return (
        q.x > -r - 120 &&
        q.x < this.w + r + 120 &&
        q.y > -r - 80 &&
        q.y < this.h + r + 80
      );
    });
    for (const p of visible) this.body(p);
    this.impact();
    this.target();
    this.drawShip();
    this.drawScope();
    this.chartCorners();
    if (this.g.modal === "map") this.drawMap();
  }
  background() {
    const c = this.ctx,
      w = this.w,
      h = this.h;
    c.fillStyle = "#0b1519";
    c.fillRect(0, 0, w, h);
    const neb = c.createRadialGradient(
      w * 0.5,
      h * 0.49,
      20,
      w * 0.5,
      h * 0.49,
      w * 0.55,
    );
    neb.addColorStop(0, "#18313144");
    neb.addColorStop(0.6, "#152a2b22");
    neb.addColorStop(1, "#0b141700");
    c.fillStyle = neb;
    c.fillRect(0, 0, w, h);
    c.strokeStyle = "#8aab9708";
    c.lineWidth = 1;
    const gap = 85,
      ox = (((this.camera.x * this.camera.scale * 0.06) % gap) + gap) % gap,
      oy = (((this.camera.y * this.camera.scale * 0.06) % gap) + gap) % gap;
    c.beginPath();
    for (let x = -ox; x < w; x += gap) {
      c.moveTo(x, 0);
      c.lineTo(x, h);
    }
    for (let y = -oy; y < h; y += gap) {
      c.moveTo(0, y);
      c.lineTo(w, y);
    }
    c.stroke();
    const n = this.mobile ? 300 : 750;
    for (let i = 0; i < n; i++) {
      const s = this.stars[i],
        x = (((s.x * w - this.camera.x * 0.014 * (0.25 + s.s)) % w) + w) % w,
        y = (((s.y * h - this.camera.y * 0.014 * (0.25 + s.s)) % h) + h) % h;
      c.globalAlpha = 0.18 + s.a * 0.45;
      c.fillStyle = s.warm ? "#cbb48b" : "#acc4b9";
      const size = s.s > 0.96 ? 1.5 : s.s > 0.65 ? 1 : 0.65;
      c.fillRect(x, y, size, size);
      if (s.s > 0.985) {
        c.globalAlpha = 0.13;
        c.fillRect(x - 3, y + 0.4, 7, 0.6);
        c.fillRect(x + 0.4, y - 3, 0.6, 7);
      }
    }
    c.globalAlpha = 1;
  }
  orbits() {
    const c = this.ctx,
      scale = this.camera.scale;
    for (const b of this.g.universe.active) {
      if (!b.parent) continue;
      const p = this.g.universe.state(b.parent, this.g.time),
        q = this.project(p.x, p.y),
        r = b.orbit * scale;
      if (r > Math.max(this.w, this.h) * 4) continue;
      c.beginPath();
      c.arc(q.x, q.y, r, 0, TAU);
      c.strokeStyle = b.kind === "moon" ? "#839e8c24" : "#839e8c1c";
      c.lineWidth = 1;
      c.setLineDash(b.kind === "moon" ? [2, 6] : []);
      c.stroke();
      c.setLineDash([]);
      if (r > 130 && r < 2000) {
        const a = b.phase + this.g.time * b.omega + 0.18;
        c.strokeStyle = "#9bb19f55";
        c.beginPath();
        c.arc(q.x, q.y, r, a, a + 0.04);
        c.stroke();
      }
    }
  }
  makeTexture(b) {
    const size = 512,
      canvas = document.createElement("canvas");
    canvas.width = size;
    canvas.height = size;
    const c = canvas.getContext("2d"),
      r = 248,
      cx = 256,
      cy = 256,
      rng = random(b.seed);
    c.save();
    c.beginPath();
    c.arc(cx, cy, r, 0, TAU);
    c.clip();
    c.fillStyle = b.color;
    c.fillRect(0, 0, size, size);
    // Wide quiet geological bands, with a fine stippled grain.
    for (let k = 0; k < 14; k++) {
      c.beginPath();
      const y = 30 + k * 34,
        amplitude = 8 + rng() * 25;
      c.moveTo(-20, y);
      for (let x = -20; x <= 540; x += 10)
        c.lineTo(
          x,
          y +
            Math.sin(x * 0.015 + k * 0.8) * amplitude +
            Math.cos(x * 0.032 + k) * 5,
        );
      for (let x = 540; x >= -20; x -= 10)
        c.lineTo(x, y + 16 + Math.sin(x * 0.015 + k * 0.8 + 1) * amplitude);
      c.closePath();
      c.fillStyle =
        k % 3 === 0 ? b.dark + "50" : k % 2 === 0 ? "#dfd9b51c" : "#223b3625";
      c.fill();
    }
    for (let i = 0; i < (b.kind === "moon" ? 45 : 24); i++) {
      const a = rng() * TAU,
        dist = Math.sqrt(rng()) * r * 0.96,
        x = cx + Math.cos(a) * dist,
        y = cy + Math.sin(a) * dist,
        rad = 5 + rng() * 23;
      c.beginPath();
      c.ellipse(x, y, rad, rad * 0.75, -0.5, 0, TAU);
      c.fillStyle = b.dark + "30";
      c.fill();
      c.strokeStyle = "#e3e0bc22";
      c.lineWidth = 1;
      c.stroke();
      c.beginPath();
      c.ellipse(x + 2, y + 2, rad * 0.7, rad * 0.53, -0.5, 0, TAU);
      c.strokeStyle = b.dark + "55";
      c.stroke();
    }
    for (let i = 0; i < 12000; i++) {
      const x = rng() * size,
        y = rng() * size;
      c.fillStyle = i % 2 ? "#18252415" : "#e8efca16";
      c.fillRect(x, y, rng() * 1.4 + 1, 1);
    }
    const shade = c.createRadialGradient(160, 110, 20, 210, 230, 330);
    shade.addColorStop(0, "#e9e6bf18");
    shade.addColorStop(0.55, "#13202022");
    shade.addColorStop(0.9, "#08161abb");
    shade.addColorStop(1, "#071319ee");
    c.fillStyle = shade;
    c.fillRect(0, 0, size, size);
    c.restore();
    this.planetTextures.set(b.id, canvas);
    return canvas;
  }
  body(p) {
    const c = this.ctx,
      b = p.body,
      q = this.project(p.x, p.y),
      r = Math.max(b.radius * this.camera.scale, b.kind === "star" ? 3.5 : 2.5);
    if (b.kind === "star") {
      const glow = c.createRadialGradient(q.x, q.y, r * 0.7, q.x, q.y, r * 3.8);
      glow.addColorStop(0, "#f1bc7740");
      glow.addColorStop(0.4, "#d69a5122");
      glow.addColorStop(1, "#d69a5100");
      c.fillStyle = glow;
      c.beginPath();
      c.arc(q.x, q.y, r * 3.8, 0, TAU);
      c.fill();
      c.fillStyle = b.color;
      c.beginPath();
      c.arc(q.x, q.y, r, 0, TAU);
      c.fill();
      c.strokeStyle = b.color + "66";
      c.lineWidth = 2;
      c.beginPath();
      c.arc(q.x, q.y, r * 1.055, 0, TAU);
      c.stroke();
      c.strokeStyle = "#e7bc8233";
      c.lineWidth = 1;
      for (let i = 0; i < 3; i++) {
        c.beginPath();
        c.arc(q.x, q.y, r * (1.25 + i * 0.17), 0, TAU);
        c.stroke();
      }
    } else {
      if (b.rings) {
        for (let k = 0; k < 11; k++) {
          c.beginPath();
          c.arc(q.x, q.y, r * (1.45 + k * 0.05), 0, TAU);
          c.strokeStyle = `rgba(174,159,117,${k % 3 === 0 ? 0.16 : 0.07})`;
          c.lineWidth = k % 3 === 0 ? 2 : 1;
          c.stroke();
        }
      }
      if (r > 10) {
        const at = c.createRadialGradient(
          q.x,
          q.y,
          r * 0.97,
          q.x,
          q.y,
          r * 1.12,
        );
        at.addColorStop(0, b.color + "18");
        at.addColorStop(0.3, b.color + "10");
        at.addColorStop(1, b.color + "00");
        c.fillStyle = at;
        c.beginPath();
        c.arc(q.x, q.y, r * 1.12, 0, TAU);
        c.fill();
        c.drawImage(
          this.planetTextures.get(b.id) || this.makeTexture(b),
          q.x - (r * 512) / 496,
          q.y - (r * 512) / 496,
          (r * 512) / 248,
          (r * 512) / 248,
        );
        c.beginPath();
        c.arc(q.x, q.y, r, 0, TAU);
        c.strokeStyle = b.color + "88";
        c.lineWidth = 0.8;
        c.stroke();
        c.beginPath();
        c.arc(q.x, q.y, r + 2, -2.65, -0.45);
        c.strokeStyle = b.color + "30";
        c.lineWidth = 1;
        c.stroke();
        if (r > 65) {
          c.save();
          c.translate(q.x, q.y);
          c.rotate(-0.8 + Math.PI / 2);
          c.fillStyle = "#d7d8b9";
          c.fillRect(-8, -r - 1.5, 16, 2);
          c.fillStyle = "#172a2a";
          c.fillRect(-5, -r - 4, 10, 3);
          c.strokeStyle = C.orange;
          c.lineWidth = 1;
          c.beginPath();
          c.moveTo(-13, -r - 1);
          c.lineTo(-13, -r - 7);
          c.moveTo(13, -r - 1);
          c.lineTo(13, -r - 7);
          c.stroke();
          c.restore();
          c.save();
          c.beginPath();
          c.arc(q.x, q.y, r - 1, 0, TAU);
          c.clip();
          c.strokeStyle = "#0b202c15";
          c.lineWidth = 1;
          c.beginPath();
          c.ellipse(q.x, q.y, r, r * 0.34, -0.4, 0, TAU);
          c.stroke();
          c.beginPath();
          c.ellipse(q.x, q.y, r * 0.36, r, -0.4, 0, TAU);
          c.stroke();
          c.restore();
        }
      } else {
        c.fillStyle = b.color;
        c.beginPath();
        c.arc(q.x, q.y, r, 0, TAU);
        c.fill();
      }
    }
    if (
      b.id !== this.g.targetId &&
      q.x > -r &&
      q.x < this.w + r &&
      q.y > (this.mobile ? 365 : 120) &&
      q.y < this.h - 125
    ) {
      const large = r > 85;
      let lx = large ? q.x - r * 0.72 : q.x + r + 11,
        ly = large ? q.y + r * 0.65 : q.y - 2;
      if (this.mobile && large) {
        lx = q.x - r * 0.65;
        ly = q.y - r * 0.15;
      }
      if (this.mobile && ly > this.h - 340) return;
      if (large) {
        c.strokeStyle = "#b4c6ad50";
        c.lineWidth = 1;
        c.beginPath();
        c.moveTo(lx, ly - 11);
        c.lineTo(lx + 22, ly - 11);
        c.stroke();
      }
      this.label(
        b.name.toUpperCase(),
        lx,
        ly,
        C.cream,
        this.mobile ? 9 : 11,
        1.5,
      );
      this.label(
        `${b.kind === "star" ? "STELLAR MASS" : "MASS"} ${b.mass}`,
        lx,
        ly + 15,
        large ? "#b2bba0" : C.muted,
        this.mobile ? 6 : 8,
        0.6,
      );
      if (large && b.services.length && !this.mobile)
        this.label(
          b.services.join(" / ").toUpperCase(),
          lx,
          ly + 29,
          "#a8bba199",
          7,
          0.8,
        );
    }
  }
  line(points, color, dashed = false) {
    if (points.length < 2) return;
    const c = this.ctx;
    c.strokeStyle = color;
    c.lineWidth = 1.15;
    c.setLineDash(dashed ? [5, 6] : []);
    c.beginPath();
    let first = true;
    for (const p of points) {
      const q = this.project(p.x, p.y);
      if (first) {
        c.moveTo(q.x, q.y);
        first = false;
      } else c.lineTo(q.x, q.y);
    }
    c.stroke();
    c.setLineDash([]);
  }
  paths() {
    const g = this.g,
      pred = g.prediction,
      age = g.time - (g.predictionAt || g.time),
      points = pred.points.filter((p) => p.t >= age);
    this.line([{ x: g.ship.x, y: g.ship.y }, ...points], "#a2b9a488", true);
    const c = this.ctx;
    let lastMark = null;
    for (const mark of pred.marks) {
      if (mark.t < age) continue;
      const p = this.project(mark.x, mark.y);
      if (
        p.x < 30 ||
        p.x > this.w - 30 ||
        p.y < (this.mobile ? 355 : 170) ||
        p.y > this.h - (this.mobile ? 310 : 150) ||
        (lastMark && Math.hypot(lastMark.x - p.x, lastMark.y - p.y) < 40)
      )
        continue;
      lastMark = p;
      c.strokeStyle = "#a2b9a488";
      c.beginPath();
      c.arc(p.x, p.y, 2, 0, TAU);
      c.stroke();
      this.label(
        `+${Math.max(1, Math.round(mark.t - age))}s`,
        p.x + 8,
        p.y + 3,
        "#a6baa399",
        8,
        0.2,
      );
    }
    if (!g.ship.landed && g.ref.dominant.body.kind !== "star") {
      const body = g.ref.dominant,
        local = [];
      for (const point of points) {
        if (point.t - age > 16) break;
        const bp = g.universe.state(body.body, g.predictionAt + point.t);
        local.push({ x: point.x - bp.x + body.x, y: point.y - bp.y + body.y });
      }
      this.line(local, "#ed9a7280");
    }
    const meet = pred.closest;
    if (
      meet &&
      meet.time > age + 2 &&
      meet.distance < 1200 &&
      points.length > 10
    ) {
      const a = this.project(meet.x, meet.y),
        b = this.project(meet.tx, meet.ty);
      if (
        b.x > 70 &&
        b.x < this.w - 70 &&
        b.y > 180 &&
        b.y < this.h - 200 &&
        Math.hypot(a.x - b.x, a.y - b.y) > 20
      ) {
        c.setLineDash([2, 5]);
        c.strokeStyle = "#ed9a723d";
        c.beginPath();
        c.moveTo(a.x, a.y);
        c.lineTo(b.x, b.y);
        c.stroke();
        c.beginPath();
        c.arc(
          b.x,
          b.y,
          Math.max(5, g.target.radius * this.camera.scale),
          0,
          TAU,
        );
        c.stroke();
        c.setLineDash([]);
        this.label(
          `ENCOUNTER +${Math.round(meet.time - age)}s`,
          b.x + 9,
          b.y - 10,
          "#b88f72",
          7,
          0.5,
        );
      }
    }
  }
  impact() {
    const g = this.g,
      hit = g.prediction.impact;
    if (!hit || g.ship.landed) return;
    const t = hit.time - (g.time - g.predictionAt);
    if (t < 0) return;
    const p = g.universe.state(hit.body, g.time),
      q = this.project(
        p.x + hit.nx * hit.body.radius,
        p.y + hit.ny * hit.body.radius,
      ),
      c = this.ctx;
    const color =
      hit.rating === "safe"
        ? C.green
        : hit.rating === "fatal"
          ? "#e58678"
          : C.orange;
    c.strokeStyle = color;
    c.lineWidth = 1;
    c.beginPath();
    c.arc(q.x, q.y, 6, 0, TAU);
    c.moveTo(q.x - 10, q.y);
    c.lineTo(q.x - 4, q.y);
    c.moveTo(q.x + 4, q.y);
    c.lineTo(q.x + 10, q.y);
    c.moveTo(q.x, q.y - 10);
    c.lineTo(q.x, q.y - 4);
    c.moveTo(q.x, q.y + 4);
    c.lineTo(q.x, q.y + 10);
    c.stroke();
    if (q.x > 45 && q.x < this.w - 150 && q.y > 185 && q.y < this.h - 240) {
      this.label(
        `${hit.rating.toUpperCase()} · ${t.toFixed(1)}s`,
        q.x + 16,
        q.y - 5,
        color,
        this.mobile ? 7 : 9,
        0.5,
      );
      this.label(
        `${Math.round(hit.speed)} m/s AT SURFACE`,
        q.x + 16,
        q.y + 9,
        C.muted,
        this.mobile ? 6 : 7,
        0.5,
      );
    }
  }
  target() {
    const g = this.g,
      b = g.target;
    if (!b) return;
    const p = g.universe.state(b, g.time),
      s = g.ship,
      dx = p.x - s.x,
      dy = p.y - s.y,
      d = Math.hypot(dx, dy),
      closing = ((s.vx - p.vx) * dx + (s.vy - p.vy) * dy) / (d || 1),
      q = this.project(p.x, p.y),
      c = this.ctx,
      r = Math.max(12, b.radius * this.camera.scale + 9);
    const bounds = {
      l: this.mobile ? 22 : 28,
      r: this.w - (this.mobile ? 9 : 28),
      t: this.mobile ? Math.min(400, this.h * 0.5) : 170,
      b: this.h - (this.mobile ? 330 : 225),
    };
    bounds.b = Math.max(bounds.b, bounds.t + 70);
    const off =
      q.x < bounds.l + 35 ||
      q.x > bounds.r - 35 ||
      q.y < bounds.t + 15 ||
      q.y > bounds.b - 20 ||
      (this.mobile && q.x > this.w - 145 && q.y > this.h - 410);
    let x = q.x,
      y = q.y;
    if (off) {
      const ship = this.project(s.x, s.y),
        vx = q.x - ship.x,
        vy = q.y - ship.y;
      const factors = [
        vx > 0
          ? (bounds.r - ship.x) / vx
          : vx < 0
            ? (bounds.l - ship.x) / vx
            : Infinity,
        vy > 0
          ? (bounds.b - ship.y) / vy
          : vy < 0
            ? (bounds.t - ship.y) / vy
            : Infinity,
      ];
      const f = Math.max(0, Math.min(1, ...factors));
      x = clamp(ship.x + vx * f, bounds.l, bounds.r);
      y = clamp(ship.y + vy * f, bounds.t, bounds.b);
      if (this.mobile && x > this.w - 145 && y > this.h - 410) x = this.w - 9;
      c.save();
      c.translate(x, y);
      c.rotate(Math.atan2(vy, vx));
      c.strokeStyle = C.orange;
      c.lineWidth = 1.5;
      c.beginPath();
      c.moveTo(-5, -5);
      c.lineTo(2, 0);
      c.lineTo(-5, 5);
      c.stroke();
      c.restore();
    } else {
      c.strokeStyle = "#ed9a72bb";
      c.lineWidth = 1;
      c.beginPath();
      for (let a = 0; a < 4; a++) {
        const angle = (a * Math.PI) / 2 + 0.1;
        c.moveTo(x + Math.cos(angle) * r, y + Math.sin(angle) * r);
        c.arc(x, y, r, angle, angle + 0.3);
      }
      c.stroke();
    }
    let tx = off ? x + (x > this.w * 0.6 ? -15 : 14) : x + r + 11,
      ty = off ? y - 16 : y - 20;
    const align = off && x > this.w * 0.6 ? "right" : "left";
    if (!off && tx > this.w - 160) {
      tx = x - r - 12;
      c.textAlign = "right";
    } else c.textAlign = align;
    // Keep phone callouts in the clear column beside the director and scope.
    if (this.mobile && off && x > this.w * 0.5) {
      tx = Math.min(x - 15, this.w - 165);
      c.textAlign = "right";
    }
    this.label(
      `◇ ${b.name.toUpperCase()}`,
      tx,
      ty,
      C.orange,
      this.mobile ? 9 : 11,
      1,
    );
    this.label(
      `${distanceText(Math.max(0, d - b.radius))}  /  ${closing >= 0 ? "+" : "−"}${Math.abs(closing).toFixed(0)} m/s`,
      tx,
      ty + 15,
      "#bdbba2",
      this.mobile ? 7 : 9,
      0.3,
    );
    if (!off)
      this.label(
        `MASS ${b.mass}`,
        tx,
        ty + 29,
        C.muted,
        this.mobile ? 6 : 7,
        0.5,
      );
    c.textAlign = "left";
  }
  shipShape(c, x, y, a, size, throttle, rcs, clock) {
    c.save();
    c.translate(x, y);
    c.rotate(a + Math.PI / 2);
    c.scale(size, size);
    if (throttle > 0.005) {
      const flicker = 1 + Math.sin(clock * 73) * 0.09,
        len = (14 + throttle * 27) * flicker;
      c.fillStyle = "#ed9a7222";
      c.beginPath();
      c.moveTo(-6, 9);
      c.lineTo(0, 15 + len);
      c.lineTo(6, 9);
      c.fill();
      c.fillStyle = "#ed9a72";
      c.beginPath();
      c.moveTo(-3, 9);
      c.quadraticCurveTo(-4, 17, 0, 10 + len);
      c.quadraticCurveTo(4, 17, 3, 9);
      c.fill();
      c.fillStyle = "#faf0c6";
      c.beginPath();
      c.moveTo(-2, 9);
      c.lineTo(0, 10 + len * 0.5);
      c.lineTo(2, 9);
      c.fill();
    }
    c.fillStyle = "#809686";
    c.strokeStyle = "#b8c7ad";
    c.lineWidth = 0.65;
    c.beginPath();
    c.moveTo(-3, 0);
    c.lineTo(-7, 10);
    c.lineTo(-3, 8);
    c.lineTo(3, 8);
    c.lineTo(7, 10);
    c.lineTo(3, 0);
    c.closePath();
    c.fill();
    c.stroke();
    c.fillStyle = "#e8e8d5";
    c.beginPath();
    c.moveTo(0, -13);
    c.quadraticCurveTo(-4, -8, -3, 7);
    c.lineTo(3, 7);
    c.quadraticCurveTo(4, -8, 0, -13);
    c.closePath();
    c.fill();
    c.fillStyle = "#819e98";
    c.fillRect(-1.5, -6, 3, 4);
    c.fillStyle = "#ed9a72";
    c.fillRect(-3, 5, 6, 2);
    c.fillStyle = "#172c30";
    c.fillRect(-2, 8, 4, 2);
    if (Math.abs(rcs) > 0.025) {
      const sign = rcs > 0 ? 1 : -1,
        len = 3 + Math.abs(rcs) * 7;
      c.fillStyle = "#c5e1cbcc";
      c.beginPath();
      c.moveTo(-sign * 3, -5);
      c.lineTo(-sign * (3 + len), -3.5);
      c.lineTo(-sign * 3, -2);
      c.fill();
      c.beginPath();
      c.moveTo(sign * 4, 5);
      c.lineTo(sign * (4 + len), 6.5);
      c.lineTo(sign * 4, 8);
      c.fill();
    }
    c.restore();
  }
  drawShip() {
    const g = this.g,
      s = g.ship,
      p = this.project(s.x, s.y),
      c = this.ctx;
    if (g.ended) {
      const rng = random(34);
      for (let i = 0; i < 28; i++) {
        const a = rng() * TAU,
          d = 12 + rng() * 40;
        c.fillStyle = i % 2 ? C.orange : C.muted;
        c.fillRect(p.x + Math.cos(a) * d, p.y + Math.sin(a) * d, 1.6, 1.6);
      }
      return;
    }
    const shipSize = clamp(this.camera.scale * 0.52, 0.7, 1.8),
      ring = 28;
    if (!s.landed) {
      const v = g.ref,
        angle = Math.atan2(v.vy, v.vx),
        len = clamp(v.relativeSpeed * 0.5, 24, 80);
      if (v.relativeSpeed > 1) {
        c.strokeStyle = "#ed9a7288";
        c.lineWidth = 1;
        c.beginPath();
        c.moveTo(p.x + Math.cos(angle) * 17, p.y + Math.sin(angle) * 17);
        c.lineTo(p.x + Math.cos(angle) * len, p.y + Math.sin(angle) * len);
        c.stroke();
        c.save();
        c.translate(p.x + Math.cos(angle) * len, p.y + Math.sin(angle) * len);
        c.rotate(angle);
        c.beginPath();
        c.moveTo(-5, -3);
        c.lineTo(0, 0);
        c.lineTo(-5, 3);
        c.stroke();
        c.restore();
      }
      c.strokeStyle = "#a9bca544";
      c.setLineDash([2, 5]);
      c.beginPath();
      c.arc(p.x, p.y, ring, 0, TAU);
      c.stroke();
      c.setLineDash([]);
    } else {
      c.strokeStyle = "#afc4ac35";
      c.lineWidth = 1;
      c.beginPath();
      c.arc(p.x, p.y, 30, 0, TAU);
      c.stroke();
      if (!this.mobile) {
        this.label("KESTREL 01", p.x + 44, p.y - 7, C.cream, 9, 1.2);
        this.label("DOCKED / READY", p.x + 44, p.y + 8, C.muted, 7, 0.8);
        c.strokeStyle = "#a1b9a555";
        c.beginPath();
        c.moveTo(p.x + 20, p.y);
        c.lineTo(p.x + 35, p.y);
        c.stroke();
      }
    }
    c.strokeStyle = "#d4ddc888";
    c.beginPath();
    c.moveTo(p.x + Math.cos(s.a) * 20, p.y + Math.sin(s.a) * 20);
    c.lineTo(p.x + Math.cos(s.a) * 35, p.y + Math.sin(s.a) * 35);
    c.stroke();
    this.shipShape(c, p.x, p.y, s.a, shipSize, s.throttle, s.rcs, g.clock);
  }
  drawScope() {
    const canvas = this.scope,
      w = canvas.clientWidth,
      h = canvas.clientHeight,
      dpr = this.dpr;
    if (
      canvas.width !== Math.round(w * dpr) ||
      canvas.height !== Math.round(h * dpr)
    ) {
      canvas.width = Math.round(w * dpr);
      canvas.height = Math.round(h * dpr);
    }
    const c = this.sc,
      g = this.g;
    c.setTransform(dpr, 0, 0, dpr, 0, 0);
    c.clearRect(0, 0, w, h);
    const cx = w / 2,
      cy = h / 2,
      r = Math.min(w * 0.4, h * 0.44);
    c.strokeStyle = "#8fa58c2a";
    c.lineWidth = 0.7;
    c.beginPath();
    c.arc(cx, cy, r, 0, TAU);
    c.moveTo(cx - r - 5, cy);
    c.lineTo(cx + r + 5, cy);
    c.moveTo(cx, cy - r - 5);
    c.lineTo(cx, cy + r + 5);
    c.stroke();
    for (let i = 0; i < 24; i++) {
      const a = (i / 24) * TAU;
      c.beginPath();
      c.moveTo(cx + Math.cos(a) * r, cy + Math.sin(a) * r);
      c.lineTo(
        cx + Math.cos(a) * (r - (i % 6 === 0 ? 5 : 2)),
        cy + Math.sin(a) * (r - (i % 6 === 0 ? 5 : 2)),
      );
      c.stroke();
    }
    if (g.ref.altitude < 70) {
      const p = g.ref.nearest,
        angle = Math.atan2(p.y - g.ship.y, p.x - g.ship.x),
        dist = 22 + Math.min(40, g.ref.altitude * 0.35);
      c.save();
      c.beginPath();
      c.rect(0, 0, w, h);
      c.clip();
      c.translate(cx, cy);
      c.rotate(angle - Math.PI / 2);
      c.fillStyle = p.body.dark + "77";
      c.beginPath();
      c.arc(0, dist + 75, 75, 0, TAU);
      c.fill();
      c.strokeStyle = p.body.color + "88";
      c.stroke();
      c.restore();
    }
    if (g.ref.relativeSpeed > 0.5) {
      const a = Math.atan2(g.ref.vy, g.ref.vx);
      c.strokeStyle = C.orange;
      c.beginPath();
      c.moveTo(cx + Math.cos(a) * (r - 3), cy + Math.sin(a) * (r - 3));
      c.lineTo(cx + Math.cos(a) * (r + 3), cy + Math.sin(a) * (r + 3));
      c.stroke();
      c.beginPath();
      c.arc(cx + Math.cos(a) * (r - 7), cy + Math.sin(a) * (r - 7), 2, 0, TAU);
      c.stroke();
    }
    this.shipShape(
      c,
      cx,
      cy,
      g.ship.a,
      this.mobile ? 0.85 : 1.2,
      g.ship.throttle,
      g.ship.rcs,
      g.clock,
    );
  }
  label(text, x, y, color, size = 9, spacing = 0) {
    const c = this.ctx;
    c.fillStyle = color;
    c.font = `${size}px "SFMono-Regular",Consolas,monospace`;
    if ("letterSpacing" in c) c.letterSpacing = spacing + "px";
    c.fillText(text, x, y);
    if ("letterSpacing" in c) c.letterSpacing = "0px";
  }
  chartCorners() {
    const c = this.ctx;
    if (this.mobile) return;
    const w = this.w,
      h = this.h;
    c.strokeStyle = "#95b29c30";
    c.lineWidth = 1;
    c.beginPath();
    for (const [x, y, dx, dy] of [
      [24, 24, 1, 1],
      [w - 24, 24, -1, 1],
      [24, h - 24, 1, -1],
      [w - 24, h - 24, -1, -1],
    ]) {
      c.moveTo(x + dx * 10, y);
      c.lineTo(x, y);
      c.lineTo(x, y + dy * 10);
    }
    c.stroke();
    this.label(
      "INERTIAL REFERENCE / " + this.g.system.name.toUpperCase(),
      this.w * 0.5 - 114,
      this.h - 245,
      "#78948655",
      7,
      1.5,
    );
    const worldWidth = 100 / this.camera.scale,
      power = 10 ** Math.floor(Math.log10(worldWidth)),
      distance =
        power * (worldWidth / power > 5 ? 5 : worldWidth / power > 2 ? 2 : 1),
      px = distance * this.camera.scale;
    c.strokeStyle = "#8aa18d55";
    c.beginPath();
    c.moveTo(w * 0.5 - px / 2, h - 224);
    c.lineTo(w * 0.5 + px / 2, h - 224);
    c.moveTo(w * 0.5 - px / 2, h - 227);
    c.lineTo(w * 0.5 - px / 2, h - 221);
    c.moveTo(w * 0.5 + px / 2, h - 227);
    c.lineTo(w * 0.5 + px / 2, h - 221);
    c.stroke();
    c.textAlign = "center";
    this.label(distanceText(distance), w * 0.5, h - 208, "#91a68c88", 8, 0.5);
    c.textAlign = "left";
  }
  drawRoute(canvas) {
    const c = canvas.getContext("2d"),
      g = this.g,
      w = canvas.clientWidth,
      h = canvas.clientHeight;
    c.setTransform(this.dpr, 0, 0, this.dpr, 0, 0);
    c.clearRect(0, 0, w, h);
    const systems = [];
    for (let i = Math.max(0, g.system.index - 1); i <= g.system.index + 2; i++)
      systems.push(g.universe.systems.get(i));
    const left = systems[0],
      right = systems.at(-1),
      cx = (left.x + right.x) / 2,
      cy = systems.reduce((sum, s) => sum + s.y, 0) / systems.length;
    const scale = Math.min(
      (w - 90) / (right.x - left.x + 1500),
      (h - 110) / 10000,
    );
    const project = (x, y) => ({
      x: w / 2 + (x - cx) * scale,
      y: h / 2 + (y - cy) * scale,
    });
    c.strokeStyle = "#a1b9a550";
    c.setLineDash([3, 7]);
    c.beginPath();
    systems.forEach((s, i) => {
      const p = project(s.x, s.y);
      if (i) c.lineTo(p.x, p.y);
      else c.moveTo(p.x, p.y);
    });
    c.stroke();
    c.setLineDash([]);
    for (const sys of systems) {
      const p = project(sys.x, sys.y);
      c.strokeStyle = "#a1b9a526";
      c.beginPath();
      c.arc(p.x, p.y, Math.max(12, sys.radius * scale), 0, TAU);
      c.stroke();
      c.fillStyle = sys.star.color;
      c.beginPath();
      c.arc(p.x, p.y, 5, 0, TAU);
      c.fill();
      c.textAlign = "center";
      c.font = "9px monospace";
      c.fillStyle = sys.index === g.system.index ? C.orange : C.cream;
      c.fillText(sys.name, p.x, p.y - 22);
      c.font = "7px monospace";
      c.fillStyle = C.muted;
      c.fillText(
        "SECTOR " + String(sys.index + 1).padStart(2, "0"),
        p.x,
        p.y + 27,
      );
      if (g.target.system === sys.index) {
        c.strokeStyle = C.orange;
        c.beginPath();
        c.arc(p.x, p.y, 10, 0, TAU);
        c.stroke();
      }
    }
    const ship = project(g.ship.x, g.ship.y);
    this.shipShape(
      c,
      clamp(ship.x, 15, w - 15),
      clamp(ship.y, 45, h - 40),
      g.ship.a,
      0.45,
      0,
      0,
      g.clock,
    );
    c.textAlign = "left";
    c.fillStyle = C.orange;
    c.font = "7px monospace";
    c.fillText("YOU", ship.x + 7, ship.y + 12);
  }
  drawMap() {
    const canvas = document.querySelector("#chart-canvas");
    if (!canvas) return;
    const w = canvas.clientWidth,
      h = canvas.clientHeight,
      dpr = this.dpr;
    if (canvas.width !== Math.round(w * dpr)) {
      canvas.width = Math.round(w * dpr);
      canvas.height = Math.round(h * dpr);
    }
    if (this.g.ui.chartMode === "route") {
      this.drawRoute(canvas);
      return;
    }
    const c = canvas.getContext("2d"),
      g = this.g,
      sys = g.system,
      scale = (Math.min(w, h) * 0.41) / sys.radius;
    c.setTransform(dpr, 0, 0, dpr, 0, 0);
    c.clearRect(0, 0, w, h);
    const project = (x, y) => ({
      x: (x - sys.x) * scale + w / 2,
      y: (y - sys.y) * scale + h / 2,
    });
    c.strokeStyle = "#91ac9420";
    c.lineWidth = 1;
    for (let i = 1; i <= 4; i++) {
      c.beginPath();
      c.arc(w / 2, h / 2, (sys.radius * scale * i) / 4, 0, TAU);
      c.stroke();
    }
    c.beginPath();
    c.moveTo(15, h / 2);
    c.lineTo(w - 15, h / 2);
    c.moveTo(w / 2, 15);
    c.lineTo(w / 2, h - 15);
    c.stroke();
    for (const body of sys.bodies) {
      const b = g.universe.state(body, g.time),
        p = project(b.x, b.y);
      if (body.parent) {
        const o = g.universe.state(body.parent, g.time),
          q = project(o.x, o.y);
        c.strokeStyle = "#a1b9a532";
        c.beginPath();
        c.arc(q.x, q.y, body.orbit * scale, 0, TAU);
        c.stroke();
      }
      c.fillStyle = body.color;
      c.beginPath();
      c.arc(p.x, p.y, Math.max(2.3, body.radius * scale), 0, TAU);
      c.fill();
      if (body.id === g.targetId) {
        c.strokeStyle = C.orange;
        c.beginPath();
        c.arc(p.x, p.y, Math.max(7, body.radius * scale + 4), 0, TAU);
        c.stroke();
      }
      c.fillStyle = "#c5cbbb";
      c.font = "8px monospace";
      c.fillText(body.name, p.x + 8, p.y - 7);
    }
    const s = project(g.ship.x, g.ship.y);
    this.shipShape(
      c,
      clamp(s.x, 12, w - 12),
      clamp(s.y, 12, h - 12),
      g.ship.a,
      0.5,
      0,
      0,
      g.clock,
    );
    c.fillStyle = C.orange;
    c.font = "7px monospace";
    c.fillText("YOU", clamp(s.x + 8, 18, w - 40), clamp(s.y + 14, 18, h - 30));
  }
}
