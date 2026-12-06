// 「どんな音か」を見分ける。譜面の形は、この音の種類から決める。
//   glide   : ぎゅいーん（音程がぐーんと動く）        → くねるスライド
//   vibrato : ゆらゆら（声や音がふるえる）            → 波打つスライド
//   riser   : しゅわわわ…（だんだん明るく大きくなる） → 横断スライド・加速
//   fall    : ひゅーん（音がすっと沈む）              → 外へ流れるスライド・減速
//   fill    : ドコドコ（ドラムのフィル）              → 階段
//   chop    : タタタタッ（同じ音の細かい刻み）        → トレースの連打
//   hats    : チキチキ（ハイハットの細かい刻み）      → トレース
//   stab    : ジャン！（みんなで同時に鳴らすキメ）    → 両手同時
//   impact  : ドーン！ジャーン！（盛り上がりの頭）    → 幅広の金ノーツ
//   silence : 無音（ブレイク）                        → ストップ
//   sustain : 〜〜（音を長く伸ばす）                  → ロング

function pct(arr, q) {
  const a = Float32Array.from(arr).sort();
  return a[Math.min(a.length - 1, Math.floor(q * (a.length - 1)))] || 0;
}

export const EVENT_INFO = {
  glideUp: { sound: 'ぎゅいーん（音程がぐーんと上がる）', note: 'くねって上るスライド' },
  glideDown: { sound: 'ひゅるる（音程がすーっと下がる）', note: 'くねって下るスライド' },
  vibrato: { sound: 'ゆらゆら（音がふるえる）', note: '波打つスライド' },
  riser: { sound: 'しゅわわわ…（だんだん盛り上がる効果音）', note: '端から端へのスライド＋加速' },
  fall: { sound: 'ひゅーん（音がすっと沈む）', note: '外へ流れるスライド＋減速' },
  fill: { sound: 'ドコドコ（ドラムのフィル）', note: '階段' },
  chop: { sound: 'タタタタッ（同じ音の細かい刻み）', note: 'トレースの連打＋トレースフリック' },
  hats: { sound: 'チキチキ（ハイハットの細かい刻み）', note: 'トレース（なぞる）' },
  stab: { sound: 'ジャン！（みんなで同時に鳴らすキメ）', note: '両手同時押し' },
  impact: { sound: 'ドーン！ジャーン！（盛り上がりの頭）', note: '幅広の金ノーツ' },
  silence: { sound: '無音（ブレイク）', note: 'ストップ' },
  sustain: { sound: '〜〜（歌や音を長く伸ばす）', note: '音程に沿って動くロング' },
  melisma: { sound: 'こぶし（伸ばしながら音程が動く）', note: 'ロングに中継点' },
  vocal: { sound: '歌のリズム', note: '音の高さに合わせて左右に動くタップ' },
  fastVocal: { sound: '早口の歌', note: '音の高さに沿ったトレース' },
  drums: { sound: 'ドン・タン（キックとスネア）', note: 'キックとスネアで左右に分かれるタップ' },
  phraseEnd: { sound: 'フレーズの終わり', note: 'フリック' },
  accent: { sound: 'バシッ（強いアクセント）', note: 'フリック' },
  layer: { sound: '歌とドラムが同時に強く鳴る', note: '両手同時押し（片手は歌、片手はドラム）' },
  ghost: { sound: 'すき間の小さな音（ゴースト・細かい刻み）', note: 'なぞるだけのトレース' },
  curvy: { sound: '伸ばしながら声の高さがうねる', note: '声の高さどおりにくねるロング' },
  stream: { sound: 'タカタカ（細かく続くリズム）', note: '階段・トリル・ジグザグの形' },
};

// 1本の配列を、半径rの移動平均でなめらかに（NaNは無視）
function smoothNaN(a, r) {
  const n = a.length, out = new Float32Array(n).fill(NaN);
  for (let i = 0; i < n; i++) {
    if (Number.isNaN(a[i])) continue;
    let s = 0, c = 0;
    for (let j = Math.max(0, i - r); j <= Math.min(n - 1, i + r); j++) if (!Number.isNaN(a[j])) { s += a[j]; c++; }
    out[i] = s / c;
  }
  return out;
}
function smooth(a, r) {
  const n = a.length, out = new Float32Array(n);
  let s = 0;
  const cum = new Float64Array(n + 1);
  for (let i = 0; i < n; i++) { s += a[i]; cum[i + 1] = s; }
  for (let i = 0; i < n; i++) {
    const lo = Math.max(0, i - r), hi = Math.min(n, i + r + 1);
    out[i] = (cum[hi] - cum[lo]) / (hi - lo);
  }
  return out;
}

export function detectEvents(F, fps, beats, slots, notes, structure, first, last) {
  const ev = [];
  const T = F.T;
  const beatLenAt = (t) => {
    let lo = 0, hi = beats.length - 1;
    while (hi - lo > 1) { const m = (lo + hi) >> 1; if (beats[m] <= t) lo = m; else hi = m; }
    return beats[Math.min(lo + 1, beats.length - 1)] - beats[lo] || 0.5;
  };

  // ---- 音程の動き：ぎゅいーん・ゆらゆら ----
  const p = smoothNaN(F.pitch, 2);
  const runs = [];
  let s0 = -1, gap = 0;
  for (let t = 0; t <= T; t++) {
    const v = t < T && !Number.isNaN(p[t]);
    if (v) { if (s0 < 0) s0 = t; gap = 0; } else if (s0 >= 0 && ++gap > 2) { runs.push([s0, t - gap + 1]); s0 = -1; gap = 0; }
  }
  for (const [a, b] of runs) {
    if (b - a < 0.12 * fps) continue;
    // 傾き（半音/秒）
    const sl = new Float32Array(b - a);
    for (let t = a; t < b; t++) {
      const t0 = Math.max(a, t - 2), t1 = Math.min(b - 1, t + 2);
      sl[t - a] = t1 > t0 ? ((p[t1] - p[t0]) * fps) / (t1 - t0) : 0;
    }
    // 同じ向きに速く動き続ける区間
    let g0 = -1, dir = 0;
    const flush = (end) => {
      if (g0 < 0) return;
      const ga = a + g0, gb = a + end;
      const dur = (gb - ga) / fps;
      const change = p[Math.min(b - 1, gb)] - p[ga];
      if (dur >= 0.12 && Math.abs(change) >= 2.5) {
        ev.push({ type: change > 0 ? 'glideUp' : 'glideDown', t0: ga / fps, t1: gb / fps, p0: p[ga], p1: p[Math.min(b - 1, gb)], strength: Math.min(1, Math.abs(change) / 12), contour: sampleContour(p, ga, gb, fps) });
      }
      g0 = -1; dir = 0;
    };
    for (let k = 0; k < sl.length; k++) {
      const d = sl[k] > 9 ? 1 : sl[k] < -9 ? -1 : 0;
      if (d !== 0 && (g0 < 0 || d === dir)) { if (g0 < 0) { g0 = k; dir = d; } }
      else if (g0 >= 0 && d !== dir) flush(k);
    }
    flush(sl.length);
    // ビブラート：ゆっくりした流れを引いた残りが 4〜9Hz で 0.25〜1.5半音ゆれる
    if ((b - a) / fps >= 0.45) {
      const base = smoothNaN(p.subarray(a, b), Math.round(0.12 * fps));
      let zc = 0, ss = 0, n = 0, prev = 0;
      for (let k = 0; k < b - a; k++) {
        const d = p[a + k] - base[k];
        if (Number.isNaN(d)) continue;
        if (n > 0 && Math.sign(d) !== Math.sign(prev) && Math.abs(d - prev) > 0.1) zc++;
        prev = d; ss += d * d; n++;
      }
      const dur = (b - a) / fps;
      const hz = zc / 2 / dur, amp = Math.sqrt(ss / Math.max(1, n));
      if (hz >= 4 && hz <= 9 && amp >= 0.22 && amp <= 1.6) ev.push({ type: 'vibrato', t0: a / fps, t1: b / fps, hz, amp, strength: Math.min(1, amp) });
    }
  }

  // ---- 明るさと音量がいっしょに上がり続ける：しゅわわわ（ライザー）／沈む：ひゅーん ----
  const bright = new Float32Array(T);
  for (let t = 0; t < T; t++) bright[t] = F.highEnergy[t] - F.energy[t];
  const bS = smooth(bright, Math.round(0.35 * fps)), eS = smooth(F.energy, Math.round(0.35 * fps));
  const step = Math.round(0.25 * fps);
  for (let a = Math.floor(first * fps); a < Math.min(T, last * fps) - 2 * fps; a += step) {
    // aから始まって、明るさが上がり続ける最長の区間
    let b = a, dips = 0;
    while (b + step < T) {
      const d = bS[b + step] - bS[b];
      if (d < -0.6) { if (++dips > 1) break; } else if (d > 0) dips = 0;
      b += step;
    }
    const dur = (b - a) / fps;
    const rise = bS[b] - bS[a], eRise = eS[b] - eS[a];
    if (dur >= 1.5 && dur <= 16 && rise >= 6 && eRise >= -1) {
      ev.push({ type: 'riser', t0: a / fps, t1: b / fps, strength: Math.min(1, rise / 15) });
      a = b;
    }
  }
  for (let a = Math.floor(first * fps); a < Math.min(T, last * fps) - fps; a += step) {
    let b = a;
    while (b + step < T && bS[b + step] - bS[b] < 0.3) b += step;
    const dur = (b - a) / fps, drop = bS[a] - bS[b], eDrop = eS[a] - eS[b];
    if (dur >= 0.6 && dur <= 4 && drop >= 8 && eDrop >= 3) { ev.push({ type: 'fall', t0: a / fps, t1: b / fps, strength: Math.min(1, drop / 16) }); a = b; }
  }

  // ---- スロットから：ドコドコ・タタタタッ・チキチキ・ジャン！・ドーン！ ----
  const S = slots;
  const byBeat = new Map();
  for (const s of S) { if (!byBeat.has(s.beat)) byBeat.set(s.beat, []); byBeat.get(s.beat).push(s); }
  const beatIdx = [...byBeat.keys()].sort((x, y) => x - y);
  // フィル：1拍の中の16分（3連）がほぼ全部スネア/タムで埋まる拍が、小節の終わりにある
  const strongMid = pct(S.map((s) => s.snare), 0.75);
  let fillRun = [];
  const flushFill = () => {
    if (fillRun.length >= 1) {
      const last = fillRun[fillRun.length - 1];
      const ss = fillRun.flatMap((b) => byBeat.get(b));
      const posInBar = byBeat.get(last)[0].pos;
      if (posInBar >= 2 || fillRun.length >= 2) {
        ev.push({ type: 'fill', t0: ss[0].t, t1: ss[ss.length - 1].t + (ss[1] ? ss[1].t - ss[0].t : 0.1), beats: [...fillRun], strength: Math.min(1, fillRun.length / 4) });
      }
    }
    fillRun = [];
  };
  for (const b of beatIdx) {
    const ss = byBeat.get(b);
    const hits = ss.filter((s) => s.snare >= strongMid && s.snare > 0.55 * s.kick && s.onset > 0.25).length;
    if (hits >= ss.length - (ss.length >= 4 ? 1 : 0) && ss.length >= 3 && hits >= 3) fillRun.push(b);
    else flushFill();
  }
  flushFill();
  // チキチキ：ハイハットの16分がずっと続き、ほかの音が弱いところ（2拍以上）
  let hatRun = [];
  const flushHat = () => {
    if (hatRun.length >= 8) ev.push({ type: 'hats', t0: hatRun[0].t, t1: hatRun[hatRun.length - 1].t, slots: hatRun.map((s) => s.t), strength: 0.6 });
    hatRun = [];
  };
  const hatThr = pct(S.map((s) => s.hat), 0.6);
  for (const s of S) {
    if (s.level < 2) { if (hatRun.length && s.hat < hatThr * 0.7) flushHat(); else if (s.hat >= hatThr) hatRun.push(s); continue; }
    if (s.hat >= hatThr && s.hat > 0.8 * Math.max(s.kick, s.snare)) hatRun.push(s);
    else flushHat();
  }
  flushHat();
  // タタタタッ：調波の立ち上がりが16分（以上）で4つ以上続き、音程がほぼ同じ
  let chopRun = [];
  const harmThr = pct(S.map((s) => s.harm), 0.7);
  const flushChop = () => {
    if (chopRun.length >= 4) {
      const ps = chopRun.map((s) => s.pitch).filter((v) => !Number.isNaN(v));
      const spread = ps.length ? Math.max(...ps) - Math.min(...ps) : 0;
      if (spread <= 2.5) ev.push({ type: 'chop', t0: chopRun[0].t, t1: chopRun[chopRun.length - 1].t, slots: chopRun.map((s) => s.t), strength: Math.min(1, chopRun.length / 8) });
    }
    chopRun = [];
  };
  for (const s of S) {
    const isHit = s.harm >= harmThr && s.onset > 0.35;
    if (isHit && (chopRun.length === 0 || s.t - chopRun[chopRun.length - 1].t <= beatLenAt(s.t) * 0.26 + 0.005)) chopRun.push(s);
    else if (isHit) { flushChop(); chopRun = [s]; } else if (chopRun.length && s.t - chopRun[chopRun.length - 1].t > beatLenAt(s.t) * 0.26 + 0.005) flushChop();
  }
  flushChop();
  // ジャン！：低音・中音・調波がそろって強く鳴り、すぐ消える（キメ）
  const kThr = pct(S.map((s) => s.kick), 0.85), sThr = pct(S.map((s) => s.snare), 0.85), hThr = pct(S.map((s) => s.harm), 0.85);
  for (let i = 0; i < S.length; i++) {
    const s = S[i];
    if (s.kick >= kThr && s.harm >= hThr && (s.snare >= sThr * 0.8 || s.crash > 0.3)) {
      const after = S.slice(i + 1, i + 3);
      const gapAfter = after.every((x) => x.onset < 0.25);
      if (gapAfter) ev.push({ type: 'stab', t0: s.t, t1: s.t, strength: Math.min(1, (s.kick + s.harm) / 2.5) });
    }
  }
  // ドーン！ジャーン！：シンバル＋低音の大きな立ち上がり、直前は控えめ
  for (const s of S) {
    if (s.crash > 0.55 && s.boom > 0.3 && s.level <= 1) ev.push({ type: 'impact', t0: s.t, t1: s.t, strength: Math.min(1, (s.crash + s.boom) / 1.6) });
  }
  // 無音：曲の途中で音量がぐっと下がる（1拍以上）
  const eMed = pct(F.energy.subarray(Math.floor(first * fps), Math.max(Math.floor(first * fps) + 1, Math.floor(last * fps))), 0.5);
  {
    let a = -1;
    for (let t = Math.floor(first * fps) + fps; t < Math.floor(last * fps) - fps; t++) {
      const q = F.energy[t] < eMed - 18;
      if (q && a < 0) a = t;
      if (!q && a >= 0) {
        if ((t - a) / fps >= 0.8 * beatLenAt(a / fps)) ev.push({ type: 'silence', t0: a / fps, t1: t / fps, strength: 1 });
        a = -1;
      }
    }
  }
  // 伸ばす音（歌・メロディ）とこぶし
  for (const m of notes) {
    const bl = beatLenAt(m.t0);
    if ((m.t1 - m.t0) / bl >= 1 && m.strength >= 0.45) ev.push({ type: 'sustain', t0: m.t0, t1: m.t1, midi: m.midi, strength: Math.min(1, m.strength) });
  }
  ev.sort((x, y) => x.t0 - y.t0);
  // 近すぎる同じ種類はまとめる
  const out = [];
  for (const e of ev) {
    const prev = [...out].reverse().find((o) => o.type === e.type);
    if (prev && (e.type === 'impact' || e.type === 'stab') && e.t0 - prev.t0 < 0.25) continue;
    if (prev && (e.type === 'riser' || e.type === 'hats') && e.t0 <= prev.t1 + 0.2) { prev.t1 = Math.max(prev.t1, e.t1); continue; }
    out.push(e);
  }
  return out;
}

// 音程の形を、時刻つきの点の列にする（スライドの形に使う）
function sampleContour(p, a, b, fps) {
  const pts = [];
  const n = Math.max(2, Math.min(12, Math.round((b - a) / (0.06 * fps))));
  for (let k = 0; k <= n; k++) {
    const t = Math.round(a + ((b - a) * k) / n);
    const v = p[Math.min(p.length - 1, t)];
    if (!Number.isNaN(v)) pts.push({ t: t / fps, p: v });
  }
  return pts;
}
