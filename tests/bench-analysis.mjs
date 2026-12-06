// 合成曲で解析の精度を測る： node tests/bench-analysis.mjs
import { synthSong } from '../js/demo/synth.js';
import { analyzeAudio, analyzeGrid } from '../js/analysis/analyze.js';

export function evaluate(song, A, G) {
  const tb = song.truth.beatTimes;
  // 検出した拍と正解の拍の対応（音のある区間のみ）
  const errs = [];
  for (const t of tb.slice(0, -1)) {
    let best = Infinity;
    for (const b of G.beats) if (Math.abs(b - t) < Math.abs(best)) best = b - t;
    errs.push(best);
  }
  const abs = errs.map(Math.abs).sort((a, b) => a - b);
  const mean = errs.reduce((a, b) => a + b, 0) / errs.length;
  // 1拍目
  const db = G.beats[G.downbeat];
  const truthDb = song.truth.downbeats;
  let dbErr = Infinity;
  for (const t of truthDb) dbErr = Math.min(dbErr, Math.abs(t - db));
  // 構成の境界（正解の境界ごとに最も近い検出境界、小節単位）
  const barLen = 4 * (tb[1] - tb[0]);
  const det = G.structure.sections.map((s) => s.t0);
  const bErr = song.truth.sections.slice(1).map((s) => Math.min(...det.map((d) => Math.abs(d - s.t0))) / barLen);
  // メロディ
  let melHit = 0;
  for (const m of song.truth.melody) {
    if (A.notes.some((n) => Math.abs(n.t0 - m.t0) < 0.05 && Math.abs(n.midi - m.midi) < 0.6)) melHit++;
  }
  return {
    bpm: G.bpm,
    mode: G.mode,
    beatMedianMs: abs[abs.length >> 1] * 1000,
    beatMaxMs: abs[abs.length - 1] * 1000,
    beatMeanMs: mean * 1000,
    downbeatOk: dbErr < 0.02,
    confidence: G.confidence,
    boundaryBars: bErr.map((v) => +v.toFixed(2)),
    sections: G.structure.sections.map((s) => `${s.label}(${s.bar0}-${s.bar1})`).join(' '),
    melodyRecall: melHit / song.truth.melody.length,
    melodyNotes: A.notes.length,
  };
}

if (import.meta.url === `file:///${process.argv[1].replace(/\\/g, '/')}` || process.argv[1].endsWith('bench-analysis.mjs')) {
  const cases = [
    { name: '一定テンポ 157.3', opts: {} },
    { name: '一定テンポ 128', opts: { tempo: [{ bar: 0, bpm: 128 }], offset: 0.05, seed: 3 } },
    { name: '一定テンポ 192', opts: { tempo: [{ bar: 0, bpm: 192 }], offset: 1.234, seed: 11 } },
    { name: 'テンポ変化 150→180', opts: { tempo: [{ bar: 0, bpm: 150 }, { bar: 28, bpm: 180 }], offset: 0.3, seed: 5 } },
    { name: '残響+音圧 174', opts: { tempo: [{ bar: 0, bpm: 174 }], offset: 0.777, seed: 9, hard: true } },
    { name: '残響+音圧 テンポ変化 136→98', opts: { tempo: [{ bar: 0, bpm: 136 }, { bar: 20, bpm: 98 }], offset: 0.2, seed: 13, hard: true } },
  ];
  for (const c of cases) {
    const song = synthSong(c.opts);
    const t0 = Date.now();
    const A = analyzeAudio(song.x);
    const t1 = Date.now();
    const G = analyzeGrid(A);
    const t2 = Date.now();
    console.log(`\n== ${c.name} (${song.duration.toFixed(1)}s)  解析 ${t1 - t0}ms / グリッド ${t2 - t1}ms`);
    console.log(evaluate(song, A, G));
  }
}
