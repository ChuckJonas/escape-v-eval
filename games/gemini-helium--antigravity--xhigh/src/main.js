import { EscapeVGame } from './game.js';

window.addEventListener('DOMContentLoaded', () => {
  const root = document.getElementById('game-root');
  if (root) {
    new EscapeVGame(root);
  }
});
