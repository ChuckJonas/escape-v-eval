'use strict'
const dt = 1 / 120,
  tau = 2 * Math.PI,
  { sin, cos, hypot, atan2, sqrt, abs, random } = Math
const clamp = (x, a, b) => Math.max(a, Math.min(b, x)),
  angle = (x) => atan2(sin(x), cos(x))
const dist = (a, b) => hypot(a.x - b.x, a.y - b.y)
let surveyed,
  bodies,
  ship,
  tick,
  frames,
  sector,
  goal,
  jobs,
  credits,
  score,
  gear,
  stable,
  pilot,
  dead,
  manual,
  keys = {},
  trail = [],
  firstLaunch
function saved(key, fallback = '') {
  try {
    return localStorage.getItem(key) ?? fallback
  } catch {
    return fallback
  }
}
function save(key, value) {
  try {
    localStorage.setItem(key, value)
  } catch {
    /* Private storage can be disabled. */
  }
}
let best = Number(saved('escapeBest')) || 0
const kit = [
  ['Vector engine', 230, '+39% thrust'],
  ['Drop tanks', 160, '+70 fuel capacity, supplied full'],
  ['Shock struts', 180, '+14 m/s touchdown tolerance'],
  ['Ceramic skin', 260, '80% less heat and radiation'],
  ['Deep scanner', 300, 'Unlock stellar corona surveys'],
  ['Ion scoop', 390, 'Collect 0.85 fuel/s while coasting'],
]
const tank = () => (gear[1] ? 170 : 100),
  thrust = () => (gear[0] ? 39 : 28)
function start() {
  sector = 1
  credits = 90
  score = 0
  gear = []
  dead = ''
  stable = true
  firstLaunch = true
  ship = { fuel: 100, hull: 100 }
  system()
}
function system() {
  surveyed = false
  tick = 0
  frames = new Map()
  manual = 0
  pilot = false
  bodies = []
  function add(name, r, g, color, parent = -1, d = 0, a = 0, dir = 1, type = 'planet') {
    let id = bodies.length
    bodies.push({
      id,
      name,
      r,
      mu: r * r * g,
      color,
      parent,
      d,
      a,
      n: parent < 0 ? 0 : dir * sqrt(bodies[parent].mu / d ** 3),
      type,
      seed: random() * 999,
      stock: id === 1 ? [0, 1, 2] : id === 3 ? [2, 3, 4, 5] : id === 5 ? [0, 3, 5] : [],
    })
  }
  let k = Math.min(2.3, 1 + 0.09 * (sector - 1)),
    phase = random() * tau
  add(
    sector === 1 ? 'Helion' : 'Sol ' + sector,
    72,
    290 * k,
    ['#ffb45f', '#ff8564', '#96d9ff'][(sector - 1) % 3],
    -1,
    0,
    0,
    1,
    'star',
  )
  add(
    sector === 1 ? 'Haven' : 'Port ' + sector,
    100,
    10,
    '#45caba',
    0,
    (sector === 1 ? 970 : 875 + random() * 210) * k,
    phase,
  )
  add(
    ['Saffron', 'Cinder', 'Ember'][Math.floor(random() * 3)],
    21,
    5,
    '#ff9f69',
    1,
    180,
    -1.35 - random() * 0.04,
    -1,
    'ring',
  )
  add(
    'Vesper',
    48 + random() * 14,
    9 * k,
    '#a89afa',
    0,
    (sector === 1 ? 450 : 390 + random() * 80) * k,
    phase + 1 + random() * 4,
    -1,
    'hot',
  )
  add('Pip', 14, 3, '#c2cbf9', 3, 132, random() * tau)
  add(
    'Borealis',
    75 + random() * 22,
    11 * k,
    '#6fb4ff',
    0,
    (sector === 1 ? 1630 : 1470 + random() * 165) * k,
    phase + random() * tau,
    1,
    'relay',
  )
  add('Rime', 24, 5, '#a4e7fc', 5, 202, random() * tau)
  for (let j = 1; j < Math.min(sector, 6); j++)
    add(
      ['Nyx', 'Kite', 'Morrow', 'Ash', 'Echo'][j - 1],
      28 + random() * 50,
      8 + random() * 10,
      ['#f78796', '#99edba'][j % 2],
      0,
      (1630 + j * 370) * k,
      random() * tau,
      j % 2 ? 1 : -1,
      'hot',
    )
  trail = []
  released = 0
  let b = at(0)[1]
  Object.assign(ship, {
    x: b.x,
    y: b.y - b.r - 4,
    vx: b.vx,
    vy: b.vy,
    a: -tau / 4,
    w: 0,
    p: 0,
    rc: 0,
    land: 1,
    normal: -tau / 4,
  })
  jobs = [job(2, 'Scan'), job(3, 'Deliver'), job(5, 'Dock')]
  goal = jobs[0]
}
function job(id, kind) {
  let b = bodies[id],
    range = kind === 'Scan' ? 48 : kind === 'Survey' ? 105 : 0
  let distanceBonus = 1 + Math.min(1, dist(ship, at(tick)[id]) / 3600)
  return {
    id,
    kind,
    range,
    held: 0,
    pay:
      kind === 'Visit'
        ? 0
        : Math.round(
            distanceBonus *
              (kind === 'Orbit' ? 410 : range ? 120 : 235) *
              (1 + 0.35 * (sector - 1)) *
              (b.type === 'hot' ? 1.6 : id === 0 ? 4 : id === 5 ? 1.45 : b.r < 20 ? 1.35 : 1),
          ),
  }
}
// Cache absolute states by integer simulation tick. Parents precede their satellites.
function at(t) {
  if (frames.has(t)) return frames.get(t)
  let f = []
  for (let b of bodies) {
    let p = f[b.parent],
      a = b.a + b.n * t * dt,
      x = b.d * cos(a),
      y = b.d * sin(a)
    f.push({
      ...b,
      x: x + (p?.x || 0),
      y: y + (p?.y || 0),
      vx: (p?.vx || 0) - y * b.n,
      vy: (p?.vy || 0) + x * b.n,
    })
  }
  frames.set(t, f)
  return f
}
function altitude(s, b) {
  return dist(s, b) - b.r - 4
}
function relative(s, b) {
  let x = s.x - b.x,
    y = s.y - b.y,
    d = hypot(x, y),
    u = s.vx - b.vx,
    v = s.vy - b.vy
  return {
    speed: hypot(u, v),
    rad: (x * u + y * v) / d,
    side: (x * v - y * u) / d,
    a: atan2(y, x),
    dir: atan2(v, u),
  }
}
function nearest(s, f, gravity = false) {
  let val = Infinity,
    out
  for (let b of f) {
    let d = gravity ? dist(s, b) ** 2 / b.mu : altitude(s, b)
    if (d < val) {
      val = d
      out = b
    }
  }
  return out
}
function gravity(s, f) {
  let x = 0,
    y = 0
  for (let b of f) {
    let dx = b.x - s.x,
      dy = b.y - s.y,
      k = b.mu / (dx * dx + dy * dy) ** 1.5
    x += dx * k
    y += dy * k
  }
  return { x, y }
}
// Velocity Verlet, identical for the preview and live flight.
function drift(s, t, ax = 0, ay = 0) {
  let g = gravity(s, at(t)),
    f = at(t + 1)
  s.vx += ((g.x + ax) * dt) / 2
  s.vy += ((g.y + ay) * dt) / 2
  s.x += s.vx * dt
  s.y += s.vy * dt
  g = gravity(s, f)
  s.vx += ((g.x + ax) * dt) / 2
  s.vy += ((g.y + ay) * dt) / 2
  for (let b of f) if ((s.x - b.x) ** 2 + (s.y - b.y) ** 2 <= (b.r + 4) ** 2) return b
}
function grade(s, b) {
  let r = relative(s, b),
    speed = r.speed,
    tilt = abs(angle(s.a - r.a))
  let excess = speed - 23 - (gear[2] ? 14 : 0) + Math.max(0, tilt - 1) * 6
  let damage = b.id === 0 ? 100 : Math.max(0, excess * 3)
  return { speed, damage, label: damage >= s.hull ? 'FATAL' : damage ? 'ROUGH' : 'SAFE' }
}
function predict() {
  trail = []
  if (ship.land != null) return
  let s = { ...ship },
    min = Infinity,
    delay = released
  for (let i = 1; i <= 1440; i++) {
    let b = drift(s, tick + i - 1),
      f = at(tick + i),
      target = f[goal.id],
      d = altitude(s, target)
    if (stable && (delay -= dt) <= 0) s.w -= clamp(s.w, -10 * dt, 10 * dt)
    s.a += s.w * dt
    if ((tick + i) % 6 === 0 || b)
      trail.push({ x: s.x, y: s.y, f, t: i * dt, mark: (tick + i) % 120 === 0 })
    if (d < min) {
      min = d
      trail.pass = { x: s.x, y: s.y, target, d, t: i * dt }
    }
    s.hull -= dt * hazard(s, at(tick + i - 1))
    if (!b && (s.hull <= 0 || hypot(s.x, s.y) > limit() * 2.5)) {
      trail.loss = { x: s.x, y: s.y, t: i * dt }
      break
    }
    if (b) {
      trail.hit = { ...grade(s, b), b, t: i * dt, x: s.x, y: s.y }
      break
    }
  }
}
function select(g) {
  goal.held = 0
  goal = g
  pilot = false
  trail = []
}
function cycle() {
  select(jobs[(jobs.indexOf(goal) + 1) % jobs.length])
}
function complete() {
  let b = at(tick)[goal.id]
  if (goal.kind === 'Orbit') {
    let r = relative(ship, b),
      h = altitude(ship, b),
      circular = sqrt(b.mu / dist(ship, b))
    let ok =
      ship.land == null &&
      h <= 65 &&
      abs(r.rad) < 8 &&
      abs(abs(r.side) - circular) < circular * 0.25
    goal.held = ok ? goal.held + dt : 0
    if (goal.held < 3) return
  } else if (
    goal.range ? ship.land != null || altitude(ship, b) > goal.range : ship.land !== goal.id
  )
    return
  if (goal.pay) {
    if (!goal.id) surveyed = true
    score += goal.pay
    credits += goal.pay
    best = Math.max(best, score)
    save('escapeBest', best)
    say(goal.kind + ' complete  +' + goal.pay + ' cr')
    tone(830)
    if (jobs.includes(goal)) jobs.splice(jobs.indexOf(goal), 1)
    let choices = bodies
      .slice(1)
      .filter((x) => x.id !== goal.id && !jobs.some((j) => j.id === x.id))
    let id = choices[Math.floor(random() * choices.length)].id
    let kind = random() < 0.4 ? 'Scan' : 'Deliver'
    if (!jobs.some((j) => j.kind === 'Orbit') && bodies[id].r >= 40 && random() < 0.45)
      kind = 'Orbit'
    if (jobs.length < 3) jobs.push(job(id, kind))
  }
  select(jobs[0])
}
let released = 0
function step() {
  let s = ship,
    f = at(tick),
    near = nearest(s, f, true),
    rel = relative(s, near)
  let turn = +!!keys.ArrowRight - !!keys.ArrowLeft,
    aim = null,
    burn = keys.Space ? 1 : 0
  if (turn || burn || keys.ArrowUp || keys.ArrowDown) pilot = false
  if (keys.ArrowUp || keys.ArrowDown) aim = rel.dir + (keys.ArrowDown ? Math.PI : 0)
  // Short-range landing aid drives the same torque and throttle as manual input.
  if (pilot) {
    let b = f[goal.id],
      r = relative(s, b),
      h = altitude(s, b),
      g = gravity(s, f)
    let speed = clamp(h * 0.8 + 3, 3, Math.min(85, sqrt(20 * Math.max(1, h))))
    let ax = (b.vx - s.vx - speed * cos(r.a)) * 1.9 - g.x,
      ay = (b.vy - s.vy - speed * sin(r.a)) * 1.9 - g.y
    if (s.land != null || !s.fuel || !b.id) pilot = false
    else {
      aim = atan2(ay, ax)
      burn = abs(angle(aim - s.a)) < 0.35 ? Math.min(1, hypot(ax, ay) / thrust()) : 0
    }
  }
  let old = s.w
  if (aim != null) {
    let e = angle(aim - s.a)
    s.w += clamp(
      Math.sign(e) * Math.min(4, sqrt(17 * abs(e)), 14 * abs(e)) - s.w,
      -10 * dt,
      10 * dt,
    )
  } else if (turn) {
    released = 0.065
    s.w = clamp(s.w + turn * 10 * dt, -4, 4)
  } else if (stable && (released -= dt) <= 0) s.w -= clamp(s.w, -10 * dt, 10 * dt)
  s.rc = (s.w - old) / dt / 10
  s.a = angle(s.a + s.w * dt)
  s.p = s.fuel > 0 ? Math.min(burn, s.p + dt * 2.6) : 0
  s.fuel = clamp(s.fuel - dt * (s.p * 3.4 || (gear[5] ? -0.85 : 0)), 0, tank())
  let landed = s.land != null
  if (landed) {
    let b = at(tick + 1)[s.land]
    s.x = b.x + (b.r + 4) * cos(s.normal)
    s.y = b.y + (b.r + 4) * sin(s.normal)
    s.vx = b.vx
    s.vy = b.vy
    let g = gravity(s, at(tick + 1))
    // Test separation in the accelerating frame of the pad.
    g.x -= (b.vx - f[s.land].vx) / dt
    g.y -= (b.vy - f[s.land].vy) / dt
    if (
      s.p > 0 &&
      cos(s.a - s.normal) * s.p * thrust() + g.x * cos(s.normal) + g.y * sin(s.normal) > 0.5
    ) {
      s.land = null
      firstLaunch = false
    }
  } else {
    let b = drift(s, tick, cos(s.a) * s.p * thrust(), sin(s.a) * s.p * thrust())
    if (b) {
      let hit = grade(s, b)
      s.hull -= hit.damage
      if (s.hull <= 0) dead = 'Impact on ' + b.name + ' at ' + hit.speed.toFixed(1) + ' m/s'
      else {
        s.land = b.id
        s.normal = relative(s, b).a
        s.x = b.x + cos(s.normal) * (b.r + 4)
        s.y = b.y + sin(s.normal) * (b.r + 4)
        s.a = s.normal
        s.w = s.rc = s.p = 0
        s.vx = b.vx
        s.vy = b.vy
        pilot = false
        manual = 0
        keys.Space = false
        trail = []
        say(hit.label + ' landing • ' + b.name)
        tone(390)
      }
    }
    let rate = hazard(s, f)
    s.hull -= dt * rate
    if (!dead && s.hull <= 0) dead = 'Thermal failure'
    if (!dead && dist(s, f[0]) > limit() * 2.5) dead = 'Lost beyond the signal boundary'
  }
  frames.delete(tick++)
  if (!dead) complete()
}
function limit() {
  return bodies[bodies.length > 7 ? bodies.length - 1 : 5].d + 400
}
function hazard(s, f) {
  let rate = 0
  for (let b of f)
    if (!b.id || b.type === 'hot')
      rate += Math.max(0, 1 - altitude(s, b) / (b.id ? 54 : 170)) * (b.id ? 7 : 38)
  return rate * (gear[3] ? 0.2 : 1)
}
