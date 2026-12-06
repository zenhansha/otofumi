// 曲全体の見取り図：波形・構成の色帯・ノーツの密度・再生位置。クリック/ドラッグでシーク。
const SECTION_CSS = {
  intro: '#8a93a6', verse: '#4fd1a5', pre: '#56c2ff', chorus: '#ffcb47',
  inter: '#6f8bff', bridge: '#b77cff', outro: '#9b7cd6',
};

export class Timeline {
  constructor(canvas, onSeek) {
    this.cv = canvas;
    this.g = canvas.getContext('2d');
    this.onSeek = onSeek;
    this.duration = 1;
    this.t = 0;
    this.waveform = null;
    this.sections = [];
    this.density = null;
    let drag = false;
    const seek = (e) => {
      const r = canvas.getBoundingClientRect();
      const u = Math.max(0, Math.min(1, (e.clientX - r.left) / r.width));
      this.onSeek(u * this.duration);
    };
    canvas.addEventListener('pointerdown', (e) => { drag = true; canvas.setPointerCapture(e.pointerId); seek(e); });
    canvas.addEventListener('pointermove', (e) => { if (drag) seek(e); });
    canvas.addEventListener('pointerup', () => { drag = false; });
  }

  setData({ duration, waveform, sections }) {
    this.duration = duration;
    this.waveform = waveform;
    this.sections = sections || [];
    this.draw();
  }

  setChart(chart) {
    const n = 300;
    const d = new Float32Array(n);
    const add = (t) => { const i = Math.floor((t / this.duration) * n); if (i >= 0 && i < n) d[i]++; };
    for (const x of chart.notes) add(x.t);
    for (const s of chart.slides) for (const p of s.pts) if (p.kind !== 'hidden') add(p.t);
    let mx = 1;
    for (const v of d) mx = Math.max(mx, v);
    this.density = Array.from(d, (v) => v / mx);
    this.sections = chart.sections;
    this.draw();
  }

  setTime(t) {
    if (Math.abs(t - this.t) < 0.03) return;
    this.t = t;
    this.draw();
  }

  draw() {
    const dpr = Math.min(2, window.devicePixelRatio || 1);
    const r = this.cv.getBoundingClientRect();
    const w = Math.max(10, Math.round(r.width * dpr)), h = Math.max(10, Math.round(r.height * dpr));
    if (this.cv.width !== w || this.cv.height !== h) { this.cv.width = w; this.cv.height = h; }
    const g = this.g;
    g.clearRect(0, 0, w, h);
    const X = (t) => (t / this.duration) * w;
    const bandH = 16 * dpr;
    // 構成
    g.font = `600 ${Math.round(10.5 * dpr)}px "Hiragino Sans", "Yu Gothic UI", sans-serif`;
    g.textBaseline = 'middle';
    for (const s of this.sections) {
      const x0 = X(s.t0), x1 = X(s.t1);
      g.fillStyle = SECTION_CSS[s.kind] || '#888';
      g.globalAlpha = 0.85;
      g.fillRect(x0, 0, Math.max(1, x1 - x0 - 1.5 * dpr), bandH);
      g.globalAlpha = 1;
      if (x1 - x0 > 34 * dpr) {
        g.fillStyle = '#0b0f1e';
        g.fillText(s.label, x0 + 5 * dpr, bandH / 2 + 0.5);
      }
    }
    // 波形
    const top = bandH + 3 * dpr, wh = h - top;
    if (this.waveform) {
      const wf = this.waveform, n = wf.length / 2;
      g.fillStyle = 'rgba(150,170,220,0.35)';
      for (let i = 0; i < w; i++) {
        const k = Math.floor((i / w) * n);
        const mn = wf[2 * k], mx = wf[2 * k + 1];
        const mid = top + wh / 2;
        g.fillRect(i, mid - mx * wh * 0.48, 1, Math.max(1, (mx - mn) * wh * 0.48));
      }
    }
    // ノーツ密度
    if (this.density) {
      const n = this.density.length;
      g.beginPath();
      g.moveTo(0, h);
      for (let i = 0; i < n; i++) g.lineTo((i / n) * w, h - this.density[i] * wh * 0.9);
      g.lineTo(w, h);
      g.closePath();
      g.fillStyle = 'rgba(255,120,190,0.28)';
      g.fill();
    }
    // 再生位置
    const px = X(this.t);
    g.fillStyle = '#ffffff';
    g.fillRect(px - dpr, 0, 2 * dpr, h);
  }
}
