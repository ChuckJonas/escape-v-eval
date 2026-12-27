// ============================================================================
// ESCAPE-V :: 40-camera.js
// Camera and view. The view never rotates; the ship stays in view. Zoom is
// player controlled, with automatic moves for landing, impacts and the system
// view (V). All changes are eased, never snapped.
// ============================================================================

const cam = {
  x: 0, y: 0,          // world centre (smoothed)
  zoom: 0.02,           // pixels per world unit (smoothed)
  zoomT: 0.02,          // desired zoom
  shake: 0,
  sysView: false,       // V held: show the whole star system
  closeFocus: null,      // {x, y, r} region to frame when close
};

// Zoom that fits a world-space box of the given half-extents into the view.
function fitZoom(halfW, halfH, pad) {
  const W = view.w, H = view.h;
  pad = pad === undefined ? 1.25 : pad;
  const zx = W / (2 * halfW * pad);
  const zy = H / (2 * halfH * pad);
  return Math.min(zx, zy);
}

function zoomLimits() {
  const sys = universe.current;
  const min = sys ? fitZoom(sys.radius * 1.15, sys.radius * 1.15, 1.05) : CONFIG.ZOOM_MIN;
  return { min: Math.max(min, 0.0004), max: CONFIG.ZOOM_MAX };
}

function updateCamera(dtReal) {
  const S = ship;
  let cx = S.x, cy = S.y;
  let want = cam.zoomT;

  // --- system view (V held) ------------------------------------------------
  const sys = universe.current;
  if (cam.sysView && sys) {
    cx = sys.cx; cy = sys.cy;
    // Fit the system, but keep the ship in view too.
    const dx = Math.abs(S.x - sys.cx), dy = Math.abs(S.y - sys.cy);
    want = fitZoom(Math.max(sys.radius * 1.1, dx + sys.radius * 0.4),
                   Math.max(sys.radius * 1.1, dy + sys.radius * 0.4), 1.02);
  } else if (S.docked) {
    // On the ground: move in close on the ship and its body.
    want = clamp(fitZoom(S.docked.radius * 1.6, S.docked.radius * 1.6, 1.1),
                 zoomLimits().min, CONFIG.ZOOM_MAX);
  } else if (ghost.impact && ghost.impact.t - game.time < 20) {
    // About to hit something: frame the ship and the place it will hit.
    const ix = ghost.impact.x, iy = ghost.impact.y;
    cx = (S.x + ix) / 2; cy = (S.y + iy) / 2;
    const half = Math.max(60, hypot(ix - S.x, iy - S.y) * 0.62);
    want = clamp(fitZoom(half, half, 1.15), zoomLimits().min, CONFIG.ZOOM_MAX);
  }

  const lim = zoomLimits();
  cam.zoomT = clamp(want, lim.min, lim.max);
  cam.zoom = approach(cam.zoom, cam.zoomT, CONFIG.ZOOM_LERP, dtReal);

  // Follow the ship. At high warp the ship outruns a slow camera, so stiffen.
  const rate = CONFIG.CAM_LERP * Math.max(1, Math.sqrt(game.warp));
  cam.x = approach(cam.x, cx, rate, dtReal);
  cam.y = approach(cam.y, cy, rate, dtReal);

  if (game.shake > 0) {
    game.shake = Math.max(0, game.shake - dtReal * 2.2);
  }
}

// World -> screen.
function w2sX(x) { return (x - cam.x) * cam.zoom + view.w / 2; }
function w2sY(y) { return (y - cam.y) * cam.zoom + view.h / 2; }
// Screen -> world.
function s2wX(x) { return (x - view.w / 2) / cam.zoom + cam.x; }
function s2wY(y) { return (y - view.h / 2) / cam.zoom + cam.y; }

// Is a world point on screen (with a margin)?
function onScreen(x, y, margin) {
  margin = margin || 0;
  const sx = w2sX(x), sy = w2sY(y);
  return sx > -margin && sx < view.w + margin && sy > -margin && sy < view.h + margin;
}