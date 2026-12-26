// Engine rumble, RCS hiss and short telemetry signals. No network or
// autoplay dependency. The audio context starts on the first control input.
export class AudioBus {
  constructor() {
    this.on = true
    try {
      this.on = localStorage.getItem('ev.sound') !== 'off'
    } catch {}
  }
  wake() {
    if (!this.on || !window.AudioContext) return
    if (this.ctx) {
      if (this.ctx.state === 'suspended') this.ctx.resume()
      return
    }
    const c = (this.ctx = new AudioContext())
    this.master = c.createGain()
    this.master.gain.value = 0.31
    this.master.connect(c.destination)
    const noise = c.createBuffer(1, c.sampleRate * 2, c.sampleRate)
    const channel = noise.getChannelData(0)
    for (let i = 0; i < channel.length; i++) channel[i] = Math.random() * 2 - 1
    const vent = (hz) => {
      const buffer = c.createBufferSource(),
        filter = c.createBiquadFilter(),
        gain = c.createGain()
      gain.gain.value = 0
      buffer.buffer = noise
      buffer.loop = true
      filter.type = 'lowpass'
      filter.frequency.value = hz
      buffer.connect(filter).connect(gain).connect(this.master)
      buffer.start()
      return gain.gain
    }
    this.main = vent(480)
    this.rcs = vent(4050)
    this.crash = vent(1150)
  }
  engine(power, turn) {
    if (!this.ctx || !this.on || (this.thrust === power && this.turn === turn)) return
    const now = this.ctx.currentTime
    this.thrust = power
    this.turn = turn
    this.main.setTargetAtTime(power * 1.25, now, 0.04)
    this.rcs.setTargetAtTime(Math.abs(turn) * 0.18, now, 0.028)
  }
  toggle() {
    this.on = !this.on
    try {
      localStorage.setItem('ev.sound', this.on ? 'on' : 'off')
    } catch {}
    this.wake()
    if (this.ctx) this.master.gain.setTargetAtTime(this.on ? 0.31 : 0, this.ctx.currentTime, 0.02)
    this.cue('click')
  }
  cue(kind) {
    if (!this.ctx || !this.on) return
    const c = this.ctx
    const type = {
      click: [670, 450, 0.075],
      trade: [890, 1220, 0.21],
      complete: [585, 1370, 0.35],
      land: [410, 260, 0.22],
      system: [220, 966, 0.5],
      lost: [116, 35, 0.75],
    }[kind]
    if (!type) return
    const [start, end, duration] = type,
      t = c.currentTime
    if (kind === 'lost') {
      this.crash.setValueAtTime(1.3, t)
      this.crash.exponentialRampToValueAtTime(0.0001, t + 0.9)
    }
    const osc = c.createOscillator(),
      gain = c.createGain()
    osc.type = 'triangle'
    osc.frequency.setValueAtTime(start, t)
    osc.frequency.exponentialRampToValueAtTime(end, t + duration)
    gain.gain.setValueAtTime(0.001, t)
    gain.gain.linearRampToValueAtTime(0.21, t + 0.01)
    gain.gain.exponentialRampToValueAtTime(0.0001, t + duration)
    osc.connect(gain).connect(this.master)
    osc.start(t)
    osc.stop(t + duration)
  }
}
