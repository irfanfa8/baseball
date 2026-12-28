// All sounds are synthesized with WebAudio, so no audio assets are needed.
export class Sound {
  constructor() {
    this.ctx = null;
    this.muted = false;
    this.crowdGain = null;
  }

  unlock() {
    if (this.ctx) {
      if (this.ctx.state === 'suspended') this.ctx.resume();
      return;
    }
    const AC = window.AudioContext || window.webkitAudioContext;
    if (!AC) return;
    this.ctx = new AC();
    this.master = this.ctx.createGain();
    this.master.gain.value = 0.8;
    this.master.connect(this.ctx.destination);
    const len = this.ctx.sampleRate * 2;
    this.noise = this.ctx.createBuffer(1, len, this.ctx.sampleRate);
    const d = this.noise.getChannelData(0);
    let last = 0;
    for (let i = 0; i < len; i++) {
      const w = Math.random() * 2 - 1;
      last = 0.97 * last + 0.03 * w; // brownish for crowd
      d[i] = w * 0.5 + last * 3;
    }
    this.startCrowd();
  }

  noiseSrc(loop = false) {
    const s = this.ctx.createBufferSource();
    s.buffer = this.noise;
    s.loop = loop;
    return s;
  }

  startCrowd() {
    const src = this.noiseSrc(true);
    const f = this.ctx.createBiquadFilter();
    f.type = 'bandpass';
    f.frequency.value = 700;
    f.Q.value = 0.6;
    this.crowdGain = this.ctx.createGain();
    this.crowdGain.gain.value = 0.05;
    src.connect(f).connect(this.crowdGain).connect(this.master);
    src.start();
  }

  cheer(level = 1, dur = 3) {
    if (!this.ctx || this.muted) return;
    const g = this.crowdGain.gain;
    const t = this.ctx.currentTime;
    g.cancelScheduledValues(t);
    g.setValueAtTime(g.value, t);
    g.linearRampToValueAtTime(0.05 + 0.45 * level, t + 0.35);
    g.linearRampToValueAtTime(0.05, t + dur);
  }

  groan() {
    this.cheer(0.15, 1.2);
  }

  env(node, t, a, peak, dur) {
    node.gain.setValueAtTime(0.0001, t);
    node.gain.exponentialRampToValueAtTime(peak, t + a);
    node.gain.exponentialRampToValueAtTime(0.0001, t + dur);
  }

  crack(power = 1) {
    if (!this.ctx || this.muted) return;
    const t = this.ctx.currentTime;
    const n = this.noiseSrc();
    const bp = this.ctx.createBiquadFilter();
    bp.type = 'bandpass';
    bp.frequency.value = 1800 + power * 1200;
    bp.Q.value = 1.2;
    const g = this.ctx.createGain();
    this.env(g, t, 0.002, 0.9 * (0.4 + power * 0.6), 0.12);
    n.connect(bp).connect(g).connect(this.master);
    n.start(t);
    n.stop(t + 0.2);
    const o = this.ctx.createOscillator();
    o.type = 'triangle';
    o.frequency.setValueAtTime(900 + power * 500, t);
    o.frequency.exponentialRampToValueAtTime(220, t + 0.08);
    const g2 = this.ctx.createGain();
    this.env(g2, t, 0.001, 0.5 * power + 0.15, 0.1);
    o.connect(g2).connect(this.master);
    o.start(t);
    o.stop(t + 0.12);
  }

  mitt() {
    if (!this.ctx || this.muted) return;
    const t = this.ctx.currentTime;
    const n = this.noiseSrc();
    const lp = this.ctx.createBiquadFilter();
    lp.type = 'lowpass';
    lp.frequency.value = 600;
    const g = this.ctx.createGain();
    this.env(g, t, 0.002, 0.8, 0.09);
    n.connect(lp).connect(g).connect(this.master);
    n.start(t);
    n.stop(t + 0.12);
  }

  whoosh() {
    if (!this.ctx || this.muted) return;
    const t = this.ctx.currentTime;
    const n = this.noiseSrc();
    const bp = this.ctx.createBiquadFilter();
    bp.type = 'bandpass';
    bp.Q.value = 2;
    bp.frequency.setValueAtTime(300, t);
    bp.frequency.exponentialRampToValueAtTime(1500, t + 0.15);
    bp.frequency.exponentialRampToValueAtTime(400, t + 0.3);
    const g = this.ctx.createGain();
    this.env(g, t, 0.06, 0.35, 0.3);
    n.connect(bp).connect(g).connect(this.master);
    n.start(t);
    n.stop(t + 0.35);
  }

  call(text) {
    if (this.muted || !('speechSynthesis' in window)) return;
    try {
      const u = new SpeechSynthesisUtterance(text);
      u.rate = 1.15;
      u.pitch = 0.8;
      u.volume = 0.9;
      speechSynthesis.cancel();
      speechSynthesis.speak(u);
    } catch {
      /* ignore */
    }
  }
}
