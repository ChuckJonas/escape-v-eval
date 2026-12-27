// Run from the project root with node tests/physics.cjs.
const fs = require('node:fs')
const vm = require('node:vm')
const assert = require('node:assert/strict')
let state = 123
const math = Object.create(Math)
math.random = () => (state = (Math.imul(state, 1664525) + 1013904223) >>> 0) / 2 ** 32
vm.runInNewContext(fs.readFileSync('physics.js', 'utf8') + '\n(' + checks.toString() + ')()', {
  Math: math,
  localStorage: {},
  tone() {},
  say() {},
  console,
  assert,
})
function checks() {
  let count = 0
  for (let n of [1, 3, 9, 16]) {
    start()
    sector = n
    system()
    for (let b of bodies.slice(1)) {
      for (let i = 0; i < 32; i++) {
        let a = (i * tau) / 32
        Object.assign(ship, { a, normal: a, land: b.id, fuel: 100, hull: 100, p: 0, w: 0 })
        keys.Space = true
        for (let j = 0; j < 100; j++) step()
        assert(!dead && ship.land === null && keys.Space, b.name + ' failed launch at ' + a)
        count++
      }
    }
  }
  console.log(count, 'launches passed')
  for (let i = 0; i < 12; i++) {
    start()
    keys.Space = true
    for (let j = 0; j < 85 + i * 15; j++) step()
    keys.Space = false
    predict()
    let path = trail
    let startTick = tick
    for (let point of path) {
      if (point.t === path.hit?.t) break
      while (tick < startTick + Math.round(point.t / dt)) step()
      assert(dist(ship, point) < 1e-8)
    }
    if (path.hit) {
      while (tick < startTick + Math.round(path.hit.t / dt)) step()
      assert(dead || ship.land === path.hit.b.id)
    }
  }
  console.log('Coast and impact checks passed')
}
