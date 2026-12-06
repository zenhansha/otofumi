// スペクトル解析：対数周波数スペクトログラム → 打楽器/和音の分離 → フレームごとの特徴量。
import { FFT } from './fft.js';

export const SR = 22050;
export const HOP = 256;
export const NFFT = 2048;
export const MIN_MIDI = 33;      // A1 = 55 Hz
export const MAX_MIDI = 124;     // ~10.5 kHz
export const BPS = 3;            // 1半音あたりのビン数
export const K = (MAX_MIDI - MIN_MIDI) * BPS + 1;

export const midiToHz = (m) => 440 * Math.pow(2, (m - 69) / 12);
export const binToMidi = (k) => MIN_MIDI + k / BPS;
export const midiToBin = (m) => (m - MIN_MIDI) * BPS;

function buildLogFilter(nfft, sr) {
  const nb = nfft / 2 + 1, df = sr / nfft;
  const filt = [];
  for (let k = 0; k < K; k++) {
    const fc = midiToHz(binToMidi(k));
    const fl = midiToHz(binToMidi(k - 1)), fh = midiToHz(binToMidi(k + 1));
    const idx = [], w = [];
    if (fh - fl < 2 * df) {
      // 低域：線形ビンの間を補間する
      const x = fc / df, i0 = Math.floor(x), f = x - i0;
      if (i0 >= 0 && i0 + 1 < nb) { idx.push(i0, i0 + 1); w.push(1 - f, f); }
    } else {
      let sum = 0;
      for (let i = Math.max(0, Math.floor(fl / df)); i <= Math.min(nb - 1, Math.ceil(fh / df)); i++) {
        const f = i * df;
        let v = 0;
        if (f >= fl && f <= fc) v = (f - fl) / (fc - fl);
        else if (f > fc && f <= fh) v = (fh - f) / (fh - fc);
        if (v > 0) { idx.push(i); w.push(v); sum += v; }
      }
      for (let j = 0; j < w.length; j++) w[j] /= sum;
    }
    filt.push({ idx: Int32Array.from(idx), w: Float32Array.from(w) });
  }
  return filt;
}

// 中心合わせのフレーム（フレームiの中心時刻 = i*HOP/SR）
export function logSpectrogram(x, onProgress) {
  const n = x.length;
  const T = Math.max(1, Math.floor(n / HOP) + 1);
  const fft = new FFT(NFFT);
  const win = new Float32Array(NFFT);
  let wsum = 0;
  for (let i = 0; i < NFFT; i++) { win[i] = 0.5 - 0.5 * Math.cos((2 * Math.PI * i) / NFFT); wsum += win[i]; }
  const norm = 2 / wsum;
  const filt = buildLogFilter(NFFT, SR);
  const data = new Float32Array(T * K);
  const rms = new Float32Array(T);
  const fa = new Float32Array(NFFT), fb = new Float32Array(NFFT);
  const ma = new Float32Array(NFFT / 2 + 1), mb = new Float32Array(NFFT / 2 + 1);
  const re = new Float64Array(NFFT), im = new Float64Array(NFFT);
  const fill = (buf, t) => {
    const start = t * HOP - NFFT / 2;
    let e = 0;
    for (let i = 0; i < NFFT; i++) {
      const j = start + i;
      const v = j >= 0 && j < n ? x[j] : 0;
      buf[i] = v * win[i];
      e += v * v * win[i];
    }
    rms[t] = Math.sqrt(e / wsum);
  };
  const store = (mag, t) => {
    const o = t * K;
    for (let k = 0; k < K; k++) {
      const f = filt[k];
      let s = 0;
      for (let j = 0; j < f.idx.length; j++) s += mag[f.idx[j]] * f.w[j];
      data[o + k] = s * norm;
    }
  };
  for (let t = 0; t < T; t += 2) {
    fill(fa, t);
    const two = t + 1 < T;
    if (two) fill(fb, t + 1);
    fft.realPair(fa, two ? fb : null, ma, two ? mb : null, re, im);
    store(ma, t);
    if (two) store(mb, t + 1);
    if (onProgress && (t & 511) === 0) onProgress(t / T);
  }
  return { T, data, rms, fps: SR / HOP };
}

// 並べ替え済みの窓を使った移動中央値
function medfilt(seq, n, win, out) {
  const h = win >> 1;
  const buf = new Float64Array(win);
  let cnt = 0;
  const at = (i) => seq[i < 0 ? 0 : i >= n ? n - 1 : i];
  const insert = (v) => {
    let lo = 0, hi = cnt;
    while (lo < hi) { const m = (lo + hi) >> 1; if (buf[m] < v) lo = m + 1; else hi = m; }
    for (let i = cnt; i > lo; i--) buf[i] = buf[i - 1];
    buf[lo] = v; cnt++;
  };
  const remove = (v) => {
    let lo = 0, hi = cnt - 1;
    while (lo < hi) { const m = (lo + hi) >> 1; if (buf[m] < v) lo = m + 1; else hi = m; }
    for (let i = lo; i < cnt - 1; i++) buf[i] = buf[i + 1];
    cnt--;
  };
  for (let i = -h; i <= h; i++) insert(at(i));
  out[0] = buf[h];
  for (let t = 1; t < n; t++) {
    remove(at(t - h - 1));
    insert(at(t + h));
    out[t] = buf[h];
  }
}

// 調波/打楽器分離（中央値フィルタ）。戻り値は打楽器らしさのマスク 0..1
export function hpssMask(data, T, timeWin = 23, freqWin = 17) {
  const H = new Float32Array(T * K);
  const col = new Float32Array(T), colOut = new Float32Array(T);
  for (let k = 0; k < K; k++) {
    for (let t = 0; t < T; t++) col[t] = data[t * K + k];
    medfilt(col, T, timeWin, colOut);
    for (let t = 0; t < T; t++) H[t * K + k] = colOut[t];
  }
  const mask = new Float32Array(T * K);
  const row = new Float32Array(K), rowOut = new Float32Array(K);
  for (let t = 0; t < T; t++) {
    const o = t * K;
    for (let k = 0; k < K; k++) row[k] = data[o + k];
    medfilt(row, K, freqWin, rowOut);
    for (let k = 0; k < K; k++) {
      const p = rowOut[k] * rowOut[k], hh = H[o + k] * H[o + k];
      mask[o + k] = p + hh > 1e-20 ? p / (p + hh) : 0.5;
    }
  }
  return mask;
}

function percentile(arr, q) {
  const a = Float32Array.from(arr).sort();
  return a[Math.min(a.length - 1, Math.max(0, Math.floor(q * (a.length - 1))))];
}

// フレームごとの特徴量をまとめて作る
export function frameFeatures(spec, mask) {
  const { T, data } = spec;
  // 全体の音量を正規化（99.5パーセンタイルが1付近）
  let sample = [];
  for (let i = 0; i < data.length; i += 37) sample.push(data[i]);
  const ref = percentile(sample, 0.995) || 1;
  const gamma = 100 / ref;

  const bands = {
    low: [midiToBin(33), midiToBin(52)],
    mid: [midiToBin(52), midiToBin(100)],
    high: [midiToBin(106), K - 1],
    harm: [midiToBin(45), midiToBin(100)],
  };
  const perc = new Float32Array(T), low = new Float32Array(T), mid = new Float32Array(T),
    high = new Float32Array(T), harm = new Float32Array(T), full = new Float32Array(T);
  const energy = new Float32Array(T), highEnergy = new Float32Array(T), lowEnergy = new Float32Array(T);
  const chroma = new Float32Array(T * 12), timbre = new Float32Array(T * 12);
  const Pc = new Float32Array(K), Hc = new Float32Array(K), Lc = new Float32Array(K);
  const Pp = new Float32Array(K), Hp = new Float32Array(K), Lp = new Float32Array(K);
  const harmMag = new Float32Array(T * K); // 旋律推定用（線形の振幅×調波マスク）

  for (let t = 0; t < T; t++) {
    const o = t * K;
    let e = 0, eh = 0, el = 0;
    for (let k = 0; k < K; k++) {
      const v = data[o + k], m = mask[o + k];
      Pc[k] = Math.log1p(gamma * v * m);
      Hc[k] = Math.log1p(gamma * v * (1 - m));
      Lc[k] = Math.log1p(gamma * v);
      harmMag[o + k] = v * (1 - m);
      e += v * v;
      if (k >= bands.high[0]) eh += v * v;
      if (k < bands.low[1]) el += v * v;
    }
    energy[t] = 10 * Math.log10(e + 1e-12);
    highEnergy[t] = 10 * Math.log10(eh + 1e-12);
    lowEnergy[t] = 10 * Math.log10(el + 1e-12);
    if (t > 0) {
      let sp = 0, sl = 0, sm = 0, sh = 0, sH = 0, sf = 0;
      for (let k = 0; k < K; k++) {
        const km = k > 0 ? k - 1 : 0, kp = k < K - 1 ? k + 1 : k;
        const refP = Math.max(Pp[km], Pp[k], Pp[kp]);
        const dP = Pc[k] - refP;
        if (dP > 0) {
          sp += dP;
          if (k < bands.low[1]) sl += dP;
          else if (k < bands.mid[1]) sm += dP;
          if (k >= bands.high[0]) sh += dP;
        }
        const refL = Math.max(Lp[km], Lp[k], Lp[kp]);
        const dL = Lc[k] - refL;
        if (dL > 0) sf += dL;
        if (k >= bands.harm[0] && k <= bands.harm[1]) {
          const refH = Math.max(Hp[km], Hp[k], Hp[kp]);
          const dH = Hc[k] - refH;
          if (dH > 0) sH += dH;
        }
      }
      perc[t] = sp; low[t] = sl; mid[t] = sm; high[t] = sh; harm[t] = sH; full[t] = sf;
    }
    // クロマ（調波成分、MIDI 45〜96）
    for (let k = midiToBin(45); k <= midiToBin(96); k++) {
      const pc = ((Math.round(binToMidi(k)) % 12) + 12) % 12;
      chroma[t * 12 + pc] += harmMag[o + k];
    }
    // 音色：12帯域の対数エネルギー
    for (let b = 0; b < 12; b++) {
      const k0 = Math.floor((b * K) / 12), k1 = Math.floor(((b + 1) * K) / 12);
      let s = 0;
      for (let k = k0; k < k1; k++) s += Lc[k];
      timbre[t * 12 + b] = s / (k1 - k0);
    }
    Pp.set(Pc); Hp.set(Hc); Lp.set(Lc);
  }
  for (let t = 0; t < T; t++) {
    let s = 0;
    for (let c = 0; c < 12; c++) s += chroma[t * 12 + c];
    if (s > 0) for (let c = 0; c < 12; c++) chroma[t * 12 + c] /= s;
  }
  return { T, perc, low, mid, high, harm, full, energy, highEnergy, lowEnergy, chroma, timbre, harmMag };
}

// 時間領域の細かい立ち上がり検出（約1ms刻み）。位相を詰めるのに使う。
export function fineOnsets(x, sr = SR) {
  const hop = Math.round(sr / 1000);
  const win = Math.round(sr * 0.008);
  const n = Math.floor(x.length / hop);
  const envF = new Float32Array(n), envH = new Float32Array(n);
  // 高域強調（1次差分）と全帯域の短時間RMS
  let accF = 0, accH = 0;
  const sqF = new Float32Array(x.length), sqH = new Float32Array(x.length);
  for (let i = 0; i < x.length; i++) {
    sqF[i] = x[i] * x[i];
    const d = i > 0 ? x[i] - x[i - 1] : 0;
    sqH[i] = d * d;
  }
  // 累積和で窓平均（窓は「その時刻から先」を見る＝立ち上がりの開始に合う）
  const cumF = new Float64Array(x.length + 1), cumH = new Float64Array(x.length + 1);
  for (let i = 0; i < x.length; i++) { accF += sqF[i]; accH += sqH[i]; cumF[i + 1] = accF; cumH[i + 1] = accH; }
  for (let j = 0; j < n; j++) {
    const a = j * hop, b = Math.min(x.length, a + win);
    envF[j] = Math.log(1e-7 + (cumF[b] - cumF[a]) / win);
    envH[j] = Math.log(1e-7 + (cumH[b] - cumH[a]) / win);
  }
  const lag = 6;
  const od = new Float32Array(n);
  for (let j = lag; j < n; j++) {
    const dF = envF[j] - Math.max(envF[j - lag], envF[j - lag + 1], envF[j - lag + 2]);
    const dH = envH[j] - Math.max(envH[j - lag], envH[j - lag + 1], envH[j - lag + 2]);
    od[j] = Math.max(0, dF) + 0.7 * Math.max(0, dH);
  }
  // ピーク検出（局所最大 + 移動中央値しきい値）
  const peaks = [];
  const W = 30, M = 400;
  const medBuf = new Float32Array(Math.ceil(n / 50) + 1);
  for (let j = 0, q = 0; j < n; j += 50, q++) {
    const a = Math.max(0, j - M), b = Math.min(n, j + M);
    const s = [];
    for (let i = a; i < b; i += 5) s.push(od[i]);
    s.sort((u, v) => u - v);
    medBuf[q] = s[Math.floor(s.length * 0.6)] || 0;
  }
  for (let j = 1; j < n - 1; j++) {
    const v = od[j];
    if (v <= 0) continue;
    const thr = medBuf[Math.floor(j / 50)] * 1.5 + 0.4;
    if (v < thr) continue;
    let isMax = true;
    for (let i = Math.max(0, j - W); i <= Math.min(n - 1, j + W); i++) {
      if (od[i] > v || (od[i] === v && i < j)) { isMax = false; break; }
    }
    if (!isMax) continue;
    // 立ち上がりの開始＝ピークの手前で半分の高さを超えた点
    let s = j;
    while (s > j - 12 && od[s - 1] > v * 0.5) s--;
    const t = (s * hop) / sr;
    peaks.push(t, v);
  }
  return Float32Array.from(peaks);
}

// 波形表示用のピーク（min/max）
export function waveformPeaks(x, n = 2400) {
  const out = new Float32Array(n * 2);
  const step = x.length / n;
  for (let i = 0; i < n; i++) {
    let mn = 0, mx = 0;
    const a = Math.floor(i * step), b = Math.min(x.length, Math.floor((i + 1) * step));
    for (let j = a; j < b; j += 4) { const v = x[j]; if (v < mn) mn = v; if (v > mx) mx = v; }
    out[2 * i] = mn; out[2 * i + 1] = mx;
  }
  return out;
}
