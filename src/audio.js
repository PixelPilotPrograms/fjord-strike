// Tiny procedural sound engine. No audio files: oscillators and filtered noise only.

export class GameAudio {
  constructor() {
    this.ctx = null;
    this.master = null;
    this.engine = null;
    this.wind = null;
    this.muted = false;
    this.noiseBuffer = null;
    this.started = false;
  }

  init() {
    if (this.ctx) {
      if (this.ctx.state === 'suspended') this.ctx.resume().catch(() => {});
      return;
    }
    const AC = window.AudioContext || window.webkitAudioContext;
    if (!AC) return;
    try {
      this.ctx = new AC();
    } catch {
      return;
    }
    const ctx = this.ctx;

    this.master = ctx.createGain();
    this.master.gain.value = this.muted ? 0 : 0.5;
    this.master.connect(ctx.destination);

    // White-noise buffer shared by wind, rockets and explosions.
    const len = Math.floor(ctx.sampleRate * 1.5);
    const buf = ctx.createBuffer(1, len, ctx.sampleRate);
    const data = buf.getChannelData(0);
    let last = 0;
    for (let i = 0; i < len; i += 1) {
      const white = Math.random() * 2 - 1;
      last = last * 0.35 + white * 0.65;
      data[i] = last;
    }
    this.noiseBuffer = buf;

    // Engine: two detuned oscillators through a low-pass.
    const engGain = ctx.createGain();
    engGain.gain.value = 0.0;
    const engFilter = ctx.createBiquadFilter();
    engFilter.type = 'lowpass';
    engFilter.frequency.value = 420;
    engFilter.Q.value = 0.9;

    const oscA = ctx.createOscillator();
    oscA.type = 'sawtooth';
    oscA.frequency.value = 52;
    const oscB = ctx.createOscillator();
    oscB.type = 'triangle';
    oscB.frequency.value = 78;
    const gA = ctx.createGain();
    gA.gain.value = 0.5;
    const gB = ctx.createGain();
    gB.gain.value = 0.33;
    oscA.connect(gA).connect(engFilter);
    oscB.connect(gB).connect(engFilter);
    engFilter.connect(engGain).connect(this.master);
    oscA.start();
    oscB.start();

    this.engine = { gain: engGain, filter: engFilter, oscA, oscB };

    // Air rush: looped noise through a band-pass.
    const windSrc = ctx.createBufferSource();
    windSrc.buffer = buf;
    windSrc.loop = true;
    const windFilter = ctx.createBiquadFilter();
    windFilter.type = 'bandpass';
    windFilter.frequency.value = 760;
    windFilter.Q.value = 0.55;
    const windGain = ctx.createGain();
    windGain.gain.value = 0.0;
    windSrc.connect(windFilter).connect(windGain).connect(this.master);
    windSrc.start();
    this.wind = { gain: windGain, filter: windFilter };
    this.started = true;
  }

  setMuted(muted) {
    this.muted = muted;
    if (this.master && this.ctx) {
      this.master.gain.setTargetAtTime(muted ? 0 : 0.5, this.ctx.currentTime, 0.04);
    }
  }

  // Called every animation frame. active=false fades the engine down (pause / menu / game over).
  setEngine(speedFrac, boost, activeRate = 1) {
    if (!this.engine || !this.ctx) return;
    const t = this.ctx.currentTime;
    const rpm = 48 + speedFrac * 28 + boost * 34;
    this.engine.oscA.frequency.setTargetAtTime(rpm, t, 0.07);
    this.engine.oscB.frequency.setTargetAtTime(rpm * 1.5, t, 0.07);
    this.engine.filter.frequency.setTargetAtTime(360 + boost * 620 + speedFrac * 200, t, 0.1);
    this.engine.gain.gain.setTargetAtTime(activeRate > 0 ? 0.085 + boost * 0.055 : 0.0, t, 0.12);
    this.wind.gain.gain.setTargetAtTime(activeRate > 0 ? 0.018 + speedFrac * 0.028 + boost * 0.04 : 0.0, t, 0.14);
    this.wind.filter.frequency.setTargetAtTime(600 + boost * 900 + speedFrac * 380, t, 0.12);
  }

  _noiseBurst(duration, gain, filterType, f0, f1, q = 0.7, delay = 0) {
    if (!this.ctx || !this.noiseBuffer) return;
    const ctx = this.ctx;
    const t = ctx.currentTime + delay;
    const src = ctx.createBufferSource();
    src.buffer = this.noiseBuffer;
    src.loop = true;
    const filter = ctx.createBiquadFilter();
    filter.type = filterType;
    filter.frequency.setValueAtTime(f0, t);
    filter.frequency.exponentialRampToValueAtTime(Math.max(30, f1), t + duration);
    filter.Q.value = q;
    const g = ctx.createGain();
    g.gain.setValueAtTime(0.0001, t);
    g.gain.exponentialRampToValueAtTime(gain, t + 0.012);
    g.gain.exponentialRampToValueAtTime(0.0001, t + duration);
    src.connect(filter).connect(g).connect(this.master);
    src.start(t);
    src.stop(t + duration + 0.05);
  }

  _tone(type, f0, f1, duration, gain, delay = 0) {
    if (!this.ctx) return;
    const ctx = this.ctx;
    const t = ctx.currentTime + delay;
    const osc = ctx.createOscillator();
    osc.type = type;
    osc.frequency.setValueAtTime(f0, t);
    osc.frequency.exponentialRampToValueAtTime(Math.max(20, f1), t + duration);
    const g = ctx.createGain();
    g.gain.setValueAtTime(0.0001, t);
    g.gain.exponentialRampToValueAtTime(gain, t + 0.006);
    g.gain.exponentialRampToValueAtTime(0.0001, t + duration);
    osc.connect(g).connect(this.master);
    osc.start(t);
    osc.stop(t + duration + 0.04);
  }

  shoot(rocket = false) {
    if (!this.ctx) return;
    if (rocket) {
      this._noiseBurst(0.5, 0.34, 'bandpass', 1300, 180, 0.8);
      this._tone('sawtooth', 180, 48, 0.42, 0.22);
    } else {
      this._tone('square', 880, 170, 0.085, 0.075);
      this._noiseBurst(0.065, 0.09, 'highpass', 2200, 900, 0.5);
    }
  }

  explosion(size = 1) {
    if (!this.ctx) return;
    const s = Math.min(1.4, Math.max(0.5, size));
    this._noiseBurst(0.75 * s, 0.5, 'lowpass', 1700, 90, 0.6);
    this._tone('sine', 120, 34, 0.55, 0.42 * s);
    this._noiseBurst(0.35, 0.2, 'bandpass', 2500, 500, 0.6, 0.02);
  }

  hit() {
    if (!this.ctx) return;
    this._tone('triangle', 1300, 760, 0.06, 0.07);
    this._noiseBurst(0.05, 0.08, 'highpass', 3000, 1800, 0.5);
  }

  damage() {
    if (!this.ctx) return;
    this._tone('sine', 150, 52, 0.32, 0.36);
    this._noiseBurst(0.22, 0.26, 'lowpass', 900, 140, 0.7);
  }

  ui() {
    if (!this.ctx) return;
    this._tone('sine', 620, 880, 0.09, 0.06);
  }
}
