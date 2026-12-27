'use strict'
const canvas = document.querySelector('#view'),
  ctx = canvas.getContext('2d')
let W,
  H,
  D,
  mobile,
  cam,
  zoom,
  F,
  px,
  py,
  clock = 0
const mint = '#67ffda',
  gold = '#ffc278',
  white = '#edf1ff',
  lilac = '#b7bbdf',
  red = '#ff7965'
function buffer(w, h = w) {
  let c = document.createElement('canvas')
  c.width = w
  c.height = h
  return c
}
function hash(x, y) {
  let n = Math.imul(x, 374761393) + Math.imul(y, 668265263)
  n = Math.imul(n ^ (n >>> 13), 1274126177)
  return ((n ^ (n >>> 16)) >>> 0) / 4294967296
}
function noise(x, y) {
  let i = Math.floor(x),
    j = Math.floor(y),
    a = x - i,
    b = y - j
  a = a * a * (3 - 2 * a)
  b = b * b * (3 - 2 * b)
  return (
    (hash(i, j) * (1 - a) + hash(i + 1, j) * a) * (1 - b) +
    (hash(i, j + 1) * (1 - a) + hash(i + 1, j + 1) * a) * b
  )
}
function cloud(x, y) {
  return (
    noise(x, y) * 0.48 +
    noise(x * 2, y * 2) * 0.25 +
    noise(x * 4, y * 4) * 0.14 +
    noise(x * 9, y * 9) * 0.08 +
    noise(x * 21, y * 21) * 0.05
  )
}
function backdrop() {
  let sky = document.querySelector('#sky'),
    w = (sky.width = Math.round(W / 1.65)),
    h = (sky.height = Math.round(H / 1.65)),
    c = sky.getContext('2d'),
    im = c.createImageData(w, h)
  sky.style.imageRendering = 'pixelated'
  for (let y = 0; y < h; y++)
    for (let x = 0; x < w; x++) {
      let u = x / w,
        v = y / h,
        i = (y * w + x) * 4,
        m = cloud(8 * u + 42, 6 * v + 8),
        a = cloud(5 * u + 4 * m, 4 * v + m)
      let band = Math.max(0, 1 - abs(v + 0.53 * u - 0.74 + 0.6 * (m - 0.5)) * 2.45)
      let t = Math.floor(22 * band ** 1.7 * a * a) / 22,
        b = cloud(3 * u, 4 * v + 7),
        pink = noise(u * 6, v * 4)
      im.data[i] = 6 + 12 * b + t * (68 + 112 * pink)
      im.data[i + 1] = 8 + 12 * b + t * (40 + 38 * (1 - pink))
      im.data[i + 2] = 26 + 35 * b + t * 154
      im.data[i + 3] = 255
    }
  c.putImageData(im, 0, 0)
  for (let i = 0; i < (w * h) / 152; i++) {
    let x = Math.floor(random() * w),
      y = Math.floor(random() * h),
      r = random()
    c.fillStyle = [white, '#a9caff', '#ffc1a9', '#d0afff'][i % 4]
    c.globalAlpha = 0.18 + 0.8 * r
    c.fillRect(x, y, r > 0.96 ? 2 : 1, r > 0.96 ? 2 : 1)
    if (r > 0.993) {
      c.globalAlpha = 0.7
      c.fillRect(x - 2, y, 6, 1)
      c.fillRect(x, y - 3, 1, 8)
      c.globalAlpha = 0.13
      c.fillRect(x - 1, y - 1, 3, 3)
    }
  }
}
function texture(b) {
  let size = b.id === 1 ? 896 : 320,
    c = buffer(size),
    g = c.getContext('2d'),
    im = g.createImageData(size, size)
  let rgb = b.color.match(/\w\w/g).map((x) => parseInt(x, 16))
  for (let j = 0; j < size; j++)
    for (let i = 0; i < size; i++) {
      let x = (i * 2) / size - 1,
        y = (j * 2) / size - 1,
        r = hypot(x, y)
      if (r > 1) continue
      let z = sqrt(1 - r * r),
        u = atan2(x, -y) * 100,
        v = (1 - r) * 100,
        idx = 4 * (j * size + i)
      let q = cloud(u * 0.105 + b.seed, v * 0.23),
        l = cloud(u * 0.04, v * 0.06 + b.seed)
      let light = clamp(0.34 - 0.44 * x - 0.54 * y + 0.26 * z, 0, 1),
        a
      if (b.id === 1) {
        let depth = v + q * 9 + l * 10
        a =
          depth < 12
            ? 1.04
            : depth < 16
              ? 0.78
              : depth < 20
                ? 0.52
                : depth < 26
                  ? 0.32
                  : depth < 33
                    ? 0.21
                    : 0.11
        a += Math.round((q - 0.5) * 6) * 0.055 + (noise(u * 1.8, v * 1.8) > 0.86 ? 0.14 : 0)
        if (v < 0.55) a = 1.48
        else if (v < 1.4) a = 1.12
        else if (v < 3) a = 0.93
        a *= 0.65 + 0.35 * light
      } else {
        let h = cloud(x * 4 + b.seed, y * 5 + 4)
        let stripe = noise(3 * x + b.seed, 27 * (y + 0.25 * x + 0.08 * x * x) + h * 3)
        a = Math.round(9 * (light * (0.54 + 0.64 * stripe + 0.34 * h) + 0.12 * q)) / 9
        if (b.id === 0) a = 0.9 + h * 0.55
        if (r > 0.976) a += 0.45
      }
      for (let k = 0; k < 3; k++)
        im.data[idx + k] = [10, 13, 38][k] + rgb[k] * a + (a > 1 ? (a - 1) * 180 : 0)
      im.data[idx + 3] = 255
    }
  g.putImageData(im, 0, 0)
  return c
}
function line(x, y, u, v, color, width = 1) {
  ctx.beginPath()
  ctx.moveTo(x, y)
  ctx.lineTo(u, v)
  ctx.strokeStyle = color
  ctx.lineWidth = width
  ctx.stroke()
}
function circle(x, y, r, color, fill = false) {
  ctx.beginPath()
  ctx.arc(x, y, r, 0, tau)
  if (fill) {
    ctx.fillStyle = color
    ctx.fill()
  } else {
    ctx.strokeStyle = color
    ctx.lineWidth = 1
    ctx.stroke()
  }
}
function glow(x, y, r, color) {
  let g = ctx.createRadialGradient(x, y, 0, x, y, r)
  g.addColorStop(0, color)
  g.addColorStop(1, color.slice(0, 7) + '00')
  circle(x, y, r, g, true)
}
function rect(x, y, w, h, c) {
  ctx.fillStyle = c
  ctx.fillRect(x, y, w, h)
}
function label(str, x, y, col = white, size = mobile ? 11 : 14, align = 'center') {
  ctx.font = size + 'px plex, monospace'
  ctx.textAlign = align
  ctx.textBaseline = 'middle'
  ctx.lineWidth = 4
  ctx.strokeStyle = '#0b0f26cc'
  ctx.lineJoin = 'round'
  ctx.strokeText(str, x, y)
  ctx.fillStyle = col
  ctx.fillText(str, x, y)
}
function X(x) {
  return W / 2 + (x - cam.x) * zoom
}
function Y(y) {
  return H / 2 + (y - cam.y) * zoom
}
function planet(b) {
  let x = X(b.x),
    y = Y(b.y),
    r = b.r * zoom,
    ring = b.type === 'ring' || b.type === 'relay'
  if (x < -2 * r || y < -2 * r || x > W + 2 * r || y > H + 2 * r) return
  if (r < 4) {
    circle(x, y, 3, b.color, true)
    return
  }
  ctx.save()
  ctx.translate(x, y)
  let g = ctx.createRadialGradient(0, 0, r * 0.95, 0, 0, r * (b.id ? 1.32 : 2.7))
  g.addColorStop(0, b.color + 'bb')
  g.addColorStop(0.22, b.color + '33')
  g.addColorStop(1, b.color + '00')
  circle(0, 0, r * (b.id ? 1.32 : 2.7), g, true)
  function rings(a) {
    ctx.save()
    ctx.rotate(-0.29)
    for (let [k, w, c] of [
      [1.23, 0.08, '66'],
      [1.42, 0.19, 'bb'],
      [1.56, 0.035, 'ee'],
      [1.68, 0.02, 'aa'],
    ]) {
      ctx.beginPath()
      ctx.ellipse(0, 0, k * r, k * r * 0.19, 0, a, a + Math.PI)
      ctx.strokeStyle = (b.id === 2 ? '#ffcc96' : '#adcafa') + c
      ctx.lineWidth = Math.max(0.6, r * w * 0.44)
      ctx.stroke()
    }
    ctx.restore()
  }
  if (ring) rings(Math.PI)
  let base = bodies[b.id]
  base.img ??= texture(b)
  ctx.imageSmoothingEnabled = false
  ctx.drawImage(base.img, -r, -r, r * 2, r * 2)
  if (ring) rings(0)
  if (b.id === 1 && r > 85) {
    ctx.translate(0, -r)
    ctx.scale(r / 400, r / 400)
    port()
  }
  ctx.restore()
}
function port() {
  let dark = '#121831',
    steel = '#424769',
    lit = '#8b9dbb'
  // Habitats follow the local horizon.
  for (let i = -25; i <= 25; i++) {
    if (abs(i) < 3 || hash(i, 7) < 0.45) continue
    ctx.save()
    ctx.translate(0, 400)
    ctx.rotate(i * 0.067)
    ctx.translate(0, -400)
    let h = 4 + Math.floor(hash(i, 8) * 15)
    rect(-10, -h, 20, h + 2, dark)
    rect(-9, -h, 16, 2, lit)
    rect(-8, 2, 20, 3, '#175060')
    for (let j = -7; j < 8; j += 4) rect(j, 3 - h, 2, 2, j % 3 ? gold : mint)
    if (i % 2) {
      rect(3, -h - 10, 1, 10, steel)
      rect(3, -h - 11, 1, 2, red)
    }
    ctx.restore()
  }
  for (let side of [-1, 1]) {
    ctx.save()
    ctx.scale(side, 1)
    let h = side < 0 ? 48 : 24
    rect(32, -h, 7, h + 4, dark)
    rect(33, -h, 2, h, lit)
    for (let j = 4; j < h; j += 7) {
      rect(31, -j, 9, 2, steel)
      line(35, -j, 38, -j + 5, lit)
    }
    rect(35, -h - 12, 1, 12, lit)
    rect(34, -h - 13, 3, 2, red)
    glow(35, -h - 12, 9, '#ff574499')
    rect(29, -h, 13, 4, dark)
    rect(29, -h, 13, 1, lit)
    rect(31, -h + 2, 8, 1, gold)
    ctx.beginPath()
    ctx.moveTo(36, -h)
    ctx.quadraticCurveTo(49, 2, 80, -12)
    ctx.strokeStyle = dark
    ctx.lineWidth = 1
    ctx.stroke()
    ctx.restore()
  }
  rect(-42, 0, 84, 7, dark)
  rect(-42, -1, 84, 2, lit)
  rect(-32, 7, 64, 3, steel)
  for (let x = -37; x <= 37; x += 7) rect(x, 2, 4, 2, gold)
  for (let x of [-23, 23]) {
    rect(x, -3, 3, 2, mint)
    glow(x, -3, 9, '#64ffedbb')
  }
}
function rocket(x, y, k) {
  ctx.save()
  ctx.translate(x, y)
  ctx.rotate(ship.a + Math.PI / 2)
  ctx.scale(k, k)
  let dark = '#181936',
    shade = '#97a8c9',
    orange = '#ff6049'
  if (ship.p) {
    let length = ship.p * (15 + 5 * random())
    glow(0, 14, 23, '#ff9430bb')
    for (let i = 0; i < length; i++) {
      let r = Math.ceil(4 * (1 - i / length))
      rect(
        -r,
        i + 12,
        2 * r,
        1.2,
        i < length * 0.3 ? white : i < length * 0.65 ? '#ffda65' : '#ff693c',
      )
    }
  }
  rect(-4, -11, 8, 24, dark)
  rect(-5, -7, 10, 17, dark)
  for (let s of [-1, 1]) {
    ctx.save()
    ctx.scale(s, 1)
    for (let j = 0; j < 7; j++) rect(3 + j, 1 + j, 1, 11, orange)
    rect(8, 9, 2, 7, '#d43543')
    rect(9, 13, 1, 3, dark)
    if (abs(ship.rc) > 0.01) {
      let y = ship.rc * s < 0 ? -5 : 7
      rect(5, y, 3, 2, white)
      rect(8, y, abs(ship.rc) * (6 + random() * 5), 2, '#8defff')
    }
    ctx.restore()
  }
  rect(-4, -8, 8, 17, white)
  rect(2, -8, 2, 17, shade)
  rect(-3, -11, 6, 4, white)
  for (let j = 0; j < 7; j++) {
    let w = 1 + Math.floor(j / 2)
    rect(-w, -18 + j, w * 2, 1.1, orange)
  }
  rect(-3, -6, 6, 6, dark)
  rect(-2, -5, 4, 4, '#36acd3')
  rect(-2, -5, 3, 2, '#95ffff')
  rect(-4, 6, 8, 2, orange)
  rect(-3, 10, 6, 2, shade)
  rect(-4, 12, 8, 2, dark)
  ctx.restore()
}
function camera(delta) {
  let target = F[goal.id],
    near = nearest(ship, F),
    hit = trail.hit
  let ground = ship.land != null,
    close = ground || altitude(ship, near) < 15 || hit?.t < 2.7
  let focus = ground ? F[ship.land] : hit?.t < 2.7 ? F[hit.b.id] : near
  let max = Math.min(W / 49, H / 80),
    full = Math.min(W, H) / (2.25 * Math.max(limit(), hypot(ship.x, ship.y)))
  let dx = target.x - ship.x,
    dy = target.y - ship.y
  let z = Math.min(
    max,
    (W * 0.62) / (abs(dx) + target.r),
    (H * (mobile ? 0.4 : 0.62)) / (abs(dy) + target.r),
  )
  let x = ship.x + dx * 0.5,
    y = ship.y + dy * 0.5
  if (close) {
    let a = relative(ship, focus).a
    z = Math.min(W / 161, H / 180)
    x = ship.x + (cos(a) * W * 0.12) / z
    y = ship.y + (sin(a) * H * (mobile ? 0.082 : 0.163)) / z
    if (firstLaunch && !mobile) x += (W * 0.02) / z
  }
  if (manual) {
    z = manual = clamp(manual, full, max)
    x = ship.x
    y = ship.y
  }
  if (keys.KeyV) {
    z = Math.min(
      full,
      (H * (mobile ? 0.145 : 0.31)) / Math.max(1, abs(ship.y)),
      (W * 0.37) / Math.max(1, abs(ship.x)),
    )
    x = y = 0
  }
  let ease = 1 - Math.exp(-delta * 4.8)
  if (!cam) {
    zoom = z
    cam = { x, y }
  }
  // Smooth the composition in ship-relative coordinates while the world moves.
  if (cam.sx != null) {
    cam.x += ship.x - cam.sx
    cam.y += ship.y - cam.sy
  }
  cam.sx = ship.x
  cam.sy = ship.y
  zoom *= Math.pow(z / zoom, ease)
  cam.x += ease * (x - cam.x)
  cam.y += ease * (y - cam.y)
  cam.x = clamp(cam.x, ship.x - (W * 0.38) / zoom, ship.x + (W * 0.38) / zoom)
  cam.y = clamp(
    cam.y,
    ship.y - (H * (mobile ? 0.16 : 0.32)) / zoom,
    ship.y + (H * (mobile ? 0.12 : 0.32)) / zoom,
  )
  px = X(ship.x)
  py = Y(ship.y)
}
function arrow(x, y, a, r, c) {
  let u = x + r * cos(a),
    v = y + r * sin(a)
  line(u, v, u - 8 * cos(a - 0.55), v - 8 * sin(a - 0.55), c, 2)
  line(u, v, u - 8 * cos(a + 0.55), v - 8 * sin(a + 0.55), c, 2)
}
function guidance() {
  let target = F[goal.id],
    x = X(target.x),
    y = Y(target.y),
    r = Math.max(15, target.r * zoom + 9)
  let top = mobile
      ? x < 177
        ? ship.land != null
          ? 286
          : 345
        : x > W - 80
          ? 300
          : 115
      : x < 300
        ? 390
        : x > W - 270
          ? 310
          : 155,
    bottom = H - (mobile ? 238 : 128)
  if (H < 580) {
    top = 90
    bottom = H - 80
  }
  if (x < 18 || x > W - 18 || y < top - 12 || y > bottom) {
    let dx = x - px,
      dy = y - py,
      t = clamp(
        Math.min(
          dx ? ((dx < 0 ? 21 : W - 21) - px) / dx : Infinity,
          dy ? ((dy < 0 ? top : bottom) - py) / dy : Infinity,
        ),
        0.05,
        1,
      )
    x = px + dx * t
    y = py + dy * t
    arrow(x, y, atan2(dy, dx), 10, gold)
    label(target.name, clamp(x, 44, W - 44), y + (y > py ? -18 : 19), gold)
  } else {
    for (let j = 0; j < 4; j++) {
      ctx.beginPath()
      ctx.arc(x, y, r, (j * tau) / 4 + 0.56, (j * tau) / 4 + 1)
      ctx.lineWidth = 2
      ctx.strokeStyle = gold
      ctx.stroke()
    }
    if ((y - r > top + 22 || y + r < bottom - 35) && hypot(x - px, y - py) > r + 40) {
      let above = y - r > top + (mobile ? 195 : 40) || y + r + 45 > bottom,
        u = above ? y - r - 25 : y + r + 14
      label('◇ ' + target.name.toUpperCase(), x, u, gold, mobile ? 12 : 16)
      label(
        Math.max(0, altitude(ship, target)).toFixed(0) + ' m  ·  M ' + mass(target),
        x,
        u + 17,
        white,
        mobile ? 10 : 12,
      )
    }
  }
  if (!trail.length) return
  if (trail.loss)
    label(
      'SIGNAL LOSS +' + trail.loss.t.toFixed(1) + 's',
      X(trail.loss.x),
      Y(trail.loss.y),
      gold,
      12,
    )
  let near = nearest(ship, F, true),
    local = altitude(ship, near) < 140
  function path(id, color) {
    ctx.beginPath()
    ctx.moveTo(px, py)
    for (let p of trail) {
      let dx = id == null ? 0 : F[id].x - p.f[id].x,
        dy = id == null ? 0 : F[id].y - p.f[id].y
      ctx.lineTo(X(p.x + dx), Y(p.y + dy))
    }
    ctx.strokeStyle = color
    ctx.lineWidth = 1.7
    ctx.stroke()
  }
  path(null, mint)
  if (local) {
    ctx.setLineDash([4, 5])
    path(near.id, '#c7a6ff')
    ctx.setLineDash([])
  }
  let last = { x: px, y: py }
  for (let p of trail)
    if (p.mark && hypot(X(p.x) - last.x, Y(p.y) - last.y) > 75) {
      last = { x: X(p.x), y: Y(p.y) }
      circle(last.x, last.y, 3, mint, true)
      label('+' + p.t.toFixed(1) + 's', last.x, last.y - 13, mint, 11)
    }
  let p = trail.pass,
    h = trail.hit
  if (p.t > 0.25 && h?.b.id !== goal.id) {
    let tx = X(p.target.x),
      ty = Y(p.target.y)
    circle(tx, ty, Math.max(4, p.target.r * zoom), gold + '88')
    line(X(p.x), Y(p.y), tx, ty, gold + 'aa')
    label(
      '+' + p.t.toFixed(1) + 's  ' + Math.round(p.d) + 'm',
      tx,
      ty + Math.max(18, p.target.r * zoom + 12),
      gold,
      11,
    )
  }
  if (h) {
    let b = F[h.b.id],
      u = X(b.x + h.x - h.b.x),
      v = Y(b.y + h.y - h.b.y)
    let c = h.damage ? (h.t < 3 ? red : gold) : mint
    circle(X(h.x), Y(h.y), 4, c, true)
    circle(u, v, 7, c)
    line(u - 4, v, u + 4, v, c)
    line(u, v - 4, u, v + 4, c)
    label(
      h.label + ' ' + h.t.toFixed(1) + 's • ' + Math.round(h.speed) + 'm/s',
      clamp(u, 78, W - 78),
      clamp(v + (v > py ? 33 : -33), top, bottom),
      c,
    )
  }
}
function draw(delta) {
  F = at(tick)
  camera(delta)
  ctx.setTransform(D, 0, 0, D, 0, 0)
  ctx.clearRect(0, 0, W, H)
  ctx.setLineDash([4, 7])
  for (let b of F.slice(1)) {
    let p = F[b.parent]
    circle(X(p.x), Y(p.y), b.d * zoom, b.id === goal.id ? '#ffdba36b' : '#c3cdff30')
  }
  ctx.setLineDash([])
  for (let b of F) {
    planet(b)
    let x = X(b.x),
      y = Y(b.y),
      r = b.r * zoom
    if (b.id !== goal.id && b.id !== ship.land && r < 120 && hypot(px - x, py - y) > r + 38)
      label(b.name + ' · M ' + mass(b), x, y + r + 12, lilac, mobile ? 10 : 12)
  }
  guidance()
  let near = nearest(ship, F, true),
    rel = relative(ship, near)
  if (ship.land != null && abs(angle(ship.a - ship.normal)) > 0.02)
    arrow(px, py, ship.a, Math.max(33, zoom * 7), white)
  if (ship.land == null && rel.speed > 1) arrow(px, py, rel.dir, Math.max(27, zoom * 6), mint)
  rocket(px, py, Math.max(0.65, zoom / 4))
  if (zoom < 1.95) {
    let r = mobile ? 39 : 68,
      x = W - r - 15,
      y = mobile ? H - 290 : H - 150 - r
    if (hypot(px - x, py - y) < r + 45) x = r + 15
    ctx.save()
    circle(x, y, r, '#0b1029ef', true)
    ctx.clip()
    ctx.translate(x, y)
    let surface = nearest(ship, F),
      a = relative(ship, surface).a
    if (altitude(ship, surface) < 40)
      circle(
        (-cos(a) * dist(ship, surface) * r) / 12,
        (-sin(a) * dist(ship, surface) * r) / 12,
        (surface.r * r) / 12,
        surface.color + '77',
        true,
      )
    rocket(0, 0, r / 48)
    arrow(0, 0, ship.a, r - 6, white)
    arrow(0, 0, rel.dir, r - 6, mint)
    ctx.restore()
    circle(x, y, r, '#8388ad')
    label(near.name, x, y + r + 12, lilac, 11)
  }
}
