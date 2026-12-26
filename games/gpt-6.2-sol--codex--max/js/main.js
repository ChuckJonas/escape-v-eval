import { Flight, STEP, WARP, UPGRADES, bodyState, clamp, clockText, distance, number, rangeText } from './flight.js';
import { View, drawChart, massText } from './render.js';

const $ = id => document.getElementById(id);
const touchLayout = matchMedia('(max-width: 760px), (pointer: coarse)');
const storage = {
  get(key, fallback) {
    try { return JSON.parse(localStorage.getItem('escape-v.' + key)) ?? fallback; }
    catch { return fallback; }
  },
  set(key, value) {
    try { localStorage.setItem('escape-v.' + key, JSON.stringify(value)); }
    catch { /* Play is still available in private or temporary browser sessions. */ }
  }
};
const escape = value => String(value).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);
const icon = name => '<svg aria-hidden="true"><use href="#i-' + name + '"/></svg>';
const text = (id, value) => { const el = $(id); if (el.textContent !== String(value)) el.textContent = value; };
const toggle = (id, yes) => $(id).hidden = !yes;
const button = (action, label, classes = '', attributes = '') =>
  '<button class="panel-btn ' + classes + '" data-action="' + action + '" ' + attributes + '>' + label + '</button>';

class FlightAudio {
  constructor() {
    this.enabled = storage.get('sound', true);
    this.context = null;
  }

  wake() {
    if (!this.enabled) return;
    try {
      if (!this.context) {
        const AudioContext = window.AudioContext || window.webkitAudioContext;
        if (!AudioContext) return;
        const c = this.context = new AudioContext();
        const sample = c.createBuffer(1, c.sampleRate * 2, c.sampleRate);
        const signal = sample.getChannelData(0);
        for (let i = 0; i < signal.length; i++) signal[i] = Math.random() * 2 - 1;
        const source = c.createBufferSource();
        source.buffer = sample;
        source.loop = true;
        const rumble = c.createBiquadFilter();
        rumble.type = 'lowpass';
        rumble.frequency.value = 280;
        const hiss = c.createBiquadFilter();
        hiss.type = 'highpass';
        hiss.frequency.value = 2400;
        this.engine = c.createGain();
        this.rcs = c.createGain();
        this.engine.gain.value = 0;
        this.rcs.gain.value = 0;
        source.connect(rumble).connect(this.engine).connect(c.destination);
        source.connect(hiss).connect(this.rcs).connect(c.destination);
        source.start();
      }
      if (this.context.state === 'suspended') this.context.resume().catch(() => {});
    } catch { /* A silent browser can still run the game. */ }
  }

  update(throttle, rcs) {
    if (!this.engine || this.context.state !== 'running') return;
    const at = this.context.currentTime;
    this.engine.gain.setTargetAtTime(this.enabled ? throttle * .49 : 0, at, .037);
    this.rcs.gain.setTargetAtTime(this.enabled ? Math.abs(rcs) * .028 : 0, at, .025);
  }

  ping(frequency, duration, level = .045) {
    if (!this.enabled || this.context?.state !== 'running') return;
    const c = this.context;
    const t = c.currentTime;
    const tone = c.createOscillator();
    const gain = c.createGain();
    tone.type = 'sine';
    tone.frequency.setValueAtTime(frequency, t);
    tone.frequency.exponentialRampToValueAtTime(frequency * .72, t + duration);
    gain.gain.setValueAtTime(level, t);
    gain.gain.exponentialRampToValueAtTime(.0001, t + duration);
    tone.connect(gain).connect(c.destination);
    tone.start(t);
    tone.stop(t + duration + .01);
  }

  switch() {
    this.enabled = !this.enabled;
    storage.set('sound', this.enabled);
    if (this.enabled) this.wake();
    else this.update(0, 0);
  }
}

const audio = new FlightAudio();
const overlay = $('overlay');
const panel = $('panel');
const input = {
  keyboard: new Set(), pointers: new Map(),
  down(key) { return this.keyboard.has(key) || [...this.pointers.values()].some(press => press.key === key); },
  clear() {
    this.keyboard.clear();
    for (const press of this.pointers.values()) press.button.classList.remove('held');
    this.pointers.clear();
  }
};
const view = new View($('flight-view'), $('attitude-view'));
let best = storage.get('best', 0);
let messages = storage.get('messages', true);
let game;
let mode = null;
let focusReturn = null;
let chartSelection = null;
let chartOffer = null;
let chartHits = [];
let accumulator = 0;
let lastTime = 0;
let forecastTimer = 0;
let hudTimer = 0;
let lossTimer = 0;
let lostReason = '';
let lastReference = '';
let message = null;

function dispatch(from, value, marked = '') {
  message = { from, value, time: game?.t || 0, marked };
  refreshDispatch();
}

function refreshDispatch() {
  if (!message || !messages) {
    toggle('dispatch', false);
    return;
  }
  text('dispatch-from', message.from);
  text('dispatch-time', 'T+' + clockText(message.time));
  let out = escape(message.value);
  if (message.marked) out = out.replace(escape(message.marked), '<strong>' + escape(message.marked) + '</strong>');
  $('dispatch-message').innerHTML = out;
  toggle('dispatch', true);
}

function handleEvent(type, data) {
  forecastTimer = 0;
  if (type === 'message') dispatch(data.from, data.text);
  if (type === 'launch') {
    const text = game.assist ? 'Approach assist has the controls. Watch the predicted path.' :
      'Aim along the orange bearing. Coast when your path reaches the target.';
    dispatch('FLIGHT DIRECTOR', text);
  }
  if (type === 'landing') {
    audio.ping(data.result.grade === 'safe' ? 350 : 113, .23);
    const damage = data.result.damage ? ' · ' + Math.ceil(data.result.damage) + '% hull lost.' : '.';
    const open = touchLayout.matches ? ' Tap Dock for services.' : ' Press Enter for services.';
    dispatch(data.hit.body.name.toUpperCase() + ' PORT', data.result.grade === 'safe' ? 'Touchdown confirmed.' + open : 'Rough touchdown' + damage + open);
  }
  if (type === 'mission') {
    if (game.score > best) {
      best = game.score;
      storage.set('best', best);
    }
    audio.ping(605, .35);
    dispatch('DISPATCH', data.title + ' complete. +' + number(data.reward) + ' CR. ' + data.next + '.');
    text('announcer', 'Mission complete. ' + data.next);
  }
  if (type === 'sector') {
    const title = data.system.title;
    audio.ping(445, .33);
    dispatch('NAVIGATION', 'Entered the ' + title + '. A new star field is on the chart.');
  }
  if (type === 'lost') {
    lostReason = data.reason;
    input.clear();
    game.warp = 1;
    audio.ping(90, .51, .085);
    lossTimer = .57;
    text('announcer', 'Ship lost. ' + data.reason);
  }
}

function newRun(first = false) {
  const seedParam = new URL(location.href).searchParams.get('seed');
  const seed = first && seedParam && Number.isInteger(Number(seedParam)) ? Number(seedParam) : Math.floor(Math.random() * 0x100000000);
  game = new Flight(seed, handleEvent);
  input.clear();
  lastReference = '';
  accumulator = 0;
  lossTimer = 0;
  forecastTimer = 0;
  hudTimer = 0;
  view.reset();
  game.makeForecast();
  const lift = touchLayout.matches ? 'THRUST' : 'Space';
  dispatch('KEPLER CONTROL', 'Hold ' + lift + ' to lift off. The relay is waiting on Iona.', lift);
  closePanel();
  updateHud();
}

function selectedMission() {
  if (game.targetId === game.main.targetId) return game.main;
  if (game.contract?.targetId === game.targetId) return game.contract;
  return game.offers().find(job => job.targetId === game.targetId) || game.main;
}

function updateHud() {
  const { ship: s, system } = game;
  const { nearest, strongest } = game.sense();
  const nearby = strongest.body.parent && strongest.dist < Math.max(3.4 * strongest.body.r, 325);
  const speed = s.landed ? 0 : distance(s.vx - (nearby ? strongest.vx : 0), s.vy - (nearby ? strongest.vy : 0));
  text('speed', speed.toFixed(1));
  text('speed-label', s.landed ? 'SURFACE SPEED' : nearby ? 'LOCAL SPEED' : 'SYSTEM SPEED');
  const altitude = s.landed ? '0.0' : nearest.gap < 100 ? Math.max(0, nearest.gap).toFixed(1) : number(nearest.gap);
  const altMarkup = altitude + ' <small>km</small>';
  if ($('altitude').innerHTML !== altMarkup) $('altitude').innerHTML = altMarkup;
  text('nearest', nearest.body.name);
  text('local-frame', strongest.body.name.toUpperCase() + ' REFERENCE');
  if (strongest.body.id !== lastReference) {
    const frame = $('local-frame').parentElement;
    frame.classList.remove('changed');
    // Force a new transition only when the reference body actually changes.
    if (lastReference) {
      void frame.offsetWidth;
      frame.classList.add('changed');
    }
    lastReference = strongest.body.id;
  }

  const mission = selectedMission();
  const range = game.targetData(game.t, s, game.universe.find(mission.targetId)).range;
  text('mission-category', mission === game.main ? 'PRIMARY OBJECTIVE' :
    mission === game.contract ? 'SIDE CONTRACT' : 'CONTRACT OFFER');
  text('mission-name', mission.title);
  text('mission-instruction', mission.action);
  text('mission-distance', rangeText(range));
  text('mission-reward', '+' + number(mission.reward) + ' CR');
  text('sector-name', system.title.toUpperCase());
  text('sector-number', 'SECTOR ' + String(system.index + 1).padStart(2, '0'));
  text('view-mode', view.systemHeld ? 'SYSTEM VIEW' : view.manual === null ? 'FLIGHT VIEW' : 'MANUAL VIEW');
  text('attitude-ref', s.landed ? 'PAD' : nearby ? 'LOCAL' : 'SYSTEM');
  const heading = ((Math.round(s.angle * 180 / Math.PI) + 90) % 360 + 360) % 360;
  text('heading', 'HDG ' + String(heading).padStart(3, '0') + '°');
  $('assist-button').setAttribute('aria-pressed', game.assist);
  text('assist-button', game.assist ? 'ACTIVE' : 'ASSIST');
  for (const [key, value, label] of [
    ['fuel', s.fuel / game.capacity, Math.ceil(s.fuel / game.capacity * 100)],
    ['hull', s.hull / 100, Math.ceil(s.hull)],
    ['engine', s.throttle, Math.round(s.throttle * 100)]
  ]) {
    text(key, label + '%');
    const bar = $(key + '-track');
    const scale = 'scaleX(' + value.toFixed(3) + ')';
    if (bar.firstElementChild.style.transform !== scale) bar.firstElementChild.style.transform = scale;
    bar.classList.toggle('low', key !== 'engine' && value < .25);
  }
  text('stabilizer', game.sas ? 'ON' : 'OFF');
  $('stabilizer').parentElement.classList.toggle('off', !game.sas);
  $('touch-sas').setAttribute('aria-pressed', game.sas);
  text('warp', game.warp + '×');
  $('warp').classList.toggle('active', game.warp > 1);
  text('zoom', view.shownZoom.toFixed(view.shownZoom < .1 ? 2 : 1) + '×');
  text('credits', number(game.cash));
  text('score', number(game.score));
  toggle('dock-shortcut', Boolean(s.landed && !game.dead));
  $('touch-dock').disabled = !s.landed || game.dead;
  document.querySelectorAll('[data-hold=system]').forEach(el => el.setAttribute('aria-pressed', view.systemHeld));

  const notice = $('impact-notice');
  const impact = game.forecast?.impact;
  const remaining = (impact?.time || 0) - game.t;
  const within = impact && game.targetData(game.t, s, impact.body).range < 650;
  if (!s.landed && remaining > 0 && remaining <= 3.8 && within) {
    const grade = impact.grade;
    notice.className = 'impact-notice ' + grade;
    text('impact-status', grade === 'safe' ? 'SAFE CONTACT' : grade === 'risky' ? 'ROUGH CONTACT' : 'FATAL IMPACT');
    text('impact-data', remaining.toFixed(1) + 's · ' + impact.speed.toFixed(1) + ' km/s');
    toggle('impact-notice', true);
  } else if (!s.landed && game.hazard) {
    notice.className = 'impact-notice risky';
    text('impact-status', game.hazard.label.toUpperCase());
    text('impact-data', 'HULL LOSING INTEGRITY');
    toggle('impact-notice', true);
  } else {
    toggle('impact-notice', false);
  }
}

function closePanel() {
  mode = null;
  overlay.hidden = true;
  $('app').inert = false;
  if (focusReturn?.isConnected) focusReturn.focus({ preventScroll: true });
  focusReturn = null;
  lastTime = 0;
}

function openPanel(name) {
  if (game.dead && name !== 'end') return;
  if (!mode) focusReturn = document.activeElement;
  mode = name;
  input.clear();
  view.systemHeld = false;
  game.warp = 1;
  overlay.hidden = false;
  $('app').inert = true;
  renderPanel();
  panel.scrollTop = 0;
  panel.focus({ preventScroll: true });
  updateHud();
}

function heading(kicker, title) {
  return '<header class="panel-head"><div><div class="panel-kicker">' + escape(kicker) + '</div><h2 id="panel-title">' +
    escape(title) + '</h2></div><button data-action="close" class="panel-close" aria-label="Close">' + icon('close') + '</button></header>';
}

function renderPanel() {
  panel.className = 'panel' + (mode === 'map' || mode === 'station' ? ' wide' : mode === 'end' ? ' ended' : '');
  if (mode === 'pause') {
    panel.innerHTML = heading(game.system.title.toUpperCase() + ' / T+' + clockText(game.t), 'Flight paused') +
      '<div class="panel-body">' +
      switchRow('sound', 'Sound', 'Engine, thrusters, and flight alerts.', audio.enabled) +
      switchRow('messages', 'Dispatch messages', 'Mission updates and flight cues from control.', messages) +
      switchRow('assistPanel', 'Approach assist', 'Uses the rocket’s thrusters to reach a landable target. Input takes control back.', game.assist) +
      '<div class="option-row"><div><strong>Emergency propellant</strong><p>' +
      (game.reserve ? 'One 16-unit reserve. Available below 18 units of fuel.' : 'The reserve has been used on this run.') +
      '</p></div>' + button('reserve', 'Transfer', '', !game.reserve || game.ship.fuel >= 18 ? 'disabled' : '') +
      '</div><div class="panel-buttons">' + button('close', 'Resume flight', 'primary') + button('help', 'Flight controls') +
      button('abandonPrompt', 'Abandon ship', 'subtle') + '</div></div>';
  }
  if (mode === 'abandon') {
    panel.innerHTML = heading('FLIGHT PAUSED', 'Abandon this ship?') +
      '<div class="panel-body"><p>End the current flight and record its score.</p><div class="panel-buttons">' +
      button('pauseMenu', 'Keep the ship', 'primary') + button('abandon', 'Abandon ship') + '</div></div>';
  }
  if (mode === 'help') renderHelp();
  if (mode === 'station') renderStation();
  if (mode === 'map') renderChart();
  if (mode === 'end') {
    panel.innerHTML = '<div class="panel-body"><div class="result-mark">' + icon('signal') + '</div><div class="panel-kicker">FLIGHT TERMINATED</div>' +
      '<h2 id="panel-title">Ship lost</h2><p>' + escape(lostReason) + '</p>' +
      '<div class="results"><div>SCORE<strong>' + number(game.score) + '</strong></div><div>BEST<strong>' + number(best) +
      '</strong></div><div>CONTRACTS<strong>' + number(game.completed) + '</strong></div></div>' +
      button('new', 'Start a new run', 'primary') + '</div>';
  }
}

function switchRow(action, label, description, on) {
  return '<div class="option-row"><div><strong>' + label + '</strong><p>' + description +
    '</p></div><button class="switch" data-action="' + action + '" aria-label="' + label + '" aria-pressed="' + on + '">' +
    (on ? 'ON' : 'OFF') + '</button></div>';
}

function renderHelp() {
  const mobile = touchLayout.matches;
  const rows = [
    ['Turn left / right', '←|→', 'Left / right arrows'],
    ['Align prograde / retrograde', '↑|↓', 'PRO / RETRO'],
    ['Main engine', 'SPACE', 'THRUST'],
    ['Stabilizer', 'S', 'SAS'],
    ['Time warp (hold)', 'W', 'Warp'],
    ['Zoom', '−|=|WHEEL', 'Pinch'],
    ['Next mission target', 'TAB', 'Target'],
    ['Nav chart', 'T', 'Crosshair icon'],
    ['System view (hold)', 'V', 'Orbit icon'],
    ['Station when landed', 'ENTER', 'Dock'],
    ['Pause and settings', 'ESC', 'Pause icon'],
    ['Approach assist (optional)', 'A', 'Assist in attitude panel']
  ];
  panel.innerHTML = heading('PILOT HANDBOOK', 'Flight controls') + '<div class="panel-body">' +
    '<p class="control-tip">Hold thrust to lift off. Aim toward the orange lead marker and release thrust to coast. Hold retrograde to turn for a braking burn. For touchdown, slow down and point your nose away from the surface. The impact marker shows your speed and landing risk.</p>' +
    '<div class="control-list">' + rows.map(([name, keys, touch]) => '<div><span>' + name + '</span><span>' +
    (mobile ? touch : keys.split('|').map(key => '<kbd>' + key + '</kbd>').join('')) + '</span></div>').join('') +
    '</div><p>The solid amber path uses the star system frame. The dashed mint path uses the body with the strongest pull. A positive target speed means you’re closing in. Preview contract offers with the next-target control and accept them on the nav chart.</p>' +
    '<div class="panel-buttons">' + button('close', 'Return to flight', 'primary') + '</div></div>';
}

function stationButton(kind, gap, price) {
  const max = Math.min(Math.max(0, gap), Math.floor(game.cash / price));
  const verb = kind === 'fuel' ? 'Refuel' : 'Repair';
  const label = max > 0 ? verb + ' · ' + number(Math.ceil(max * price)) + ' CR' : gap < .001 ? (kind === 'fuel' ? 'Tank full' : 'Hull intact') : 'Insufficient credits';
  return button('service', label, max > 0 ? 'primary' : '', 'data-kind="' + kind + '" ' + (max > 0 ? '' : 'disabled'));
}

function renderStation() {
  const { body } = game.ship.landed;
  const parts = [
    ['fuel', game.capacity - game.ship.fuel, 'Propellant', game.ship.fuel.toFixed(1) + ' / ' + game.capacity + ' units'],
    ['hull', 100 - game.ship.hull, 'Hull repair', game.ship.hull.toFixed(1) + '% integrity']
  ];
  const price = game.servicePrices();
  const stock = Object.entries(UPGRADES).filter(([key]) => body.services === 'Outfitter' || game.equipped.has(key));
  const assistance = game.ship.fuel < 12 && game.cash < 24 && !game.aidDepots.has(body.id);
  panel.innerHTML = heading(body.kind.toUpperCase() + ' / ' + body.services.toUpperCase(), body.name + ' Station') +
    '<div class="panel-body"><div class="station-wallet"><span>AVAILABLE CREDIT <strong>' + number(game.cash) +
    ' CR</strong></span><span>' + massText(body) + '</span></div><div class="service-grid">' +
    parts.map(([kind, gap, label, current]) => '<div class="service"><h3>' + label + '</h3><p>' + current +
    ' · ' + price[kind] + ' CR/unit</p>' + stationButton(kind, gap, price[kind]) + '</div>').join('') +
    '</div>' + (assistance ? button('depotReserve', 'Claim emergency fuel') : '') +
    (stock.length ? '<h3>' + (body.services === 'Outfitter' ? 'Outfitter' : 'Installed equipment') +
      '</h3><div class="upgrade-list">' + stock.map(([key, item]) => {
        const owned = game.equipped.has(key);
        return '<div class="upgrade"><div><strong>' + item.name + '</strong><p>' + item.description + '</p></div>' +
          button('upgrade', (owned ? 'Sell · ' + Math.floor(item.price * .65) : 'Buy · ' + item.price) + ' CR',
            '', 'data-upgrade="' + key + '" ' + (!owned && game.cash < item.price ? 'disabled' : '')) + '</div>';
      }).join('') + '</div>' : '') +
    '<div class="panel-buttons">' + button('close', 'Return to cockpit', 'primary') + '</div></div>';
}

function chartRow(id, title, offer, tint, selected, range, job = '') {
  return '<button class="chart-row" aria-pressed="' + selected + '" data-action="preview" data-destination="' + escape(id) +
    '" data-job="' + escape(job) + '"><span class="chart-dot" style="--dot:' + tint + '"></span><span><strong>' + escape(title) +
    '</strong><small>' + escape(offer) + '</small></span><span class="chart-distance">' + rangeText(range) + '</span></button>';
}

function renderChart() {
  const allJobs = [game.main, ...(game.contract ? [game.contract] : []), ...game.offers()];
  const selected = game.universe.find(chartSelection) || game.target;
  const job = allJobs.find(entry => entry.id === chartOffer) || null;
  const data = game.targetData(game.t, game.ship, selected);
  const ports = game.universe.destinations(game.ship.sector);
  const active = job && (job === game.main || job === game.contract);
  const description = job?.description || (selected.virtual ? 'Cross the boundary to open a new star chart.' :
    [selected.kind, massText(selected), selected.services, selected.hazard?.label].filter(Boolean).join(' · '));
  const detail = '<div class="chart-detail"><h3>' + escape(job?.title || selected.name) + '</h3><p>' + escape(description) +
    ' · ' + rangeText(data.range) + (job ? ' · +' + number(job.reward) + ' CR' : '') + '</p>' +
    (job && !active && !game.contract ? button('accept', 'Accept contract', 'primary') :
      button('setTarget', selected.id === game.targetId ? 'Target locked' : 'Set flight target', 'primary')) + '</div>';
  panel.innerHTML = heading(game.system.title.toUpperCase(), 'Navigation chart') +
    '<div class="chart-layout"><div class="chart-region"><div class="chart-region-head"><span>SYSTEM CENTERED</span><span>M₀ = KEPLER MASS</span></div>' +
    '<canvas id="chart-view" aria-label="Map of places in this system"></canvas>' + detail + '</div>' +
    '<div class="chart-destinations"><h3>CONTRACTS</h3><div class="chart-list">' +
    allJobs.map(entry => chartRow(entry.targetId, entry.title,
      (entry === game.main ? 'Primary' : entry === game.contract ? 'Active' : 'Offer') + ' · +' + number(entry.reward) + ' CR',
      '#ff9b73', entry.id === chartOffer, game.targetData(game.t, game.ship, game.universe.find(entry.targetId)).range, entry.id)).join('') +
    '</div><h3>DESTINATIONS</h3><div class="chart-list">' +
    ports.map(body => chartRow(body.id, body.name, body.hazard?.label ? body.services + ' · ' + body.hazard.label : body.services || body.kind,
      body.palette.light, body.id === selected.id && !job, game.targetData(game.t, game.ship, body).range)).join('') +
    '</div></div></div>';
  const chart = $('chart-view');
  chartHits = drawChart(chart, game, selected.id);
  chart.addEventListener('click', event => {
    const bounds = chart.getBoundingClientRect();
    const x = event.clientX - bounds.left;
    const y = event.clientY - bounds.top;
    const closest = [...chartHits].sort((a, b) => distance(a.x - x, a.y - y) - distance(b.x - x, b.y - y))[0];
    if (closest && distance(closest.x - x, closest.y - y) < 23) {
      chartSelection = closest.id;
      chartOffer = null;
      renderChart();
    }
  });
}

function mapAction() {
  if (mode === 'map') {
    closePanel();
    return;
  }
  chartSelection = game.targetId;
  chartOffer = game.targetId === game.main.targetId ? game.main.id :
    (game.targetId === game.contract?.targetId ? game.contract.id : game.offers().find(job => job.targetId === game.targetId)?.id || null);
  openPanel('map');
}

function stationAction() {
  if (mode === 'station') closePanel();
  else if (game.ship.landed) openPanel('station');
  else if (!game.dead) dispatch('NAVIGATION', 'Land on a body to open its station.');
}

const actions = {
  map: mapAction,
  pause: () => mode ? closePanel() : openPanel('pause'),
  pauseMenu: () => openPanel('pause'),
  abandonPrompt: () => openPanel('abandon'),
  abandon: () => { game.ship.hull = 0; game.lose('The pilot abandoned the ship.'); closePanel(); },
  station: stationAction,
  help: () => openPanel('help'),
  close: closePanel,
  next: () => { game.nextTarget(); forecastTimer = 0; updateHud(); },
  stabilizer: () => { game.sas = !game.sas; updateHud(); },
  autoZoom: () => { view.manual = null; },
  dismiss: () => { message = null; refreshDispatch(); },
  assist: () => { game.setAssist(!game.assist); updateHud(); },
  assistPanel: () => { game.setAssist(!game.assist); renderPanel(); },
  sound: () => { audio.switch(); renderPanel(); },
  messages: () => { messages = !messages; storage.set('messages', messages); refreshDispatch(); renderPanel(); },
  reserve: () => { game.emergency(); updateHud(); renderPanel(); },
  depotReserve: () => { game.emergency(true); updateHud(); renderPanel(); },
  service: el => { game.service(el.dataset.kind); updateHud(); renderPanel(); },
  upgrade: el => { game.outfit(el.dataset.upgrade); updateHud(); renderPanel(); forecastTimer = 0; },
  preview: el => {
    const scroll = panel.scrollTop;
    chartSelection = el.dataset.destination;
    chartOffer = el.dataset.job || null;
    renderChart();
    panel.scrollTop = scroll;
  },
  accept: () => {
    if (game.accept(game.offers().find(offer => offer.id === chartOffer))) closePanel();
  },
  setTarget: () => { game.select(chartSelection); forecastTimer = 0; closePanel(); },
  new: () => newRun()
};

document.addEventListener('click', event => {
  const el = event.target.closest('button[data-action]');
  if (!el || el.disabled) return;
  audio.wake();
  const wasInside = panel.contains(el);
  const scroll = panel.scrollTop;
  actions[el.dataset.action]?.(el);
  if (wasInside && !el.isConnected && mode && !['help', 'preview'].includes(el.dataset.action)) {
    panel.scrollTop = scroll;
    const same = [...panel.querySelectorAll('[data-action="' + el.dataset.action + '"]')].find(btn =>
      btn.dataset.kind === el.dataset.kind && btn.dataset.upgrade === el.dataset.upgrade && !btn.disabled);
    (same || panel).focus({ preventScroll: true });
  }
});

const keyboard = {
  ArrowLeft: 'left', ArrowRight: 'right', ArrowUp: 'pro', ArrowDown: 'retro', Space: 'engine',
  KeyW: 'warp', KeyV: 'system', Minus: 'zoomOut', Equal: 'zoomIn', NumpadSubtract: 'zoomOut', NumpadAdd: 'zoomIn'
};

document.addEventListener('keydown', event => {
  if (event.metaKey || event.ctrlKey || event.altKey) return;
  if (event.code === 'Escape') {
    event.preventDefault();
    if (!event.repeat && !game.dead) actions.pause();
    return;
  }
  if (event.code === 'KeyT' && !game.dead) {
    event.preventDefault();
    if (!event.repeat) mapAction();
    return;
  }
  if (mode || game.dead) return;
  if (keyboard[event.code]) {
    event.preventDefault();
    if (!event.repeat) {
      audio.wake();
      input.keyboard.add(keyboard[event.code]);
    }
  } else if (['KeyS', 'KeyA', 'Tab', 'Enter'].includes(event.code)) {
    event.preventDefault();
    if (event.repeat) return;
    audio.wake();
    if (event.code === 'KeyS') actions.stabilizer();
    if (event.code === 'KeyA') actions.assist();
    if (event.code === 'Tab') actions.next();
    if (event.code === 'Enter') stationAction();
  }
});

document.addEventListener('keyup', event => {
  if (keyboard[event.code]) input.keyboard.delete(keyboard[event.code]);
});
window.addEventListener('blur', () => input.clear());
document.addEventListener('visibilitychange', () => {
  input.clear();
  lastTime = 0;
  if (document.hidden && !mode && !game.dead) openPanel('pause');
});

for (const control of document.querySelectorAll('[data-hold]')) {
  control.addEventListener('pointerdown', event => {
    if (event.button > 0 || mode || game.dead) return;
    event.preventDefault();
    audio.wake();
    input.pointers.set(event.pointerId, { key: control.dataset.hold, button: control });
    control.classList.add('held');
    control.setPointerCapture(event.pointerId);
  });
  const release = event => {
    input.pointers.delete(event.pointerId);
    if (![...input.pointers.values()].some(press => press.button === control)) control.classList.remove('held');
  };
  for (const name of ['pointerup', 'pointercancel', 'lostpointercapture']) control.addEventListener(name, release);
}

const fingers = new Map();
const stage = $('flight-view');
const separation = () => {
  const [a, b] = fingers.values();
  return a && b ? distance(a.x - b.x, a.y - b.y) : 0;
};
stage.addEventListener('pointerdown', event => {
  if (event.pointerType !== 'touch') return;
  fingers.set(event.pointerId, { x: event.clientX, y: event.clientY });
  stage.setPointerCapture(event.pointerId);
});
stage.addEventListener('pointermove', event => {
  if (!fingers.has(event.pointerId)) return;
  const old = separation();
  fingers.set(event.pointerId, { x: event.clientX, y: event.clientY });
  const next = separation();
  if (old > 6 && next > 6 && !mode) view.adjustZoom(next / old, game);
});
for (const event of ['pointerup', 'pointercancel', 'lostpointercapture']) stage.addEventListener(event, e => fingers.delete(e.pointerId));
stage.addEventListener('wheel', event => {
  if (mode || game.dead) return;
  event.preventDefault();
  const delta = event.deltaY * (event.deltaMode === 1 ? 15 : 1);
  view.adjustZoom(Math.exp(-clamp(delta, -160, 160) * .0027), game);
}, { passive: false });

window.addEventListener('resize', () => {
  if (mode === 'map' && $('chart-view')) chartHits = drawChart($('chart-view'), game, chartSelection);
});

function animate(now) {
  const elapsed = lastTime ? clamp((now - lastTime) / 1000, 0, .11) : 0;
  lastTime = now;
  if (!mode && !game.dead) {
    const held = Object.fromEntries(['left', 'right', 'pro', 'retro', 'engine'].map(key => [key, input.down(key)]));
    const warp = input.down('warp') ? WARP : 1;
    view.systemHeld = input.down('system');
    const zoom = Number(input.down('zoomIn')) - Number(input.down('zoomOut'));
    if (zoom) view.adjustZoom(Math.exp(zoom * elapsed * 1.42), game);
    accumulator += elapsed * warp;
    while (accumulator >= STEP && !game.dead) {
      game.step(held, warp);
      accumulator -= STEP;
    }
    forecastTimer -= elapsed;
    if (!game.forecast || forecastTimer <= 0) {
      game.makeForecast();
      forecastTimer = game.ship.landed ? .25 : game.ship.throttle ? .13 : .18;
    }
  }

  if (lossTimer > 0) {
    lossTimer -= elapsed;
    if (lossTimer <= 0) openPanel('end');
  }
  const alpha = clamp(accumulator / STEP, 0, 1);
  view.draw(game, elapsed, alpha, now / 1000);
  hudTimer -= elapsed;
  if (hudTimer <= 0) {
    updateHud();
    hudTimer = .068;
  }
  audio.update(mode ? 0 : game.ship.throttle, mode ? 0 : game.ship.rcs);
  requestAnimationFrame(animate);
}

newRun(true);
requestAnimationFrame(animate);
