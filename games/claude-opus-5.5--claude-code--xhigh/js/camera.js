/* Escape-V — the view. North-up (never rotates), always keeps the ship in view.
 * Automatic framing: ship + target; close on the ship and the ground when
 * landed or about to touch down / hit something; whole system while V is held.
 * The player's zoom is a bias on top of the automatic scale. It relaxes back
 * to automatic when the situation changes (new target, landing, takeoff).
 * Smoothing is done on the offset from the ship, so a fast ship never lags. */
(function (EV) {
  'use strict';
  const C = EV.CFG.CAMERA;
  const { clamp, ease } = EV.U;

  class Camera {
    constructor() {
      this.scale = 1;          // CSS px per metre
      this.offX = 0;           // camera centre minus ship position (m)
      this.offY = 0;
      this.cx = 0;
      this.cy = 0;
      this.bias = 0;           // player zoom, log2 units
      this.context = '';
      this.mode = 'auto';
      this.view = { x0: 0, y0: 0, x1: 100, y1: 100, w: 100, h: 100, mx: 50, my: 50 };
      this.initialized = false;
      this.maxScale = 5;
      this.minScale = 0.001;
      this.fitScale = 1;
    }

    /** Sets the drawable rectangle (CSS px) left free by the HUD. */
    setView(x0, y0, x1, y1) {
      const v = this.view;
      v.x0 = x0; v.y0 = y0; v.x1 = x1; v.y1 = y1;
      v.w = x1 - x0; v.h = y1 - y0; v.mx = (x0 + x1) / 2; v.my = (y0 + y1) / 2;
    }

    /** Player zoom input: factor > 1 zooms in. */
    zoomBy(factor) { this.bias = clamp(this.bias + Math.log2(factor), -14, 14); }

    /** Scale that fits a set of {x,y,r} points (world) around centre (mx,my). */
    fit(points, mx, my) {
      let ex = 1, ey = 1;
      for (const p of points) {
        ex = Math.max(ex, Math.abs(p.x - mx) + (p.r || 0));
        ey = Math.max(ey, Math.abs(p.y - my) + (p.r || 0));
      }
      const v = this.view;
      return Math.min((v.w * C.margin) / (2 * ex), (v.h * C.margin) / (2 * ey));
    }

    /**
     * f: {dt, shipX, shipY, mode: 'close'|'target'|'system', points: [{x,y,r}], context,
     *     systemR, phone, zoomRate}
     */
    update(f) {
      const v = this.view;
      this.maxScale = (f.phone ? C.shipPxPhone : C.shipPx) / EV.CFG.SHIP.length;
      this.minScale = Math.min(v.w, v.h) / (2.6 * f.systemR);
      if (f.zoomRate) this.zoomBy(Math.pow(C.userZoomRate, f.zoomRate * f.dt));
      if (f.context !== this.context) {
        this.context = f.context;
        this.relax = true;
      }
      if (this.relax && !f.zoomRate) {
        this.bias *= 1 - ease(f.dt, 0.5);
        if (Math.abs(this.bias) < 0.01) { this.bias = 0; this.relax = false; }
      }
      if (f.zoomRate) this.relax = false;

      // desired centre (as offset from the ship) and scale
      let mx = f.shipX, my = f.shipY;
      let s;
      if (f.mode === 'system') {
        mx = 0; my = 0;
        const R = Math.max(f.systemR * 1.04, Math.hypot(f.shipX, f.shipY) * 1.08);
        s = Math.min(v.w, v.h) / (2 * R);
      } else {
        const pts = f.points;
        let minX = f.shipX, maxX = f.shipX, minY = f.shipY, maxY = f.shipY;
        for (const p of pts) {
          minX = Math.min(minX, p.x - (p.r || 0)); maxX = Math.max(maxX, p.x + (p.r || 0));
          minY = Math.min(minY, p.y - (p.r || 0)); maxY = Math.max(maxY, p.y + (p.r || 0));
        }
        mx = (minX + maxX) / 2; my = (minY + maxY) / 2;
        s = this.fit([{ x: f.shipX, y: f.shipY, r: f.mode === 'close' ? 22 : 40 }, ...pts], mx, my);
      }
      this.fitScale = clamp(s, this.minScale, this.maxScale);
      const bias = f.mode === 'system' ? 0 : this.bias;
      let target = clamp(this.fitScale * Math.pow(2, bias), this.minScale, this.maxScale);
      // keep the effective bias inside the reachable range (so zooming back is immediate)
      if (f.mode !== 'system') this.bias = clamp(this.bias, Math.log2(this.minScale / this.fitScale) - 0.01, Math.log2(this.maxScale / this.fitScale) + 0.01);
      // zoomed in beyond the framing: slide the centre toward the ship
      const k = Math.min(1, this.fitScale / target);
      let ox = (mx - f.shipX) * k;
      let oy = (my - f.shipY) * k;

      if (!this.initialized) {
        this.scale = target; this.offX = ox; this.offY = oy; this.initialized = true;
      } else {
        const a = ease(f.dt, f.mode === 'system' || this.mode === 'system' ? 0.3 : C.tau);
        this.scale = Math.exp(Math.log(this.scale) + (Math.log(target) - Math.log(this.scale)) * a);
        this.offX += (ox - this.offX) * a;
        this.offY += (oy - this.offY) * a;
      }
      this.mode = f.mode;
      // the ship must stay inside the view
      const limX = (v.w / 2 - 30) / this.scale;
      const limY = (v.h / 2 - 30) / this.scale;
      this.offX = clamp(this.offX, -limX, limX);
      this.offY = clamp(this.offY, -limY, limY);
      this.cx = f.shipX + this.offX;
      this.cy = f.shipY + this.offY;
    }

    get zoomLabel() {
      if (this.mode === 'system') return 'SYSTEM';
      if (Math.abs(this.bias) < 0.05) return 'AUTO';
      const f = Math.pow(2, this.bias);
      return f > 1 ? `IN ×${f.toFixed(1)}` : `OUT ×${(1 / f).toFixed(1)}`;
    }

    sx(x) { return this.view.mx + (x - this.cx) * this.scale; }
    sy(y) { return this.view.my - (y - this.cy) * this.scale; }
  }

  EV.Camera = Camera;
})(window.EV = window.EV || {});
