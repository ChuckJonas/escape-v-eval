// World distances are km, velocities km/s, and the simulation clock is in seconds.
export const STEP = 1 / 96;
export const WARP = 3;
export const TAU = 2 * Math.PI;
export const SHIP_RADIUS = 2.4;
const PAD_CLEARANCE = 0.065;
const HORIZON = 50;
const BASE_POWER = 17.5;
const BASE_BURN = 1.78;
const BASE_MASS = 420000;
const ENGINE_RAMP = 1.45;
const DEGREES = Math.PI / 180;

export const clamp = (n, low, high) => Math.max(low, Math.min(high, n));
export const angleDelta = (to, from) => Math.atan2(Math.sin(to - from), Math.cos(to - from));
export const distance = (x, y) => Math.hypot(x, y);
export const number = n => Math.round(n).toLocaleString('en-US');
export const rangeText = km => km < 100 ? km.toFixed(km < 10 ? 1 : 0) + ' km' : number(km) + ' km';
export const clockText = t => String(Math.floor(t / 60)).padStart(2, '0') + ':' + String(Math.floor(t % 60)).padStart(2, '0');

function seeded(seed) {
  return () => {
    seed = (seed + 0x6D2B79F5) | 0;
    let n = Math.imul(seed ^ (seed >>> 15), seed | 1);
    n = n ^ (n + Math.imul(n ^ (n >>> 7), n | 61));
    return ((n ^ (n >>> 14)) >>> 0) / 4294967296;
  };
}

function falloff(value, inner, outer) {
  const t = clamp((value - inner) / (outer - inner), 0, 1);
  return 1 - t * t * (3 - 2 * t);
}

const SYSTEM_NAMES = ['Aster', 'Meridian', 'Eventide', 'Calyx', 'Tern', 'Nadir', 'Solace', 'Serein', 'Halcyon', 'Vela', 'Cairn', 'Vespera'];
const WORLD_NAMES = ['Sundog', 'Argent', 'Leto', 'Brink', 'Thule', 'Morrow', 'Fallow', 'Drift', 'Apsis', 'Lacuna', 'Esker', 'Demeter', 'Patina', 'Silt', 'Saffron', 'Ossa', 'Peregrine', 'Atoll', 'Cobalt', 'Fenix'];
const PALETTES = {
  amber: { tint: '#b9774f', light: '#edba86', shade: '#342034' },
  mint: { tint: '#65a59b', light: '#a9dfd0', shade: '#102c3a' },
  purple: { tint: '#8f80b0', light: '#cbbbe5', shade: '#2d213e' },
  coral: { tint: '#9d594b', light: '#f8a690', shade: '#381e2a' },
  blue: { tint: '#527fb6', light: '#a7d4ea', shade: '#1a2947' },
  gold: { tint: '#a4865c', light: '#dfc08d', shade: '#342b2a' }
};

export class Universe {
  constructor(seed) {
    this.seed = seed;
    this.systems = [];
    this.bodies = new Map();
  }

  spacing(index) {
    return 21800 + Math.min(15800, 820 * index);
  }

  system(index) {
    while (this.systems.length <= index) this.generate(this.systems.length);
    return this.systems[index];
  }

  generate(index) {
    const random = seeded(this.seed ^ Math.imul(index + 1, 0x9E3779B9));
    const spread = (base, variation) => base + variation * (2 * random() - 1);
    const old = this.systems[index - 1];
    const name = index ? SYSTEM_NAMES[Math.floor(random() * SYSTEM_NAMES.length)] + ' ' + String(index + 1).padStart(2, '0') : 'Vesper';
    const x = old ? old.x + this.spacing(index - 1) : 0;
    const y = old ? old.y + spread(0, 1780) : 0;
    const depth = Math.log2(index + 1);
    const wide = 1 + Math.min(.48, index * .037);
    const tier = Math.min(depth, 7);
    const sector = {
      index, name, x, y, edge: this.spacing(Math.max(0, index - 1)),
      bodies: [], title: index ? name + ' system' : 'Vesper system'
    };
    const usedNames = new Set();
    const newName = () => {
      const start = Math.floor(random() * WORLD_NAMES.length);
      let offset = 0;
      while (usedNames.has(WORLD_NAMES[(start + offset) % WORLD_NAMES.length])) offset++;
      const result = WORLD_NAMES[(start + offset) % WORLD_NAMES.length];
      usedNames.add(result);
      return result;
    };
    const add = (slug, config) => {
      const parent = config.parent || null;
      const orbit = config.orbit || 0;
      const body = {
        id: index + '/' + slug, sector: index, index: sector.bodies.length,
        x, y, orbit, parent, spin: spread(.004, .006),
        services: 'Depot', asset: 'rock', landable: true, hazard: null,
        palette: PALETTES[config.color || 'purple'],
        ...config,
        rate: parent ? Math.sqrt(parent.mu / orbit ** 3) * (config.direction || 1) : 0,
        hill: parent ? orbit * Math.cbrt(config.mu / (3 * parent.mu)) : 0,
        mass: config.mu / BASE_MASS
      };
      sector.bodies.push(body);
      this.bodies.set(body.id, body);
      return body;
    };

    const star = add('star', {
      name: index ? name : 'Vesper', kind: 'Star', parent: null,
      r: spread(470 + 20 * tier, 47), mu: spread((8.8 + 1.68 * tier) * 1e6, 4e5),
      services: '', color: index % 3 === 1 ? 'blue' : 'amber', landable: false,
      hazard: { label: index % 3 === 1 ? 'Stellar radiation' : 'Stellar heat', width: 470 + 74 * tier, rate: 2.8 + .55 * tier }
    });
    if (index === 0) {
      const kepler = add('home', {
        name: 'Kepler', kind: 'Temperate world', r: spread(300, 6), mu: BASE_MASS,
        parent: star, orbit: 5780, phase: spread(-2.40, .07), services: 'Outfitter',
        asset: 'kepler', color: 'mint', forgiving: true
      });
      add('relay', {
        name: 'Iona', kind: 'Ice moon', r: spread(80, 4), mu: spread(11900, 1150),
        parent: kepler, orbit: spread(1010, 33), phase: spread(-.38, .044), direction: -1,
        color: 'purple', services: 'Relay depot', forgiving: true
      });
      add('inner', {
        name: 'Cinder', kind: 'Volcanic world', r: 204, mu: 118000,
        parent: star, orbit: spread(2710, 90), phase: spread(-.59, .3), color: 'coral',
        services: 'Mining depot', hazard: { label: 'Thermal flux', width: 172, rate: 1.05 }
      });
      add('tide', {
        name: 'Pelagos', kind: 'Ocean world', r: 236, mu: 151000, parent: star,
        orbit: spread(3890, 117), phase: spread(-2.77, .11), asset: 'kepler', color: 'blue'
      });
      const sable = add('outer', {
        name: 'Sable', kind: 'Ringed giant', r: 414, mu: 892000, parent: star,
        orbit: spread(8110, 130), phase: spread(1.68, .26), rings: true, asset: 'kepler', color: 'gold',
        services: 'Outfitter', hazard: { label: 'Ring debris', width: 238, rate: .9, ring: true }
      });
      add('outer-moon', {
        name: 'Nacre', kind: 'Rocky moon', r: 89, mu: 17300, parent: sable,
        orbit: 1270, phase: spread(-1.3, .25), color: 'gold', services: 'Depot'
      });
    } else {
      const home = add('home', {
        name: newName(), kind: 'Frontier colony', r: spread(273 + 9 * tier, 24), mu: spread(337000 + 43000 * tier, 42000),
        parent: star, orbit: spread(5330 * wide, 105), phase: spread(3.16, .47),
        asset: 'kepler', services: 'Outfitter', color: index % 2 ? 'blue' : 'mint'
      });
      add('relay', {
        name: newName(), kind: 'Survey moon', r: spread(89, 16), mu: spread(16400 + 1300 * tier, 4200),
        parent: home, orbit: spread(1020 * wide, 65), phase: random() * TAU,
        direction: random() > .5 ? 1 : -1, color: 'purple', services: 'Relay depot'
      });
      add('inner', {
        name: newName(), kind: index % 2 ? 'Scorched world' : 'Irradiated world', r: spread(206 + 8 * tier, 18),
        mu: spread(128000 + 29000 * tier, 12000), parent: star, orbit: spread(2460 * wide, 210),
        phase: random() * TAU, color: index % 2 ? 'coral' : 'amber', services: 'Mining depot',
        hazard: { label: index % 2 ? 'Thermal flux' : 'Radiation', width: 185 + 58 * tier, rate: 1.25 + .55 * depth }
      });
      if (index % 3) {
        add('tide', {
          name: newName(), kind: 'Fractured world', r: spread(220, 20), mu: spread(138000 + 7000 * tier, 17000),
          parent: star, orbit: spread(3790 * wide, 95), phase: random() * TAU,
          color: 'blue', services: 'Depot',
          hazard: index > 3 ? { label: 'Debris', width: 110 + 25 * tier, rate: 1 + .38 * depth, ring: true } : null
        });
      }
      const giant = add('outer', {
        name: newName(), kind: index % 3 ? 'Ringed giant' : 'Storm giant', r: spread(413 + 13 * tier, 25),
        mu: spread(780000 + 97000 * tier, 72000), parent: star, orbit: spread(7950 * wide, 95),
        phase: spread(-.38, 1.5), color: index % 2 ? 'gold' : 'amber', asset: 'kepler',
        rings: index % 3 !== 0, services: index % 2 ? 'Outfitter' : 'Depot',
        hazard: { label: index % 3 ? 'Ring debris' : 'Radiation', width: 230 + 30 * tier, rate: 1.3 + .45 * depth, ring: index % 3 !== 0 }
      });
      add('outer-moon', {
        name: newName(), kind: 'Rocky moon', r: spread(98, 22), mu: spread(19600 + 5200 * tier, 4200),
        parent: giant, orbit: spread(1480 * wide, 87), phase: random() * TAU,
        color: index % 2 ? 'amber' : 'purple', services: 'Depot'
      });
    }
    sector.extent = Math.max(...sector.bodies.map(body => body.orbit + (body.parent?.orbit || 0) + body.r));
    this.systems.push(sector);
  }

  sectorAt(x, guess = 0) {
    let entry = this.system(guess);
    while (entry.index > 0 && x < entry.x - this.spacing(entry.index - 1) / 2) entry = this.system(entry.index - 1);
    while (x >= entry.x + this.spacing(entry.index) / 2) entry = this.system(entry.index + 1);
    return entry;
  }

  passage(from, direction) {
    const next = this.system(from.index + direction);
    return {
      id: from.index + (direction > 0 ? '/east' : '/west'), name: next.name + ' passage', kind: 'Sector boundary',
      sector: from.index, destination: next.index, direction,
      x: (from.x + next.x) / 2 + direction * 80, y: (from.y + next.y) / 2 - 600,
      r: 165, virtual: true, palette: PALETTES.amber, services: 'New star system'
    };
  }

  destinations(index) {
    const system = this.system(index);
    return [...system.bodies, this.passage(system, 1), ...(index ? [this.passage(system, -1)] : [])];
  }

  find(id) {
    if (!id) return null;
    if (this.bodies.has(id)) return this.bodies.get(id);
    const [index, kind] = id.split('/');
    if (kind === 'east' || kind === 'west') return this.passage(this.system(Number(index)), kind === 'east' ? 1 : -1);
    return null;
  }
}

export function bodyState(body, time) {
  if (!body.parent) return { x: body.x, y: body.y, vx: 0, vy: 0 };
  const parent = bodyState(body.parent, time);
  const phase = body.phase + body.rate * time;
  const x = Math.cos(phase) * body.orbit;
  const y = Math.sin(phase) * body.orbit;
  return { x: parent.x + x, y: parent.y + y, vx: parent.vx - y * body.rate, vy: parent.vy + x * body.rate };
}

function writePositions(system, time, values) {
  for (const body of system.bodies) {
    const i = body.index * 4;
    if (!body.parent) {
      values[i] = body.x;
      values[i + 1] = body.y;
      values[i + 2] = 0;
      values[i + 3] = 0;
      continue;
    }
    const p = body.parent.index * 4;
    const phase = body.phase + body.rate * time;
    const x = Math.cos(phase) * body.orbit;
    const y = Math.sin(phase) * body.orbit;
    values[i] = values[p] + x;
    values[i + 1] = values[p + 1] + y;
    values[i + 2] = values[p + 2] - y * body.rate;
    values[i + 3] = values[p + 3] + x * body.rate;
  }
}

// Ship motion and prediction call the same kick-drift-kick step and swept contact.
export class Integrator {
  constructor(universe) {
    this.universe = universe;
    this.frames = new Map();
    this.before = [];
    this.after = [];
    this.ax = 0;
    this.ay = 0;
  }

  frame(system, time) {
    let cache = this.frames.get(system.index);
    if (!cache) {
      if (this.frames.size > 6) this.frames.delete(this.frames.keys().next().value);
      const create = () => ({ system, time: -Infinity, data: new Float64Array(system.bodies.length * 4) });
      cache = { newest: create(), older: create(), star: { system, data: [system.x, system.y, 0, 0], star: true } };
      this.frames.set(system.index, cache);
    }
    if (time === null) return cache.star;
    if (cache.newest.time === time) return cache.newest;
    if (cache.older.time === time) return cache.older;
    [cache.newest, cache.older] = [cache.older, cache.newest];
    cache.newest.time = time;
    writePositions(system, time, cache.newest.data);
    return cache.newest;
  }

  collect(entries, x, time, sector) {
    entries.length = 0;
    for (let i = Math.max(0, sector.index - 1); i <= sector.index + 1; i++) {
      const system = this.universe.system(i);
      const offset = Math.abs(x - system.x) / system.edge;
      if (offset < 1.41 || (i === 0 && x < 0)) entries.push(this.frame(system, offset < .82 ? time : null));
    }
  }

  sumGravity(x, y, entries) {
    let ax = 0;
    let ay = 0;
    for (const entry of entries) {
      const { system, data, star } = entry;
      const offset = Math.abs(x - system.x) / system.edge;
      const planetWeight = falloff(offset, .58, .82);
      const starWeight = system.index === 0 && x < 0 ? 1 : falloff(offset, 1, 1.41);
      for (let j = 0; j < (star ? 1 : system.bodies.length); j++) {
        const body = system.bodies[j];
        const dx = data[4 * j] - x;
        const dy = data[4 * j + 1] - y;
        const radiusSquared = Math.max(dx * dx + dy * dy, body.r * body.r);
        const strength = (j ? planetWeight : starWeight) * body.mu / (radiusSquared * Math.sqrt(radiusSquared));
        ax += dx * strength;
        ay += dy * strength;
      }
    }
    this.ax = ax;
    this.ay = ay;
  }

  gravity(x, y, entries) {
    this.sumGravity(x, y, entries);
    const ax = this.ax;
    const ay = this.ay;
    let correctionX = 0;
    let correctionY = 0;
    let weightSum = 0;
    let influence = 0;
    for (const { system, data, star } of entries) {
      if (star) continue;
      for (let i = 1; i < system.bodies.length; i++) {
        const body = system.bodies[i];
        const j = i * 4;
        const dx = x - data[j];
        const dy = y - data[j + 1];
        const d2 = dx * dx + dy * dy;
        if (d2 >= (body.hill * 1.08) ** 2) continue;
        const fade = falloff(Math.sqrt(d2) / body.hill, .64, 1.08);
        const pull = body.mu / Math.max(d2, body.r * body.r);
        const weight = fade * pull ** 4;
        let orbitalX = 0;
        let orbitalY = 0;
        for (let orbiter = body; orbiter.parent; orbiter = orbiter.parent) {
          const k = orbiter.index * 4;
          const p = orbiter.parent.index * 4;
          orbitalX -= (data[k] - data[p]) * orbiter.rate ** 2;
          orbitalY -= (data[k + 1] - data[p + 1]) * orbiter.rate ** 2;
        }
        // The prescribed ephemeris omits neighboring tugs on the body's center.
        // Keep their tidal variation around the body as the local frame follows it.
        this.sumGravity(data[j], data[j + 1], entries);
        correctionX += weight * (orbitalX - this.ax);
        correctionY += weight * (orbitalY - this.ay);
        weightSum += weight;
        influence = Math.max(influence, fade);
      }
    }
    const mix = weightSum ? influence / weightSum : 0;
    this.ax = ax + correctionX * mix;
    this.ay = ay + correctionY * mix;
  }

  advance(p, time, thrustX = 0, thrustY = 0) {
    const oldX = p.x;
    const oldY = p.y;
    const oldVX = p.vx;
    const oldVY = p.vy;
    const oldSector = this.universe.sectorAt(oldX, p.sector);
    this.collect(this.before, oldX, time, oldSector);
    this.gravity(oldX, oldY, this.before);
    const halfX = oldVX + (this.ax + thrustX) * STEP / 2;
    const halfY = oldVY + (this.ay + thrustY) * STEP / 2;
    p.x += halfX * STEP;
    p.y += halfY * STEP;
    const sector = this.universe.sectorAt(p.x, oldSector.index);
    p.sector = sector.index;

    this.collect(this.after, p.x, time + STEP, sector);
    this.gravity(p.x, p.y, this.after);
    p.vx = halfX + (this.ax + thrustX) * STEP / 2;
    p.vy = halfY + (this.ay + thrustY) * STEP / 2;

    let hitBody = null;
    let part = 1;
    for (const entry of this.after) {
      // Neighboring stars still collide if the craft reaches their photosphere.
      const start = this.before.find(other => other.system === entry.system);
      if (!start) continue;
      for (let i = 0; i < (entry.star || start.star ? 1 : entry.system.bodies.length); i++) {
        const body = entry.system.bodies[i];
        const j = i * 4;
        const x = oldX - start.data[j];
        const y = oldY - start.data[j + 1];
        const dx = p.x - entry.data[j] - x;
        const dy = p.y - entry.data[j + 1] - y;
        const radius = body.r + SHIP_RADIUS;
        const c = x * x + y * y - radius * radius;
        const b = x * dx + y * dy;
        const a = dx * dx + dy * dy;
        if (b >= 0 || a < 1e-15 || c > -2 * b) continue;
        const discriminant = b * b - a * c;
        if (discriminant < 0) continue;
        const root = c <= 0 ? 0 : c / (-b + Math.sqrt(discriminant));
        if (root >= 0 && root <= part) {
          part = root;
          hitBody = body;
        }
      }
    }
    if (!hitBody) return null;
    p.x = oldX + (p.x - oldX) * part;
    p.y = oldY + (p.y - oldY) * part;
    p.vx = oldVX + (p.vx - oldVX) * part;
    p.vy = oldVY + (p.vy - oldVY) * part;
    const at = time + STEP * part;
    const center = bodyState(hitBody, at);
    const normal = Math.atan2(p.y - center.y, p.x - center.x);
    const surface = hitBody.spin * (hitBody.r + SHIP_RADIUS);
    const relX = p.vx - (center.vx - Math.sin(normal) * surface);
    const relY = p.vy - (center.vy + Math.cos(normal) * surface);
    return { body: hitBody, time: at, x: p.x, y: p.y, normal, speed: distance(relX, relY) };
  }
}

export const UPGRADES = {
  nozzle: { name: 'Vector Nozzle', price: 420, description: '27% more thrust at the cost of 15% more fuel per burn.' },
  tank: { name: 'Drop Tank', price: 320, description: 'Adds 40 units of fuel capacity for longer crossings.' },
  plating: { name: 'Flux Tiles', price: 390, description: 'Cuts heat, radiation, and debris damage by 55%.' },
  gear: { name: 'Soft-Landing Gear', price: 290, description: 'Adds 7 km/s and 12° to safe touchdown limits.' },
  scanner: { name: 'Survey Receiver', price: 360, description: 'Extends the coast forecast to 74 s and unlocks high-paying skim contracts.' }
};

export function landingAssessment(hit, angle, equipped) {
  const forgiving = hit.body.forgiving;
  const safeSpeed = (forgiving ? 16 : 12) + (equipped.has('gear') ? 7 : 0);
  const fatalSpeed = (forgiving ? 44 : 35) + (equipped.has('gear') ? 8 : 0);
  const safeTilt = (forgiving ? 50 : 42) + (equipped.has('gear') ? 12 : 0);
  const tilt = Math.abs(angleDelta(angle, hit.normal)) / DEGREES;
  const surface = hit.body.landable;
  const safe = surface && hit.speed <= safeSpeed && tilt <= safeTilt;
  const fatal = !surface || hit.speed >= fatalSpeed || (tilt > 122 && hit.speed > 13);
  return {
    grade: fatal ? 'fatal' : safe ? 'safe' : 'risky',
    tilt, safeSpeed, safeTilt,
    damage: fatal ? 100 : safe ? 0 : 12 + clamp((hit.speed - safeSpeed) / (fatalSpeed - safeSpeed), 0, 1) * 52 + clamp((tilt - safeTilt) / (135 - safeTilt), 0, 1) * 31
  };
}

function angularStep(ship, elapsed, manual, desired, stabilizer) {
  const old = ship.omega;
  let torque = 0;
  if (manual) {
    ship.turnDelay = .125;
    torque = manual * 5.35;
  } else if (desired !== null) {
    ship.turnDelay = 0;
    const error = angleDelta(desired, ship.angle);
    const goal = Math.sign(error) * Math.min(2.35, Math.sqrt(8.5 * Math.abs(error)), Math.abs(error) * 6);
    torque = clamp((goal - old) * 10, -8.7, 8.7);
  } else if (ship.turnDelay > 0) {
    ship.turnDelay -= elapsed;
  } else if (stabilizer) {
    torque = clamp(-old / elapsed, -8.7, 8.7);
  }
  ship.omega = clamp(old + torque * elapsed, -2.75, 2.75);
  const turning = torque ? clamp((ship.omega - old) / torque, 0, elapsed) : elapsed;
  const turn = (old + ship.omega) * turning / 2 + ship.omega * (elapsed - turning);
  ship.angle = angleDelta(ship.angle + turn, 0);
  ship.rcs = clamp((ship.omega - old) / (elapsed * 8.7), -1, 1);
}

function hullHazard(body, altitude) {
  if (!body?.hazard) return 0;
  const { hazard } = body;
  if (altitude > hazard.width) return 0;
  if (hazard.ring) {
    return Math.max(0, 1 - Math.abs(altitude / hazard.width - .57) / .43) * hazard.rate;
  }
  return falloff(altitude, 0, hazard.width) * hazard.rate;
}

export class Flight {
  constructor(seed, onEvent = () => {}) {
    this.universe = new Universe(seed);
    this.solver = new Integrator(this.universe);
    this.predictor = new Integrator(this.universe);
    this.onEvent = onEvent;
    this.t = 0;
    this.warp = 1;
    this.cash = 180;
    this.score = 0;
    this.completed = 0;
    this.equipped = new Set();
    this.aidDepots = new Set();
    this.reserve = true;
    this.assist = false;
    this.sas = true;
    this.dead = false;
    this.reference = this.universe.system(0).bodies[1];
    this.ship = {
      x: 0, y: 0, vx: 0, vy: 0, angle: -.78, omega: 0, turnDelay: 0, rcs: 0, throttle: 0,
      loadedEngine: 0, touchdownHold: false, fuel: 100, hull: 100, sector: 0,
      landed: { body: this.reference, longitude: -.78 }
    };
    this.attach(this.t);
    this.previous = { ...this.ship };
    this.main = this.missionFor(0, 0);
    this.contract = null;
    this.targetId = this.main.targetId;
    this.hazard = null;
    this.forecast = null;
  }

  get capacity() { return this.equipped.has('tank') ? 140 : 100; }
  get power() { return BASE_POWER * (this.equipped.has('nozzle') ? 1.27 : 1); }
  get burnRate() { return BASE_BURN * (this.equipped.has('nozzle') ? 1.15 : 1); }
  get system() { return this.universe.system(this.ship.sector); }
  get target() { return this.universe.find(this.targetId) || this.universe.find(this.main.targetId); }

  attach(time) {
    const s = this.ship;
    const { body, longitude } = s.landed;
    const center = bodyState(body, time);
    const angle = longitude + body.spin * time;
    const radius = body.r + SHIP_RADIUS + PAD_CLEARANCE;
    const nx = Math.cos(angle);
    const ny = Math.sin(angle);
    s.x = center.x + nx * radius;
    s.y = center.y + ny * radius;
    s.vx = center.vx - ny * radius * body.spin;
    s.vy = center.vy + nx * radius * body.spin;
    s.sector = body.sector;
  }

  missionFor(sector, phase) {
    const system = this.universe.system(sector);
    const find = name => this.universe.find(sector + '/' + name);
    const home = find('home');
    const relay = find('relay');
    const inner = find('inner');
    const bonus = 105 * sector + Math.round(125 * Math.log2(sector + 1));
    const exit = this.universe.passage(system, 1);
    const make = (title, action, target, reward, description, type = 'land') => ({
      id: sector + ':' + phase, sector, phase, title, action, targetId: target.id,
      reward: reward + bonus, description, type
    });
    if (!sector) {
      if (phase === 0) return make('The Iona Relay', 'Land on Iona', relay, 320, 'Deliver a flight recorder to the ice moon relay.');
      if (phase === 1) return make('Return Signal', 'Land on Kepler', home, 370, 'Bring the relay log back to Kepler Control.');
      if (phase === 2) return make('The Cinder Sample', 'Land on Cinder', inner, 610, 'Collect a sample from the thermal mining depot.');
    } else {
      if (phase === 0) return make('A Frontier Fix', 'Land on ' + home.name, home, 420, 'Register your flight with the colony outfitter.');
      if (phase === 1 && sector % 2) return make('Dust Survey', 'Land on ' + relay.name, relay, 490, 'Survey the far side relay and collect its logs.');
      if (phase === 1) return make('Through the Flare', 'Land on ' + inner.name, inner, 740, 'Reach an exposed depot inside the stellar weather line.');
    }
    return make('Beyond the Beacon', 'Enter ' + this.universe.system(sector + 1).name, exit, 480, 'Cross the outbound boundary into the next star system.', 'cross');
  }

  offers() {
    const n = this.ship.sector;
    const planet = this.universe.find(n + '/outer-moon');
    const risky = this.universe.find(n + '/outer');
    const bonus = n * 105;
    return [
      { id: 'side:' + n + ':moon', title: 'Silent Outpost', action: 'Land on ' + planet.name, targetId: planet.id, reward: 480 + bonus, type: 'land', description: 'Recover a black-box recorder at the outer moon depot.' },
      { id: 'side:' + n + ':giant', title: 'Ringbreak', action: 'Land on ' + risky.name, targetId: risky.id, reward: 770 + bonus, type: 'land', description: 'Reach a depot through the giant’s hazard belt.' },
      ...(this.equipped.has('scanner') ? [{ id: 'side:' + n + ':skim', title: 'Signal Skim', action: 'Skim ' + risky.name, targetId: risky.id, reward: 930 + bonus, type: 'skim', description: 'Cross within 105 km of the giant, then return above 320 km without landing.' }] : [])
    ].filter(offer => !this.finishedContracts?.has(offer.id));
  }

  accept(offer) {
    if (!offer || this.contract) return false;
    this.contract = { ...offer, skimmed: false };
    this.select(offer.targetId);
    this.onEvent('message', { from: 'DISPATCH', text: 'Contract accepted. ' + offer.action + '.' });
    return true;
  }

  select(id) {
    if (!this.universe.find(id)) return;
    if (id !== this.targetId) this.setAssist(false, true);
    this.targetId = id;
    this.forecast = null;
  }

  nextTarget() {
    const ids = [...new Set([this.main, this.contract, ...this.offers()].filter(Boolean).map(job => job.targetId))];
    const next = (ids.indexOf(this.targetId) + 1) % ids.length;
    this.select(ids[next]);
  }

  finishMission(mission) {
    this.cash += mission.reward;
    this.score += mission.reward;
    this.completed += 1;
    if (mission === this.contract) {
      this.finishedContracts ||= new Set();
      this.finishedContracts.add(mission.id);
      this.contract = null;
    } else {
      const nextSector = mission.type === 'cross' ? mission.sector + 1 : mission.sector;
      const nextPhase = mission.type === 'cross' ? 0 : mission.phase + 1;
      this.main = this.missionFor(nextSector, nextPhase);
    }
    this.select(this.main.targetId);
    this.onEvent('mission', { title: mission.title, reward: mission.reward, next: this.main.action });
  }

  resolveLanding(body) {
    const targeted = this.targetId === body.id;
    const hadObjective = this.main.type === 'land' && this.main.targetId === body.id;
    const side = this.contract?.type === 'land' && this.contract.targetId === body.id ? this.contract : null;
    if (hadObjective) this.finishMission(this.main);
    if (side) this.finishMission(side);
    if (this.contract?.type === 'skim' && this.contract.targetId === body.id) this.contract.skimmed = false;
    if (targeted && !hadObjective && !side) this.select(this.main.targetId);
    this.setAssist(false, true);
  }

  setAssist(on, quiet = false) {
    if (on && !this.target.landable) {
      if (!quiet) this.onEvent('message', { from: 'FLIGHT COMPUTER', text: 'Select a landable body to engage approach assist.' });
      return;
    }
    if (this.assist === on) return;
    this.assist = on;
    this.detour = null;
    this.departFrom = on && this.ship.landed ? this.ship.landed.body.id : null;
    if (on && this.departFrom === this.targetId) {
      this.assist = false;
      if (!quiet) this.onEvent('message', { from: 'FLIGHT COMPUTER', text: 'The ship is already on the selected surface.' });
      return;
    }
    if (!quiet) this.onEvent('message', {
      from: 'FLIGHT COMPUTER', text: on ? 'Approach assist engaged. Any flight input returns control.' : 'Manual flight restored.'
    });
  }

  avoidObstacles(target, vx, vy, targetRange) {
    const s = this.ship;
    let obstacle = null;
    for (const body of this.system.bodies) {
      if (body === target) continue;
      const clearance = body.r + (body.parent ? 310 + (body.hazard?.width || 0) * .4 : 460 + body.hazard.width);
      const frame = bodyState(body, this.t);
      const dx = frame.x - s.x;
      const dy = frame.y - s.y;
      const radius = distance(dx, dy);
      if (radius > Math.min(5200, targetRange + clearance * .65) || radius >= (obstacle?.radius ?? Infinity)) continue;
      const bearing = Math.atan2(dy, dx);
      const ideal = Math.atan2(vy - frame.vy, vx - frame.vx);
      const actual = Math.atan2(s.vy - frame.vy, s.vx - frame.vx);
      const relativeSpeed = distance(s.vx - frame.vx, s.vy - frame.vy);
      const preferred = angleDelta(ideal, bearing);
      const inMotion = Math.abs(angleDelta(actual, bearing));
      const retained = this.detour?.body === body;
      const cone = Math.asin(clamp(clearance / radius, 0, .999));
      const blocksRoute = Math.abs(preferred) < cone + (retained ? .23 : .07);
      const nearCourse = relativeSpeed > 32 && inMotion < cone && radius < clearance + relativeSpeed * 6.4;
      if (!blocksRoute && !nearCourse) continue;
      const side = retained ? this.detour.side : preferred < 0 ? -1 : 1;
      obstacle = { body, side, frame, radius, clearance, bearing, cone };
    }
    this.detour = obstacle;
    if (!obstacle) return null;
    const { side, frame, radius, clearance, bearing, cone } = obstacle;
    const heading = bearing + side * (cone + (radius < clearance ? .37 : .19));
    const pace = clamp(Math.sqrt(18 * Math.max(0, radius - clearance * .62)), 51, 153);
    return { vx: frame.vx + Math.cos(heading) * pace, vy: frame.vy + Math.sin(heading) * pace };
  }

  assistInput() {
    const s = this.ship;
    const target = this.target;
    const targetFrame = bodyState(target, this.t);
    const dx = targetFrame.x - s.x;
    const dy = targetFrame.y - s.y;
    const dist = distance(dx, dy);
    const range = Math.max(0, dist - target.r - SHIP_RADIUS);
    const outward = Math.atan2(-dy, -dx);

    if (this.departFrom) {
      const body = this.universe.find(this.departFrom);
      const frame = bodyState(body, this.t);
      const px = s.x - frame.x;
      const py = s.y - frame.y;
      const gap = distance(px, py) - body.r;
      const angle = Math.atan2(py, px);
      const toward = angleDelta(-Math.PI + outward, angle);
      if (s.landed || gap < 92) return { angle, throttle: 1 };
      if (gap < body.r * 1.1 && Math.abs(toward) > 1.24) {
        const tangential = angle + Math.sign(toward) * 1.05;
        const ux = frame.vx + Math.cos(tangential) * 47 - s.vx;
        const uy = frame.vy + Math.sin(tangential) * 47 - s.vy;
        return { angle: Math.atan2(uy, ux), throttle: clamp(distance(ux, uy) / 14, 0, 1) };
      }
      this.departFrom = null;
    }

    this.solver.collect(this.solver.before, s.x, this.t, this.system);
    this.solver.gravity(s.x, s.y, this.solver.before);
    const localX = s.vx - targetFrame.vx;
    const localY = s.vy - targetFrame.vy;
    const speed = distance(localX, localY);
    const inward = (localX * dx + localY * dy) / Math.max(1, dist);
    const tilt = Math.abs(angleDelta(outward, s.angle));
    const surfacePull = target.mu / Math.max(dist ** 2, target.r ** 2);
    const safe = landingAssessment({ body: target, speed: 0, normal: outward }, outward, this.equipped).safeSpeed;
    if (range < 17 && speed < safe * .65 && inward > .4) return { angle: outward, throttle: 0 };
    const braking = Math.max(2, (this.power - surfacePull) * .35);
    const closing = Math.min(165, Math.sqrt(2 * braking * range + (safe * .32) ** 2));
    const vx = targetFrame.vx + dx / Math.max(1, dist) * closing;
    const vy = targetFrame.vy + dy / Math.max(1, dist) * closing;
    const avoidance = range > 70 ? this.avoidObstacles(target, vx, vy, range) : null;
    const horizon = avoidance ? 1.4 : clamp(range / Math.max(12, inward), .38, 1.9);
    const fx = ((avoidance?.vx ?? vx) - s.vx) / horizon - this.solver.ax;
    const fy = ((avoidance?.vy ?? vy) - s.vy) / horizon - this.solver.ay;
    if (range < 30 && speed < safe * .68 && inward > 0 && tilt > .25) return { angle: outward, throttle: 0 };
    return { angle: Math.atan2(fy, fx), throttle: clamp(distance(fx, fy) / this.power, 0, 1) };
  }

  sense(time = this.t, point = this.ship) {
    let nearest = null;
    let nearestGap = Infinity;
    let strongest = null;
    let strongestPull = 0;
    let hazard = null;
    for (let n = Math.max(0, point.sector - 1); n <= point.sector + 1; n++) {
      const system = this.universe.system(n);
      const offset = Math.abs(point.x - system.x) / system.edge;
      for (const body of system.bodies) {
        const state = bodyState(body, time);
        const dist = distance(state.x - point.x, state.y - point.y);
        const gap = dist - body.r - SHIP_RADIUS;
        if (gap < nearestGap) {
          nearestGap = gap;
          nearest = { body, ...state, gap, dist };
        }
        const starWeight = n === 0 && point.x < 0 ? 1 : falloff(offset, 1, 1.41);
        const weight = body.parent ? falloff(offset, .58, .82) : starWeight;
        const pull = weight * body.mu / Math.max(dist ** 2, body.r ** 2);
        if (!strongest || pull > strongestPull) {
          strongestPull = pull;
          strongest = { body, ...state, gap, dist, pull };
        }
        const damage = hullHazard(body, gap);
        if (damage > (hazard?.damage || 0)) hazard = { body, ...body.hazard, damage };
      }
    }
    return { nearest, strongest, hazard };
  }

  // An angular velocity is measured per real second so warp can't amplify an input.
  step(keys, warp = 1) {
    if (this.dead) return;
    const s = this.ship;
    Object.assign(this.previous, s);
    const oldSector = s.sector;
    const oldFuel = s.fuel;
    const nextTime = this.t + STEP;
    const realStep = STEP / warp;
    this.warp = warp;
    const turn = Number(Boolean(keys.right)) - Number(Boolean(keys.left));
    const pilotInput = turn || keys.pro || keys.retro || keys.engine;
    if (pilotInput) this.setAssist(false, true);
    const assist = this.assist ? this.assistInput() : null;
    const local = this.reference;
    let align = null;
    if (keys.pro || keys.retro) {
      let vx = s.vx;
      let vy = s.vy;
      const frame = bodyState(local, this.t);
      const gap = distance(s.x - frame.x, s.y - frame.y);
      if (local.parent && gap < Math.max(3.4 * local.r, 325)) {
        vx -= frame.vx;
        vy -= frame.vy;
      }
      if (distance(vx, vy) >= .35 && !s.landed) align = Math.atan2(vy, vx) + (keys.retro ? Math.PI : 0);
    }
    const oldHeading = s.angle;
    angularStep(s, realStep, turn, align ?? assist?.angle ?? null, this.sas);
    if (s.landed) s.angle += s.landed.body.spin * STEP;
    if (!keys.engine) s.touchdownHold = false;
    const assistAligned = assist && Math.abs(angleDelta(assist.angle, s.angle)) < (s.landed ? .20 : .25);
    const command = s.fuel <= 0 ? 0 : keys.engine && !s.touchdownHold ? 1 : assistAligned ? assist.throttle : 0;
    const initialPower = Math.min(command, s.loadedEngine);
    s.loadedEngine = Math.min(command, initialPower + realStep * ENGINE_RAMP);
    s.throttle = s.loadedEngine;
    const ramp = (s.loadedEngine - initialPower) / ENGINE_RAMP;
    let meanPower = s.loadedEngine - (s.loadedEngine - initialPower) * ramp / (2 * realStep);
    if (meanPower > 0) {
      const use = meanPower * this.burnRate * realStep;
      if (use > s.fuel) {
        meanPower *= s.fuel / use;
        s.throttle *= s.fuel / use;
      }
      s.fuel = Math.max(0, s.fuel - use);
    }
    if (oldFuel > 0 && s.fuel === 0) {
      this.onEvent('message', { from: 'PROPULSION', text: 'Main tank empty. Transfer the reserve from Pause or coast to a depot.' });
    }
    const thrust = meanPower * this.power / warp;
    const thrustAngle = oldHeading + angleDelta(s.angle, oldHeading) / 2;
    const thrustX = Math.cos(thrustAngle) * thrust;
    const thrustY = Math.sin(thrustAngle) * thrust;
    if (s.landed && thrust > 0) {
      const { body, longitude } = s.landed;
      const normal = longitude + body.spin * this.t;
      const nx = Math.cos(normal);
      const ny = Math.sin(normal);
      this.solver.collect(this.solver.before, s.x, this.t, this.system);
      this.solver.gravity(s.x, s.y, this.solver.before);
      const here = bodyState(body, this.t);
      const ahead = bodyState(body, nextTime);
      const ax = (ahead.vx - here.vx) / STEP;
      const ay = (ahead.vy - here.vy) / STEP;
      const outward = (thrustX + this.solver.ax - ax) * nx + (thrustY + this.solver.ay - ay) * ny;
      if (outward > .11) {
        s.landed = null;
        this.forecast = null;
        this.onEvent('launch', { body });
      }
    }

    if (s.landed) {
      this.attach(nextTime);
      this.hazard = null;
    } else {
      const hit = this.solver.advance(s, this.t, thrustX, thrustY);
      if (hit) {
        const result = landingAssessment(hit, s.angle, this.equipped);
        s.hull = Math.max(0, s.hull - result.damage);
        if (s.hull === 0) {
          this.lose('Impact at ' + hit.body.name + ' · ' + hit.speed.toFixed(1) + ' km/s');
        } else {
          s.landed = { body: hit.body, longitude: hit.normal - hit.body.spin * hit.time };
          s.omega = 0;
          s.rcs = 0;
          s.throttle = 0;
          s.loadedEngine = 0;
          s.touchdownHold = Boolean(keys.engine);
          s.angle = hit.normal + hit.body.spin * (nextTime - hit.time);
          this.attach(nextTime);
          this.reference = hit.body;
          this.hazard = null;
          this.forecast = null;
          this.onEvent('landing', { hit, result });
          this.resolveLanding(hit.body);
        }
      } else {
        const nearby = this.sense(nextTime);
        this.reference = nearby.strongest.body;
        this.hazard = nearby.hazard;
        if (this.hazard) {
          s.hull = Math.max(0, s.hull - this.hazard.damage * STEP * (this.equipped.has('plating') ? .45 : 1));
          if (!s.hull) this.lose(this.hazard.label + ' at ' + this.hazard.body.name);
        }
      }
    }

    this.t = nextTime;
    if (s.sector !== oldSector && !this.dead) {
      this.onEvent('sector', { system: this.system });
      const target = this.universe.find(this.main.targetId);
      if (this.main.type === 'cross' && s.sector >= target.destination) this.finishMission(this.main);
      else if (this.target.virtual && this.target.destination === s.sector) this.select(this.main.targetId);
    }
    if (!s.landed && !this.dead && !this.target.virtual && !this.target.landable &&
        this.targetData().range < this.target.hazard.width + 85) {
      this.onEvent('message', { from: 'NAVIGATION', text: this.target.name + ' observation range reached.' });
      this.select(this.main.targetId);
    }
    if (this.contract?.type === 'skim' && !this.dead) {
      const body = this.universe.find(this.contract.targetId);
      const state = bodyState(body, this.t);
      const altitude = distance(s.x - state.x, s.y - state.y) - body.r;
      if (!s.landed && altitude < 105) this.contract.skimmed = true;
      if (this.contract.skimmed && altitude > 320) this.finishMission(this.contract);
    }
  }

  lose(reason) {
    this.dead = true;
    this.assist = false;
    this.ship.throttle = 0;
    this.ship.rcs = 0;
    this.onEvent('lost', { reason });
  }

  servicePrices() {
    const body = this.ship.landed?.body;
    return { fuel: 2 + (body?.sector || 0) % 3 + (body?.hazard ? 1 : 0), hull: 4 + (body?.hazard ? 1 : 0) };
  }

  service(kind) {
    const body = this.ship.landed?.body;
    if (!body) return false;
    const s = this.ship;
    const unit = this.servicePrices()[kind];
    const gap = (kind === 'fuel' ? this.capacity : 100) - s[kind];
    if (gap <= 0 || this.cash < unit) return false;
    const amount = Math.min(gap, Math.floor(this.cash / unit));
    s[kind] += amount;
    this.cash -= Math.ceil(amount * unit);
    return true;
  }

  emergency(fromDepot = false) {
    const body = this.ship.landed?.body;
    if (fromDepot) {
      if (!body || this.aidDepots.has(body.id) || this.ship.fuel >= 12 || this.cash >= 24) return false;
      this.aidDepots.add(body.id);
    } else {
      if (!this.reserve || this.ship.fuel >= 18) return false;
      this.reserve = false;
    }
    this.ship.fuel = Math.min(this.capacity, this.ship.fuel + (fromDepot ? 14 : 16));
    this.onEvent('message', { from: 'PROPULSION', text: 'Emergency propellant transferred.' });
    return true;
  }

  outfit(key) {
    const item = UPGRADES[key];
    const port = this.ship.landed?.body;
    if (!item || !port) return false;
    if (this.equipped.has(key)) {
      this.equipped.delete(key);
      this.cash += Math.floor(item.price * .65);
      this.ship.fuel = Math.min(this.ship.fuel, this.capacity);
      return true;
    }
    if (port.services !== 'Outfitter' || this.cash < item.price) return false;
    this.cash -= item.price;
    this.equipped.add(key);
    return true;
  }

  targetData(time = this.t, s = this.ship, body = this.target) {
    const state = bodyState(body, time);
    const dx = state.x - s.x;
    const dy = state.y - s.y;
    const raw = distance(dx, dy);
    return {
      ...state, body, raw, range: Math.max(0, raw - (body.virtual ? 0 : body.r) - SHIP_RADIUS),
      closing: ((s.vx - state.vx) * dx + (s.vy - state.vy) * dy) / Math.max(raw, 1)
    };
  }

  makeForecast() {
    const s = this.ship;
    const p = { ...s };
    const target = this.target;
    const local = this.reference;
    const fixedTarget = { ...target };
    const points = [];
    let impact = null;
    let closest = null;
    let clock = this.t;
    const horizon = s.landed ? 13 : HORIZON + (this.equipped.has('scanner') ? 24 : 0);
    const stride = s.landed ? 24 : 16;
    const total = Math.round(horizon / STEP);
    for (let i = 0; i <= total; i++) {
      if (i % stride === 0 || i === total) {
        const frame = bodyState(local, clock);
        points.push({ t: clock, x: p.x, y: p.y, lx: p.x - frame.x, ly: p.y - frame.y });
        const aim = bodyState(fixedTarget, clock);
        const separation = distance(aim.x - p.x, aim.y - p.y);
        if (!closest || separation < closest.distance) {
          closest = { t: clock, distance: separation, x: p.x, y: p.y, tx: aim.x, ty: aim.y, speed: distance(p.vx - aim.vx, p.vy - aim.vy) };
        }
      }
      if (i === total) break;
      if (s.landed) {
        const { body, longitude } = s.landed;
        clock += STEP;
        const center = bodyState(body, clock);
        const normal = longitude + body.spin * clock;
        p.x = center.x + Math.cos(normal) * (body.r + SHIP_RADIUS + PAD_CLEARANCE);
        p.y = center.y + Math.sin(normal) * (body.r + SHIP_RADIUS + PAD_CLEARANCE);
        p.vx = center.vx;
        p.vy = center.vy;
        continue;
      }
      angularStep(p, STEP / this.warp, 0, null, this.sas);
      const hit = this.predictor.advance(p, clock);
      clock += STEP;
      if (hit) {
        const frame = bodyState(local, hit.time);
        points.push({ t: hit.time, x: hit.x, y: hit.y, lx: hit.x - frame.x, ly: hit.y - frame.y });
        const assessment = landingAssessment(hit, p.angle, this.equipped);
        impact = { ...hit, ...assessment, grade: assessment.damage >= s.hull ? 'fatal' : assessment.grade };
        if (hit.body.id === target.id) {
          const aim = bodyState(target, hit.time);
          closest = { t: hit.time, distance: target.r, x: hit.x, y: hit.y, tx: aim.x, ty: aim.y, speed: hit.speed };
        }
        break;
      }
    }
    this.forecast = { time: this.t, target, local, points, impact, closest };
    return this.forecast;
  }

  cue() {
    const s = this.ship;
    const t = this.targetData();
    const target = t.body;
    const impact = this.forecast?.impact;
    const leadTime = clamp(t.range / Math.max(53, t.closing), 2, 22);
    const lead = bodyState(target, this.t + leadTime);
    if (s.landed) {
      const { body, longitude } = s.landed;
      if (s.throttle > .6 && Math.abs(angleDelta(longitude + body.spin * this.t, s.angle)) > 1.13) {
        return { title: 'POINT NOSE AWAY FROM THE PAD', point: lead, kind: 'brake' };
      }
      const now = bodyState(body, this.t);
      const drift = bodyState(body, this.t + leadTime);
      return { title: 'LAUNCH BEARING', point: { x: lead.x - drift.x + now.x, y: lead.y - drift.y + now.y }, kind: 'depart' };
    }
    if (impact && impact.body.id !== target.id && impact.grade !== 'safe' &&
        impact.time - this.t < 7 && this.targetData(this.t, s, impact.body).range < 850) {
      return { title: 'STEER CLEAR OF ' + impact.body.name.toUpperCase(), point: lead, kind: 'brake' };
    }
    if (!target.landable) return { title: 'OUTBOUND VECTOR', point: lead, kind: 'travel' };
    if (impact?.body.id === target.id && impact.time - this.t < 22) {
      if (impact.speed > impact.safeSpeed * .88) return { title: 'ALIGN RETROGRADE · BRAKE', point: lead, kind: 'brake' };
      if (impact.time - this.t < 6 && impact.tilt > impact.safeTilt * .79) return { title: 'POINT NOSE AWAY FROM SURFACE', point: lead, kind: 'brake' };
      return { title: 'COAST TO CONTACT', point: lead, kind: 'coast' };
    }
    const stop = Math.max(0, t.closing) ** 2 / (2 * (this.power * .68));
    if (t.closing > 17 && t.range < stop + 38 + t.closing * 2) return { title: 'ALIGN RETROGRADE · BRAKE', point: lead, kind: 'brake' };
    if (this.forecast?.closest.distance < target.r + 45) return { title: 'COAST TO INTERCEPT', point: lead, kind: 'coast' };
    return { title: 'LEAD INTERCEPT', point: lead, kind: 'travel' };
  }
}
