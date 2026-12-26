import { TAU, random, clamp } from './universe.js'

const images = {}
export async function loadArt() {
  await Promise.all(
    ['veil', 'rhea', 'regolith'].map(async (n) => {
      const img = new Image()
      img.src = new URL('./art/' + n + '.png', import.meta.url)
      await img.decode()
      images[n] = img
    }),
  )
  images.landscape = landscape(images.regolith)
  images.pad = sprite(504, 162, drawPad)
  images.ship = sprite(40, 64, drawShip)
}
function sprite(w, h, paint) {
  const c = document.createElement('canvas')
  c.width = w
  c.height = h
  const g = c.getContext('2d', { willReadFrequently: true })
  if (paint) paint(g)
  return c
}
export function glow(c, x, y, r, color, a = 1) {
  const g = c.createRadialGradient(x, y, 0, x, y, r)
  g.addColorStop(0, color)
  g.addColorStop(1, 'transparent')
  c.save()
  c.globalAlpha *= a
  c.fillStyle = g
  c.fillRect(x - r, y - r, r * 2, r * 2)
  c.restore()
}
function poly(c, fill, ...pts) {
  c.fillStyle = fill
  c.beginPath()
  c.moveTo(pts[0], pts[1])
  for (let i = 2; i < pts.length; i += 2) c.lineTo(pts[i], pts[i + 1])
  c.closePath()
  c.fill()
}
function rect(c, color, x, y, w, h) {
  c.fillStyle = color
  c.fillRect(x, y, w, h)
}
function line(c, color, x, y, u, v, width = 1) {
  c.strokeStyle = color
  c.lineWidth = width
  c.beginPath()
  c.moveTo(x, y)
  c.lineTo(u, v)
  c.stroke()
}
export function circle(c, color, x, y, r) {
  c.fillStyle = color
  c.beginPath()
  c.arc(x, y, r, 0, TAU)
  c.fill()
}

// Wrap the near-field regolith around the body once at startup. Keep the
// same longitude at every scale, including in the attitude monitor.
function landscape(source) {
  const w = source.width,
    h = source.height,
    N = 2656,
    R = N * 0.456
  const src = sprite(w, h).getContext('2d')
  src.drawImage(source, 0, 0)
  const pixels = src.getImageData(0, 0, w, h).data
  const cv = sprite(N, N),
    ctx = cv.getContext('2d'),
    img = ctx.createImageData(N, N)
  const out = img.data
  for (let y = 0; y < N; y++)
    for (let x = 0; x < N; x++) {
      const dx = x - N / 2,
        dy = y - N / 2
      const v = 184 + Math.round((R - Math.sqrt(dx * dx + dy * dy)) * 1.8)
      if (v < 0 || v >= h) continue
      const u = Math.floor((((Math.atan2(dx, -dy) / TAU) * 6 + 3.5) % 1) * w)
      const a = (v * w + u) * 4,
        b = (y * N + x) * 4
      out[b] = pixels[a]
      out[b + 1] = pixels[a + 1]
      out[b + 2] = pixels[a + 2]
      out[b + 3] = pixels[a + 3] * Math.min(1, (h - v) / 145)
    }
  ctx.putImageData(img, 0, 0)
  return cv
}
const night = '#070c21',
  ink = '#141931',
  steel = '#485682',
  lit = '#aabadd',
  white = '#f2f9ff',
  red = '#ed4c26',
  orange = '#ff842e',
  amber = '#ffd78a',
  blue = '#5be9ff'
function drawShip(c) {
  const box = (...args) => rect(c, ...args)
  // Landing skids, carbon braces and the flared nozzle.
  for (let i = 0; i < 2; i++) {
    c.save()
    if (i) {
      c.translate(40, 0)
      c.scale(-1, 1)
    }
    line(c, night, 12, 45, 5, 62, 3)
    line(c, lit, 12, 45, 5, 61, 1.5)
    box(night, 1, 61, 10, 3)
    box(steel, 2, 61, 8, 1)
    poly(c, night, 12, 30, 2, 43, 1, 58, 8, 57, 16, 49)
    poly(c, i ? '#bc2e22' : red, 13, 32, 3, 44, 2, 56, 8, 54, 15, 45)
    poly(c, i ? red : orange, 12, 33, 3, 44, 3, 50, 6, 45, 13, 40)
    box(amber, 3, 45, 1, 6)
    box(ink, 3, 53, 5, 2)
    c.restore()
  }
  poly(c, night, 15, 49, 25, 49, 28, 60, 12, 60)
  poly(c, steel, 16, 51, 23, 51, 25, 58, 13, 58)
  box(ink, 18, 53, 2, 6)
  box(ink, 22, 53, 2, 6)
  box(steel, 11, 58, 18, 2)
  box(orange, 13, 59, 14, 1)
  // Hull silhouette, in 1-pixel horizontal runs.
  for (let j = 0; j < 54; j++) {
    const w = Math.round(
      j < 9 ? 1 + j * 0.61 : j < 19 ? 6 + (j - 9) * 0.32 : j < 44 ? 10 : 10 - (j - 44) * 0.34,
    )
    const nose = j < 12 || j === 14 || (j >= 47 && j < 51)
    box(night, 19 - w, 1 + j, 2 * w + 2, 1)
    box(nose ? '#992338' : '#53648c', 20 - w, 1 + j, 2 * w, 1)
    box(nose ? red : '#b9c9e1', 20 - w, 1 + j, Math.round(w * 1.61), 1)
    box(nose ? orange : white, 20 - w, 1 + j, Math.round(w * 1.1), 1)
    if (w > 4) box(nose ? amber : '#d5e8fc', 20 - w, 1 + j, 1, 1)
  }
  box(ink, 10, 23, 20, 4)
  box(steel, 10, 23, 19, 1)
  circle(c, night, 20, 25, 8)
  circle(c, steel, 20, 25, 7)
  circle(c, ink, 20, 25, 6)
  circle(c, '#105297', 20, 25, 5)
  circle(c, '#06c8ef', 19, 24, 4)
  box(white, 17, 22, 3, 2)
  box(blue, 20, 27, 3, 1)
  box(steel, 10, 35, 20, 1)
  box(lit, 11, 35, 12, 1)
  box(ink, 13, 38, 3, 6)
  box(blue, 13, 39, 2, 2)
  box(red, 22, 38, 3, 5)
  box(orange, 22, 38, 1, 5)
  for (const x of [9, 28]) {
    box(steel, x, 18, 3, 4)
    box(lit, x, 18, 3, 1)
    box(ink, x, 43, 3, 4)
  }
  box(ink, 13, 52, 14, 2)
  box(lit, 14, 52, 6, 1)
}
export function rocket(c, x, y, h, ship, t) {
  c.save()
  c.translate(x, y)
  c.rotate(ship.heading + Math.PI / 2)
  c.scale(h / 64, h / 64)
  const f = ship.throttle
  if (f) {
    const len = (10 + f * 46) * (0.95 + 0.07 * Math.sin(162 * t))
    c.globalCompositeOperation = 'lighter'
    glow(c, 0, 27 + len * 0.26, 19 + f * 20, '#fa4a09', 0.9 * f)
    poly(c, '#ff4d16', -7, 26, 7, 26, 6, 36, 3, 30 + len * 0.63, 0, 28 + len, -4, 26 + len * 0.6)
    poly(c, '#ffce43', -6, 26, 6, 26, 5, 34, 0, 28 + len * 0.78, -5, 35)
    poly(c, '#fffeed', -4, 26, 4, 26, 0, 28 + len * 0.52)
    c.globalCompositeOperation = 'source-over'
  }
  c.imageSmoothingEnabled = h < 55 || h > 135
  c.drawImage(images.ship, -20, -32)
  if (Math.abs(ship.rcs) > 0.005) {
    for (const s of [-1, 1]) {
      c.save()
      c.translate(0, -12 * s)
      c.scale(-Math.sign(ship.rcs) * s, 1)
      const len = 16 * Math.abs(ship.rcs) * (0.9 + 0.12 * Math.sin(t * 98))
      glow(c, 12, 0, 10, '#49dcff', 0.7 * Math.abs(ship.rcs))
      poly(c, blue, 10, -2, 11 + len, 0, 10, 2)
      poly(c, white, 10, -1.4, 11 + len * 0.66, 0, 10, 1.4)
      c.restore()
    }
  }
  c.restore()
}
function drawPad(c) {
  c.translate(252, 118)
  const box = (...a) => rect(c, ...a),
    l = (...a) => line(c, ...a)
  const rand = random(15)
  // Cabling, storage tanks and the service gantry.
  for (const [x, y, u, v] of [
    [-194, 15, -65, -68],
    [-138, 10, -52, -42],
    [59, 9, 152, 12],
    [-66, -59, -43, 5],
  ]) {
    c.strokeStyle = night
    c.lineWidth = 1.4
    c.beginPath()
    c.moveTo(x, y)
    c.quadraticCurveTo((x + u) / 2, Math.max(y, v) + 25, u, v)
    c.stroke()
  }
  for (let x = -133; x < -86; x += 15) {
    const y = -((rand() * 18) | 0)
    box(night, x - 1, y, 15, 16 - y)
    box(steel, x, y, 12, 14 - y)
    circle(c, steel, x + 6, y, 6)
    box(lit, x + 2, y - 3, 4, 17 - y)
    box(white, x + 3, y - 2, 1, 15 - y)
    box(ink, x, y, 12, 2)
    box(red, x, y + 4, 12, 3)
  }
  for (let i = 0; i < 5; i++) {
    const y = -77 + i * 17
    box(ink, -72, y, 15, 17)
    l(steel, -71, y, -58, y + 16, 2)
    l(steel, -58, y, -71, y + 16, 2)
    box(night, -74, y, 3, 20)
    box(lit, -74, y, 1, 17)
    box(steel, -58, y, 4, 18)
    box(lit, -55, y, 1, 17)
    box(steel, -74, y, 21, 3)
    box(lit, -74, y, 21, 1)
    box(ink, -76, y + 3, 2, 14)
    box(red, -58, y + 2, 3, 5)
    box(blue, -65, y + 2, 2, 1)
  }
  for (let y = -75; y < 0; y += 4) box(steel, -80, y, 5, 1)
  box(ink, -81, -86, 1, 89)
  box(lit, -80, -82, 1, 83)
  box(steel, -66, -100, 2, 28)
  box(lit, -66, -100, 1, 28)
  box(ink, -72, -92, 2, 17)
  box(white, -73, -87, 3, 4)
  box(red, -68, -99, 5, 3)
  for (const y of [-69, -39]) {
    box(night, -80, y, 43, 6)
    box(steel, -80, y, 43, 3)
    box(lit, -78, y, 42, 1)
    box(amber, -45, y + 2, 7, 1)
    l(ink, -56, y + 11, -43, y + 4, 3)
    for (let x = -80; x < -37; x += 7) box(lit, x, y - 6, 1, 6)
    box(lit, -80, y - 6, 43, 1)
  }
  box(lit, -72, -82, 18, 8)
  box(ink, -70, -80, 14, 3)
  box(blue, -68, -80, 6, 2)
  // Radio dish and generator.
  l(ink, 125, 15, 134, -12, 4)
  l(ink, 145, 15, 134, -12, 4)
  l(lit, 125, 15, 134, -12, 1)
  l(steel, 145, 15, 134, -12, 1)
  c.save()
  c.translate(134, -12)
  c.rotate(-0.65)
  c.beginPath()
  c.ellipse(0, -5, 16, 10, 0, 0, Math.PI)
  c.fillStyle = steel
  c.fill()
  box(lit, -16, -5, 32, 3)
  box(white, -15, -5, 29, 1)
  l(lit, -12, -5, 0, -15)
  l(lit, 12, -5, 0, -15)
  box(red, -1, -16, 3, 3)
  c.restore()
  for (const x of [-178, -158, -112, -89, 87, 106, 154, 171]) {
    let y = 4 + Math.floor(rand() * 9)
    box(night, x, y, 19, 14)
    box(steel, x + 1, y, 17, 10)
    box(lit, x, y, 19, 1)
    box(ink, x + 3, y + 3, 13, 5)
    box(x === 87 ? orange : blue, x + 4, y + 4, 6, 1)
  }
  // Small orange pennant.
  box(ink, 64, -51, 3, 69)
  box(lit, 64, -51, 1, 66)
  box(white, 64, -51, 2, 2)
  poly(c, red, 66, -48, 91, -46, 87, -40, 91, -34, 66, -36)
  poly(c, orange, 66, -48, 83, -46, 78, -35, 66, -36)
  poly(c, white, 71, -45, 74, -45, 77, -41, 81, -44, 84, -44, 76, -38)
  // Platform trusses, hazard paint and lamps.
  for (let i = 0; i < 9; i++) {
    const x = -54 + 12 * i
    box(ink, x, 4, 11, 20)
    l(steel, x, 4, x + 11, 22, 2)
    l(steel, x + 11, 4, x, 22, 2)
    box(night, x, 20, 12, 5)
    box(steel, x, 19, 12, 1)
  }
  box(night, -60, 0, 120, 10)
  box(steel, -59, 1, 118, 4)
  box(white, -58, 0, 116, 1)
  for (let i = 0; i < 14; i++) {
    const x = -55 + 8 * i
    poly(c, i < 3 || i > 10 ? orange : ink, x, 1, x + 5, 1, x + 3, 5, x - 2, 5)
    box(i % 2 ? amber : blue, x, 7, 4, 1)
  }
  box(ink, -12, 4, 24, 17)
  box(steel, -10, 6, 20, 11)
  box(night, -8, 7, 16, 9)
  box(white, -5, 8, 5, 7)
  box(night, -4, 9, 3, 5)
  box(white, 3, 8, 2, 7)
  box(white, 2, 9, 2, 1)
  for (const x of [-54, 53]) {
    box(steel, x, -10, 2, 10)
    box(red, x - 1, -12, 4, 4)
    box(amber, x, -11, 2, 2)
  }
}

export function platform(c, x, y, angle, size, t) {
  if (size < 4) return
  c.save()
  c.translate(x, y)
  c.rotate(angle + Math.PI / 2)
  c.scale(size / 64, size / 64)
  c.save()
  c.translate(4, 24)
  c.scale(1, 0.065)
  glow(c, 0, 0, 205, '#05071b', 0.93)
  c.restore()
  c.imageSmoothingEnabled = size < 70
  c.drawImage(images.pad, -252, -118)
  for (const [u, v] of [
    [-65, -98],
    [-53, -10],
    [54, -10],
    [104, -25],
  ]) {
    const f = 0.54 + 0.46 * Math.sin(t * 4.8 + u * 0.02)
    glow(c, u, v, 10, '#ff4520', f)
    rect(c, f > 0.38 ? amber : red, u - 1, v - 1, 2, 2)
  }
  c.restore()
}

const field = random(928)
const stars = Array.from({ length: 240 }, () => [field(), field(), field(), field() * TAU])
export function sky(c, w, h, ship, t, depth) {
  c.fillStyle = '#030615'
  c.fillRect(0, 0, w, h)
  const img = images.veil,
    k = Math.max(w / img.width, h / img.height)
  const a = img.width * k,
    b = img.height * k
  c.save()
  c.globalAlpha = 0.73
  c.drawImage(img, (w - a) * 0.5, (h - b) * 0.5, a, b)
  c.globalAlpha = 1
  if (depth) {
    const tone = ['#851655', '#06499a', '#274715', '#5d2584'][depth % 4]
    rect(c, tone + '33', 0, 0, w, h)
  }
  const slim = w < h * 0.95
  for (const [u, v, size, phase] of stars) {
    const x = (u * w - ship.x * 0.013 * size) % w,
      y = (v * h - ship.y * 0.013 * size) % h
    c.globalAlpha = (0.68 + Math.sin(t * 1.55 + phase) * 0.28) * size
    const px = x < 0 ? x + w : x,
      py = y < 0 ? y + h : y
    rect(c, '#c8e4ff', px, py, 1 + size, 1 + size)
    if (size > 0.947) {
      rect(c, '#a8caff', px - 2, py + 0.5, 6, 1)
      rect(c, white, px + 0.5, py - 2, 1, 6)
      glow(c, px, py, 10, '#749eff', 0.5)
    }
  }
  // Distant ring world in the skybox, far beyond this orbital plane.
  const d = slim ? Math.min(h * 0.108, w * 0.237) : Math.min(h * 0.202, w * 0.16)
  const x = w * (slim ? 0.207 : 0.265) - d * 0.06 * Math.sin(ship.x * 0.0002)
  const y = h * (slim ? 0.329 : 0.331) - d * 0.06 * Math.cos(ship.y * 0.00022)
  c.globalAlpha = 0.98
  glow(c, x, y, d * 0.84, '#c45784', 0.4)
  c.drawImage(images.rhea, x - d * 0.804, y - d * 0.537, d * 1.634, d * 1.089)
  c.globalAlpha = 1
  const moonD = d * 0.082
  const mx = x - d * 0.69,
    my = y - d * 0.416
  circle(c, '#ffdfbd', mx, my, moonD)
  circle(c, '#9c5e78', mx + 0.09 * moonD, my + 0.09 * moonD, 0.94 * moonD)
  circle(c, '#382746', mx + 0.3 * moonD, my + 0.22 * moonD, 0.82 * moonD)
  c.restore()
}

const palettes = {
  slate: ['#27233f', '#696698', '#c6d7fb'],
  ice: ['#182b54', '#5baddf', '#defcff'],
  sand: ['#43284c', '#d78063', '#ffe6a1'],
  ocean: ['#131865', '#1abbc4', '#bdf6d6'],
  cloud: ['#292564', '#6476e5', '#dddfff'],
  amber: ['#61214c', '#ee8649', '#ffe490'],
  amethyst: ['#302059', '#bf65dc', '#ffb4cf'],
  ember: ['#481a40', '#e2402b', '#ffbd43'],
  blueSun: ['#144dda', '#34cfff', '#defffb'],
  pinkSun: ['#da1433', '#ff70c1', '#ffebe7'],
  ivorySun: ['#904df6', '#b297ff', '#ffeeff'],
  star: ['#f14b2d', '#ffae31', '#fffbd0'],
}
export function color(b) {
  return palettes[b.tint || b.art]?.[1] || amber
}
function rgb(hex) {
  return [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16))
}
const textures = new WeakMap()
function globe(b) {
  const size = 280,
    cv = sprite(size, size),
    ctx = cv.getContext('2d')
  const img = ctx.createImageData(size, size),
    data = img.data
  const rnd = random(b.seed),
    star = b.art === 'star'
  const colors = palettes[b.tint || b.art].map(rgb)
  const craters = Array.from({ length: 56 }, () => [
    rnd() * 2 - 1,
    rnd() * 2 - 1,
    0.01 + rnd() ** 3 * 0.138,
  ])
  const shift = rnd() * 10,
    dark = [9, 11, 36]
  for (let j = 0; j < size; j++)
    for (let i = 0; i < size; i++) {
      const x = ((i + 0.5) * 2) / size - 1,
        y = ((j + 0.5) * 2) / size - 1,
        z = Math.sqrt(1 - x * x - y * y)
      if (!z) continue
      const edge = (1 - z) ** 3
      const lat = Math.asin(y) * 22 + x * 4 + z + shift
      const rock = b.type === 'Moon' || b.art === 'slate'
      const band =
        Math.sin(lat + Math.sin(x * 10 + y * 4 + shift) * 0.6) +
        0.62 * Math.sin(lat * 2.5 + z) +
        0.36 * Math.sin(lat * 5 + x * 6)
      let v = 0.98 + band * (rock ? 0.08 : 0.33) + 0.1 * Math.sin(z * 9 + y * 4) + 0.15 * (rnd() - 0.5)
      if (rock)
        for (const [u, q, r] of craters) {
          const d = ((x - u) ** 2 + (y - q) ** 2) / r ** 2
          if (d < 1.22) v += d > 1 ? 0.3 : d < 0.64 ? -0.16 : x - u + y - q > 0 ? 0.35 : -0.44
        }
      let light = clamp((-x * 0.58 - y * 0.55 + z * 0.44) * 2.1 + 0.14, 0.04, 1)
      v += light * 0.19 + edge * 0.57
      if (star) {
        v = 1.9 - z ** -1 * 0.18 + band * 0.09 + rnd() * 0.17
        light = 1
      }
      v = clamp(Math.round(v * 6) / 6, 0, 2)
      const f = v > 1 ? v - 1 : v,
        k = v > 1 ? 1 : 0
      const a = (i + size * j) * 4
      for (let l = 0; l < 3; l++) {
        const m = colors[k][l] * (1 - f) + colors[k + 1][l] * f
        data[a + l] = dark[l] + (m - dark[l]) * (light * 0.97 + edge * 0.26)
      }
      data[a + 3] = 255
    }
  ctx.putImageData(img, 0, 0)
  return cv
}
function ring(c, x, y, r, front) {
  c.save()
  c.translate(x, y)
  c.rotate(-0.32)
  for (let i = 0; i < 8; i++) {
    c.strokeStyle = [lit, steel, '#968db7', steel, ink, lit, white, lit][i]
    c.globalAlpha *= 0.75
    c.lineWidth = Math.max(0.45, r * 0.029)
    c.beginPath()
    c.ellipse(
      0,
      0,
      r * (1.31 + 0.052 * i),
      r * (1.31 + 0.052 * i) * 0.21,
      0,
      front ? 0 : Math.PI,
      front ? Math.PI : TAU,
    )
    c.stroke()
    c.globalAlpha /= 0.75
  }
  c.restore()
}
export function body(c, b, x, y, r, detail = true) {
  if (r < 1) return
  c.save()
  const sun = b.type === 'Star'
  const d = detail && !sun ? clamp((r - 270) / 390, 0, 1) : 0
  if (b.rings && d < 0.75) ring(c, x, y, r, false)
  const width = sun ? r * 1.85 : Math.min(160, r * 0.38)
  const halo = c.createRadialGradient(x, y, r * 0.96, x, y, r + width)
  const tint = sun ? color(b) : b.art === 'slate' ? '#458cff' : color(b)
  halo.addColorStop(0, tint + (sun ? 'f2' : 'aa'))
  halo.addColorStop(0.28, tint + (sun ? '63' : '2a'))
  halo.addColorStop(1, tint + '00')
  c.fillStyle = halo
  c.fillRect(x - r - width, y - r - width, 2 * (r + width), 2 * (r + width))
  if (d < 1) {
    if (!textures.has(b)) textures.set(b, globe(b))
    const disk = textures.get(b)
    c.imageSmoothingEnabled = r < 130
    c.drawImage(disk, x - r, y - r, 2 * r, 2 * r)
  }
  if (b.rings && d < 0.75) ring(c, x, y, r, true)
  if (d > 0) {
    c.globalAlpha = d
    const rim = c.createRadialGradient(x, y, r - 1, x, y, r + width)
    rim.addColorStop(0, '#799dffb0')
    rim.addColorStop(0.4, '#485edd35')
    rim.addColorStop(1, '#2858fb00')
    c.fillStyle = rim
    c.fillRect(x - r - width, y - r - width, 2 * (r + width), 2 * (r + width))
    circle(c, '#10122c', x, y, r)
    c.imageSmoothingEnabled = true
    const radius = r / 0.912
    c.drawImage(images.landscape, x - radius, y - radius, radius * 2, radius * 2)
    if (b.art !== 'slate') {
      c.globalCompositeOperation = 'screen'
      circle(c, tint + '40', x, y, r)
    }
  }
  c.restore()
}

export function satellite(c, x, y, w, t, angle) {
  c.save()
  c.translate(x, y)
  c.rotate(angle)
  const z = w / 68
  c.scale(z, z)
  const box = (...a) => rect(c, ...a)
  box(ink, -33, -2, 66, 5)
  box(lit, -33, -1, 66, 2)
  for (let u of [-33, 12]) {
    box(night, u - 1, -10, 23, 21)
    box('#8fbff4', u, -9, 21, 18)
    box('#3158bc', u + 1, -8, 19, 16)
    for (let i = 0; i < 3; i++)
      for (let k = 0; k < 3; k++) {
        box('#172d79', u + 1 + i * 6, -8 + k * 5, 5, 4)
        box('#4e90fc', u + 1 + i * 6, -8 + k * 5, 5, 1)
      }
    box(white, u, -9, 21, 1)
  }
  box(night, -8, -9, 16, 19)
  box(lit, -7, -9, 14, 16)
  box(white, -7, -9, 14, 4)
  box(steel, -7, 4, 14, 3)
  box(orange, -7, -3, 14, 5)
  box(red, 2, -3, 5, 5)
  box(lit, -1, -15, 2, 6)
  box(white, -6, -15, 12, 2)
  box(steel, -3, -13, 6, 2)
  box(lit, -3, 9, 6, 4)
  box(blue, -2, 12, 4, 1)
  box(ink, -5, -7, 4, 3)
  const flash = Math.sin(t * 5) ** 2
  glow(c, 0, -16, 11, '#ff672b', flash)
  box(flash > 0.56 ? amber : red, -1, -17, 3, 2)
  c.restore()
}
