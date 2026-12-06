// ギミック：速度変化（ストップ・加速・拍に合わせた脈動）と、判定のない装飾ライン（ガイド）
import { SECTION_STYLE } from './difficulty.js';

const RES = 8; // 速度表の細かさ（1拍を8分割）

export function addGimmicks(chart, G, ctx) {
  const { gimmick, diffKey, R, slots, pitchToX, tm } = ctx;
  if (!gimmick) return;
  const low = diffKey === 'easy' || diffKey === 'normal';
  const speedOn = gimmick >= (low ? 2 : 1);
  const secs = chart.sections;
  const B = (t) => tm.timeToBeat(t);
  const lastNoteT = Math.max(0, ...chart.notes.map((n) => n.t), ...chart.slides.map((s) => s.pts[s.pts.length - 1].t));
  const lastBeat = B(lastNoteT);
  const endBeat = B(chart.duration) + 1;
  const n = Math.ceil(endBeat * RES) + RES;
  const scale = new Float32Array(n).fill(1);
  const fill = (b0, b1, v) => {
    for (let i = Math.max(0, Math.round(b0 * RES)); i < Math.min(n, Math.round(b1 * RES)); i++) scale[i] = v;
  };
  const objTimes = [...chart.notes.map((x) => x.t), ...chart.slides.map((s) => s.pts[0].t)].sort((a, b) => a - b);
  const hasNoteIn = (t0, t1) => objTimes.some((t) => t > t0 + 1e-3 && t < t1 - 1e-3);
  const fx = [];

  if (speedOn) {
    // 区間の種類ごとの効果
    const chorusIdx = secs.map((s, i) => (s.kind === 'chorus' ? i : -1)).filter((i) => i >= 0);
    for (const i of chorusIdx) {
      const s = secs[i];
      const b0 = Math.round(B(s.t0));
      const b1 = Math.round(B(s.t1));
      const isLast = !!G.structure.sections[i]?.last;
      // 拍に合わせて脈打つスクロール（平均すると等速）
      const pulse = gimmick >= 3 ? true : gimmick >= 2 && isLast;
      if (pulse && !(low && gimmick < 3)) {
        for (let b = b0 + 4; b < b1; b++) { fill(b, b + 0.5, 1.45); fill(b + 0.5, b + 1, 0.55); }
        fx.push({ t: s.t0, label: '脈動スクロール' });
      }
      // サビ前の加速 → サビ頭で一瞬ためる
      const brk = G.structure.breaks.find((k) => Math.abs(k.t1 - s.t0) < 0.2);
      if (gimmick >= 2 && !brk && i > 0 && b0 - 8 > 4) {
        for (let j = 0; j < 8; j++) fill(b0 - 8 + j, b0 - 7 + j, 1 + 0.11 * (j + 1));
        fill(b0, b0 + 1, 0.55);
        fx.push({ t: tm.beatToTime(b0 - 8), label: '加速' });
      }
    }
    // ブレイクで止まる
    for (const k of G.structure.breaks) {
      const b0 = B(k.t0), b1 = B(k.t1);
      const v = hasNoteIn(k.t0, k.t1) ? 0.4 : 0.08;
      fill(b0, b1, v);
      fx.push({ t: k.t0, label: 'ストップ' });
    }
    // 間奏・Cメロはゆっくり（先まで見える）
    if (gimmick >= 2) {
      for (const s of secs) if (s.kind === 'inter' || s.kind === 'bridge') { fill(B(s.t0), B(s.t1), 0.7); fx.push({ t: s.t0, label: 'スロー' }); }
    }
    // 大きなアクセントの直前で一瞬止める（全開のみ）
    if (gimmick >= 3) {
      let cnt = 0;
      for (const nt of chart.notes) {
        if (!nt.crit || cnt >= 4) continue;
        const sec = secs.find((s) => nt.t >= s.t0 && nt.t < s.t1);
        if (!sec || sec.kind !== 'chorus' || Math.abs(nt.t - sec.t0) < 0.05) continue;
        const b = nt.beat;
        if (hasNoteIn(tm.beatToTime(b - 1), nt.t)) continue;
        fill(b - 1, b - 0.5, 1.9); fill(b - 0.5, b, 0.1);
        cnt++;
        fx.push({ t: nt.t, label: 'ため' });
      }
    }
    // 最後のノーツのあとは余韻
    fill(lastBeat + 0.5, endBeat + 1, 0.3);
  }
  // 速度表 → 変化点
  const changes = [{ beat: 0, timeScale: 1 }];
  for (let i = 1; i < n; i++) if (scale[i] !== scale[i - 1]) changes.push({ beat: i / RES, timeScale: +scale[i].toFixed(3) });
  chart.groups[0].changes = changes;
  chart.effects = fx;

  // ---- 装飾ライン ----
  const guides = [];
  const parallax = gimmick >= 2;
  const deco = parallax ? 1 : 0;
  if (parallax) chart.groups.push({ changes: [{ beat: 0, timeScale: 0.72 }] });
  const g = (color, fade, group, pts) => guides.push({ type: 'guide', color, fade, group, pts });
  const P = (beat, x, w = 1, ease = 'linear') => ({ beat, t: tm.beatToTime(beat), x, w, ease });
  const colorOf = (kind) => (SECTION_STYLE[kind] || SECTION_STYLE.verse).guide;

  // (a) ロングの鏡像の光（左右対称の影）
  for (const sl of chart.slides) {
    const sec = secs.find((s) => sl.pts[0].t >= s.t0 && sl.pts[0].t < s.t1);
    if (!sec || !['chorus', 'pre', 'bridge'].includes(sec.kind)) continue;
    const mirrorBusy = chart.slides.some((o) => o !== sl && o.pts[0].t < sl.pts[sl.pts.length - 1].t && o.pts[o.pts.length - 1].t > sl.pts[0].t);
    if (mirrorBusy || R() > 0.65) continue;
    g(sl.crit ? 'yellow' : colorOf(sec.kind), 'out', 0, sl.pts.map((p) => P(p.beat, 12 - p.x, p.w, p.ease)));
  }
  // (b) ノーツの少ない区間に、旋律に沿って流れるリボン
  for (const s of secs) {
    if (!['intro', 'inter', 'outro', 'bridge'].includes(s.kind)) continue;
    const b0 = Math.ceil(B(s.t0) * 2) / 2, b1 = Math.floor(B(Math.min(s.t1, lastNoteT + 4)) * 2) / 2;
    let run = [];
    const flush = () => {
      if (run.length >= 4) g('cyan', 'in', 0, run);
      run = [];
    };
    for (let b = b0; b <= b1; b += 0.5) {
      const t = tm.beatToTime(b);
      const si = slotNear(slots, t);
      const p = si ? si.pitch : NaN;
      if (Number.isNaN(p)) { flush(); continue; }
      run.push(P(b, Math.round(pitchToX(p) - 0.5) + 0.5, 1, 'linear'));
    }
    flush();
  }
  if (gimmick >= 2) {
    for (const s of secs) {
      if (s.kind !== 'chorus') continue;
      const b0 = Math.round(B(s.t0)), b1 = Math.round(B(s.t1));
      // (c) 端で拍を刻むレール
      const left = [], right = [];
      for (let b = b0; b <= b1; b += 0.5) {
        const k = Math.round((b - b0) * 2) % 2;
        left.push(P(b, k ? 1.5 : 0.5, 1));
        right.push(P(b, k ? 10.5 : 11.5, 1));
      }
      g(colorOf('chorus'), 'none', deco, left);
      g(colorOf('chorus'), 'none', deco, right);
      // (d) サビ頭で中央から広がる扇
      for (const x of [0.5, 2.5, 4.5, 7.5, 9.5, 11.5]) g('yellow', 'in', deco, [P(b0 - 2, 6, 1, 'out'), P(b0, x, 1)]);
    }
  }
  // (e) 光の雨（全開のみ）
  if (gimmick >= 3) {
    for (const s of secs) {
      const isLast = s.kind === 'chorus' && G.structure.sections.find((x) => x.t0 === s.t0)?.last;
      if (!(isLast || s.kind === 'inter')) continue;
      for (let b = Math.ceil(B(s.t0)); b < Math.floor(B(s.t1)); b++) {
        for (let k = 0; k < 2; k++) {
          const x = Math.floor(R() * 12) + 0.5;
          const off = k * 0.5 + R() * 0.25;
          g(R() < 0.5 ? 'blue' : 'cyan', 'out', deco, [P(b + off, x, 1), P(b + off + 0.5, x, 1)]);
        }
      }
    }
  }
  // (f) エンディング：両端から中央へ収束
  if (lastNoteT > 0) {
    const b = lastBeat;
    for (const [x0, x1] of [[0.5, 5.5], [11.5, 6.5], [3.5, 5.5], [8.5, 6.5]]) g('purple', 'out', 0, [P(b, x0, 1, 'out'), P(b + 4, x1, 1)]);
  }
  chart.guides = guides.slice(0, 1200);
}

function slotNear(slots, t) {
  let lo = 0, hi = slots.length - 1;
  if (hi < 0) return null;
  while (hi - lo > 1) { const m = (lo + hi) >> 1; if (slots[m].t <= t) lo = m; else hi = m; }
  return Math.abs(slots[lo].t - t) < Math.abs(slots[hi].t - t) ? slots[lo] : slots[hi];
}
