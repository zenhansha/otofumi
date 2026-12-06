// 曲の構成（イントロ・Aメロ・Bメロ・サビ…）を小節単位で推定する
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

export function analyzeStructure(F, fps, beats, downbeat, duration, melodyPitch) {
  const bars = barsFromBeats(beats, downbeat, duration);
  const nB = bars.length;
  if (nB < 4) {
    return { bars, sections: [{ bar0: 0, bar1: nB, t0: 0, t1: duration, label: 'サビ', kind: 'chorus', intensity: 1 }], breaks: [], barEnergy: [] };
  }
  // 小節ごとの特徴
  const feat = [], energy = [], dens = [], voiced = [], bright = [];
  const nPerc = pct(F.perc, 0.95) || 1;
  for (const b of bars) {
    const a = Math.max(0, Math.floor(b.t0 * fps)), e = Math.min(F.T, Math.ceil(b.t1 * fps));
    const ch = new Float64Array(12), tb = new Float64Array(12);
    let en = 0, pd = 0, vc = 0, n = 0, br = 0;
    for (let t = a; t < e; t++) {
      br += Math.pow(10, F.highEnergy[t] / 10);
      for (let c = 0; c < 12; c++) { ch[c] += F.chroma[t * 12 + c]; tb[c] += F.timbre[t * 12 + c]; }
      en += Math.pow(10, F.energy[t] / 10);
      pd += F.perc[t] / nPerc;
      if (melodyPitch && !Number.isNaN(melodyPitch[t])) vc++;
      n++;
    }
    n = Math.max(1, n);
    energy.push(10 * Math.log10(en / n + 1e-12));
    dens.push(pd / 4 / (fps * 0.5)); // 1拍あたり（テンポが違っても比べられる）
    voiced.push(vc / n);
    bright.push(10 * Math.log10(br / n + 1e-12));
    feat.push({ ch: Array.from(ch, (v) => v / n), tb: Array.from(tb, (v) => v / n) });
  }
  // 標準化して自己類似行列
  const dim = 26;
  const eMu = energy.reduce((a, b) => a + b, 0) / nB, dMu = dens.reduce((a, b) => a + b, 0) / nB;
  const X = feat.map((f, i) => [...f.ch.map((v) => v * 3), ...f.tb, (energy[i] - eMu) * 0.6, (dens[i] - dMu) * 4]);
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
  // チェッカーボード核による新規性（境界らしさ）
  const L = 4;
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
  // 音量の段差も境界らしさに足す
  const enov = new Float32Array(nB + 1);
  for (let i = 1; i < nB; i++) {
    const a = energy.slice(Math.max(0, i - 2), i), b = energy.slice(i, Math.min(nB, i + 2));
    const ma = a.reduce((x, y) => x + y, 0) / a.length, mb = b.reduce((x, y) => x + y, 0) / b.length;
    enov[i] = Math.abs(mb - ma);
  }
  const nn = pct(Array.from(nov).slice(1, nB), 0.9) || 1, ne = pct(Array.from(enov).slice(1, nB), 0.9) || 1;
  const score = new Float32Array(nB + 1);
  for (let i = 1; i < nB; i++) {
    score[i] = Math.max(0, nov[i]) / nn + 0.8 * enov[i] / ne;
    // 4小節の区切りを優先
    if (i % 4 === 0) score[i] *= 1.35;
    // テンポが変わる小節はほぼ確実に区切り
    const d0 = bars[i - 1].t1 - bars[i - 1].t0, d1 = bars[i].t1 - bars[i].t0;
    if (Math.abs(d1 - d0) / d0 > 0.02) score[i] += 3;
    if (i % 8 === 0) score[i] *= 1.15;
  }
  // ピークを選ぶ（最低4小節あける）
  const cands = [];
  for (let i = 2; i < nB - 1; i++) {
    if (score[i] >= score[i - 1] && score[i] >= score[i + 1] && score[i] > 0.9) cands.push(i);
  }
  cands.sort((a, b) => score[b] - score[a]);
  const bounds = [0, nB];
  for (const c of cands) {
    if (bounds.every((b) => Math.abs(b - c) >= 4)) bounds.push(c);
  }
  bounds.sort((a, b) => a - b);
  // 長すぎる区間は8小節ごとに割る（新規性の高い位置で）
  for (let k = 0; k < bounds.length - 1; k++) {
    if (bounds[k + 1] - bounds[k] > 24) {
      let best = bounds[k] + 8, bs = -1;
      for (let i = bounds[k] + 8; i <= bounds[k + 1] - 8; i += 4) if (score[i] > bs) { bs = score[i]; best = i; }
      bounds.splice(k + 1, 0, best);
      k--;
    }
  }
  // 区間ごとの性質
  const gE = pct(energy, 0.5);
  const eMin = pct(energy, 0.05), eMax = pct(energy, 0.95);
  const segs = [];
  for (let k = 0; k < bounds.length - 1; k++) {
    const a = bounds[k], b = bounds[k + 1];
    let e = 0, d = 0, v = 0, br = 0;
    for (let i = a; i < b; i++) { e += energy[i]; d += dens[i]; v += voiced[i]; br += bright[i]; }
    const n = b - a;
    segs.push({ bar0: a, bar1: b, energy: e / n, density: d / n, voiced: v / n, bright: br / n });
  }
  const dMax = Math.max(...segs.map((s) => s.density)) || 1;
  const sMax = Math.max(...segs.filter((s) => s.bar1 - s.bar0 >= 4).map((s) => s.energy), ...segs.map((s) => s.energy - 99));
  for (const s of segs) {
    // いちばん大きい区間から12dB下を0とする
    const eN = Math.max(0, Math.min(1, 1 - (sMax - s.energy) / 12));
    s.intensity = Math.max(0, Math.min(1, 0.8 * eN + 0.2 * (s.density / dMax)));
    s.loudGap = sMax - s.energy;
  }
  void eMin; void eMax;
  // 区間どうしの似ている度合い（同じメロディの繰り返しを見つける）
  const sim = (p, q) => {
    let s = 0, n = 0;
    const len = Math.min(p.bar1 - p.bar0, q.bar1 - q.bar0);
    for (let i = 0; i < len; i++) { s += S[p.bar0 + i][q.bar0 + i]; n++; }
    return n ? s / n : 0;
  };
  // ラベル付け：サビらしさ＝音量・音数・明るさ（高域）・くり返しの合わせ技
  // 音圧を上げた曲は音量差が小さいので、静かな区間（イントロ等）を除いた中でのばらつきで比べる
  for (let k = 0; k < segs.length; k++) {
    let rep = 0;
    for (let j = 0; j < segs.length; j++) if (j !== k) rep = Math.max(rep, sim(segs[k], segs[j]));
    segs[k].repeat = rep;
  }
  const active = segs.filter((s) => s.loudGap < 12);
  const z = (key) => {
    const w = active.map((s) => s.bar1 - s.bar0), W = w.reduce((a, b) => a + b, 0) || 1;
    const mu = active.reduce((a, s, i) => a + s[key] * w[i], 0) / W;
    const sd = Math.sqrt(active.reduce((a, s, i) => a + (s[key] - mu) ** 2 * w[i], 0) / W) || 1;
    return (s) => (s[key] - mu) / sd;
  };
  const zE = z('energy'), zD = z('density'), zB = z('bright');
  for (const s of segs) s.chorusScore = zE(s) + 0.6 * zD(s) + 0.5 * zB(s) + 0.4 * s.repeat;
  const byScore = segs.map((s, i) => i).sort((a, b) => segs[b].chorusScore - segs[a].chorusScore);
  const top = segs[byScore[0]].chorusScore;
  let chorusBars = 0;
  for (const s of segs) s.kind = 'verse';
  for (const i of byScore) {
    const s = segs[i];
    const len = s.bar1 - s.bar0;
    if (len < 4 || s.loudGap > 4) continue;
    if (s.chorusScore < top - 0.75 && chorusBars > 0) break;
    if (chorusBars + len > 0.5 * nB && chorusBars > 0) continue;
    s.kind = 'chorus';
    chorusBars += len;
  }
  if (!segs.some((s) => s.kind === 'chorus')) {
    let bi = 0;
    segs.forEach((s, i) => { if (s.intensity > segs[bi].intensity) bi = i; });
    segs[bi].kind = 'chorus';
  }
  for (let k = 0; k < segs.length; k++) {
    const s = segs[k];
    if (s.kind === 'chorus') continue;
    const next = segs[k + 1];
    if (k === 0 && s.intensity < 0.6) s.kind = 'intro';
    else if (k === segs.length - 1 && s.intensity < 0.7) s.kind = 'outro';
    else if (next && next.kind === 'chorus' && s.intensity > (segs[k - 1] ? segs[k - 1].intensity - 0.05 : 0)) s.kind = 'pre';
    else if (s.voiced < 0.25) s.kind = 'inter';
    else s.kind = 'verse';
  }
  // 1回目のサビより後で、サビとサビの間にある違う雰囲気の区間 = Cメロ
  const chorusIdx = segs.map((s, i) => (s.kind === 'chorus' ? i : -1)).filter((i) => i >= 0);
  if (chorusIdx.length >= 2) {
    const lastC = chorusIdx[chorusIdx.length - 1];
    for (let k = chorusIdx[0] + 1; k < lastC; k++) {
      const s = segs[k];
      if ((s.kind === 'verse' || s.kind === 'inter') && s.repeat < 0.35 && s.voiced >= 0.25) s.kind = 'bridge';
    }
    // 最後のサビ（連続していれば最初から）
    let k = lastC;
    while (k - 1 >= 0 && segs[k - 1].kind === 'chorus') k--;
    for (let i = k; i <= lastC; i++) segs[i].last = true;
  }
  const NAMES = { intro: 'イントロ', verse: 'Aメロ', pre: 'Bメロ', chorus: 'サビ', inter: '間奏', bridge: 'Cメロ', outro: 'アウトロ' };
  const sections = segs.map((s) => ({
    ...s,
    label: s.kind === 'chorus' && s.last ? 'ラスサビ' : NAMES[s.kind],
    t0: bars[s.bar0].t0,
    t1: s.bar1 < nB ? bars[s.bar1].t0 : Math.min(duration, bars[nB - 1].t1),
  }));
  sections[0].t0 = 0;
  // ブレイク（サビ直前などの急な音量低下）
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
  return { bars, sections, breaks, barEnergy: energy, gE };
}

function meanDb(F, fps, t0, t1) {
  const a = Math.max(0, Math.floor(t0 * fps)), b = Math.min(F.T - 1, Math.ceil(t1 * fps));
  let s = 0, n = 0;
  for (let t = a; t <= b; t++) { s += Math.pow(10, F.energy[t] / 10); n++; }
  return 10 * Math.log10(s / Math.max(1, n) + 1e-12);
}
