// 曲の構成（イントロ・Aメロ・Bメロ・サビ…）を推定する。
// 1) 小節ごとの特徴（和音・音色・音量・音数・歌の有無）から自己類似行列を作る
// 2) 「ここで雰囲気が変わる」境界を、秒単位でそろえた大きさの核で見つける（速い曲でも細かく割りすぎない）
// 3) 似ている区間をグループにまとめ、くり返し出てくる一番盛り上がるグループをサビにする
function pct(arr, q) {
  const a = Float32Array.from(arr).sort();
  return a[Math.min(a.length - 1, Math.floor(q * (a.length - 1)))] || 0;
}

export function barsFromBeats(beats, downbeat, duration) {
  const bars = [];
  for (let i = downbeat; i + 4 < beats.length + 1; i += 4) {
    const t0 = beats[i];
    const t1 = i + 4 < beats.length ? beats[i + 4] : beats[beats.length - 1] + (beats[beats.length - 1] - beats[beats.length - 2]);
    if (t0 >= duration) break;
    bars.push({ beat: i, t0, t1 });
  }
  return bars;
}

const NAMES = { intro: 'イントロ', verse: 'Aメロ', pre: 'Bメロ', chorus: 'サビ', inter: '間奏', bridge: 'Cメロ', outro: 'アウトロ' };

export function analyzeStructure(F, fps, beats, downbeat, duration, melodyPitch) {
  const bars = barsFromBeats(beats, downbeat, duration);
  const nB = bars.length;
  if (nB < 6) {
    return { bars, sections: [{ bar0: 0, bar1: nB, t0: 0, t1: duration, label: 'サビ', kind: 'chorus', intensity: 1, group: 0 }], breaks: [], barEnergy: [] };
  }
  // ---- 小節ごとの特徴 ----
  const feat = [], energy = [], dens = [], voiced = [], bright = [], low = [];
  const nPerc = pct(F.perc, 0.95) || 1;
  for (const b of bars) {
    const a = Math.max(0, Math.floor(b.t0 * fps)), e = Math.min(F.T, Math.ceil(b.t1 * fps));
    const ch = new Float64Array(12), tb = new Float64Array(12);
    let en = 0, pd = 0, vc = 0, n = 0, br = 0, lo = 0;
    for (let t = a; t < e; t++) {
      br += Math.pow(10, F.highEnergy[t] / 10);
      lo += Math.pow(10, F.lowEnergy[t] / 10);
      for (let c = 0; c < 12; c++) { ch[c] += F.chroma[t * 12 + c]; tb[c] += F.timbre[t * 12 + c]; }
      en += Math.pow(10, F.energy[t] / 10);
      pd += F.perc[t] / nPerc;
      if (melodyPitch && !Number.isNaN(melodyPitch[t])) vc++;
      n++;
    }
    n = Math.max(1, n);
    const beatsIn = 4;
    energy.push(10 * Math.log10(en / n + 1e-12));
    dens.push(pd / beatsIn); // 1拍あたりの打楽器の量
    voiced.push(vc / n);
    bright.push(10 * Math.log10(br / n + 1e-12));
    low.push(10 * Math.log10(lo / n + 1e-12));
    feat.push({ ch: Array.from(ch, (v) => v / n), tb: Array.from(tb, (v) => v / n) });
  }
  const barDur = pct(bars.map((b) => b.t1 - b.t0), 0.5) || 2;
  // ---- 標準化して自己類似行列 ----
  const eMu = energy.reduce((a, b) => a + b, 0) / nB, dMu = dens.reduce((a, b) => a + b, 0) / nB;
  const X = feat.map((f, i) => [...f.ch.map((v) => v * 3), ...f.tb, (energy[i] - eMu) * 0.6, (dens[i] - dMu) * 4, voiced[i] * 3]);
  const dim = X[0].length;
  const mean = new Array(dim).fill(0), sd = new Array(dim).fill(0);
  for (const x of X) for (let d = 0; d < dim; d++) mean[d] += x[d] / nB;
  for (const x of X) for (let d = 0; d < dim; d++) sd[d] += Math.pow(x[d] - mean[d], 2) / nB;
  for (let d = 0; d < dim; d++) sd[d] = Math.sqrt(sd[d]) || 1;
  const Z = X.map((x) => {
    const z = x.map((v, d) => (v - mean[d]) / sd[d]);
    const n = Math.hypot(...z) || 1;
    return z.map((v) => v / n);
  });
  const S = [];
  for (let i = 0; i < nB; i++) {
    S.push(new Float32Array(nB));
    for (let j = 0; j < nB; j++) {
      let s = 0;
      for (let d = 0; d < dim; d++) s += Z[i][d] * Z[j][d];
      S[i][j] = s;
    }
  }
  // ---- 境界らしさ：チェッカーボード核（約8秒）＋音量の段差 ----
  const L = Math.max(3, Math.min(10, Math.round(8 / barDur)));
  const nov = new Float32Array(nB + 1);
  for (let i = 1; i < nB; i++) {
    let s = 0, w = 0;
    for (let a = -L; a < L; a++) {
      for (let b = -L; b < L; b++) {
        const x = i + a, y = i + b;
        if (x < 0 || y < 0 || x >= nB || y >= nB) continue;
        const sign = (a < 0) === (b < 0) ? 1 : -1;
        const g = Math.exp(-((a + 0.5) ** 2 + (b + 0.5) ** 2) / (2 * (L * 0.6) ** 2));
        s += sign * g * S[x][y];
        w += g;
      }
    }
    nov[i] = w ? s / w : 0;
  }
  const H = Math.max(2, Math.round(L / 2));
  const enov = new Float32Array(nB + 1);
  for (let i = 1; i < nB; i++) {
    const a = energy.slice(Math.max(0, i - H), i), b = energy.slice(i, Math.min(nB, i + H));
    const ma = a.reduce((x, y) => x + y, 0) / a.length, mb = b.reduce((x, y) => x + y, 0) / b.length;
    enov[i] = Math.abs(mb - ma);
  }
  const nn = pct(Array.from(nov).slice(1, nB), 0.9) || 1, ne = pct(Array.from(enov).slice(1, nB), 0.9) || 1;
  const score = new Float32Array(nB + 1);
  for (let i = 1; i < nB; i++) score[i] = Math.max(0, nov[i]) / nn + 0.7 * enov[i] / ne;
  // 4小節の区切りの位相（どの小節から4小節ずつ数えるか）を、境界らしさが最も集まる位相に
  let ph4 = 0, best4 = -1;
  for (let p = 0; p < 4; p++) {
    let s = 0;
    for (let i = p; i < nB; i += 4) s += score[i];
    if (s > best4) { best4 = s; ph4 = p; }
  }
  for (let i = 1; i < nB; i++) {
    if ((i - ph4) % 4 === 0) score[i] *= 1.3;
    if ((i - ph4) % 8 === 0) score[i] *= 1.1;
    // テンポが変わる小節はほぼ確実に区切り
    const d0 = bars[i - 1].t1 - bars[i - 1].t0, d1 = bars[i].t1 - bars[i].t0;
    if (Math.abs(d1 - d0) / d0 > 0.02) score[i] += 3;
  }
  // ---- ピークを選ぶ（区間は最低でも約7秒・4小節）----
  const minLen = Math.max(4, Math.ceil(5 / barDur));
  const cands = [];
  for (let i = 2; i < nB - 1; i++) {
    if (score[i] >= score[i - 1] && score[i] >= score[i + 1] && score[i] > 0.75) cands.push(i);
  }
  cands.sort((a, b) => score[b] - score[a]);
  const bounds = [0, nB];
  for (const c of cands) {
    if (c < minLen * 0.5 || nB - c < minLen * 0.5) continue;
    if (bounds.every((b) => Math.abs(b - c) >= minLen)) bounds.push(c);
  }
  bounds.sort((a, b) => a - b);
  // 境目を前後1小節の中で、小さい核で見た変化がいちばん大きい位置に合わせる（大きい核はなめらかすぎて1小節ずれやすい）
  const local = (i) => {
    if (i <= 0 || i >= nB) return -Infinity;
    let sv = 0, w = 0;
    for (let a = -2; a < 2; a++) for (let b = -2; b < 2; b++) {
      const x = i + a, y = i + b;
      if (x < 0 || y < 0 || x >= nB || y >= nB) continue;
      sv += ((a < 0) === (b < 0) ? 1 : -1) * S[x][y]; w++;
    }
    const ea = (energy[i - 1] + (energy[i - 2] ?? energy[i - 1])) / 2, eb = (energy[i] + (energy[i + 1] ?? energy[i])) / 2;
    return (w ? sv / w : 0) + 0.3 * Math.abs(eb - ea) + ((i - ph4) % 4 === 0 ? 0.05 : 0);
  };
  for (let k = 1; k < bounds.length - 1; k++) {
    let bi = bounds[k], bv = local(bi);
    for (const c of [bounds[k] - 1, bounds[k] + 1]) {
      if (c <= bounds[k - 1] || c >= bounds[k + 1]) continue;
      const v = local(c);
      if (v > bv + 0.02) { bv = v; bi = c; }
    }
    bounds[k] = bi;
  }
  // 端が短すぎたら隣とまとめる
  if (bounds.length > 2 && bounds[1] < 2) bounds.splice(1, 1);
  if (bounds.length > 2 && nB - bounds[bounds.length - 2] < 2) bounds.splice(bounds.length - 2, 1);
  // 長い区間（約16秒超）は、いちばん境界らしい4小節目で割る（同じ種類ならあとでまたつながる）
  for (let k = 0; k < bounds.length - 1; k++) {
    const len = bounds[k + 1] - bounds[k];
    if (len * barDur > 16 && len >= 2 * minLen) {
      let bi = -1, bs = -1;
      for (let i = bounds[k] + minLen; i <= bounds[k + 1] - minLen; i++) {
        const v = score[i] * ((i - ph4) % 4 === 0 ? 1 : 0.6);
        if (v > bs) { bs = v; bi = i; }
      }
      if (bi > 0) { bounds.splice(k + 1, 0, bi); k--; }
    }
  }
  // ---- 区間ごとの性質 ----
  const segs = [];
  for (let k = 0; k < bounds.length - 1; k++) {
    const a = bounds[k], b = bounds[k + 1];
    let e = 0, d = 0, v = 0, br = 0, lw = 0;
    for (let i = a; i < b; i++) { e += energy[i]; d += dens[i]; v += voiced[i]; br += bright[i]; lw += low[i]; }
    const n = b - a;
    segs.push({ bar0: a, bar1: b, energy: e / n, density: d / n, voiced: v / n, bright: br / n, low: lw / n });
  }
  const dMax = Math.max(...segs.map((s) => s.density)) || 1;
  const sMax = Math.max(...segs.map((s) => s.energy));
  for (const s of segs) {
    const eN = Math.max(0, Math.min(1, 1 - (sMax - s.energy) / 12));
    s.intensity = Math.max(0, Math.min(1, 0.8 * eN + 0.2 * (s.density / dMax)));
    s.loudGap = sMax - s.energy;
  }
  // ---- 盛り上がり（サビらしさ）----
  const active = segs.filter((s) => s.loudGap < 12);
  const z = (key) => {
    const w = active.map((s) => s.bar1 - s.bar0), W = w.reduce((a, b) => a + b, 0) || 1;
    const mu = active.reduce((a, s, i) => a + s[key] * w[i], 0) / W;
    const sdv = Math.sqrt(active.reduce((a, s, i) => a + (s[key] - mu) ** 2 * w[i], 0) / W) || 1;
    return (s) => (s[key] - mu) / sdv;
  };
  const zE = z('energy'), zD = z('density'), zB = z('bright'), zL = z('low');
  for (const s of segs) s.chorusScore = zE(s) + 0.5 * zD(s) + 0.5 * zB(s) + 0.3 * zL(s) + 0.4 * s.voiced;
  // ---- 似ている区間をグループに ----
  // 区間の頭どうしを合わせて並べたときの類似度（同じメロディのくり返しを見る）＋平均の特徴の近さ
  const diagSim = (p, q) => {
    const len = Math.min(p.bar1 - p.bar0, q.bar1 - q.bar0);
    let best = -1;
    for (const off of [0, 1, -1]) {
      let s = 0, n = 0;
      for (let i = 0; i < len; i++) {
        const x = p.bar0 + i, y = q.bar0 + i + off;
        if (y < q.bar0 || y >= q.bar1) continue;
        s += S[x][y]; n++;
      }
      if (n >= Math.min(4, len)) best = Math.max(best, s / n);
    }
    return best;
  };
  const meanVec = (s) => {
    const v = new Array(dim).fill(0);
    for (let i = s.bar0; i < s.bar1; i++) for (let d = 0; d < dim; d++) v[d] += Z[i][d];
    const n = Math.hypot(...v) || 1;
    return v.map((x) => x / n);
  };
  for (const s of segs) s.vec = meanVec(s);
  const segSim = (p, q) => {
    let c = 0;
    for (let d = 0; d < dim; d++) c += p.vec[d] * q.vec[d];
    return 0.55 * diagSim(p, q) + 0.45 * c - 0.06 * Math.abs(p.chorusScore - q.chorusScore);
  };
  const M = segs.length;
  const SS = [];
  for (let i = 0; i < M; i++) { SS.push([]); for (let j = 0; j < M; j++) SS[i].push(i === j ? 1 : segSim(segs[i], segs[j])); }
  // しきい値は、区間どうしの類似度の分布から（上位25%くらいを「同じ」とみなす）
  const offd = [];
  for (let i = 0; i < M; i++) for (let j = i + 1; j < M; j++) offd.push(SS[i][j]);
  const thr = Math.max(0.35, offd.length ? pct(offd, 0.75) : 0.5);
  // 平均連結の凝集型クラスタリング
  let groups = segs.map((_, i) => [i]);
  for (;;) {
    let bi = -1, bj = -1, bv = -Infinity;
    for (let i = 0; i < groups.length; i++) {
      for (let j = i + 1; j < groups.length; j++) {
        let s = 0, n = 0;
        for (const a of groups[i]) for (const b of groups[j]) { s += SS[a][b]; n++; }
        const v = s / n;
        if (v > bv) { bv = v; bi = i; bj = j; }
      }
    }
    if (bi < 0 || bv < thr) break;
    groups[bi] = groups[bi].concat(groups[bj]);
    groups.splice(bj, 1);
  }
  groups.sort((a, b) => Math.min(...a) - Math.min(...b));
  groups.forEach((g, gi) => { for (const i of g) segs[i].group = gi; });
  // ---- サビ：いちばん盛り上がる区間たち＋それと同じグループのくり返し ----
  for (const s of segs) s.kind = null;
  const eligible = segs.filter((x) => x.loudGap < 4 && x.bar1 - x.bar0 >= Math.min(minLen, 4));
  const pool = (eligible.length ? eligible : segs).slice().sort((p, q) => q.chorusScore - p.chorusScore);
  const top = pool[0].chorusScore;
  let chorusBars = 0;
  for (const x of pool) {
    const len = x.bar1 - x.bar0;
    if (chorusBars > 0 && (x.chorusScore < top - 0.8 || chorusBars + len > 0.45 * nB)) continue;
    x.kind = 'chorus';
    chorusBars += len;
  }
  // 同じグループで、少し控えめでも盛り上がっている区間もサビ（1番のサビが小さめなことはよくある）
  const cg = new Set(segs.filter((x) => x.kind === 'chorus').map((x) => x.group));
  for (const x of segs) {
    if (x.kind || !cg.has(x.group) || x.loudGap > 5) continue;
    const len = x.bar1 - x.bar0;
    if (x.chorusScore >= top - 1.4 && chorusBars + len <= 0.5 * nB) { x.kind = 'chorus'; chorusBars += len; }
  }
  // サビのすぐ続きで同じグループの区間は、少し静かでもサビの続き
  for (let k = 0; k < segs.length; k++) {
    const x = segs[k];
    if (x.kind || !cg.has(x.group) || x.loudGap > 3) continue;
    const nbChorus = (segs[k - 1] && segs[k - 1].kind === 'chorus') || (segs[k + 1] && segs[k + 1].kind === 'chorus');
    const len = x.bar1 - x.bar0;
    if (nbChorus && (x.chorusScore >= top - 2.2 || x.loudGap <= 1.5) && chorusBars + len <= 0.55 * nB) { x.kind = 'chorus'; chorusBars += len; }
  }
  // ---- そのほかのラベル ----
  const firstChorus = segs.findIndex((s) => s.kind === 'chorus');
  const isQuiet = (s) => s.intensity < 0.55 || s.loudGap > 6;
  for (let k = 0; k < segs.length; k++) {
    const s = segs[k];
    if (s.kind) continue;
    if (k === 0 && (isQuiet(s) || s.voiced < 0.3)) s.kind = 'intro';
    else if (k === segs.length - 1 && (isQuiet(s) || s.voiced < 0.3)) s.kind = 'outro';
  }
  // Aメロ：最初のサビより前で、イントロのあとに来るグループ
  let verseG = -1;
  for (let k = 0; k < segs.length; k++) {
    const s = segs[k];
    if (s.kind) continue;
    if (s.voiced >= 0.25) { verseG = s.group; break; }
  }
  for (let k = 0; k < segs.length; k++) {
    const s = segs[k];
    if (s.kind) continue;
    const next = segs[k + 1];
    if (s.voiced < 0.22) s.kind = 'inter';
    else if (s.group === verseG) s.kind = 'verse';
    else if (next && next.kind === 'chorus') s.kind = 'pre';
    else if (firstChorus >= 0 && k > firstChorus && groups[s.group].length === 1) s.kind = 'bridge';
    else s.kind = 'verse';
  }
  // サビ直前の区間がAメロのグループでも、盛り上がりが上がっていて歌があるならBメロ扱いにはしない（Aメロのまま）
  // 最後のサビ（連続していれば最初から）
  const chorusIdx = segs.map((s, i) => (s.kind === 'chorus' ? i : -1)).filter((i) => i >= 0);
  if (chorusIdx.length >= 2) {
    const lastC = chorusIdx[chorusIdx.length - 1];
    let k = lastC;
    while (k - 1 >= 0 && segs[k - 1].kind === 'chorus') k--;
    for (let i = k; i <= lastC; i++) segs[i].last = true;
  }
  // 同じ種類・同じグループが隣りあうなら1つにまとめる
  const merged = [];
  for (const s of segs) {
    const p = merged[merged.length - 1];
    if (p && p.kind === s.kind && p.group === s.group && !!p.last === !!s.last) {
      const n0 = p.bar1 - p.bar0, n1 = s.bar1 - s.bar0;
      for (const key of ['energy', 'density', 'voiced', 'bright', 'low', 'intensity', 'chorusScore']) p[key] = (p[key] * n0 + s[key] * n1) / (n0 + n1);
      p.loudGap = Math.min(p.loudGap, s.loudGap);
      p.bar1 = s.bar1;
      continue;
    }
    merged.push({ ...s });
  }
  const sections = merged.map((s) => {
    delete s.vec;
    return {
      ...s,
      label: s.kind === 'chorus' && s.last ? 'ラスサビ' : NAMES[s.kind],
      t0: bars[s.bar0].t0,
      t1: s.bar1 < nB ? bars[s.bar1].t0 : Math.min(duration, bars[nB - 1].t1),
    };
  });
  sections[0].t0 = 0;
  // ---- ブレイク（サビ直前などの急な音量低下）----
  const breaks = [];
  for (const s of sections) {
    if (s.kind !== 'chorus' || s.bar0 < 2) continue;
    const before = energy[s.bar0 - 1], prev = energy[s.bar0 - 2], now = energy[s.bar0];
    if (now - before > 4 && prev - before > 2) breaks.push({ t0: bars[s.bar0 - 1].t0, t1: bars[s.bar0].t0, depth: now - before });
    else {
      // 小節の後半だけ抜ける「キメ」
      const b = bars[s.bar0 - 1];
      const mid = (b.t0 + b.t1) / 2;
      const ea = meanDb(F, fps, b.t0, mid), eb = meanDb(F, fps, mid + (b.t1 - mid) * 0.3, b.t1);
      if (ea - eb > 5) breaks.push({ t0: mid, t1: b.t1, depth: ea - eb });
    }
  }
  return { bars, sections, breaks, barEnergy: energy, gE: pct(energy, 0.5) };
}

function meanDb(F, fps, t0, t1) {
  const a = Math.max(0, Math.floor(t0 * fps)), b = Math.min(F.T - 1, Math.ceil(t1 * fps));
  let s = 0, n = 0;
  for (let t = a; t <= b; t++) { s += Math.pow(10, F.energy[t] / 10); n++; }
  return 10 * Math.log10(s / Math.max(1, n) + 1e-12);
}
