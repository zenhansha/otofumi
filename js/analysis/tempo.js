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
export function refineGrid(fine, P, phi, tmin, tmax, fixP = false) {
  let tol = 0.035;
  let inl = 0, total = 0;
  for (let iter = 0; iter < 5; iter++) {
    const g = P / 4;
    let sw = 0, st = 0;
    const pts = [];
    total = 0;
    for (let i = 0; i < fine.length; i += 2) {
      const t = fine[i] - FINE_BIAS, v = fine[i + 1];
      if (t < tmin || t > tmax) continue;
      total++;
      const k = Math.round((t - phi) / g);
      const r = t - (phi + k * g);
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
    tol = Math.max(0.012, tol * 0.7);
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

// 局所テンポ（テンポ変化の検出用）
export function localTempi(o, fps, globalBpm) {
  const win = Math.round(10 * fps), hop = Math.round(2.5 * fps);
  const out = [];
  for (let a = 0; a + win <= o.length; a += hop) {
    const cands = coarseTempo(o, fps, a, a + win);
    out.push({ t0: a, t1: a + win, bpm: cands[0].bpm });
  }
  // オクターブ違い（倍・半分）の取り違えを、全体の中央値の近くへ折りたたむ
  const med = out.map((x) => x.bpm).sort((p, q) => p - q)[out.length >> 1] || globalBpm;
  for (const x of out) {
    while (x.bpm > med * Math.SQRT2) x.bpm /= 2;
    while (x.bpm < med / Math.SQRT2) x.bpm *= 2;
  }
  return out;
}

export function segmentTempi(loc, globalBpm) {
  if (loc.length < 4) return [{ start: 0, end: Infinity, bpm: globalBpm }];
  const segs = [];
  let cur = { from: 0, vals: [loc[0].bpm] };
  const med = (v) => v.slice().sort((a, b) => a - b)[v.length >> 1];
  for (let i = 1; i < loc.length; i++) {
    const m = med(cur.vals);
    const dev = Math.abs(loc[i].bpm - m) / m;
    const dev2 = i + 1 < loc.length ? Math.abs(loc[i + 1].bpm - m) / m : dev;
    if (dev > 0.025 && dev2 > 0.025 && Math.abs(loc[i + 1 < loc.length ? i + 1 : i].bpm - loc[i].bpm) / loc[i].bpm < 0.03) {
      segs.push({ from: cur.from, to: i - 1, bpm: m });
      cur = { from: i, vals: [loc[i].bpm] };
    } else cur.vals.push(loc[i].bpm);
  }
  segs.push({ from: cur.from, to: loc.length - 1, bpm: med(cur.vals) });
  // 短すぎる区間（3窓未満）は隣に吸収
  const merged = [];
  for (const s of segs) {
    if (merged.length && (s.to - s.from < 2 || Math.abs(s.bpm - merged[merged.length - 1].bpm) / s.bpm < 0.012)) {
      merged[merged.length - 1].to = s.to;
    } else merged.push({ ...s });
  }
  return merged;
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
  const eMax = Math.max(...F.energy);
  let first = 0, last = T - 1;
  while (first < T - 1 && F.energy[first] < eMax - 45) first++;
  while (last > first && F.energy[last] < eMax - 45) last--;

  let bpm0;
  if (opts.bpm) bpm0 = opts.bpm;
  else {
    const c = coarseTempo(o, fps, first, last + 1);
    bpm0 = c[0].bpm;
  }
  // 全体で1本のグリッド
  const fs = opts.bpm ? { P: 60 / opts.bpm, phase: fold(o, fps, 60 / opts.bpm, first, last + 1).phase } : fineSearch(o, fps, bpm0, first, last + 1, 0.02);
  let P = fs.P;
  let phi = choosePhase(F, fps, P, fs.phase, first, last + 1);
  let ref = refineGrid(fine, P, phi, first / fps, last / fps, !!opts.bpm);
  P = ref.P; phi = ref.phi;

  // テンポ変化の検出：区間ごとの位相ずれを見る
  let segments = [{ t0: 0, t1: duration, P, phi }];
  let mode = 'constant';
  if (!opts.bpm && !opts.constant) {
    const drift = gridDrift(fine, P, phi, first / fps, last / fps);
    if (drift > 0.08) {
      const loc = localTempi(o, fps, 60 / P);
      const segs = segmentTempi(loc, 60 / P);
      if (segs.length > 1) {
        const fitted = [];
        for (const s of segs) {
          const a = s.from === 0 ? first : loc[s.from].t0 + Math.round(2.5 * fps);
          const b = s.to === loc.length - 1 ? last + 1 : loc[s.to].t1 - Math.round(2.5 * fps);
          if (b - a < 6 * fps) continue;
          const f = fineSearch(o, fps, s.bpm, a, b, 0.02);
          const ph = choosePhase(F, fps, f.P, f.phase, a, b);
          const r = refineGrid(fine, f.P, ph, a / fps, b / fps);
          fitted.push({ t0: a / fps, t1: b / fps, P: r.P, phi: r.phi });
        }
        if (fitted.length > 1) {
          segments = fitted;
          mode = 'segments';
        }
      }
    }
  }
  // 拍の列を作る
  let beats = [];
  if (mode === 'constant') {
    beats = gridBeats(P, phi, 0, duration + P);
  } else {
    // 区間の切り替わり時刻を、立ち上がりが前後のグリッドに最もよく乗る位置で決める
    const cut = [];
    for (let i = 0; i + 1 < segments.length; i++) {
      const s1 = segments[i], s2 = segments[i + 1];
      const lo = Math.max(s1.t0 + s1.P, s1.t1 - 3), hi = Math.min(s2.t1 - s2.P, s2.t0 + 3);
      const w0 = lo - 4, w1 = hi + 4;
      const on = (t, s) => {
        const g = s.P / 4;
        const k = Math.round((t - s.phi) / g);
        return Math.abs(t - (s.phi + k * g)) < 0.015 ? 1 : 0;
      };
      const pts = [];
      for (let j = 0; j < fine.length; j += 2) {
        const t = fine[j] - FINE_BIAS;
        if (t >= w0 && t <= w1) pts.push([t, on(t, s1), on(t, s2)]);
      }
      let best = (lo + hi) / 2, bestS = -1;
      for (const B of gridBeats(s2.P, s2.phi, lo, hi)) {
        let sc = 0;
        for (const [t, a, b] of pts) sc += t < B - 0.01 ? a : b;
        if (sc > bestS) { bestS = sc; best = B; }
      }
      cut.push(best);
    }
    for (let i = 0; i < segments.length; i++) {
      const s = segments[i];
      const from = i === 0 ? 0 : cut[i - 1];
      const to = i === segments.length - 1 ? duration + s.P : cut[i] - 0.5 * s.P;
      let bs = gridBeats(s.P, s.phi, from, to);
      if (beats.length && bs.length) {
        const lastB = beats[beats.length - 1];
        const minGap = 0.55 * Math.min(s.P, segments[i - 1].P);
        bs = bs.filter((t) => t > lastB + minGap);
      }
      beats.push(...bs);
    }
    // 区間をまたいだ拍間隔もふくめて、区間の境目を広げる
    segments[0].t0 = 0;
    segments[segments.length - 1].t1 = duration;
  }
  const confidence = gridConfidence(fine, beats);
  return { beats, segments, mode, bpm: 60 / segments[0].P, confidence, onset: o, first: first / fps, last: last / fps };
}

// 16分グリッドに乗らない区間の割合（テンポ変化の検出用）。0..1、大きいほど怪しい
export function gridDrift(fine, P, phi, tmin, tmax) {
  const g = P / 4;
  const winLen = 16 * P;
  let bad = 0, n = 0;
  for (let w0 = tmin; w0 + winLen / 2 < tmax; w0 += winLen / 2) {
    let tot = 0, ok = 0;
    for (let i = 0; i < fine.length; i += 2) {
      const t = fine[i] - FINE_BIAS;
      if (t < w0 || t > w0 + winLen) continue;
      tot++;
      const k = Math.round((t - phi) / g);
      if (Math.abs(t - (phi + k * g)) < 0.018) ok++;
    }
    if (tot < 12) continue;
    n++;
    if (ok / tot < 0.5) bad++;
  }
  return n ? bad / n : 0;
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
