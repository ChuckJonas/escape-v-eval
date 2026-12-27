/**
 * The camera.
 *
 * Automatic view: frame the ship together with its target (and the point
 * where the predicted path meets it).  On the ground, or when a landing or an
 * impact is near, move in close on the ship and that place instead.
 *
 * The player can zoom at any time, from the ship up to the whole star system.
 * Zooming switches to a manual view centred on the ship (blending towards the
 * system centre when fully zoomed out).  Zooming across the automatic zoom
 * level snaps back to the automatic view, which acts as a detent.  Holding
 * the system-view control shows the whole star system for as long as it is
 * held.
 *
 * Every change is eased; the view never jumps and never rotates.
 */

import { approach, clamp, lerp, smoothstep } from '../core/math';
import type { View } from './view';

export interface CameraInput {
  shipX: number;
  shipY: number;
  /** Extra points the automatic view should contain: target, encounter. Radius in metres. */
  points: Array<{ x: number; y: number; r: number }>;
  /** Close view wanted: landed, or about to land on / hit something. */
  close: boolean;
  /** The place the close view should contain besides the ship (impact or landing point). */
  closeX: number;
  closeY: number;
  /** Radius that contains the whole star system. */
  systemRadius: number;
  /** Zoom control: +1 zoom in, -1 zoom out, 0 none (held keys). */
  zoomDir: number;
  /** Zoom steps from the mouse wheel or a pinch since the last frame (multiplicative factor). */
  zoomFactor: number;
  /** Show the whole star system while true. */
  systemView: boolean;
}

/** Zoom speed of the held keys, in e-folds per second. */
const ZOOM_RATE = 1.5;

export class Camera {
  /** Automatic framing is active. */
  auto = true;
  /** View centre minus ship position, in metres (smoothed). */
  private offX = 0;
  private offY = 0;
  private logZoom = Math.log(4);
  private manualLog = Math.log(4);
  /** 0..1 blend towards the close view (smoothed). */
  private closeness = 1;
  /** The zoom keys are ignored until released (after snapping to the automatic view). */
  private detent = false;
  private started = false;
  /** Zoom level of the automatic view right now, for the HUD. */
  autoZoom = 1;

  /** Jump straight to the target framing on the next update (after a system change). */
  reset(): void {
    this.started = false;
    this.auto = true;
  }

  /** Return to the automatic view (eased). */
  setAuto(): void {
    this.auto = true;
    this.detent = true;
  }

  get zoom(): number {
    return Math.exp(this.logZoom);
  }

  update(view: View, inp: CameraInput, dt: number): void {
    const safe = view.safe;
    const minSide = Math.min(safe.w, safe.h);
    const zoomMax = clamp(minSide / 42, 7, 16);
    const sysRadius = Math.max(inp.systemRadius, Math.hypot(inp.shipX, inp.shipY) * 1.08);
    const zoomSys = minSide / (2 * sysRadius);

    // --- automatic framing: cruise (ship + target) blended with close (ship + ground)
    let minX = inp.shipX;
    let maxX = inp.shipX;
    let minY = inp.shipY;
    let maxY = inp.shipY;
    for (const p of inp.points) {
      minX = Math.min(minX, p.x - p.r);
      maxX = Math.max(maxX, p.x + p.r);
      minY = Math.min(minY, p.y - p.r);
      maxY = Math.max(maxY, p.y + p.r);
    }
    const pad = 1.3;
    const cruiseZoom = clamp(
      Math.min(safe.w / ((maxX - minX) * pad + 40), safe.h / ((maxY - minY) * pad + 40)),
      zoomSys,
      zoomMax * 0.75,
    );
    const cruiseX = (minX + maxX) / 2;
    const cruiseY = (minY + maxY) / 2;

    const closeDx = Math.abs(inp.closeX - inp.shipX);
    const closeDy = Math.abs(inp.closeY - inp.shipY);
    const landedZoom = clamp(minSide / 75, 4.5, zoomMax * 0.75);
    const closeZoom = clamp(
      Math.min(safe.w / (closeDx * 1.9 + 60), safe.h / (closeDy * 1.9 + 60)),
      zoomSys,
      landedZoom,
    );
    const closeX = (inp.shipX + inp.closeX) / 2;
    const closeY = (inp.shipY + inp.closeY) / 2;

    this.closeness = approach(this.closeness, inp.close ? 1 : 0, 1.6, dt);
    const c = smoothstep(0, 1, this.closeness);
    // Never let the close view be wider than the cruise view.
    const autoLog = lerp(Math.log(cruiseZoom), Math.log(Math.max(closeZoom, cruiseZoom)), c);
    const autoX = lerp(cruiseX, closeX, c);
    const autoY = lerp(cruiseY, closeY, c);
    this.autoZoom = Math.exp(autoLog);

    // --- player zoom
    if (inp.zoomDir === 0) this.detent = false;
    const wantsZoom = (inp.zoomDir !== 0 && !this.detent) || inp.zoomFactor !== 1;
    if (wantsZoom && !inp.systemView) {
      if (this.auto) {
        this.auto = false;
        this.manualLog = this.logZoom;
      }
      const before = this.manualLog;
      let next = before;
      if (inp.zoomDir !== 0 && !this.detent) next += inp.zoomDir * ZOOM_RATE * dt;
      if (inp.zoomFactor !== 1) next += Math.log(inp.zoomFactor);
      next = clamp(next, Math.log(zoomSys), Math.log(zoomMax));
      // Crossing the automatic zoom level snaps back to the automatic view.
      const crossed = (before - autoLog) * (next - autoLog) < 0 && Math.abs(before - autoLog) > 0.02;
      if (crossed && inp.zoomFactor === 1) {
        this.auto = true;
        this.detent = true;
      } else {
        this.manualLog = next;
      }
    }

    // --- pick the view to ease towards
    let targetLog: number;
    let targetX: number;
    let targetY: number;
    if (inp.systemView) {
      targetLog = Math.log(zoomSys);
      targetX = 0;
      targetY = 0;
    } else if (this.auto) {
      targetLog = autoLog;
      targetX = autoX;
      targetY = autoY;
    } else {
      targetLog = this.manualLog;
      // Centre on the ship; drift to the system centre when zoomed all the way out.
      const w = 1 - smoothstep(Math.log(zoomSys), Math.log(zoomSys * 2.5), targetLog);
      targetX = lerp(inp.shipX, 0, w);
      targetY = lerp(inp.shipY, 0, w);
    }

    if (!this.started) {
      this.started = true;
      this.logZoom = targetLog;
      this.offX = targetX - inp.shipX;
      this.offY = targetY - inp.shipY;
      this.closeness = inp.close ? 1 : 0;
    } else {
      this.logZoom = approach(this.logZoom, targetLog, 3.2, dt);
      // Ease the offset from the ship, so the ship itself never lags on screen.
      this.offX = approach(this.offX, targetX - inp.shipX, 3.2, dt);
      this.offY = approach(this.offY, targetY - inp.shipY, 3.2, dt);
    }

    view.zoom = Math.exp(this.logZoom);
    view.cx = inp.shipX + this.offX;
    view.cy = inp.shipY + this.offY;

    // The ship always stays inside the free area of the screen.
    const margin = 36;
    const halfW = Math.max(10, safe.w / 2 - margin) / view.zoom;
    const halfH = Math.max(10, safe.h / 2 - margin) / view.zoom;
    view.cx = clamp(view.cx, inp.shipX - halfW, inp.shipX + halfW);
    view.cy = clamp(view.cy, inp.shipY - halfH, inp.shipY + halfH);
  }
}
