// テンポ・拍の位置・小節の頭を求める。
// 方針：DAWで作られた曲はテンポが一定（または区間ごとに一定）なので、
// 曲全体のオンセットを1本のグリッドに「折りたたんで」最も揃う周期と位相を探し、
// 最後に1ms刻みの立ち上がり時刻で回帰して詰める。

// 検出器の遅れ（合成音テストで校正した値、秒）
export const FINE_BIAS = -0.0068;

function pct(arr, q) {
  const a = Float32Array.from(arr).sort();
  return a[Math.min(a.length - 1, Math.floor(q * (a.length - 1)))] || 0;
}

export function onsetEnvelope(F, fps) {
  const T = F.perc.length;
  const np = pct(F.perc, 0.95) || 1, nh = pct(F.harm, 0.95) || 1;
  const raw = new Float32Array(T);
  for (let t = 0; t < T; t++) raw[t] = F.perc[t] / np + 0.45 * F.harm[t] / nh;
  // 局所平均を引いて半波整流
  const w = Math.round(0.25 * fps);
  const out = new Float32Array(T);
  let acc = 0;
  const cum = new Float64Array(T + 1);
  for (let t = 0; t < T; t++) { acc += raw[t]; cum[t + 1] = acc; }
  for (let t = 0; t < T; t++) {
    const a = Math.max(0, t - w), b = Math.min(T, t + w + 1);
    const m = (cum[b] - cum[a]) / (b - a);
    out[t] = Math.max(0, raw[t] - m);
  }
  return out;
}

function interp(a, x) {
  const i = Math.floor(x), f = x - i;
  if (i < 0 || i + 1 >= a.length) return 0;
  return a[i] * (1 - f) + a[i + 1] * f;
}

function autocorr(o, l0, l1, t0 = 0, t1 = o.length) {
  const ac = new Float32Array(l1 + 2);
  for (let l = l0; l <= l1 + 1; l++) {
    let s = 0;
    for (let t = t0; t + l < t1; t++) s += o[t] * o[t + l];
    ac[l] = s / Math.max(1, t1 - t0 - l);
  }
  return ac;
}

const prior = (b, center = 150, width = 0.75) => Math.exp(-0.5 * Math.pow(Math.log2(b / center) / width, 2));

// 粗いテンポ候補
export function coarseTempo(o, fps, t0 = 0, t1 = o.length, center = 150, width = 0.75, range = [62, 250]) {
  const l0 = Math.floor((60 * fps) / range[1]), l1 = Math.ceil((60 * fps) / range[0]) * 2;
  const ac = autocorr(o, l0, Math.min(l1, Math.floor((t1 - t0) / 2)), t0, t1);
  const cands = [];
  for (let b = range[0]; b <= range[1]; b += 0.25) {
    const l = (60 * fps) / b;
    const v = interp(ac, l) + 0.35 * interp(ac, 2 * l) + 0.15 * interp(ac, 4 * l);
    cands.push({ bpm: b, score: v * prior(b, center, width) });
  }
  cands.sort((a, b) => b.score - a.score);
  return cands;
}

// 周期Pで折りたたんだヒストグラム（位相方向）
function fold(o, fps, P, t0, t1, NB = 96) {
  const h = new Float64Array(NB);
  for (let t = t0; t < t1; t++) {
    const v = o[t];
    if (v <= 0) continue;
    let ph = ((t / fps) / P) % 1;
    ph *= NB;
    const i = Math.floor(ph), f = ph - i;
    h[i % NB] += v * (1 - f);
    h[(i + 1) % NB] += v * f;
  }
  const s = new Float64Array(NB);
  for (let i = 0; i < NB; i++) s[i] = 0.25 * h[(i + NB - 1) % NB] + 0.5 * h[i] + 0.25 * h[(i + 1) % NB];
  let mx = 0, mi = 0;
  for (let i = 0; i < NB; i++) if (s[i] > mx) { mx = s[i]; mi = i; }
  return { hist: s, max: mx, phase: (mi / NB) * P };
}

// テンポの細かい探索（BPM刻み0.01）
function fineSearch(o, fps, bpm, t0, t1, span = 0.02) {
  let best = { score: -1 };
  const lo = bpm * (1 - span), hi = bpm * (1 + span);
  const step = 0.01;
  const res = [];
  for (let b = lo; b <= hi; b += step) {
    const P = 60 / b;
    const f = fold(o, fps, P, t0, t1);
    res.push(f.max);
    if (f.max > best.score) best = { score: f.max, bpm: b, P, phase: f.phase };
  }
  return best;
}

// 1ms刻みの立ち上がり時刻を16分グリッドに回帰して周期と位相を詰める
export function refineGrid(fine, P, phi, tmin, tmax, fixP = false, divs = [4, 6]) {
  let tol = 0.035;
  let inl = 0, total = 0;
  let useDivs = [4];
  for (let iter = 0; iter < 6; iter++) {
    const g = P / 4;
    let sw = 0, st = 0;
    const pts = [];
    total = 0;
    // 最初は16分だけで大まかに。6連（3連）の位置に本当に音が多い曲だけ、それもふくめて詰める
    if (iter === 2 && divs.length > 1) {
      const exOf = (dd) => {
        let w = 0, ok = 0;
        for (let i = 0; i < fine.length; i += 2) {
          const t = fine[i] - FINE_BIAS;
          if (t < tmin || t > tmax) continue;
          let r = 1;
          for (const d of dd) { const gd = P / d; r = Math.min(r, Math.abs(t - phi - Math.round((t - phi) / gd) * gd)); }
          const v = Math.min(4, fine[i + 1]);
          w += v; if (r < 0.010) ok += v;
        }
        const pts = dd.length === 1 ? dd[0] : dd.reduce((a, d) => a + d, 0) - (dd.length - 1);
        const ch = Math.min(0.95, (2 * 0.010 * pts) / P);
        return w ? (ok / w - ch) / (1 - ch) : 0;
      };
      useDivs = exOf(divs) > exOf([4]) - 0.005 ? divs : [4];
    }
    const ds = iter < 2 ? [4] : useDivs;
    for (let i = 0; i < fine.length; i += 2) {
      const t = fine[i] - FINE_BIAS, v = fine[i + 1];
      if (t < tmin || t > tmax) continue;
      total++;
      let r = 1;
      for (const d of ds) {
        const gd = P / d;
        const rr = t - (phi + Math.round((t - phi) / gd) * gd);
        if (Math.abs(rr) < Math.abs(r)) r = rr;
      }
      if (Math.abs(r) > tol) continue;
      const w = Math.min(v, 4);
      pts.push(t, r, w);
      sw += w; st += w * t;
    }
    inl = pts.length / 3;
    if (sw <= 0 || inl < 8) break;
    const tc = st / sw;
    let sr = 0, stt = 0, str = 0;
    for (let i = 0; i < pts.length; i += 3) {
      const dt = pts[i] - tc, r = pts[i + 1], w = pts[i + 2];
      sr += w * r; stt += w * dt * dt; str += w * dt * r;
    }
    const b = !fixP && stt > 0 ? str / stt : 0;
    const a = sr / sw;
    const g2 = g * (1 + b);
    phi = phi + a + b * (phi - tc);
    P = g2 * 4;
    phi = phi + Math.round((tc - phi) / P) * P;
    tol = Math.max(iter < 2 ? 0.015 : 0.009, tol * 0.7);
  }
  return { P, phi, inlierRatio: total ? inl / total : 0 };
}

// 拍の位相の候補（4分の1拍ずれ）から、低域＋中域の打楽器が拍に乗る位相を選ぶ
function choosePhase(F, fps, P, phi, t0, t1) {
  const lowmid = (t) => interp(F.low, t * fps) + 0.8 * interp(F.mid, t * fps);
  let best = 0, bestS = -1;
  for (let q = 0; q < 4; q++) {
    const ph = phi + (q * P) / 4;
    let s = 0;
    const kStart = Math.ceil((t0 / fps - ph) / P), kEnd = Math.floor((t1 / fps - ph) / P);
    for (let k = kStart; k <= kEnd; k++) {
      const t = ph + k * P;
      // 拍の前後±25msの最大
      let m = 0;
      for (let d = -0.025; d <= 0.025; d += 1 / fps) m = Math.max(m, lowmid(t + d));
      s += m;
    }
    if (s > bestS) { bestS = s; best = q; }
  }
  return phi + (best * P) / 4;
}

// 強い立ち上がり（時刻, 重み）の平らな配列。時刻は検出器の遅れを補正済み
export function strongOnsets(fine, q = 0.5) {
  const vals = [];
  for (let i = 1; i < fine.length; i += 2) vals.push(fine[i]);
  const thr = pct(vals, q);
  const out = [];
  for (let i = 0; i < fine.length; i += 2) if (fine[i + 1] >= thr) out.push(fine[i] - FINE_BIAS, Math.min(4, fine[i + 1]));
  return Float64Array.from(out);
}

// グリッドに「偶然より多く」乗る割合。細かいグリッドほど偶然でも乗るので、その分を差し引く。
// divs: 1拍の分け方（[4] = 16分、[4, 3] = 16分と3連）
export function excessFit(S, P, phi, t0, t1, tol = 0.010, divs = [4]) {
  let w = 0, ok = 0;
  for (let i = 0; i < S.length; i += 2) {
    const t = S[i];
    if (t < t0 || t > t1) continue;
    let r = 1;
    for (const d of divs) {
      const g = P / d;
      r = Math.min(r, Math.abs(t - phi - Math.round((t - phi) / g) * g));
    }
    w += S[i + 1];
    if (r < tol) ok += S[i + 1];
  }
  if (w <= 0) return { ex: 0, fit: 0, w: 0 };
  const fit = ok / w;
  const points = divs.length === 1 ? divs[0] : divs.reduce((a, d) => a + d, 0) - (divs.length - 1);
  const chance = Math.min(0.95, (2 * tol * points) / P);
  return { ex: (fit - chance) / (1 - chance), fit, w };
}

// 拍子の確かさ：4拍ごと（1小節・2小節・4小節）に和音とリズムがくり返すほど大きい。
// テンポを1.5倍に取り違えると、4拍ごとのくり返しが崩れて負になる
export function barScore(F, fps, P, phi, t0, t1) {
  const beats = [];
  for (let k = Math.ceil((t0 - phi) / P); phi + k * P < t1; k++) beats.push(phi + k * P);
  if (beats.length < 40) return 0;
  const nL = pct(F.low, 0.95) || 1, nM = pct(F.mid, 0.95) || 1, nH = pct(F.high, 0.95) || 1;
  const vecs = [];
  for (let i = 0; i + 1 < beats.length; i++) {
    const a = Math.max(0, Math.floor(beats[i] * fps)), b = Math.min(F.T, Math.floor(beats[i + 1] * fps));
    const v = new Float64Array(24);
    for (let t = a; t < b; t++) for (let c = 0; c < 12; c++) v[c] += F.chroma[t * 12 + c];
    for (let q = 0; q < 4; q++) {
      const qa = Math.floor(a + ((b - a) * q) / 4), qb = Math.floor(a + ((b - a) * (q + 1)) / 4);
      let l = 0, m = 0, h = 0;
      for (let t = qa; t < Math.max(qa + 1, qb) && t < F.T; t++) {
        l = Math.max(l, F.low[t] / nL); m = Math.max(m, F.mid[t] / nM); h = Math.max(h, F.high[t] / nH);
      }
      v[12 + q * 3] = l; v[13 + q * 3] = m; v[14 + q * 3] = h;
    }
    let s1 = 0, s2 = 0;
    for (let c = 0; c < 12; c++) s1 += v[c];
    for (let c = 12; c < 24; c++) s2 += v[c] * v[c];
    for (let c = 0; c < 12; c++) v[c] = s1 ? v[c] / s1 : 0;
    s2 = Math.sqrt(s2) || 1;
    for (let c = 12; c < 24; c++) v[c] = (v[c] / s2) * 0.5;
    let n = 0;
    for (let c = 0; c < 24; c++) n += v[c] * v[c];
    n = Math.sqrt(n) || 1;
    for (let c = 0; c < 24; c++) v[c] /= n;
    vecs.push(v);
  }
  const sim = (l) => {
    let sum = 0, k = 0;
    for (let i = 0; i + l < vecs.length; i++) {
      let d = 0;
      for (let c = 0; c < 24; c++) d += vecs[i][c] * vecs[i + l][c];
      sum += d; k++;
    }
    return k ? sum / k : 0;
  };
  return (sim(4) + sim(8) + sim(16)) / 3 - (sim(3) + sim(6) + sim(12)) / 3;
}

// 区間 [a, b)（フレーム）でいちばん音が乗るテンポを選ぶ。
// 自己相関の上位の候補と、その倍・半分・3/2倍などを全部ためして、偶然を差し引いた乗り具合で比べる
export function chooseTempo(o, F, fps, fine, S, a, b) {
  const cands = coarseTempo(o, fps, a, b, 170, 1.4, [70, 300]);
  const picks = [];
  for (const c of cands) {
    if (picks.length >= 5) break;
    if (picks.every((p) => Math.abs(p - c.bpm) / p > 0.02)) picks.push(c.bpm);
  }
  const all = [];
  for (const b0 of picks) {
    for (const r of [1, 2, 0.5, 1.5, 2 / 3, 4 / 3, 3 / 4]) {
      const v = b0 * r;
      if (v >= 70 && v <= 300 && all.every((x) => Math.abs(x - v) / x > 0.012)) all.push(v);
    }
  }
  const evalBpm = (bpm) => {
    const f = fineSearch(o, fps, bpm, a, b, 0.008);
    const ph = choosePhase(F, fps, f.P, f.phase, a, b);
    const r = refineGrid(fine, f.P, ph, a / fps, b / fps);
    const e = excessFit(S, r.P, r.phi, a / fps, b / fps);
    return { P: r.P, phi: r.phi, ex: e.ex, score: e.ex * prior(60 / r.P, 170, 1.4) };
  };
  let best = null;
  for (const bpm of all) {
    const c = evalBpm(bpm);
    if (!best || c.score > best.score) best = c;
  }
  // 4拍ごとのくり返しが崩れる（＝1.5倍や4/3倍に取り違えた）なら、遅い方の候補に直す
  if (best && (b - a) / fps > 40 * best.P) {
    const bs = barScore(F, fps, best.P, best.phi, a / fps, b / fps);
    best.bar = bs;
    if (bs < -0.05) {
      let alt = null;
      for (const r of [2 / 3, 3 / 4]) {
        const v = (60 / best.P) * r;
        if (v < 70) continue;
        const c = evalBpm(v);
        c.bar = barScore(F, fps, c.P, c.phi, a / fps, b / fps);
        if (c.bar >= -0.02 && c.ex > 0.5 * best.ex && (!alt || c.score > alt.score)) alt = c;
      }
      if (alt) best = alt;
    }
  }
  return best;
}

// テンポ変化の検出。曲のほとんどはテンポ一定なので、とても慎重に：
// 全体のグリッドに長いあいだ乗らない区間があり、そこで別のテンポが「はっきり」よく乗るときだけ区切る
function detectChanges(o, F, fps, fine, S, glob, first, last) {
  const tA = first / fps, tB = last / fps;
  const P = glob.P;
  const win = 16 * P, hop = 8 * P;
  const wins = [];
  for (let w0 = tA; w0 + 0.75 * win < tB; w0 += hop) {
    const e = excessFit(S, P, glob.phi, w0, w0 + win, 0.010, [4, 3]);
    wins.push(e.w >= 8 ? { w0, w1: Math.min(tB, w0 + win), ex: e.ex } : null);
  }
  const valid = wins.filter(Boolean).map((w) => w.ex).sort((p, q) => p - q);
  if (valid.length < 4) return null;
  const med = valid[valid.length >> 1];
  const regions = [];
  let run = [];
  const flush = () => {
    if (run.length >= 3) regions.push({ t0: run[0].w0, t1: run[run.length - 1].w1 });
    run = [];
  };
  for (const w of wins) {
    if (w && w.ex < 0.45 * med) run.push(w);
    else if (w) flush();
  }
  flush();
  if (!regions.length) return null;
  const accepted = [];
  for (const rg of regions) {
    const a = Math.floor(rg.t0 * fps), b = Math.ceil(rg.t1 * fps);
    const loc = chooseTempo(o, F, fps, fine, S, a, b);
    if (!loc || Math.abs(loc.P - P) / P < 0.004) continue;
    const g = excessFit(S, P, glob.phi, rg.t0, rg.t1, 0.010, [4, 3]).ex;
    const l = excessFit(S, loc.P, loc.phi, rg.t0, rg.t1, 0.010, [4, 3]).ex;
    if (l > Math.max(1.5 * g + 0.1, 0.55 * med)) accepted.push({ ...rg, P: loc.P, phi: loc.phi });
  }
  if (!accepted.length) return null;
  // 全体のグリッドと、別テンポの区間を交互に並べる
  let segs = [];
  let cur = tA;
  for (const rg of accepted) {
    if (rg.t0 - cur > 4 * P) segs.push({ t0: cur, t1: rg.t0, P: glob.P, phi: glob.phi });
    segs.push({ t0: rg.t0, t1: rg.t1, P: rg.P, phi: rg.phi, local: true });
    cur = rg.t1;
  }
  if (tB - cur > 4 * P) segs.push({ t0: cur, t1: tB, P: glob.P, phi: glob.phi });
  // 境目を、前後それぞれのグリッドに立ち上がりが最もよく乗る拍の位置に決める
  // 立ち上がりがそのグリッドに乗れば +（1 − 偶然の確率）、乗らなければ −偶然の確率
  const on = (t, s) => {
    const gq = s.P / 4, g3 = s.P / 3;
    const hit = Math.min(Math.abs(t - s.phi - Math.round((t - s.phi) / gq) * gq), Math.abs(t - s.phi - Math.round((t - s.phi) / g3) * g3)) < 0.012;
    const chance = Math.min(0.95, (2 * 0.012 * 6) / s.P);
    return hit ? 1 - chance : -chance;
  };
  for (let i = 0; i + 1 < segs.length; i++) {
    const s1 = segs[i], s2 = segs[i + 1];
    const lo = Math.max(i === 0 ? s1.t0 : s1.t0 + 4 * s1.P, s1.t1 - 12), hi = Math.min(s2.t1 - 4 * s2.P, s2.t0 + 12);
    let best = s2.t0, bestS = -Infinity;
    const pts = [];
    for (let j = 0; j < S.length; j += 2) {
      const t = S[j];
      if (t >= lo - 12 && t <= hi + 12) pts.push([t, S[j + 1], on(t, s1), on(t, s2)]);
    }
    for (const B of gridBeats(s2.P, s2.phi, lo, hi)) {
      let sc = 0;
      for (const [t, w, a1, a2] of pts) sc += w * (t < B - 0.012 ? a1 : a2);
      if (sc > bestS) { bestS = sc; best = B; }
    }
    s1.t1 = best; s2.t0 = best;
  }
  // 境目を動かした結果、短くなりすぎた区間は隣に吸収する
  segs = segs.filter((sg, i) => {
    if (sg.t1 - sg.t0 >= 8 * sg.P || segs.length === 1) return true;
    const nb = segs[i + 1] || segs[i - 1];
    if (segs[i + 1]) nb.t0 = sg.t0; else nb.t1 = sg.t1;
    return false;
  });
  // 区間ごとにグリッドを詰め直す（十分長い区間だけ）
  for (const s of segs) {
    const a = Math.floor(s.t0 * fps), b = Math.ceil(s.t1 * fps);
    if (s.t1 - s.t0 < 6) continue;
    const f = fineSearch(o, fps, 60 / s.P, a, b, 0.004);
    const ph = choosePhase(F, fps, f.P, f.phase, a, b);
    const r = refineGrid(fine, f.P, ph, s.t0, s.t1);
    s.P = r.P; s.phi = r.phi;
  }
  // 詰め直したあとも、全体のグリッドよりはっきり良く乗る区間だけを残す（だめなら全体のグリッドに戻す）
  for (const s of segs) {
    if (!s.local) continue;
    const g = excessFit(S, glob.P, glob.phi, s.t0, s.t1, 0.010, [4, 3]).ex;
    const l = excessFit(S, s.P, s.phi, s.t0, s.t1, 0.010, [4, 3]).ex;
    if (!(l > Math.max(1.5 * g + 0.1, 0.5 * med))) { s.P = glob.P; s.phi = glob.phi; s.local = false; }
  }
  // 同じテンポ・同じ位相の隣どうしはつなぐ
  const merged = [];
  for (const s of segs) {
    const p = merged[merged.length - 1];
    if (p && Math.abs(p.P - s.P) / s.P < 0.001) {
      const d = Math.abs(((s.phi - p.phi) / p.P) % 1);
      if (Math.min(d, 1 - d) * p.P < 0.006) { p.t1 = s.t1; continue; }
    }
    merged.push({ ...s });
  }
  return merged.length > 1 ? merged : null;
}

function gridBeats(P, phi, t0, t1) {
  const out = [];
  const kStart = Math.ceil((t0 - phi) / P - 1e-9);
  for (let k = kStart; ; k++) {
    const t = phi + k * P;
    if (t > t1) break;
    out.push(t);
  }
  return out;
}

// テンポ解析の本体
export function analyzeTempo(F, fps, fine, duration, opts = {}) {
  const o = onsetEnvelope(F, fps);
  const T = o.length;
  // 曲の頭と終わりの無音は除く
  let eMax = -Infinity;
  for (let t = 0; t < T; t++) if (F.energy[t] > eMax) eMax = F.energy[t];
  let first = 0, last = T - 1;
  while (first < T - 1 && F.energy[first] < eMax - 45) first++;
  while (last > first && F.energy[last] < eMax - 45) last--;
  const S = strongOnsets(fine);

  let glob;
  if (opts.bpm) {
    const P0 = 60 / opts.bpm;
    const ph = choosePhase(F, fps, P0, fold(o, fps, P0, first, last + 1).phase, first, last + 1);
    const r = refineGrid(fine, P0, ph, first / fps, last / fps, true);
    glob = { P: r.P, phi: r.phi };
  } else {
    glob = chooseTempo(o, F, fps, fine, S, first, last + 1);
  }
  let segments = [{ t0: 0, t1: duration, P: glob.P, phi: glob.phi }];
  let mode = 'constant';
  if (!opts.bpm && !opts.constant) {
    const segs = detectChanges(o, F, fps, fine, S, glob, first, last);
    if (segs) { segments = segs; mode = 'segments'; }
  }
  // 拍の列を作る
  let beats = [];
  if (mode === 'constant') {
    beats = gridBeats(glob.P, glob.phi, 0, duration + glob.P);
  } else {
    segments[0].t0 = 0;
    for (let i = 0; i < segments.length; i++) {
      const s = segments[i];
      const to = i === segments.length - 1 ? duration + s.P : s.t1 - 0.5 * s.P;
      let bs = gridBeats(s.P, s.phi, s.t0 - (i === 0 ? 0 : 0.012), to);
      if (beats.length && bs.length) {
        const lastB = beats[beats.length - 1];
        const minGap = 0.55 * Math.min(s.P, segments[i - 1].P);
        bs = bs.filter((t) => t > lastB + minGap);
      }
      beats.push(...bs);
    }
    segments[segments.length - 1].t1 = duration;
  }
  const confidence = gridConfidence(fine, beats);
  // 表示用のBPMは、いちばん長い区間のもの
  const main = segments.reduce((a, s) => (s.t1 - s.t0 > a.t1 - a.t0 ? s : a), segments[0]);
  return { beats, segments, mode, bpm: 60 / main.P, confidence, onset: o, first: first / fps, last: last / fps };
}

// 強い立ち上がりのうち、16分グリッド±20ms以内にあるものの割合
export function gridConfidence(fine, beats) {
  if (beats.length < 2) return 0;
  const vals = [];
  for (let i = 1; i < fine.length; i += 2) vals.push(fine[i]);
  const thr = pct(vals, 0.5);
  let n = 0, ok = 0, j = 0;
  for (let i = 0; i < fine.length; i += 2) {
    const t = fine[i] - FINE_BIAS, v = fine[i + 1];
    if (v < thr) continue;
    while (j + 1 < beats.length && beats[j + 1] <= t) j++;
    if (j + 1 >= beats.length || t < beats[0]) continue;
    const b0 = beats[j], b1 = beats[j + 1];
    const g = (b1 - b0) / 4;
    const r = Math.abs(((t - b0) / g) - Math.round((t - b0) / g)) * g;
    const g3 = (b1 - b0) / 3;
    const r3 = Math.abs(((t - b0) / g3) - Math.round((t - b0) / g3)) * g3;
    n++;
    if (Math.min(r, r3) < 0.02) ok++;
  }
  return n ? ok / n : 0;
}

// 小節の頭（4拍のうちどれが1拍目か）
export function findDownbeat(F, fps, beats) {
  const nb = beats.length;
  if (nb < 8) return 0;
  const at = (arr, t) => {
    let m = 0;
    for (let d = -0.03; d <= 0.03; d += 1 / fps) m = Math.max(m, interp(arr, (t + d) * fps));
    return m;
  };
  const nl = pct(F.low, 0.95) || 1, nm = pct(F.mid, 0.95) || 1;
  const kick = [], snare = [], chg = [], erise = [];
  const chromaMean = (t0, t1) => {
    const v = new Float64Array(12);
    const a = Math.max(0, Math.floor(t0 * fps)), b = Math.min(F.T - 1, Math.floor(t1 * fps));
    for (let t = a; t <= b; t++) for (let c = 0; c < 12; c++) v[c] += F.chroma[t * 12 + c];
    let s = 0;
    for (let c = 0; c < 12; c++) s += v[c] * v[c];
    s = Math.sqrt(s) || 1;
    for (let c = 0; c < 12; c++) v[c] /= s;
    return v;
  };
  const eMean = (t0, t1) => {
    const a = Math.max(0, Math.floor(t0 * fps)), b = Math.min(F.T - 1, Math.floor(t1 * fps));
    let s = 0, n = 0;
    for (let t = a; t <= b; t++) { s += F.energy[t]; n++; }
    return n ? s / n : -100;
  };
  for (let i = 0; i < nb; i++) {
    const t = beats[i];
    kick.push(Math.min(1.5, at(F.low, t) / nl));
    snare.push(Math.min(1.5, at(F.mid, t) / nm));
    if (i >= 2 && i + 2 < nb) {
      const a = chromaMean(beats[i - 2], t), b = chromaMean(t, beats[i + 2]);
      let d = 0;
      for (let c = 0; c < 12; c++) d += a[c] * b[c];
      chg.push(1 - d);
      erise.push(Math.max(0, eMean(t, beats[i + 2]) - eMean(beats[i - 2], t)));
    } else { chg.push(0); erise.push(0); }
  }
  const nc = pct(chg, 0.9) || 1, ne = pct(erise, 0.97) || 1;
  const score = [0, 0, 0, 0];
  for (let i = 0; i < nb; i++) {
    const v = kick[i] - 0.6 * snare[i] + 1.4 * Math.min(1.5, chg[i] / nc) + 1.2 * Math.min(2, erise[i] / ne);
    score[i % 4] += v;
  }
  let best = 0;
  for (let p = 1; p < 4; p++) if (score[p] > score[best]) best = p;
  return best;
}
