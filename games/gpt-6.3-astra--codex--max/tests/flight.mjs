// Run with Node 22+ from the project root: node tests/flight.mjs
import assert from 'node:assert/strict'
import { Game, measure, DT, RADIUS, integrate } from '../flight.js'
import { TAU } from '../universe.js'
import { forecast } from '../forecast.js'

function run(g, seconds, controls = {}) {
  for (let i = 0; i < Math.round(seconds / DT); i++) g.tick(controls)
}
function dock(g, b, angle, t) {
  g.started = true
  g.ship.tick = t
  g.world.show(b.sys, g.time)
  g.pin(b, angle)
  g.refresh()
}
let launches = 0,
  orbits = 0
for (const seed of [1, 8872782, 8424831])
  for (const depth of [0, 2, 8]) {
    const g = new Game(seed)
    const s = g.world.get(depth, 0)
    for (const b of s.bodies.slice(1)) {
      for (let k = 0; k < 16; k++) {
        const h = new Game(seed)
        const a = h.world.get(depth, 0).bodies[s.bodies.indexOf(b)]
        dock(h, a, (k * TAU) / 16, 3707 + 37 * k)
        run(h, 0.92, { burn: true })
        assert(
          !h.dead && !h.ground && measure(h.ship, a).alt > 3,
          'Takeoff from ' + a.name + ' angle ' + k,
        )
        launches++
      }
      if (b.hazard) continue
      const d = b.r + RADIUS + 25
      for (const direction of [-1, 1]) {
        dock(g, b, -Math.PI / 2, 0)
        const trial = { ...g.ship, y: b.y - d, vx: b.vx + direction * Math.sqrt(b.mu / d) }
        g.world.field(trial, 0)
        const period = TAU * Math.sqrt(d ** 3 / b.mu)
        for (let i = 0; i < (4 * period) / DT; i++) {
          integrate(g.world, trial)
          assert(
            Math.abs(Math.hypot(trial.x - b.q.x, trial.y - b.q.y) - d) < 0.12,
            'Orbit drift near ' + b.name,
          )
        }
        orbits++
      }
    }
  }
console.log(launches, 'launches from moving surfaces and', orbits, 'four-revolution orbits')
for (let seed of [42, 382017, 13]) {
  const g = new Game(seed)
  run(g, 25)
  assert.equal(g.ship.fuel, 100)
  run(g, 1.72, { burn: true })
  assert.equal(g.score, 150)
  g.tick({})
  assert.equal(g.ship.throttle, 0)
  const f = forecast(g)
  assert(f.hit)
  for (const v of f.path) {
    while (g.ship.tick < v.tick) g.tick({})
    if (!g.ground) {
      assert.equal(g.ship.x, v.x)
      assert.equal(g.ship.y, v.y)
    }
  }
  assert.equal(g.ship.tick, f.hit.tick)
  assert.equal(g.ground, f.hit.b)
  assert.equal(g.ship.hull, 100 - f.hit.damage)
  assert.equal(g.score, 350)
  g.trade('legs')
  assert.equal(g.cash, 230)
  g.trade('legs')
  assert.equal(g.cash, 440)
  g.trade('hull')
  assert.equal(g.ship.hull, 100)
  assert.equal(g.score, 350)
  g.trade('tank')
  assert.equal(g.capacity, 165)
}
console.log('Coasting matches plotted coordinates, impact time, landing damage and mission rewards')
const g = new Game(45)
run(g, 2, { burn: true })
run(g, 0.13, { left: true })
assert(g.ship.omega < 0)
run(g, 0.3)
assert(Math.abs(g.ship.omega) < 1e-6)
g.stable = false
run(g, 0.1, { right: true })
const spin = g.ship.omega
run(g, 0.6)
assert.equal(g.ship.omega, spin)
g.stable = true
run(g, 1.7, { retro: true })
assert(Math.cos(g.ship.heading - Math.atan2(g.local.vy, g.local.vx)) < -0.99)
run(g, 2, { pro: true })
assert(Math.cos(g.ship.heading - Math.atan2(g.local.vy, g.local.vx)) > 0.99)
g.ship.fuel = 0
run(g, 8)
assert(g.ship.fuel > 0)
console.log('Inertial rotation, damping, both velocity locks and emergency reserve')
const jump = new Game(6392)
run(jump, 5.1, { burn: true })
const chart = jump.world.get(0, -1)
jump.world.show(chart, jump.time)
jump.choose(jump.destination(chart.star))
run(jump, 4.2, { burn: true })
const f = forecast(jump)
for (const dot of f.path) {
  while (!jump.dead && !jump.ground && dot.tick > jump.ship.tick) jump.tick({})
  if (!jump.dead && !jump.ground) assert.equal(dot.y, jump.ship.y)
}
assert(jump.visits.size > 1)
console.log('Continuous prediction across system boundaries')

const pilot = new Game(123456)
pilot.cash = 2000
pilot.trade('pilot')
pilot.trade('shield')
assert(pilot.auto)
assert(pilot.contracts.some((m) => m.kind === 'sample'))
run(pilot, 1.8, { burn: true })
run(pilot, 31)
assert(pilot.ground)
assert.equal(pilot.ship.hull, 100)
assert(pilot.ship.fuel < 95)
pilot.trade('shield')
assert(!pilot.contracts.some((m) => m.kind === 'sample'))
pilot.trade('scoop')
pilot.trade('drive')
pilot.trade('legs')
assert(!pilot.modules.has('legs'))
assert.equal(pilot.modules.size, 3)
console.log('Descent pilot, sample contracts and module socket limits')

const orbit = new Game(701)
const other = orbit.world.get(1, 0)
dock(orbit, other.port, -1, 560)
const job = orbit.contracts.find((j) => j.kind === 'orbit')
assert(job)
orbit.choose(job)
const b = job.b,
  r = b.r + RADIUS + 38
orbit.ground = null
Object.assign(orbit.ship, { x: b.x, y: b.y - r, vx: b.vx + Math.sqrt(b.mu / r), vy: b.vy })
orbit.world.field(orbit.ship, orbit.time)
orbit.refresh()
run(orbit, 3.8)
assert.equal(orbit.score, 0)
run(orbit, 0.25)
assert.equal(orbit.score, job.pay)
console.log('Timed circular orbit mission')

const crash = new Game(159)
run(crash, 1.7, { burn: true })
run(crash, 0.83, { left: true })
run(crash, 0.5)
run(crash, 4, { burn: true })
assert(crash.dead)
assert.equal(crash.ship.hull, 0)
assert.equal(crash.score, 150)
const scorch = new Game(6)
Object.assign(scorch.ship, { x: 0, y: -810, vx: 0, vy: 0, hull: 2 })
scorch.ground = null
scorch.started = true
scorch.world.field(scorch.ship, scorch.time)
run(scorch, 1)
assert(scorch.dead && scorch.cause.includes('Radiation'))
console.log('Fatal collision and radiation')
