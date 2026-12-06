// 打鍵音（その場で合成。外部の音源ファイルは使わない）
export class Sfx {
  constructor(ac, out) {
    this.ac = ac;
    this.out = out;
    this.buf = {};
    const sr = ac.sampleRate;
    const make = (len, fn) => {
      const b = ac.createBuffer(1, Math.round(len * sr), sr);
      const d = b.getChannelData(0);
      let prev = 0;
      for (let i = 0; i < d.length; i++) {
        const t = i / sr;
        const r = fn(t, () => Math.random() * 2 - 1, prev);
        d[i] = r; prev = r;
      }
      return b;
    };
    this.buf.tap = make(0.09, (t, n) => 0.55 * Math.sin(2 * Math.PI * 1760 * t) * Math.exp(-t / 0.018) + 0.35 * n() * Math.exp(-t / 0.006));
    this.buf.crit = make(0.35, (t) => 0.4 * (Math.sin(2 * Math.PI * 1568 * t) + 0.6 * Math.sin(2 * Math.PI * 2349 * t) + 0.3 * Math.sin(2 * Math.PI * 3136 * t)) * Math.exp(-t / 0.09));
    this.buf.flick = make(0.16, (t, n) => {
      const f = 900 + 5000 * t;
      return 0.5 * Math.sin(2 * Math.PI * f * t) * Math.exp(-t / 0.05) * Math.min(1, t / 0.004) + 0.15 * n() * Math.exp(-t / 0.03);
    });
    this.buf.trace = make(0.05, (t) => 0.3 * Math.sin(2 * Math.PI * 2637 * t) * Math.exp(-t / 0.012));
    this.buf.tick = make(0.06, (t) => 0.32 * Math.sin(2 * Math.PI * 2093 * t) * Math.exp(-t / 0.015));
  }
  play(kind, when = 0, gain = 1) {
    const b = this.buf[kind] || this.buf.tap;
    const src = this.ac.createBufferSource();
    src.buffer = b;
    const g = this.ac.createGain();
    g.gain.value = gain;
    src.connect(g).connect(this.out);
    src.start(Math.max(this.ac.currentTime, when));
  }
}
