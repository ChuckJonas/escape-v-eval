'use strict'
const $ = (id) => document.getElementById(id),
  mass = (b) => (b.mu / 1000).toFixed(1)
const row = (a, b) => '<div class=row>' + a + b + '</div>',
  small = (a) => '<small>' + a + '</small>',
  key = (a) => '<kbd>' + a + '</kbd>',
  em = (a) => '<em>' + a + '</em>'
const btn = (k, str, c = '') =>
  '<button class="' + c + '" data-key="' + k + '">' + str + '</button>'
let menu = '',
  message = '',
  until = 0,
  sound = saved('escapeAudio') !== 'off',
  audio,
  engine,
  gain,
  lastUI = 0
function resize() {
  W = innerWidth
  H = innerHeight
  D = devicePixelRatio
  mobile = matchMedia('(max-width:850px),(pointer:coarse)').matches
  canvas.width = W * D
  canvas.height = H * D
  backdrop()
  cam = null
  actions()
}
function actions() {
  $('actions').innerHTML = [
    ['KeyT', 'T', 'Targets'],
    ['KeyV', 'V', 'System'],
    ['Escape', 'Esc', 'Pause'],
    ...(mobile
      ? [
          ['Tab', '', 'Next ◇'],
          ['KeyS', '', 'Stab ' + (stable ? 'ON' : 'OFF')],
        ]
      : []),
  ]
    .map(([k, a, b]) => btn(k, b + (mobile ? '' : ' ' + key(a))))
    .join('')
  $('touch').innerHTML =
    '<div class=pad>' +
    btn('ArrowUp', '↑' + small('Pro')) +
    btn('ArrowDown', '↓' + small('Retro')) +
    btn('ArrowLeft', '◀') +
    btn('ArrowRight', '▶') +
    '</div>' +
    btn('KeyW', '»' + small('Warp')) +
    btn('Space', '▲' + small('Thrust'), 'burn')
}
function initAudio() {
  if (!window.AudioContext) return
  if (!audio) {
    audio = new AudioContext()
    engine = audio.createOscillator()
    gain = audio.createGain()
    engine.type = 'sawtooth'
    engine.frequency.value = 48
    gain.gain.value = 0
    engine.connect(gain).connect(audio.destination)
    engine.start()
  }
  if (audio.state === 'suspended') audio.resume()
}
function tone(freq) {
  if (!audio || !sound) return
  let o = audio.createOscillator(),
    g = audio.createGain()
  o.frequency.value = freq
  g.gain.value = 0.075
  g.gain.exponentialRampToValueAtTime(0.001, audio.currentTime + 0.28)
  o.connect(g).connect(audio.destination)
  o.start()
  o.stop(audio.currentTime + 0.3)
}
function say(str) {
  message = str
  until = clock + 3
}
function put(id, s) {
  if ($(id)._html !== s) {
    $(id).innerHTML = s
    $(id)._html = s
  }
}
function meter(name, val, max, col) {
  return (
    '<div class=meter>' +
    row(small(name), '<span style="color:' + col + '">' + Math.ceil(val) + '%</span>') +
    '<div class=bar><div style="width:' +
    (val / max) * 100 +
    '%;background:' +
    col +
    '"></div></div></div>'
  )
}
function hud() {
  let b = nearest(ship, F),
    n = nearest(ship, F, true),
    r = relative(ship, n),
    t = F[goal.id],
    closing = -relative(ship, t).rad
  let val = (title, s) => row(small(title), '<span>' + s + '</span>')
  let state = ship.land != null ? 'Landed' : pilot ? 'Pilot' : 'Flight'
  put(
    'flight',
    '<div class=logo>ESCAPE<i>-V</i></div><hr>' +
      val(state, em(b.name)) +
      val('Altitude', Math.max(0, altitude(ship, b)).toFixed(1) + ' m') +
      val('Speed', r.speed.toFixed(1) + ' m/s') +
      '<hr>' +
      val('Ref', n.name + ' · ' + mass(n)) +
      (ship.land == null
        ? val('Radial', r.rad.toFixed(1) + ' m/s') +
          val('Cross', r.side.toFixed(1) + ' m/s') +
          val('Orbit', sqrt(n.mu / dist(ship, n)).toFixed(1) + ' m/s')
        : '') +
      val('Warp', keys.KeyW ? em('3×') : '1×') +
      val('Zoom', (manual ? '' : 'A ') + zoom.toFixed(2) + '×'),
  )
  put(
    'account',
    val('Credits', '<span class=gold>⬡ ' + credits + '</span>') +
      val('Score', score) +
      val('Best', best),
  )
  put(
    'objective',
    row(
      small(
        '◇  ' + (goal.pay ? 'Mission' : 'Waypoint') + '  /  ' + String(sector).padStart(2, '0'),
      ),
      small(goal.pay ? '+' + goal.pay + ' CR' : 'Free'),
    ) +
      '<b>' +
      goal.kind +
      (goal.kind === 'Deliver' ? ' to' : '') +
      ' ' +
      t.name +
      '</b><div>' +
      Math.max(0, altitude(ship, t)).toFixed(0) +
      ' m   ·   ' +
      (closing >= 0 ? '+' : '') +
      closing.toFixed(1) +
      ' m/s closing</div>',
  )
  put(
    'condition',
    meter('Fuel', (ship.fuel / tank()) * 100, 100, mint) +
      meter('Hull', Math.max(0, ship.hull), 100, '#aeadff') +
      meter('Engine', ship.p * 100, 100, gold) +
      '<div class=status>' +
      small('Stabilizer') +
      key('S') +
      ' ' +
      (stable ? em('ON') : 'OFF') +
      '</div>',
  )
  let landed = ship.land != null,
    alert = clock < until ? message : ''
  if (!landed) {
    if (hazard(ship, F)) alert = '⚠ HEAT  −' + hazard(ship, F).toFixed(1) + ' hull/s'
    if (hypot(ship.x, ship.y) > limit() * 1.55)
      alert = '⚠ Signal boundary in ' + Math.round(limit() * 2.5 - hypot(ship.x, ship.y)) + ' m'
    let hit = trail.hit
    if (hit && hit.t < 3)
      alert =
        hit.b.name +
        ' · ' +
        hit.label +
        ' ' +
        hit.speed.toFixed(0) +
        ' m/s in ' +
        hit.t.toFixed(1) +
        's'
    else if (!alert && closing > 23 && t.id) {
      let gap = altitude(ship, t),
        net = thrust() - t.mu / dist(ship, t) ** 2
      let brake = closing ** 2 / (2 * Math.max(1, net)) + closing * 0.25
      if (brake > gap * 0.5 && gap > 0)
        alert = 'Brake distance ≈ ' + Math.ceil(brake) + ' m • ' + Math.ceil(gap) + ' m left'
    }
    if (!ship.fuel) alert = 'Empty tank • open Targets for rescue'
  }
  let tip =
    landed && !firstLaunch
      ? mobile
        ? '▲ Launch'
        : key('Space') + ' Launch'
      : firstLaunch
        ? mobile
          ? 'Hold ▲ to launch'
          : 'Hold ' + key('SPACE') + ' to launch'
        : goal.range
          ? 'Pass within ' + goal.range + ' m'
          : 'Land on ' + t.name
  if (goal.kind === 'Orbit' && !landed)
    tip = 'Orbit below 65 m  •  ' + goal.held.toFixed(1) + ' / 3 s'
  put(
    'notice',
    (alert ? '<div class="panel gold">' + alert + '</div>' : '') +
      (landed
        ? btn('Space', tip) + ' ' + btn('Enter', (mobile ? '' : key('Enter') + ' ') + 'Station')
        : !alert
          ? '<span class=panel>' + tip + (pilot ? ' • PILOT' : '') + '</span>'
          : ''),
  )
}
const command = (act, text, c = '') =>
  '<button class="' + c + '" data-do="' + act + '">' + text + '</button>'
function show(which = '') {
  menu = which
  keys = {}
  document.querySelectorAll('.held').forEach((b) => b.classList.remove('held'))
  $('overlay').hidden = !menu
  if (!menu) return
  let html = '',
    title = '',
    f = at(tick),
    b = f[ship.land]
  if (menu === 'map') {
    title = 'Targets  /  ' + f[0].name
    html =
      '<canvas id=map></canvas>' +
      row(small('Contracts • choose a destination'), command('auto', 'Auto view'))
    function place(j) {
      let t = f[j.id],
        desc =
          j.kind === 'Orbit'
            ? '3s below 65m • radial ±8 • orbit speed ±25%'
            : j.range
              ? 'Pass within ' + j.range + ' m'
              : t.type === 'relay'
                ? 'Land • jump to sector ' + (sector + 1)
                : 'Land • service' + (t.stock.length ? ' + parts' : '')
      return command(
        'go' + j.id,
        row(
          '<strong>' + j.kind + ' ' + t.name + '</strong>',
          '<span>' +
            Math.max(0, Math.round(altitude(ship, t))) +
            ' m</span>' +
            (j.pay ? em('+' + j.pay + ' cr') : ''),
        ) + small(desc + '  ·  M ' + mass(t) + (t.type === 'hot' ? '  ·  Heat' : '')),
        'place ' + (goal.id === j.id ? 'selected' : ''),
      )
    }
    html +=
      '<hr>' +
      jobs.map(place).join('') +
      '<hr>' +
      small('Other destinations') +
      f
        .filter(
          (t) =>
            t.id !== ship.land &&
            !jobs.some((j) => j.id === t.id) &&
            (t.id || (gear[4] && !surveyed)),
        )
        .map((t) => place(job(t.id, t.id ? 'Visit' : 'Survey')))
        .join('')
    html +=
      '<hr>' +
      row(
        command('pilot', 'Landing pilot ' + (pilot ? 'ON' : 'OFF')),
        command('rescue', 'Rescue tow • 60 cr or hull'),
      ) +
      '<p>Engage in flight near the selected planet. The pilot turns and burns for a soft landing. Manual input cancels. Watch for obstacles.</p>'
  } else if (menu === 'shop' && b) {
    title = b.name + ' Station'
    html =
      row(
        em(credits + ' cr'),
        'Fuel ' +
          Math.floor(ship.fuel) +
          ' / ' +
          tank() +
          '  •  Hull ' +
          Math.ceil(ship.hull) +
          '%',
      ) +
      '<hr>' +
      row(
        command('fuel', 'Fuel • 1 cr/unit'),
        command('repair', 'Repair • 2 cr/%'),
        command('leave', 'Launch bay', 'primary'),
      )
    if (b.type === 'relay')
      html +=
        '<hr>' +
        command('jump', 'Jump to sector ' + (sector + 1) + ' →', 'primary') +
        '<p>One-way passage. Keep your ship, equipment and earnings.</p>'
    html +=
      '<hr>' + small(b.stock.length ? 'Outfitter' : 'Service only • installed parts can be sold')
    kit.forEach(([name, cost, desc], i) => {
      if (b.stock.includes(i) || gear[i])
        html +=
          '<hr>' +
          row(
            '<div><strong>' + name + '</strong>' + small(desc) + '</div>',
            command('part' + i, gear[i] ? 'Sell +' + Math.floor(cost * 0.7) : cost + ' cr'),
          )
    })
    html +=
      '<p>Need credit? Sell a part here. Vesper stocks heat protection, the scanner and the ion scoop.</p>'
  } else if (menu === 'pause') {
    title = 'Flight paused'
    html =
      row(
        command('leave', 'Resume', 'primary'),
        command('audio', 'Sound ' + (sound ? 'ON' : 'OFF')),
        command('auto', 'Auto view'),
      ) +
      '<p>Hold thrust to lift off. Release to coast. Turn toward the gold marker and use short burns. Hold retrograde and thrust to slow down. Land nose out, below 23 m/s.</p><hr>'
    for (let [a, b] of [
      ['← →', 'Turn • release to stabilize'],
      ['↑ ↓', 'Prograde / retrograde to Ref'],
      ['Space', 'Thrust'],
      ['S / W', 'Stabilizer / hold for 3× time'],
      ['− =', 'Zoom • wheel or pinch'],
      ['V', 'Hold for full system'],
      ['Tab / T', 'Next contract / map & pilot'],
      ['Enter', 'Station when landed'],
      ['Esc', 'Pause / back'],
    ])
      html += row(key(a), b)
    html +=
      '<hr><p>Mint predicts 12 seconds of coast. Violet dashes track motion around Ref, the strongest gravity. Gold shows the target at closest approach. Match cross speed to Orbit and keep radial speed near zero for a circular orbit. M shows gravity in thousands of m³/s².</p><p>Dock at Borealis for the next system. Beyond the signal boundary the ship is lost. A rescue costs 60 cr or 25 hull.</p>'
  } else if (menu === 'end') {
    title = 'Signal lost'
    html =
      '<p>' +
      dead +
      '</p><hr>' +
      row('Sector ' + sector, 'Score ' + score) +
      row('Personal best', em(best)) +
      '<hr>' +
      command('new', 'New run', 'primary')
  }
  $('sheet').innerHTML =
    row('<h2>' + title + '</h2>', menu === 'end' ? '' : command('leave', '✕')) + html
  $('sheet').scrollTop = 0
  if (menu === 'map') mapDraw(f)
}
let dots = []
function mapDraw(f) {
  let m = $('map'),
    w = m.clientWidth,
    h = m.clientHeight,
    c = m.getContext('2d')
  m.width = w * D
  m.height = h * D
  c.scale(D, D)
  c.translate(w / 2, h / 2)
  let z = (Math.min(w, h) * 0.45) / Math.max(limit(), hypot(ship.x, ship.y)),
    labels = []
  dots = []
  for (let b of f) {
    let p = f[b.parent]
    if (p) {
      c.beginPath()
      c.arc(p.x * z, p.y * z, b.d * z, 0, tau)
      c.strokeStyle = '#484b6d'
      c.stroke()
    }
    let x = b.x * z,
      y = b.y * z
    dots.push({ x: x + w / 2, y: y + h / 2, id: b.id })
    c.fillStyle = b.color
    c.beginPath()
    c.arc(x, y, Math.max(3, b.r * z), 0, tau)
    c.fill()
    if (b.id === goal.id) {
      c.strokeStyle = gold
      c.beginPath()
      c.arc(x, y, 9, 0, tau)
      c.stroke()
    }
    c.font = '11px plex'
    let width = c.measureText(b.name).width
    let u = clamp(x + (x > 0 ? 8 : -width - 8), -w / 2 + 5, w / 2 - width - 5),
      v = y + 4
    for (let i = 0; i < 28; i++) {
      v = clamp(y + 4 + Math.ceil(i / 2) * 14 * (i % 2 ? -1 : 1), -h / 2 + 12, h / 2 - 3)
      if (!labels.some((l) => l.x < u + width + 4 && l.x + l.width > u - 4 && abs(v - l.y) < 14))
        break
    }
    labels.push({ x: u, y: v, width })
    c.fillText(b.name, u, v)
  }
  c.fillStyle = mint
  c.fillRect(ship.x * z - 2, ship.y * z - 2, 5, 5)
}
function choose(id) {
  if (id === ship.land || (!id && (!gear[4] || surveyed))) return
  select(jobs.find((j) => j.id === id) || job(id, id ? 'Visit' : 'Survey'))
  show()
}
$('sheet').onclick = (e) => {
  if (e.target.id === 'map') {
    let p = { x: e.offsetX, y: e.offsetY },
      d = dots.sort((a, b) => dist(a, p) - dist(b, p))[0]
    if (dist(d, p) < 20) choose(d.id)
    return
  }
  let a = e.target.closest('button')?.dataset.do
  if (!a) return
  tone(510)
  if (a === 'leave') return show()
  if (a === 'new') {
    acc = 0
    start()
    cam = null
    until = 0
    actions()
    return show()
  }
  if (a === 'audio') {
    sound = !sound
    save('escapeAudio', sound ? 'on' : 'off')
  }
  if (a === 'auto') {
    manual = 0
    return show()
  }
  if (a.startsWith('go')) return choose(+a.slice(2))
  if (a === 'pilot') {
    pilot = !pilot && ship.land == null && !!goal.id
    say(pilot ? 'Landing pilot engaged' : 'Pilot off • engage in flight')
    return show()
  }
  if (a === 'rescue') {
    if (ship.land === 1 && ship.fuel >= 25) {
      say('Already at home port')
      return show()
    }
    if (credits >= 60) credits -= 60
    else if (ship.hull > 25) ship.hull -= 25
    else {
      say('Tow unavailable • insufficient hull')
      return show()
    }
    ship.land = 1
    ship.normal = ship.a = -tau / 4
    ship.w = ship.p = 0
    ship.fuel = Math.max(25, ship.fuel)
    pilot = false
    cam = null
    manual = 0
    trail = []
    step()
    return show()
  }
  if (a === 'jump') {
    firstLaunch = false
    sector++
    system()
    cam = null
    return show()
  }
  if (a === 'fuel') {
    let n = Math.min(credits, Math.ceil(tank() - ship.fuel))
    credits -= n
    ship.fuel = Math.min(tank(), ship.fuel + n)
  }
  if (a === 'repair') {
    let n = Math.min(Math.floor(credits / 2), Math.ceil(100 - ship.hull))
    credits -= 2 * n
    ship.hull = Math.min(100, ship.hull + n)
  }
  if (a.startsWith('part')) {
    let i = +a.slice(4),
      price = kit[i][1]
    if (gear[i]) {
      credits += Math.floor(price * 0.7)
      gear[i] = false
      ship.fuel = Math.min(tank(), ship.fuel)
    } else if (credits >= price) {
      credits -= price
      gear[i] = true
      if (i === 1) ship.fuel = tank()
    } else {
      e.target.textContent = 'Need ' + (price - credits) + ' cr'
      return
    }
  }
  show(menu)
}
function press(k) {
  initAudio()
  if (dead || keys[k]) return
  if (k === 'Escape') return show(menu ? '' : 'pause')
  if (k === 'KeyT') return show(menu === 'map' ? '' : 'map')
  if (k === 'Tab' && menu === 'map') {
    cycle()
    return show('map')
  }
  if (
    k === 'Enter' &&
    ship.land != null &&
    (!menu || (menu === 'shop' && !$('sheet').contains(document.activeElement)))
  )
    return show(menu === 'shop' ? '' : 'shop')
  if (menu) {
    let items = [...$('sheet').querySelectorAll('button')],
      i = items.indexOf(document.activeElement)
    if (k.startsWith('Arrow'))
      items[
        (i + (k === 'ArrowUp' || k === 'ArrowLeft' ? -1 : 1) + items.length) % items.length
      ].focus()
    if (k === 'Enter' && i >= 0) items[i].click()
    return
  }
  keys[k] = true
  if (k === 'KeyS') {
    stable = !stable
    let b = document.querySelector('[data-key=KeyS]')
    if (b) b.textContent = 'Stab ' + (stable ? 'ON' : 'OFF')
  }
  if (k === 'Tab') cycle()
}
function release(k) {
  keys[k] = false
  if (k === 'Space') ship.p = 0
}
onkeydown = (e) => {
  if (!/^(Arrow(Up|Left|Right|Down)|Space|Tab|Enter|Escape|Key[SWTV]|Minus|Equal)$/.test(e.code))
    return
  e.preventDefault()
  if (!e.repeat) press(e.code)
}
onkeyup = (e) => release(e.code)
let pointers = new Map(),
  pinch = 0
onpointerdown = (e) => {
  if (menu) return
  initAudio()
  let b = e.target.closest('[data-key]'),
    k = b?.dataset.key
  pointers.set(e.pointerId, { x: e.clientX, y: e.clientY, k, b })
  if (k) {
    b.classList.add('held')
    press(k)
  }
}
onpointermove = (e) => {
  let p = pointers.get(e.pointerId)
  if (!p || p.k) return
  p.x = e.clientX
  p.y = e.clientY
  let a = [...pointers.values()].filter((q) => !q.k)
  if (a.length === 2) {
    let d = dist(...a)
    if (pinch) manual = ((manual || zoom) * d) / pinch
    pinch = d
  }
}
onpointerup = onpointercancel = (e) => {
  let p = pointers.get(e.pointerId)
  if (p?.k) {
    release(p.k)
    p.b.classList.remove('held')
  }
  pointers.delete(e.pointerId)
  pinch = 0
}
onwheel = (e) => {
  if (!menu) manual = (manual || zoom) * Math.exp(-e.deltaY * 0.0018)
}
oncontextmenu = (e) => e.preventDefault()
onblur = () => {
  if (!menu) show('pause')
  pointers.clear()
}
onresize = resize
let prev = 0,
  acc = 0,
  lastPrediction = -100
function frame(ms) {
  let elapsed = Math.min(0.1, (ms - prev) / 1000)
  prev = ms
  if (!menu) {
    clock += elapsed
    if (keys.Minus || keys.Equal)
      manual = (manual || zoom) * Math.exp(elapsed * (keys.Minus ? -1.8 : 1.8))
    acc += elapsed * (keys.KeyW ? 3 : 1)
    while (acc >= dt && !dead) {
      step()
      acc -= dt
    }
    if (dead) {
      acc = 0
      show('end')
    }
    if (tick - lastPrediction >= 3 || !trail.length || tick < lastPrediction || trail.hit?.t < 1) {
      predict()
      lastPrediction = tick
    }
    draw(elapsed)
    if (ms - lastUI > 50 || dead) {
      hud()
      lastUI = ms
    }
  }
  if (gain) gain.gain.setTargetAtTime(sound && !menu ? ship.p * 0.045 : 0, audio.currentTime, 0.03)
  requestAnimationFrame(frame)
}
start()
resize()
requestAnimationFrame(frame)
