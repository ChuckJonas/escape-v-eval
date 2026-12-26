import { icon } from './icons.js'
import { forecast } from './forecast.js'
import { MODULES, measure, DT } from './flight.js'
import { mass, money, distance, TAU, clamp } from './universe.js'
import { body, circle, satellite } from './art.js'

const cr = (n) => '<span class="gold">' + money(n) + icon('cash') + '</span>'
const keys = [
  ['← →', 'Turn with the RCS'],
  ['↑ ↓', 'Point prograde / retrograde'],
  ['Space', 'Fire engine'],
  ['S', 'Toggle stabilizer'],
  ['W', 'Hold for 4× time'],
  ['V', 'Hold for system view'],
  ['− =', 'Zoom out / in  ·  wheel or pinch'],
  ['0', 'Auto zoom  ·  tap zoom value'],
  ['Tab', 'Next mission'],
  ['T', 'Targets and map'],
  ['Enter', 'Station when landed'],
  ['Esc', 'Pause / resume'],
]
const services = (b) =>
  b.reach
    ? 'Signal relay'
    : b.type === 'Star'
      ? 'Star · radiation'
      : (b.hazard ? 'Hot · ' : '') + (b.shop ? 'Fuel · Repairs · Upgrades' : 'Fuel · Repairs')

export class Menus {
  constructor(panel, sound, release, restart) {
    this.panel = panel
    this.shade = panel.parentElement
    this.sounds = sound
    this.release = release
    this.restart = restart
    panel.addEventListener('input', (e) => {
      if (e.target.id !== 'horizon') return
      this.future = Number(e.target.value)
      this.preview()
    })
    panel.addEventListener('click', (e) => {
      const b = e.target.closest('button')
      if (!b || b.disabled) return
      const { do: op, trade, idx } = b.dataset
      if (op === 'sound') {
        sound.toggle()
        b.innerHTML = icon('sound') + ' Sound ' + (sound.on ? 'on' : 'off')
      } else if (op === 'close') this.hide()
      else if (op === 'new') {
        this.hide()
        restart()
      } else if (op === 'choose') {
        this.game.choose(this.list[this.pick])
        this.hide()
        sound.cue('click')
      } else if (idx != null) {
        this.pick = Number(idx)
        this.preview()
        sound.cue('click')
      } else if (trade) {
        this.game.trade(trade)
        this.station(true)
      }
    })
    this.shade.addEventListener('click', (e) => {
      if (e.target === this.shade && this.open !== 'end') this.hide()
    })
  }
  show(type, title, eyebrow, content, refresh = false) {
    const scroll = this.panel.querySelector('.scroll')?.scrollTop || 0
    this.release()
    this.open = type
    this.shade.hidden = false
    this.panel.className = type
    this.panel.innerHTML =
      '<header><div><small>' +
      eyebrow +
      '</small><h2>' +
      title +
      '</h2></div>' +
      (type === 'end'
        ? ''
        : '<button data-do="close" aria-label="Close">' + icon('close') + '</button>') +
      '</header>' +
      content
    if (refresh) this.panel.querySelector('.scroll').scrollTop = scroll
  }
  hide() {
    this.open = null
    this.shade.hidden = true
    this.release()
  }
  key(e) {
    if (this.open === 'end') return true
    if (e.code === 'Enter' && !e.repeat) {
      if (this.open === 'map') this.panel.querySelector('[data-do="choose"]').click()
      else if (this.focused?.isConnected) this.focused.click()
      else return false
      return true
    }
    if (!e.code.startsWith('Arrow')) return false
    const back = e.code === 'ArrowLeft' || e.code === 'ArrowUp'
    const dir = back ? -1 : 1
    if (this.open === 'map') {
      if (e.code === 'ArrowLeft' || e.code === 'ArrowRight') {
        const slider = document.getElementById('horizon')
        slider.value = this.future + dir
        this.future = Number(slider.value)
      } else this.pick = (this.pick + dir + this.list.length) % this.list.length
      this.preview()
      this.panel.querySelector('.chosen').scrollIntoView({ block: 'nearest' })
    } else {
      const all = [...this.panel.querySelectorAll('button:not(header button):not(:disabled)')]
      const index = all.indexOf(this.focused)
      this.focused = all[index < 0 ? 0 : (index + dir + all.length) % all.length]
      this.focused?.focus()
    }
    return true
  }
  resize() {
    if (this.open === 'map') this.preview()
  }
  pause(best) {
    const g = this.game
    const bindings = g.modules.has('pilot') ? [...keys, ['A', 'Toggle descent pilot']] : keys
    this.show(
      'pause',
      'Flight paused',
      g.system.name + ' system  /  Best ' + money(best),
      '<div class="scroll"><h3>Controls</h3><div class="bindings">' +
        bindings.map(([key, what]) => '<div><kbd>' + key + '</kbd>' + what + '</div>').join('') +
        '</div><h3>Flying the ship</h3><p>Hold thrust to lift off. Release to coast. The stabilizer stops rotation when you let go. Hold prograde to face your velocity or retrograde to brake with thrust.</p>' +
        '<p><b class="blue">Blue</b> traces your coast around the star. <b class="green">Green</b> shows velocity and the path relative to the strongest gravity source. Speed follows this reference. Altitude follows the nearest surface.</p>' +
        '<p><b class="orange">Gold</b> marks the target. Positive speed means closing. A hollow circle shows its future position at closest approach. The cross on a surface marks a predicted impact.</p>' +
        '<p>Land below <b>' +
        g.safe +
        ' m/s</b> with your nose within <b>' +
        g.tilt +
        '°</b> of upright. Hit at ' +
        g.lethal +
        ' m/s or faster and the ship is lost. Coasting restores up to 6 emergency fuel units.</p>' +
        '<p>For orbit contracts, stay below 110 m for four seconds. Keep radial speed under 12 m/s and match the displayed orbit speed within 24% in either direction.</p>' +
        '<p>Complete the selected contract to earn credits. Your score keeps all mission income. Follow a chart contract to explore a neighboring system.</p></div>' +
        '<footer><button class="minor" data-do="sound">' +
        icon('sound') +
        ' Sound ' +
        (this.sounds.on ? 'on' : 'off') +
        '</button><button class="major" data-do="close">' +
        icon('play') +
        ' Resume</button></footer>',
    )
  }
  end(best) {
    const g = this.game
    this.show(
      'end',
      'Ship lost',
      'Flight recorder',
      '<p>' +
        g.cause +
        '</p><div class="summary"><div><small>Final score</small>' +
        money(g.score) +
        '</div><div><small>Personal best</small>' +
        money(best) +
        '</div></div><p>' +
        g.completed +
        (g.completed === 1 ? ' mission' : ' missions') +
        '  ·  ' +
        g.visits.size +
        (g.visits.size === 1 ? ' system' : ' systems') +
        '  ·  ' +
        Math.floor(g.time / 60) +
        'm ' +
        Math.round(g.time % 60) +
        's</p>' +
        '<footer><button data-do="new" class="major">' +
        icon('next') +
        ' New run</button></footer>',
    )
  }
  station(refresh = false) {
    const g = this.game,
      b = g.ground
    const service = (key, n, symbol, max, cost) => {
      const amount = Math.max(0, Math.ceil(max - g.ship[key]))
      const buy = Math.min(Math.floor(g.cash / cost), amount)
      return (
        '<div class="product">' +
        icon(symbol) +
        '<span><b>' +
        n +
        '</b><small>' +
        Math.floor(g.ship[key]) +
        ' / ' +
        max +
        '</small></span>' +
        '<button data-trade="' +
        key +
        '" class="minor" ' +
        (!buy ? 'disabled' : '') +
        '>' +
        (amount ? cr((buy || amount) * cost) : 'Full') +
        '</button></div>'
      )
    }
    const upgrades = Object.entries(MODULES)
      .filter(([k]) => b.shop || g.modules.has(k))
      .map(([k, m]) => {
        const installed = g.modules.has(k),
          available = installed || (g.cash >= m.price && g.modules.size < 3)
        return (
          '<div class="product ' +
          (installed ? 'installed' : '') +
          '">' +
          icon(m.icon) +
          '<span><b>' +
          m.name +
          '</b><p>' +
          m.desc +
          '</p></span>' +
          '<button data-trade="' +
          k +
          '" class="minor" ' +
          (!available ? 'disabled' : '') +
          '>' +
          (installed ? 'Sell ' + cr(Math.floor(m.price * 0.7)) : cr(m.price)) +
          '</button></div>'
        )
      })
      .join('')
    this.show(
      'station',
      b.name + ' Station',
      g.system.name + '  /  ' + b.type + '  ·  ' + mass(b),
      '<div class="balance"><small>Available credits</small>' +
        cr(g.cash) +
        '</div><div class="scroll"><div class="service">' +
        service('fuel', 'Refuel', 'fuel', g.capacity, 1) +
        service('hull', 'Repair', 'shield', 100, 2) +
        '</div>' +
        '<h3>Modules <span>' +
        g.modules.size +
        ' / 3 fitted</span></h3>' +
        (b.shop
          ? ''
          : '<p>This outpost only buys equipment. Find a planet with upgrades to fit new modules.</p>') +
        '<div class="upgrades">' +
        upgrades +
        '</div></div>' +
        '<footer><p>Sell fitted modules for 70% of their price.</p><button data-do="close" class="major">Return to ship</button></footer>',
      refresh,
    )
  }
  targets() {
    const g = this.game,
      sys = g.system
    this.coast = g.ground ? null : forecast(g)
    this.future = 0
    const horizon = this.coast ? (this.coast.path.at(-1).tick - g.ship.tick) * DT : 42
    const places = sys.places.map((b) => g.destination(b))
    const nearby = g.world.neighbors(sys).map((n) => {
      g.world.show(n, g.time)
      return g.destination(n.star)
    })
    this.list = [...g.contracts, ...places, ...nearby]
    if (!this.list.some((m) => m.b === g.target.b)) this.list.unshift(g.target)
    this.pick = this.list.findIndex((m) => m.b === g.target.b)
    const entries = this.list
      .map((m, i) => {
        const place = places.includes(m) && this.list.indexOf(m) !== i
        const h =
          i === 0
            ? '<h3>Missions</h3>'
            : i === this.list.length - places.length - nearby.length
              ? '<h3>' + sys.name + ' system</h3>'
              : i === this.list.length - nearby.length
                ? '<h3>Nearby systems</h3>'
                : ''
        const mission = i < this.list.length - places.length - nearby.length
        const desc = mission
          ? m.detail
          : place || m.b.sys === sys
            ? services(m.b)
            : 'Ring ' + m.b.sys.depth + ' · ' + m.b.sys.bodies.length + ' bodies'
        const n = mission ? m.title : m.b.name
        return (
          h +
          '<button data-idx="' +
          i +
          '" class="entry">' +
          icon(mission ? 'target' : m.b.reach ? 'relay' : m.b.type === 'Star' ? 'orbit' : 'planet') +
          '<span><b>' +
          n +
          '</b><small>' +
          desc +
          '</small></span><span class="entryDist">' +
          (mission && m.pay ? cr(m.pay) : '') +
          distance(measure(g.ship, m.b).alt) +
          '</span></button>'
        )
      })
      .join('')
    this.show(
      'map',
      'Targets & map',
      'Navigation  /  ' + sys.name + '  ·  Ring ' + sys.depth,
      '<div class="mapBody"><div class="mapLeft"><canvas id="chart"></canvas><label class="timeline"><small>Preview</small><input type="range" id="horizon" min="0" step="0.1" value="0" max="' +
        horizon.toFixed(1) +
        '"><b id="timer"></b></label><div id="preview"></div></div><div class="scroll destinations">' +
        entries +
        '</div></div>' +
        '<footer><span id="mapName"></span><button data-do="choose" class="major">Set target ' +
        icon('right') +
        '</button></footer>',
    )
    this.preview()
    this.panel.querySelector('.chosen')?.scrollIntoView({ block: 'nearest' })
  }
  next() {
    this.pick = (this.pick + 1) % this.game.contracts.length
    this.preview()
    this.panel.querySelector('.chosen').scrollIntoView({ block: 'nearest' })
  }
  preview() {
    const m = this.list[this.pick],
      b = m.b
    this.panel
      .querySelectorAll('.entry')
      .forEach((el, i) => el.classList.toggle('chosen', i === this.pick))
    const local = b.sys === this.game.system
    const info = (b.mu ? mass(b) + ' · ' : '') + services(b)
    document.getElementById('timer').textContent = '+' + this.future.toFixed(1) + 's'
    document.getElementById('preview').innerHTML =
      '<strong>' + b.name + '</strong><p>' + info + '</p><p>' + m.detail + '</p>'
    document.getElementById('mapName').innerHTML =
      '<b>' +
      m.title +
      '</b><p>' +
      distance(measure(this.game.ship, b).alt) +
      (m.pay ? '  ·  +' + money(m.pay) + ' CR' : '') +
      '</p>'
    const button = this.panel.querySelector('[data-do="choose"]')
    button.disabled =
      b === this.game.ground ||
      (measure(this.game.ship, b).alt <= m.limit && m.kind !== 'land' && m.kind !== 'orbit')
    this.mapDraw(b, local)
  }
  mapDraw(target, local) {
    const canvas = document.getElementById('chart')
    const w = canvas.clientWidth,
      h = canvas.clientHeight,
      d = devicePixelRatio || 1
    canvas.width = w * d
    canvas.height = h * d
    const c = canvas.getContext('2d')
    c.scale(d, d)
    const g = this.game,
      s = g.system,
      p = g.ship
    const list = local ? [s] : [s, target.sys]
    const cx = local ? s.x : (s.x + target.sys.x) / 2,
      cy = local ? s.y : (s.y + target.sys.y) / 2
    const z = Math.min(
      (w - 32) / (19300 + 2 * Math.abs(s.x - cx)),
      (h - 20) / (19300 + 2 * Math.abs(s.y - cy)),
    )
    const X = (b) => w / 2 + (b.x - cx) * z,
      Y = (b) => h / 2 + (b.y - cy) * z
    const ring = (b, r, color, width = 1) => {
      c.beginPath()
      c.arc(X(b), Y(b), r, 0, TAU)
      c.strokeStyle = color
      c.lineWidth = width
      c.stroke()
    }
    // Copy a future snapshot. Restore live coordinates before handing the
    // simulation back to the player, even if they close the map mid-scrub.
    for (const system of list) g.world.show(system, g.time + this.future)
    const probe =
      this.coast?.path.find((v) => (v.tick - p.tick) * DT >= this.future) ||
      this.coast?.path.at(-1) ||
      (g.ground
        ? {
            x: g.ground.x + Math.cos(g.padAngle) * (g.ground.r + p.radius),
            y: g.ground.y + Math.sin(g.padAngle) * (g.ground.r + p.radius),
          }
        : p)
    const shipX = clamp(X(probe), 5, w - 5),
      shipY = clamp(Y(probe), 6, h - 6)
    c.fillStyle = '#62eaff'
    c.font = '600 10px Mono'
    c.fillText('◆ SHIP', 10, 17)
    if (this.coast) {
      c.beginPath()
      c.moveTo(X(p), Y(p))
      for (const v of this.coast.path) c.lineTo(X(v), Y(v))
      c.strokeStyle = '#58daffb0'
      c.lineWidth = 1.6
      c.stroke()
    }
    c.beginPath()
    c.setLineDash([4, 4])
    c.moveTo(shipX, shipY)
    c.lineTo(X(target), Y(target))
    c.strokeStyle = '#ffbc68bb'
    c.stroke()
    c.setLineDash([])
    const names = []
    for (const sys of list) {
      for (const b of sys.places)
        if (b.parent) ring(b.parent, b.orbit * z, b === target ? '#f5c06988' : '#728bb53f')
      for (const b of sys.places) {
        if (b.mu) body(c, b, X(b), Y(b), Math.max(2, z * b.r), false)
        else if (b === target || local) satellite(c, X(b), Y(b), 11, 0, 0.4)
        if ((local && b.type === 'Planet') || b.type === 'Star') names.push(b)
      }
    }
    const taken = list.flatMap((sys) =>
      sys.bodies.map((b) => ({ x: X(b), y: Y(b), width: b.r * z * 2 + 6, h: b.r * z + 6 })),
    )
    for (const b of [target, ...names.filter((v) => v !== target)]) {
      const width = b.name.length * 6.8
      for (const [dx, dy] of [
        [0, -1],
        [0, 1],
        [1, 0],
        [-1, 0],
        [1, -1],
        [-1, -1],
        [1, 1],
        [-1, 1],
      ]) {
        const x = X(b) + dx * (b.r * z + width / 2 + 7)
        const y = Y(b) + dy * (b.r * z + 15)
        if (x < width / 2 + 2 || x > w - width / 2 - 2 || y < 8 || y > h - 9) continue
        if (
          taken.some((a) => Math.abs(x - a.x) < (width + a.width) * 0.5 && Math.abs(y - a.y) < a.h + 6)
        )
          continue
        taken.push({ x, y, width, h: 9 })
        c.font = '600 11px Mono'
        c.textAlign = 'center'
        c.textBaseline = 'middle'
        c.fillStyle = b === target ? '#ffbe5f' : '#c8daf6'
        c.fillText(b.name, x, y)
        break
      }
    }
    ring(target, Math.max(target.r * z + 4, 7), '#ffb04e', 1.6)
    circle(c, '#54e9ff5a', shipX, shipY, 6)
    circle(c, '#54edff', shipX, shipY, 3)
    c.fillStyle = '#fad380'
    c.font = '600 11px Mono'
    c.textAlign = 'right'
    c.fillText(
      distance(
        Math.max(
          0,
          Math.hypot(probe.x - target.x, probe.y - target.y) - target.r - (target.mu ? p.radius : 0),
        ),
      ),
      w - 10,
      14,
    )
    for (const system of list) g.world.show(system, g.time)
  }
}
