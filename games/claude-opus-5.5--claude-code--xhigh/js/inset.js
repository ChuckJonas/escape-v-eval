/* Escape-V — the close-view inset. When the main view is zoomed too far out
 * to see the ship's orientation, this small window shows the ship up close:
 * heading, direction of travel, engine and RCS firing, and the ground nearby. */
(function (EV) {
  'use strict';
  const { TAU } = EV.U;
  const { surfaceR } = EV.Universe;
  const COL = EV.Render.COL;

  class Inset {
    constructor(canvas, wrap) {
      this.canvas = canvas;
      this.wrap = wrap;
      this.ctx = canvas.getContext('2d');
      this.size = 0;
      this.visible = false;
    }

    hide() { if (this.visible) { this.visible = false; this.rect = null; this.wrap.classList.remove('show'); } }

    draw(g) {
      const shipPx = EV.CFG.SHIP.length * g.cam.scale;
      const want = shipPx < EV.CFG.CAMERA.insetShipPx && !g.ship.dead;
      if (!want) { this.hide(); return; }
      if (!this.visible) { this.visible = true; this.wrap.classList.add('show'); this.rect = null; }
      // portrait phone: tuck it under the top panels (and under a warning banner's row)
      const bc = document.body.classList;
      if (bc.contains('phone') && bc.contains('portrait') && g.hudTop) {
        const top = `${Math.round(g.hudTop + 46)}px`;
        if (this.wrap.style.top !== top) { this.wrap.style.top = top; this.rect = null; }
      }
      // screen rectangle, so labels near the ship can keep out of its way
      if (!this.rect || (this.frames = (this.frames || 0) + 1) % 60 === 0) this.rect = this.wrap.getBoundingClientRect();
      const css = this.wrap.clientWidth;
      const dpr = Math.min(window.devicePixelRatio || 1, 3);
      if (this.size !== css * dpr) {
        this.size = css * dpr;
        this.canvas.width = this.canvas.height = Math.round(css * dpr);
      }
      const ctx = this.ctx;
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
      const W = css, c = W / 2;
      ctx.clearRect(0, 0, W, W);
      ctx.save();
      ctx.beginPath(); ctx.arc(c, c, c - 1, 0, TAU); ctx.clip();
      ctx.fillStyle = 'rgba(4,8,16,0.92)';
      ctx.fillRect(0, 0, W, W);
      const ppm = (W * 0.42) / EV.CFG.SHIP.length;
      // nearby surface
      const b = g.sys.bodies[g.ship.landed ? g.ship.landed.body : nearestBody(g)];
      if (b) {
        const bx = g.P.x[b.i], by = g.P.y[b.i];
        const dx = g.shipX - bx, dy = g.shipY - by;
        const d = Math.hypot(dx, dy);
        const viewR = c / ppm;
        if (d - b.R < viewR * 1.5) {
          const a0 = Math.atan2(dy, dx);
          const span = Math.min(Math.PI, (viewR * 1.6) / b.R);
          ctx.beginPath();
          for (let j = 0; j <= 80; j++) {
            const a = a0 - span + (2 * span * j) / 80;
            const r = b.kind === 'star' || b.gas ? b.R : surfaceR(b, a);
            const x = c + (bx + r * Math.cos(a) - g.shipX) * ppm;
            const y = c - (by + r * Math.sin(a) - g.shipY) * ppm;
            if (j === 0) ctx.moveTo(x, y); else ctx.lineTo(x, y);
          }
          ctx.lineTo(c + (bx - g.shipX) * ppm, c - (by - g.shipY) * ppm);
          ctx.closePath();
          ctx.fillStyle = b.colors[1];
          ctx.fill();
          ctx.strokeStyle = b.colors[2];
          ctx.stroke();
        }
      }
      // velocity relative to the reference body
      const v = Math.hypot(g.refVX, g.refVY);
      if (v > 0.2) {
        const a = Math.atan2(g.refVY, g.refVX);
        const L = Math.min(c * 0.85, 14 + Math.log2(1 + v) * 9);
        ctx.strokeStyle = COL.ok; ctx.lineWidth = 2;
        ctx.beginPath(); ctx.moveTo(c, c); ctx.lineTo(c + Math.cos(a) * L, c - Math.sin(a) * L); ctx.stroke();
        ctx.beginPath(); ctx.arc(c + Math.cos(a) * L, c - Math.sin(a) * L, 3, 0, TAU); ctx.stroke();
      }
      EV.Render.drawShip(ctx, c, c, g.shipAngle, ppm, g.ship, { time: g.realTime });
      ctx.restore();
      ctx.strokeStyle = 'rgba(150,200,255,0.5)';
      ctx.lineWidth = 1;
      ctx.beginPath(); ctx.arc(c, c, c - 1, 0, TAU); ctx.stroke();
    }
  }

  function nearestBody(g) {
    let best = -1, bd = Infinity;
    for (const b of g.sys.bodies) {
      const d = Math.hypot(g.shipX - g.P.x[b.i], g.shipY - g.P.y[b.i]) - b.R;
      if (d < bd) { bd = d; best = b.i; }
    }
    return best;
  }

  EV.Inset = Inset;
})(window.EV = window.EV || {});
