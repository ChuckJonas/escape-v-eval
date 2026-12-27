/** Small non-musical cockpit effects, synthesized locally; no audio downloads. */
export class CockpitAudio {
  constructor() {
    this.enabled = true;
    this.context = null;
  }
  unlock() {
    if (!this.enabled) return;
    try {
      if (!this.context) {
        const C = window.AudioContext || window.webkitAudioContext;
        if (!C) return;
        this.context = new C();
        const c = this.context;
        const buffer = c.createBuffer(1, c.sampleRate * 2, c.sampleRate),
          data = buffer.getChannelData(0);
        for (let i = 0; i < data.length; i++) data[i] = Math.random() * 2 - 1;
        this.noise = c.createBufferSource();
        this.noise.buffer = buffer;
        this.noise.loop = true;
        const filter = c.createBiquadFilter();
        filter.type = "lowpass";
        filter.frequency.value = 330;
        this.gain = c.createGain();
        this.gain.gain.value = 0;
        this.noise.connect(filter);
        filter.connect(this.gain);
        this.gain.connect(c.destination);
        this.noise.start();
      }
      if (this.context.state === "suspended") this.context.resume();
    } catch {
      /* Audio is optional, including in restricted browser contexts. */
    }
  }
  update(power, rcs, paused) {
    if (this.context && this.gain)
      this.gain.gain.setTargetAtTime(
        this.enabled && !paused ? power * 0.115 + Math.abs(rcs) * 0.005 : 0,
        this.context.currentTime,
        0.06,
      );
  }
  ping(kind = "click") {
    if (!this.enabled) return;
    this.unlock();
    if (!this.context) return;
    const c = this.context,
      o = c.createOscillator(),
      g = c.createGain(),
      t = c.currentTime;
    o.type = "sine";
    o.frequency.setValueAtTime(
      kind === "reward" ? 880 : kind === "damage" ? 140 : 520,
      t,
    );
    o.frequency.exponentialRampToValueAtTime(
      kind === "reward" ? 1100 : kind === "damage" ? 60 : 390,
      t + 0.1,
    );
    g.gain.setValueAtTime(0.035, t);
    g.gain.exponentialRampToValueAtTime(0.001, t + 0.15);
    o.connect(g);
    g.connect(c.destination);
    o.start();
    o.stop(t + 0.16);
  }
}
