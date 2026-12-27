// The view. By default it frames the ship and the target, moving in close when
// the ship is landed or about to touch something. The player can override the
// zoom at any time and hold V to see the whole system. The view never rotates,
// and it is steered through the ship's position on screen, so the ship cannot
// slip out of sight however fast it moves.

import { clamp, lerp, ease, approach, smoothstep } from '../core/math.js';
import { SHIP_RADIUS } from '../sim/physics.js';

/** Height of the strip above the system view that holds its name. */
export const TITLE_STRIP = 26;
/** Pixels per metre at the closest and at the closest automatic zoom. */
export const MAX_ZOOM = 8;
const MAX_AUTO_ZOOM = 3;

export class Camera {
  constructor() {
    this.w = 1;
    this.h = 1;
    this.safe = { x0: 0, y0: 0, x1: 1, y1: 1 };
    this.covered = [];
    this.hiding = []; // panels the view cannot be seen through
    this.panelBottom = 0;
    this.alertsBottom = 0;
    this.x = 0; // world point at the screen centre
    this.y = 0;
    this.zoom = 1;
    this.baseZoom = 1; // zoom before the system view is blended in
    this.shipX = 0; // smoothed screen position of the ship
    this.shipY = 0;
    this.userZoom = null;
    this.systemBlend = 0;
    this.closeUp = false;
    this.snap = true;
  }

  resize(w, h, insets, inset) {
    this.w = w;
    this.h = h;
    this.cover(insets, inset);
    this.snap = true;
  }

  /**
   * What the interface takes up, in CSS pixels: `insets` are the edge strips,
   * `insets.panel` the flight panel, `insets.toasts` the short messages and
   * `inset` the close view's circle.
   */
  cover(insets, inset) {
    this.safe = { x0: insets.left, y0: insets.top, x1: this.w - insets.right, y1: this.h - insets.bottom };
    this.covered = [];
    this.hiding = [...(insets.fixed ?? [])];
    if (inset) this.hiding.push({ left: inset.x - inset.r, top: inset.y - inset.r, right: inset.x + inset.r, bottom: inset.y + inset.r });
    this.panelBottom = insets.panel?.bottom ?? 0;
    this.alertsBottom = insets.alerts ?? 0;
    // Room around the ship for the burn arrow that circles it.
    const room = 56;
    const around = (left, top, right, bottom) => this.covered.push({ left: left - room, top: top - room, right: right + room, bottom: bottom + room });
    const { panel, toasts } = insets;
    if (panel) around(panel.left, panel.top, panel.right, panel.bottom);
    if (inset) around(inset.x - inset.r, inset.y - inset.r, inset.x + inset.r, inset.y + inset.r);
    // Messages come and go, so the ship only steps up out of their way; they
    // do not change the zoom.
    if (toasts) around(-Infinity, toasts.top, Infinity, Infinity);
  }

  /** Whether a screen point can be seen: on the screen and under no panel. */
  visible(x, y) {
    if (x < 6 || y < 6 || x > this.w - 6 || y > this.h - 6) return false;
    return !this.hiding.some((r) => x > r.left && x < r.right && y > r.top && y < r.bottom);
  }

  /** Moves a screen point the shortest way out from under the interface. */
  keepClear(x, y) {
    const { x0, y0, x1, y1 } = this.safe;
    for (let pass = 0; pass < 2; pass++) {
      for (const r of this.covered) {
        if (x <= r.left || x >= r.right || y <= r.top || y >= r.bottom) continue;
        const exits = [
          { x: r.right, y, d: r.right - x },
          { x: r.left, y, d: x - r.left },
          { x, y: r.bottom, d: r.bottom - y },
          { x, y: r.top, d: y - r.top },
        ].filter((e) => e.x >= x0 && e.x <= x1 && e.y >= y0 && e.y <= y1);
        if (!exits.length) continue;
        ({ x, y } = exits.reduce((a, b) => (b.d < a.d ? b : a)));
      }
    }
    return { x, y };
  }

  /**
   * The area for the whole-system view: below its title and the alerts, and on
   * a narrow screen below the flight panel too.
   */
  chartArea() {
    const { x0, x1, y1 } = this.safe;
    let { y0 } = this.safe;
    if (this.w < this.h && this.panelBottom) y0 = clamp(this.panelBottom, y0, (y0 + y1) / 2);
    y0 = Math.max(y0, this.alertsBottom) + TITLE_STRIP;
    return { x0, y0: Math.min(y0, (y0 + y1) / 2), x1, y1 };
  }

  sx(x) {
    return (x - this.x) * this.zoom + this.w / 2;
  }

  sy(y) {
    return this.h / 2 - (y - this.y) * this.zoom;
  }

  /** True if a circle (world centre, radius in metres) can be seen. */
  sees(x, y, radius) {
    const px = this.sx(x);
    const py = this.sy(y);
    const r = radius * this.zoom;
    return px + r > 0 && px - r < this.w && py + r > 0 && py - r < this.h;
  }

  /** Zoom that fits the whole system on screen. */
  systemZoom(game) {
    const system = game.system;
    let radius = system.jumpRadius;
    for (const b of system.bodies) if (b.parentIndex === system.root && b.rail?.r) radius = Math.max(radius, b.rail.r + b.radius);
    const { x0, y0, x1, y1 } = this.chartArea();
    return Math.min(x1 - x0, y1 - y0) / (radius * 2.08);
  }

  /** Manual zoom by a factor; it lasts until the situation changes. */
  zoomBy(factor, game) {
    const from = this.userZoom ?? this.baseZoom;
    this.userZoom = clamp(from * factor, this.systemZoom(game), MAX_ZOOM);
  }

  auto() {
    this.userZoom = null;
  }

  update(dt, game, state, showSystem) {
    const place = this.placeOfInterest(game, state);
    // Moving in close is important enough to override a manual zoom, once.
    if (place && !this.closeUp) this.userZoom = null;
    this.closeUp = !!place;

    const frame = this.userZoom === null ? this.autoFrame(game, state, place) : this.manualFrame(game, state);
    const k = this.snap ? 1 : ease(this.userZoom === null ? 3 : 9, dt);
    this.baseZoom = Math.exp(lerp(Math.log(this.baseZoom), Math.log(frame.zoom), k));
    const p = this.snap ? 1 : ease(4.5, dt);
    this.shipX = lerp(this.shipX, frame.sx, p);
    this.shipY = lerp(this.shipY, frame.sy, p);
    this.snap = false;

    this.systemBlend = approach(this.systemBlend, showSystem ? 1 : 0, dt * 2.8);
    const s = smoothstep(0, 1, this.systemBlend);
    let zoom = this.baseZoom;
    let sx = this.shipX;
    let sy = this.shipY;
    if (s > 0) {
      const whole = this.systemZoom(game);
      zoom = Math.exp(lerp(Math.log(zoom), Math.log(whole), s));
      // Centred on the star, unless the ship has strayed beyond the edge.
      const { x0, y0, x1, y1 } = this.chartArea();
      const cx = (x0 + x1) / 2;
      const cy = (y0 + y1) / 2;
      sx = lerp(sx, clamp(cx + state.x * whole, x0 + 20, x1 - 20), s);
      sy = lerp(sy, clamp(cy - state.y * whole, y0 + 20, y1 - 20), s);
    }
    this.zoom = zoom;
    this.x = state.x - (sx - this.w / 2) / zoom;
    this.y = state.y + (sy - this.h / 2) / zoom;
  }

  /** Something close that deserves a close view, or null. */
  placeOfInterest(game, state) {
    const ship = game.ship;
    const system = game.system;
    const eph = state.eph;
    if (ship.mode !== 'flying') {
      const body = game.landedBody;
      if (!body) return { x: state.x, y: state.y, span: 220 };
      const a = ship.landed.angle;
      return { x: state.x + Math.cos(a) * 30, y: state.y + Math.sin(a) * 30, span: 230 };
    }
    const m = ship.motion;
    const body = system.bodies[m.ref];
    if (body.mu && body.radius > 1 && body.kind !== 'star') {
      const r = Math.hypot(m.x, m.y);
      const height = r - body.radius - SHIP_RADIUS;
      const sink = -(m.x * m.vx + m.y * m.vy) / r;
      const speed = Math.hypot(m.vx, m.vy);
      // Skimming the ground, or coming down onto it.
      if (height < 45 || (height < 170 && sink > 3 && speed < 110)) {
        const ux = m.x / r;
        const uy = m.y / r;
        return { x: state.x - ux * Math.max(height, 0), y: state.y - uy * Math.max(height, 0), span: clamp(height * 2.6, 210, 520) };
      }
    }
    const hit = game.trajectory.impact;
    if (hit && hit.t - state.t < 5.5 && hit.speed > 4) {
      const x = eph.x[hit.body] + hit.relX;
      const y = eph.y[hit.body] + hit.relY;
      return { x, y, span: Math.max(200, Math.hypot(x - state.x, y - state.y) * 1.8) };
    }
    const target = game.resolveTarget();
    if (target && (target.kind === 'object' || target.kind === 'station')) {
      const x = eph.x[target.bodyIndex];
      const y = eph.y[target.bodyIndex];
      const d = Math.hypot(x - state.x, y - state.y);
      if (d < 200) return { x, y, span: Math.max(150, d * 2.2) };
    }
    return null;
  }

  autoFrame(game, state, place) {
    const { x0, y0, x1, y1 } = this.safe;
    const width = x1 - x0;
    const height = y1 - y0;
    const box = { l: state.x, r: state.x, b: state.y, t: state.y };
    const include = (x, y, radius = 0) => {
      box.l = Math.min(box.l, x - radius);
      box.r = Math.max(box.r, x + radius);
      box.b = Math.min(box.b, y - radius);
      box.t = Math.max(box.t, y + radius);
    };

    let zoom;
    if (place) {
      include(place.x, place.y);
      zoom = Math.min(Math.min(width, height) / place.span, (width * 0.8) / Math.max(box.r - box.l, 1), (height * 0.8) / Math.max(box.t - box.b, 1));
    } else {
      const target = game.resolveTarget();
      if (target?.kind === 'system' && Math.hypot(state.x, state.y) > game.system.jumpRadius * 0.95) {
        // At the jump ring there is nothing left to aim at: look ahead.
        const speed = Math.hypot(state.vx, state.vy) || 1;
        include(state.x + (state.vx / speed) * 700, state.y + (state.vy / speed) * 700);
      } else if (target) {
        const p = game.targetState(target, state.t, {}, game.viewCache);
        include(p.x, p.y, target.kind === 'body' ? target.body.radius : 0);
        // Flying high around the target's world: keep the whole world in
        // sight. Low down, the ground near the ship matters more.
        const body = game.system.bodies[state.ref];
        const height = Math.hypot(state.rx, state.ry) - body.radius;
        if (target.body === body && body.radius > 1 && height > body.radius * 0.6) include(state.eph.x[state.ref], state.eph.y[state.ref], body.radius);
      }
      zoom = Math.min((width * 0.72) / Math.max(box.r - box.l, 60), (height * 0.76) / Math.max(box.t - box.b, 60));
    }
    zoom = clamp(zoom, this.systemZoom(game), MAX_AUTO_ZOOM);
    const cx = (box.l + box.r) / 2;
    const cy = (box.b + box.t) / 2;
    // The ship never strays into the margins or under the panels.
    const mx = width * 0.14;
    const my = Math.max(height * 0.12, Math.min(36, height * 0.25));
    const at = this.keepClear(
      clamp((x0 + x1) / 2 + (state.x - cx) * zoom, x0 + mx, x1 - mx),
      clamp((y0 + y1) / 2 - (state.y - cy) * zoom, y0 + my, y1 - my)
    );
    return { zoom, sx: at.x, sy: at.y };
  }

  manualFrame(game, state) {
    const { x0, y0, x1, y1 } = this.safe;
    const zoom = this.userZoom;
    let sx = (x0 + x1) / 2;
    let sy = (y0 + y1) / 2;
    const target = game.resolveTarget();
    if (target && game.ship.mode === 'flying') {
      // Lean towards the target: show more of what lies ahead.
      const p = game.targetState(target, state.t, {}, game.viewCache);
      const dx = (p.x - state.x) * zoom;
      const dy = -(p.y - state.y) * zoom;
      sx -= clamp(dx / 2, -(x1 - x0) * 0.3, (x1 - x0) * 0.3);
      sy -= clamp(dy / 2, -(y1 - y0) * 0.3, (y1 - y0) * 0.3);
    }
    const at = this.keepClear(sx, sy);
    return { zoom, sx: at.x, sy: at.y };
  }
}
