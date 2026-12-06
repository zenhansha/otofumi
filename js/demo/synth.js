// テスト用の合成曲。拍・小節・構成の「正解」がわかっている曲を作る。
export const SR = 22050;

function rng(seed) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

const hz = (m) => 440 * Math.pow(2, (m - 69) / 12);

// tempo: [{bar, bpm}] 小節番号からのテンポ。sections: [{name, bars, kind}]
export function synthSong(opts = {}) {
  const {
    tempo = [{ bar: 0, bpm: 157.3 }],
    offset = 0.413,
    seed = 7,
    sections = [
      { kind: 'intro', bars: 8 },
      { kind: 'verse', bars: 8 },
      { kind: 'pre', bars: 4 },
      { kind: 'chorus', bars: 8 },
      { kind: 'verse', bars: 8 },
      { kind: 'pre', bars: 4 },
      { kind: 'chorus', bars: 8 },
      { kind: 'outro', bars: 4 },
    ],
    tail = 2.5,
    hard = false,
  } = opts;
  const R = rng(seed);
  const totalBars = sections.reduce((s, x) => s + x.bars, 0);
  // 拍の時刻
  const beatTimes = [];
  let t = offset;
  for (let bar = 0; bar < totalBars; bar++) {
    let bpm = tempo[0].bpm;
    for (const tp of tempo) if (bar >= tp.bar) bpm = tp.bpm;
    for (let b = 0; b < 4; b++) { beatTimes.push(t); t += 60 / bpm; }
  }
  beatTimes.push(t);
  const duration = t + tail;
  const N = Math.ceil(duration * SR);
  const x = new Float32Array(N);
  const at = (beat) => {
    const i = Math.floor(beat), f = beat - i;
    return beatTimes[i] + f * (beatTimes[i + 1] - beatTimes[i]);
  };
  const add = (t0, fn, len) => {
    const s0 = Math.round(t0 * SR), n = Math.round(len * SR);
    for (let i = 0; i < n && s0 + i < N; i++) if (s0 + i >= 0) x[s0 + i] += fn(i / SR);
  };
  const noise = () => R() * 2 - 1;
  const kick = (t0, g = 1) => {
    let ph = 0;
    add(t0, (tt) => {
      const f = 45 + 110 * Math.exp(-tt / 0.03);
      ph += (2 * Math.PI * f) / SR;
      const click = tt < 0.002 ? noise() * 0.5 : 0;
      return g * (0.9 * Math.sin(ph) * Math.exp(-tt / 0.14) + click);
    }, 0.5);
  };
  const snare = (t0, g = 1) => {
    let prev = 0;
    add(t0, (tt) => {
      const n = noise(); const hp = n - prev; prev = n;
      return g * (0.35 * hp * Math.exp(-tt / 0.08) + 0.4 * Math.sin(2 * Math.PI * 195 * tt) * Math.exp(-tt / 0.05));
    }, 0.35);
  };
  const hat = (t0, g = 1) => {
    let p1 = 0, p2 = 0;
    add(t0, (tt) => {
      const n = noise(); const d1 = n - p1; p1 = n; const d2 = d1 - p2; p2 = d1;
      return g * 0.12 * d2 * Math.exp(-tt / 0.022);
    }, 0.12);
  };
  const crash = (t0, g = 1) => {
    let p1 = 0;
    add(t0, (tt) => { const n = noise(); const d = n - p1; p1 = n; return g * 0.22 * d * Math.exp(-tt / 0.9); }, 2.0);
  };
  const tone = (t0, len, midi, g, harmonics = 6, vib = true) => {
    const f0 = hz(midi);
    let ph = 0;
    add(t0, (tt) => {
      const v = vib && tt > 0.18 ? 0.25 * Math.sin(2 * Math.PI * 5.5 * tt) : 0;
      ph += (2 * Math.PI * f0 * Math.pow(2, v / 12)) / SR;
      let s = 0;
      for (let h = 1; h <= harmonics; h++) s += Math.sin(h * ph) / h;
      const env = Math.min(1, tt / 0.012) * (tt > len ? Math.exp(-(tt - len) / 0.04) : 1);
      return g * 0.22 * s * env;
    }, len + 0.25);
  };
  // コード進行（Ⅳ Ⅴ Ⅲm Ⅵm in C）
  const chords = [[53, 57, 60], [55, 59, 62], [52, 55, 59], [57, 60, 64]];
  const scale = [60, 62, 64, 65, 67, 69, 71, 72, 74, 76];
  const truth = { beatTimes, downbeats: [], sections: [], melody: [], kicks: [] };
  let bar = 0;
  for (const sec of sections) {
    truth.sections.push({ kind: sec.kind, bar0: bar, bar1: bar + sec.bars, t0: at(bar * 4) });
    for (let b = 0; b < sec.bars; b++, bar++) {
      const B = bar * 4;
      truth.downbeats.push(at(B));
      const ch = chords[bar % 4];
      const loud = sec.kind === 'chorus' ? 1 : sec.kind === 'intro' || sec.kind === 'outro' ? 0.45 : 0.7;
      // パッド
      for (const m of ch) tone(at(B), at(B + 4) - at(B), m, 0.16 * loud, 3, false);
      // ベース
      if (sec.kind !== 'intro' && sec.kind !== 'outro') {
        for (let q = 0; q < 4; q++) tone(at(B + q), (at(B + q + 1) - at(B + q)) * 0.8, ch[0] - 12, 0.5 * loud, 2, false);
      }
      const isBreak = sec.kind === 'pre' && b === sec.bars - 1;
      // ドラム
      if (sec.kind === 'intro' || sec.kind === 'outro') {
        for (let e = 0; e < 8; e++) hat(at(B + e / 2), 0.7);
        if (b % 2 === 0) kick(at(B), 0.6);
      } else if (sec.kind === 'chorus') {
        if (b === 0) crash(at(B));
        for (let q = 0; q < 4; q++) { kick(at(B + q)); truth.kicks.push(at(B + q)); }
        snare(at(B + 1)); snare(at(B + 3));
        for (let e = 0; e < 16; e++) hat(at(B + e / 4), e % 2 ? 0.5 : 0.9);
      } else {
        const last = isBreak ? 2 : 4;
        kick(at(B), 0.9); truth.kicks.push(at(B));
        if (last > 2) { kick(at(B + 2.5), 0.8); kick(at(B + 2), 0.9); truth.kicks.push(at(B + 2)); }
        snare(at(B + 1), 0.9);
        if (last > 2) snare(at(B + 3), 0.9);
        if (sec.kind === 'pre' && !isBreak) for (let e = 0; e < 8; e++) snare(at(B + e / 2), 0.25 + 0.05 * e);
        for (let e = 0; e < last * 2; e++) hat(at(B + e / 2), 0.8);
      }
      // メロディ
      if (sec.kind === 'verse' || sec.kind === 'pre' || sec.kind === 'chorus') {
        let pos = 0;
        const base = sec.kind === 'chorus' ? 3 : 0;
        while (pos < 4) {
          const r = R();
          let len = r < 0.25 ? 0.5 : r < 0.6 ? 1 : r < 0.85 ? 1.5 : 2;
          if (pos + len > 4) len = 4 - pos;
          if (isBreak && pos >= 2) break;
          const m = scale[Math.min(scale.length - 1, base + Math.floor(R() * 6))];
          if (R() > 0.12) {
            const t0 = at(B + pos), t1 = at(B + pos + len);
            tone(t0, (t1 - t0) * 0.92, m, sec.kind === 'chorus' ? 0.75 : 0.6);
            truth.melody.push({ t0, t1, midi: m });
          }
          pos += len;
        }
      }
    }
  }
  // 実際の曲に近づける：残響・音圧（歪み）・雑音
  if (hard) {
    const delays = [1557, 1617, 1491, 1422].map((d) => Math.round((d * SR) / 44100));
    const wet = new Float32Array(N);
    for (const d of delays) {
      const buf = new Float32Array(d);
      let k = 0;
      for (let i = 0; i < N; i++) {
        const y = buf[k];
        buf[k] = x[i] + y * 0.78;
        wet[i] += y * 0.18;
        k = (k + 1) % d;
      }
    }
    let pk = 0;
    for (let i = 0; i < N; i++) { x[i] += wet[i]; pk = Math.max(pk, Math.abs(x[i])); }
    for (let i = 0; i < N; i++) x[i] = Math.tanh((3 * x[i]) / pk) + 0.01 * (R() * 2 - 1);
  }
  // ノーマライズ
  let mx = 0;
  for (let i = 0; i < N; i++) mx = Math.max(mx, Math.abs(x[i]));
  for (let i = 0; i < N; i++) x[i] = (x[i] / mx) * 0.9;
  return { x, sr: SR, duration, truth };
}
