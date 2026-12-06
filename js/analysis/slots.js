// 拍を細かく割った「置ける位置（スロット）」ごとに、その瞬間の音の特徴を集める
function pct(arr, q) {
  const a = Float32Array.from(arr).sort();
  return a[Math.min(a.length - 1, Math.floor(q * (a.length - 1)))] || 0;
}

// STFTのフレームは窓が長いので、立ち上がりのピークが少し遅れて出る分を見込む（秒）
export const FRAME_LAG = 0.0;

export function buildSlots(F, fps, beats, downbeat, notes, structure, onset) {
  const norm = {};
  for (const key of ['low', 'mid', 'high', 'perc', 'harm']) norm[key] = pct(F[key], 0.97) || 1;
  const nO = pct(onset, 0.97) || 1;
  const maxIn = (arr, t0, t1) => {
    const a = Math.max(0, Math.floor((t0 + FRAME_LAG) * fps)), b = Math.min(arr.length - 1, Math.ceil((t1 + FRAME_LAG) * fps));
    let m = 0;
    for (let i = a; i <= b; i++) if (arr[i] > m) m = arr[i];
    return m;
  };
  const meanIn = (arr, t0, t1) => {
    const a = Math.max(0, Math.floor(t0 * fps)), b = Math.min(arr.length - 1, Math.ceil(t1 * fps));
    let s = 0, n = 0;
    for (let i = a; i <= b; i++) { s += arr[i]; n++; }
    return n ? s / n : 0;
  };
  // 小節ごとに3連符かどうか
  const tripBar = new Map();
  const nBeats = beats.length;
  for (let i = downbeat; i < nBeats - 1; i += 4) {
    let S = 0, Tt = 0;
    for (let j = i; j < Math.min(i + 4, nBeats - 1); j++) {
      const b0 = beats[j], d = beats[j + 1] - b0;
      const o = (f) => maxIn(onset, b0 + f * d - 0.02, b0 + f * d + 0.02) / nO;
      S += o(0.25) + o(0.5) + o(0.75);
      Tt += o(1 / 3) + o(2 / 3);
    }
    tripBar.set(i, Tt > 1.35 * (2 / 3) * S && Tt > 0.8);
  }
  const barOf = (i) => (i < downbeat ? -1 : Math.floor((i - downbeat) / 4));
  // 旋律の音符の開始位置
  const starts = notes.map((n) => n.t0);
  const secs = structure.sections;
  const secOf = (t) => {
    for (let k = secs.length - 1; k >= 0; k--) if (t >= secs[k].t0) return k;
    return 0;
  };
  const slots = [];
  for (let i = 0; i < nBeats - 1; i++) {
    const b0 = beats[i], d = beats[i + 1] - b0;
    const barStart = i < downbeat ? i - ((i - downbeat) % 4 + 4) % 4 : downbeat + barOf(i) * 4;
    const trip = tripBar.get(barStart) || false;
    const fracs = trip ? [0, 1 / 3, 2 / 3] : [0, 0.25, 0.5, 0.75];
    const pos = (((i - downbeat) % 4) + 4) % 4;
    for (const f of fracs) {
      const t = b0 + f * d;
      if (t < 0) continue;
      const slotDur = trip ? d / 3 : d / 4;
      const w = Math.min(0.03, 0.3 * slotDur);
      let level;
      if (f === 0) level = pos === 0 ? 0 : 1;
      else if (f === 0.5) level = 2;
      else level = 3;
      const hiPre = meanIn(F.highEnergy, t - 0.18, t - 0.03), hiPost = meanIn(F.highEnergy, t + 0.03, t + 0.35);
      const loPre = meanIn(F.lowEnergy, t - 0.18, t - 0.03), loPost = meanIn(F.lowEnergy, t + 0.02, t + 0.12);
      let mel = 0;
      // 二分探索で近い旋律開始
      let lo = 0, hi = starts.length;
      while (lo < hi) { const m = (lo + hi) >> 1; if (starts[m] < t - 0.05) lo = m + 1; else hi = m; }
      for (let j = lo; j < starts.length && starts[j] <= t + 0.05; j++) {
        if (Math.abs(starts[j] - t) <= Math.max(w, 0.045)) mel = Math.max(mel, Math.min(1, 0.4 + notes[j].strength));
      }
      const fi = Math.min(F.T - 1, Math.max(0, Math.round((t + 0.03) * fps)));
      slots.push({
        t, beat: i, frac: f, trip, level, pos,
        bar: barOf(i),
        kick: Math.min(1.5, maxIn(F.low, t - w, t + w) / norm.low),
        snare: Math.min(1.5, maxIn(F.mid, t - w, t + w) / norm.mid),
        hat: Math.min(1.5, maxIn(F.high, t - w, t + w) / norm.high),
        perc: Math.min(1.5, maxIn(F.perc, t - w, t + w) / norm.perc),
        harm: Math.min(1.5, maxIn(F.harm, t - w, t + w) / norm.harm),
        onset: Math.min(1.5, maxIn(onset, t - w, t + w) / nO),
        crash: Math.max(0, Math.min(1, (hiPost - hiPre - 3) / 8)),
        boom: Math.max(0, Math.min(1, (loPost - loPre - 3) / 9)),
        energy: F.energy[fi],
        pitch: F.pitch ? F.pitch[fi] : NaN,
        mel,
        sec: secOf(t),
      });
    }
  }
  return slots;
}
