// 譜面の全体図（エディタのように、下から上へ時間が進む縦の列を並べる）
import { easeValue } from '../chart/model.js';

const SECTION_CSS = {
  intro: '#8a93a6', verse: '#4fd1a5', pre: '#56c2ff', chorus: '#ffcb47',
  inter: '#6f8bff', bridge: '#b77cff', outro: '#9b7cd6',
};
const GUIDE_CSS = {
  neutral: '200,210,230', red: '255,90,100', green: '90,240,160', blue: '110,140,255',
  yellow: '255,214,90', purple: '190,120,255', cyan: '90,220,255', black: '80,80,100',
};

export function drawOverview(canvas, chart, opts = {}) {
  const beatsPerCol = opts.beatsPerCol || 16;
  const pxBeat = opts.pxBeat || 26;
  const laneW = opts.laneW || 9;
  const pad = 26, gap = 18;
  const tm = chart.timeMap;
  const endBeat = Math.ceil(tm.timeToBeat(chart.duration));
  const nCol = Math.ceil(endBeat / beatsPerCol);
  const colW = laneW * 12;
  const W = pad * 2 + nCol * colW + (nCol - 1) * gap;
  const H = pad * 2 + beatsPerCol * pxBeat;
  const dpr = Math.min(2, window.devicePixelRatio || 1);
  canvas.width = W * dpr; canvas.height = H * dpr;
  canvas.style.width = `${W}px`; canvas.style.height = `${H}px`;
  const g = canvas.getContext('2d');
  g.setTransform(dpr, 0, 0, dpr, 0, 0);
  g.fillStyle = '#0a0e1d';
  g.fillRect(0, 0, W, H);
  const pos = (beat, x) => {
    const c = Math.floor(beat / beatsPerCol);
    const b = beat - c * beatsPerCol;
    return { c, x: pad + c * (colW + gap) + x * laneW, y: H - pad - b * pxBeat };
  };
  // 列の背景・拍線・構成の色
  for (let c = 0; c < nCol; c++) {
    const x0 = pad + c * (colW + gap);
    g.fillStyle = '#121833';
    g.fillRect(x0, pad, colW, beatsPerCol * pxBeat);
    for (let l = 1; l < 12; l++) {
      g.fillStyle = l === 6 ? 'rgba(255,255,255,0.12)' : 'rgba(255,255,255,0.04)';
      g.fillRect(x0 + l * laneW, pad, 1, beatsPerCol * pxBeat);
    }
    for (let k = 0; k <= beatsPerCol; k++) {
      const beat = c * beatsPerCol + k;
      const y = H - pad - k * pxBeat;
      const bar = beat >= tm.L && (beat - tm.L) % 4 === 0;
      g.fillStyle = bar ? 'rgba(255,255,255,0.28)' : 'rgba(255,255,255,0.07)';
      g.fillRect(x0, y, colW, 1);
      if (bar && k < beatsPerCol) {
        g.fillStyle = 'rgba(255,255,255,0.45)';
        g.font = '9px sans-serif';
        g.textAlign = 'right';
        g.fillText(String((beat - tm.L) / 4 + 1), x0 - 3, y - 2);
      }
    }
  }
  for (const s of chart.sections) {
    const b0 = tm.timeToBeat(s.t0), b1 = tm.timeToBeat(s.t1);
    for (let b = b0; b < b1;) {
      const c = Math.floor(b / beatsPerCol);
      const e = Math.min(b1, (c + 1) * beatsPerCol);
      const p0 = pos(b, 0), p1 = pos(e - 1e-6, 0);
      g.fillStyle = SECTION_CSS[s.kind] || '#888';
      g.fillRect(p0.x + colW + 2, p1.y, 3, p0.y - p1.y);
      b = e;
    }
  }
  const strip = (pts, color, widthMul = 1) => {
    // 列をまたぐときは分けて描く
    for (let k = 0; k + 1 < pts.length; k++) {
      const a = pts[k], b = pts[k + 1];
      const steps = Math.max(2, Math.ceil((b.beat - a.beat) * 6));
      for (let j = 0; j < steps; j++) {
        const u0 = j / steps, u1 = (j + 1) / steps;
        const bb0 = a.beat + (b.beat - a.beat) * u0, bb1 = a.beat + (b.beat - a.beat) * u1;
        const x0 = a.x + (b.x - a.x) * easeValue(a.ease, u0), x1 = a.x + (b.x - a.x) * easeValue(a.ease, u1);
        const p0 = pos(bb0, 0), p1 = pos(bb1 - 1e-6, 0);
        if (p0.c !== p1.c) continue;
        const hw0 = (a.w * widthMul) / 2 * laneW, hw1 = (a.w * widthMul) / 2 * laneW;
        const X0 = p0.x + x0 * laneW, X1 = p1.x + x1 * laneW;
        g.fillStyle = color;
        g.beginPath();
        g.moveTo(X0 - hw0 + 1, p0.y); g.lineTo(X0 + hw0 - 1, p0.y); g.lineTo(X1 + hw1 - 1, p1.y); g.lineTo(X1 - hw1 + 1, p1.y);
        g.closePath(); g.fill();
      }
    }
  };
  for (const gd of chart.guides) strip(gd.pts, `rgba(${GUIDE_CSS[gd.color] || GUIDE_CSS.neutral},0.18)`, 0.6);
  for (const sl of chart.slides) strip(sl.pts, sl.crit ? 'rgba(255,200,70,0.45)' : 'rgba(60,235,160,0.42)');
  const HAND = { L: '#ff9b54', R: '#8fa8ff' };
  const note = (beat, x, w, fill, flick, crit = false, hand = null) => {
    const p = pos(beat, x - w / 2);
    g.fillStyle = fill;
    g.fillRect(p.x + 1, p.y - 3, w * laneW - 2, 6);
    if (crit) {
      // 金は白いふち＋中央の点で、ふつうのタップと見分ける
      g.strokeStyle = '#fff6cf'; g.lineWidth = 1.2;
      g.strokeRect(p.x + 1.5, p.y - 3.5, w * laneW - 3, 7);
      g.fillStyle = '#ffffff';
      g.fillRect(p.x + (w * laneW) / 2 - 1.5, p.y - 1.5, 3, 3);
    }
    if (hand && opts.hands) {
      g.fillStyle = HAND[hand];
      g.fillRect(p.x + (w * laneW) / 2 - 2, p.y + 4, 4, 3);
    }
    if (flick) {
      const cx = p.x + (w * laneW) / 2, d = flick === 'left' ? -1 : flick === 'right' ? 1 : 0;
      g.fillStyle = '#ff6fb5';
      g.beginPath(); g.moveTo(cx + d * 5, p.y - 11); g.lineTo(cx - 5, p.y - 4); g.lineTo(cx + 5, p.y - 4); g.closePath(); g.fill();
    }
  };
  for (const sl of chart.slides) {
    for (const p of sl.pts) {
      if (p.kind === 'hidden') continue;
      if (p.kind === 'tick') {
        const q = pos(p.beat, p.x);
        g.fillStyle = sl.crit ? '#ffd45a' : '#6cf0b4';
        g.beginPath(); g.moveTo(q.x, q.y - 4); g.lineTo(q.x + 4, q.y); g.lineTo(q.x, q.y + 4); g.lineTo(q.x - 4, q.y); g.closePath(); g.fill();
        continue;
      }
      note(p.beat, p.x, p.w, sl.crit ? '#ffd45a' : '#5ff0a8', p.flick, sl.crit, p === sl.pts[0] ? sl.hand : null);
    }
  }
  for (const n of chart.notes) {
    const fill = n.crit ? '#ffc21f' : n.trace ? '#c8ff6a' : n.flick ? '#ff7fbd' : '#3fc8ff';
    if (n.trace) {
      const p = pos(n.beat, n.x - n.w / 2);
      g.fillStyle = fill;
      g.fillRect(p.x + 2, p.y - 1.5, n.w * laneW - 4, 3);
      if (n.flick) {
        // トレースフリック
        const cx = p.x + (n.w * laneW) / 2, d = n.flick === 'left' ? -1 : n.flick === 'right' ? 1 : 0;
        g.fillStyle = n.crit ? '#ffd45a' : '#ff6fb5';
        g.beginPath(); g.moveTo(cx + d * 5, p.y - 9); g.lineTo(cx - 4, p.y - 2); g.lineTo(cx + 4, p.y - 2); g.closePath(); g.fill();
      }
    } else note(n.beat, n.x, n.w, fill, n.flick, n.crit, n.hand);
  }
  return { width: W, height: H };
}
