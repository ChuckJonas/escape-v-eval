import { Game, DT, measure } from './flight.js'
import { distance, money } from './universe.js'
import { View } from './view.js'
import { loadArt } from './art.js'
import { icon, mountIcons } from './icons.js'
import { Plot } from './forecast.js'
import { Menus } from './menus.js'
import { AudioBus } from './sound.js'

const $ = (id) => document.getElementById(id)
const set = (id, s) => {
  const e = $(id)
  if (e.textContent !== String(s)) e.textContent = s
}
const toggleTouch = () =>
  document.body.classList.toggle(
    'touch',
    navigator.maxTouchPoints > 0 || innerWidth <= 700 || innerWidth < innerHeight,
  )
toggleTouch()
mountIcons()
const view = new View($('space'))
const sounds = new AudioBus()
let game,
  plot,
  best = 0,
  lastTime = 0,
  noticeUntil = 0,
  bank = 0,
  lossTime = 0
try {
  best = +localStorage.getItem('ev.best') || 0
} catch {}
const holds = new Map(),
  fingers = new Map()
const keys = {
  ArrowLeft: 'left',
  ArrowRight: 'right',
  ArrowUp: 'pro',
  ArrowDown: 'retro',
  Space: 'burn',
  KeyW: 'warp',
  KeyV: 'view',
  Minus: 'out',
  Equal: 'in',
}
const clicks = {
  KeyT: 'map',
  Tab: 'next',
  KeyS: 'stable',
  Enter: 'station',
  Escape: 'pause',
  KeyA: 'pilot',
  Digit0: 'auto',
}
function release() {
  holds.clear()
  fingers.clear()
  document.querySelectorAll('.pressed').forEach((el) => el.classList.remove('pressed'))
  sounds.engine(0, 0)
}
const menus = new Menus($('panel'), sounds, release, reset)
function notice(msg, warning = false, duration = 2600) {
  noticeUntil = performance.now() + duration
  $('notice').classList.toggle('warn', warning)
  set('notice', msg)
}
function event(type, msg) {
  sounds.cue(type)
  if (type === 'lost') {
    release()
    lossTime = performance.now()
  }
  if (type === 'complete') {
    if (game.intro && game.score === 150) msg = 'Relay +150 CR  ·  Release thrust'
    best = Math.max(best, game.score)
    try {
      localStorage.setItem('ev.best', best)
    } catch {}
    notice(msg, false, 2400)
  }
  if (type === 'land' || type === 'system') notice(msg)
  if (type === 'frame' && performance.now() > noticeUntil) notice(msg, false, 1250)
}
function reset() {
  game = new Game(crypto.getRandomValues(new Uint32Array(1))[0], event)
  plot = new Plot()
  menus.game = game
  view.reset = true
  view.manual = 0
  bank = 0
  lossTime = 0
  noticeUntil = 0
  release()
}
function act(action) {
  sounds.wake()
  if (game.dead) return
  if (menus.open) {
    if (
      action === 'pause' ||
      (action === 'map' && menus.open === 'map') ||
      (action === 'station' && menus.open === 'station')
    )
      menus.hide()
    else if (action === 'next' && menus.open === 'map') menus.next()
    return
  }
  switch (action) {
    case 'pause':
      menus.pause(best)
      break
    case 'map':
      menus.targets()
      break
    case 'station':
      if (game.ground) menus.station()
      break
    case 'stable':
      game.stable = !game.stable
      break
    case 'next':
      game.next()
      break
    case 'auto':
      view.manual = 0
      break
    case 'pilot':
      if (game.modules.has('pilot')) game.auto = !game.auto
      break
  }
  sounds.cue('click')
}
window.addEventListener('resize', () => {
  toggleTouch()
  view.resize()
  menus.resize()
})
window.addEventListener('keydown', (e) => {
  if (e.altKey || e.metaKey || e.ctrlKey) return
  if (keys[e.code] || clicks[e.code]) e.preventDefault()
  if (document.activeElement?.matches('#hud button')) document.activeElement.blur()
  if (menus.open && menus.key(e)) return
  if (e.repeat) return
  sounds.wake()
  if (keys[e.code] && !menus.open) holds.set(e.code, keys[e.code])
  if (clicks[e.code]) act(clicks[e.code])
})
window.addEventListener('keyup', (e) => holds.delete(e.code))
window.addEventListener('blur', () => {
  release()
  if (game?.started && !game.dead && !game.ground && !menus.open) menus.pause(best)
})
for (const btn of document.querySelectorAll('#hud button')) {
  if (btn.dataset.act) {
    // A pinch may suppress the next click. Zoom reset is idempotent
    // and does not open a dialog under the finger.
    if (btn.dataset.act === 'auto')
      btn.addEventListener('pointerup', (e) => {
        if (e.pointerType === 'touch') act('auto')
      })
    btn.addEventListener('click', () => act(btn.dataset.act))
  }
  if (btn.dataset.hold)
    btn.addEventListener('pointerdown', (e) => {
      sounds.wake()
      e.preventDefault()
      btn.setPointerCapture(e.pointerId)
      holds.set(e.pointerId, btn.dataset.hold)
      btn.classList.add('pressed')
    })
}
function lift(e) {
  holds.delete(e.pointerId)
  fingers.delete(e.pointerId)
  e.target.closest('button')?.classList.remove('pressed')
}
window.addEventListener('pointerup', lift)
window.addEventListener('pointercancel', lift)
$('space').addEventListener(
  'wheel',
  (e) => {
    e.preventDefault()
    view.zoom(Math.exp(-e.deltaY * 0.0015))
  },
  { passive: false },
)
function separation() {
  if (fingers.size !== 2) return 0
  const [a, b] = [...fingers.values()]
  return Math.hypot(a.x - b.x, a.y - b.y)
}
$('space').addEventListener('pointerdown', (e) => {
  sounds.wake()
  fingers.set(e.pointerId, e)
  $('space').setPointerCapture(e.pointerId)
})
$('space').addEventListener('pointermove', (e) => {
  if (!fingers.has(e.pointerId)) return
  const before = separation()
  fingers.set(e.pointerId, e)
  if (before > 0) view.zoom(separation() / before)
})
let lastMission
function hud(input, now, data) {
  const p = game.ship,
    m = game.target,
    l = game.local
  if (m !== lastMission) {
    set('task', m.pay ? 'Mission ' + String(game.completed + 1).padStart(2, '0') : 'Navigation')
    set('objective', m.title)
    $('reward').innerHTML = m.pay ? '+' + money(m.pay) + icon('cash') : ''
    lastMission = m
  }
  set('cash', money(game.cash))
  set('score', String(game.score).padStart(6, '0'))
  set('nearest', game.nearest.name)
  set('mode', game.ground ? 'Landed' : game.assisting ? 'Auto' : 'In flight')
  $('mode').classList.toggle('air', !game.ground)
  set('speed', Math.round(l.speed))
  const [alt, unit] = distance(game.near.alt).split(' ')
  set('alt', alt)
  set('unit', unit)
  set(
    'ref',
    game.ground
      ? ''
      : 'Ref  ' +
          game.primary.name +
          '   ' +
          (l.radial < 0 ? '↓ ' : '↑ ') +
          Math.abs(l.radial).toFixed(1) +
          ' m/s',
  )
  for (const name of ['fuel', 'hull']) {
    const percent = (100 * p[name]) / (name === 'fuel' ? game.capacity : 100)
    $(name).style.width = percent + '%'
    set(name + 'Text', Math.ceil(percent) + '%')
    $(name + 'Line').classList.toggle('low', percent <= 20)
  }
  set('power', Math.round(p.throttle * 100) + '%')
  $('throttle').style.width = p.throttle * 100 + '%'
  set('stableText', game.stable ? 'ON' : 'OFF')
  $('stable').classList.toggle('on', game.stable)
  set('warpText', input.warp ? '4×' : '1×')
  set('zoomText', ((view.z / view.maxZoom) * 100).toFixed(view.z / view.maxZoom < 0.1 ? 1 : 0) + '%')
  set('zoomTitle', input.view ? 'System' : view.manual ? 'Zoom' : 'Auto')
  $('pilot').hidden = !game.modules.has('pilot') || !!game.ground
  set('pilot', 'Pilot ' + (game.auto ? 'ON' : 'OFF'))
  $('hint').hidden = !game.ground
  if (now > noticeUntil) set('notice', '')
  let tip = ''
  if (!game.ground) {
    const hit = data?.hit
    const imminent = hit && (hit.tick - p.tick) * DT < 6
    const braking =
      (l.speed * l.speed) / (2 * Math.max(2, game.thrust - game.primary.mu / l.d ** 2)) + l.speed * 0.34
    if (p.dose) tip = 'Radiation  ·  −' + (p.dose * game.heatFactor).toFixed(1) + ' hull/s'
    else if (p.fuel < 6) tip = 'Fuel low  ·  Coast to recharge'
    else if (imminent && hit.level !== 'SAFE') {
      if (l.radial < 0 && l.alt < braking + 38)
        tip = 'Brake now  ·  ' + (view.touch ? 'Retro + thrust' : '↓ + Space')
      else if (l.radial < 0) tip = 'Point retrograde  ·  Brake below ' + game.safe + ' m/s'
    } else if (m.kind === 'orbit') {
      const rel = measure(p, m.b)
      tip =
        rel.alt > 260
          ? m.detail
          : 'Orbit ' +
            game.orbitTime.toFixed(1) +
            '/4s  ·  Drift ' +
            Math.abs(Math.round(rel.side)) +
            ' / ' +
            Math.round(rel.circular) +
            ' m/s'
    } else if (game.score === 0 && m.b === game.system.relay) {
      tip =
        game.time < 1.38
          ? 'Thrust until the relay signals'
          : game.time < 2.6
            ? 'Release thrust at the signal'
            : m.detail
    } else if (game.score === 150 && m.kind === 'land' && measure(p, m.b).radial > 0) {
      if (p.throttle) tip = 'Release thrust'
      else if (hit?.b === m.b) tip = 'Coast back  ·  Brake below ' + game.safe + ' m/s'
      else tip = 'Face Selene and thrust to return'
    } else if (l.alt < 1400)
      tip = 'Drift ' + Math.round(l.side) + ' m/s    ·    Orbit ' + Math.round(l.circular) + ' m/s'
    else tip = m.detail
  } else if (p.fuel < 6) tip = 'Low fuel  ·  Idle to restore 6 reserve units'
  else if (view.touch && !game.started) tip = 'Hold thrust to launch'
  set('tips', tip)
}
function frame(now) {
  const dt = Math.max(0, Math.min((now - lastTime) / 1000, 0.12))
  lastTime = now
  if (!menus.open) {
    const input = {}
    for (const a of holds.values()) input[a] = true
    if (input.out || input.in) view.zoom(Math.exp(dt * (input.in ? 2.5 : -2.5)))
    bank += dt * (input.warp ? 4 : 1)
    while (bank + 1e-9 >= DT) {
      game.tick(input)
      bank -= DT
    }
    const data = plot.update(game, now)
    view.paint(game, data, now * 0.001, dt, input.view)
    hud(input, now, data)
    sounds.engine(game.ship.throttle, game.ship.rcs)
    if (game.dead && now - lossTime > 490) menus.end(best)
  }
  requestAnimationFrame(frame)
}
reset()
await Promise.all([loadArt(), document.fonts.ready])
requestAnimationFrame(frame)
