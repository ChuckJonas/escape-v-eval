// Positions are in metres. Positive y points down. Orbits are analytical, so a
// forecast can sample the ephemeris without advancing the live system.
export const TAU = Math.PI * 2
export const CELL = 21200
export function localWeight(b, r) {
  if (!b.parent) return 0
  const t = clamp((r - b.r * 1.22 - 42) / (b.r * 0.44 + 56), 0, 1)
  return 1 - t * t * (3 - 2 * t)
}
export const clamp = (n, min, max) => Math.max(min, Math.min(n, max))
export const angleDiff = (a, b) => Math.atan2(Math.sin(a - b), Math.cos(a - b))
export const dist = (a, b) => Math.hypot(a.x - b.x, a.y - b.y)
export const distance = (n) =>
  n < 1000 ? Math.round(Math.max(0, n)) + ' m' : (n / 1000).toFixed(n < 10000 ? 2 : 1) + ' km'
export const money = (n) => n.toLocaleString('en-US')
export const mass = (b) => (b.mu / 1e6).toFixed(b.mu < 1e5 ? 3 : 2) + ' M'
export const sector = (v) => Math.floor(v / CELL + 0.5)

export function random(seed) {
  return () => {
    seed |= 0
    seed = (seed + 0x6d2b79f5) | 0
    let t = Math.imul(seed ^ (seed >>> 15), 1 | seed)
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296
  }
}
const roots = [
  'Ar',
  'Vyr',
  'Lun',
  'Hel',
  'Lum',
  'Per',
  'Cyr',
  'Zet',
  'Kel',
  'Lan',
  'Hyd',
  'Eri',
  'Ry',
  'Nex',
  'Sol',
  'Or',
  'Rin',
  'Thal',
  'Oph',
  'Umb',
  'Cy',
  'Mer',
  'Ae',
  'Val',
  'Re',
  'Tau',
  'Nor',
  'Cors',
]
const ends = [
  'a',
  'os',
  'ea',
  'is',
  'on',
  'ion',
  'iri',
  'ora',
  'as',
  'en',
  'ix',
  'ara',
  'es',
  'ea',
  'ia',
  'in',
  'us',
  'um',
  'ai',
  'eo',
]
const radios = [
  'Faro',
  'Hush',
  'Omen',
  'Kite',
  'Pico',
  'Tern',
  'Pulse',
  'Lark',
  'Neon',
  'Blue',
  'Lumen',
  'Six',
  'Rook',
  'Flint',
  'Rift',
  'Crux',
]

function createSystem(seed, i, j) {
  const key = i + ',' + j
  const sysSeed = seed ^ Math.imul(i, 73856093) ^ Math.imul(j, 19349663) ^ Math.imul(i - j, 83492791)
  const rand = random(sysSeed)
  const pick = (a) => a[Math.floor(rand() * a.length)]
  const used = new Set()
  function name() {
    let n
    do n = pick(roots) + pick(ends)
    while (used.has(n))
    used.add(n)
    return n
  }
  const depth = Math.max(Math.abs(i), Math.abs(j))
  const home = !depth,
    difficulty = Math.min(6, depth)
  const sys = {
    i,
    j,
    key,
    depth,
    x: i * CELL,
    y: j * CELL,
    seed: sysSeed,
    bodies: [],
    places: [],
    name: home ? 'Helion' : name(),
  }
  function add(n, type, parent, orbit, phase, r, g, art, opts = {}) {
    const rate = parent ? Math.sqrt(parent.mu / orbit ** 3) * (opts.reverse ? -1 : 1) : 0
    const b = {
      sys,
      id: key + '/' + sys.places.length,
      name: n,
      type,
      parent,
      orbit,
      phase,
      rate,
      r,
      mu: g * r * r,
      art,
      seed: (rand() * 1e9) | 0,
      shop: type === 'Planet',
      ...opts,
    }
    sys.places.push(b)
    if (b.mu) sys.bodies.push(b)
    return b
  }
  const starR = home ? 480 : 400 + rand() * 145
  const star = add(
    sys.name,
    'Star',
    null,
    0,
    0,
    starR,
    (home ? 248 : 220 + rand() * 72) * (1 + 0.058 * difficulty),
    'star',
    {
      hazard: starR * (2.45 + 0.13 * difficulty),
      heat: 15 + difficulty * 2,
      tint: home ? 'star' : pick(['star', 'blueSun', 'pinkSun', 'ivorySun']),
    },
  )
  sys.star = star
  const homePhase = -Math.PI / 2 + (rand() - 0.5) * 0.72
  const planet = add(
    home ? 'Selene' : name(),
    'Planet',
    star,
    home ? 4250 : 4180 + rand() * 140,
    home ? homePhase : rand() * TAU,
    home ? 600 : 393 + rand() * 215,
    home ? 10.4 : 8 + rand() * 5 + difficulty * 0.85,
    home ? 'slate' : pick(['slate', 'ocean', 'cloud']),
    { shop: true, hub: true },
  )
  sys.port = planet
  // Echo crosses the launch meridian 2.18 seconds into the first burn.
  const track = planet.r + 112
  const relayAngle = -Math.PI / 2 + 2.18 * Math.sqrt(planet.mu / track ** 3)
  sys.relay = add(
    home ? 'Echo Relay' : pick(radios) + ' Relay',
    'Relay',
    planet,
    track,
    home ? relayAngle : rand() * TAU,
    0,
    0,
    'relay',
    { reverse: true, reach: 80 },
  )
  add(
    home ? 'Pico' : name(),
    'Moon',
    planet,
    1190 + rand() * 70,
    home ? -0.46 + rand() * 0.5 : rand() * TAU,
    93 + rand() * 36,
    3.8 + rand() * 2,
    'ice',
    { reverse: !home && rand() < 0.5 },
  )
  const inner = add(
    home ? 'Pyra' : name(),
    'Planet',
    star,
    1840 + rand() * 180,
    rand() * TAU,
    263 + rand() * 57,
    10 + rand() * 3 + difficulty * 1.6,
    'ember',
    { shop: rand() < 0.5 },
  )
  inner.hazard = inner.r * (1.5 + difficulty * 0.13)
  inner.heat = 3.8 + difficulty * 1.1
  const outer = add(
    home ? 'Oris' : name(),
    'Planet',
    star,
    7660 + rand() * 140,
    home ? homePhase - 1.08 + rand() * 0.55 : rand() * TAU,
    452 + rand() * 108,
    13 + rand() * 2 + difficulty,
    home ? 'ocean' : pick(['amber', 'ocean', 'amethyst']),
    { rings: true, shop: true, reverse: !home && rand() < 0.25 },
  )
  add(
    home ? 'Vale' : name(),
    'Moon',
    outer,
    985 + rand() * 34,
    rand() * TAU,
    123 + rand() * 44,
    4 + rand() * 1.6,
    'sand',
    { reverse: rand() < 0.45, shop: rand() > 0.6 },
  )
  if (depth) {
    const arc = add(
      pick(radios) + ' Array',
      'Relay',
      outer,
      outer.r + 150,
      rand() * TAU,
      0,
      0,
      'relay',
      { reach: 66, reverse: true },
    )
    if (rand() < 0.6) arc.phase += Math.PI
    const cold = add(
      name(),
      'Moon',
      outer,
      1550,
      rand() * TAU,
      95 + rand() * 20,
      4 + rand() * 1.8,
      'amethyst',
      { reverse: true },
    )
    if (depth > 1 || rand() < 0.6) {
      cold.hazard = cold.r * (1.75 + difficulty * 0.2)
      cold.heat = 5 + difficulty
    }
    if (depth > 1) {
      const toxic = rand() > 0.5 ? planet : outer
      toxic.hazard = toxic.r * (1.35 + 0.07 * difficulty)
      toxic.heat = 3.5 + difficulty * 1.4
    }
  }
  return sys
}

// A parent always precedes its satellites. 'q' is separate scratch storage
// used by the integrator so the UI sees only current positions.
function sample(sys, t, scratch) {
  for (const b of sys.places) {
    const dst = scratch ? (b.q ??= {}) : b
    if (!b.parent) {
      dst.x = sys.x
      dst.y = sys.y
      dst.vx = dst.vy = dst.ax = dst.ay = 0
    } else {
      const p = scratch ? b.parent.q : b.parent
      const a = b.phase + t * b.rate,
        x = b.orbit * Math.cos(a),
        y = b.orbit * Math.sin(a)
      dst.x = p.x + x
      dst.y = p.y + y
      dst.vx = p.vx - y * b.rate
      dst.vy = p.vy + x * b.rate
      dst.ax = p.ax - x * b.rate * b.rate
      dst.ay = p.ay - y * b.rate * b.rate
    }
  }
}

export class Universe {
  constructor(seed) {
    this.seed = seed
    this.systems = new Map()
  }
  get(i, j) {
    const k = i + ',' + j
    if (!this.systems.has(k)) this.systems.set(k, createSystem(this.seed, i, j))
    return this.systems.get(k)
  }
  at(p) {
    return this.get(sector(p.x), sector(p.y))
  }
  neighbors(s) {
    return [
      [0, -1],
      [1, 0],
      [0, 1],
      [-1, 0],
    ].map(([i, j]) => this.get(s.i + i, s.j + j))
  }
  show(sys, t) {
    sample(sys, t, false)
  }
  preview(sys, t) {
    sample(sys, t, true)
  }
  // Gravity fades only at interstellar distances from a system's center.
  // Both neighbouring fields are evaluated in the overlap at cell boundaries.
  field(p, t) {
    const s = this.at(p)
    p.gx = p.gy = 0
    p.localX = p.localY = p.localW = 0
    p.contact = null
    p.dose = 0
    p.source = null
    const di = Math.sign(p.x - s.x),
      dj = Math.sign(p.y - s.y)
    const x = Math.abs(p.x - s.x) > 9650,
      y = Math.abs(p.y - s.y) > 9650
    this.pull(s, p, t)
    if (x) this.pull(this.get(s.i + di, s.j), p, t)
    if (y) this.pull(this.get(s.i, s.j + dj), p, t)
    if (x && y) this.pull(this.get(s.i + di, s.j + dj), p, t)
    if (p.localW > 0) {
      const mix = Math.min(1, p.localW)
      p.gx = p.gx * (1 - mix) + (p.localX * mix) / p.localW
      p.gy = p.gy * (1 - mix) + (p.localY * mix) / p.localW
    }
  }
  pull(s, p, t) {
    const d = Math.max(Math.abs(s.x - p.x), Math.abs(s.y - p.y))
    const f = clamp((11550 - d) / 1900, 0, 1),
      weight = f * f * (3 - 2 * f)
    sample(s, t, true)
    for (const b of s.bodies) {
      const dx = b.q.x - p.x,
        dy = b.q.y - p.y,
        r2 = dx * dx + dy * dy,
        r = Math.sqrt(r2)
      const a = (weight * b.mu) / (r2 * r)
      p.gx += a * dx
      p.gy += a * dy
      // At low altitude a fixed-orbit primary must carry its satellites
      // with it. Blend the tidal acceleration back in with a smoothstep.
      const band = b.r * 0.44 + 56
      if (b.parent && r < b.r * 1.22 + 42 + band) {
        const m = localWeight(b, r) * weight
        if (b.type === 'Moon') {
          p.localX *= 1 - m
          p.localY *= 1 - m
          p.localW *= 1 - m
        }
        p.localX += m * (b.q.ax + a * dx)
        p.localY += m * (b.q.ay + a * dy)
        p.localW += m
      }
      if (r <= b.r + p.radius) p.contact = b
      if (r < b.hazard) {
        p.dose += b.heat * (0.28 + (0.72 * (b.hazard - r)) / (b.hazard - b.r))
        p.source = b
      }
    }
  }
}
