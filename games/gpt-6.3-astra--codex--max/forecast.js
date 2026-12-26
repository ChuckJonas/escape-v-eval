import { DT, integrate } from './flight.js'

// Sample a second copy of the ship. The integration step is never decimated,
// only the set of vertices retained for drawing. Hold onto inertial and local
// coordinates so both plots are made from exactly the same encounter.
export function forecast(game, seconds = 42) {
  const p = { ...game.ship },
    target = game.target.b,
    ref = game.primary,
    w = game.world
  const path = []
  const start = p.tick,
    steps = Math.ceil(seconds / DT)
  let hit,
    pass,
    closest = Infinity
  for (let i = 0; i <= steps; i++) {
    if (i) {
      integrate(w, p)
      p.hull -= p.dose * game.heatFactor * DT
    } else w.field(p, start * DT)
    const targetLocal = target.sys === w.at(p)
    if (!targetLocal && i % 8 === 0) w.preview(target.sys, p.tick * DT)
    if (targetLocal || i % 8 === 0) {
      const t = target.q
      const range = Math.hypot(t.x - p.x, t.y - p.y) - target.r - (target.mu ? p.radius : 0)
      if (range < closest) {
        closest = range
        pass = { tick: p.tick, x: p.x, y: p.y, tx: t.x, ty: t.y, range: Math.max(0, range) }
      }
    }
    if (p.contact && i && p.hull > 0) {
      p.heading = game.coastHeading(i)
      hit = game.contactInfo(p, p.contact)
    }
    if (i % 8 === 0 || hit || p.hull <= 0) {
      const q = ref.q
      path.push({
        tick: p.tick,
        x: p.x,
        y: p.y,
        lx: p.x - q.x,
        ly: p.y - q.y,
        local: ref.sys === w.at(p),
      })
    }
    if (hit || p.hull <= 0) break
  }
  return { path, hit, pass, ref, start, target, thrust: game.ship.throttle }
}

export class Plot {
  update(game, now) {
    const p = game.ship
    if (game.ground || game.dead) {
      this.data = null
      return null
    }
    const d = this.data
    const replot =
      !d ||
      d.ref !== game.primary ||
      d.target !== game.target.b ||
      p.tick < d.start ||
      (p.throttle ? now - this.last > 28 || p.tick - d.start > 6 : d.thrust || p.tick - d.start > 96)
    if (replot) {
      this.data = forecast(game)
      this.last = now
    }
    // RCS changes attitude but leaves the free fall curve unchanged.
    const h = this.data.hit
    if (h) {
      const angle = game.coastHeading(h.tick - p.tick)
      Object.assign(h, game.landing(h.b, h.speed, angle - h.a, h.hull))
    }
    return this.data
  }
}
