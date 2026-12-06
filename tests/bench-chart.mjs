// 合成曲から5難易度の譜面を作って、中身を点検する： node tests/bench-chart.mjs
import { synthSong } from '../js/demo/synth.js';
import { analyzeAudio, analyzeGrid } from '../js/analysis/analyze.js';
import { generateChart } from '../js/chart/generate.js';
import { DIFF_ORDER } from '../js/chart/difficulty.js';
import { toUSC } from '../js/export/usc.js';
import { toSUS, parseSUS } from '../js/export/sus.js';

export function checkChart(chart) {
  const problems = [];
  const items = [];
  for (const n of chart.notes) items.push({ t: n.t, l: n.x - n.w / 2, r: n.x + n.w / 2, what: 'tap' });
  for (const s of chart.slides) {
    const p = s.pts[0];
    items.push({ t: p.t, l: p.x - p.w / 2, r: p.x + p.w / 2, what: 'slide' });
    for (let k = 1; k < s.pts.length; k++) if (s.pts[k].beat <= s.pts[k - 1].beat) problems.push(`slide points not increasing at ${p.t.toFixed(2)}`);
  }
  for (const it of items) {
    if (it.l < -1e-6 || it.r > 12 + 1e-6) problems.push(`out of field at ${it.t.toFixed(3)}`);
    if (Math.abs(it.l - Math.round(it.l)) > 1e-6) problems.push(`non-integer lane at ${it.t.toFixed(3)}`);
  }
  items.sort((a, b) => a.t - b.t);
  for (let i = 0; i < items.length; i++) {
    let same = 0;
    for (let j = i + 1; j < items.length && items[j].t - items[i].t < 1e-4; j++) {
      same++;
      if (items[j].l < items[i].r - 1e-6 && items[i].l < items[j].r - 1e-6) problems.push(`overlap at ${items[i].t.toFixed(3)}`);
    }
    if (same >= 2) problems.push(`3+ notes at ${items[i].t.toFixed(3)}`);
  }
  // 指は2本：その瞬間に押さえているロング＋同時に叩くもの ≤ 2
  const spans = chart.slides.map((s) => [s.pts[0].t, s.pts[s.pts.length - 1].t]);
  const at = new Map();
  for (const it of items) { const k = it.t.toFixed(4); at.set(k, (at.get(k) || 0) + 1); }
  for (const [k, cnt] of at) {
    const t = +k;
    const held = spans.filter(([a, b]) => a < t - 1e-4 && b > t + 1e-4).length;
    if (held + cnt > 2) problems.push(`3 fingers at ${k}`);
  }
  // ノーツの時刻と拍の整合
  for (const n of chart.notes) {
    const t2 = chart.timeMap.beatToTime(n.beat);
    if (Math.abs(t2 - n.t) > 0.002) problems.push(`beat/time mismatch ${n.t.toFixed(3)} vs ${t2.toFixed(3)}`);
  }
  return problems;
}

if (process.argv[1].endsWith('bench-chart.mjs')) {
  const song = synthSong({});
  const A = analyzeAudio(song.x);
  const G = analyzeGrid(A);
  for (const d of DIFF_ORDER) {
    for (const gim of [0, 3]) {
      const c = generateChart(G, { difficulty: d, gimmick: gim, seed: 1, title: 'テスト' });
      const pr = checkChart(c);
      const usc = toUSC(c);
      const sus = toSUS(c);
      const ps = parseSUS(sus);
      console.log(`${c.meta.diffName.padEnd(7)} gim${gim} Lv${c.meta.level}  combo ${c.stats.combo}  taps ${c.stats.taps} flick ${c.stats.flicks} crit ${c.stats.crits} trace ${c.stats.traces} holds ${c.stats.holds} guides ${c.stats.guides} speed ${c.groups[0].changes.length}  usc ${usc.usc.objects.length}obj  sus taps ${ps.taps.length}  problems ${pr.length}`);
      if (pr.length) console.log('   ', pr.slice(0, 6).join(' | '));
    }
  }
}
