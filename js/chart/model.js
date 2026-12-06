// 譜面の時間軸：秒 ⇔ 譜面上の拍。曲頭から最初の小節頭までを「4拍のリード」にして、
// 以降は検出した拍にぴったり合わせる（オフセット不要で、どのエディタでも小節線が揃う）。

export function rng(seed) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

export function hashSeed(...parts) {
  let h = 2166136261;
  for (const p of parts) {
    const s = String(p);
    for (let i = 0; i < s.length; i++) { h ^= s.charCodeAt(i); h = Math.imul(h, 16777619); }
  }
  return h >>> 0;
}

export class TimeMap {
  constructor(beats, downbeat) {
    this.beats = beats;
    const med = beats.length > 2 ? (beats[beats.length - 1] - beats[0]) / (beats.length - 1) : 0.5;
    const bar = 4 * med;
    let d0 = downbeat;
    while (d0 < beats.length && beats[d0] < 0.5 * bar) d0 += 4;
    if (d0 >= beats.length) d0 = downbeat;
    this.d0 = d0;
    this.lead = beats[d0];          // リードの長さ（秒）
    this.L = 4 * Math.max(1, Math.round(this.lead / bar)); // リードの拍数（4の倍数）
    this.leadBpm = (60 * this.L) / this.lead;
    // テンポ表（譜面の拍, BPM）
    const tempo = [{ beat: 0, bpm: this.leadBpm }];
    let cur = null;
    for (let i = d0; i + 1 < beats.length; i++) {
      const bpm = 60 / (beats[i + 1] - beats[i]);
      if (cur && Math.abs(bpm - cur.bpm) < 0.002) continue;
      cur = { beat: this.L + (i - d0), bpm };
      tempo.push(cur);
    }
    this.tempo = tempo;
  }

  // 拍番号i＋端数frac → 譜面の拍
  slotBeat(i, frac) {
    if (i >= this.d0) return this.L + (i - this.d0) + frac;
    const b = this.beats;
    const t = b[i] + frac * ((b[i + 1] ?? b[i] + 0.5) - b[i]);
    return this.timeToBeat(t);
  }

  timeToBeat(t) {
    const b = this.beats;
    if (t < this.lead) return (this.L * t) / this.lead;
    let lo = this.d0, hi = b.length - 1;
    if (t >= b[hi]) {
      const p = b[hi] - b[hi - 1];
      return this.L + (hi - this.d0) + (t - b[hi]) / p;
    }
    while (hi - lo > 1) { const m = (lo + hi) >> 1; if (b[m] <= t) lo = m; else hi = m; }
    return this.L + (lo - this.d0) + (t - b[lo]) / (b[lo + 1] - b[lo]);
  }

  beatToTime(beat) {
    const b = this.beats;
    if (beat < this.L) return (beat / this.L) * this.lead;
    const x = beat - this.L + this.d0;
    const i = Math.floor(x), f = x - i;
    if (i + 1 < b.length) return b[i] + f * (b[i + 1] - b[i]);
    const p = b[b.length - 1] - b[b.length - 2];
    return b[b.length - 1] + (x - (b.length - 1)) * p;
  }

  // 時刻を、拍をq等分したグリッドに丸める（qは1拍あたりの分割数）
  snap(t, q) {
    const beat = this.timeToBeat(t);
    if (beat < this.L) return { t, beat };
    const r = Math.round(beat * q) / q;
    return { t: this.beatToTime(r), beat: r };
  }

  beatLen(t) {
    const b = this.beats;
    let lo = 0, hi = b.length - 1;
    while (hi - lo > 1) { const m = (lo + hi) >> 1; if (b[m] <= t) lo = m; else hi = m; }
    return b[Math.min(lo + 1, b.length - 1)] - b[lo] || 0.5;
  }
}

// 速度変化グループ：拍ごとの倍率 → 「見かけの時刻」
export class ScaledTime {
  constructor(changes, timeMap) {
    const cs = [...changes].sort((a, b) => a.beat - b.beat);
    if (!cs.length || cs[0].beat > 0) cs.unshift({ beat: 0, timeScale: 1 });
    this.pts = [];
    let s = 0, prevT = 0, prevScale = 1;
    for (const c of cs) {
      const t = timeMap.beatToTime(c.beat);
      s += (t - prevT) * prevScale;
      this.pts.push({ t, s, scale: c.timeScale });
      prevT = t; prevScale = c.timeScale;
    }
    // 先頭は0秒から
    this.pts[0].t = Math.min(this.pts[0].t, 0);
  }
  at(t) {
    const p = this.pts;
    let lo = 0, hi = p.length - 1;
    if (t <= p[0].t) return p[0].s + (t - p[0].t) * p[0].scale;
    while (hi - lo > 1) { const m = (lo + hi) >> 1; if (p[m].t <= t) lo = m; else hi = m; }
    if (t >= p[hi].t) lo = hi;
    return p[lo].s + (t - p[lo].t) * p[lo].scale;
  }
}

export const EASES = ['linear', 'in', 'out'];
// USCの ease: 'in' = ゆっくり始まって速く終わる（二次）、'out' = 速く始まってゆっくり終わる
export function easeValue(ease, u) {
  if (ease === 'in') return u * u;
  if (ease === 'out') return 1 - (1 - u) * (1 - u);
  return u;
}
