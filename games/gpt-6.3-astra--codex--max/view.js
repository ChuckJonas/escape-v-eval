import { body, sky, rocket, satellite, platform, glow, circle } from './art.js'
import { DT, measure } from './flight.js'
import { distance, TAU, clamp, mass } from './universe.js'
const amber = '#ffb44e',
  cyan = '#60e7ff',
  mint = '#56f0bf',
  paper = '#e9f1ff',
  dim = '#a7bddd'
const damage = { SAFE: mint, RISKY: amber, FATAL: '#ff6657' }
function stroke(c, col, x, y, r, width = 1, dash = []) {
  c.strokeStyle = col
  c.lineWidth = width
  c.setLineDash(dash)
  c.beginPath()
  c.arc(x, y, Math.max(0, r), 0, TAU)
  c.stroke()
  c.setLineDash([])
}
function line(c, col, x, y, u, v, width = 1, dash = []) {
  c.lineWidth = width
  c.strokeStyle = col
  c.setLineDash(dash)
  c.beginPath()
  c.moveTo(x, y)
  c.lineTo(u, v)
  c.stroke()
  c.setLineDash([])
}
function text(c, msg, x, y, col, size = 13, align = 'center', family = 'Mono', weight = 600) {
  c.save()
  c.textAlign = align
  c.textBaseline = 'middle'
  c.font = weight + ' ' + size + 'px ' + family
  c.shadowColor = '#020413'
  c.shadowBlur = 5
  c.fillStyle = col
  c.fillText(msg, x, y)
  c.restore()
}
function panel(c, x, y, w, h, col = '#070e20df', border = '#819fc044', r = 6) {
  c.fillStyle = col
  c.strokeStyle = border
  c.lineWidth = 1
  c.beginPath()
  c.roundRect(x, y, w, h, r)
  c.fill()
  c.stroke()
}
function diamond(c, x, y, r, col) {
  c.save()
  c.translate(x, y)
  c.rotate(Math.PI / 4)
  c.strokeStyle = col
  c.lineWidth = 2
  c.strokeRect(-r / 2, -r / 2, r, r)
  c.fillStyle = col
  c.fillRect(-r * 0.14, -r * 0.14, r * 0.28, r * 0.28)
  c.restore()
}
function pointer(c, x, y, a, r, col) {
  c.save()
  c.translate(x, y)
  c.rotate(a)
  c.fillStyle = col
  c.beginPath()
  c.moveTo(r, 0)
  c.lineTo(-r, r * 0.69)
  c.lineTo(-r * 0.52, 0)
  c.lineTo(-r, -r * 0.69)
  c.fill()
  c.restore()
}
function corners(c, x, y, w, h, col) {
  c.beginPath()
  const d = Math.min(12, w * 0.23)
  for (let i of [-1, 1])
    for (let j of [-1, 1]) {
      c.moveTo(x + (w - d) * i, y + h * j)
      c.lineTo(x + w * i, y + h * j)
      c.lineTo(x + w * i, y + (h - d) * j)
    }
  c.strokeStyle = col
  c.lineWidth = 2
  c.stroke()
}
function safeRect(view) {
  const { w, h, phone, touch, unit: u } = view
  return {
    left: 12,
    right: w - 12,
    top: phone ? 185 : Math.min(140, h * 0.16),
    bottom:
      !touch && view.game?.ground
        ? h * 0.808 - 64 * u
        : h - (phone ? view.controls + 210 : touch ? view.controls + 185 : 186 * u),
  }
}
function clipEdge(v, tx, ty, pad) {
  const { sx, sy } = v
  const { left, right, top, bottom } = safeRect(v)
  const dx = tx - sx,
    dy = ty - sy
  const f = clamp(
    Math.min(
      !dx ? Infinity : dx > 0 ? (right - pad - sx) / dx : (left + pad - sx) / dx,
      !dy ? Infinity : dy > 0 ? (bottom - pad - sy) / dy : (top + pad - sy) / dy,
    ),
    0,
    1,
  )
  return { x: sx + f * dx, y: sy + f * dy, out: f < 1 }
}
const mix = (a, b, t) => a + (b - a) * clamp(t, 0, 1)
const ease = (v) => v * v * (3 - 2 * v)

export class View {
  constructor(canvas) {
    this.canvas = canvas
    this.ctx = canvas.getContext('2d', { alpha: false })
    this.manual = 0
    this.reset = true
    this.resize()
  }
  resize() {
    this.w = innerWidth
    this.h = innerHeight
    const dpr = window.devicePixelRatio || 1
    this.canvas.width = this.w * dpr
    this.canvas.height = this.h * dpr
    this.ctx.setTransform(dpr, 0, 0, dpr, 0, 0)
    this.phone = this.w <= 700 || (this.w < this.h && this.w <= 1000)
    this.touch = document.body.classList.contains('touch')
    this.controls = this.touch ? document.querySelector('#touch').offsetHeight + 15 : 0
    this.unit = this.phone ? 0.86 : clamp(Math.min(this.w / 1480, this.h / 880), 0.82, 1.25)
    this.reset = true
  }
  zoom(f) {
    if (!this.z) return
    this.manual = clamp((this.manual || this.z) * f, this.minZoom, this.maxZoom * 1.65)
    if (Math.abs(this.manual - this.autoZoom) < 0.0001) this.manual = 0
  }
  pos(b) {
    return { x: this.sx + (b.x - this.ship.x) * this.z, y: this.sy + (b.y - this.ship.y) * this.z }
  }
  updateCamera(game, plot, dt, systemView) {
    const { w, h, phone, controls } = this
    const p = game.ship,
      b = game.target.b
    const space = Math.max(100, h - controls - (phone ? 380 : 135))
    const max = (this.maxZoom = phone ? Math.min(w / 395, space / 275) : Math.min(h / 316, w / 456))
    const sys = game.system
    const focus = phone ? (h - controls - 14) / 2 + 15 : (h - controls) * 0.49
    let sx = w * 0.5,
      sy = focus
    const range = Math.hypot(b.x - p.x, b.y - p.y)
    const center = 1 - clamp(b.r / (range || 1), 0, 1) * 0.75
    const tx = (b.x - p.x) * center,
      ty = (b.y - p.y) * center
    const fit = Math.min(
      max,
      (w * 0.6) / (Math.abs(tx) + b.r * 0.36),
      (space * 0.56) / (Math.abs(ty) + b.r * 0.36),
    )
    const hTime = plot?.hit ? (plot.hit.tick - p.tick) * DT : 100
    const near = game.near
    const nearBlend = game.ground
      ? 1
      : ease(clamp(Math.max(1 - (near.alt - 28) / 280, 1 - (hTime - 1.5) / 6), 0, 1))
    const dx = sys.x - p.x,
      dy = sys.y - p.y
    this.minZoom = Math.min(
      (w * 0.46) / (Math.max(9580, Math.abs(dx)) + 170),
      (space * 0.46) / (Math.max(9580, Math.abs(dy)) + 170),
    )
    const Z = mix(Math.log(fit), Math.log(Math.min(max, (space * 0.35) / (near.alt + 15))), nearBlend)
    this.autoZoom = Math.exp(Z)
    const requested = systemView ? this.minZoom : this.manual || this.autoZoom
    const smoothing = this.reset ? 1 : 1 - Math.exp(-dt * (systemView ? 6.7 : 4.9))
    this.z = this.reset ? requested : Math.exp(mix(Math.log(this.z), Math.log(requested), smoothing))
    const z = this.z
    const frameWeight = systemView ? 1 : this.manual ? clamp(2 - this.manual / this.minZoom, 0, 1) : 0
    if (frameWeight) {
      sx -= dx * z * frameWeight
      sy -= dy * z * frameWeight
    } else if (!this.manual) {
      sx -= tx * z * 0.5 * (1 - nearBlend)
      sy -= ty * z * 0.5 * (1 - nearBlend)
      if (phone && !game.started) sx -= w * 0.075
      const offset = phone ? Math.min(space * 0.24, h * 0.118) : h * 0.137
      sx -= nearBlend * Math.cos(near.normal) * offset
      sy -= nearBlend * Math.sin(near.normal) * offset
    }
    const band = phone ? Math.min(88, space * 0.3) : space * 0.178
    const margin = phone ? 0.21 : 0.176
    const edge = mix(w * margin, 32, frameWeight)
    sx = clamp(sx, edge, w - edge)
    sy = clamp(
      sy,
      focus - mix(band * 1.56, space * 0.46, frameWeight),
      focus + mix(band * (phone ? 1.12 : 1.58), space * 0.46, frameWeight),
    )
    this.sx = this.reset ? sx : mix(this.sx, sx, smoothing)
    this.sy = this.reset ? sy : mix(this.sy, sy, smoothing)
    this.reset = false
  }
  orbit(c, b, emphasis = false) {
    if (!b.parent) return
    const v = this.pos(b.parent)
    const dashed = b.reach || emphasis
    stroke(
      c,
      dashed ? '#9ccfff69' : '#8ea1e22e',
      v.x,
      v.y,
      b.orbit * this.z,
      dashed ? 1.25 : 1,
      dashed ? [7, 7] : [],
    )
  }
  drawBody(c, b, t, system) {
    const { w, h, z, game, unit: u, phone } = this
    const { x, y } = this.pos(b)
    const r = b.r * z,
      extent = r * 2.6 + 120
    if (x < -extent || y < -extent || x > w + extent || y > h + extent) return
    if (b.hazard) {
      stroke(c, '#ff725383', x, y, b.hazard * z, 1.2, [3, 6])
      const r2 = b.hazard * z
      c.save()
      c.globalAlpha = 0.115
      circle(c, '#eb3926', x, y, r2)
      c.restore()
    }
    if (b.reach) {
      if (b !== game.target.b && z < 0.17 && !system) return
      const width = clamp(29 * z, 10, 114)
      satellite(c, x, y, width, t, b.phase + game.time * b.rate + Math.PI / 2 + 0.17)

      return
    }
    body(c, b, x, y, Math.max(r, 2))
    const home = b.hub
    if (home && r > 45) platform(c, x, y - r, -Math.PI / 2, 34 * z, t)
    if (b.outpost != null && (!home || Math.abs(b.outpost + Math.PI / 2) > 0.42)) {
      const angle = b.outpost
      platform(c, x + r * Math.cos(angle), y + r * Math.sin(angle), angle, 34 * z, t)
    }
    if (
      game.target.b !== b &&
      (r > 6 || system) &&
      r < h * 0.37 &&
      (b.type !== 'Moon' || z > 0.064 || system)
    ) {
      const size = phone ? 10 : 11.5 * u
      this.names.push({ x, y, r, b, size })
    }
  }
  drawNames(c) {
    const area = safeRect(this)
    for (const o of this.names) {
      const { x, y, r, b, size } = o
      const positions = [
        [0, 1],
        [0, -1],
        [1, 0],
        [-1, 0],
      ]
      for (const [a, d] of positions) {
        const tx = x + (r + 42) * a,
          ty = y + (r + size * 1.8) * d
        if (ty > area.bottom - 8 || ty < area.top + 8 || tx < 32 || tx > this.w - 32) continue
        if (this.names.some((n) => n !== o && Math.hypot(tx - n.x, ty - n.y) < n.r + 20)) continue
        if (
          this.boxes.some((q) => Math.abs(tx - q.x) < q.w / 2 + 36 && Math.abs(ty - q.y) < q.h / 2 + 17)
        )
          continue
        this.boxes.push({ x: tx, y: ty, w: 68, h: 36 })
        text(c, b.name, tx, ty - size * 0.55, paper, size + 2, 'center', 'Space', 700)
        text(c, mass(b), tx, ty + size * 0.92, dim, size)
        break
      }
    }
  }
  place(x, y, w, h) {
    const area = safeRect(this)
    let best,
      score = Infinity
    const offsets = [
      [0, 0],
      [0, 1],
      [0, -1],
      [-1, 0],
      [1, 0],
      [0, -2],
      [0, 2],
      [-1, 1],
      [1, 1],
      [-1, -1],
      [1, -1],
    ]
    for (const [dx, dy] of offsets) {
      const px = clamp(x + dx * (w + 6), w / 2 + 6, this.w - w / 2 - 6)
      const py = clamp(y + dy * (h + 9), area.top + h / 2, area.bottom - h / 2)
      const overlap = this.boxes.reduce((v, b) => {
        const x = Math.max(0, (b.w + w) / 2 + 6 - Math.abs(px - b.x))
        const y = Math.max(0, (b.h + h) / 2 + 6 - Math.abs(py - b.y))
        return v + x * y
      }, 0)
      const total = overlap * 8 + Math.hypot(px - x, py - y)
      if (total < score) {
        score = total
        best = { x: px, y: py, w, h }
      }
      if (!overlap) break
    }
    this.boxes.push(best)
    return best
  }
  drawPath(c, plot) {
    if (!plot) return
    const { ship: p, z, unit: u, game, sx, sy, phone } = this
    const { ref, path, pass } = plot
    const localVisible = ref.type !== 'Star' && game.local.alt < 1800
    const base = this.pos(ref)
    const pathDraw = (local) => {
      c.save()
      c.strokeStyle = local ? mint : cyan
      c.lineWidth = local ? 1.7 : 2
      c.setLineDash(local ? [5, 5] : [])
      c.beginPath()
      c.moveTo(sx, sy)
      for (const v of path) {
        if (v.tick <= p.tick) continue
        if (local && !v.local) break
        const t = (v.tick - p.tick) * DT
        if (local && t > 32 && !plot.hit) break
        const x = local ? base.x + v.lx * z : sx + (v.x - p.x) * z
        const y = local ? base.y + v.ly * z : sy + (v.y - p.y) * z
        c.lineTo(x, y)
      }
      c.globalAlpha = local ? 0.86 : 0.93
      c.stroke()
      c.restore()
    }
    pathDraw(false)
    if (localVisible) pathDraw(true)
    let lx = sx,
      ly = sy
    for (const v of path) {
      const t = (v.tick - p.tick) * DT
      const dt = (plot.hit && plot.hit.tick - p.tick < 1200) || z > 1 ? 120 : 600
      if (t < 0.25 || v.tick % dt >= 8) continue
      const { x, y } = this.pos(v)
      if (Math.hypot(x - lx, y - ly) < 58) continue
      lx = x
      ly = y
      if (x < 0 || x > this.w || y < 0 || y > this.h) continue
      circle(c, cyan, x, y, 3)
      text(c, '+' + (t < 5 ? t.toFixed(1) : Math.round(t)) + 's', x + 6, y - 12, cyan, 11 * u, 'left')
      this.boxes.push({ x: x + 13, y: y - 10, w: 32, h: 16 })
    }
    if (pass && pass.tick - p.tick > 60 && (!plot.hit || plot.hit.b !== game.target.b)) {
      const a = this.pos(pass),
        b = this.pos({ x: pass.tx, y: pass.ty })
      const r = game.target.b.r * z
      stroke(c, '#ffc1658c', b.x, b.y, Math.max(6, r), 1.2, [4, 5])
      line(c, '#ffcb7e9c', a.x, a.y, b.x, b.y, 1, [4, 5])
      diamond(c, a.x, a.y, 10, amber)
      if (Math.hypot(a.x - sx, a.y - sy) > 55 && a.y > 100 && a.y < this.h - 100) {
        const msg =
          (pass.range < game.target.limit ? 'IN RANGE' : distance(pass.range)) +
          ' · ' +
          Math.ceil((pass.tick - p.tick) * DT) +
          's'
        text(c, msg, a.x, a.y + 19, amber, phone ? 10 : 12 * u)
      }
    }
  }
  shipMarks(c, x, y, size, t) {
    const { ship, game, unit: u } = this
    const dir = ship.heading,
      l = game.local
    const r = size * 0.57 + 8 * u
    if (!game.ground) {
      const a = Math.atan2(l.vy, l.vx)
      if (l.speed > 1) {
        const d = r + clamp(l.speed * 0.26, 15, 57) * u
        line(
          c,
          mint,
          x + Math.cos(a) * r,
          y + Math.sin(a) * r,
          x + Math.cos(a) * d,
          y + Math.sin(a) * d,
          1.55,
        )
        pointer(c, x + Math.cos(a) * d, y + Math.sin(a) * d, a, 5 * u, mint)
      }
      pointer(c, x + Math.cos(dir) * r, y + Math.sin(dir) * r, dir, 4.8 * u, paper)
    }
    rocket(c, x, y, size, ship, t)
  }
  target(c, b) {
    const { ship: p, phone, w, h, sx, sy, z, game, unit: u } = this
    const bPos = this.pos(b),
      d = measure(p, b),
      r = b.r * z
    const a = d.normal + Math.PI
    const isClose = b.mu && r > Math.min(h * 0.2, w * 0.19)
    const focus = isClose ? { x: bPos.x - r * Math.cos(a), y: bPos.y - r * Math.sin(a) } : bPos
    const relayW = clamp(z * 29, 10, 114)
    const rx = b.reach ? relayW * 0.68 + 7 : r + 10
    const ry = b.reach ? relayW * 0.46 + 9 : rx
    const edge = clipEdge(this, focus.x, focus.y, 14 * u)
    const x = edge.x,
      y = edge.y
    let labelY,
      labelX = x
    const { top, bottom } = safeRect(this)
    const labelHeight = phone ? 39 : 49 * u
    const offset = labelHeight * 0.55 + 10
    const textSize = phone ? 14 : 16 * u
    const vSize = phone ? 10.5 : 12.3 * u
    const speed = -Math.round(d.radial)
    const readout = distance(d.alt) + '  ·  ' + (speed > 0 ? '+' : '') + speed + ' m/s'
    const tagW = Math.max(readout.length * vSize * 0.64, b.name.length * textSize * 0.62 + 22) + 16
    if (edge.out) {
      pointer(c, x, y, a, 10 * u, amber)
      labelY = y - Math.sin(a) * offset
      labelX = x - Math.cos(a) * (tagW * 0.55 + 12)
    } else if (isClose) {
      diamond(c, x, y, 13 * u, amber)
      labelX = x + Math.cos(a + 0.99) * (tagW * 0.8 + 42)
      labelY = y + Math.sin(a + 0.99) * offset
    } else {
      corners(c, x, y, rx, ry, amber)
      labelY = y - ry - offset
      if (labelY < top + labelHeight * 0.4) labelY = y + ry + offset
    }
    if (!b.reach && game.target.limit && !isClose && !edge.out)
      stroke(c, '#ffc16d56', bPos.x, bPos.y, r + game.target.limit * z, 1, [4, 7])
    if (
      (b.mu && b === game.nearest && !game.ground) ||
      (!edge.out && Math.hypot(x - sx, y - sy) < 55 * u)
    ) {
      labelX = sx + (sx > w * 0.67 ? -1 : 1) * (tagW * 0.5 + (phone ? 40 : 75) * u)
      labelY = sy - 50 * u
    }
    if (game.ground && edge.out && !this.phone && Math.abs(x - w / 2) < 300 * u && y > h * 0.64) {
      labelX = w * 0.5 + (x > w / 2 ? 1 : -1) * 301 * u
      labelY = h * 0.688
    }
    if (this.wide && !edge.out) {
      labelX = w - (phone ? tagW / 2 + 10 : tagW / 2 + 36)
      labelY = phone ? 355 : top + 36
    }
    const box = this.place(labelX, labelY, tagW, labelHeight)
    labelX = box.x
    labelY = box.y
    if (game.started || edge.out) {
      panel(c, labelX - tagW / 2, labelY - labelHeight / 2, tagW, labelHeight, '#070c1fc7', '#edb67241')
    }
    const nameW = (() => {
      c.font = '700 ' + textSize + 'px Space'
      return c.measureText(b.name).width
    })()
    diamond(c, labelX - nameW * 0.5 - 6 * u, labelY - vSize * 0.76, 9 * u, amber)
    text(c, b.name, labelX + 9 * u, labelY - vSize * 0.74, amber, textSize, 'center', 'Space', 700)
    text(c, readout, labelX, labelY + vSize, paper, vSize)
  }
  impact(c, h) {
    const { ship: p, z, unit: u, sx, sy, w, phone } = this
    const left = (h.tick - p.tick) * DT
    if (left <= 0) return
    const col = damage[h.level],
      r = h.b.r * z
    const a = this.pos(h.b),
      future = this.pos(h)
    const x = a.x + r * Math.cos(h.a),
      y = a.y + r * Math.sin(h.a)
    const e = clipEdge(this, x, y, 16)
    line(c, col + '77', future.x, future.y, x, y, 1, [3, 6])
    stroke(c, col, future.x, future.y, 4 * u, 1.5)
    const d = 6 * u
    line(c, col, e.x - d, e.y - d, e.x + d, e.y + d, 2)
    line(c, col, e.x - d, e.y + d, e.x + d, e.y - d, 2)
    const tagW = phone ? 144 : 170 * u
    const near = h.b === this.game.nearest
    const labelX = near
      ? sx + (sx > w * 0.32 ? -1 : 1) * (tagW * 0.5 + (phone ? 45 : 90) * u)
      : e.x + (sx <= e.x ? -1 : 1) * (tagW * 0.5 + 22)
    const { x: tx, y: ty } = this.wide
      ? this.place(phone ? tagW / 2 + 8 : tagW / 2 + 40, phone ? 463 : 280 * u, tagW, 46 * u)
      : this.place(labelX, near ? sy + 50 * u : e.y + 24 * u, tagW, 46 * u)
    line(c, col + '99', e.x, e.y, tx, ty, 1, [3, 4])
    const warn = left <= 4 && h.level !== 'SAFE'
    panel(
      c,
      tx - tagW * 0.5,
      ty - 23 * u,
      tagW,
      46 * u,
      warn ? '#400f1eee' : '#090e21ec',
      warn ? col : col + '66',
    )
    text(c, h.b.name + ' · ' + h.level, tx, ty - 8 * u, col, 12 * u)
    text(c, left.toFixed(1) + 's   ' + Math.round(h.speed) + ' m/s', tx, ty + 9 * u, paper, 12 * u)
  }
  inset(c, t) {
    const { w, h, ship: p, game, phone, unit: u } = this
    const r = phone ? 44 : 68 * u
    const x = w - r - (phone ? 12 : 32 * u),
      y = phone ? 247 : h * 0.38
    c.save()
    c.beginPath()
    c.arc(x, y, r, 0, TAU)
    c.clip()
    rectFill(c, x - r, y - r, 2 * r, 2 * r, '#040a1cf2')
    const angle = game.near.normal,
      z = r * 0.021
    if (game.near.alt < 42) {
      const d = (game.near.alt + 17 + game.nearest.r) * z
      const nx = x - Math.cos(angle) * d,
        ny = y - Math.sin(angle) * d
      circle(c, '#363f6b', nx, ny, game.nearest.r * z)
      stroke(c, dim, nx, ny, game.nearest.r * z, 2)
    }
    for (let i = 0; i < 24; i++) {
      const a = (i * TAU) / 24,
        len = i % 6 ? 5 : 11
      line(
        c,
        i % 6 ? '#7191b480' : dim,
        x + (r - len) * Math.cos(a),
        y + (r - len) * Math.sin(a),
        x + r * Math.cos(a),
        y + r * Math.sin(a),
        1,
      )
    }
    const l = game.local
    if (l.speed > 1) {
      const a = Math.atan2(l.vy, l.vx)
      pointer(c, x + Math.cos(a) * r * 0.79, y + Math.sin(a) * r * 0.79, a, 5 * u, mint)
    }
    rocket(c, x, y, 34 * z, p, t)
    c.restore()
    stroke(c, '#a2bce487', x, y, r, 1.2)
    const degrees = Math.round((((p.heading * 180) / Math.PI + 90) % 360) + 360) % 360
    text(c, String(degrees).padStart(3, 0) + '°', x, y + r + 14, paper, 12 * u)
  }
  paint(game, plot, t, dt, systemView) {
    const c = this.ctx,
      p = (this.ship = game.ship)
    this.game = game
    this.updateCamera(game, plot, dt, systemView)
    const { w, h, z, sx, sy, unit: u } = this
    sky(c, w, h, p, t, game.system.depth)
    const fade = clamp((0.24 - z) / 0.196, 0, 1)
    if (fade) rectFill(c, 0, 0, w, h, 'rgba(2,6,21,' + fade * 0.82 + ')')
    const s = game.system
    this.names = []
    const size = Math.max(26 * u, 34 * z)
    this.boxes = [{ x: sx, y: sy, w: size + 18, h: size + 25 }]
    if (!this.phone) {
      this.boxes.push({ x: w / 2, y: h - this.controls - 130 * u, w: 440 * u, h: 116 * u })
      if (game.ground) this.boxes.push({ x: w / 2, y: h * 0.808 - 30 * u, w: 400 * u, h: 70 * u })
    }
    if (z * 34 < 29 * u) {
      this.boxes.push(
        this.phone
          ? { x: w - 56, y: 254, w: 108, h: 115 }
          : { x: w - 100 * u, y: h * 0.38, w: 150 * u, h: 174 * u },
      )
    }
    if (!this.phone) this.boxes.push({ x: 140 * u, y: 110 * u, w: 280 * u, h: 220 * u })
    const sets = [s]
    if (game.target.b.sys !== s) sets.push(game.target.b.sys)
    if (!systemView && z < 0.2 && Math.max(Math.abs(p.x - s.x), Math.abs(p.y - s.y)) > 6900) {
      for (const sys of game.world.neighbors(s)) {
        if (sets.includes(sys)) continue
        const a = this.pos(sys)
        if (a.x + z * 9800 > 0 && a.x - z * 9800 < w && a.y + z * 9800 > 0 && a.y - z * 9800 < h) {
          game.world.show(sys, game.time)
          sets.push(sys)
        }
      }
    }
    const overview = (this.wide = z < this.minZoom * 1.8)
    for (const current of sets)
      for (const b of current.places) {
        if (b === game.target.b || (z < 0.47 && !b.reach)) this.orbit(c, b, b === game.target.b)
      }
    for (const current of sets) for (const b of current.places) this.drawBody(c, b, t, overview)
    if (overview)
      for (const { x, y, r } of this.names) this.boxes.push({ x, y, w: r * 2 + 8, h: r * 2 + 8 })
    this.drawPath(c, plot)
    if (!game.dead) {
      this.lastLive = t
      if (!game.ground && size < 32 * u) stroke(c, '#cfe8ff69', sx, sy, 19 * u, 1, [9, 6])
      this.shipMarks(c, sx, sy, size, t)
      this.target(c, game.target.b)
      if (plot?.hit) this.impact(c, plot.hit)
      if (z * 34 < 29 * u) this.inset(c, t)
      this.drawNames(c)
    } else {
      const age = t - this.lastLive || 0
      c.save()
      c.globalCompositeOperation = 'lighter'
      c.globalAlpha = clamp(1 - age / 0.66, 0, 1)
      glow(c, sx, sy, 70 + age * 120, '#ff5b17')
      stroke(c, '#ffc669', sx, sy, age * 148 + 1, 2.5)
      for (let i = 0; i < 38; i++) {
        const angle = i * 2.39996,
          dist = (age + 0.03) * (60 + (i % 13) * 13)
        const x = sx + Math.cos(angle) * dist,
          y = sy + Math.sin(angle) * dist
        rectFill(c, x, y, 3 + (i % 4), 2 + (i % 3), i % 3 ? amber : paper)
      }
      c.restore()
    }
  }
}
function rectFill(c, x, y, w, h, col) {
  c.fillStyle = col
  c.fillRect(x, y, w, h)
}
