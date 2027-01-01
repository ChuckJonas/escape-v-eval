export class AudioSystem {
  constructor(game) {
    this.game = game;
    this.ctx = null;
    this.master = null;
    this.engine = null;
  }
  unlock() {
    if (this.ctx) {
      if (this.ctx.state === "suspended") this.ctx.resume();
      return;
    }
    const AC = globalThis.AudioContext || globalThis.webkitAudioContext;
    if (!AC) return;
    this.ctx = new AC();
    this.master = this.ctx.createGain();
    this.master.gain.value = this.game.sound ? 0.45 : 0;
    this.master.connect(this.ctx.destination);
    this.music = this.ctx.createGain();
    this.music.gain.value = 0.028;
    this.music.connect(this.master);
    [55, 82.41, 110.2].forEach((f, i) => {
      const osc = this.ctx.createOscillator(),
        gain = this.ctx.createGain();
      osc.type = "sine";
      osc.frequency.value = f;
      gain.gain.value = [0.35, 0.14, 0.08][i];
      osc.connect(gain);
      gain.connect(this.music);
      osc.start();
    });
    this.engine = this.ctx.createOscillator();
    this.engine.type = "sawtooth";
    this.engine.frequency.value = 48;
    this.engineGain = this.ctx.createGain();
    this.engineGain.gain.value = 0;
    const filter = this.ctx.createBiquadFilter();
    filter.type = "lowpass";
    filter.frequency.value = 180;
    this.engine.connect(filter);
    filter.connect(this.engineGain);
    this.engineGain.connect(this.master);
    this.engine.start();
  }
  update() {
    if (!this.ctx) return;
    const t = this.ctx.currentTime;
    this.master.gain.setTargetAtTime(this.game.sound ? 0.45 : 0, t, 0.06);
    this.engineGain.gain.setTargetAtTime(
      this.game.sound && this.game.started && !this.game.modal
        ? this.game.ship.power * 0.15
        : 0,
      t,
      0.04,
    );
    this.engine.frequency.setTargetAtTime(
      45 + this.game.ship.power * 60,
      t,
      0.08,
    );
  }
  tone(
    frequency = 440,
    duration = 0.08,
    type = "sine",
    volume = 0.1,
    offset = 0,
  ) {
    if (!this.ctx || !this.game.sound) return;
    const t = this.ctx.currentTime + offset,
      osc = this.ctx.createOscillator(),
      gain = this.ctx.createGain();
    osc.type = type;
    osc.frequency.setValueAtTime(frequency, t);
    gain.gain.setValueAtTime(0.0001, t);
    gain.gain.exponentialRampToValueAtTime(volume, t + 0.012);
    gain.gain.exponentialRampToValueAtTime(0.0001, t + duration);
    osc.connect(gain);
    gain.connect(this.master);
    osc.start(t);
    osc.stop(t + duration + 0.02);
  }
  event(type) {
    if (!this.ctx) return;
    if (type === "select") {
      this.tone(330, 0.06, "sine", 0.08);
      this.tone(440, 0.07, "sine", 0.06, 0.06);
    }
    if (type === "reward" || type === "discover")
      [330, 440, 660].forEach((f, i) =>
        this.tone(f, 0.25, "sine", 0.09, i * 0.1),
      );
    if (type === "land") {
      this.tone(180, 0.13, "triangle", 0.12);
      this.tone(270, 0.18, "sine", 0.07, 0.1);
    }
    if (type === "launch") this.tone(110, 0.3, "sawtooth", 0.08);
    if (type === "damage" || type === "gameover") {
      this.tone(80, 0.35, "sawtooth", 0.18);
      this.tone(52, 0.42, "square", 0.09);
    }
    if (type === "buy") {
      this.tone(520, 0.07, "sine", 0.07);
      this.tone(690, 0.1, "sine", 0.06, 0.07);
    }
    if (type === "sell") this.tone(250, 0.12, "triangle", 0.07);
    if (type === "station" || type === "rescue")
      this.tone(220, 0.15, "sine", 0.06);
  }
}
