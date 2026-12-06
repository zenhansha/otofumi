// 推定レベル（目安）。コンボ数の密度（1秒あたり）を主に、同時押し・フリック・トレースで少し補正する。
// 本家のおおよその目安：EASY ≒ 1.8/秒→Lv7、NORMAL ≒ 3/秒→Lv12、HARD ≒ 4.5/秒→Lv17、
// EXPERT ≒ 6.3/秒→Lv24、MASTER ≒ 8.5/秒→Lv30、10.5/秒→Lv35
const RANGE = { easy: [5, 11], normal: [10, 17], hard: [14, 24], expert: [20, 31], master: [25, 37], append: [24, 38] };

export function levelFromDensity(x) {
  if (x < 3) return 7 + 4.2 * (x - 1.8);
  if (x < 6.3) return 12 + 3.6 * (x - 3);
  return 23.9 + 2.6 * (x - 6.3);
}

export function estimateLevel(chart, diffKey) {
  const ts = [];
  let chords = 0, flicks = 0, traces = 0;
  const byT = new Map();
  for (const n of chart.notes) {
    ts.push(n.t);
    if (n.trace && !n.flick) traces++;
    if (n.flick) flicks++;
    const k = n.t.toFixed(3);
    byT.set(k, (byT.get(k) || 0) + 1);
  }
  for (const v of byT.values()) if (v >= 2) chords++;
  for (const s of chart.slides) {
    for (const p of s.pts) if (p.kind !== 'hidden') ts.push(p.t);
    if (s.pts[s.pts.length - 1].flick) flicks++;
  }
  ts.sort((a, b) => a - b);
  const range = RANGE[diffKey] || RANGE.master;
  if (ts.length < 4) return range[0];
  // 4秒窓の密度（上位10%）
  const W = 4;
  const dens = [];
  let j = 0;
  for (let i = 0; i < ts.length; i++) {
    while (ts[j] < ts[i] - W) j++;
    dens.push((i - j + 1) / W);
  }
  dens.sort((a, b) => a - b);
  const d90 = dens[Math.floor(dens.length * 0.9)];
  const span = Math.max(30, ts[ts.length - 1] - ts[0]);
  const combo = chart.stats ? chart.stats.combo : ts.length;
  const nps = combo / span;
  const peak = d90 * (combo / ts.length);
  const x = 0.6 * nps + 0.4 * 0.8 * peak;
  const n = ts.length;
  let lv = levelFromDensity(x) + 6 * (chords / n) + 4 * (flicks / n) - 2.5 * (traces / n);
  lv = Math.round(Math.max(range[0], Math.min(range[1], lv)));
  return lv;
}
