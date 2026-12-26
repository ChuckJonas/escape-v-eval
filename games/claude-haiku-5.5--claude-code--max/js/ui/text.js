/**
 * Text drawn on the canvas. Labels sit over bright bodies and dark space alike, so each one
 * gets a thin dark outline to stay readable.
 */

/** Draw text at (x, y), moved left if it would run off the right edge of the view. */
export function fitText(ctx, cam, text, x, y) {
  const w = ctx.measureText(text).width;
  const left = Math.max(6, Math.min(x, cam.w - w - 6));
  ctx.lineWidth = 3;
  ctx.strokeStyle = 'rgba(4, 6, 12, 0.85)';
  ctx.lineJoin = 'round';
  ctx.strokeText(text, left, y);
  ctx.fillText(text, left, y);
}
