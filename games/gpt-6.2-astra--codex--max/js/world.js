// World coordinates are metres, with +y down. All ephemerides use integer flight ticks.
export const DT = 1 / 60;
export const TAU = Math.PI * 2;
export const GEAR = 6;
export const clamp = (value, min, max) => Math.max(min, Math.min(max, value));
export const mix = (a, b, t) => a + (b - a) * t;
export const wrap = (angle) => Math.atan2(Math.sin(angle), Math.cos(angle));
export const dist = (a, b) => Math.hypot(a.x - b.x, a.y - b.y);

export function hash(seed, a, b = 0) {
  let n = (seed ^ Math.imul(a, 0x85ebca6b) ^ Math.imul(b, 0xc2b2ae35)) >>> 0;
  n = Math.imul(n ^ (n >>> 16), 0x7feb352d);
  n = Math.imul(n ^ (n >>> 15), 0x846ca68b);
  return (n ^ (n >>> 16)) >>> 0;
}
export function randomFrom(seed) {
  return () => {
    seed |= 0;
    seed = (seed + 0x6d2b79f5) | 0;
    let n = Math.imul(seed ^ (seed >>> 15), 1 | seed);
    n = (n + Math.imul(n ^ (n >>> 7), 61 | n)) ^ n;
    return ((n ^ (n >>> 14)) >>> 0) / 4294967296;
  };
}

const namesA = [
  'Ari',
  'Bel',
  'Cael',
  'Cyr',
  'Dae',
  'Eli',
  'Fen',
  'Iri',
  'Kor',
  'Lor',
  'Meri',
  'Nar',
  'Ori',
  'Pher',
  'Rhe',
  'Sol',
  'Tal',
  'Ves',
  'Yri',
  'Zeph',
];
const namesB = ['adis', 'ara', 'en', 'essa', 'ion', 'is', 'ith', 'ora', 'os', 'una', 'us', 'yn'];
const nameFor = (rng) =>
  namesA[Math.floor(rng() * namesA.length)] + namesB[Math.floor(rng() * namesB.length)];
const axisAt = (i) => i * (8200 + 540 * Math.log1p(Math.abs(i)));
function nearestAxis(p) {
  let i = Math.round(p / (8200 + 540 * Math.log1p(Math.abs(p) / 8200)));
  while (p > (axisAt(i) + axisAt(i + 1)) / 2) i++;
  while (p < (axisAt(i) + axisAt(i - 1)) / 2) i--;
  return i;
}

export const UPGRADES = {
  nozzle: {
    name: 'Vector nozzle',
    cost: 220,
    icon: 'thrust',
    detail: '30% more thrust. A shorter escape burn from heavy worlds.',
  },
  struts: {
    name: 'Landing struts',
    cost: 190,
    icon: 'landing',
    detail: 'Safe touchdown to 28 m/s. Hard-impact limit rises to 73 m/s.',
  },
  array: {
    name: 'Survey array',
    cost: 155,
    icon: 'radar',
    detail: 'Adds 100 m of reach to every survey contract.',
  },
  liner: {
    name: 'Thermal tiles',
    cost: 260,
    icon: 'shield',
    detail: 'Absorbs 76% of stellar and volcanic heat damage.',
  },
  cell: {
    name: 'Auxiliary tank',
    cost: 170,
    icon: 'fuel',
    detail: 'Adds 55 fuel units of capacity. The new tank arrives empty.',
  },
  scoop: {
    name: 'Vapour scoop',
    cost: 345,
    icon: 'scoop',
    detail: 'Collects 2.4 fuel/s while coasting low over ocean and ice worlds.',
  },
};

export class Universe {
  constructor(seed) {
    this.seed = seed;
    this.systems = new Map();
    this.regions = new Map();
  }
  system(i, j) {
    const key = i + ',' + j;
    if (this.systems.has(key)) return this.systems.get(key);
    const seed = hash(this.seed, i, j),
      rng = randomFrom(seed);
    const tier = Math.max(Math.abs(i), Math.abs(j));
    const home = tier === 0,
      size = 1 + 0.14 * Math.log1p(tier);
    const profile = home
      ? 'Harbour system'
      : ['Ice belt', 'Ember belt', 'Tidal chain'][hash(seed, 17, 33) % 3];
    const direction = !home && hash(seed, 8, 24) % 2 ? -1 : 1;
    const system = {
      key,
      i,
      j,
      tier,
      size,
      seed,
      profile,
      x: axisAt(i) + (home ? 0 : (rng() - 0.5) * 750),
      y: axisAt(j) + (home ? 0 : (rng() - 0.5) * 750),
      name: home ? 'Vela' : nameFor(rng),
      bodies: [],
      cache: new Map(),
      reach: (8200 + 540 * Math.log(2 + tier)) * 0.79,
    };
    const bodies = system.bodies;
    const usedNames = new Set([system.name]);
    const nextName = () => {
      let name;
      do {
        name = nameFor(rng);
      } while (usedNames.has(name));
      usedNames.add(name);
      return name;
    };
    const add = (name, kind, radius, mu, parent, orbit, phase, direction, shop = []) => {
      const index = bodies.length;
      const body = {
        id: key + '/' + index,
        index,
        system,
        name,
        kind,
        radius,
        mu,
        parent,
        orbit,
        phase,
        rate: parent < 0 ? 0 : direction * Math.sqrt(bodies[parent].mu / orbit ** 3),
        seed: hash(seed, index + 7, 45),
        shop,
        mass: mu / 900,
        rings: kind === 'ice' && index === 4,
      };
      bodies.push(body);
      return body;
    };
    const starRadius = (128 + 18 * rng()) * Math.min(size, 1.5);
    const stellarFactor = profile === 'Ember belt' ? 1.24 : profile === 'Tidal chain' ? 0.83 : 1;
    const star = add(
      system.name,
      'star',
      starRadius,
      (2.15e6 + rng() * 0.38e6) * size ** 2 * stellarFactor,
      -1,
      0,
      0,
      1,
    );
    const pRadius = home ? 108 : 89 + 39 * rng();
    const pOrbit = (1710 + rng() * 120) * size;
    const homePhase = home ? 2.72 + rng() * 0.28 : rng() * TAU;
    const innerKind = profile === 'Ember belt' ? 'ember' : profile === 'Ice belt' ? 'ice' : 'ocean';
    const inner = add(
      home ? 'Pelagos' : nextName(),
      innerKind,
      pRadius,
      pRadius ** 2 * (8.1 + Math.min(tier, 5) * 0.65),
      0,
      pOrbit,
      homePhase,
      direction,
      home ? ['nozzle', 'array', 'struts'] : ['nozzle', 'array', innerKind === 'ember' ? 'liner' : 'scoop'],
    );
    const moonOrbit = inner.radius * (3.72 + rng() * 0.18);
    add(
      home ? 'Luma' : nextName(),
      profile === 'Ice belt' ? 'stone' : 'ochre',
      33 + rng() * 3,
      4900 + rng() * 600,
      1,
      moonOrbit,
      home ? -0.355 - rng() * 0.075 : rng() * TAU,
      rng() > 0.2 ? 1 : -1,
    );
    const hotR = 63 + 23 * rng();
    add(
      home ? 'Cinder' : nextName(),
      'ember',
      hotR,
      hotR ** 2 * (8.7 + Math.min(tier, 7) * 0.6),
      0,
      (770 + 70 * rng()) * size,
      homePhase + 2 + rng() * 1.5,
      direction,
      ['liner', 'cell'],
    );
    const outerR = 97 + 35 * rng();
    const outerKind = profile === 'Tidal chain' ? 'ocean' : 'ice';
    const outer = add(
      home ? 'Oriel' : nextName(),
      outerKind,
      outerR,
      outerR ** 2 * (7.7 + Math.min(tier, 7) * 0.7),
      0,
      (2680 + 175 * rng()) * size,
      homePhase - 1.3 - rng() * 0.9,
      direction,
      ['struts', 'cell', 'scoop'],
    );
    if (home || rng() > 0.28) {
      add(
        home ? 'Mica' : nextName(),
        'stone',
        24 + 8 * rng(),
        3400 + 900 * rng(),
        outer.index,
        outer.radius * (3.09 + rng() * 0.72),
        rng() * TAU,
        rng() < 0.35 ? -1 : 1,
      );
    }
    if (!home && (tier >= 2 || rng() > 0.5)) {
      const r = 37 + rng() * 23;
      add(
        nextName(),
        rng() > 0.5 ? 'stone' : 'ochre',
        r,
        r ** 2 * 6.3,
        0,
        (2110 + 170 * rng()) * size,
        rng() * TAU,
        -direction,
        rng() > 0.6 ? ['liner', 'array'] : [],
      );
    }
    // Each relative orbit carries its whole subtree. These weights keep the
    // system barycentre fixed while the star follows its own reflex orbit.
    const weights = bodies.map((b) => b.mu);
    for (let k = bodies.length - 1; k > 0; k--) weights[bodies[k].parent] += weights[k];
    for (const b of bodies) b.orbitWeight = weights[b.index] / weights[0];
    system.extent = outer.orbit + 530;
    system.star = star;
    this.systems.set(key, system);
    return system;
  }
  // The entries cover whole 0.9 km squares, including their corners.
  region(x, y) {
    const bx = Math.floor(x / 900),
      by = Math.floor(y / 900),
      id = bx + ':' + by;
    if (this.regions.has(id)) return this.regions.get(id);
    const cx = (bx + 0.5) * 900,
      cy = (by + 0.5) * 900;
    const i = nearestAxis(cx),
      j = nearestAxis(cy),
      result = [];
    for (let a = i - 1; a <= i + 1; a++) {
      for (let b = j - 1; b <= j + 1; b++) {
        const system = this.system(a, b);
        if (Math.hypot(cx - system.x, cy - system.y) < system.reach + 650) result.push(system);
      }
    }
    this.regions.set(id, result);
    return result;
  }
  nearestSystem(x, y) {
    const i = nearestAxis(x),
      j = nearestAxis(y);
    let best = this.system(i, j),
      d = Math.hypot(x - best.x, y - best.y);
    for (const other of this.region(x, y)) {
      const od = Math.hypot(x - other.x, y - other.y);
      if (od < d) {
        best = other;
        d = od;
      }
    }
    return best;
  }
  neighbours(s) {
    return [
      [1, 0],
      [0, -1],
      [-1, 0],
      [0, 1],
    ].map(([di, dj]) => this.system(s.i + di, s.j + dj));
  }
  prune(currentTick, active, retained = []) {
    let removed = false;
    for (const [key, s] of this.systems) {
      if ((Math.abs(s.i - active.i) > 3 || Math.abs(s.j - active.j) > 3) && !retained.includes(s)) {
        this.systems.delete(key);
        removed = true;
      } else for (const tick of s.cache.keys()) if (tick < currentTick - 2) s.cache.delete(tick);
    }
    if (removed || this.regions.size > 160) this.regions.clear();
  }
}

export function frame(system, tick) {
  const cached = system.cache.get(tick);
  if (cached) return cached;
  const data = new Float64Array(system.bodies.length * 4 + 2);
  data[0] = system.x;
  data[1] = system.y;
  let sx = 0,
    sy = 0,
    svx = 0,
    svy = 0,
    sax = 0,
    say = 0;
  for (let index = 1; index < system.bodies.length; index++) {
    const body = system.bodies[index],
      i = index * 4,
      parent = body.parent * 4;
    const angle = body.phase + tick * DT * body.rate,
      x = body.orbit * Math.cos(angle),
      y = body.orbit * Math.sin(angle);
    data[i] = data[parent] + x;
    data[i + 1] = data[parent + 1] + y;
    data[i + 2] = data[parent + 2] - y * body.rate;
    data[i + 3] = data[parent + 3] + x * body.rate;
    const weight = body.orbitWeight,
      rate = body.rate;
    sx -= weight * x;
    sy -= weight * y;
    svx += weight * y * rate;
    svy -= weight * x * rate;
    sax += weight * x * rate * rate;
    say += weight * y * rate * rate;
  }
  for (let i = 0; i < system.bodies.length * 4; i += 4) {
    data[i] += sx;
    data[i + 1] += sy;
    data[i + 2] += svx;
    data[i + 3] += svy;
  }
  data[data.length - 2] = sax;
  data[data.length - 1] = say;
  system.cache.set(tick, data);
  return data;
}
export function location(body, tick) {
  const data = frame(body.system, tick),
    i = body.index * 4;
  return { x: data[i], y: data[i + 1], vx: data[i + 2], vy: data[i + 3] };
}
export function field(world, x, y, tick) {
  let ax = 0,
    ay = 0,
    peak = -1,
    ref = null,
    nearest = null,
    altitude = Infinity;
  let localWeight = 0,
    localX = 0,
    localY = 0;
  for (const system of world.region(x, y)) {
    const distance = Math.hypot(x - system.x, y - system.y);
    if (distance >= system.reach) continue;
    const blend = clamp((system.reach - distance) / (system.reach * 0.2), 0, 1);
    const weight = blend * blend * (3 - 2 * blend);
    const data = frame(system, tick);
    for (const body of system.bodies) {
      const i = body.index * 4,
        dx = data[i] - x,
        dy = data[i + 1] - y;
      const r2 = dx * dx + dy * dy,
        r = Math.sqrt(r2);
      const gravity = (weight * body.mu) / Math.max(r2, body.radius ** 2);
      if (gravity > peak) {
        peak = gravity;
        ref = body;
      }
      const height = r - body.radius - GEAR;
      if (height < altitude) {
        altitude = height;
        nearest = body;
      }
      ax += (gravity * dx) / Math.max(1, r);
      ay += (gravity * dy) / Math.max(1, r);
      // The primary follows a prescribed orbit. In its low-orbit region use the
      // same free-fall acceleration for the ship and primary. A smooth transition
      // restores the full many-body field between worlds, including encounters.
      if (body.parent >= 0 && r < body.radius * 2.45) {
        const t = clamp((2.45 - r / body.radius) / 0.9, 0, 1);
        const share = t * t * (3 - 2 * t);
        let cx = data[data.length - 2],
          cy = data[data.length - 1];
        for (let carrier = body; carrier.parent >= 0; carrier = system.bodies[carrier.parent]) {
          const parent = carrier.parent * 4,
            k = carrier.index * 4,
            rate2 = carrier.rate ** 2;
          cx += (data[parent] - data[k]) * rate2;
          cy += (data[parent + 1] - data[k + 1]) * rate2;
        }
        localX += share * (cx + (gravity * dx) / Math.max(1, r));
        localY += share * (cy + (gravity * dy) / Math.max(1, r));
        localWeight += share;
      }
    }
  }
  if (!nearest) {
    const system = world.nearestSystem(x, y);
    for (const body of system.bodies) {
      const h = dist({ x, y }, location(body, tick)) - body.radius - GEAR;
      if (h < altitude) {
        altitude = h;
        nearest = body;
      }
    }
    ref = system.star;
  }
  if (localWeight > 0) {
    ax = mix(ax, localX / localWeight, Math.min(1, localWeight));
    ay = mix(ay, localY / localWeight, Math.min(1, localWeight));
  }
  return { ax, ay, ref, nearest, altitude: Math.max(0, altitude) };
}

// Intersect against each body's moving surface over this same integration interval.
function firstContact(world, x, y, nx, ny, tick) {
  let hit = null,
    earliest = 2;
  const initial = world.region(x, y);
  const regions = world.region(nx, ny);
  const systems = initial === regions ? initial : new Set([...initial, ...regions]);
  for (const s of systems) {
    const start = frame(s, tick),
      end = frame(s, tick + 1);
    for (const b of s.bodies) {
      const i = b.index * 4,
        rx = x - start[i],
        ry = y - start[i + 1];
      const dx = nx - end[i] - rx,
        dy = ny - end[i + 1] - ry;
      const radius = b.radius + GEAR;
      if (Math.abs(rx) > radius + Math.abs(dx) || Math.abs(ry) > radius + Math.abs(dy)) continue;
      const a = dx * dx + dy * dy,
        bdot = rx * dx + ry * dy;
      if (bdot >= 0 || a < 1e-18) continue;
      const c = rx * rx + ry * ry - radius * radius,
        disc = bdot * bdot - a * c;
      if (disc < 0) continue;
      const u = Math.max(0, (-bdot - Math.sqrt(disc)) / a);
      if (u > 1 || u >= earliest) continue;
      const hx = rx + dx * u,
        hy = ry + dy * u;
      earliest = u;
      hit = {
        body: b,
        u,
        angle: Math.atan2(hy, hx),
        x: mix(x, nx, u),
        y: mix(y, ny, u),
        bodyVx: mix(start[i + 2], end[i + 2], u),
        bodyVy: mix(start[i + 3], end[i + 3], u),
      };
    }
  }
  return hit;
}

// Reuse the end-of-step field as the next kick. Surface constraints invalidate it
// naturally because they move the contact point onto the body's next ephemeris.
export function shipField(world, p, tick) {
  const cached = p.fieldCache;
  return cached && cached.tick === tick && cached.x === p.x && cached.y === p.y
    ? cached.gravity
    : field(world, p.x, p.y, tick);
}

// Shared kick–drift–kick (velocity Verlet). The first half kick matters on takeoff:
// both the ship and its accelerating launch body start with instantaneous velocities.
export function advance(world, p, tick, thrustX = 0, thrustY = 0, gravity = null) {
  const g = gravity || shipField(world, p, tick);
  const ax = g.ax + thrustX,
    ay = g.ay + thrustY;
  const nx = p.x + (p.vx + 0.5 * ax * DT) * DT,
    ny = p.y + (p.vy + 0.5 * ay * DT) * DT;
  const end = field(world, nx, ny, tick + 1);
  const hit = firstContact(world, p.x, p.y, nx, ny, tick);
  const u = hit ? hit.u : 1;
  p.vx += u * DT * (ax + 0.5 * u * (end.ax - g.ax));
  p.vy += u * DT * (ay + 0.5 * u * (end.ay - g.ay));
  p.x = hit ? hit.x : nx;
  p.y = hit ? hit.y : ny;
  if (hit) hit.speed = Math.hypot(p.vx - hit.bodyVx, p.vy - hit.bodyVy);
  else p.fieldCache = { tick: tick + 1, x: nx, y: ny, gravity: end };
  return hit;
}
export function surfaceState(body, angle, tick) {
  const p = location(body, tick),
    radius = body.radius + GEAR;
  return { x: p.x + radius * Math.cos(angle), y: p.y + radius * Math.sin(angle), vx: p.vx, vy: p.vy };
}
