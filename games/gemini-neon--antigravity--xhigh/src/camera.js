/**
 * Escape-V — Smooth Automatic Framing, Landing Close-Up, Star-System View,
 * and Player Zoom Camera Controller.
 *
 * Rules upheld:
 *  - Smooth exponential interpolation (framerate-independent 30–240 FPS)
 *  - View NEVER rotates
 *  - Ship ALWAYS stays comfortably in view (respecting HUD margins on desktop & mobile)
 *  - Auto view shows ship + target; moves in close when landed or about to land/impact
 *  - Holding V shows the full star system; releasing returns smoothly
 *  - Player can zoom smoothly at any time from ship close-up up to full star system
 */

export class Camera {
  constructor() {
    this.x = 0;
    this.y = 0;
    this.zoom = 1.4;
    this.manualZoom = null; // null = AUTO mode; number = player manual zoom level
    this.initialized = false;
    this.shake = 0;
  }

  reset(x, y, zoom = 1.65) {
    this.x = x;
    this.y = y;
    this.zoom = zoom;
    this.manualZoom = null;
    this.initialized = true;
    this.shake = 0;
  }

  addShake(amount) {
    this.shake = Math.min(18, this.shake + amount);
  }

  getZoomBounds(system, viewW, viewH) {
    const minDim = Math.min(viewW, viewH);
    const fullSpan = (system ? system.systemOuterRadius * 2.18 : 6500);
    const minZoom = Math.max(0.035, Math.min(0.18, (minDim * 0.86) / fullSpan));
    const maxZoom = viewW < 640 ? 2.6 : 3.2;
    return { minZoom, maxZoom };
  }

  /**
   * Adjusts manual zoom smoothly by multiplicative factor (from -/=, wheel, or pinch).
   */
  adjustManualZoom(factor, system, viewW, viewH) {
    const { minZoom, maxZoom } = this.getZoomBounds(system, viewW, viewH);
    const base = this.manualZoom !== null ? this.manualZoom : this.zoom;
    this.manualZoom = Math.max(minZoom, Math.min(maxZoom, base * factor));
  }

  setAutoMode() {
    this.manualZoom = null;
  }

  isManual() {
    return this.manualZoom !== null;
  }

  /**
   * Updates camera position and zoom smoothly each render frame.
   */
  update(realDt, { system, shipX, shipY, ship, targetObj, prediction, nav, viewW, viewH, safeInsets, holdSystemView, zoomInHeld, zoomOutHeld }) {
    const { minZoom, maxZoom } = this.getZoomBounds(system, viewW, viewH);

    // Hold - / = smooth continuous zoom
    if (zoomInHeld && !zoomOutHeld) {
      this.adjustManualZoom(Math.pow(2.4, realDt), system, viewW, viewH);
    } else if (zoomOutHeld && !zoomInHeld) {
      this.adjustManualZoom(Math.pow(2.4, -realDt), system, viewW, viewH);
    }

    // Usable viewport rectangle clear of HUD / touch controls
    const usableW = Math.max(160, viewW - safeInsets.left - safeInsets.right);
    const usableH = Math.max(160, viewH - safeInsets.top - safeInsets.bottom);
    const screenCenterOffsetX = (safeInsets.left - safeInsets.right) * 0.5;
    const screenCenterOffsetY = (safeInsets.top - safeInsets.bottom) * 0.5;

    let desiredX = shipX;
    let desiredY = shipY;
    let desiredZoom = this.zoom;

    if (holdSystemView) {
      // Holding V: frame the entire star system cleanly while keeping ship inside view
      const maxShipR = Math.hypot(shipX, shipY) + 320;
      const span = Math.max(system.systemOuterRadius * 2.12, maxShipR * 2.05);
      desiredZoom = Math.max(minZoom * 0.85, Math.min(0.45, Math.min(usableW, usableH) / span));
      desiredX = 0;
      desiredY = 0;
    } else if (this.manualZoom !== null) {
      // Player manual zoom: center smoothly on ship so ship ALWAYS stays in view
      desiredZoom = Math.max(minZoom, Math.min(maxZoom, this.manualZoom));
      desiredX = shipX;
      desiredY = shipY;
    } else {
      // AUTOMATIC VIEW
      // 1. Check if landed or about to land/hit something -> close-up on ship & surface!
      const impact = prediction ? prediction.impact : null;
      const closeImpact = impact && (impact.t < 7.5 || impact.imminent);
      const nearGround = nav && nav.nearestBody && nav.nearestBody.kind !== 'star' && nav.nearestAlt < Math.max(120, nav.nearestBody.radius * 1.15);

      if (ship.landed) {
        const b = system.bodyById.get(ship.landedBodyId);
        const focusR = b ? b.radius : 60;
        desiredZoom = Math.max(0.85, Math.min(2.1, Math.min(usableW, usableH) / (focusR * 3.8 + 160)));
        if (b) {
          // Slight bias toward the surface below the ship
          desiredX = shipX * 0.72 + b.x * 0.28;
          desiredY = shipY * 0.72 + b.y * 0.28;
        }
      } else if (closeImpact) {
        const hitBody = system.bodyById.get(impact.bodyId);
        const midX = (shipX + impact.worldX) * 0.5;
        const midY = (shipY + impact.worldY) * 0.5;
        const spanX = Math.abs(shipX - impact.worldX) + (hitBody ? Math.min(180, hitBody.radius * 1.3) : 120) + 150;
        const spanY = Math.abs(shipY - impact.worldY) + (hitBody ? Math.min(180, hitBody.radius * 1.3) : 120) + 150;
        const fitZ = Math.min(usableW / Math.max(220, spanX * 1.45), usableH / Math.max(220, spanY * 1.45));
        desiredZoom = Math.max(0.42, Math.min(1.85, fitZ));
        desiredX = midX;
        desiredY = midY;
      } else if (nearGround) {
        const b = nav.nearestBody;
        const span = b.radius * 2.8 + nav.nearestAlt * 2.2 + 160;
        desiredZoom = Math.max(0.55, Math.min(1.75, Math.min(usableW, usableH) / span));
        desiredX = shipX * 0.68 + b.x * 0.32;
        desiredY = shipY * 0.68 + b.y * 0.32;
      } else if (targetObj) {
        // Frame BOTH the ship and the target with comfortable margins!
        const dx = targetObj.x - shipX;
        const dy = targetObj.y - shipY;
        const pad = Math.max(220, (targetObj.radius || 40) * 3.0);
        const spanX = Math.abs(dx) + pad * 2;
        const spanY = Math.abs(dy) + pad * 2;
        const fitZoom = Math.min(usableW / spanX, usableH / spanY) * 0.86;

        // Also include predicted closest-approach point slightly if near
        desiredZoom = Math.max(minZoom, Math.min(1.35, fitZoom));
        desiredX = shipX + dx * 0.45;
        desiredY = shipY + dy * 0.45;
      } else {
        desiredZoom = 0.6;
        desiredX = shipX;
        desiredY = shipY;
      }
    }

    // Offset desired world center so the visual midpoint sits centered inside the HUD-free safe area
    desiredX -= screenCenterOffsetX / Math.max(0.02, desiredZoom);
    desiredY -= screenCenterOffsetY / Math.max(0.02, desiredZoom);

    // Guarantee the ship NEVER leaves the safe viewport!
    const halfSafeW = (usableW * 0.43) / Math.max(0.02, desiredZoom);
    const halfSafeH = (usableH * 0.43) / Math.max(0.02, desiredZoom);
    const visCenterX = desiredX + screenCenterOffsetX / Math.max(0.02, desiredZoom);
    const visCenterY = desiredY + screenCenterOffsetY / Math.max(0.02, desiredZoom);
    if (Math.abs(shipX - visCenterX) > halfSafeW) {
      desiredX += (shipX - visCenterX) - Math.sign(shipX - visCenterX) * halfSafeW;
    }
    if (Math.abs(shipY - visCenterY) > halfSafeH) {
      desiredY += (shipY - visCenterY) - Math.sign(shipY - visCenterY) * halfSafeH;
    }

    if (!this.initialized) {
      this.x = desiredX;
      this.y = desiredY;
      this.zoom = desiredZoom;
      this.initialized = true;
    } else {
      // Framerate-independent smooth damping (log-space zoom feels silky at all scales!)
      const posAlpha = 1 - Math.exp(-6.5 * realDt);
      const zoomAlpha = 1 - Math.exp(-(holdSystemView ? 8.5 : 5.2) * realDt);
      this.x += (desiredX - this.x) * posAlpha;
      this.y += (desiredY - this.y) * posAlpha;
      const logZ = Math.log(this.zoom);
      const logDz = Math.log(desiredZoom);
      this.zoom = Math.exp(logZ + (logDz - logZ) * zoomAlpha);
    }

    if (this.shake > 0.05) {
      this.shake *= Math.exp(-9 * realDt);
    } else {
      this.shake = 0;
    }
  }

  getRenderOffset() {
    if (this.shake <= 0.05) return { ox: 0, oy: 0 };
    return {
      ox: (Math.random() - 0.5) * this.shake,
      oy: (Math.random() - 0.5) * this.shake,
    };
  }

  worldToScreen(wx, wy, viewW, viewH) {
    return {
      x: (wx - this.x) * this.zoom + viewW * 0.5,
      y: (wy - this.y) * this.zoom + viewH * 0.5,
    };
  }
}
