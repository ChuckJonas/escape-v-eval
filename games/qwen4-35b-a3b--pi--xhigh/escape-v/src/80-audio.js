// ============================================================================
// ESCAPE-V :: 80-audio.js
// Everything you hear is synthesised with the Web Audio API — no assets, so the
// game stays a single file. Calm retro-technical: engine hum, RCS hiss, impact
// thuds, UI blips and a slow generative pad.
// ============================================================================

const audio = {
  ctx: null,
  master: null,
  enabled: true,
  started: false,
  engine: null,
  rcs: null,
  musicGain: null,
  musicTimer: 0,
  chordIdx: 0,
};

audio.init = function () {
  if (audio.started) { if (audio.ctx.state === 'suspended') audio.ctx.resume(); return; }
  try {
    const AC = window.AudioContext || window.webkitAudioContext;
    if (!AC) return;
    audio.ctx = new AC();
  } catch (e) { return; }
  audio.started = true;
  const c = audio.ctx;
  audio.master = c.createGain();
  audio.master.gain.value = audio.enabled ? 0.8 : 0;
  audio.master.connect(c.destination);

  // --- engine: noise + low rumble, filtered -------------------------------
  const noiseBuf = makeNoiseBuffer(c, 2);
  const engNoise = c.createBufferSource();
  engNoise.buffer = noiseBuf; engNoise.loop = true;
  const engFilter = c.createBiquadFilter();
  engFilter.type = 'lowpass'; engFilter.frequency.value = 300; engFilter.Q.value = 1.2;
  const engGain = c.createGain(); engGain.gain.value = 0;
  engNoise.connect(engFilter); engFilter.connect(engGain); engGain.connect(audio.master);
  engNoise.start();

  const engOsc = c.createOscillator();
  engOsc.type = 'sawtooth'; engOsc.frequency.value = 42;
  const engOscGain = c.createGain(); engOscGain.gain.value = 0;
  const engOscFilter = c.createBiquadFilter();
  engOscFilter.type = 'lowpass'; engOscFilter.frequency.value = 220;
  engOsc.connect(engOscFilter); engOscFilter.connect(engOscGain); engOscGain.connect(audio.master);
  engOsc.start();

  // --- RCS hiss ----------------------------------------------------------
  const rcsNoise = c.createBufferSource();
  rcsNoise.buffer = noiseBuf; rcsNoise.loop = true;
  const rcsFilter = c.createBiquadFilter();
  rcsFilter.type = 'bandpass'; rcsFilter.frequency.value = 2400; rcsFilter.Q.value = 0.7;
  const rcsGain = c.createGain(); rcsGain.gain.value = 0;
  rcsNoise.connect(rcsFilter); rcsFilter.connect(rcsGain); rcsGain.connect(audio.master);
  rcsNoise.start();

  audio.engine = { gain: engGain, filter: engFilter, oscGain: engOscGain, osc: engOsc };
  audio.rcs = { gain: rcsGain };
  audio.noiseBuf = noiseBuf;

  // --- music bus -----------------------------------------------------------
  audio.musicGain = c.createGain();
  audio.musicGain.gain.value = 0.16;
  const musicFilter = c.createBiquadFilter();
  musicFilter.type = 'lowpass'; musicFilter.frequency.value = 900;
  audio.musicGain.connect(musicFilter); musicFilter.connect(audio.master);
  startMusic();
};

function makeNoiseBuffer(c, seconds) {
  const len = Math.floor(c.sampleRate * seconds);
  const buf = c.createBuffer(1, len, c.sampleRate);
  const d = buf.getChannelData(0);
  let last = 0;
  for (let i = 0; i < len; i++) {
    const w = Math.random() * 2 - 1;
    last = (last + 0.02 * w) / 1.02;   // brownish noise
    d[i] = last * 3.5;
  }
  return buf;
}

// Per-frame update of the continuous sounds.
audio.update = function (dt) {
  if (!audio.started || !audio.engine) return;
  const c = audio.ctx;
  const now = c.currentTime;
  const thr = ship.throttle;
  const g = audio.engine.gain.gain;
  g.setTargetAtTime(thr * 0.5, now, 0.05);
  audio.engine.filter.frequency.setTargetAtTime(200 + thr * 900, now, 0.08);
  audio.engine.oscGain.gain.setTargetAtTime(thr * 0.22, now, 0.06);
  audio.engine.osc.frequency.setTargetAtTime(38 + thr * 30, now, 0.1);
  const rcs = ship.rcsPower;
  audio.rcs.gain.gain.setTargetAtTime(rcs * 0.12, now, 0.03);
};

audio.setEnabled = function (on) {
  audio.enabled = on;
  if (audio.master) audio.master.gain.value = on ? 0.8 : 0;
  saveSettings();
};

// ---------------------------------------------------------------------------
// One-shot sounds
// ---------------------------------------------------------------------------
audio.play = function (name) {
  if (!audio.started || !audio.enabled) return;
  const c = audio.ctx, now = c.currentTime;
  switch (name) {
    case 'click': blip(c, now, 880, 0.05, 0.12, 'square'); break;
    case 'collect': blip(c, now, 1320, 0.09, 0.16, 'sine'); blip(c, now + 0.06, 1760, 0.08, 0.12, 'sine'); break;
    case 'hit': thud(c, now, 0.5); break;
    case 'crash': thud(c, now, 0.9); noiseBurst(c, now, 0.35, 900); break;
    case 'land': thud(c, now, 0.35); break;
    case 'dock': blip(c, now, 520, 0.12, 0.2, 'triangle'); blip(c, now + 0.1, 780, 0.1, 0.16, 'triangle'); break;
    case 'undock': noiseBurst(c, now, 0.25, 500); break;
    case 'alarm': blip(c, now, 660, 0.12, 0.2, 'square'); blip(c, now + 0.16, 660, 0.12, 0.2, 'square'); break;
    case 'mission': blip(c, now, 660, 0.1, 0.16, 'triangle'); blip(c, now + 0.09, 880, 0.1, 0.16, 'triangle'); blip(c, now + 0.18, 1100, 0.12, 0.14, 'triangle'); break;
    case 'buy': blip(c, now, 990, 0.07, 0.14, 'square'); break;
    case 'deny': blip(c, now, 180, 0.15, 0.18, 'sawtooth'); break;
    case 'warp': noiseBurst(c, now, 0.4, 300); break;
  }
};

function blip(c, t, freq, dur, vol, type) {
  const o = c.createOscillator(); o.type = type || 'sine'; o.frequency.value = freq;
  const g = c.createGain();
  g.gain.setValueAtTime(0, t);
  g.gain.linearRampToValueAtTime(vol, t + 0.008);
  g.gain.exponentialRampToValueAtTime(0.0001, t + dur);
  o.connect(g); g.connect(audio.master);
  o.start(t); o.stop(t + dur + 0.05);
}

function thud(c, t, vol) {
  const o = c.createOscillator(); o.type = 'sine';
  o.frequency.setValueAtTime(120, t);
  o.frequency.exponentialRampToValueAtTime(38, t + 0.25);
  const g = c.createGain();
  g.gain.setValueAtTime(vol, t);
  g.gain.exponentialRampToValueAtTime(0.0001, t + 0.35);
  o.connect(g); g.connect(audio.master);
  o.start(t); o.stop(t + 0.4);
}

function noiseBurst(c, t, dur, freq) {
  const src = c.createBufferSource(); src.buffer = audio.noiseBuf;
  const f = c.createBiquadFilter(); f.type = 'bandpass'; f.frequency.value = freq; f.Q.value = 0.8;
  const g = c.createGain();
  g.gain.setValueAtTime(0.5, t);
  g.gain.exponentialRampToValueAtTime(0.0001, t + dur);
  src.connect(f); f.connect(g); g.connect(audio.master);
  src.start(t); src.stop(t + dur + 0.05);
}

// ---------------------------------------------------------------------------
// Generative ambient music: a slow pad in a minor mode with sparse bells.
// ---------------------------------------------------------------------------
const CHORDS = [
  [110, 130.81, 164.81, 220],     // Am
  [87.31, 110, 130.81, 174.61],   // F
  [98, 123.47, 146.83, 196],       // G
  [82.41, 103.83, 123.47, 164.81], // E
];
const BELLS = [440, 523.25, 587.33, 659.25, 783.99, 880];

function startMusic() {
  const c = audio.ctx;
  audio.chordIdx = 0;
  scheduleChord();
  audio.musicTimer = setInterval(scheduleChord, 14000);
  // occasional bell
  setInterval(() => {
    if (!audio.enabled || !audio.started) return;
    if (Math.random() < 0.6) {
      const f = BELLS[Math.floor(Math.random() * BELLS.length)];
      bell(c, c.currentTime + Math.random() * 2, f);
    }
  }, 5200);
}

function scheduleChord() {
  if (!audio.started) return;
  const c = audio.ctx;
  const chord = CHORDS[audio.chordIdx % CHORDS.length];
  audio.chordIdx++;
  const t = c.currentTime;
  const dur = 14;
  for (let i = 0; i < chord.length; i++) {
    const o = c.createOscillator();
    o.type = i === 0 ? 'sawtooth' : 'triangle';
    o.frequency.value = chord[i] * (1 + (i % 2 ? 0.0015 : -0.0015));
    const g = c.createGain();
    g.gain.setValueAtTime(0, t);
    g.gain.linearRampToValueAtTime(0.05 / (i + 1), t + 3);
    g.gain.setValueAtTime(0.05 / (i + 1), t + dur - 4);
    g.gain.linearRampToValueAtTime(0, t + dur);
    o.connect(g); g.connect(audio.musicGain);
    o.start(t); o.stop(t + dur + 0.1);
  }
}

function bell(c, t, freq) {
  const o = c.createOscillator(); o.type = 'sine'; o.frequency.value = freq;
  const o2 = c.createOscillator(); o2.type = 'sine'; o2.frequency.value = freq * 2.01;
  const g = c.createGain();
  g.gain.setValueAtTime(0, t);
  g.gain.linearRampToValueAtTime(0.05, t + 0.02);
  g.gain.exponentialRampToValueAtTime(0.0001, t + 3.5);
  o.connect(g); o2.connect(g); g.connect(audio.musicGain);
  o.start(t); o2.start(t); o.stop(t + 3.6); o2.stop(t + 3.6);
}