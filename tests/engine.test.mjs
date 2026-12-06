// npm test で実行（node --test）
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { synthSong } from '../js/demo/synth.js';
import { analyzeAudio, analyzeGrid } from '../js/analysis/analyze.js';
import { generateChart } from '../js/chart/generate.js';
import { DIFF_ORDER, DIFFS } from '../js/chart/difficulty.js';
import { toUSC } from '../js/export/usc.js';
import { toSUS, parseSUS } from '../js/export/sus.js';
import { TimeMap, ScaledTime } from '../js/chart/model.js';
import { evaluate } from './bench-analysis.mjs';
import { checkChart } from './bench-chart.mjs';

const CASES = [
  { name: '一定テンポ 157.3', opts: {} },
  { name: '一定テンポ 192・遅い開始', opts: { tempo: [{ bar: 0, bpm: 192 }], offset: 1.234, seed: 11 } },
  { name: 'テンポ変化 150→180', opts: { tempo: [{ bar: 0, bpm: 150 }, { bar: 28, bpm: 180 }], offset: 0.3, seed: 5 } },
  { name: '残響+音圧 174', opts: { tempo: [{ bar: 0, bpm: 174 }], offset: 0.777, seed: 9, hard: true } },
  { name: '残響+音圧 テンポ変化 136→98', opts: { tempo: [{ bar: 0, bpm: 136 }, { bar: 20, bpm: 98 }], offset: 0.2, seed: 13, hard: true } },
];

const cache = new Map();
function analyzed(c) {
  if (!cache.has(c.name)) {
    const song = synthSong(c.opts);
    const A = analyzeAudio(song.x);
    const G = analyzeGrid(A);
    cache.set(c.name, { song, A, G });
  }
  return cache.get(c.name);
}

for (const c of CASES) {
  test(`解析の精度: ${c.name}`, () => {
    const { song, A, G } = analyzed(c);
    const r = evaluate(song, A, G);
    assert.ok(r.beatMaxMs < 3, `拍の最大誤差 ${r.beatMaxMs.toFixed(2)}ms`);
    assert.ok(r.beatMedianMs < 1, `拍の誤差の中央値 ${r.beatMedianMs.toFixed(2)}ms`);
    assert.ok(r.downbeatOk, '1拍目');
    assert.ok(r.confidence > 0.7, `一致率 ${r.confidence}`);
    const truthChorus = song.truth.sections.filter((s) => s.kind === 'chorus');
    // サビの時間の7割以上をサビと判定できているか（境目の1小節のずれは譜面にほぼ影響しない）
    for (const tc of truthChorus) {
      const t1 = song.truth.sections[song.truth.sections.indexOf(tc) + 1]?.t0 ?? song.duration;
      let cov = 0;
      for (const s of G.structure.sections) if (s.kind === 'chorus') cov += Math.max(0, Math.min(t1, s.t1) - Math.max(tc.t0, s.t0));
      assert.ok(cov / (t1 - tc.t0) >= 0.7, `サビ(${tc.bar0}小節目〜)の判定 ${(cov / (t1 - tc.t0) * 100).toFixed(0)}%`);
    }
  });
}

test('メロディの音符を拾える', () => {
  const { song, A, G } = analyzed(CASES[0]);
  const r = evaluate(song, A, G);
  assert.ok(r.melodyRecall > 0.8, `メロディの再現率 ${r.melodyRecall}`);
});

test('時間軸：拍⇔秒の往復と、リード4拍', () => {
  const beats = [];
  for (let k = 0; k < 64; k++) beats.push(0.37 + k * 0.4);
  const tm = new TimeMap(beats, 1);
  assert.ok(Math.abs(tm.beatToTime(tm.L) - beats[tm.d0]) < 1e-9);
  for (const t of [0.1, 0.5, 3.21, 10.0, 25.55]) assert.ok(Math.abs(tm.beatToTime(tm.timeToBeat(t)) - t) < 1e-9);
  assert.equal(tm.slotBeat(tm.d0 + 3, 0.25), tm.L + 3.25);
  // 速度変化：倍率0.5の区間では見かけの時間が半分進む
  const st = new ScaledTime([{ beat: 0, timeScale: 1 }, { beat: 8, timeScale: 0.5 }, { beat: 12, timeScale: 1 }], tm);
  const t8 = tm.beatToTime(8), t12 = tm.beatToTime(12);
  assert.ok(Math.abs(st.at(t12) - st.at(t8) - (t12 - t8) * 0.5) < 1e-9);
});

for (const c of [CASES[0], CASES[2], CASES[3]]) {
  test(`譜面の正しさ（全難易度・ギミック全段階）: ${c.name}`, () => {
    const { G } = analyzed(c);
    let prevCombo = 0;
    for (const d of DIFF_ORDER) {
      for (const gim of [0, 1, 2, 3]) {
        const ch = generateChart(G, { difficulty: d, gimmick: gim, seed: 3 });
        const pr = checkChart(ch);
        assert.deepEqual(pr, [], `${d} gimmick${gim}: ${pr.slice(0, 3).join(' / ')}`);
        assert.ok(ch.notes.length > 20, `${d} のノーツ数`);
        if (gim === 0) {
          assert.ok(ch.stats.combo > prevCombo, `${d} は下の難易度よりコンボが多い`);
          prevCombo = ch.stats.combo;
          assert.equal(ch.guides.length, 0);
          assert.equal(ch.groups[0].changes.length, 1);
        }
        for (const g of ch.groups) for (const k of g.changes) assert.ok(k.timeScale > 0, '速度は正');
      }
    }
  });
}

test('同じ設定なら同じ譜面、パターン番号を変えると違う譜面', () => {
  const { G } = analyzed(CASES[0]);
  const a = JSON.stringify(toUSC(generateChart(G, { difficulty: 'master', gimmick: 2, seed: 5 })));
  const b = JSON.stringify(toUSC(generateChart(G, { difficulty: 'master', gimmick: 2, seed: 5 })));
  const c = JSON.stringify(toUSC(generateChart(G, { difficulty: 'master', gimmick: 2, seed: 6 })));
  assert.equal(a, b);
  assert.notEqual(a, c);
});

test('USC の形式（version 2）', () => {
  const { G } = analyzed(CASES[0]);
  const ch = generateChart(G, { difficulty: 'expert', gimmick: 3, seed: 1 });
  const u = toUSC(ch);
  assert.equal(u.version, 2);
  assert.equal(u.usc.offset, 0);
  const types = new Set(u.usc.objects.map((o) => o.type));
  for (const t of ['bpm', 'timeScaleGroup', 'single', 'slide', 'guide']) assert.ok(types.has(t), t);
  const groups = u.usc.objects.filter((o) => o.type === 'timeScaleGroup').length;
  for (const o of u.usc.objects) {
    if (o.type === 'single') {
      assert.ok(o.lane - o.size >= -6 - 1e-9 && o.lane + o.size <= 6 + 1e-9);
      assert.ok(o.timeScaleGroup < groups);
      if (o.direction) assert.ok(['up', 'left', 'right'].includes(o.direction));
    }
    if (o.type === 'slide') {
      const cs = o.connections;
      assert.equal(cs[0].type, 'start');
      assert.equal(cs[cs.length - 1].type, 'end');
      for (const k of cs) if (k.ease) assert.ok(['linear', 'in', 'out'].includes(k.ease));
    }
    if (o.type === 'guide') {
      assert.ok(['neutral', 'red', 'green', 'blue', 'yellow', 'purple', 'cyan', 'black'].includes(o.color));
      assert.ok(['in', 'out', 'none'].includes(o.fade));
      for (const m of o.midpoints) assert.ok(m.timeScaleGroup < groups);
    }
  }
});

test('SUS を読み直すと同じノーツ・同じテンポになる', () => {
  const { G } = analyzed(CASES[2]);
  const ch = generateChart(G, { difficulty: 'master', gimmick: 1, seed: 2 });
  const sus = toSUS(ch);
  const p = parseSUS(sus);
  assert.equal(p.tpb, 480);
  // タップ（スライドの金/トレース指定のためのタップを除く）
  const slideKeys = new Set();
  for (const [k, s] of Object.entries(p.slides)) if (k[0] === '3') for (const n of s) slideKeys.add(`${n.lane}:${Math.round(n.t)}`);
  const pureTaps = p.taps.filter((t) => !slideKeys.has(`${t.lane}:${Math.round(t.t)}`));
  assert.equal(pureTaps.length, ch.notes.length);
  // 時刻（tick → 秒）が元のノーツと1ms以内で一致
  const bpmAt = p.bpm.sort((a, b) => a.t - b.t);
  const tickToSec = (tk) => {
    let s = 0, prevT = 0, bpm = bpmAt[0].bpm;
    for (const b of bpmAt) {
      if (b.t > tk) break;
      s += ((b.t - prevT) / 480) * (60 / bpm);
      prevT = b.t; bpm = b.bpm;
    }
    return s + ((tk - prevT) / 480) * (60 / bpm);
  };
  const want = ch.notes.map((n) => n.t).sort((a, b) => a - b);
  const got = pureTaps.map((t) => tickToSec(t.t)).sort((a, b) => a - b);
  let worst = 0;
  for (let i = 0; i < want.length; i++) worst = Math.max(worst, Math.abs(want[i] - got[i]));
  assert.ok(worst < 0.0015, `最大ずれ ${(worst * 1000).toFixed(2)}ms`);
  // ロングの本数
  const starts = Object.entries(p.slides).filter(([k]) => k[0] === '3').flatMap(([, v]) => v).filter((n) => n.type === '1').length;
  assert.equal(starts, ch.slides.length);
});

test('想定運指：同じ手で速すぎない・同時押しは左右・ロング中の手は使わない・交差はほぼなし', () => {
  for (const c of [CASES[0], CASES[3]]) {
    const { G } = analyzed(c);
    for (const d of DIFF_ORDER) {
      const ch = generateChart(G, { difficulty: d, gimmick: 2, seed: 1 });
      const D = DIFFS[d];
      const objs = [
        ...ch.notes.map((n) => ({ t: n.t, t1: n.t, x: n.x, hand: n.hand, trace: n.trace })),
        ...ch.slides.map((s) => ({ t: s.pts[0].t, t1: s.pts[s.pts.length - 1].t, x: s.pts[0].x, hand: s.hand, slide: true })),
      ].sort((a, b) => a.t - b.t);
      for (const o of objs) assert.ok(o.hand === 'L' || o.hand === 'R', `${d} 手が決まっている`);
      for (const h of ['L', 'R']) {
        let prev = null;
        for (const o of objs.filter((x) => x.hand === h)) {
          if (prev) assert.ok(o.t - prev.t1 >= (o.trace ? D.handGap * 0.4 : D.handGap * 0.85) - 1e-3, `${c.name} ${d} ${h} ${o.t.toFixed(3)} 速すぎ`);
          prev = o;
        }
      }
      const byT = new Map();
      for (const o of objs) { const k = o.t.toFixed(4); if (!byT.has(k)) byT.set(k, []); byT.get(k).push(o); }
      for (const list of byT.values()) {
        if (list.length < 2) continue;
        const [a, b] = list.sort((p, q) => p.x - q.x);
        assert.ok(a.hand === 'L' && b.hand === 'R', `${d} ${a.t.toFixed(3)} 同時押しの左右`);
      }
      for (const s of objs.filter((o) => o.slide)) for (const o of objs) if (o !== s && o.hand === s.hand) assert.ok(!(o.t > s.t + 1e-3 && o.t < s.t1 - 1e-3), `${d} ロング中の手 ${o.t.toFixed(3)}`);
      let cross = 0;
      for (let i = 0; i < objs.length; i++) {
        const o = objs[i];
        for (let j = i - 1; j >= 0 && o.t - objs[j].t < 0.2; j--) {
          const p = objs[j];
          if (p.hand === o.hand || Math.abs(p.t - o.t) < 1e-4) continue;
          if (o.hand === 'L' ? o.x > p.x + 0.5 : o.x < p.x - 0.5) cross++;
          break;
        }
      }
      assert.ok(cross <= Math.max(2, objs.length * 0.02), `${c.name} ${d} 交差 ${cross}/${objs.length}`);
    }
  }
});
