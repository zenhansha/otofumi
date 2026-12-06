// 推定レベル（目安）。判定のあるノーツの密度・同時押し・フリック・ロングから計算する。
const RANGE = { easy: [5, 10], normal: [10, 17], hard: [15, 24], expert: [21, 31], master: [25, 37] };

export function estimateLevel(chart, diffKey) {
  const ts = [];
  let chords = 0, flicks = 0;
  const byT = new Map();
  for (const n of chart.notes) {
    ts.push(n.t);
    if (n.flick) flicks++;
    const k = n.t.toFixed(3);
    byT.set(k, (byT.get(k) || 0) + 1);
  }
  for (const v of byT.values()) if (v >= 2) chords++;
  let holdTime = 0;
  for (const s of chart.slides) {
    for (const p of s.pts) if (p.kind !== 'hidden') ts.push(p.t);
    if (s.pts[s.pts.length - 1].flick) flicks++;
    holdTime += s.pts[s.pts.length - 1].t - s.pts[0].t;
  }
  ts.sort((a, b) => a - b);
  if (ts.length < 4) return RANGE[diffKey][0];
  // 4秒窓の密度
  const W = 4;
  const dens = [];
  let j = 0;
  for (let i = 0; i < ts.length; i++) {
    while (ts[j] < ts[i] - W) j++;
    dens.push((i - j + 1) / W);
  }
  dens.sort((a, b) => a - b);
  const d90 = dens[Math.floor(dens.length * 0.9)], dmax = dens[dens.length - 1];
  const span = Math.max(30, ts[ts.length - 1] - ts[0]);
  const avg = ts.length / span;
  const score = 0.45 * d90 + 0.25 * dmax + 0.3 * avg;
  let lv = 3.2 + 2.6 * score + 4 * (chords / ts.length) + 2.5 * (flicks / ts.length) + 1.2 * Math.min(1, holdTime / span);
  const [lo, hi] = RANGE[diffKey];
  lv = Math.round(Math.max(lo, Math.min(hi, lv)));
  return lv;
}
