/* Escape-V — flight guidance.
 *
 * Primary guidance (cyan): the predicted path in the frame of the solar
 *   system's centre, with time marks, and how it meets the target (encounter
 *   or closest approach, with a ghost of the target where it will be).
 * Secondary guidance (amber): the same prediction drawn relative to the body
 *   with the strongest pull (the sphere of influence the ship is in), with
 *   periapsis/apoapsis, the SOI boundary, and upcoming moon/planet encounters
 *   drawn around a ghost of that body. When the reference body changes the old
 *   frame fades out and the new one fades in.
 * Plus: impact marker with time/speed/verdict, landing burn cue, heading ring
 *   with prograde/retrograde/target markers, target brackets and edge arrows. */
(function (EV) {
  'use strict';
  const CFG = EV.CFG;
  const H = CFG.H;
  const { TAU, clamp, smoothstep, wrapAngle, fmtDist, fmtSpeed, fmtTime } = EV.U;
  const { COL, FONT } = EV.Render;
  const { surfaceR } = EV.Universe;

  // ------------------------------------------------------------ analysis
  /** Per-frame analysis of the predicted path, shared by guidance and HUD. */
  function analyze(g) {
    const pred = g.pred;
    const A = { impact: null, tImpact: Infinity, verdict: null, pe: null, ap: null, ca: null, enc: null, burn: null, touchdownOff: null };
    if (pred.len < 2) return A;
    const sys = g.sys, eph = g.world.eph, cap = pred.cap;
    const n0 = pred.n0, last = pred.lastStep;
    const tNow = g.t;

    // impact verdict
    const im = pred.impact;
    if (im) {
      A.impact = im;
      A.tImpact = im.step * H - tNow;
      if (im.kind === 'rock') {
        A.verdict = CFG.HAZARD.debrisDamage * im.speed >= g.ship.hull ? 'fatal' : 'risky';
      } else {
        const b = sys.bodies[im.body];
        if (b.kind === 'star' || b.gas) A.verdict = 'fatal';
        else {
          const tilt = Math.abs(wrapAngle(g.ship.angle - im.normal)) * 180 / Math.PI;
          A.tilt = tilt;
          A.verdict = g.ship.assessTouchdown(im.speed, tilt).verdict;
          A.speedVerdict = g.ship.assessTouchdown(im.speed, 0).verdict;
        }
      }
      A.imminent = A.tImpact < CFG.PRED.imminent && A.verdict !== 'safe' && (g.vSpeed < -0.5 || im.kind === 'rock');
      // while auto-land is flying, only shout if it is clearly losing
      if (A.imminent && g.ship.auto === 'land' && g.ship.fuel > 0) A.imminent = A.tImpact < 3 && A.speedVerdict === 'fatal';
    }

    // periapsis / apoapsis in the current reference body's frame
    const B0 = g.ship.st.dom;
    if (B0 >= 0) {
      const R = sys.bodies[B0].R;
      let dPrev = -1, dPrev2 = -1;
      for (let k = n0; k <= last; k++) {
        const d0 = pred.dom[k % cap];
        if (d0 !== B0 && sys.bodies[d0] && sys.bodies[d0].parent !== B0) break;
        if (d0 !== B0) break;
        const o = eph.slot(k);
        const d = Math.hypot(pred.px[k % cap] - eph.X[o + B0], pred.py[k % cap] - eph.Y[o + B0]);
        if (dPrev2 >= 0) {
          if (!A.pe && dPrev < dPrev2 && dPrev <= d) A.pe = { k: k - 1, alt: dPrev - R };
          if (!A.ap && dPrev > dPrev2 && dPrev >= d) A.ap = { k: k - 1, alt: dPrev - R };
          if (A.pe && A.ap) break;
        }
        dPrev2 = dPrev; dPrev = d;
      }
    }

    // meeting the target
    const T = g.target;
    if (T && T.posAt && !T.isSystem) {
      let best = Infinity, bestK = -1;
      const encBody = T.body >= 0 && (T.kind === 'body') ? T.body : -1;
      let encK = -1, encMin = Infinity, encMinK = -1;
      const tmp = { x: 0, y: 0 };
      const stride = pred.len > 6000 ? 2 : 1;
      for (let k = n0; k <= last; k += stride) {
        T.posAt(k, tmp);
        const i = k % cap;
        const d = Math.hypot(pred.px[i] - tmp.x, pred.py[i] - tmp.y);
        if (d < best) { best = d; bestK = k; }
        if (encBody >= 0 && pred.dom[i] === encBody) {
          if (encK < 0) encK = k;
          if (d < encMin) { encMin = d; encMinK = k; }
        }
      }
      if (bestK >= 0) A.ca = { k: bestK, d: best, t: bestK * H - tNow };
      if (encK >= 0) A.enc = { k: encK, t: encK * H - tNow, peK: encMinK, peAlt: encMin - sys.bodies[encBody].R, already: g.ship.st.dom === encBody || sys.bodies[g.ship.st.dom] && sys.bodies[g.ship.st.dom].parent === encBody };
      // landing on the target's body: distance from the touchdown point to the pad/site
      if (im && im.kind === 'body' && (T.kind === 'station' || T.kind === 'site') && im.body === T.body) {
        const b = sys.bodies[T.body];
        A.touchdownOff = Math.abs(wrapAngle(im.ang - T.ang)) * b.R;
      }
    }

    // landing burn cue: when to start a full retro burn to stop before the ground
    if (im && im.kind === 'body' && !g.ship.landed) {
      const b = sys.bodies[im.body];
      if (b.landable && A.tImpact < 60) {
        const aMax = g.ship.maxAccel;
        const gs = b.g;
        const aNet = aMax * 0.92 - gs;
        A.aNet = aNet;
        if (aNet > 0.2) {
          const v = im.speed;
          const need = v * 0.35 + (v * v) / (2 * aNet);
          // walk back from the impact along the body-relative path
          let acc = 0, kb = -1;
          let qx = 0, qy = 0;
          for (let k = im.step; k > n0; k--) {
            const o = eph.slot(k);
            const x = pred.px[k % cap] - eph.X[o + im.body], y = pred.py[k % cap] - eph.Y[o + im.body];
            if (k < im.step) acc += Math.hypot(x - qx, y - qy);
            qx = x; qy = y;
            if (acc >= need) { kb = k; break; }
          }
          A.burn = kb >= 0 ? { k: kb, t: kb * H - tNow } : { k: n0, t: 0, late: true };
        } else A.burn = { tooHeavy: true };
      }
    }
    return A;
  }

  // ------------------------------------------------------------ drawing helpers
  class PathPen {
    constructor(ctx) { this.ctx = ctx; this.n = 0; this.lx = 0; this.ly = 0; }
    begin() { this.ctx.beginPath(); this.n = 0; }
    pt(x, y, force) {
      if (this.n === 0) { this.ctx.moveTo(x, y); this.lx = x; this.ly = y; this.n = 1; return; }
      const dx = x - this.lx, dy = y - this.ly;
      if (force || dx * dx + dy * dy > 4) { this.ctx.lineTo(x, y); this.lx = x; this.ly = y; this.n++; }
    }
  }

  function label(ctx, text, x, y, color, align, bg) {
    ctx.font = `11px ${FONT}`;
    ctx.textAlign = align || 'left';
    ctx.textBaseline = 'middle';
    if (bg !== false) {
      const w = ctx.measureText(text).width;
      const x0 = align === 'center' ? x - w / 2 : align === 'right' ? x - w : x;
      ctx.fillStyle = 'rgba(5,8,15,0.72)';
      ctx.fillRect(x0 - 3, y - 8, w + 6, 16);
    }
    ctx.fillStyle = color;
    ctx.fillText(text, x, y);
  }

  function verdictColor(v) { return v === 'safe' ? COL.ok : v === 'risky' ? COL.warn : COL.bad; }

  /** "Nice" time-mark interval so marks are ~110 px apart on screen for speed v (m/s). */
  function tickInterval(v, scale, prev) {
    const pxPerSec = Math.max(1e-3, v * scale);
    const want = 110 / pxPerSec;
    const nice = [2, 5, 10, 15, 30, 60, 120, 300];
    let best = nice[nice.length - 1];
    for (const c of nice) if (c >= want) { best = c; break; }
    // hysteresis: keep the previous interval unless it's clearly wrong
    if (prev && prev / want > 0.6 && prev / want < 3.5) return prev;
    return best;
  }

  // ------------------------------------------------------------ guidance
  class Guidance {
    constructor(renderer) {
      this.r = renderer;
      this.ctx = renderer.ctx;
      this.prevDom = -2;
      this.fadeDom = -2;
      this.fadeT = 0;
      this.tickP = 0;
      this.tickS = 0;
    }

    /** Called every frame before drawing; handles reference-frame crossfades. */
    update(g, dt) {
      const d = g.ship.st.dom;
      if (this.prevDom === -2) this.prevDom = d;
      if (d !== this.prevDom) {
        this.fadeDom = this.prevDom;
        this.fadeT = 1;
        this.prevDom = d;
        this.flashT = 2.5;
      }
      this.fadeT = Math.max(0, this.fadeT - dt / 0.9);
      this.flashT = Math.max(0, (this.flashT || 0) - dt);
    }

    draw(g, A) {
      const ctx = this.ctx;
      const cam = g.cam;
      const B0 = g.ship.st.dom;
      const sys = g.sys;
      ctx.save();
      ctx.lineCap = 'round';
      ctx.lineJoin = 'round';
      // emphasis: secondary dominates when the reference body's sphere is large on screen
      let secW = 0;
      if (B0 >= 0) secW = smoothstep(50, 180, sys.bodies[B0].soi * cam.scale);
      const primA = g.systemView ? 1 : 1 - 0.85 * secW;
      const secA = g.systemView ? 0.35 : Math.max(0.35, secW);

      this.drawSOI(g, B0, secA);
      if (g.pred.len > 1 && !g.ship.landed && !g.ship.dead) {
        this.tickP = tickInterval(Math.hypot(g.ship.st.vx, g.ship.st.vy), cam.scale, this.tickP);
        this.drawPrimary(g, A, primA);
        if (this.fadeT > 0 && this.fadeDom !== B0) this.drawSecondary(g, A, this.fadeDom, secA * this.fadeT, false);
        this.drawSecondary(g, A, B0, secA * (1 - this.fadeT * 0.8), true);
        this.drawMeeting(g, A, B0, secW);
      }
      this.drawImpact(g, A);
      this.drawEscape(g);
      ctx.restore();
    }

    drawSOI(g, B0, a) {
      const ctx = this.ctx, cam = g.cam;
      const flash = this.flashT > 0 ? 0.5 + 0.5 * Math.sin(this.flashT * 10) : 0;
      if (B0 >= 0) {
        const b = g.sys.bodies[B0];
        const x = cam.sx(g.P.x[B0]), y = cam.sy(g.P.y[B0]);
        const r = b.soi * cam.scale;
        if (r > 12 && r < 40000) {
          ctx.save();
          ctx.strokeStyle = COL.secondary;
          ctx.globalAlpha = 0.3 * a + 0.6 * flash;
          ctx.setLineDash([4, 7]);
          ctx.lineWidth = 1 + flash;
          ctx.beginPath(); ctx.arc(x, y, r, 0, TAU); ctx.stroke();
          ctx.restore();
          // label on the ring
          const ang = -Math.PI / 4;
          if (r < Math.hypot(this.r.w, this.r.h)) label(ctx, `SOI ${b.name.toUpperCase()}`, x + Math.cos(ang) * r + 4, y + Math.sin(ang) * r, `rgba(255,181,71,${0.45 + 0.5 * flash})`, 'left', false);
        }
      }
      // target body's sphere
      const T = g.target;
      if (T && T.kind === 'body' && T.body !== B0) {
        const b = g.sys.bodies[T.body];
        if (b.soi > 0) {
          const x = cam.sx(g.P.x[b.i]), y = cam.sy(g.P.y[b.i]);
          const r = b.soi * cam.scale;
          if (r > 8 && r < 40000) {
            ctx.save();
            ctx.strokeStyle = COL.target; ctx.globalAlpha = 0.35; ctx.setLineDash([3, 8]);
            ctx.beginPath(); ctx.arc(x, y, r, 0, TAU); ctx.stroke();
            ctx.restore();
          }
        }
      }
    }

    /** Primary: absolute (system-centre) frame, with time marks. */
    drawPrimary(g, A, alpha) {
      const ctx = this.ctx, cam = g.cam, pred = g.pred, cap = pred.cap;
      const n0 = pred.n0, last = pred.lastStep;
      const pen = new PathPen(ctx);
      ctx.strokeStyle = COL.primary;
      ctx.globalAlpha = alpha;
      ctx.lineWidth = 1.6;
      // fade toward the end in a few chunks
      const chunks = 4;
      const per = Math.ceil((last - n0) / chunks);
      let k = n0;
      for (let c = 0; c < chunks && k < last; c++) {
        ctx.globalAlpha = alpha * (1 - c * 0.18);
        pen.begin();
        if (c === 0) pen.pt(cam.sx(g.shipX), cam.sy(g.shipY), true);
        const end = Math.min(last, k + per);
        for (; k <= end; k++) { const i = k % cap; pen.pt(cam.sx(pred.px[i]), cam.sy(pred.py[i]), k === end); }
        k = end;
        ctx.stroke();
      }
      // time marks anchored to absolute times
      const dt = this.tickP;
      const step = Math.round(dt / H);
      const first = Math.ceil((n0 + 1) / step) * step;
      ctx.globalAlpha = alpha;
      if (alpha < 0.3) { ctx.globalAlpha = 1; return; }
      let count = 0;
      const placed = [];
      for (let kk = first; kk <= last && count < 8; kk += step, count++) {
        if (kk * H - g.t < 0.5) continue;
        const i = kk % cap;
        const x = cam.sx(pred.px[i]), y = cam.sy(pred.py[i]);
        // looping paths would stack marks on top of each other: keep the earliest
        if (placed.some((q) => Math.hypot(q.x - x, q.y - y) < 30)) continue;
        placed.push({ x, y });
        const j = (kk + 1) % cap;
        const tx = pred.px[j] - pred.px[i], ty = pred.py[j] - pred.py[i];
        const tl = Math.hypot(tx, ty) || 1;
        const nx = -ty / tl, ny = -tx / tl;  // screen-space normal (y flipped)
        ctx.strokeStyle = COL.primary;
        ctx.lineWidth = 1.5;
        ctx.beginPath(); ctx.moveTo(x - nx * 5, y - ny * 5); ctx.lineTo(x + nx * 5, y + ny * 5); ctx.stroke();
        const secs = Math.round(kk * H - g.t);
        label(ctx, `${secs}s`, x + nx * 9, y + ny * 9, 'rgba(150,225,255,0.9)', nx >= 0 ? 'left' : 'right', false);
      }
      ctx.globalAlpha = 1;
    }

    /**
     * Secondary: path relative to body B0 (or, from open space, relative to
     * each upcoming encounter), chained continuously through moon encounters.
     */
    drawSecondary(g, A, B0, alpha, main) {
      if (alpha < 0.02) return;
      const ctx = this.ctx, cam = g.cam, pred = g.pred, cap = pred.cap, sys = g.sys, eph = g.world.eph;
      const n0 = pred.n0, last = pred.lastStep;
      let F = B0;                                     // current drawing frame body
      let ax = B0 >= 0 ? g.P.x[B0] : 0, ay = B0 >= 0 ? g.P.y[B0] : 0;  // drawn = pos - F_k + anchor
      let root = B0;                                  // subtree we keep drawing in
      let drawing = B0 >= 0;
      const pen = new PathPen(ctx);
      const ghosts = [];
      let encMin = null;
      if (main) this.tickS = tickInterval(Math.hypot(g.refVX, g.refVY), cam.scale, this.tickS);
      const tickStep = Math.round(this.tickS / H) || 0;
      const ticks = [];
      const inTree = (d, r) => d === r || (d >= 0 && sys.bodies[d].parent === r);
      ctx.globalAlpha = alpha;
      ctx.lineWidth = 1.8;
      const segColor = () => (F === B0 ? COL.secondary : COL.encounter);
      ctx.strokeStyle = segColor();
      pen.begin();
      if (drawing) pen.pt(cam.sx(g.shipX), cam.sy(g.shipY), true);
      let Fx = 0, Fy = 0;
      for (let k = n0; k <= last; k++) {
        const i = k % cap;
        const d = pred.dom[i];
        const o = eph.slot(k);
        if (d !== F) {
          const px0 = pred.px[i], py0 = pred.py[i];
          const curX = px0 - (F >= 0 ? eph.X[o + F] : 0) + ax;
          const curY = py0 - (F >= 0 ? eph.Y[o + F] : 0) + ay;
          if (drawing && inTree(d, root)) {
            // stay in this tree: re-anchor so the drawing is continuous
          } else if (!drawing && B0 < 0 && d >= 0) {
            drawing = true; root = d; pen.begin(); ctx.strokeStyle = COL.encounter;
          } else if (drawing) {
            break;
          } else {
            continue;
          }
          if (pen.n > 0) { pen.pt(cam.sx(curX), cam.sy(curY), true); ctx.stroke(); }
          F = d;
          ax = curX - px0 + (F >= 0 ? eph.X[o + F] : 0);
          ay = curY - py0 + (F >= 0 ? eph.Y[o + F] : 0);
          if (F >= 0 && F !== B0) ghosts.push({ b: F, x: ax, y: ay, k });
          ctx.strokeStyle = segColor();
          pen.begin();
          pen.pt(cam.sx(curX), cam.sy(curY), true);
        }
        if (!drawing) continue;
        Fx = F >= 0 ? eph.X[o + F] : 0; Fy = F >= 0 ? eph.Y[o + F] : 0;
        const wx = pred.px[i] - Fx + ax, wy = pred.py[i] - Fy + ay;
        pen.pt(cam.sx(wx), cam.sy(wy), k === last);
        if (F >= 0 && F !== B0) {
          const dd = Math.hypot(pred.px[i] - Fx, pred.py[i] - Fy);
          if (!encMin || dd < encMin.d) encMin = { d: dd, x: wx, y: wy, b: F };
        }
        if (main && tickStep > 0 && k > n0 && k % tickStep === 0 && ticks.length < 8 && k * H - g.t >= 0.5) ticks.push({ x: wx, y: wy, k });
      }
      if (pen.n > 0) ctx.stroke();

      // ghosts of encounter bodies where they will be
      for (const gh of ghosts) {
        const b = sys.bodies[gh.b];
        const x = cam.sx(gh.x), y = cam.sy(gh.y);
        const r = Math.max(4, b.R * cam.scale);
        ctx.save();
        ctx.globalAlpha = alpha * 0.8;
        ctx.strokeStyle = COL.encounter;
        ctx.setLineDash([3, 4]);
        ctx.beginPath(); ctx.arc(x, y, r, 0, TAU); ctx.stroke();
        if (b.soi * cam.scale > 10) { ctx.globalAlpha = alpha * 0.35; ctx.beginPath(); ctx.arc(x, y, b.soi * cam.scale, 0, TAU); ctx.stroke(); }
        ctx.restore();
        ctx.globalAlpha = alpha;
        label(ctx, `${b.name.toUpperCase()} in ${fmtTime(gh.k * H - g.t)}`, x, y - r - 10, COL.encounter, 'center');
      }
      if (encMin && main) {
        const b = sys.bodies[encMin.b];
        const alt = encMin.d - b.R;
        const x = cam.sx(encMin.x), y = cam.sy(encMin.y);
        ctx.fillStyle = COL.encounter;
        ctx.beginPath(); ctx.arc(x, y, 3, 0, TAU); ctx.fill();
        if (alt > 0) label(ctx, `Pe ${fmtDist(alt)}`, x + 7, y, COL.encounter);
      }
      // periapsis / apoapsis of the reference orbit
      const marks = [];
      if (main && B0 >= 0) {
        const b = sys.bodies[B0];
        for (const [m, name] of [[A.pe, 'Pe'], [A.ap, 'Ap']]) {
          if (!m) continue;
          const o = eph.slot(m.k), i = m.k % cap;
          const wx = pred.px[i] - eph.X[o + B0] + g.P.x[B0], wy = pred.py[i] - eph.Y[o + B0] + g.P.y[B0];
          const x = cam.sx(wx), y = cam.sy(wy);
          marks.push({ x, y });
          ctx.globalAlpha = alpha;
          ctx.fillStyle = COL.secondary;
          ctx.beginPath(); ctx.arc(x, y, 3.2, 0, TAU); ctx.fill();
          const dirx = wx - g.P.x[B0], diry = wy - g.P.y[B0];
          const dl = Math.hypot(dirx, diry) || 1;
          label(ctx, `${name} ${fmtDist(m.alt)}`, x + (dirx / dl) * 10, y - (diry / dl) * 10, m.alt < (b.terrain ? b.terrain.max : 0) ? COL.bad : COL.secondary, dirx >= 0 ? 'left' : 'right');
        }
      }
      // time marks on the reference path
      if (main && ticks.length && B0 >= 0) {
        ctx.globalAlpha = alpha * 0.9;
        // a closed orbit brings later marks back onto earlier ones: keep the earliest,
        // and keep clear of the Pe/Ap labels
        for (const tk of ticks) {
          const x = cam.sx(tk.x), y = cam.sy(tk.y);
          if (marks.some((q) => Math.hypot(q.x - x, q.y - y) < 34)) continue;
          marks.push({ x, y });
          ctx.fillStyle = COL.secondary;
          ctx.fillRect(x - 2, y - 2, 4, 4);
          label(ctx, `${Math.round(tk.k * H - g.t)}s`, x + 6, y - 6, 'rgba(255,200,120,0.85)', 'left', false);
        }
      }
      ctx.globalAlpha = 1;
    }

    /** How the path meets the target: closest approach with a target ghost. */
    drawMeeting(g, A, B0, secW) {
      const T = g.target;
      if (!T || !A.ca || T.isSystem) return;
      if (A.enc && T.kind === 'body') {
        if (A.enc.already) return;
        // encounter ghost is drawn by the secondary path; add the headline near it
        return;
      }
      if (A.touchdownOff !== null && A.touchdownOff !== undefined) return;
      const ctx = this.ctx, cam = g.cam, pred = g.pred, eph = g.world.eph;
      const k = A.ca.k, i = k % pred.cap, o = eph.slot(k);
      // draw in the reference frame when the target shares it, else in the system frame
      let fx = 0, fy = 0;
      const useRef = B0 >= 0 && secW > 0.5;
      if (useRef) { fx = g.P.x[B0] - eph.X[o + B0]; fy = g.P.y[B0] - eph.Y[o + B0]; }
      const tp = T.posAt(k, { x: 0, y: 0 });
      const sx = cam.sx(pred.px[i] + fx), sy = cam.sy(pred.py[i] + fy);
      const tx = cam.sx(tp.x + fx), ty = cam.sy(tp.y + fy);
      ctx.save();
      ctx.strokeStyle = COL.target;
      ctx.setLineDash([2, 4]);
      ctx.globalAlpha = 0.85;
      ctx.beginPath(); ctx.moveTo(sx, sy); ctx.lineTo(tx, ty); ctx.stroke();
      ctx.setLineDash([]);
      const r = T.kind === 'body' ? Math.max(5, g.sys.bodies[T.body].R * cam.scale) : 5;
      ctx.beginPath(); ctx.arc(tx, ty, r, 0, TAU); ctx.stroke();
      ctx.fillStyle = COL.primary;
      ctx.beginPath(); ctx.arc(sx, sy, 3, 0, TAU); ctx.fill();
      ctx.restore();
      label(ctx, `closest ${fmtDist(A.ca.d)} in ${fmtTime(A.ca.t)}`, (sx + tx) / 2, (sy + ty) / 2 - 12, COL.target, 'center');
    }

    drawImpact(g, A) {
      const im = A.impact;
      this.impactXY = null;
      if (!im || g.ship.landed || g.ship.dead) return;
      const ctx = this.ctx, cam = g.cam;
      let x, y;
      if (im.kind === 'rock') {
        const i = im.step % g.pred.cap;
        x = cam.sx(g.pred.px[i]); y = cam.sy(g.pred.py[i]);
      } else {
        const b = g.sys.bodies[im.body];
        const rr = surfaceR(b, im.ang);
        x = cam.sx(g.P.x[im.body] + rr * Math.cos(im.ang));
        y = cam.sy(g.P.y[im.body] + rr * Math.sin(im.ang));
      }
      this.impactXY = { x, y };
      const col = verdictColor(A.verdict);
      const imminent = A.imminent;
      const blink = imminent ? (Math.sin(g.realTime * 14) > 0 ? 1 : 0.35) : 1;
      ctx.save();
      ctx.globalAlpha = blink;
      ctx.strokeStyle = col;
      ctx.lineWidth = imminent ? 2.5 : 1.6;
      const s = imminent ? 9 : 6;
      ctx.beginPath();
      ctx.moveTo(x - s, y - s); ctx.lineTo(x + s, y + s);
      ctx.moveTo(x + s, y - s); ctx.lineTo(x - s, y + s);
      ctx.stroke();
      ctx.beginPath(); ctx.arc(x, y, s + 4, 0, TAU); ctx.stroke();
      ctx.restore();
      if (g.systemView) return;      // the overview keeps only the marker; the inset shows the close view
      const word = im.kind === 'rock' ? 'DEBRIS' : A.verdict === 'safe' ? 'TOUCHDOWN' : 'IMPACT';
      const vword = A.verdict === 'safe' ? 'SAFE' : A.verdict === 'risky' ? 'ROUGH' : 'FATAL';
      let txt = `${word} ${fmtTime(A.tImpact)} · ${fmtSpeed(im.speed)} · ${vword}`;
      if (A.verdict !== 'fatal' && A.speedVerdict === 'safe' && A.tilt > g.ship.stats.safeTilt) txt += ' (TILT)';
      label(ctx, txt, x, y + (imminent ? 24 : 20), col, 'center');
      if (A.touchdownOff !== null && A.touchdownOff !== undefined && g.target) {
        const ok = A.touchdownOff < CFG.LANDING.siteRadius;
        label(ctx, ok ? `on target ✓` : `${fmtDist(A.touchdownOff)} from ${g.target.short || 'target'}`, x, y + (imminent ? 40 : 36), ok ? COL.ok : COL.target, 'center');
      }
    }

    /** Escape guidance toward a target star system. */
    drawEscape(g) {
      const T = g.target;
      if (!T || !T.isSystem) return;
      const ctx = this.ctx, cam = g.cam;
      const R = g.sys.edgeR;
      const a = T.dir;
      const cone = CFG.STELLAR.coneDeg * Math.PI / 180;
      const cx = cam.sx(0), cy = cam.sy(0);
      const rpx = R * cam.scale;
      ctx.save();
      // cone wedge
      ctx.fillStyle = 'rgba(232,146,255,0.06)';
      ctx.beginPath();
      ctx.moveTo(cx, cy);
      ctx.arc(cx, cy, rpx * 1.15, -(a + cone), -(a - cone));
      ctx.closePath();
      ctx.fill();
      // cone edges (faint) and the centre line (towards the star)
      ctx.setLineDash([3, 7]);
      ctx.strokeStyle = 'rgba(232,146,255,0.28)';
      ctx.beginPath();
      for (const e of [a - cone, a + cone]) {
        ctx.moveTo(cx + Math.cos(e) * rpx * 0.3, cy - Math.sin(e) * rpx * 0.3);
        ctx.lineTo(cx + Math.cos(e) * rpx * 1.15, cy - Math.sin(e) * rpx * 1.15);
      }
      ctx.stroke();
      ctx.strokeStyle = 'rgba(232,146,255,0.5)';
      ctx.setLineDash([5, 6]);
      ctx.beginPath();
      ctx.moveTo(cx + Math.cos(a) * rpx * 0.5, cy - Math.sin(a) * rpx * 0.5);
      ctx.lineTo(cx + Math.cos(a) * rpx * 1.15, cy - Math.sin(a) * rpx * 1.15);
      ctx.stroke();
      ctx.restore();
      const ex = cx + Math.cos(a) * rpx * 1.15, ey = cy - Math.sin(a) * rpx * 1.15;
      if (ex > 0 && ey > 0 && ex < this.r.w && ey < this.r.h) label(ctx, `ESCAPE CONE → ${T.name}`, ex, ey, COL.target, 'center');
      // the ship's current escape asymptote
      const es = g.escape;
      if (es && es.dir !== null) {
        const sx = cam.sx(g.shipX), sy = cam.sy(g.shipY);
        ctx.save();
        ctx.strokeStyle = es.ok ? COL.ok : 'rgba(255,255,255,0.45)';
        ctx.setLineDash([2, 5]);
        ctx.beginPath(); ctx.moveTo(sx, sy); ctx.lineTo(sx + Math.cos(es.dir) * 160, sy - Math.sin(es.dir) * 160); ctx.stroke();
        ctx.restore();
      }
    }

    /** Ring around the ship: heading, prograde/retrograde, target direction, landing cue. */
    drawShipRing(g, A) {
      if (g.ship.dead) return;
      const ctx = this.ctx, cam = g.cam;
      const x = cam.sx(g.shipX), y = cam.sy(g.shipY);
      const shipPx = EV.CFG.SHIP.length * cam.scale;
      const R = Math.max(30, shipPx * 0.85);
      ctx.save();
      ctx.strokeStyle = 'rgba(200,220,255,0.16)';
      ctx.lineWidth = 1;
      ctx.beginPath(); ctx.arc(x, y, R, 0, TAU); ctx.stroke();
      // heading tick
      const ha = g.shipAngle;
      ctx.strokeStyle = 'rgba(255,255,255,0.75)';
      ctx.lineWidth = 2;
      ctx.beginPath(); ctx.moveTo(x + Math.cos(ha) * (R - 5), y - Math.sin(ha) * (R - 5)); ctx.lineTo(x + Math.cos(ha) * (R + 5), y - Math.sin(ha) * (R + 5)); ctx.stroke();
      // prograde / retrograde (relative to the reference body)
      const v = Math.hypot(g.refVX, g.refVY);
      if (v > 0.3 && !g.ship.landed) {
        const pa = Math.atan2(g.refVY, g.refVX);
        const px = x + Math.cos(pa) * (R + 11), py = y - Math.sin(pa) * (R + 11);
        ctx.strokeStyle = COL.ok; ctx.lineWidth = 1.6;
        ctx.beginPath(); ctx.arc(px, py, 4.5, 0, TAU); ctx.stroke();
        ctx.beginPath(); ctx.moveTo(px + Math.cos(pa) * 4.5, py - Math.sin(pa) * 4.5); ctx.lineTo(px + Math.cos(pa) * 9, py - Math.sin(pa) * 9);
        ctx.moveTo(px + Math.cos(pa + 1.57) * 4.5, py - Math.sin(pa + 1.57) * 4.5); ctx.lineTo(px + Math.cos(pa + 1.57) * 8, py - Math.sin(pa + 1.57) * 8);
        ctx.moveTo(px + Math.cos(pa - 1.57) * 4.5, py - Math.sin(pa - 1.57) * 4.5); ctx.lineTo(px + Math.cos(pa - 1.57) * 8, py - Math.sin(pa - 1.57) * 8);
        ctx.stroke();
        const ra = pa + Math.PI;
        const rx = x + Math.cos(ra) * (R + 11), ry = y - Math.sin(ra) * (R + 11);
        ctx.beginPath(); ctx.arc(rx, ry, 4.5, 0, TAU);
        ctx.moveTo(rx - 3.2, ry - 3.2); ctx.lineTo(rx + 3.2, ry + 3.2); ctx.moveTo(rx + 3.2, ry - 3.2); ctx.lineTo(rx - 3.2, ry + 3.2);
        ctx.stroke();
      }
      // target direction
      if (g.target && g.target.x !== undefined) {
        const ta = g.target.isSystem ? g.target.dir : Math.atan2(g.target.y - g.shipY, g.target.x - g.shipX);
        const tx = x + Math.cos(ta) * (R + 3), ty = y - Math.sin(ta) * (R + 3);
        ctx.fillStyle = COL.target;
        ctx.save(); ctx.translate(tx, ty); ctx.rotate(-ta); ctx.beginPath(); ctx.moveTo(6, 0); ctx.lineTo(0, -4); ctx.lineTo(-2, 0); ctx.lineTo(0, 4); ctx.closePath(); ctx.fill(); ctx.restore();
      }
      ctx.restore();

      // landing cue next to the ship
      if (A.burn && A.impact && !g.ship.landed && g.vSpeed < 0 && !g.systemView) {
        let txt = null, col = COL.warn;
        if (A.burn.tooHeavy) { txt = 'TOO HEAVY TO LAND HERE'; col = COL.bad; }
        else if (A.verdict !== 'safe') {
          if (A.burn.late || A.burn.t <= 0.05) { txt = 'BURN NOW'; col = Math.sin(g.realTime * 12) > 0 ? COL.bad : COL.warn; }
          else if (A.burn.t < 12) txt = `BURN IN ${A.burn.t.toFixed(1)} s`;
        }
        // right of the ship, or left when the screen edge is too close
        let limit = this.r.w;
        const ir = g.insetRect;
        if (ir && y + 30 > ir.top && y - 30 < ir.bottom + 16) limit = Math.min(limit, ir.left - 6);
        const right = x + R + 175 < limit;
        const lx = right ? x + R + 16 : x - R - 16, al = right ? 'left' : 'right';
        if (txt) label(ctx, txt, lx, y - 16, col, al);
        if (A.tImpact < 30) {
          label(ctx, `↓ ${fmtSpeed(g.vSpeed < 0 ? -g.vSpeed : g.vSpeed)}${g.vSpeed > 0 ? ' up' : ''}  → ${fmtSpeed(Math.abs(g.hSpeed))}`, lx, y + 2, 'rgba(220,235,255,0.9)', al);
          label(ctx, `ALT ${fmtDist(g.alt)}`, lx, y + 20, 'rgba(220,235,255,0.9)', al);
        }
      }
    }

    /** Target brackets on screen, or an arrow at the edge when off screen. */
    drawTarget(g) {
      const T = g.target;
      if (!T || T.isSystem || T.x === undefined) return;
      const ctx = this.ctx, cam = g.cam, v = cam.view;
      let x = cam.sx(T.x), y = cam.sy(T.y);
      const r = Math.max(9, (T.r || 0) * cam.scale + 6);
      const dist = Math.hypot(T.x - g.shipX, T.y - g.shipY);
      const closing = T.closing;
      const info = `${fmtDist(T.surfDist !== undefined ? T.surfDist : dist)}  ${closing >= 0 ? '▼' : '▲'} ${fmtSpeed(Math.abs(closing))}`;
      const m = 26;
      const inside = x > v.x0 + m && x < v.x1 - m && y > v.y0 + m && y < v.y1 - m;
      if (!inside && T.kind === 'body') {
        // a body whose disk fills part of the view needs no edge arrow
        const rr = (T.r || 0) * cam.scale;
        const nx = clamp(x, v.x0, v.x1), ny = clamp(y, v.y0, v.y1);
        if (Math.hypot(nx - x, ny - y) < rr) return;
      }
      ctx.save();
      ctx.strokeStyle = COL.target;
      ctx.fillStyle = COL.target;
      ctx.lineWidth = 1.6;
      if (inside) {
        if (r < Math.min(v.w, v.h) * 0.45) {
          const s = r, c = Math.min(8, s * 0.6);
          ctx.beginPath();
          for (const [sx, sy] of [[-1, -1], [1, -1], [1, 1], [-1, 1]]) {
            ctx.moveTo(x + sx * s, y + sy * (s - c)); ctx.lineTo(x + sx * s, y + sy * s); ctx.lineTo(x + sx * (s - c), y + sy * s);
          }
          ctx.stroke();
          // the touchdown label already reports "on target" when they sit together
          const I = this.impactXY;
          if (!I || Math.hypot(I.x - x, I.y - y) > 110) {
            const host = T.body !== undefined ? g.sys.bodies[T.body] : null;
            if (T.kind === 'body' || (host && host.R * cam.scale < 40)) {
              // the body's own name label and mass pips sit below it; keep ours above
              label(ctx, `${T.name.toUpperCase()} · ${info}`, x, y - r - 10, COL.target, 'center');
            } else {
              label(ctx, T.name.toUpperCase(), x, y - r - 10, COL.target, 'center');
              label(ctx, info, x, y + r + 11, COL.target, 'center');
            }
          }
        }
      } else {
        const dx = x - v.mx, dy = y - v.my;
        const k = Math.min((v.w / 2 - m) / Math.abs(dx || 1e-6), (v.h / 2 - m) / Math.abs(dy || 1e-6));
        const ex = v.mx + dx * k, ey = v.my + dy * k;
        const a = Math.atan2(dy, dx);
        ctx.translate(ex, ey);
        ctx.rotate(a);
        ctx.beginPath(); ctx.moveTo(12, 0); ctx.lineTo(-4, -8); ctx.lineTo(-1, 0); ctx.lineTo(-4, 8); ctx.closePath(); ctx.fill();
        ctx.setTransform(this.r.dpr, 0, 0, this.r.dpr, 0, 0);
        const lx = ex - Math.cos(a) * 20, ly = ey - Math.sin(a) * 20;
        const al = Math.cos(a) > 0.3 ? 'right' : Math.cos(a) < -0.3 ? 'left' : 'center';
        label(ctx, T.name.toUpperCase(), lx, ly - 8, COL.target, al);
        label(ctx, info, lx, ly + 8, COL.target, al);
      }
      ctx.restore();
    }
  }

  EV.Guidance = { Guidance, analyze, label, verdictColor };
})(window.EV = window.EV || {});
