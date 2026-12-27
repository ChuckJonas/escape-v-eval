// Mechanical flight sounds. The continuous voices follow the actual engine and RCS valves.
export class FlightAudio {
  constructor(enabled) {
    this.enabled = enabled;
    this.context = null;
  }
  unlock() {
    if (!this.enabled) return;
    if (!this.context) {
      const Audio = window.AudioContext || window.webkitAudioContext;
      if (!Audio) return;
      const a = (this.context = new Audio()),
        length = Math.ceil(a.sampleRate * 2);
      this.noise = a.createBuffer(1, length, a.sampleRate);
      const data = this.noise.getChannelData(0);
      let previous = 0;
      for (let i = 0; i < length; i++) {
        previous = (previous + (Math.random() * 2 - 1) * 0.075) / 1.03;
        data[i] = previous * 3;
      }
      const voice = (type, frequency) => {
        const source = a.createBufferSource(),
          filter = a.createBiquadFilter(),
          gain = a.createGain();
        source.buffer = this.noise;
        source.loop = true;
        filter.type = type;
        filter.frequency.value = frequency;
        gain.gain.value = 0;
        source.connect(filter).connect(gain).connect(a.destination);
        source.start();
        return gain;
      };
      this.engine = voice('lowpass', 760);
      this.rcs = voice('highpass', 1300);
    }
    if (this.context.state === 'suspended') this.context.resume().catch(() => {});
  }
  toggle() {
    this.enabled = !this.enabled;
    if (this.enabled) this.unlock();
    else this.update(0, 0);
  }
  update(power, rcs) {
    if (!this.context) return;
    const time = this.context.currentTime;
    this.engine.gain.setTargetAtTime(this.enabled ? power * 0.25 : 0, time, 0.035);
    this.rcs.gain.setTargetAtTime(this.enabled ? Math.abs(rcs) * 0.22 : 0, time, 0.018);
  }
  effect(name) {
    if (!name || !this.enabled || !this.context) return;
    const a = this.context,
      time = a.currentTime,
      gain = a.createGain(),
      filter = a.createBiquadFilter();
    const source = a.createBufferSource();
    source.buffer = this.noise;
    const duration = name === 'loss' ? 0.66 : name === 'land' ? 0.15 : name === 'complete' ? 0.22 : 0.065;
    filter.type = name === 'loss' || name === 'land' ? 'lowpass' : 'bandpass';
    filter.frequency.setValueAtTime(name === 'loss' ? 860 : name === 'land' ? 420 : 1800, time);
    filter.frequency.exponentialRampToValueAtTime(name === 'complete' ? 4200 : 160, time + duration);
    gain.gain.setValueAtTime(0.001, time);
    gain.gain.exponentialRampToValueAtTime(name === 'loss' ? 0.52 : 0.23, time + 0.004);
    gain.gain.exponentialRampToValueAtTime(0.001, time + duration);
    source.connect(filter).connect(gain).connect(a.destination);
    source.start();
    source.stop(time + duration + 0.01);
  }
}
