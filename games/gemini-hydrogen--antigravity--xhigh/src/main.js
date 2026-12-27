/**
 * Escape-V browser entry point.
 */

import { EscapeVGame } from './game.js';

window.addEventListener('DOMContentLoaded', () => {
  const canvas = document.getElementById('game-canvas');
  const game = new EscapeVGame(canvas);
  // Expose read-only inspection handle for automated browser tests if desired
  window.__escapeV = game;
});
