(() => {
  'use strict';

  const TAU = Math.PI * 2;
  const PHYSICS_STEP = 1 / 120;
  const SHIP_RADIUS = 2.6;
  const STORAGE_BEST = 'escape-v-best-v1';
  const STORAGE_SOUND = 'escape-v-sound-v1';

  const clamp = (v, a, b) => Math.max(a, Math.min(b, v));
  const lerp = (a, b, t) => a + (b - a) * t;
  const smooth = (current, target, speed, dt) => lerp(current, target, 1 - Math.exp(-speed * dt));
  const len = (x, y) => Math.hypot(x, y);
  const dist = (a, b) => Math.hypot(a.x - b.x, a.y - b.y);
  const wrapAngle = a => Math.atan2(Math.sin(a), Math.cos(a));
  const colorAlpha = (hex, alpha) => {
    if (!hex || hex[0] !== '#') return hex;
    const value = hex.slice(1);
    const full = value.length === 3 ? value.split('').map(c => c + c).join('') : value;
    const n = parseInt(full, 16);
    return `rgba(${n >> 16 & 255},${n >> 8 & 255},${n & 255},${alpha})`;
  };
  const hashString = text => {
    let h = 2166136261 >>> 0;
    for (let i = 0; i < text.length; i++) {
      h ^= text.charCodeAt(i);
      h = Math.imul(h, 16777619);
    }
    return h >>> 0;
  };
  const titleCase = text => text.charAt(0).toUpperCase() + text.slice(1).toLowerCase();

  class RNG {
    constructor(seed) { this.state = (seed >>> 0) || 0x9e3779b9; }
    next() {
      let t = this.state += 0x6d2b79f5;
      t = Math.imul(t ^ t >>> 15, t | 1);
      t ^= t + Math.imul(t ^ t >>> 7, t | 61);
      return ((t ^ t >>> 14) >>> 0) / 4294967296;
    }
    range(a, b) { return a + (b - a) * this.next(); }
    int(a, b) { return Math.floor(this.range(a, b + 1)); }
    pick(items) { return items[Math.floor(this.next() * items.length)]; }
    chance(p) { return this.next() < p; }
    shuffle(items) {
      const copy = items.slice();
      for (let i = copy.length - 1; i > 0; i--) {
        const j = this.int(0, i);
        [copy[i], copy[j]] = [copy[j], copy[i]];
      }
      return copy;
    }
  }

  const NAME_A = ['Aster', 'Bracken', 'Cinder', 'Dawn', 'Echo', 'Fallow', 'Gale', 'Hollow', 'Ilex', 'Juno', 'Kite', 'Lumen', 'Morrow', 'Nacre', 'Oriel', 'Peregrine', 'Quill', 'Ravel', 'Sable', 'Tern', 'Umbra', 'Vesper', 'Wren', 'Yarrow', 'Zephyr'];
  const NAME_B = ['Reach', 'Drift', 'Minor', 'Deep', 'Crown', 'Vale', 'Wake', 'Haven', 'Mere', 'Fall', 'Arc', 'Watch', 'Rest'];
  const STAR_NAMES = ['Vela', 'Atria', 'Merope', 'Caelum', 'Rana', 'Talitha', 'Sabik', 'Alshain', 'Nashira', 'Unuk', 'Aludra', 'Izar'];
  const PLANET_COLORS = ['#79aaa9', '#c28e69', '#8390be', '#a3aa78', '#b47775', '#6e9cbb', '#ab8caf', '#d0b477'];
  const STAR_COLORS = ['#ffd6a0', '#ffe8bd', '#b8dcff', '#ffd0b5', '#e6c4ff'];

  const UPGRADES = {
    injector: { name: 'High-flow injector', cost: 240, tag: 'PROPULSION', text: '+25% main-engine thrust. Faster escapes, harsher mistakes.' },
    tank: { name: 'Long-range tank', cost: 220, tag: 'ENDURANCE', text: '+35% maximum fuel. The added capacity arrives filled.' },
    rcs: { name: 'RCS flywheel', cost: 180, tag: 'HANDLING', text: '+35% reaction-control torque for quicker alignment.' },
    struts: { name: 'Compliant struts', cost: 260, tag: 'LANDING', text: '+45% safe and survivable touchdown speed.' },
    shield: { name: 'Ablative veil', cost: 320, tag: 'SURVIVAL', text: 'Halves damage from heat, radiation and debris.' },
    nav: { name: 'Far-sight computer', cost: 285, tag: 'GUIDANCE', text: '+75% prediction horizon and denser time marks.' },
    scoop: { name: 'Corona scoop', cost: 360, tag: 'CAPABILITY', text: 'Slowly gathers fuel inside a star’s radiation band.' },
    broker: { name: 'Contract cipher', cost: 400, tag: 'ECONOMY', text: '+20% rewards from every new contract.' }
  };

  const $ = id => document.getElementById(id);
  const dom = {};
  [
    'space', 'system-name', 'speed-readout', 'alt-readout', 'reference-readout', 'mass-readout',
    'objective-type', 'objective-step', 'objective-name', 'target-distance', 'target-approach',
    'reward-readout', 'warning', 'warning-text', 'warning-icon', 'impact-card', 'impact-body',
    'impact-grade', 'impact-time', 'impact-speed', 'toast', 'tutorial-tip', 'tip-key', 'tip-text',
    'fuel-number', 'fuel-bar', 'hull-number', 'hull-bar', 'engine-number', 'engine-bar',
    'stabilizer-readout', 'warp-readout', 'zoom-readout', 'credits-readout', 'score-readout',
    'best-readout', 'pause-button', 'map-overlay', 'station-overlay', 'pause-overlay', 'end-overlay',
    'nav-map', 'map-title', 'mission-list', 'place-list', 'station-title', 'station-subtitle',
    'station-credits', 'station-flavor', 'fuel-service-copy', 'repair-service-copy', 'buy-fuel',
    'buy-repair', 'upgrade-list', 'resume-button', 'sound-button', 'trajectory-button',
    'restart-button', 'end-title', 'end-cause', 'end-score', 'new-best', 'end-stats', 'new-run-button'
  ].forEach(id => { dom[id] = $(id); });

  class AudioEngine {
    constructor() {
      this.enabled = localStorage.getItem(STORAGE_SOUND) !== 'off';
      this.ready = false;
      this.ctx = null;
      this.master = null;
    }
    init() {
      if (this.ready) {
        if (this.ctx?.state === 'suspended') this.ctx.resume().catch(() => {});
        return;
      }
      const AudioCtx = window.AudioContext || window.webkitAudioContext;
      if (!AudioCtx) return;
      try {
        this.ctx = new AudioCtx();
        this.master = this.ctx.createGain();
        this.master.gain.value = this.enabled ? 0.34 : 0;
        this.master.connect(this.ctx.destination);

        this.engineOsc = this.ctx.createOscillator();
        this.engineOsc.type = 'sawtooth';
        this.engineFilter = this.ctx.createBiquadFilter();
        this.engineFilter.type = 'lowpass';
        this.engineGain = this.ctx.createGain();
        this.engineGain.gain.value = 0;
        this.engineOsc.connect(this.engineFilter).connect(this.engineGain).connect(this.master);
        this.engineOsc.start();

        const noiseLength = this.ctx.sampleRate * 2;
        const buffer = this.ctx.createBuffer(1, noiseLength, this.ctx.sampleRate);
        const data = buffer.getChannelData(0);
        for (let i = 0; i < noiseLength; i++) data[i] = (Math.random() * 2 - 1) * (1 - i / noiseLength * .15);
        this.noise = this.ctx.createBufferSource();
        this.noise.buffer = buffer;
        this.noise.loop = true;
        this.noiseFilter = this.ctx.createBiquadFilter();
        this.noiseFilter.type = 'bandpass';
        this.noiseFilter.frequency.value = 1150;
        this.noiseGain = this.ctx.createGain();
        this.noiseGain.gain.value = 0;
        this.noise.connect(this.noiseFilter).connect(this.noiseGain).connect(this.master);
        this.noise.start();

        this.droneGain = this.ctx.createGain();
        this.droneGain.gain.value = .018;
        this.droneGain.connect(this.master);
        [43.65, 65.41].forEach((frequency, i) => {
          const o = this.ctx.createOscillator();
          o.type = i ? 'sine' : 'triangle';
          o.frequency.value = frequency;
          const g = this.ctx.createGain();
          g.gain.value = i ? .12 : .08;
          o.connect(g).connect(this.droneGain);
          o.start();
        });
        this.ready = true;
      } catch (error) {
        console.warn('Audio unavailable', error);
      }
    }
    update(engine, rcs, danger) {
      if (!this.ready) return;
      const t = this.ctx.currentTime;
      this.engineOsc.frequency.setTargetAtTime(48 + engine * 76, t, .04);
      this.engineFilter.frequency.setTargetAtTime(180 + engine * 720, t, .05);
      this.engineGain.gain.setTargetAtTime(engine * .19, t, .025);
      this.noiseGain.gain.setTargetAtTime(rcs * .055, t, .025);
      this.droneGain.gain.setTargetAtTime(danger ? .03 : .018, t, .4);
    }
    beep(kind = 'soft') {
      if (!this.ready || !this.enabled) return;
      const t = this.ctx.currentTime;
      const osc = this.ctx.createOscillator();
      const gain = this.ctx.createGain();
      const frequencies = { soft: [330, 440], mission: [440, 660], warning: [180, 120], buy: [520, 780], impact: [90, 45], jump: [150, 900] };
      const [a, b] = frequencies[kind] || frequencies.soft;
      osc.type = kind === 'impact' ? 'sawtooth' : 'sine';
      osc.frequency.setValueAtTime(a, t);
      osc.frequency.exponentialRampToValueAtTime(Math.max(30, b), t + (kind === 'jump' ? .7 : .2));
      gain.gain.setValueAtTime(.0001, t);
      gain.gain.exponentialRampToValueAtTime(kind === 'impact' ? .24 : .11, t + .012);
      gain.gain.exponentialRampToValueAtTime(.0001, t + (kind === 'jump' ? .85 : .28));
      osc.connect(gain).connect(this.master);
      osc.start(t);
      osc.stop(t + 1);
    }
    toggle() {
      this.enabled = !this.enabled;
      localStorage.setItem(STORAGE_SOUND, this.enabled ? 'on' : 'off');
      if (this.ready) this.master.gain.setTargetAtTime(this.enabled ? .34 : 0, this.ctx.currentTime, .05);
      return this.enabled;
    }
  }

  function makeBody(data) {
    return Object.assign({
      id: '', name: 'Unnamed', kind: 'planet', parentId: null, orbitRadius: 0, phase: 0,
      orbitRate: 0, direction: 1, radius: 30, mu: 0, color: '#8aa6a4', atmosphere: 0,
      landable: true, massRank: 2, services: null, seed: 1, gravity: true, label: true
    }, data);
  }

  function orbitRate(parentMu, radius, factor = 1) {
    return Math.sqrt(Math.max(1, parentMu) / Math.pow(radius, 3)) * factor;
  }

  function createHearth(seed) {
    const rng = new RNG(seed ^ 0x51ac0f2d);
    const star = makeBody({ id: 'star', name: 'VELA', kind: 'star', radius: 82, mu: 215000, color: '#ffd9a2', landable: false, massRank: 5, seed: 11 });
    const bodies = [star];
    const addOrbit = body => {
      const parent = bodies.find(b => b.id === body.parentId);
      body.orbitRate = orbitRate(parent.mu, body.orbitRadius, body.orbitFactor || 1);
      bodies.push(makeBody(body));
    };
    addOrbit({ id: 'luma', name: 'LUMA', kind: 'planet', parentId: 'star', orbitRadius: 370, phase: 2.45, radius: 31, mu: 1250, color: '#c67e5d', atmosphere: 10, massRank: 2, services: { fuel: true, repair: true, upgrades: [] }, seed: 21 });
    addOrbit({ id: 'haven', name: 'HAVEN', kind: 'planet', parentId: 'star', orbitRadius: 665, phase: .15, radius: 48, mu: 4400, color: '#75aaa6', atmosphere: 15, massRank: 3, services: { fuel: true, repair: true, upgrades: ['tank', 'struts', 'shield'] }, seed: 22 });
    addOrbit({ id: 'pica', name: 'PICA', kind: 'moon', parentId: 'haven', orbitRadius: 112, phase: .9, direction: 1, radius: 19, mu: 235, color: '#aeb5a6', massRank: 1, services: { fuel: true, repair: true, upgrades: ['rcs', 'injector'] }, seed: 23 });
    addOrbit({ id: 'kestrel', name: 'KESTREL ARRAY', kind: 'station', parentId: 'haven', orbitRadius: 166, phase: -.15, direction: 1, radius: 15, mu: 0, color: '#72ddd0', landable: true, massRank: 0, services: { fuel: true, repair: true, upgrades: ['injector', 'nav', 'broker'] }, seed: 24 });
    addOrbit({ id: 'orrery', name: 'ORRERY', kind: 'planet', parentId: 'star', orbitRadius: 1050, phase: 3.72, direction: 1, radius: 58, mu: 6900, color: '#8994bd', atmosphere: 12, massRank: 4, services: { fuel: true, repair: true, upgrades: ['scoop', 'shield', 'nav'] }, seed: 25 });
    addOrbit({ id: 'slate', name: 'SLATE', kind: 'moon', parentId: 'orrery', orbitRadius: 142, phase: 2.3, direction: -1, radius: 23, mu: 410, color: '#837f83', massRank: 1, seed: 26 });
    addOrbit({ id: 'nacre', name: 'NACRE', kind: 'planet', parentId: 'star', orbitRadius: 1510, phase: 5.15, direction: 1, radius: 50, mu: 3600, color: '#c2a879', atmosphere: 8, massRank: 3, services: { fuel: true, repair: true, upgrades: ['tank', 'scoop', 'struts'] }, seed: 27 });
    addOrbit({ id: 'outgate', name: 'FAR RELAY', kind: 'gate', parentId: 'star', orbitRadius: 1880, phase: 2.95, direction: 1, radius: 22, mu: 0, color: '#f3bd6a', landable: false, gravity: false, massRank: 0, seed: 28 });
    return {
      index: 0, name: 'HEARTH', className: 'YELLOW DWARF', seed, starId: 'star', bodies,
      outerRadius: 1950, startBodyId: 'pica', startSurfaceAngle: .9,
      debris: null, hazardScale: 1, flavor: 'The old neighborhood. Pilots still wave here.',
      anomalies: [{ x: -580, y: 760, name: 'A QUIET NUMBER', reward: 90, found: false }]
    };
  }

  function createProceduralSystem(index, runSeed) {
    const seed = hashString(`${runSeed}:${index}:escape-v`);
    const rng = new RNG(seed);
    const name = `${rng.pick(NAME_A)} ${rng.pick(NAME_B)}`.toUpperCase();
    const starKindRoll = rng.next();
    const className = index > 5 && starKindRoll < .16 ? 'NEUTRON EMBER' : index > 2 && starKindRoll < .34 ? 'WHITE DWARF' : rng.pick(['ORANGE DWARF', 'PALE SUN', 'VARIABLE STAR', 'YELLOW DWARF']);
    const starRadius = className === 'NEUTRON EMBER' ? 38 : rng.range(70, 102);
    const starMu = (className === 'NEUTRON EMBER' ? 350000 : rng.range(185000, 270000)) * (1 + Math.min(index, 12) * .025);
    const star = makeBody({ id: 'star', name: rng.pick(STAR_NAMES).toUpperCase(), kind: 'star', radius: starRadius, mu: starMu, color: className === 'NEUTRON EMBER' ? '#c7dcff' : rng.pick(STAR_COLORS), landable: false, massRank: 5, seed: seed ^ 3 });
    const bodies = [star];
    const addOrbit = body => {
      const parent = bodies.find(b => b.id === body.parentId);
      body.orbitRate = orbitRate(parent.mu, body.orbitRadius, body.orbitFactor || 1);
      bodies.push(makeBody(body));
    };
    const spacing = 1 + Math.min(index, 10) * .035;
    const count = clamp(3 + rng.int(0, 2) + Math.floor(index / 5), 3, 6);
    let orbit = rng.range(340, 420) * spacing;
    const upgradeIds = Object.keys(UPGRADES);
    let serviceCount = 0;
    for (let p = 0; p < count; p++) {
      const radius = rng.range(27, 62);
      const mu = Math.pow(radius / 35, 2.15) * rng.range(1250, 2600);
      const id = `p${p}`;
      const planetName = `${rng.pick(NAME_A)}${rng.chance(.25) ? ' ' + rng.pick(['I', 'II', 'PRIME']) : ''}`.toUpperCase();
      const hasUpgradeMarket = (p === 1 || rng.chance(.32)) && serviceCount < 3;
      if (hasUpgradeMarket) serviceCount++;
      const services = { fuel: true, repair: true, upgrades: hasUpgradeMarket ? rng.shuffle(upgradeIds).slice(0, 3) : [] };
      addOrbit({
        id, name: planetName, kind: 'planet', parentId: 'star', orbitRadius: orbit, phase: rng.range(0, TAU),
        direction: rng.chance(.08) ? -1 : 1, radius, mu, color: rng.pick(PLANET_COLORS),
        atmosphere: rng.chance(.58) ? rng.range(7, 18) : 0, massRank: clamp(Math.round(radius / 16), 2, 4),
        services, seed: seed + p * 103
      });
      const moonCount = rng.chance(.62) ? (rng.chance(.25) ? 2 : 1) : 0;
      let moonOrbit = radius + rng.range(48, 72);
      for (let m = 0; m < moonCount; m++) {
        const moonRadius = rng.range(13, 25);
        const moonServices = !hasUpgradeMarket && m === 0 && serviceCount < 2 && rng.chance(.5)
          ? { fuel: true, repair: true, upgrades: rng.shuffle(upgradeIds).slice(0, 2) } : null;
        if (moonServices) serviceCount++;
        addOrbit({
          id: `${id}m${m}`, name: `${rng.pick(NAME_A)} ${String.fromCharCode(97 + m)}`.toUpperCase(), kind: 'moon', parentId: id,
          orbitRadius: moonOrbit, phase: rng.range(0, TAU), direction: rng.chance(.35) ? -1 : 1,
          radius: moonRadius, mu: rng.range(130, 520), color: rng.pick(['#9ca09c', '#857d78', '#a79b88', '#7e8994']),
          atmosphere: 0, massRank: 1, services: moonServices, seed: seed + p * 89 + m * 17
        });
        moonOrbit += moonRadius + rng.range(45, 75);
      }
      if (rng.chance(.34) && p > 0) {
        addOrbit({
          id: `station${p}`, name: `${rng.pick(NAME_A)} RELAY`.toUpperCase(), kind: 'station', parentId: id,
          orbitRadius: radius + rng.range(65, 95), phase: rng.range(0, TAU), direction: 1,
          radius: 15, mu: 0, color: '#72ddd0', massRank: 0,
          services: { fuel: true, repair: true, upgrades: rng.shuffle(upgradeIds).slice(0, 3) }, seed: seed + 700 + p
        });
        serviceCount++;
      }
      orbit += rng.range(310, 470) * spacing + radius;
    }
    if (serviceCount === 0) bodies.find(b => b.kind === 'planet' && b.id === 'p1').services.upgrades = rng.shuffle(upgradeIds).slice(0, 3);
    const outerRadius = orbit + 250;
    addOrbit({ id: 'ingate', name: 'ARRIVAL WAKE', kind: 'gate', parentId: 'star', orbitRadius: outerRadius - 120, phase: .12, direction: 1, radius: 19, mu: 0, color: '#6d9eaa', landable: false, gravity: false, label: false, massRank: 0, seed: seed + 900 });
    addOrbit({ id: 'outgate', name: 'OUTBOUND RELAY', kind: 'gate', parentId: 'star', orbitRadius: outerRadius, phase: Math.PI + rng.range(-.65, .65), direction: 1, radius: 23, mu: 0, color: '#f3bd6a', landable: false, gravity: false, massRank: 0, seed: seed + 901 });
    const beltCenter = bodies.filter(b => b.kind === 'planet')[Math.min(2, count - 1)].orbitRadius + 150;
    const anomalies = Array.from({ length: rng.int(1, 2) }, (_, i) => {
      const r = rng.range(300, outerRadius * .88), a = rng.range(0, TAU);
      return { x: Math.cos(a) * r, y: Math.sin(a) * r, name: rng.pick(['THE BLUE PAUSE', 'AN OLD VECTOR', 'GLASS SIGNAL', 'THE THIRD ECHO', 'UNSENT WEATHER']), reward: 70 + index * 30 + i * 25, found: false };
    });
    return {
      index, name, className, seed, starId: 'star', bodies, outerRadius: outerRadius + 50,
      startBodyId: null, startSurfaceAngle: 0,
      debris: index > 0 ? { radius: beltCenter, width: rng.range(65, 115), density: .55 + index * .07, seed: seed ^ 90 } : null,
      hazardScale: 1 + index * .13,
      flavor: rng.pick(['The charts disagree at the edges.', 'A relay is talking to nobody.', 'Old orbits, new trouble.', 'The dark here has texture.', 'Every signal arrives slightly late.']),
      anomalies
    };
  }

  class Game {
    constructor() {
      this.canvas = dom.space;
      this.ctx = this.canvas.getContext('2d', { alpha: false });
      this.mapCtx = dom['nav-map'].getContext('2d');
      this.audio = new AudioEngine();
      this.runSeed = (Date.now() ^ Math.floor(Math.random() * 0xffffffff)) >>> 0;
      this.best = Number(localStorage.getItem(STORAGE_BEST) || 0);
      this.keys = Object.create(null);
      this.pointerTouches = new Map();
      this.particles = [];
      this.starfield = this.makeStarfield();
      this.overlay = null;
      this.paused = false;
      this.ended = false;
      this.lastTime = performance.now();
      this.accumulator = 0;
      this.realClock = 0;
      this.uiClock = 0;
      this.predictionClock = 0;
      this.frameCount = 0;
      this.guidanceMode = 2;
      this.resize();
      this.bindEvents();
      this.startRun();
      requestAnimationFrame(t => this.frame(t));
    }

    makeStarfield() {
      const rng = new RNG(0x8472c19);
      return Array.from({ length: 210 }, () => ({
        x: rng.next(), y: rng.next(), z: rng.range(.15, 1), size: rng.range(.35, 1.55), hue: rng.pick(['#d8f4ef', '#9abac2', '#ccbfa7', '#66858c'])
      }));
    }

    resize() {
      this.width = window.innerWidth;
      this.height = window.innerHeight;
      this.dpr = Math.min(window.devicePixelRatio || 1, 2.25);
      this.canvas.width = Math.round(this.width * this.dpr);
      this.canvas.height = Math.round(this.height * this.dpr);
      this.canvas.style.width = `${this.width}px`;
      this.canvas.style.height = `${this.height}px`;
      this.ctx.setTransform(this.dpr, 0, 0, this.dpr, 0, 0);
      if (this.camera) this.camera.snap = true;
      if (this.overlay === 'map') this.resizeMap();
    }

    bindEvents() {
      window.addEventListener('resize', () => this.resize());
      window.addEventListener('keydown', event => this.onKey(event, true), { passive: false });
      window.addEventListener('keyup', event => this.onKey(event, false), { passive: false });
      window.addEventListener('blur', () => this.clearHeldControls());
      document.addEventListener('visibilitychange', () => {
        if (document.hidden && !this.ended && !this.overlay) this.openOverlay('pause');
      });
      window.addEventListener('pointerdown', () => this.audio.init(), { once: true });
      window.addEventListener('keydown', () => this.audio.init(), { once: true });
      this.canvas.addEventListener('wheel', event => {
        event.preventDefault();
        this.camera.userZoom = clamp(this.camera.userZoom * Math.exp(event.deltaY * .0012), .16, 40);
      }, { passive: false });

      this.canvas.addEventListener('pointerdown', event => {
        if (event.pointerType !== 'mouse') {
          this.pointerTouches.set(event.pointerId, { x: event.clientX, y: event.clientY });
          if (this.pointerTouches.size === 2) {
            const pts = [...this.pointerTouches.values()];
            this.pinchStart = { distance: dist(pts[0], pts[1]), zoom: this.camera.userZoom };
          }
        }
      });
      this.canvas.addEventListener('pointermove', event => {
        if (!this.pointerTouches.has(event.pointerId)) return;
        this.pointerTouches.set(event.pointerId, { x: event.clientX, y: event.clientY });
        if (this.pointerTouches.size === 2 && this.pinchStart) {
          const pts = [...this.pointerTouches.values()];
          const d = Math.max(20, dist(pts[0], pts[1]));
          this.camera.userZoom = clamp(this.pinchStart.zoom * this.pinchStart.distance / d, .16, 40);
        }
      });
      const clearPointer = event => {
        this.pointerTouches.delete(event.pointerId);
        if (this.pointerTouches.size < 2) this.pinchStart = null;
      };
      this.canvas.addEventListener('pointerup', clearPointer);
      this.canvas.addEventListener('pointercancel', clearPointer);

      document.querySelectorAll('#touch-controls button').forEach(button => {
        const action = button.dataset.action;
        if (button.classList.contains('hold')) {
          const release = event => {
            event.preventDefault();
            this.keys[action] = false;
            button.classList.remove('pressed');
          };
          button.addEventListener('pointerdown', event => {
            event.preventDefault();
            button.setPointerCapture(event.pointerId);
            this.keys[action] = true;
            button.classList.add('pressed');
            this.audio.init();
          });
          button.addEventListener('pointerup', release);
          button.addEventListener('pointercancel', release);
          button.addEventListener('lostpointercapture', release);
        } else {
          button.addEventListener('pointerdown', event => {
            event.preventDefault();
            button.setPointerCapture(event.pointerId);
            button.classList.add('pressed');
          });
          button.addEventListener('pointerup', event => {
            event.preventDefault();
            button.classList.remove('pressed');
            this.triggerAction(action);
          });
          button.addEventListener('pointercancel', () => button.classList.remove('pressed'));
        }
      });

      dom['pause-button'].addEventListener('click', () => this.openOverlay('pause'));
      document.querySelectorAll('[data-close]').forEach(button => button.addEventListener('click', () => this.closeOverlay(button.dataset.close)));
      dom['resume-button'].addEventListener('click', () => this.closeOverlay('pause'));
      dom['sound-button'].addEventListener('click', () => {
        this.audio.init();
        const enabled = this.audio.toggle();
        dom['sound-button'].textContent = `SOUND · ${enabled ? 'ON' : 'OFF'}`;
      });
      dom['trajectory-button'].addEventListener('click', () => {
        this.guidanceMode = (this.guidanceMode + 1) % 3;
        dom['trajectory-button'].textContent = `GUIDANCE · ${['OFF', 'COAST', 'FULL'][this.guidanceMode]}`;
      });
      dom['restart-button'].addEventListener('click', () => {
        if (dom['restart-button'].dataset.confirm === 'yes') {
          dom['restart-button'].dataset.confirm = '';
          this.closeOverlay('pause');
          this.loseRun('RUN ABANDONED', 'The expedition was recalled by its pilot.');
        } else {
          dom['restart-button'].dataset.confirm = 'yes';
          dom['restart-button'].textContent = 'PRESS AGAIN TO CONFIRM';
          setTimeout(() => {
            dom['restart-button'].dataset.confirm = '';
            dom['restart-button'].textContent = 'ABANDON RUN';
          }, 2600);
        }
      });
      dom['new-run-button'].addEventListener('click', () => this.startRun());
      dom['buy-fuel'].addEventListener('click', () => this.buyFuel());
      dom['buy-repair'].addEventListener('click', () => this.buyRepair());
      dom['mission-list'].addEventListener('click', event => {
        const card = event.target.closest('[data-mission-id]');
        if (card) { this.selectMission(card.dataset.missionId); this.closeOverlay('map'); }
      });
      dom['place-list'].addEventListener('click', event => {
        const card = event.target.closest('[data-place-id]');
        if (card) { this.selectPlace(card.dataset.placeId); this.closeOverlay('map'); }
      });
      dom['upgrade-list'].addEventListener('click', event => {
        const button = event.target.closest('[data-upgrade-id]');
        if (button) this.tradeUpgrade(button.dataset.upgradeId);
      });
    }

    onKey(event, down) {
      const controls = {
        ArrowLeft: 'turnLeft', ArrowRight: 'turnRight', ArrowUp: 'prograde', ArrowDown: 'retrograde',
        Space: 'thrust', KeyW: 'warp', Minus: 'zoomOut', Equal: 'zoomIn', KeyV: 'systemView'
      };
      if (controls[event.code]) {
        event.preventDefault();
        this.keys[controls[event.code]] = down;
        return;
      }
      if (!down || event.repeat) return;
      const actions = { KeyS: 'stabilizer', Tab: 'nextTarget', KeyT: 'map', Enter: 'station', Escape: 'pause' };
      if (actions[event.code]) {
        event.preventDefault();
        this.triggerAction(actions[event.code]);
      }
    }

    triggerAction(action) {
      this.audio.init();
      if (this.ended) return;
      if (action === 'pause') {
        if (this.overlay) this.closeOverlay(this.overlay); else this.openOverlay('pause');
      } else if (action === 'stabilizer' && !this.ended && !this.overlay) {
        this.ship.stabilizer = !this.ship.stabilizer;
        this.toast(`ROTATION STABILIZER ${this.ship.stabilizer ? 'ON' : 'OFF'}`);
        this.audio.beep('soft');
      } else if (action === 'nextTarget' && !this.ended && !this.overlay) {
        this.cycleMission();
      } else if (action === 'map' && !this.ended) {
        if (this.overlay === 'map') this.closeOverlay('map'); else if (!this.overlay) this.openOverlay('map');
      } else if (action === 'station' && !this.ended) {
        if (this.overlay === 'station') this.closeOverlay('station'); else if (!this.overlay) this.openStation();
      }
    }

    clearHeldControls() {
      ['turnLeft', 'turnRight', 'prograde', 'retrograde', 'thrust', 'warp', 'zoomOut', 'zoomIn', 'systemView'].forEach(key => { this.keys[key] = false; });
      if (this.ship) this.ship.enginePower = 0;
      document.querySelectorAll('#touch-controls .pressed').forEach(button => button.classList.remove('pressed'));
    }

    startRun() {
      this.keys = Object.create(null);
      this.runSeed = (Date.now() ^ Math.floor(Math.random() * 0xffffffff)) >>> 0;
      this.missionRng = new RNG(this.runSeed ^ 0xa17c9e31);
      this.system = createHearth(this.runSeed);
      this.simTime = 0;
      this.rebuildBodyMap();
      this.credits = 160;
      this.score = 0;
      this.earned = 0;
      this.upgrades = new Set();
      this.stats = { missions: 0, landings: 0, systems: 1, distance: 0, discoveries: 0 };
      this.systemMissionCount = 0;
      this.onboardingPhase = 0;
      this.missionSerial = 1;
      this.missions = [];
      this.customTargetId = null;
      this.selectedMissionId = null;
      this.pendingJump = false;
      this.jumpFlash = 0;
      this.ended = false;
      this.paused = false;
      this.overlay = null;
      this.accumulator = 0;
      this.realClock = 0;
      this.toastUntil = 0;
      this.warningCooldown = 0;
      this.hazardStatus = null;
      this.lastDamageCause = 'Hull integrity failed.';
      this.particles.length = 0;
      document.querySelectorAll('.overlay').forEach(el => {
        el.classList.remove('open');
        el.setAttribute('aria-hidden', 'true');
      });

      const startBody = this.bodyById.get(this.system.startBodyId);
      const state = this.bodyState(startBody, this.simTime);
      const a = this.system.startSurfaceAngle;
      const nx = Math.cos(a), ny = Math.sin(a);
      this.ship = {
        x: state.x + nx * (startBody.radius + SHIP_RADIUS),
        y: state.y + ny * (startBody.radius + SHIP_RADIUS),
        vx: state.vx, vy: state.vy, angle: a, angularVelocity: 0,
        fuel: 100, hull: 100, enginePower: 0, stabilizer: true, rcsTorque: 0,
        turnIdle: 0, landedOn: startBody.id, landedAngle: a, landingLatch: .2,
        collisionGraceBody: null, collisionGrace: 0
      };
      this.camera = { x: this.ship.x, y: this.ship.y, zoom: .3, userZoom: 1, desiredZoom: .3, snap: true };
      this.currentWarp = 1;

      const launch = {
        id: this.nextMissionId(), main: true, accepted: true, type: 'launch', title: 'CLEAR PICA',
        subtitle: 'Launch trial · climb 45 km above the surface', targetId: 'pica', reward: 70,
        risk: 0, progress: 0, originAngle: a, createdAt: this.simTime
      };
      this.missions.push(launch);
      this.missions.push({
        id: this.nextMissionId(), main: false, accepted: false, type: 'land', title: 'HAVEN POST',
        subtitle: 'Carry survey film to the green capital', targetId: 'haven', reward: 245,
        risk: 1, progress: 0, createdAt: this.simTime
      });
      this.missions.push({
        id: this.nextMissionId(), main: false, accepted: false, type: 'scan', title: 'SLATE WHISPER',
        subtitle: 'Hold a close pass for three seconds', targetId: 'slate', reward: 390,
        risk: 2, progress: 0, createdAt: this.simTime
      });
      this.selectedMissionId = launch.id;
      this.prediction = null;
      this.computePrediction();
      this.updateUI(true);
      this.toast('FLIGHT COMPUTER ONLINE · HOLD SPACE TO LIFT', 4.5);
      dom['sound-button'].textContent = `SOUND · ${this.audio.enabled ? 'ON' : 'OFF'}`;
    }

    rebuildBodyMap() {
      this.bodyById = new Map(this.system.bodies.map(body => [body.id, body]));
    }

    nextMissionId() { return `m${this.missionSerial++}`; }

    bodyState(bodyOrId, time, cache = new Map()) {
      const body = typeof bodyOrId === 'string' ? this.bodyById.get(bodyOrId) : bodyOrId;
      if (!body) return { x: 0, y: 0, vx: 0, vy: 0 };
      if (cache.has(body.id)) return cache.get(body.id);
      if (!body.parentId) {
        const state = { x: 0, y: 0, vx: 0, vy: 0, angle: 0 };
        cache.set(body.id, state);
        return state;
      }
      const parent = this.bodyById.get(body.parentId);
      const ps = this.bodyState(parent, time, cache);
      const omega = body.orbitRate * body.direction;
      const angle = body.phase + omega * time;
      const ca = Math.cos(angle), sa = Math.sin(angle);
      const state = {
        x: ps.x + ca * body.orbitRadius,
        y: ps.y + sa * body.orbitRadius,
        vx: ps.vx - sa * body.orbitRadius * omega,
        vy: ps.vy + ca * body.orbitRadius * omega,
        angle
      };
      cache.set(body.id, state);
      return state;
    }

    allBodyStates(time) {
      const cache = new Map();
      this.system.bodies.forEach(body => this.bodyState(body, time, cache));
      return cache;
    }

    nearestBodyAt(x, y, time = this.simTime) {
      let best = null;
      let bestAltitude = Infinity;
      const states = this.allBodyStates(time);
      for (const body of this.system.bodies) {
        if (body.kind === 'gate') continue;
        const state = states.get(body.id);
        const altitude = Math.hypot(x - state.x, y - state.y) - body.radius;
        if (altitude < bestAltitude) {
          bestAltitude = altitude;
          best = { body, state, altitude };
        }
      }
      return best;
    }

    referenceBodyAt(x, y, time = this.simTime) {
      let best = null;
      let strength = -Infinity;
      const states = this.allBodyStates(time);
      for (const body of this.system.bodies) {
        if (!body.gravity || body.mu <= 0) continue;
        const state = states.get(body.id);
        const d2 = Math.max(25, (x - state.x) ** 2 + (y - state.y) ** 2);
        const influence = body.mu / d2;
        if (influence > strength) {
          strength = influence;
          best = { body, state, strength };
        }
      }
      return best;
    }

    relativeVelocity(reference = null) {
      const ref = reference || this.referenceBodyAt(this.ship.x, this.ship.y);
      return ref ? { x: this.ship.vx - ref.state.vx, y: this.ship.vy - ref.state.vy } : { x: this.ship.vx, y: this.ship.vy };
    }

    maxFuel() { return this.upgrades.has('tank') ? 135 : 100; }
    maxHull() { return 100; }
    thrustPower() { return this.upgrades.has('injector') ? 10.6 : 8.5; }
    rcsPower() { return this.upgrades.has('rcs') ? 5.2 : 3.85; }
    safeLandingSpeed() { return this.upgrades.has('struts') ? 7.7 : 5.3; }
    roughLandingSpeed() { return this.upgrades.has('struts') ? 14.8 : 10.3; }
    hazardMultiplier() { return this.upgrades.has('shield') ? .48 : 1; }
    rewardMultiplier() { return this.upgrades.has('broker') ? 1.2 : 1; }

    selectedMission() { return this.missions.find(m => m.id === this.selectedMissionId) || null; }

    targetInfo(time = this.simTime) {
      const mission = this.selectedMission();
      const targetId = mission ? mission.targetId : this.customTargetId;
      const body = this.bodyById.get(targetId);
      if (!body) {
        const fallback = this.bodyById.get('outgate') || this.system.bodies[0];
        const state = this.bodyState(fallback, time);
        return { body: fallback, state, x: state.x, y: state.y, vx: state.vx, vy: state.vy, name: fallback.name, mission: null };
      }
      const state = this.bodyState(body, time);
      if (mission?.type === 'launch') {
        const a = mission.originAngle;
        const height = body.radius + 48;
        return {
          body, state, x: state.x + Math.cos(a) * height, y: state.y + Math.sin(a) * height,
          vx: state.vx, vy: state.vy, name: `CLEAR ${body.name}`, mission, pointTarget: true
        };
      }
      return { body, state, x: state.x, y: state.y, vx: state.vx, vy: state.vy, name: body.name, mission };
    }

    targetMetrics(time = this.simTime) {
      const target = this.targetInfo(time);
      const dx = target.x - this.ship.x, dy = target.y - this.ship.y;
      const centerDistance = Math.hypot(dx, dy);
      const surfaceDistance = target.pointTarget ? centerDistance : Math.max(0, centerDistance - target.body.radius);
      const rvx = target.vx - this.ship.vx, rvy = target.vy - this.ship.vy;
      const approach = centerDistance > .001 ? -(rvx * dx + rvy * dy) / centerDistance : 0;
      const relativeSpeed = Math.hypot(rvx, rvy);
      return { target, dx, dy, centerDistance, surfaceDistance, approach, relativeSpeed };
    }

    selectMission(id) {
      if (!this.missions.some(m => m.id === id)) return;
      this.selectedMissionId = id;
      this.customTargetId = null;
      const m = this.selectedMission();
      const wasAccepted = m.accepted || m.main;
      m.accepted = true;
      this.toast(`${wasAccepted ? 'TARGET' : 'CONTRACT ACCEPTED'} · ${m.title}`);
      this.computePrediction();
      this.updateUI(true);
    }

    selectPlace(id) {
      if (!this.bodyById.has(id)) return;
      this.selectedMissionId = null;
      this.customTargetId = id;
      this.toast(`NAV TARGET · ${this.bodyById.get(id).name}`);
      this.computePrediction();
      this.updateUI(true);
    }

    cycleMission() {
      const active = this.missions.filter(m => m.main || m.accepted);
      if (!active.length) return;
      const index = active.findIndex(m => m.id === this.selectedMissionId);
      const next = active[(index + 1 + active.length) % active.length];
      this.selectMission(next.id);
      this.audio.beep('soft');
    }

    generateMission(main = false) {
      if (main && this.systemMissionCount >= 4) {
        const gateMission = {
          id: this.nextMissionId(), main: true, accepted: true, type: 'gate', title: 'ESCAPE VECTOR',
          subtitle: `Cross the outbound relay to system ${this.system.index + 2}`,
          targetId: 'outgate', reward: Math.round((280 + this.system.index * 145) * this.rewardMultiplier()),
          risk: 3, progress: 0, createdAt: this.simTime
        };
        this.missions.push(gateMission);
        return gateMission;
      }
      const candidates = this.system.bodies.filter(body => body.landable && body.kind !== 'star' && body.kind !== 'gate' && body.id !== this.ship.landedOn);
      if (!candidates.length) return null;
      let body = this.missionRng.pick(candidates);
      const existingTargets = new Set(this.missions.map(m => m.targetId));
      for (let i = 0; i < 8 && existingTargets.has(body.id); i++) body = this.missionRng.pick(candidates);
      const roll = this.missionRng.next();
      let type = body.kind === 'station' && roll < .4 ? 'rendezvous' : roll < .56 ? 'land' : roll < .79 ? 'scan' : 'rendezvous';
      if (main && this.system.index === 0 && this.onboardingPhase === 1) { type = 'rendezvous'; body = this.bodyById.get('kestrel'); }
      const targetState = this.bodyState(body, this.simTime);
      const distanceNow = Math.hypot(this.ship.x - targetState.x, this.ship.y - targetState.y);
      const risk = clamp(Math.round((body.massRank + this.system.index + distanceNow / 800) / 2), 1, 5);
      const base = type === 'land' ? 180 : type === 'scan' ? 150 : 125;
      const reward = Math.round((base + distanceNow * .11 + risk * 42 + this.system.index * 95) * this.rewardMultiplier() / 5) * 5;
      const verbs = {
        land: ['SURFACE DELIVERY', 'DOWNLINK PACKAGE', 'DUST POST', 'GROUND TRUTH'],
        scan: ['CLOSE LISTEN', 'MAGNETIC PORTRAIT', 'LIMB SURVEY', 'WHISPER PASS'],
        rendezvous: ['SIGNAL HANDSHAKE', 'BEACON CHECK', 'FAST POST', 'PARALLAX TEST']
      };
      const subtitles = {
        land: `Land safely on ${titleCase(body.name)}`,
        scan: `Hold inside ${Math.round(body.radius + 55)} km for three seconds`,
        rendezvous: `Match the moving beacon at ${titleCase(body.name)}`
      };
      const mission = {
        id: this.nextMissionId(), main, accepted: main, type, title: `${this.missionRng.pick(verbs[type])} / ${body.name}`,
        subtitle: subtitles[type], targetId: body.id, reward, risk, progress: 0, createdAt: this.simTime
      };
      this.missions.push(mission);
      return mission;
    }

    completeMission(mission) {
      if (!mission || !this.missions.includes(mission)) return;
      const wasSelected = mission.id === this.selectedMissionId;
      const reward = mission.reward;
      this.credits += reward;
      this.score += reward;
      this.earned += reward;
      this.stats.missions++;
      this.systemMissionCount += mission.main ? 1 : 0;
      this.missions = this.missions.filter(m => m !== mission);
      this.audio.beep('mission');
      this.toast(`CONTRACT COMPLETE · +¢${reward}`, 3.4);

      let next = null;
      if (mission.type === 'launch' && this.onboardingPhase === 0) {
        this.onboardingPhase = 1;
        next = this.generateMission(true);
      } else if (mission.main && mission.type !== 'gate') {
        if (this.onboardingPhase === 1) this.onboardingPhase = 2;
        next = this.generateMission(true);
      }
      while (this.missions.filter(m => !m.main).length < 2) this.generateMission(false);
      if (wasSelected) {
        const main = next || this.missions.find(m => m.main) || this.missions[0];
        if (main) { this.selectedMissionId = main.id; this.customTargetId = null; }
      }
      if (mission.type === 'gate') this.pendingJump = true;
      this.computePrediction();
    }

    updateMissionConditions(dt) {
      const nearest = this.nearestBodyAt(this.ship.x, this.ship.y);
      for (const mission of [...this.missions]) {
        if (!mission.main && !mission.accepted) continue;
        const body = this.bodyById.get(mission.targetId);
        if (!body) continue;
        const state = this.bodyState(body, this.simTime);
        const dx = this.ship.x - state.x, dy = this.ship.y - state.y;
        const d = Math.hypot(dx, dy);
        const relSpeed = Math.hypot(this.ship.vx - state.vx, this.ship.vy - state.vy);
        let complete = false;
        if (mission.type === 'launch') complete = nearest?.body.id === body.id && nearest.altitude >= 45;
        else if (mission.type === 'land') complete = this.ship.landedOn === body.id;
        else if (mission.type === 'rendezvous') complete = d < body.radius + 28 && relSpeed < 18;
        else if (mission.type === 'gate') complete = d < body.radius + 7;
        else if (mission.type === 'scan') {
          if (d < body.radius + 55 && !this.ship.landedOn) mission.progress += dt;
          else mission.progress = Math.max(0, mission.progress - dt * .65);
          complete = mission.progress >= 3;
        }
        if (complete) this.completeMission(mission);
      }
    }

    jumpToNextSystem() {
      this.pendingJump = false;
      const nextIndex = this.system.index + 1;
      this.system = createProceduralSystem(nextIndex, this.runSeed);
      this.rebuildBodyMap();
      this.systemMissionCount = 0;
      this.onboardingPhase = 99;
      this.missions = [];
      const entry = this.bodyById.get('ingate');
      const es = this.bodyState(entry, this.simTime);
      const radial = Math.atan2(es.y, es.x);
      const inwardX = -Math.cos(radial), inwardY = -Math.sin(radial);
      this.ship.x = es.x + inwardX * 48;
      this.ship.y = es.y + inwardY * 48;
      this.ship.vx = es.vx + inwardX * 11;
      this.ship.vy = es.vy + inwardY * 11;
      this.ship.angle = Math.atan2(inwardY, inwardX);
      this.ship.angularVelocity = 0;
      this.ship.enginePower = 0;
      this.ship.landedOn = null;
      this.ship.collisionGraceBody = 'ingate';
      this.ship.collisionGrace = 2;
      this.stats.systems++;
      this.jumpFlash = 1;
      this.camera.snap = true;
      const serviceBodies = this.system.bodies.filter(b => b.services && b.kind !== 'station');
      const destination = serviceBodies[0] || this.system.bodies.find(b => b.kind === 'planet');
      const state = this.bodyState(destination, this.simTime);
      const reward = Math.round((290 + nextIndex * 120 + Math.hypot(this.ship.x - state.x, this.ship.y - state.y) * .08) * this.rewardMultiplier() / 5) * 5;
      const main = {
        id: this.nextMissionId(), main: true, accepted: true, type: 'land', title: `FIRST FOOTFALL / ${destination.name}`,
        subtitle: `Establish a safe landing in ${titleCase(this.system.name)}`, targetId: destination.id,
        reward, risk: clamp(nextIndex + 1, 2, 5), progress: 0, createdAt: this.simTime
      };
      this.missions.push(main);
      this.generateMission(false);
      this.generateMission(false);
      this.selectedMissionId = main.id;
      this.customTargetId = null;
      this.audio.beep('jump');
      this.toast(`SYSTEM ${nextIndex + 1} · ${this.system.name} · ${this.system.flavor}`, 5);
      this.computePrediction();
      this.updateUI(true);
    }

    accelerationAt(x, y, vx, vy, time) {
      let ax = 0, ay = 0;
      const states = this.allBodyStates(time);
      for (const body of this.system.bodies) {
        if (!body.gravity || body.mu <= 0) continue;
        const state = states.get(body.id);
        const dx = state.x - x, dy = state.y - y;
        const d2 = Math.max(9, dx * dx + dy * dy);
        const d = Math.sqrt(d2);
        const acceleration = body.mu / (d2 * d);
        ax += dx * acceleration;
        ay += dy * acceleration;
        if (body.atmosphere > 0) {
          const altitude = d - body.radius;
          if (altitude > 0 && altitude < body.atmosphere) {
            const density = Math.pow(1 - altitude / body.atmosphere, 2);
            const rvx = vx - state.vx, rvy = vy - state.vy;
            const speed = Math.hypot(rvx, rvy);
            const drag = Math.min(.6, density * .014 * speed);
            ax -= rvx * drag;
            ay -= rvy * drag;
          }
        }
      }
      return { x: ax, y: ay };
    }

    updateControls(controlDt) {
      const ship = this.ship;
      if (this.keys.thrust && ship.fuel > 0) ship.enginePower = Math.min(1, ship.enginePower + controlDt * 1.65);
      else ship.enginePower = 0;
      let torque = 0;
      const ref = this.referenceBodyAt(ship.x, ship.y);
      const rv = this.relativeVelocity(ref);
      const speed = Math.hypot(rv.x, rv.y);
      if ((this.keys.prograde || this.keys.retrograde) && speed > .05) {
        let targetAngle = Math.atan2(rv.y, rv.x) + (this.keys.retrograde ? Math.PI : 0);
        const error = wrapAngle(targetAngle - ship.angle);
        const desiredRate = clamp(error * 3.4, -2.8, 2.8);
        const rateError = desiredRate - ship.angularVelocity;
        torque = clamp(rateError * 2.3, -1, 1);
        ship.turnIdle = 0;
      } else {
        const manual = (this.keys.turnLeft ? 1 : 0) - (this.keys.turnRight ? 1 : 0);
        if (manual) {
          torque = manual;
          ship.turnIdle = 0;
        } else {
          ship.turnIdle += controlDt;
          if (ship.stabilizer && ship.turnIdle > .16 && Math.abs(ship.angularVelocity) > .012) {
            torque = clamp(-ship.angularVelocity * 2.4, -1, 1);
          }
        }
      }
      ship.rcsTorque = torque;
      ship.angularVelocity += torque * this.rcsPower() * controlDt;
      if (ship.stabilizer && !this.keys.turnLeft && !this.keys.turnRight && !this.keys.prograde && !this.keys.retrograde && Math.abs(ship.angularVelocity) < .025) ship.angularVelocity = 0;
      ship.angularVelocity = clamp(ship.angularVelocity, -4.4, 4.4);
      ship.angle = wrapAngle(ship.angle + ship.angularVelocity * controlDt);
    }

    physicsStep(dt, warpFactor) {
      if (this.ended) return;
      const controlDt = dt / warpFactor;
      this.updateControls(controlDt);
      const ship = this.ship;
      ship.landingLatch = Math.max(0, ship.landingLatch - controlDt);
      ship.collisionGrace = Math.max(0, ship.collisionGrace - dt);
      if (ship.enginePower > 0 && ship.fuel > 0) {
        ship.fuel = Math.max(0, ship.fuel - ship.enginePower * 1.12 * controlDt);
        if (ship.fuel <= 0) ship.enginePower = 0;
      }

      if (ship.landedOn) {
        this.simTime += dt;
        const body = this.bodyById.get(ship.landedOn);
        const state = this.bodyState(body, this.simTime);
        const nx = Math.cos(ship.landedAngle), ny = Math.sin(ship.landedAngle);
        ship.x = state.x + nx * (body.radius + SHIP_RADIUS);
        ship.y = state.y + ny * (body.radius + SHIP_RADIUS);
        ship.vx = state.vx;
        ship.vy = state.vy;
        const outward = Math.cos(ship.angle) * nx + Math.sin(ship.angle) * ny;
        const surfaceGravity = body.mu / Math.max(1, body.radius * body.radius);
        if (ship.landingLatch <= 0 && ship.enginePower * this.thrustPower() * Math.max(0, outward) > surfaceGravity * .85 + .12) {
          ship.landedOn = null;
          ship.x += nx * 1.2;
          ship.y += ny * 1.2;
          ship.collisionGraceBody = body.id;
          ship.collisionGrace = .7;
          this.toast(`LIFTOFF · ${body.name}`);
        }
      } else {
        const oldX = ship.x, oldY = ship.y;
        const thrust = ship.enginePower * this.thrustPower() / warpFactor;
        const tx = Math.cos(ship.angle) * thrust, ty = Math.sin(ship.angle) * thrust;
        const a0 = this.accelerationAt(ship.x, ship.y, ship.vx, ship.vy, this.simTime);
        const halfVx = ship.vx + (a0.x + tx) * dt * .5;
        const halfVy = ship.vy + (a0.y + ty) * dt * .5;
        ship.x += halfVx * dt;
        ship.y += halfVy * dt;
        this.stats.distance += Math.hypot(ship.x - oldX, ship.y - oldY);
        this.simTime += dt;
        const a1 = this.accelerationAt(ship.x, ship.y, halfVx, halfVy, this.simTime);
        ship.vx = halfVx + (a1.x + tx) * dt * .5;
        ship.vy = halfVy + (a1.y + ty) * dt * .5;
        this.applyHazards(dt);
        this.checkCollisions();
      }
      this.updateMissionConditions(dt);
      this.checkAnomalies();
      this.checkGateTransit();
    }

    applyHazards(dt) {
      const ship = this.ship;
      const star = this.bodyById.get(this.system.starId);
      const starState = this.bodyState(star, this.simTime);
      const starDistance = Math.hypot(ship.x - starState.x, ship.y - starState.y);
      const radiationRadius = star.radius * (this.system.className === 'NEUTRON EMBER' ? 5.2 : 3.25);
      this.hazardStatus = null;
      if (starDistance < radiationRadius && starDistance > star.radius) {
        const strength = clamp(1 - (starDistance - star.radius) / (radiationRadius - star.radius), 0, 1);
        const damage = strength * strength * .62 * this.system.hazardScale * this.hazardMultiplier() * dt;
        this.damageShip(damage, `Radiation from ${star.name} overwhelmed the hull.`);
        this.hazardStatus = { level: strength > .6 ? 'danger' : 'warn', text: `RADIATION ${Math.round(strength * 100)}%` };
        if (this.upgrades.has('scoop')) ship.fuel = Math.min(this.maxFuel(), ship.fuel + strength * .105 * dt);
      }
      const nearest = this.nearestBodyAt(ship.x, ship.y);
      if (nearest?.body.atmosphere > 0 && nearest.altitude > 0 && nearest.altitude < nearest.body.atmosphere) {
        const density = Math.pow(1 - nearest.altitude / nearest.body.atmosphere, 2);
        const relSpeed = Math.hypot(ship.vx - nearest.state.vx, ship.vy - nearest.state.vy);
        if (relSpeed > 8) {
          const heat = (relSpeed - 8) ** 2 * .009 * density * this.hazardMultiplier() * dt;
          this.damageShip(heat, `Atmospheric heating over ${nearest.body.name} breached the hull.`);
          this.hazardStatus = { level: relSpeed > 15 ? 'danger' : 'warn', text: `REENTRY HEAT · ${relSpeed.toFixed(1)} km/s` };
        }
      }
      if (this.system.debris) {
        const radial = Math.hypot(ship.x - starState.x, ship.y - starState.y);
        const depth = 1 - Math.abs(radial - this.system.debris.radius) / this.system.debris.width;
        if (depth > 0) {
          const speed = Math.hypot(ship.vx - starState.vx, ship.vy - starState.vy);
          const damage = depth * this.system.debris.density * (.035 + speed * .009) * this.hazardMultiplier() * dt;
          this.damageShip(damage, 'High-velocity debris shredded the pressure hull.');
          this.hazardStatus = { level: depth > .55 ? 'danger' : 'warn', text: `DEBRIS FIELD · DENSITY ${Math.round(depth * 100)}%` };
        }
      }
    }

    damageShip(amount, cause) {
      if (amount <= 0 || this.ended) return;
      this.ship.hull = Math.max(0, this.ship.hull - amount);
      this.lastDamageCause = cause;
      if (this.ship.hull <= 0) this.loseRun('VESSEL LOST', cause);
    }

    checkCollisions() {
      if (this.ended || this.ship.landedOn) return;
      const ship = this.ship;
      const states = this.allBodyStates(this.simTime);
      for (const body of this.system.bodies) {
        if (body.kind === 'gate') continue;
        if (ship.collisionGrace > 0 && ship.collisionGraceBody === body.id) continue;
        const state = states.get(body.id);
        const dx = ship.x - state.x, dy = ship.y - state.y;
        const d = Math.hypot(dx, dy);
        if (d > body.radius + SHIP_RADIUS) continue;
        const nx = d > .001 ? dx / d : Math.cos(ship.angle);
        const ny = d > .001 ? dy / d : Math.sin(ship.angle);
        const rvx = ship.vx - state.vx, rvy = ship.vy - state.vy;
        const speed = Math.hypot(rvx, rvy);
        const uprightError = Math.abs(wrapAngle(ship.angle - Math.atan2(ny, nx)));
        if (!body.landable || body.kind === 'star') {
          this.spawnImpact(state.x + nx * body.radius, state.y + ny * body.radius, 30, body.color);
          ship.hull = 0;
          this.audio.beep('impact');
          this.loseRun('VAPORIZED', `${body.name} accepted no landing request.`);
          return;
        }
        const stationDock = body.kind === 'station' && speed < this.roughLandingSpeed() * 1.2;
        const safe = speed <= this.safeLandingSpeed() && (uprightError < .78 || stationDock);
        const rough = !safe && speed <= this.roughLandingSpeed() && (uprightError < 1.25 || stationDock);
        if (safe || rough) {
          ship.x = state.x + nx * (body.radius + SHIP_RADIUS);
          ship.y = state.y + ny * (body.radius + SHIP_RADIUS);
          ship.vx = state.vx;
          ship.vy = state.vy;
          ship.angle = Math.atan2(ny, nx);
          ship.angularVelocity = 0;
          ship.enginePower = 0;
          ship.landedOn = body.id;
          ship.landedAngle = Math.atan2(ny, nx);
          ship.landingLatch = .28;
          this.stats.landings++;
          if (rough) {
            const damage = clamp((speed - this.safeLandingSpeed()) * 8 + uprightError * 9, 4, 46) * this.hazardMultiplier();
            this.damageShip(damage, `A rough landing on ${body.name} broke the ship.`);
            this.toast(`ROUGH CONTACT · ${body.name} · -${Math.round(damage)} HULL`, 3);
            this.spawnImpact(ship.x, ship.y, 12, '#f4bf68');
          } else {
            this.toast(`SAFE LANDING · ${body.name}${body.services ? ' · ENTER FOR SERVICES' : ''}`, 3.5);
            this.audio.beep('soft');
          }
        } else {
          this.spawnImpact(state.x + nx * body.radius, state.y + ny * body.radius, 35, '#ff7b62');
          this.audio.beep('impact');
          ship.hull = 0;
          this.loseRun('IMPACT', `${body.name} contact at ${speed.toFixed(1)} km/s was not survivable.`);
        }
        return;
      }
    }

    checkGateTransit() {
      if (this.ended || this.pendingJump || this.system.index < 0) return;
      const gate = this.bodyById.get('outgate');
      if (!gate) return;
      const state = this.bodyState(gate, this.simTime);
      const d = Math.hypot(this.ship.x - state.x, this.ship.y - state.y);
      if (d < gate.radius + 7) {
        const gateMission = this.missions.find(m => m.type === 'gate');
        if (gateMission) this.completeMission(gateMission);
        else {
          this.toast('OUTBOUND RELAY ENGAGED · UNCHARTED TRANSIT', 3);
          this.pendingJump = true;
        }
      }
    }

    checkAnomalies() {
      for (const anomaly of this.system.anomalies) {
        if (anomaly.found) continue;
        if (Math.hypot(this.ship.x - anomaly.x, this.ship.y - anomaly.y) < 24) {
          anomaly.found = true;
          this.credits += anomaly.reward;
          this.stats.discoveries++;
          this.toast(`ECHO RECOVERED · “${anomaly.name}” · +¢${anomaly.reward}`, 4);
          this.audio.beep('mission');
        }
      }
    }

    segmentCircleHit(ax, ay, bx, by, radius) {
      const dx = bx - ax, dy = by - ay;
      const a = dx * dx + dy * dy;
      if (a < 1e-9) return ax * ax + ay * ay <= radius * radius ? 0 : null;
      const b = 2 * (ax * dx + ay * dy);
      const c = ax * ax + ay * ay - radius * radius;
      const disc = b * b - 4 * a * c;
      if (disc < 0) return null;
      const root = Math.sqrt(disc);
      const t1 = (-b - root) / (2 * a);
      const t2 = (-b + root) / (2 * a);
      if (t1 >= 0 && t1 <= 1) return t1;
      if (t2 >= 0 && t2 <= 1) return t2;
      return null;
    }

    computePrediction() {
      if (!this.ship || this.ended) return;
      const ship = this.ship;
      const reference = this.referenceBodyAt(ship.x, ship.y);
      if (ship.landedOn) {
        this.prediction = { points: [], impact: null, closest: null, referenceId: reference?.body.id };
        return;
      }
      let x = ship.x, y = ship.y, vx = ship.vx, vy = ship.vy, time = this.simTime;
      const horizon = (this.upgrades.has('nav') ? 190 : 108) + Math.min(55, this.system.index * 7);
      const points = [{ x, y, time, elapsed: 0 }];
      const referenceId = reference?.body.id || this.system.starId;
      const target = this.targetInfo(time);
      let closest = null;
      let impact = null;
      let elapsed = 0;
      let nextMark = this.upgrades.has('nav') ? 8 : 10;
      let nextRecord = .28;
      const targetRadius = target.pointTarget ? 0 : target.body.radius;
      const targetState0 = target.pointTarget ? target : this.bodyState(target.body, time);
      closest = { distance: Math.max(0, Math.hypot(x - targetState0.x, y - targetState0.y) - targetRadius), elapsed: 0, x, y, targetX: targetState0.x, targetY: targetState0.y };

      while (elapsed < horizon && points.length < 1050) {
        const h = elapsed < 35 ? .075 : elapsed < 80 ? .13 : .2;
        const oldX = x, oldY = y, oldTime = time;
        const oldStates = this.allBodyStates(time);
        const a0 = this.accelerationAt(x, y, vx, vy, time);
        const halfVx = vx + a0.x * h * .5;
        const halfVy = vy + a0.y * h * .5;
        x += halfVx * h;
        y += halfVy * h;
        time += h;
        elapsed += h;
        const a1 = this.accelerationAt(x, y, halfVx, halfVy, time);
        vx = halfVx + a1.x * h * .5;
        vy = halfVy + a1.y * h * .5;

        const states = this.allBodyStates(time);
        for (const body of this.system.bodies) {
          if (body.kind === 'gate') continue;
          const oldState = oldStates.get(body.id);
          const state = states.get(body.id);
          const fraction = this.segmentCircleHit(oldX - oldState.x, oldY - oldState.y, x - state.x, y - state.y, body.radius + SHIP_RADIUS);
          if (fraction !== null) {
            const hitX = lerp(oldX, x, fraction), hitY = lerp(oldY, y, fraction);
            const hitTime = lerp(oldTime, time, fraction);
            const hitState = this.bodyState(body, hitTime);
            const hitVx = lerp(halfVx, vx, fraction), hitVy = lerp(halfVy, vy, fraction);
            const relativeSpeed = Math.hypot(hitVx - hitState.vx, hitVy - hitState.vy);
            const hd = Math.hypot(hitX - hitState.x, hitY - hitState.y) || 1;
            impact = {
              body, x: hitState.x + (hitX - hitState.x) / hd * body.radius,
              y: hitState.y + (hitY - hitState.y) / hd * body.radius,
              elapsed: lerp(elapsed - h, elapsed, fraction), time: hitTime, speed: relativeSpeed,
              uprightError: Math.abs(wrapAngle(ship.angle - Math.atan2(hitY - hitState.y, hitX - hitState.x)))
            };
            break;
          }
        }

        const futureTarget = target.pointTarget
          ? (() => {
              const bs = this.bodyState(target.body, time);
              const mission = target.mission;
              const height = target.body.radius + 48;
              return { x: bs.x + Math.cos(mission.originAngle) * height, y: bs.y + Math.sin(mission.originAngle) * height };
            })()
          : this.bodyState(target.body, time);
        const missDistance = Math.max(0, Math.hypot(x - futureTarget.x, y - futureTarget.y) - targetRadius);
        if (!closest || missDistance < closest.distance) {
          closest = { distance: missDistance, elapsed, x, y, targetX: futureTarget.x, targetY: futureTarget.y };
        }
        const shouldRecord = points.length < 2 || elapsed >= nextRecord || elapsed >= nextMark || impact;
        if (shouldRecord) {
          const refState = this.bodyState(referenceId, time);
          points.push({ x, y, time, elapsed, refX: refState.x, refY: refState.y, mark: elapsed >= nextMark ? Math.round(nextMark) : 0 });
          if (elapsed >= nextMark) nextMark += this.upgrades.has('nav') ? 8 : 10;
          while (nextRecord <= elapsed) nextRecord += elapsed < 35 ? .3 : .48;
        }
        if (impact) break;
        if (Math.hypot(x, y) > this.system.outerRadius * 3.2) break;
      }
      const refStart = this.bodyState(referenceId, this.simTime);
      points[0].refX = refStart.x;
      points[0].refY = refStart.y;
      this.prediction = { points, impact, closest, referenceId };
    }

    openOverlay(name) {
      if (this.ended && name !== 'end') return;
      if (this.overlay && this.overlay !== name) this.closeOverlay(this.overlay, true);
      this.clearHeldControls();
      this.overlay = name;
      this.paused = true;
      const element = dom[`${name}-overlay`];
      if (element) {
        element.classList.add('open');
        element.setAttribute('aria-hidden', 'false');
      }
      if (name === 'map') {
        this.renderMapLists();
        requestAnimationFrame(() => { this.resizeMap(); this.drawNavigationMap(); });
      } else if (name === 'station') {
        this.renderStation();
      }
    }

    closeOverlay(name, switching = false) {
      const element = dom[`${name}-overlay`];
      if (element) {
        element.classList.remove('open');
        element.setAttribute('aria-hidden', 'true');
      }
      if (this.overlay === name) this.overlay = null;
      if (!switching && !this.ended) this.paused = false;
      this.lastTime = performance.now();
    }

    openStation() {
      const body = this.ship.landedOn && this.bodyById.get(this.ship.landedOn);
      if (!body) {
        this.toast('NO SURFACE LINK · LAND TO OPEN A STATION');
        return;
      }
      if (!body.services) {
        this.toast(`${body.name} HAS NO SERVICES · TRY A MARKED SETTLEMENT`);
        return;
      }
      this.stationBodyId = body.id;
      this.openOverlay('station');
    }

    stationCosts() {
      const missingFuel = Math.max(0, this.maxFuel() - this.ship.fuel);
      const missingHull = Math.max(0, this.maxHull() - this.ship.hull);
      return { fuel: Math.ceil(missingFuel * (1.35 + this.system.index * .08)), repair: Math.ceil(missingHull * (2.1 + this.system.index * .12)) };
    }

    buyFuel() {
      const body = this.bodyById.get(this.stationBodyId);
      if (!body?.services?.fuel) return;
      const cost = this.stationCosts().fuel;
      if (cost <= 0) return this.toast('TANK ALREADY FULL');
      if (this.credits < cost) return this.toast('INSUFFICIENT CREDITS');
      this.credits -= cost;
      this.ship.fuel = this.maxFuel();
      this.audio.beep('buy');
      this.toast(`PROPELLANT LOADED · -¢${cost}`);
      this.renderStation();
      this.updateUI(true);
    }

    buyRepair() {
      const body = this.bodyById.get(this.stationBodyId);
      if (!body?.services?.repair) return;
      const cost = this.stationCosts().repair;
      if (cost <= 0) return this.toast('HULL ALREADY NOMINAL');
      if (this.credits < cost) return this.toast('INSUFFICIENT CREDITS');
      this.credits -= cost;
      this.ship.hull = this.maxHull();
      this.audio.beep('buy');
      this.toast(`HULL RESTORED · -¢${cost}`);
      this.renderStation();
      this.updateUI(true);
    }

    tradeUpgrade(id) {
      const body = this.bodyById.get(this.stationBodyId);
      const upgrade = UPGRADES[id];
      if (!body?.services || !upgrade) return;
      if (this.upgrades.has(id)) {
        const value = Math.floor(upgrade.cost * .6);
        this.upgrades.delete(id);
        this.credits += value;
        if (id === 'tank') this.ship.fuel = Math.min(100, this.ship.fuel);
        this.toast(`${upgrade.name.toUpperCase()} SOLD · +¢${value}`);
        this.audio.beep('soft');
      } else {
        if (!body.services.upgrades.includes(id)) return;
        if (this.credits < upgrade.cost) return this.toast('INSUFFICIENT CREDITS');
        this.credits -= upgrade.cost;
        const oldMaxFuel = this.maxFuel();
        this.upgrades.add(id);
        if (id === 'tank') this.ship.fuel += this.maxFuel() - oldMaxFuel;
        this.toast(`${upgrade.name.toUpperCase()} INSTALLED`);
        this.audio.beep('buy');
      }
      this.computePrediction();
      this.renderStation();
      this.updateUI(true);
    }

    renderStation() {
      const body = this.bodyById.get(this.stationBodyId);
      if (!body) return;
      const costs = this.stationCosts();
      dom['station-title'].textContent = body.kind === 'station' ? body.name : `${body.name} FIELD TERMINAL`;
      dom['station-subtitle'].textContent = body.kind === 'station' ? 'Orbital chandlery, pressure shop and contract desk.' : 'Surface cooperative · fair prices inside the relay net.';
      dom['station-credits'].textContent = `¢${Math.floor(this.credits)}`;
      dom['station-flavor'].textContent = `SYSTEM ${this.system.index + 1} · LOCAL DAY ${String(Math.floor(this.simTime / 90) + 1).padStart(3, '0')}`;
      dom['fuel-service-copy'].textContent = `${this.ship.fuel.toFixed(0)} / ${this.maxFuel()} units aboard.`;
      dom['repair-service-copy'].textContent = `${this.ship.hull.toFixed(0)} / ${this.maxHull()} integrity.`;
      dom['buy-fuel'].textContent = costs.fuel ? `REFUEL · ¢${costs.fuel}` : 'TANK FULL';
      dom['buy-repair'].textContent = costs.repair ? `REPAIR · ¢${costs.repair}` : 'HULL NOMINAL';
      dom['buy-fuel'].disabled = costs.fuel === 0 || this.credits < costs.fuel;
      dom['buy-repair'].disabled = costs.repair === 0 || this.credits < costs.repair;
      const shown = [...new Set([...(body.services.upgrades || []), ...this.upgrades])];
      dom['upgrade-list'].innerHTML = shown.map(id => {
        const item = UPGRADES[id];
        const owned = this.upgrades.has(id);
        const available = body.services.upgrades.includes(id);
        const disabled = !owned && (!available || this.credits < item.cost);
        return `<article class="upgrade-card ${owned ? 'owned' : ''}">
          <span class="tag">${owned ? 'INSTALLED' : item.tag}</span><h2>${item.name}</h2><p>${item.text}</p>
          <button data-upgrade-id="${id}" ${disabled ? 'disabled' : ''}>${owned ? `SELL · ¢${Math.floor(item.cost * .6)}` : `INSTALL · ¢${item.cost}`}</button>
        </article>`;
      }).join('');
    }

    renderMapLists() {
      const metricsFor = body => {
        const s = this.bodyState(body, this.simTime);
        return Math.max(0, Math.hypot(this.ship.x - s.x, this.ship.y - s.y) - body.radius);
      };
      dom['map-title'].textContent = `${this.system.name} SYSTEM / ${this.system.className}`;
      dom['mission-list'].innerHTML = this.missions.map(mission => {
        const body = this.bodyById.get(mission.targetId);
        const selected = mission.id === this.selectedMissionId;
        const progress = mission.type === 'scan' && mission.progress > 0 ? ` · SCAN ${Math.round(mission.progress / 3 * 100)}%` : '';
        const status = mission.main ? 'PRIMARY' : mission.accepted ? 'ACTIVE' : 'AVAILABLE · SELECT TO ACCEPT';
        return `<button class="nav-card ${selected ? 'selected' : ''}" data-mission-id="${mission.id}">
          <strong>${mission.main ? '◆ ' : mission.accepted ? '◇ ' : '○ '}${mission.title}</strong><span class="distance">${this.formatDistance(metricsFor(body))}</span>
          <small>${status} · ${mission.subtitle}${progress} · <em>¢${mission.reward}</em> · RISK ${'▲'.repeat(mission.risk || 1)}</small>
        </button>`;
      }).join('');
      const places = this.system.bodies.slice().sort((a, b) => metricsFor(a) - metricsFor(b));
      dom['place-list'].innerHTML = places.map(body => {
        const selected = !this.selectedMissionId && this.customTargetId === body.id;
        let offers = body.kind === 'star' ? 'RADIATION / GRAVITY WELL' : body.kind === 'gate' ? (body.id === 'outgate' ? 'TRANSIT / NEXT SYSTEM' : 'INACTIVE WAKE') : body.services ? `FUEL / REPAIR / ${body.services.upgrades.length} MODS` : body.kind === 'station' ? 'DOCKING' : 'LANDABLE / NO SERVICES';
        return `<button class="nav-card ${selected ? 'selected' : ''}" data-place-id="${body.id}">
          <strong>${body.name}</strong><span class="distance">${this.formatDistance(metricsFor(body))}</span>
          <small>${body.kind.toUpperCase()} · MASS ${this.massGlyph(body)} · <em>${offers}</em></small>
        </button>`;
      }).join('');
    }

    resizeMap() {
      const rect = dom['nav-map'].getBoundingClientRect();
      if (!rect.width || !rect.height) return;
      const dpr = Math.min(window.devicePixelRatio || 1, 2);
      dom['nav-map'].width = Math.round(rect.width * dpr);
      dom['nav-map'].height = Math.round(rect.height * dpr);
      this.mapCtx.setTransform(dpr, 0, 0, dpr, 0, 0);
      this.mapWidth = rect.width;
      this.mapHeight = rect.height;
    }

    formatDistance(value) {
      if (!Number.isFinite(value)) return '—';
      if (value < 10) return `${value.toFixed(1)} km`;
      if (value < 1000) return `${Math.round(value)} km`;
      return `${(value / 1000).toFixed(value < 10000 ? 2 : 1)} Mm`;
    }

    formatTime(seconds) {
      if (seconds < 60) return `${seconds.toFixed(seconds < 10 ? 1 : 0)}s`;
      return `${Math.floor(seconds / 60)}m ${Math.round(seconds % 60)}s`;
    }

    massGlyph(body) {
      return body.massRank > 0 ? '●'.repeat(body.massRank) + '·'.repeat(Math.max(0, 5 - body.massRank)) : 'STRUCTURE';
    }

    toast(message, duration = 2.5) {
      dom.toast.textContent = message;
      dom.toast.classList.add('visible');
      dom['tutorial-tip'].style.opacity = '0';
      this.toastUntil = this.realClock + duration;
    }

    loseRun(title, cause) {
      if (this.ended) return;
      this.ended = true;
      this.paused = true;
      this.clearHeldControls();
      const oldBest = this.best;
      this.best = Math.max(this.best, Math.round(this.score));
      localStorage.setItem(STORAGE_BEST, String(this.best));
      dom['end-title'].textContent = title;
      dom['end-cause'].textContent = cause;
      dom['end-score'].textContent = Math.round(this.score).toLocaleString();
      dom['new-best'].textContent = this.score > oldBest ? 'NEW PERSONAL BEST' : `BEST · ${this.best.toLocaleString()}`;
      dom['end-stats'].innerHTML = `<span>${this.stats.missions} CONTRACTS</span><span>${this.stats.systems} SYSTEMS</span><span>${this.stats.landings} LANDINGS</span>`;
      this.overlay = 'end';
      dom['end-overlay'].classList.add('open');
      dom['end-overlay'].setAttribute('aria-hidden', 'false');
      this.audio.beep('impact');
      this.updateUI(true);
    }

    updateUI(force = false) {
      if (!this.ship) return;
      const nearest = this.nearestBodyAt(this.ship.x, this.ship.y);
      const reference = this.referenceBodyAt(this.ship.x, this.ship.y);
      const rv = this.relativeVelocity(reference);
      const speed = Math.hypot(rv.x, rv.y);
      const metrics = this.targetMetrics();
      const mission = this.selectedMission();
      dom['system-name'].textContent = this.system.name;
      dom['speed-readout'].textContent = speed.toFixed(1);
      dom['alt-readout'].textContent = nearest ? Math.max(0, nearest.altitude).toFixed(nearest.altitude < 100 ? 1 : 0) : '—';
      dom['reference-readout'].textContent = nearest?.body.name || 'DEEP SPACE';
      dom['mass-readout'].textContent = nearest ? `MASS ${this.massGlyph(nearest.body)}` : 'MASS —';
      dom['objective-type'].textContent = mission ? (mission.main ? 'PRIMARY CONTRACT' : 'SIDE CONTRACT') : 'NAVIGATION TARGET';
      dom['objective-step'].textContent = mission ? String(this.missions.indexOf(mission) + 1).padStart(2, '0') : '—';
      dom['objective-name'].textContent = mission ? mission.title : metrics.target.name;
      dom['target-distance'].textContent = this.formatDistance(metrics.surfaceDistance);
      dom['target-approach'].textContent = `${metrics.approach >= 0 ? 'CLOSING' : 'OPENING'} ${Math.abs(metrics.approach).toFixed(1)}`;
      dom['reward-readout'].textContent = mission ? `¢${mission.reward}` : metrics.target.body.kind.toUpperCase();

      const fuelFraction = clamp(this.ship.fuel / this.maxFuel(), 0, 1);
      const hullFraction = clamp(this.ship.hull / this.maxHull(), 0, 1);
      dom['fuel-number'].textContent = Math.round(this.ship.fuel);
      dom['fuel-bar'].style.transform = `scaleX(${fuelFraction})`;
      dom['hull-number'].textContent = Math.round(this.ship.hull);
      dom['hull-bar'].style.transform = `scaleX(${hullFraction})`;
      dom['engine-number'].textContent = `${Math.round(this.ship.enginePower * 100)}%`;
      dom['engine-bar'].style.transform = `scaleX(${this.ship.enginePower})`;
      dom['stabilizer-readout'].textContent = `STAB ${this.ship.stabilizer ? 'ON' : 'OFF'}`;
      dom['stabilizer-readout'].classList.toggle('active', this.ship.stabilizer);
      dom['warp-readout'].textContent = `TIME ${this.currentWarp}×`;
      dom['zoom-readout'].textContent = `ZOOM ${(1 / this.camera.userZoom).toFixed(1)}×`;
      dom['credits-readout'].textContent = `¢${Math.floor(this.credits)}`;
      dom['score-readout'].textContent = Math.round(this.score).toLocaleString();
      dom['best-readout'].textContent = Math.max(this.best, Math.round(this.score)).toLocaleString();

      const impact = this.prediction?.impact;
      if (impact) {
        const stationDock = impact.body.kind === 'station';
        const fatalAngle = !stationDock && impact.uprightError >= 1.25;
        const riskyAngle = !stationDock && impact.uprightError >= .78;
        const grade = !impact.body.landable || impact.speed > this.roughLandingSpeed() || fatalAngle ? 'FATAL' : impact.speed > this.safeLandingSpeed() || riskyAngle ? 'RISKY' : 'SAFE';
        dom['impact-card'].classList.add('visible');
        dom['impact-body'].textContent = impact.body.name;
        dom['impact-grade'].textContent = grade;
        dom['impact-grade'].className = grade.toLowerCase();
        dom['impact-time'].textContent = this.formatTime(impact.elapsed);
        dom['impact-speed'].textContent = `${impact.speed.toFixed(1)} km/s · ${Math.round(impact.uprightError * 180 / Math.PI)}°`;
      } else dom['impact-card'].classList.remove('visible');

      let warning = this.hazardStatus;
      if (impact && impact.elapsed < 9) warning = { level: impact.elapsed < 4 || impact.speed > this.roughLandingSpeed() ? 'danger' : 'warn', text: `IMPACT ${impact.body.name} · ${this.formatTime(impact.elapsed)} · ${impact.speed.toFixed(1)} km/s` };
      else if (this.ship.fuel < this.maxFuel() * .09) warning = { level: this.ship.fuel <= 0 ? 'danger' : 'warn', text: this.ship.fuel <= 0 ? 'MAIN TANK DRY · COAST / GRAVITY ASSIST' : 'LOW PROPELLANT' };
      else if (this.ship.hull < 25) warning = { level: 'danger', text: `HULL CRITICAL · ${Math.round(this.ship.hull)}%` };
      dom.warning.classList.toggle('visible', !!warning);
      dom.warning.classList.toggle('danger', warning?.level === 'danger');
      dom['warning-icon'].textContent = warning?.level === 'danger' ? '!' : '△';
      dom['warning-text'].textContent = warning?.text || '';

      let tipKey = '', tipText = '';
      if (this.ship.landedOn) {
        const body = this.bodyById.get(this.ship.landedOn);
        if (body.services && this.onboardingPhase > 0) { tipKey = 'ENTER'; tipText = 'Open surface services'; }
        else { tipKey = innerWidth < 700 ? 'THRUST' : 'SPACE'; tipText = 'Hold main engine to lift'; }
      } else if (impact && impact.elapsed < 12 && impact.speed > this.safeLandingSpeed()) {
        tipKey = innerWidth < 700 ? 'RETRO + THRUST' : '↓ + SPACE'; tipText = 'Brake before contact';
      } else if (this.realClock < 35) {
        tipKey = innerWidth < 700 ? 'PRO' : '↑'; tipText = 'Hold to face prograde';
      }
      dom['tutorial-tip'].style.opacity = tipKey && this.realClock > this.toastUntil ? '1' : '0';
      dom['tip-key'].textContent = tipKey;
      dom['tip-text'].textContent = tipText;
      if (this.realClock > this.toastUntil) dom.toast.classList.remove('visible');
    }

    updateCamera(dt) {
      const camera = this.camera;
      const target = this.targetInfo();
      const impact = this.prediction?.impact;
      const mobile = this.width <= 700 || matchMedia('(pointer: coarse)').matches;
      const usableHeight = this.height - (mobile ? 230 : 110);
      let desiredX, desiredY, baseZoom;
      if (this.keys.systemView) {
        const extent = Math.max(this.system.outerRadius, Math.hypot(this.ship.x, this.ship.y) * 1.05);
        desiredX = 0;
        desiredY = 0;
        baseZoom = extent / (Math.min(this.width, usableHeight) * .43);
      } else if (this.ship.landedOn) {
        const nearby = this.nearestBodyAt(this.ship.x, this.ship.y);
        desiredX = this.ship.x;
        desiredY = this.ship.y;
        baseZoom = clamp((nearby?.body.radius || 30) / (mobile ? 90 : 125), .11, .9);
      } else if (impact && impact.elapsed < 8) {
        const bodyState = this.bodyState(impact.body, this.simTime);
        const dx = this.ship.x - bodyState.x, dy = this.ship.y - bodyState.y;
        const d = Math.hypot(dx, dy) || 1;
        const placeX = bodyState.x + dx / d * impact.body.radius;
        const placeY = bodyState.y + dy / d * impact.body.radius;
        desiredX = (this.ship.x + placeX) * .5;
        desiredY = (this.ship.y + placeY) * .5;
        baseZoom = Math.max(
          clamp(impact.body.radius / (mobile ? 90 : 125), .11, .9),
          Math.abs(this.ship.x - placeX) / (this.width * .68),
          Math.abs(this.ship.y - placeY) / (usableHeight * .62)
        );
      } else {
        const dx = target.x - this.ship.x, dy = target.y - this.ship.y;
        const targetWeight = .5 * Math.min(1, camera.userZoom);
        desiredX = this.ship.x + dx * targetWeight;
        desiredY = this.ship.y + dy * targetWeight;
        const halfSpanX = Math.max(Math.abs(this.ship.x - desiredX), Math.abs(target.x - desiredX));
        const halfSpanY = Math.max(Math.abs(this.ship.y - desiredY), Math.abs(target.y - desiredY));
        baseZoom = Math.max(.1, halfSpanX / (this.width * .39), halfSpanY / (usableHeight * .36));
      }
      camera.desiredZoom = clamp(baseZoom * camera.userZoom, .075, 18);
      if (camera.snap) {
        camera.x = desiredX; camera.y = desiredY; camera.zoom = camera.desiredZoom; camera.snap = false;
      } else {
        const speed = this.ship.landedOn ? 5.5 : 3.1;
        camera.x = smooth(camera.x, desiredX, speed, dt);
        camera.y = smooth(camera.y, desiredY, speed, dt);
        camera.zoom = smooth(camera.zoom, camera.desiredZoom, 3.5, dt);
      }
    }

    updateParticles(dt) {
      const simDt = dt * this.currentWarp;
      const ship = this.ship;
      if (!this.ended && !this.paused && ship.enginePower > .02 && Math.random() < ship.enginePower * dt * 52) {
        const ca = Math.cos(ship.angle), sa = Math.sin(ship.angle);
        const spread = (Math.random() - .5) * 3.2;
        this.particles.push({
          x: ship.x - ca * 5.5, y: ship.y - sa * 5.5,
          vx: ship.vx - ca * (8 + Math.random() * 10) - sa * spread,
          vy: ship.vy - sa * (8 + Math.random() * 10) + ca * spread,
          life: .45 + Math.random() * .35, maxLife: .8, size: 1.1 + Math.random() * 1.5, color: Math.random() < .5 ? '#f6d28c' : '#70e6dc'
        });
      }
      if (!this.ended && !this.paused && Math.abs(ship.rcsTorque) > .08 && Math.random() < dt * 32) {
        const ca = Math.cos(ship.angle), sa = Math.sin(ship.angle);
        const side = ship.rcsTorque > 0 ? -1 : 1;
        this.particles.push({
          x: ship.x + ca * (Math.random() < .5 ? 4 : -3), y: ship.y + sa * (Math.random() < .5 ? 4 : -3),
          vx: ship.vx + (-sa * side) * (3 + Math.random() * 4), vy: ship.vy + (ca * side) * (3 + Math.random() * 4),
          life: .2, maxLife: .2, size: .7, color: '#d9ffff'
        });
      }
      for (let i = this.particles.length - 1; i >= 0; i--) {
        const p = this.particles[i];
        p.x += p.vx * simDt;
        p.y += p.vy * simDt;
        p.life -= dt;
        if (p.life <= 0) this.particles.splice(i, 1);
      }
      if (this.particles.length > 420) this.particles.splice(0, this.particles.length - 420);
    }

    spawnImpact(x, y, count, color) {
      for (let i = 0; i < count; i++) {
        const a = Math.random() * TAU, speed = 3 + Math.random() * 20;
        this.particles.push({ x, y, vx: Math.cos(a) * speed, vy: Math.sin(a) * speed, life: .5 + Math.random() * 1.1, maxLife: 1.6, size: 1 + Math.random() * 2.5, color });
      }
    }

    frame(time) {
      let dt = Math.min(.05, Math.max(0, (time - this.lastTime) / 1000));
      this.lastTime = time;
      if (!this.paused && !this.ended) {
        this.realClock += dt;
        if (this.keys.zoomOut) this.camera.userZoom = clamp(this.camera.userZoom * Math.exp(dt * 1.35), .16, 40);
        if (this.keys.zoomIn) this.camera.userZoom = clamp(this.camera.userZoom * Math.exp(-dt * 1.35), .16, 40);
        this.currentWarp = this.keys.warp ? 4 : 1;
        this.accumulator += dt * this.currentWarp;
        let steps = 0;
        while (this.accumulator >= PHYSICS_STEP && steps < 80 && !this.ended && !this.pendingJump) {
          this.physicsStep(PHYSICS_STEP, this.currentWarp);
          this.accumulator -= PHYSICS_STEP;
          steps++;
        }
        if (steps >= 80) this.accumulator = 0;
        if (this.pendingJump && !this.ended) this.jumpToNextSystem();
        this.predictionClock -= dt;
        const activeControl = this.ship.enginePower > .01 || this.keys.turnLeft || this.keys.turnRight || this.keys.prograde || this.keys.retrograde;
        if (this.predictionClock <= 0) {
          this.computePrediction();
          this.predictionClock = activeControl ? .14 : .28;
        }
        this.updateCamera(dt);
        this.updateParticles(dt);
        this.uiClock -= dt;
        if (this.uiClock <= 0) { this.updateUI(); this.uiClock = .08; }
      } else {
        this.currentWarp = 1;
        this.updateParticles(0);
      }
      this.render(time / 1000);
      if (this.overlay === 'map') this.drawNavigationMap();
      this.audio.update(this.ship?.enginePower || 0, Math.abs(this.ship?.rcsTorque || 0), !!this.hazardStatus || (this.prediction?.impact?.elapsed || 99) < 8);
      requestAnimationFrame(t => this.frame(t));
    }

    toScreen(x, y) {
      return {
        x: this.width * .5 + (x - this.camera.x) / this.camera.zoom,
        y: this.height * .5 - (y - this.camera.y) / this.camera.zoom
      };
    }

    render(realTime) {
      const ctx = this.ctx;
      ctx.setTransform(this.dpr, 0, 0, this.dpr, 0, 0);
      ctx.globalAlpha = 1;
      ctx.globalCompositeOperation = 'source-over';
      ctx.fillStyle = '#03080e';
      ctx.fillRect(0, 0, this.width, this.height);
      this.drawBackground(ctx, realTime);
      this.drawWorldGrid(ctx);
      this.drawOrbits(ctx);
      this.drawDebris(ctx, realTime);
      if (this.guidanceMode > 0) this.drawGuidance(ctx, realTime);
      this.drawAnomalies(ctx, realTime);
      this.drawBodies(ctx, realTime);
      this.drawParticles(ctx);
      this.drawTarget(ctx, realTime);
      this.drawShip(ctx, realTime);
      this.drawEdgeTarget(ctx, realTime);
      const mainShipSize = 8 / this.camera.zoom;
      if (mainShipSize < 7.5) this.drawCloseInset(ctx, realTime);
      if (this.jumpFlash > .001) {
        ctx.fillStyle = `rgba(190,245,255,${this.jumpFlash * .78})`;
        ctx.fillRect(0, 0, this.width, this.height);
        this.jumpFlash *= .91;
      }
    }

    drawBackground(ctx, realTime) {
      const glow = ctx.createRadialGradient(this.width * .57, this.height * .42, 0, this.width * .57, this.height * .42, Math.max(this.width, this.height) * .78);
      glow.addColorStop(0, 'rgba(20,53,59,.20)');
      glow.addColorStop(.42, 'rgba(10,26,38,.09)');
      glow.addColorStop(1, 'rgba(1,3,8,0)');
      ctx.fillStyle = glow;
      ctx.fillRect(0, 0, this.width, this.height);
      const mod = (n, m) => ((n % m) + m) % m;
      const driftX = this.camera.x / Math.max(.2, this.camera.zoom);
      const driftY = this.camera.y / Math.max(.2, this.camera.zoom);
      for (const star of this.starfield) {
        const x = mod(star.x * this.width - driftX * (.006 + star.z * .012), this.width);
        const y = mod(star.y * this.height + driftY * (.006 + star.z * .012), this.height);
        const twinkle = .55 + Math.sin(realTime * (1 + star.z) + star.x * 23) * .18;
        ctx.globalAlpha = twinkle * (.35 + star.z * .55);
        ctx.fillStyle = star.hue;
        const size = star.size * (.55 + star.z * .55);
        ctx.fillRect(x, y, size, size);
      }
      ctx.globalAlpha = 1;
    }

    drawWorldGrid(ctx) {
      if (this.camera.zoom > 7) return;
      const targetPixels = 95;
      const rawSpacing = this.camera.zoom * targetPixels;
      const pow = Math.pow(10, Math.floor(Math.log10(rawSpacing)));
      const step = [1, 2, 5, 10].find(v => v * pow >= rawSpacing) * pow;
      const leftWorld = this.camera.x - this.width * .5 * this.camera.zoom;
      const rightWorld = this.camera.x + this.width * .5 * this.camera.zoom;
      const bottomWorld = this.camera.y - this.height * .5 * this.camera.zoom;
      const topWorld = this.camera.y + this.height * .5 * this.camera.zoom;
      ctx.strokeStyle = 'rgba(90,180,177,.025)';
      ctx.lineWidth = 1;
      ctx.beginPath();
      for (let x = Math.ceil(leftWorld / step) * step; x <= rightWorld; x += step) {
        const sx = this.toScreen(x, 0).x;
        ctx.moveTo(Math.round(sx) + .5, 0); ctx.lineTo(Math.round(sx) + .5, this.height);
      }
      for (let y = Math.ceil(bottomWorld / step) * step; y <= topWorld; y += step) {
        const sy = this.toScreen(0, y).y;
        ctx.moveTo(0, Math.round(sy) + .5); ctx.lineTo(this.width, Math.round(sy) + .5);
      }
      ctx.stroke();
    }

    drawOrbits(ctx) {
      const states = this.allBodyStates(this.simTime);
      ctx.lineWidth = 1;
      for (const body of this.system.bodies) {
        if (!body.parentId || body.kind === 'gate' && body.id === 'ingate' && !body.label) continue;
        const parentState = states.get(body.parentId);
        const center = this.toScreen(parentState.x, parentState.y);
        const radius = body.orbitRadius / this.camera.zoom;
        if (radius < 4 || radius > Math.max(this.width, this.height) * 4) continue;
        ctx.setLineDash(body.kind === 'moon' || body.kind === 'station' ? [2, 5] : []);
        ctx.strokeStyle = body.kind === 'gate' ? 'rgba(244,191,104,.10)' : body.kind === 'moon' || body.kind === 'station' ? 'rgba(105,231,220,.075)' : 'rgba(105,231,220,.09)';
        ctx.beginPath();
        ctx.arc(center.x, center.y, radius, 0, TAU);
        ctx.stroke();
      }
      ctx.setLineDash([]);
    }

    drawDebris(ctx, realTime) {
      const belt = this.system.debris;
      if (!belt) return;
      const center = this.toScreen(0, 0);
      const r = belt.radius / this.camera.zoom;
      const width = belt.width / this.camera.zoom;
      if (r - width > Math.hypot(this.width, this.height) * 1.4 || r + width < 2) return;
      ctx.strokeStyle = 'rgba(205,159,112,.055)';
      ctx.lineWidth = Math.max(1, width * 2);
      ctx.beginPath(); ctx.arc(center.x, center.y, r, 0, TAU); ctx.stroke();
      const count = 105;
      for (let i = 0; i < count; i++) {
        const rand = Math.sin((i + belt.seed) * 91.731) * 43758.5453;
        const frac = rand - Math.floor(rand);
        const a = i / count * TAU + realTime * .0018 + frac * .08;
        const rr = belt.radius + (frac - .5) * belt.width * 1.85;
        const point = this.toScreen(Math.cos(a) * rr, Math.sin(a) * rr);
        if (point.x < -4 || point.x > this.width + 4 || point.y < -4 || point.y > this.height + 4) continue;
        const size = clamp((.7 + frac * 2.5) / this.camera.zoom, .35, 2.2);
        ctx.globalAlpha = .18 + frac * .28;
        ctx.fillStyle = '#b99d82';
        ctx.fillRect(point.x, point.y, size, size);
      }
      ctx.globalAlpha = 1;
    }

    drawGuidance(ctx) {
      const prediction = this.prediction;
      if (!prediction?.points?.length) return;
      const points = prediction.points;
      ctx.save();
      ctx.lineJoin = 'round';
      ctx.lineCap = 'round';
      ctx.strokeStyle = 'rgba(105,231,220,.62)';
      ctx.lineWidth = 1.25;
      ctx.shadowColor = 'rgba(105,231,220,.34)';
      ctx.shadowBlur = 5;
      ctx.beginPath();
      points.forEach((point, index) => {
        const s = this.toScreen(point.x, point.y);
        if (index === 0) ctx.moveTo(s.x, s.y); else ctx.lineTo(s.x, s.y);
      });
      ctx.stroke();
      ctx.shadowBlur = 0;

      ctx.font = '8px "Cascadia Mono", monospace';
      ctx.textAlign = 'left';
      for (const point of points) {
        if (!point.mark) continue;
        const s = this.toScreen(point.x, point.y);
        if (s.x < 4 || s.x > this.width - 4 || s.y < 4 || s.y > this.height - 4) continue;
        ctx.fillStyle = '#8eeae2';
        ctx.save(); ctx.translate(s.x, s.y); ctx.rotate(Math.PI / 4); ctx.fillRect(-2, -2, 4, 4); ctx.restore();
        ctx.fillStyle = 'rgba(139,218,212,.72)';
        ctx.fillText(`+${point.mark}s`, s.x + 6, s.y - 5);
      }

      if (this.guidanceMode === 2 && prediction.referenceId !== this.system.starId) {
        const refNow = this.bodyState(prediction.referenceId, this.simTime);
        ctx.setLineDash([5, 5]);
        ctx.strokeStyle = 'rgba(244,191,104,.48)';
        ctx.lineWidth = 1;
        ctx.beginPath();
        points.forEach((point, index) => {
          const localX = refNow.x + (point.x - point.refX);
          const localY = refNow.y + (point.y - point.refY);
          const s = this.toScreen(localX, localY);
          if (index === 0) ctx.moveTo(s.x, s.y); else ctx.lineTo(s.x, s.y);
        });
        ctx.stroke();
        ctx.setLineDash([]);
        const labelPoint = points[Math.min(points.length - 1, 22)];
        if (labelPoint) {
          const s = this.toScreen(refNow.x + labelPoint.x - labelPoint.refX, refNow.y + labelPoint.y - labelPoint.refY);
          ctx.fillStyle = 'rgba(244,191,104,.72)';
          ctx.fillText(`LOCAL / ${this.bodyById.get(prediction.referenceId)?.name}`, s.x + 6, s.y + 10);
        }
      }

      const closest = prediction.closest;
      if (closest && closest.elapsed > 1 && closest.distance < this.system.outerRadius * 1.2) {
        const a = this.toScreen(closest.x, closest.y);
        const b = this.toScreen(closest.targetX, closest.targetY);
        ctx.setLineDash([2, 5]);
        ctx.strokeStyle = 'rgba(244,191,104,.55)';
        ctx.beginPath(); ctx.moveTo(a.x, a.y); ctx.lineTo(b.x, b.y); ctx.stroke();
        ctx.setLineDash([]);
        ctx.strokeStyle = 'rgba(244,191,104,.4)';
        ctx.beginPath(); ctx.arc(b.x, b.y, 7, 0, TAU); ctx.stroke();
        const mx = (a.x + b.x) / 2, my = (a.y + b.y) / 2;
        if (mx > 20 && mx < this.width - 180 && my > 90 && my < this.height - 70) {
          ctx.fillStyle = 'rgba(244,191,104,.75)';
          ctx.fillText(`MISS ${this.formatDistance(closest.distance)} / +${this.formatTime(closest.elapsed)}`, mx + 5, my - 5);
        }
      }

      if (prediction.impact) {
        const impact = prediction.impact;
        const point = this.toScreen(impact.x, impact.y);
        const futureBody = this.bodyState(impact.body, impact.time);
        const center = this.toScreen(futureBody.x, futureBody.y);
        const radius = impact.body.radius / this.camera.zoom;
        const stationDock = impact.body.kind === 'station';
        const safeContact = impact.body.landable && impact.speed <= this.safeLandingSpeed() && (stationDock || impact.uprightError < .78);
        const survivable = impact.body.landable && impact.speed <= this.roughLandingSpeed() && (stationDock || impact.uprightError < 1.25);
        ctx.strokeStyle = safeContact ? 'rgba(141,228,147,.65)' : survivable ? 'rgba(244,191,104,.75)' : 'rgba(255,107,104,.8)';
        ctx.setLineDash([3, 4]);
        ctx.beginPath(); ctx.arc(center.x, center.y, Math.max(3, radius), 0, TAU); ctx.stroke();
        ctx.setLineDash([]);
        ctx.beginPath(); ctx.moveTo(point.x - 7, point.y); ctx.lineTo(point.x + 7, point.y); ctx.moveTo(point.x, point.y - 7); ctx.lineTo(point.x, point.y + 7); ctx.stroke();
        ctx.fillStyle = ctx.strokeStyle;
        ctx.fillText(`CONTACT +${this.formatTime(impact.elapsed)}`, point.x + 9, point.y - 7);
      }
      ctx.restore();
    }

    drawAnomalies(ctx, realTime) {
      for (const anomaly of this.system.anomalies) {
        const distanceToShip = Math.hypot(this.ship.x - anomaly.x, this.ship.y - anomaly.y);
        if (!anomaly.found && distanceToShip > 180) continue;
        const s = this.toScreen(anomaly.x, anomaly.y);
        if (s.x < -30 || s.x > this.width + 30 || s.y < -30 || s.y > this.height + 30) continue;
        const pulse = 7 + Math.sin(realTime * 2.4 + anomaly.x) * 3;
        ctx.strokeStyle = anomaly.found ? 'rgba(105,231,220,.18)' : 'rgba(201,172,255,.55)';
        ctx.lineWidth = 1;
        ctx.beginPath(); ctx.arc(s.x, s.y, pulse, 0, TAU); ctx.stroke();
        ctx.beginPath(); ctx.arc(s.x, s.y, pulse * 1.8, 0, TAU); ctx.stroke();
        ctx.fillStyle = anomaly.found ? 'rgba(105,231,220,.28)' : 'rgba(220,199,255,.8)';
        ctx.fillRect(s.x - 1, s.y - 1, 2, 2);
        if (!anomaly.found && distanceToShip < 90) {
          ctx.font = '8px "Cascadia Mono", monospace';
          ctx.fillText('UNRESOLVED ECHO', s.x + 12, s.y - 8);
        }
      }
    }

    drawBodies(ctx, realTime) {
      const states = this.allBodyStates(this.simTime);
      const targetBody = this.targetInfo().body;
      const ordered = this.system.bodies.slice().sort((a, b) => (a.kind === 'star' ? -1 : 0) - (b.kind === 'star' ? -1 : 0));
      for (const body of ordered) {
        const state = states.get(body.id);
        const s = this.toScreen(state.x, state.y);
        const radius = Math.max(.7, body.radius / this.camera.zoom);
        if (s.x < -radius - 80 || s.x > this.width + radius + 80 || s.y < -radius - 80 || s.y > this.height + radius + 80) continue;
        if (body.kind === 'star') this.drawStar(ctx, body, s, radius, realTime);
        else if (body.kind === 'station') this.drawStationBody(ctx, body, s, radius, realTime);
        else if (body.kind === 'gate') this.drawGate(ctx, body, s, radius, realTime);
        else this.drawPlanet(ctx, body, state, s, radius);

        const shouldLabel = body.label && (body === targetBody || radius > 4 || this.keys.systemView) && body.kind !== 'star';
        if (shouldLabel) {
          ctx.font = '8px "Cascadia Mono", monospace';
          ctx.textAlign = 'left';
          ctx.fillStyle = body === targetBody ? 'rgba(244,191,104,.88)' : 'rgba(161,202,198,.68)';
          const y = s.y - Math.max(6, radius) - 7;
          ctx.fillText(body.name, s.x + Math.max(5, radius * .35), y);
          if (radius > 8 || body === targetBody) {
            ctx.fillStyle = 'rgba(103,140,139,.6)';
            ctx.font = '7px "Cascadia Mono", monospace';
            ctx.fillText(`MASS ${this.massGlyph(body)}`, s.x + Math.max(5, radius * .35), y + 10);
          }
        }
      }
    }

    drawStar(ctx, body, s, radius, realTime) {
      const glowRadius = Math.max(18, radius * 2.8);
      const glow = ctx.createRadialGradient(s.x, s.y, Math.max(0, radius * .35), s.x, s.y, glowRadius);
      glow.addColorStop(0, colorAlpha(body.color, .95));
      glow.addColorStop(.35, colorAlpha(body.color, .42));
      glow.addColorStop(1, colorAlpha(body.color, 0));
      ctx.fillStyle = glow;
      ctx.beginPath(); ctx.arc(s.x, s.y, glowRadius, 0, TAU); ctx.fill();
      ctx.fillStyle = body.color;
      ctx.shadowColor = body.color;
      ctx.shadowBlur = clamp(radius * .7, 5, 30);
      ctx.beginPath(); ctx.arc(s.x, s.y, radius, 0, TAU); ctx.fill();
      ctx.shadowBlur = 0;
      if (radius > 8) {
        ctx.strokeStyle = 'rgba(255,255,226,.65)';
        ctx.lineWidth = 1;
        for (let i = 0; i < 3; i++) {
          const a = realTime * (.04 + i * .01) + i * 2.1;
          ctx.beginPath(); ctx.arc(s.x, s.y, radius * (1.08 + i * .06), a, a + 1.1); ctx.stroke();
        }
      }
      if (radius > 4) {
        ctx.font = '8px "Cascadia Mono", monospace';
        ctx.fillStyle = 'rgba(255,229,180,.7)';
        ctx.fillText(`${body.name} / MASS ${this.massGlyph(body)}`, s.x + radius + 7, s.y - radius - 5);
      }
    }

    drawPlanet(ctx, body, state, s, radius) {
      if (radius < 1.5) {
        ctx.fillStyle = body.color; ctx.fillRect(s.x - 1, s.y - 1, 2, 2); return;
      }
      if (body.atmosphere > 0) {
        ctx.strokeStyle = colorAlpha(body.color, .25);
        ctx.lineWidth = clamp(body.atmosphere / this.camera.zoom, 1, 5);
        ctx.beginPath(); ctx.arc(s.x, s.y, radius + ctx.lineWidth * .5, 0, TAU); ctx.stroke();
      }
      const gradient = ctx.createRadialGradient(s.x - radius * .32, s.y - radius * .38, radius * .05, s.x, s.y, radius);
      gradient.addColorStop(0, '#d8e0d1');
      gradient.addColorStop(.18, body.color);
      gradient.addColorStop(1, '#17242a');
      ctx.fillStyle = gradient;
      ctx.beginPath(); ctx.arc(s.x, s.y, radius, 0, TAU); ctx.fill();
      ctx.save();
      ctx.beginPath(); ctx.arc(s.x, s.y, radius, 0, TAU); ctx.clip();
      ctx.fillStyle = 'rgba(4,9,14,.22)';
      ctx.beginPath(); ctx.ellipse(s.x + radius * .38, s.y + radius * .03, radius * .68, radius * 1.03, 0, 0, TAU); ctx.fill();
      if (radius > 10) {
        for (let i = 0; i < 4; i++) {
          const n = Math.sin(body.seed * 13.1 + i * 71.7) * 43758.545;
          const f = n - Math.floor(n);
          const a = f * TAU, rr = radius * (.18 + ((f * 7) % 1) * .55);
          const cr = radius * (.035 + ((f * 19) % 1) * .07);
          ctx.fillStyle = 'rgba(9,18,22,.18)';
          ctx.beginPath(); ctx.arc(s.x + Math.cos(a) * rr, s.y + Math.sin(a) * rr, cr, 0, TAU); ctx.fill();
        }
      }
      ctx.restore();
      ctx.strokeStyle = colorAlpha(body.color, .65);
      ctx.lineWidth = 1;
      ctx.beginPath(); ctx.arc(s.x, s.y, radius, 0, TAU); ctx.stroke();
      if (body.services && radius > 5) {
        const markerAngle = body.seed % 628 / 100;
        const mx = s.x + Math.cos(markerAngle) * radius, my = s.y - Math.sin(markerAngle) * radius;
        ctx.fillStyle = '#71e4d8';
        ctx.fillRect(mx - 1.5, my - 1.5, 3, 3);
        ctx.strokeStyle = 'rgba(113,228,216,.45)';
        ctx.beginPath(); ctx.arc(mx, my, 5, 0, TAU); ctx.stroke();
      }
    }

    drawStationBody(ctx, body, s, radius, realTime) {
      const r = Math.max(3, radius);
      ctx.save();
      ctx.translate(s.x, s.y);
      ctx.rotate(realTime * .17 + body.seed);
      ctx.strokeStyle = colorAlpha(body.color, .85);
      ctx.lineWidth = 1;
      ctx.beginPath(); ctx.arc(0, 0, r, 0, TAU); ctx.stroke();
      ctx.beginPath(); ctx.moveTo(-r * 1.4, 0); ctx.lineTo(r * 1.4, 0); ctx.moveTo(0, -r * 1.4); ctx.lineTo(0, r * 1.4); ctx.stroke();
      ctx.fillStyle = '#d9fff8'; ctx.fillRect(-1.3, -1.3, 2.6, 2.6);
      ctx.restore();
      ctx.shadowColor = body.color; ctx.shadowBlur = 8; ctx.fillStyle = body.color; ctx.fillRect(s.x - .7, s.y - .7, 1.4, 1.4); ctx.shadowBlur = 0;
    }

    drawGate(ctx, body, s, radius, realTime) {
      const r = Math.max(5, radius);
      ctx.save(); ctx.translate(s.x, s.y);
      ctx.strokeStyle = colorAlpha(body.color, body.id === 'outgate' ? .76 : .35);
      ctx.lineWidth = 1.2;
      ctx.setLineDash([r * .55, r * .25]);
      ctx.lineDashOffset = realTime * (body.id === 'outgate' ? -8 : 3);
      ctx.beginPath(); ctx.arc(0, 0, r, 0, TAU); ctx.stroke();
      ctx.setLineDash([]);
      ctx.rotate(-realTime * .22);
      ctx.beginPath(); ctx.moveTo(-r * .72, 0); ctx.lineTo(r * .72, 0); ctx.moveTo(0, -r * .72); ctx.lineTo(0, r * .72); ctx.stroke();
      ctx.fillStyle = colorAlpha(body.color, .55);
      ctx.beginPath(); ctx.arc(0, 0, Math.max(1, r * .15), 0, TAU); ctx.fill();
      ctx.restore();
    }

    drawParticles(ctx) {
      for (const particle of this.particles) {
        const s = this.toScreen(particle.x, particle.y);
        if (s.x < -8 || s.x > this.width + 8 || s.y < -8 || s.y > this.height + 8) continue;
        ctx.globalAlpha = clamp(particle.life / particle.maxLife, 0, 1);
        ctx.fillStyle = particle.color;
        const size = clamp(particle.size / this.camera.zoom, .6, 3.5);
        ctx.fillRect(s.x - size * .5, s.y - size * .5, size, size);
      }
      ctx.globalAlpha = 1;
    }

    drawTarget(ctx, realTime) {
      const metrics = this.targetMetrics();
      const s = this.toScreen(metrics.target.x, metrics.target.y);
      const marginTop = 100, marginBottom = (this.width <= 700 ? 225 : 85);
      if (s.x < 20 || s.x > this.width - 20 || s.y < marginTop || s.y > this.height - marginBottom) return;
      const radius = metrics.target.pointTarget ? 12 : Math.max(10, metrics.target.body.radius / this.camera.zoom + 8);
      const pulse = 1 + Math.sin(realTime * 3.2) * .08;
      ctx.save(); ctx.translate(s.x, s.y); ctx.rotate(realTime * .18);
      ctx.strokeStyle = 'rgba(244,191,104,.8)'; ctx.lineWidth = 1;
      for (let i = 0; i < 4; i++) {
        ctx.rotate(Math.PI / 2);
        ctx.beginPath(); ctx.moveTo(radius * pulse, -4); ctx.lineTo(radius * pulse, 4); ctx.lineTo(radius * pulse + 4, 4); ctx.stroke();
      }
      ctx.restore();
      ctx.font = '9px "Cascadia Mono", monospace';
      ctx.textAlign = 'center';
      ctx.fillStyle = 'rgba(244,213,158,.92)';
      ctx.fillText(metrics.target.name, s.x, s.y + radius + 16);
      ctx.font = '7px "Cascadia Mono", monospace';
      ctx.fillStyle = 'rgba(244,191,104,.65)';
      ctx.fillText(`${this.formatDistance(metrics.surfaceDistance)} · ${metrics.approach >= 0 ? 'IN' : 'OUT'} ${Math.abs(metrics.approach).toFixed(1)}`, s.x, s.y + radius + 27);
      ctx.textAlign = 'left';
    }

    drawEdgeTarget(ctx) {
      const metrics = this.targetMetrics();
      const target = this.toScreen(metrics.target.x, metrics.target.y);
      const mobile = this.width <= 700;
      const bounds = { left: 24, right: this.width - 24, top: mobile ? 108 : 98, bottom: this.height - (mobile ? 244 : 95) };
      if (target.x >= bounds.left && target.x <= bounds.right && target.y >= bounds.top && target.y <= bounds.bottom) return;
      const shipScreen = this.toScreen(this.ship.x, this.ship.y);
      const dx = target.x - shipScreen.x, dy = target.y - shipScreen.y;
      const angle = Math.atan2(dy, dx);
      let scale = Infinity;
      if (dx > 0) scale = Math.min(scale, (bounds.right - shipScreen.x) / dx);
      if (dx < 0) scale = Math.min(scale, (bounds.left - shipScreen.x) / dx);
      if (dy > 0) scale = Math.min(scale, (bounds.bottom - shipScreen.y) / dy);
      if (dy < 0) scale = Math.min(scale, (bounds.top - shipScreen.y) / dy);
      if (!Number.isFinite(scale) || scale < 0) {
        const centerX = this.width / 2, centerY = (bounds.top + bounds.bottom) / 2;
        const far = 10000;
        const fx = centerX + Math.cos(angle) * far, fy = centerY + Math.sin(angle) * far;
        scale = 0;
        target.x = clamp(fx, bounds.left, bounds.right); target.y = clamp(fy, bounds.top, bounds.bottom);
      }
      const x = clamp(shipScreen.x + dx * scale, bounds.left, bounds.right);
      const y = clamp(shipScreen.y + dy * scale, bounds.top, bounds.bottom);
      ctx.save(); ctx.translate(x, y); ctx.rotate(angle);
      ctx.fillStyle = 'rgba(244,191,104,.9)';
      ctx.beginPath(); ctx.moveTo(8, 0); ctx.lineTo(-5, -5); ctx.lineTo(-3, 0); ctx.lineTo(-5, 5); ctx.closePath(); ctx.fill();
      ctx.restore();
      ctx.font = '8px "Cascadia Mono", monospace';
      ctx.textAlign = x > this.width / 2 ? 'right' : 'left';
      ctx.fillStyle = 'rgba(244,217,171,.9)';
      const tx = x + (x > this.width / 2 ? -12 : 12);
      ctx.fillText(metrics.target.name, tx, y - 4);
      ctx.fillStyle = 'rgba(244,191,104,.65)';
      ctx.fillText(this.formatDistance(metrics.surfaceDistance), tx, y + 7);
      ctx.textAlign = 'left';
    }

    drawShip(ctx) {
      const s = this.toScreen(this.ship.x, this.ship.y);
      const size = 8 / this.camera.zoom;
      if (size < 2.5) {
        ctx.shadowColor = '#dffefa'; ctx.shadowBlur = 8; ctx.fillStyle = '#eafffb';
        ctx.fillRect(s.x - 1.5, s.y - 1.5, 3, 3); ctx.shadowBlur = 0;
        const hx = Math.cos(this.ship.angle) * 7, hy = -Math.sin(this.ship.angle) * 7;
        ctx.strokeStyle = 'rgba(216,255,248,.8)'; ctx.beginPath(); ctx.moveTo(s.x, s.y); ctx.lineTo(s.x + hx, s.y + hy); ctx.stroke();
        return;
      }
      this.drawShipGlyph(ctx, s.x, s.y, this.ship.angle, clamp(size, 3, 31), this.ship.enginePower, this.ship.rcsTorque);
    }

    drawShipGlyph(ctx, x, y, angle, size, enginePower, rcsTorque) {
      ctx.save(); ctx.translate(x, y); ctx.rotate(-angle);
      if (enginePower > .01) {
        const flame = size * (.45 + enginePower * (1.1 + Math.random() * .3));
        const gradient = ctx.createLinearGradient(-size * .55, 0, -size * .55 - flame, 0);
        gradient.addColorStop(0, '#f8f1c2'); gradient.addColorStop(.35, '#f4a961'); gradient.addColorStop(1, 'rgba(105,231,220,0)');
        ctx.fillStyle = gradient;
        ctx.beginPath(); ctx.moveTo(-size * .5, -size * .22); ctx.lineTo(-size * .55 - flame, 0); ctx.lineTo(-size * .5, size * .22); ctx.closePath(); ctx.fill();
      }
      if (Math.abs(rcsTorque) > .04) {
        const dir = Math.sign(rcsTorque);
        const plume = size * (.34 + Math.abs(rcsTorque) * .34);
        ctx.strokeStyle = 'rgba(211,255,249,.88)'; ctx.lineWidth = Math.max(1, size * .07);
        ctx.beginPath();
        ctx.moveTo(size * .66, dir * size * .29); ctx.lineTo(size * .6, dir * plume);
        ctx.moveTo(-size * .42, -dir * size * .29); ctx.lineTo(-size * .48, -dir * plume);
        ctx.stroke();
      }
      ctx.fillStyle = '#d9ede8';
      ctx.strokeStyle = '#5bbdb7';
      ctx.lineWidth = Math.max(.7, size * .055);
      ctx.beginPath();
      ctx.moveTo(size * .78, 0);
      ctx.lineTo(size * .18, -size * .34);
      ctx.lineTo(-size * .5, -size * .3);
      ctx.lineTo(-size * .68, -size * .5);
      ctx.lineTo(-size * .58, 0);
      ctx.lineTo(-size * .68, size * .5);
      ctx.lineTo(-size * .5, size * .3);
      ctx.lineTo(size * .18, size * .34);
      ctx.closePath(); ctx.fill(); ctx.stroke();
      ctx.fillStyle = '#17363b';
      ctx.beginPath(); ctx.arc(size * .25, 0, size * .15, 0, TAU); ctx.fill();
      ctx.fillStyle = '#79e3d8'; ctx.beginPath(); ctx.arc(size * .28, -size * .025, size * .06, 0, TAU); ctx.fill();
      ctx.restore();
    }

    drawCloseInset(ctx) {
      const mobile = this.width <= 700;
      const w = mobile ? 126 : 188, h = mobile ? 88 : 124;
      const x = this.width - w - (mobile ? 8 : 20);
      const y = this.height - h - (mobile ? 244 : 91);
      ctx.fillStyle = 'rgba(5,15,21,.82)'; ctx.fillRect(x, y, w, h);
      ctx.strokeStyle = 'rgba(105,231,220,.25)'; ctx.strokeRect(x + .5, y + .5, w - 1, h - 1);
      ctx.font = mobile ? '6px "Cascadia Mono", monospace' : '8px "Cascadia Mono", monospace';
      ctx.fillStyle = 'rgba(105,231,220,.72)'; ctx.fillText('ATTITUDE / LOCAL', x + 8, y + 12);
      const cx = x + w * .5, cy = y + h * .56;
      const nearest = this.nearestBodyAt(this.ship.x, this.ship.y);
      if (nearest && nearest.altitude < 70) {
        const scale = mobile ? .8 : 1.1;
        const bx = cx + (nearest.state.x - this.ship.x) * scale;
        const by = cy - (nearest.state.y - this.ship.y) * scale;
        ctx.fillStyle = colorAlpha(nearest.body.color, .16);
        ctx.strokeStyle = colorAlpha(nearest.body.color, .55);
        ctx.beginPath(); ctx.arc(bx, by, nearest.body.radius * scale, 0, TAU); ctx.fill(); ctx.stroke();
      }
      const ref = this.referenceBodyAt(this.ship.x, this.ship.y);
      const rv = this.relativeVelocity(ref);
      if (Math.hypot(rv.x, rv.y) > .05) {
        const va = Math.atan2(rv.y, rv.x);
        const length = mobile ? 22 : 31;
        ctx.strokeStyle = 'rgba(244,191,104,.75)'; ctx.setLineDash([3, 3]);
        ctx.beginPath(); ctx.moveTo(cx, cy); ctx.lineTo(cx + Math.cos(va) * length, cy - Math.sin(va) * length); ctx.stroke(); ctx.setLineDash([]);
        ctx.beginPath(); ctx.arc(cx + Math.cos(va) * length, cy - Math.sin(va) * length, 3, 0, TAU); ctx.stroke();
      }
      this.drawShipGlyph(ctx, cx, cy, this.ship.angle, mobile ? 13 : 17, this.ship.enginePower, this.ship.rcsTorque);
      ctx.font = mobile ? '6px "Cascadia Mono", monospace' : '7px "Cascadia Mono", monospace';
      ctx.fillStyle = 'rgba(125,155,155,.7)';
      ctx.fillText(`REF ${ref?.body.name || 'SYSTEM'} · ${Math.hypot(rv.x, rv.y).toFixed(1)} km/s`, x + 8, y + h - 8);
    }

    drawNavigationMap() {
      if (!this.mapWidth || !this.mapHeight) return;
      const ctx = this.mapCtx, w = this.mapWidth, h = this.mapHeight;
      ctx.clearRect(0, 0, w, h);
      const cx = w * .5, cy = h * .49;
      const scale = this.system.outerRadius / (Math.min(w, h) * .43);
      const mapPoint = (x, y) => ({ x: cx + x / scale, y: cy - y / scale });
      const states = this.allBodyStates(this.simTime);
      ctx.strokeStyle = 'rgba(105,231,220,.10)'; ctx.lineWidth = 1;
      for (const body of this.system.bodies) {
        if (!body.parentId || body.kind === 'moon' || body.kind === 'station') continue;
        const parent = states.get(body.parentId), p = mapPoint(parent.x, parent.y);
        ctx.setLineDash(body.kind === 'gate' ? [3, 5] : []);
        ctx.beginPath(); ctx.arc(p.x, p.y, body.orbitRadius / scale, 0, TAU); ctx.stroke();
      }
      ctx.setLineDash([]);
      if (this.system.debris) {
        ctx.strokeStyle = 'rgba(190,148,109,.12)'; ctx.lineWidth = Math.max(2, this.system.debris.width * 2 / scale);
        ctx.beginPath(); ctx.arc(cx, cy, this.system.debris.radius / scale, 0, TAU); ctx.stroke();
      }
      const target = this.targetInfo();
      for (const body of this.system.bodies) {
        const state = states.get(body.id), p = mapPoint(state.x, state.y);
        const r = clamp(body.radius / scale, body.kind === 'star' ? 4 : 2, 10);
        if (body.kind === 'gate') {
          ctx.strokeStyle = body.color; ctx.beginPath(); ctx.arc(p.x, p.y, 5, 0, TAU); ctx.stroke();
        } else {
          ctx.fillStyle = body.color; ctx.beginPath(); ctx.arc(p.x, p.y, r, 0, TAU); ctx.fill();
        }
        if (body.kind === 'planet' || body.kind === 'star' || body === target.body) {
          ctx.font = '7px "Cascadia Mono", monospace'; ctx.fillStyle = 'rgba(173,210,206,.68)';
          ctx.fillText(body.name, p.x + r + 4, p.y - 3);
        }
      }
      const sp = mapPoint(this.ship.x, this.ship.y);
      const tp = mapPoint(target.x, target.y);
      ctx.strokeStyle = 'rgba(244,191,104,.28)'; ctx.setLineDash([2, 4]); ctx.beginPath(); ctx.moveTo(sp.x, sp.y); ctx.lineTo(tp.x, tp.y); ctx.stroke(); ctx.setLineDash([]);
      ctx.fillStyle = '#f3fffc'; ctx.save(); ctx.translate(sp.x, sp.y); ctx.rotate(-this.ship.angle); ctx.beginPath(); ctx.moveTo(6, 0); ctx.lineTo(-4, -3); ctx.lineTo(-4, 3); ctx.closePath(); ctx.fill(); ctx.restore();
      ctx.strokeStyle = '#f4bf68'; ctx.beginPath(); ctx.arc(tp.x, tp.y, 8, 0, TAU); ctx.stroke();
    }
  }

  window.escapeV = new Game();
})();
