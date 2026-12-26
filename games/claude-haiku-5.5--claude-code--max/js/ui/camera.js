/**
 * The view: where the camera looks and how far it is zoomed. The view never rotates.
 *
 * Framing, in order of priority:
 *  - V held: the whole star system.
 *  - Landed: a close view on the ship.
 *  - About to hit (impact within CLOSE_EVENT_S): a close view on the impact point.
 *  - Otherwise: the ship, its target, and any approach or impact point, framed with room to spare.
 * The player's zoom (hold -/=, or the wheel) multiplies the framing. Motion is smoothed in
 * real time, so the view moves the same way at any frame rate.
 */

import { SHIP, VIEW } from '../core/config.js';

const POS_SMOOTH_S = 0.25;
/** Landed and close views ride with a moving body (a station moves about 60 km/s), so they lock on. */
const LOCK_SMOOTH_S = 0.02;
const ZOOM_SMOOTH_S = 0.35;
const ZOOM_RATE = 1.2; // zoom doublings per second while a zoom key is held
const WHEEL_FACTOR = 1.25; // per wheel notch
const ZOOM_MIN = 1 / 64;
const ZOOM_MAX = 64;
const CLOSE_EVENT_S = 15; // impact this close counts as "about to hit"
const MIN_SPAN_KM = 600; // auto framing never zooms in tighter than this
const MAX_SCALE = 3; // px per km: a 12 km ship is at most 36 px before the inset takes over
const LANDED_SHIP_FRACTION = 0.12; // landed: the ship spans this fraction of the short side

export class Camera {
  constructor() {
    this.w = 800;
    this.h = 600;
    /** Centre of view, km. */
    this.x = 0;
    this.y = 0;
    /** Pixels per km. */
    this.scale = 0.05;
    /** Player zoom multiplier on top of the automatic framing. */
    this.zoom = 1;
    /** Which framing is active: 'system', 'landed', 'close', 'auto', or 'idle'. */
    this.mode = 'idle';
    /** Screen space taken by HUD bars at the top and bottom, px. Arrows stay clear of them. */
    this.topInset = 0;
    this.bottomInset = 0;
    this.started = false;
    /** The system and ship the view last framed. A change of either is a cut. */
    this.system = null;
    this.ship = null;
  }

  resize(w, h) {
    this.w = w;
    this.h = h;
  }

  /** Move the view one frame toward what the game wants. */
  update(dt, game, input) {
    if (input.has('zoomIn')) this.zoom *= Math.pow(2, ZOOM_RATE * dt);
    if (input.has('zoomOut')) this.zoom /= Math.pow(2, ZOOM_RATE * dt);
    const steps = input.takeWheel();
    if (steps) this.zoom *= Math.pow(WHEEL_FACTOR, steps);
    this.zoom = Math.min(ZOOM_MAX, Math.max(ZOOM_MIN, this.zoom));

    const want = this.desired(game, input);
    // A cut (a new run, a new system or ship, or leaving the title) snaps the view; ordinary
    // changes of framing glide.
    const cut =
      !this.started || this.mode === 'idle' || want.mode === 'idle' || game.system !== this.system || game.ship !== this.ship;
    this.mode = want.mode;
    this.system = game.system;
    this.ship = game.ship;
    let target = want.scale;
    if (want.mode !== 'system') target *= this.zoom;

    if (cut) {
      this.x = want.x;
      this.y = want.y;
      this.scale = target;
      this.started = true;
      return;
    }
    const posTau = want.mode === 'landed' || want.mode === 'close' ? LOCK_SMOOTH_S : POS_SMOOTH_S;
    const kPos = 1 - Math.exp(-dt / posTau);
    const kZoom = 1 - Math.exp(-dt / ZOOM_SMOOTH_S);
    this.x += (want.x - this.x) * kPos;
    this.y += (want.y - this.y) * kPos;
    // Zoom is smoothed in log space so a change of 2x feels the same at any size.
    this.scale = Math.exp(Math.log(this.scale) + (Math.log(target) - Math.log(this.scale)) * kZoom);
  }

  /** The framing wanted this frame: { x, y, scale (px/km, before player zoom), mode }. */
  desired(game, input) {
    const sys = game.system;
    const ship = game.ship;
    const short = Math.min(this.w, this.h);
    if (!sys || !ship) {
      return { x: 0, y: 0, scale: (short * 0.45) / 1e5, mode: 'idle' };
    }
    if (input.has('system')) {
      const span = Math.max(sys.outerRadius * 1.15, 1000);
      return { x: 0, y: 0, scale: (short * 0.46) / span, mode: 'system' };
    }
    const guide = game.guide;
    const impact = guide.impact;
    if (ship.landed) {
      return {
        x: ship.x,
        y: ship.y,
        scale: Math.min(MAX_SCALE, (short * LANDED_SHIP_FRACTION) / SHIP.LENGTH),
        mode: 'landed',
      };
    }
    if (impact && impact.eta < CLOSE_EVENT_S) {
      // Frame the impact site with the ship, so the approach is visible up close.
      const ix = impact.x;
      const iy = impact.y;
      const span = Math.max(Math.hypot(ship.x - ix, ship.y - iy) * 1.6, 150);
      return { x: ix, y: iy, scale: Math.min(MAX_SCALE, (short * 0.42) / span), mode: 'close' };
    }

    // Automatic framing: everything the player needs to see, with some room.
    let minX = ship.x;
    let maxX = ship.x;
    let minY = ship.y;
    let maxY = ship.y;
    const add = (x, y) => {
      if (x < minX) minX = x;
      if (x > maxX) maxX = x;
      if (y < minY) minY = y;
      if (y > maxY) maxY = y;
    };
    if (guide.target) add(guide.target.x, guide.target.y);
    if (guide.approach) add(guide.approach.tx, guide.approach.ty);
    if (impact) add(impact.x, impact.y);
    if (ship.ref >= 0) {
      // Keep the reference body in view, so the ship's surroundings read clearly.
      const o = 4 * ship.ref;
      const bx = game.flight.now[o];
      const by = game.flight.now[o + 1];
      const r = sys.radius[ship.ref] * 1.2;
      add(bx - r, by - r);
      add(bx + r, by + r);
    }
    const span = Math.max(maxX - minX, maxY - minY, MIN_SPAN_KM);
    const scale = Math.min(MAX_SCALE, (short * VIEW.FRAME_FILL) / span);
    return {
      x: (minX + maxX) / 2,
      y: (minY + maxY) / 2,
      scale,
      mode: 'auto',
    };
  }

  /** World (km) to screen (css px). */
  toScreenX(x) {
    return this.w / 2 + (x - this.x) * this.scale;
  }

  toScreenY(y) {
    return this.h / 2 - (y - this.y) * this.scale;
  }
}
