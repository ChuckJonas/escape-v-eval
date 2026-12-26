import { Universe, random, clamp, dist, angleDiff, localWeight, distance, money } from './universe.js'

export const DT = 1 / 120
export const RADIUS = 17
export const POWER = 46
const TORQUE = 8.8
export const MODULES = {
  drive: {
    name: 'Vector engine',
    icon: 'thrust',
    price: 420,
    desc: '40% more thrust and a faster spool. Same fuel flow.',
  },
  legs: {
    name: 'Shock struts',
    icon: 'land',
    price: 300,
    desc: 'Safe through 55 m/s at up to 70° of tilt. Lethal from 132 m/s.',
  },
  shield: {
    name: 'Thermal mesh',
    icon: 'shield',
    price: 360,
    desc: 'Cuts radiation by 85%. Unlocks deep sample contracts.',
  },
  pilot: {
    name: 'Descent pilot',
    icon: 'aim',
    price: 520,
    desc: 'Turns and burns for descent. Toggle in flight with Pilot or A.',
  },
  scoop: {
    name: 'Ion scoop',
    icon: 'fuel',
    price: 380,
    desc: 'Recovers 0.8% fuel per second of unpowered flight.',
  },
  tank: {
    name: 'Drop tanks',
    icon: 'tank',
    price: 220,
    desc: 'Adds 65 units of fuel capacity. Sold full.',
  },
}
export function measure(p, b) {
  const x = p.x - b.x,
    y = p.y - b.y,
    d = Math.hypot(x, y) || 1
  const vx = p.vx - b.vx,
    vy = p.vy - b.vy,
    radial = (x * vx + y * vy) / d
  return {
    alt: Math.max(0, d - b.r - (b.mu ? p.radius : 0)),
    d,
    vx,
    vy,
    speed: Math.hypot(vx, vy),
    radial,
    side: (x * vy - y * vx) / d,
    normal: Math.atan2(y, x),
    circular: Math.sqrt(b.mu / d),
  }
}

function track(b, angle) {
  return { x: b.x + Math.cos(angle) * (b.r + RADIUS), y: b.y + Math.sin(angle) * (b.r + RADIUS) }
}

// Velocity Verlet with engine acceleration held constant within each tick.
// Both the live ship and the probe used for the coast plot take this path.
export function integrate(world, p, ax = 0, ay = 0) {
  p.vx += (p.gx + ax) * DT * 0.5
  p.vy += (p.gy + ay) * DT * 0.5
  p.x += p.vx * DT
  p.y += p.vy * DT
  world.field(p, ++p.tick * DT)
  p.vx += (p.gx + ax) * DT * 0.5
  p.vy += (p.gy + ay) * DT * 0.5
}

function flightPlan(game, b, kind, pay) {
  let limit, title, detail
  switch (kind) {
    case 'chart':
      limit = 3600
      title = 'Chart ' + b.name
      detail = 'Cross within 3.6 km of the star.'
      break
    case 'land':
      limit = 0
      title = 'Land on ' + b.name
      detail = 'Touch down in one piece.'
      break
    case 'relay':
      limit = b.reach
      title = 'Fly by ' + b.name
      detail = 'Pass within ' + limit + ' m to recover its signal.'
      break
    case 'orbit':
      limit = 110
      title = 'Orbit ' + b.name
      detail = 'Stay below 110 m near circular speed for 4 s.'
      break
    case 'sample':
      limit = 75
      title = 'Sample ' + b.name
      detail = 'Dip below 75 m with thermal mesh.'
      break
    default:
      limit = b.hazard ? Math.round(b.hazard - b.r + 65) : b.type === 'Moon' ? 200 : 300
      title = 'Survey ' + b.name
      detail = 'Fly below ' + distance(limit) + ' altitude.'
  }
  const range = measure(game.ship, b).alt
  const bonus =
    kind === 'orbit' ? 355 : kind === 'land' ? 145 : kind === 'sample' ? 390 : kind === 'chart' ? 280 : 0
  pay ??=
    10 * Math.round(((90 + range * 0.033 + bonus + (b.hazard ? 90 : 0)) * (1 + 0.22 * b.sys.depth)) / 10)
  return { b, kind, title, detail, limit, pay }
}

export class Game {
  constructor(seed, notify = () => {}) {
    this.notify = notify
    this.world = new Universe(seed)
    this.rand = random(seed ^ 0x73de67)
    this.system = this.world.get(0, 0)
    this.world.show(this.system, 0)
    this.modules = new Set()
    this.visits = new Set(['0,0'])
    this.ship = {
      tick: 0,
      radius: RADIUS,
      heading: -Math.PI / 2,
      omega: 0,
      throttle: 0,
      rcs: 0,
      hull: 100,
      fuel: 100,
    }
    this.cash = 180
    this.score = 0
    this.completed = 0
    this.stable = true
    this.started = false
    this.dead = false
    this.auto = false
    this.turnDelay = 0
    this.orbitTime = 0
    this.lastBoost = 0
    this.pin(this.system.port, -Math.PI / 2)
    this.refresh()
    this.contracts = []
    this.intro = true
    this.fillBoard()
    this.target = this.contracts[0]
  }
  get time() {
    return this.ship.tick * DT
  }
  get capacity() {
    return this.modules.has('tank') ? 165 : 100
  }
  get thrust() {
    return this.modules.has('drive') ? POWER * 1.4 : POWER
  }
  get spool() {
    return this.modules.has('drive') ? 0.24 : 0.42
  }
  get safe() {
    return this.modules.has('legs') ? 55 : 36
  }
  get tilt() {
    return this.modules.has('legs') ? 70 : 46
  }
  get lethal() {
    return this.modules.has('legs') ? 132 : 100
  }
  get heatFactor() {
    return this.modules.has('shield') ? 0.15 : 1
  }
  pin(b, a) {
    this.ground = b
    this.padAngle = a
    b.outpost = a
    Object.assign(this.ship, track(b, a), {
      vx: b.vx,
      vy: b.vy,
      heading: a,
      omega: 0,
      rcs: 0,
      throttle: 0,
      dose: 0,
    })
  }
  refresh() {
    const p = this.ship,
      s = this.world.at(p)
    this.world.show(s, this.time)
    if (s !== this.system) {
      this.system = s
      this.visits.add(s.key)
      this.notify('system', s.name + ' system  ·  Ring ' + s.depth)
      // Keep the selected contract across borders and refresh local offers.
      this.contracts = this.contracts.filter((m) => m === this.target)
      this.fillBoard()
      for (const [id, other] of this.world.systems) {
        if (Math.abs(s.i - other.i) + Math.abs(s.j - other.j) > 6 && other !== this.target.b.sys)
          this.world.systems.delete(id)
      }
    }
    for (const job of this.contracts || []) {
      if (job.b.sys !== s && job.b.parent) this.world.show(job.b.sys, this.time)
    }
    if (this.target && this.target.b.sys !== s) this.world.show(this.target.b.sys, this.time)
    let high = 0,
      low = Infinity
    let closest, dominant
    const neighborhood = [s]
    if (Math.abs(s.x - p.x) > 9550 || Math.abs(s.y - p.y) > 9550) {
      for (const other of this.world.neighbors(s)) {
        if (Math.max(Math.abs(other.x - p.x), Math.abs(other.y - p.y)) > 11550) continue
        this.world.show(other, this.time)
        neighborhood.push(other)
      }
    }
    for (const region of neighborhood)
      for (const b of region.bodies) {
        const d = dist(b, p),
          g = b.mu / (d * d) / Math.max(0.01, 1 - localWeight(b, d))
        if (g > high) {
          high = g
          dominant = b
        }
        if (d - b.r < low) {
          low = d - b.r
          closest = b
        }
      }
    if (this.primary && dominant !== this.primary && !this.ground)
      this.notify('frame', 'Gravity reference  ·  ' + dominant.name)
    this.primary = dominant
    this.nearest = closest
    this.local = measure(p, dominant)
    this.near = closest === dominant ? this.local : measure(p, closest)
  }
  fillBoard() {
    const s = this.system,
      jobs = this.contracts
    const offer = (b, kind, pay) => {
      if (jobs.some((m) => m.b === b) || jobs.length >= 5) return
      const job = flightPlan(this, b, kind, pay)
      if (kind === 'land' ? this.ground === b : measure(this.ship, b).alt < job.limit + 50) return
      jobs.push(job)
    }
    if (this.intro && s.depth === 0) {
      offer(s.relay, 'relay', 150)
      offer(s.bodies[2], 'survey', 210)
      offer(s.bodies[4], 'land')
      if (!this.modules.has('shield')) offer(s.bodies[3], 'survey')
    }
    if (this.modules.has('shield')) {
      for (const b of s.bodies) if (b.heat && b !== s.star) offer(b, 'sample')
    }
    if (!jobs.some((job) => job.kind === 'orbit') && (s.depth || this.completed >= 2)) {
      const candidate = s.bodies.find(
        (b) => b.type === 'Moon' && !b.hazard && b !== this.lastJob && !jobs.some((job) => job.b === b),
      )
      if (candidate) offer(candidate, 'orbit')
    }
    const local = s.places.filter((b) => b !== s.star && b !== this.lastJob)
    // Keep a slot for an interstellar job.
    while (local.length && jobs.length < 4) {
      const b = local.splice(Math.floor(this.rand() * local.length), 1)[0]
      offer(b, b.reach ? 'relay' : this.rand() < 0.53 ? 'land' : 'survey')
    }
    if (!jobs.some((m) => m.kind === 'chart')) {
      const next = this.world.neighbors(s).filter((n) => n.depth > s.depth)
      const n = next[Math.floor(this.rand() * next.length)]
      this.world.show(n, this.time)
      offer(n.star, 'chart')
    }
  }
  choose(m) {
    if (this.target !== m) this.orbitTime = 0
    this.target = m
  }
  next() {
    this.choose(this.contracts[(this.contracts.indexOf(this.target) + 1) % this.contracts.length])
  }
  destination(b) {
    return (
      this.contracts.find((m) => m.b === b) ??
      flightPlan(this, b, b.type === 'Star' ? 'chart' : b.reach ? 'relay' : 'land', 0)
    )
  }
  checkTarget() {
    const m = this.target,
      b = m.b
    if (m.kind === 'orbit') {
      const l = measure(this.ship, b)
      const inside =
        !this.ground &&
        l.alt <= m.limit &&
        Math.abs(l.radial) < 12 &&
        Math.abs(Math.abs(l.side) - l.circular) < l.circular * 0.24
      this.orbitTime = inside ? this.orbitTime + DT : 0
      if (this.orbitTime < 4) return
    } else if (m.kind === 'land' ? this.ground !== b : measure(this.ship, b).alt > m.limit) return
    if (m.kind === 'sample' && !this.modules.has('shield')) return
    if (m.pay) {
      this.cash += m.pay
      this.score += m.pay
      this.completed++
      this.notify('complete', m.title + '   +' + money(m.pay) + ' CR')
    } else this.notify('complete', b.name + ' reached')
    this.intro = false
    this.lastJob = b
    this.contracts = this.contracts.filter((j) => j.b !== b)
    if (b === this.system.relay && this.system.depth === 0 && this.completed === 1) {
      this.contracts.unshift(flightPlan(this, this.system.port, 'land', 200))
    }
    this.fillBoard()
    this.next()
  }
  // Unlocked contracts are drawn from nearby, irradiated worlds.
  trade(id) {
    if (!this.ground || this.dead) return
    const p = this.ship
    if (id === 'fuel' || id === 'hull') {
      const rate = id === 'fuel' ? 1 : 2,
        cap = id === 'fuel' ? this.capacity : 100
      const units = Math.min(Math.floor(this.cash / rate), Math.ceil(cap - p[id]))
      if (units <= 0) return
      p[id] = Math.min(cap, p[id] + units)
      this.cash -= units * rate
    } else {
      const mod = MODULES[id]
      if (!mod) return
      if (this.modules.has(id)) {
        this.modules.delete(id)
        this.cash += Math.floor(mod.price * 0.7)
        if (id === 'tank') p.fuel = Math.min(p.fuel, this.capacity)
        if (id === 'pilot') this.auto = false
      } else {
        if (this.cash < mod.price || this.modules.size >= 3 || !this.ground.shop) return
        this.modules.add(id)
        this.cash -= mod.price
        if (id === 'tank') p.fuel += 65
        if (id === 'pilot') this.auto = true
      }
      if (id === 'shield') {
        const active = this.target
        this.contracts = this.contracts.filter((m) => m === active && m.kind !== 'sample')
        this.fillBoard()
        if (active.kind === 'sample') this.next()
      }
    }
    this.notify('trade', 'Service complete')
  }
  contactInfo(p, b) {
    const q = b.q
    const a = Math.atan2(p.y - q.y, p.x - q.x)
    const speed = Math.hypot(p.vx - q.vx, p.vy - q.vy)
    return {
      a,
      speed,
      b,
      x: p.x,
      y: p.y,
      tick: p.tick,
      hull: p.hull,
      ...this.landing(b, speed, p.heading - a, p.hull),
    }
  }
  landing(b, speed, angle, hull) {
    const tilt = (Math.abs(angleDiff(angle, 0)) * 180) / Math.PI
    const safe = speed <= this.safe && tilt <= this.tilt
    const damage = safe
      ? 0
      : Math.ceil(6 + Math.max(0, speed - this.safe) * 1.18 + Math.max(0, tilt - this.tilt) * 0.24)
    const fatal = speed >= this.lethal || b.type === 'Star' || hull <= damage
    return { tilt, damage, fatal, level: fatal ? 'FATAL' : safe ? 'SAFE' : 'RISKY' }
  }
  coastHeading(ticks) {
    // Integrate only until the stabilizer finishes damping the current spin.
    const p = this.ship
    if (!this.stable) return p.heading + p.omega * ticks * DT
    let a = p.heading,
      v = p.omega
    for (let i = 1; i <= ticks && Math.abs(v) > 1e-9; i++) {
      if (i * DT >= this.turnDelay) v += clamp(-v, -TORQUE * DT, TORQUE * DT)
      a += v * DT
    }
    return a
  }
  lose(why) {
    this.ship.hull = 0
    this.ship.throttle = 0
    this.dead = true
    this.cause = why
    this.notify('lost', why)
  }
  // Damped slew controller. The torque limit is the same for manual and
  // automatic attitude changes. No angular velocity is discarded on release.
  turn(input, aim) {
    const p = this.ship,
      torque = TORQUE
    const dir = +!!input.right - +!!input.left
    let a = 0
    this.turnDelay -= DT
    if (aim != null) {
      const error = angleDiff(aim, p.heading)
      const goal =
        Math.sign(error) *
        Math.min(3.65, Math.sqrt(2 * torque * Math.abs(error)) * 0.92, 10 * Math.abs(error))
      a = clamp((goal - p.omega) / DT, -torque, torque)
      this.turnDelay = 0
    } else if (dir) {
      a = dir * torque
      this.turnDelay = 0.055
    } else if (this.stable && this.turnDelay <= 0) a = clamp(-p.omega / DT, -torque, torque)
    const omega = clamp(p.omega + a * DT, -3.65, 3.65)
    p.rcs = (omega - p.omega) / DT / torque
    p.omega = omega
    p.heading += omega * DT
  }
  tick(input) {
    if (this.dead) return
    const p = this.ship
    if (!this.started) {
      if (!input.burn && !input.warp) return
      this.started = true
    }
    let burn = input.burn
    const l = this.local
    let aim = null
    this.assisting = false
    if (!this.ground) {
      if ((input.pro || input.retro) && l.speed > 0.2)
        aim = Math.atan2(l.vy, l.vx) + (input.retro ? Math.PI : 0)
      else if (
        this.auto &&
        !burn &&
        !input.left &&
        !input.right &&
        l.radial < -6 &&
        l.alt < 1400 &&
        this.primary.type !== 'Star'
      ) {
        const g = this.primary.mu / (l.d * l.d)
        const braking = (l.speed * l.speed) / (2 * Math.max(2, this.thrust - g))
        if (l.alt < Math.max(240, braking + 1.85 * l.speed)) {
          this.assisting = true
          aim = l.speed > this.safe * 0.66 ? Math.atan2(-l.vy, -l.vx) : l.normal
          burn =
            Math.abs(angleDiff(aim, p.heading)) < 0.37 &&
            l.speed > this.safe * 0.64 &&
            l.alt < braking + l.speed * 0.6 + 32
        }
      }
      this.turn(input, aim)
    }
    p.throttle = burn && p.fuel > 0 ? Math.min(1, p.throttle + DT / this.spool, p.fuel / (DT * 2.5)) : 0
    p.fuel = Math.max(0, p.fuel - p.throttle * DT * 2.5)
    if (p.throttle) this.lastBoost = p.tick
    if (!p.throttle) {
      if (!this.ground && this.modules.has('scoop')) p.fuel = Math.min(this.capacity, p.fuel + DT * 0.8)
      else if (p.fuel < 6 && p.tick - this.lastBoost > 4 / DT) p.fuel = Math.min(6, p.fuel + DT * 0.45)
    }
    const power = this.thrust * p.throttle
    const ax = power * Math.cos(p.heading),
      ay = power * Math.sin(p.heading)
    if (this.ground) {
      const b = this.ground
      // The pad supplies the normal force until thrust beats the relative
      // surface acceleration, including the acceleration of the pad itself.
      this.world.field(p, this.time)
      const x = Math.cos(this.padAngle),
        y = Math.sin(this.padAngle)
      const bx = b.vx,
        by = b.vy
      this.world.show(b.sys, this.time + DT)
      const net = (p.gx + ax - (b.vx - bx) / DT) * x + (p.gy + ay - (b.vy - by) / DT) * y
      if (!burn || net < 0.1) {
        ++p.tick
        Object.assign(p, track(b, this.padAngle), { vx: b.vx, vy: b.vy, dose: 0 })
        this.refresh()
        this.checkTarget()
        return
      }
      this.ground = null
      this.notify('launch', b.name)
    }
    integrate(this.world, p, ax, ay)
    p.hull -= p.dose * this.heatFactor * DT
    if (p.hull <= 0) {
      this.lose('Radiation near ' + p.source.name)
      return
    }
    this.refresh()
    if (p.contact) {
      const hit = this.contactInfo(p, p.contact)
      if (hit.fatal) {
        this.lose(hit.b.name + ' impact at ' + Math.round(hit.speed) + ' m/s')
        return
      }
      p.hull -= hit.damage
      this.pin(hit.b, hit.a)
      this.refresh()
      this.notify(
        'land',
        hit.damage ? 'Rough landing   −' + hit.damage + ' hull' : 'Touchdown  ·  ' + hit.b.name,
      )
    }
    this.checkTarget()
  }
}
