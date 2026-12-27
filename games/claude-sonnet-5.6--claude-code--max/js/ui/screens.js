// The overlay screens: title, pause (with controls help) and end of run.

import { fmtTime } from '../core/format.js';
import { h } from './dom.js';

/** Holds whichever overlay is open. */
export class Screens {
  constructor(root) {
    this.root = root;
    this.current = null;
  }

  open(name, element) {
    this.current = name;
    this.root.replaceChildren(element);
    this.root.hidden = false;
  }

  close() {
    this.current = null;
    this.root.hidden = true;
    this.root.replaceChildren();
  }
}

const CONTROLS = [
  ['Turn left / right', '← →', '⟲ ⟳'],
  ['Point prograde / retrograde', '↑ ↓', 'PRO · RETRO'],
  ['Main engine', 'Space', 'ENGINE'],
  ['Stabilizer on / off', 'S', 'STAB'],
  ['Time warp (hold)', 'W', 'WARP'],
  ['Zoom out / in', '− = · wheel', 'pinch'],
  ['Next mission target', 'Tab', 'NEXT'],
  ['Targets and map', 'T', 'MAP'],
  ['Show the star system (hold)', 'V', 'VIEW'],
  ['Station, when landed', 'Enter', 'STATION'],
  ['Pause and help', 'Esc', '❚❚'],
];

const EXTRAS = [
  ['Orbit / landing / rendezvous computer (once bought)', 'O · L · K', 'buttons'],
  ['Skip dialogue', 'X', 'SKIP'],
  ['Return to automatic zoom', 'Z', 'tap the zoom readout'],
];

function controlsTable(rows) {
  return h(
    'table',
    { class: 'keys' },
    h('thead', {}, h('tr', {}, h('th', {}, ''), h('th', {}, 'Keyboard'), h('th', {}, 'Touch'))),
    h('tbody', {}, rows.map(([name, key, touch]) => h('tr', {}, h('td', {}, name), h('td', {}, key), h('td', {}, touch)))),
  );
}

export function titleScreen({ best, sound, onStart, onSound }) {
  const soundButton = h('button', { class: 'btn small', onclick: () => (soundButton.textContent = label(onSound())) });
  const label = (on) => `Sound: ${on ? 'on' : 'off'}`;
  soundButton.textContent = label(sound);
  return h(
    'div',
    { class: 'overlay title' },
    h(
      'div',
      { class: 'card' },
      h('h1', {}, 'ESCAPE', h('span', {}, '-V')),
      h('p', { class: 'lead' }, 'One small rocket, an endless sky, and a radio that keeps picking up three short and one long.'),
      h('button', { class: 'btn primary big', onclick: onStart }, 'Start flight'),
      h('p', { class: 'best' }, best > 0 ? `Best score ${best.toLocaleString('en-US')}` : 'No flights logged yet'),
      h('div', { class: 'row' }, soundButton),
    ),
  );
}

export function pauseScreen({ settings, canAbandon, onResume, onToggle, onAbandon }) {
  const toggle = (key, name) => {
    const button = h('button', { class: 'btn toggle' });
    const paint = () => {
      button.textContent = `${name}: ${settings[key] ? 'on' : 'off'}`;
      button.classList.toggle('on', settings[key]);
    };
    button.addEventListener('click', () => {
      onToggle(key);
      paint();
    });
    paint();
    return button;
  };
  let armed = false;
  const abandon = h('button', { class: 'btn danger' }, 'Abandon run');
  abandon.addEventListener('click', () => {
    if (armed) onAbandon();
    armed = true;
    abandon.textContent = 'Press again to end this run';
  });
  return h(
    'div',
    { class: 'overlay' },
    h(
      'div',
      { class: 'card wide' },
      h('header', {}, h('h2', {}, 'Paused'), h('button', { class: 'btn primary', onclick: onResume }, 'Resume')),
      h('div', { class: 'row wrap' }, toggle('sound', 'Sound'), toggle('music', 'Music'), toggle('dialogue', 'Dialogue'), toggle('navArrow', 'Guidance arrow')),
      h('h3', {}, 'Controls'),
      controlsTable(CONTROLS),
      controlsTable(EXTRAS),
      h('h3', {}, 'Flying'),
      h(
        'ul',
        { class: 'help' },
        h('li', {}, 'The blue path is where you go if you do nothing. The violet one is the same path seen from the nearest world.'),
        h('li', {}, 'The amber arrow says where to burn. It turns green when the nose is on it.'),
        h('li', {}, 'Land slowly and upright on your legs. The card beside the ship tells you if it is safe.'),
        h('li', {}, 'Orbit means moving sideways fast enough to keep falling past the ground.'),
        h('li', {}, 'To reach another star: pick it as your target and burn outward past the jump ring.'),
      ),
      canAbandon ? h('div', { class: 'row end' }, abandon) : null,
    ),
  );
}

export function runOverScreen(summary, onNew) {
  const stats = [
    ['Missions completed', summary.missions],
    ['Jumps', summary.jumps],
    ['Furthest sector', summary.deepest],
    ['Landings', summary.landings],
    ['Flight time', fmtTime(summary.time)],
  ];
  return h(
    'div',
    { class: 'overlay over' },
    h(
      'div',
      { class: 'card' },
      h('h2', {}, `The ${summary.ship} is lost`),
      h('p', { class: 'lead' }, summary.cause),
      h('p', { class: 'score' }, summary.score.toLocaleString('en-US'), h('small', {}, 'score')),
      h('p', { class: 'best' }, summary.newBest ? 'A new best score' : `Best ${summary.best.toLocaleString('en-US')}`),
      h('dl', { class: 'stats' }, stats.flatMap(([name, value]) => [h('dt', {}, name), h('dd', {}, String(value))])),
      h('button', { class: 'btn primary big', onclick: onNew }, 'New run'),
    ),
  );
}
