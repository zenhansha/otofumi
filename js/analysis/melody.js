// 主旋律の推定：倍音の足し合わせ（調波成分のみ）＋ビタビ平滑化 → 音符に区切る
import { K, BPS, midiToBin } from './spectral.js';

const F0_LO = 50, F0_HI = 86; // D3〜D6
const NH = 8;

export function melodyTrack(harmMag, T) {
  const c0 = Math.round(midiToBin(F0_LO));
  const C = (F0_HI - F0_LO) * BPS + 1;
  const offs = [], ws = [];
  for (let h = 1; h <= NH; h++) { offs.push(Math.round(BPS * 12 * Math.log2(h))); ws.push(Math.pow(0.82, h - 1)); }
  const sal = new Float32Array(T * C);
  const salMax = new Float32Array(T);
  const comp = new Float32Array(K);
  for (let t = 0; t < T; t++) {
    const o = t * K;
    for (let k = 0; k < K; k++) comp[k] = Math.sqrt(harmMag[o + k]);
    let mx = 0;
    for (let c = 0; c < C; c++) {
      let s = 0;
      const b = c0 + c;
      for (let h = 0; h < NH; h++) {
        const k = b + offs[h];
        if (k >= K) break;
        // 隣のビンも少し見る（音程のずれ・ビブラート対策）
        const v = Math.max(comp[k], 0.7 * Math.max(comp[k - 1] || 0, comp[k + 1] || 0));
        s += ws[h] * v;
      }
      // 1オクターブ下の偽ピークを抑える：半分の周波数にあたる奇数倍音が弱ければ減点しない
      sal[t * C + c] = s;
      if (s > mx) mx = s;
    }
    salMax[t] = mx;
  }
  // ビタビ（遷移は±8半音まで、跳躍にペナルティ）
  const J = 8 * BPS, lam = 0.06;
  let prev = new Float32Array(C), cur = new Float32Array(C);
  const back = new Int16Array(T * C);
  for (let t = 0; t < T; t++) {
    const mx = salMax[t] || 1e-9;
    for (let c = 0; c < C; c++) {
      const e = Math.log(sal[t * C + c] / mx + 1e-3);
      if (t === 0) { cur[c] = e; continue; }
      let best = -1e30, bi = c;
      const lo = Math.max(0, c - J), hi = Math.min(C - 1, c + J);
      for (let p = lo; p <= hi; p++) {
        const v = prev[p] - lam * Math.abs(p - c);
        if (v > best) { best = v; bi = p; }
      }
      cur[c] = best + e;
      back[t * C + c] = bi;
    }
    const tmp = prev; prev = cur; cur = tmp;
  }
  const path = new Int16Array(T);
  let bc = 0;
  for (let c = 1; c < C; c++) if (prev[c] > prev[bc]) bc = c;
  for (let t = T - 1; t >= 0; t--) { path[t] = bc; if (t > 0) bc = back[t * C + bc]; }

  // 有声判定（しきい値＋ヒステリシス）
  const vals = [];
  for (let t = 0; t < T; t++) vals.push(sal[t * C + path[t]]);
  const sorted = Float32Array.from(vals).sort();
  const ref = sorted[Math.floor(sorted.length * 0.9)] || 1;
  const on = 0.42 * ref, off = 0.3 * ref;
  const pitch = new Float32Array(T).fill(NaN);
  const strength = new Float32Array(T);
  let voiced = false;
  for (let t = 0; t < T; t++) {
    const c = path[t];
    const s = vals[t];
    voiced = voiced ? s > off : s > on;
    strength[t] = s / ref;
    if (!voiced) continue;
    // 放物線補間で細かい音程
    const a = c > 0 ? sal[t * C + c - 1] : s, b = c < C - 1 ? sal[t * C + c + 1] : s;
    const den = a - 2 * s + b;
    const d = den < 0 ? Math.max(-0.5, Math.min(0.5, (0.5 * (a - b)) / den)) : 0;
    pitch[t] = F0_LO + (c + d) / BPS;
  }
  // 短すぎる有声区間を消す
  let start = -1;
  for (let t = 0; t <= T; t++) {
    const v = t < T && !Number.isNaN(pitch[t]);
    if (v && start < 0) start = t;
    if (!v && start >= 0) {
      if (t - start < 5) for (let i = start; i < t; i++) pitch[i] = NaN;
      start = -1;
    }
  }
  return { pitch, strength };
}

// 音程の列を音符に区切る
export function melodyNotes(pitch, strength, harmFlux, fps) {
  const T = pitch.length;
  // 調波オンセットのピーク（言い直し・同音連打の区切り）
  const hf = harmFlux;
  const srt = Float32Array.from(hf).sort();
  const thr = srt[Math.floor(srt.length * 0.92)] || 1;
  const notes = [];
  let cur = null, ref = 0, outCount = 0, gap = 0;
  const finish = (endT) => {
    if (cur && endT - cur.s >= Math.round(0.08 * fps)) {
      const ps = cur.ps.slice().sort((a, b) => a - b);
      notes.push({ t0: cur.s / fps, t1: endT / fps, midi: ps[ps.length >> 1], strength: cur.st / cur.ps.length });
    }
    cur = null;
  };
  for (let t = 0; t < T; t++) {
    const p = pitch[t];
    if (Number.isNaN(p)) {
      if (cur && ++gap > 3) finish(t - gap + 1);
      continue;
    }
    gap = 0;
    if (!cur) { cur = { s: t, ps: [p], st: strength[t] }; ref = p; outCount = 0; continue; }
    const isOnset = hf[t] > thr && hf[t] >= hf[t - 1] && hf[t] >= (hf[t + 1] || 0) && t - cur.s > Math.round(0.1 * fps);
    if (Math.abs(p - ref) > 0.85) outCount++; else outCount = 0;
    if (outCount >= 3) {
      finish(t - 2);
      cur = { s: t - 2, ps: [p], st: strength[t] }; ref = p; outCount = 0;
      continue;
    }
    if (isOnset) {
      finish(t);
      cur = { s: t, ps: [p], st: strength[t] }; ref = p;
      continue;
    }
    cur.ps.push(p); cur.st += strength[t];
    ref = ref * 0.85 + p * 0.15;
  }
  if (cur) finish(T);
  return notes;
}
