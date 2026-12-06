// ギミック：曲の中の「音のきっかけ」ごとに、速度変化と判定のない飾りライン（ガイド）を付ける。
//   どのギミックも「どんな音だから、こう動く」という理由を chart.effects に残す。
//   速度変化は見た目だけ（判定の時刻は変わらない）。ノーツのある所で止めないように気をつける。
import { SECTION_STYLE } from './difficulty.js';

const RES = 8; // 速度表の細かさ（1拍を8分割）

export const GIMMICK_INFO = {
  brake: { sound: 'サビ直前のため（しゅわわ→ドン！）', effect: 'ブレーキ→ドロップ（ぐっと遅く→一気に）' },
  zoom: { sound: 'サビへ駆け上がる（ドラムがたたみかける）', effect: 'ぐーんと加速して突入' },
  freeze: { sound: 'サビ直前の一瞬の静けさ', effect: '一瞬止まってから一気に落ちてくる' },
  accel: { sound: 'しゅわわわ…（だんだん盛り上がる効果音）', effect: 'だんだん加速' },
  bounce: { sound: 'ドン・ドン（四つ打ちのキック）', effect: 'キックに合わせて脈打つスクロール' },
  backbeat: { sound: 'ツ・タン（裏拍のスネア）', effect: 'スネアの前でぐっと詰まるスクロール' },
  stop: { sound: '無音（ブレイク）', effect: 'ストップ' },
  stutter: { sound: 'ジャン！ジャン！（キメの連続）', effect: 'カクッと止まって進む' },
  warp: { sound: 'タタタタッ（細かい刻み・グリッチ）', effect: 'ワープ（がたがた進む）' },
  wave: { sound: 'ゆらゆら（音がふるえる）', effect: 'ゆらぐスクロール' },
  fall: { sound: 'ひゅーん（音がすっと沈む）', effect: '減速' },
  slow: { sound: '静かな間奏・Cメロ', effect: 'スロー（先まで見える）' },
  layer2: { sound: '歌とドラムが重なるサビ', effect: '2つの速さで落ちてくる（歌は遅く、ドラムは速く）' },
  lightning: { sound: 'ドーン！（大きな一撃）', effect: '稲妻の飾りライン' },
  beam: { sound: 'ジャン！（キメ）', effect: '光の柱の飾りライン' },
  firework: { sound: 'サビの頭', effect: '花火のように広がる飾りライン' },
  suck: { sound: 'しゅわわわ…（盛り上がり）', effect: '両端から吸い込まれる飾りライン' },
  rain: { sound: 'ラスサビ', effect: '光の雨' },
  ribbon: { sound: 'ノーツの少ない所のメロディ', effect: 'メロディに沿って流れるリボン' },
  mirror: { sound: '伸ばす音（サビ）', effect: 'ロングの鏡写しの光' },
  converge: { sound: '曲の終わり', effect: '両端から中央へ集まる光' },
};

export function addGimmicks(chart, G, ctx) {
  const { gimmick, diffKey, R, slots, pitchToX, tm } = ctx;
  const events = ctx.events || G.events || [];
  chart.effects = [];
  if (!gimmick) return;
  const low = diffKey === 'easy' || diffKey === 'normal';
  const top = diffKey === 'master' || diffKey === 'append';
  const speedOn = gimmick >= (low ? 2 : 1);
  const secs = chart.sections;
  const B = (t) => tm.timeToBeat(t);
  const T = (b) => tm.beatToTime(b);
  const lastNoteT = Math.max(0, ...chart.notes.map((n) => n.t), ...chart.slides.map((s) => s.pts[s.pts.length - 1].t));
  const firstNoteT = Math.min(chart.duration, ...chart.notes.map((n) => n.t), ...chart.slides.map((s) => s.pts[0].t));
  const lastBeat = B(lastNoteT);
  const endBeat = B(chart.duration) + 1;
  const n = Math.ceil(endBeat * RES) + RES;
  const scale = new Float32Array(n).fill(1);
  const taken = new Uint8Array(n);
  const idx = (b) => Math.max(0, Math.min(n, Math.round(b * RES)));
  const free = (b0, b1) => { for (let i = idx(b0); i < idx(b1); i++) if (taken[i]) return false; return b1 > b0; };
  const take = (b0, b1) => { for (let i = idx(b0); i < idx(b1); i++) taken[i] = 1; };
  const fill = (b0, b1, v) => { for (let i = idx(b0); i < idx(b1); i++) scale[i] = v; };
  const ramp = (b0, b1, v0, v1) => {
    const i0 = idx(b0), i1 = idx(b1);
    for (let i = i0; i < i1; i++) scale[i] = +(v0 + ((v1 - v0) * (i - i0)) / Math.max(1, i1 - i0)).toFixed(3);
  };
  const objTimes = [...chart.notes.map((x) => x.t), ...chart.slides.map((s) => s.pts[0].t)].sort((a, b) => a - b);
  const hasNoteIn = (t0, t1) => {
    let lo = 0, hi = objTimes.length;
    while (lo < hi) { const m = (lo + hi) >> 1; if (objTimes[m] <= t0 + 1e-3) lo = m + 1; else hi = m; }
    return lo < objTimes.length && objTimes[lo] < t1 - 1e-3;
  };
  const fx = chart.effects;
  const note = (type, t0, t1 = t0) => {
    const info = GIMMICK_INFO[type];
    fx.push({ type, t0, t1: Math.max(t0, t1), t: t0, label: info.effect, sound: info.sound });
  };
  const secAt = (t) => secs.find((s) => t >= s.t0 && t < s.t1);
  const isLastChorus = (s) => !!G.structure.sections.find((x) => Math.abs(x.t0 - s.t0) < 1e-3)?.last;
  const k = low ? 0.6 : 1; // 下の難易度は控えめに

  if (speedOn) {
    // (1) 無音（ブレイク）：止まる。ノーツがある時はゆっくり
    const silences = events.filter((e) => e.type === 'silence').map((e) => ({ t0: e.t0, t1: e.t1 }));
    for (const b of G.structure.breaks) if (!silences.some((s) => s.t0 < b.t1 && s.t1 > b.t0)) silences.push(b);
    for (const s of silences) {
      const b0 = B(s.t0), b1 = B(s.t1);
      if (b1 - b0 < 0.75 || s.t0 < firstNoteT || !free(b0, b1)) continue;
      fill(b0, b1, hasNoteIn(s.t0, s.t1) ? 0.4 : 0.04);
      take(b0, b1);
      note('stop', s.t0, s.t1);
    }
    // (2) サビの頭：直前の1拍でぐっと遅く → 頭で一気に（下の難易度は「ふつう」以上）
    const heads = secs.filter((s, i) => s.kind === 'chorus' && i > 0).map((s) => s.t0);
    for (const e of events) if (e.type === 'impact' && !heads.some((h) => Math.abs(h - e.t0) < 4 * tm.beatLen(e.t0))) heads.push(e.t0);
    const brakes = [];
    if (!low || gimmick >= 2) {
      const chorusHeads = new Set(secs.filter((x) => x.kind === 'chorus').map((x) => Math.round(B(x.t0))));
      const lastHead = Math.round(B((secs.filter((x) => x.kind === 'chorus' && isLastChorus(x))[0] || {}).t0 ?? -99));
      let turn = Math.floor(R() * 3);
      for (const h of heads.sort((a, b) => a - b)) {
        const bh = Math.round(B(h));
        if (bh - 2 < B(firstNoteT) || brakes.some((b) => Math.abs(b - bh) < 8)) continue;
        // 3種類を順番に使い分ける。ラスサビは「止まって一気に」を優先
        const emptyBefore = !hasNoteIn(T(bh - 1), T(bh) - 1e-3);
        let kind = ['brake', 'zoom', 'freeze'][turn % 3];
        if (bh === lastHead && emptyBefore) kind = 'freeze';
        if (kind === 'freeze' && !emptyBefore) kind = 'brake';
        if (!chorusHeads.has(bh) && kind === 'zoom') kind = 'brake';
        if (kind === 'zoom') {
          if (!free(bh - 2, bh + 0.5)) continue;
          ramp(bh - 2, bh, 1, 1 + 0.9 * k);
          fill(bh, bh + 0.5, 1 - 0.3 * k);
          take(bh - 2, bh + 0.5);
          note('zoom', T(bh - 2), T(bh + 0.5));
        } else if (kind === 'freeze') {
          if (!free(bh - 1, bh + 0.5)) continue;
          fill(bh - 1, bh - 0.25, 0.03);
          fill(bh - 0.25, bh, 1 + 1.2 * k);
          fill(bh, bh + 0.5, 1 + 0.5 * k);
          take(bh - 1, bh + 0.5);
          note('freeze', T(bh - 1), T(bh + 0.5));
        } else {
          if (!free(bh - 1, bh + 0.5)) continue;
          ramp(bh - 1, bh, 1, 1 - 0.7 * k);
          fill(bh, bh + 0.5, 1 + 0.8 * k);
          take(bh - 1, bh + 0.5);
          note('brake', T(bh - 1), T(bh + 0.5));
        }
        brakes.push(bh);
        turn++;
      }
    }
    // (3) しゅわわわ（ライザー）：音が盛り上がるのに合わせて加速
    for (const e of events.filter((x) => x.type === 'riser')) {
      let b1 = Math.round(B(e.t1));
      if (brakes.some((b) => Math.abs(b - b1) <= 1)) b1 = brakes.find((b) => Math.abs(b - b1) <= 1) - 1;
      const b0 = Math.max(Math.ceil(B(e.t0)), b1 - 8);
      if (b1 - b0 < 2 || !free(b0, b1)) continue;
      ramp(b0, b1, 1, 1 + 0.7 * k);
      take(b0, b1);
      note('accel', T(b0), T(b1));
    }
    // (4) ひゅーん（フォール）：沈むのに合わせて減速
    for (const e of events.filter((x) => x.type === 'fall')) {
      const b0 = Math.round(B(e.t0) * 2) / 2, b1 = Math.round(B(e.t1) * 2) / 2;
      if (b1 - b0 < 1 || !free(b0, b1)) continue;
      ramp(b0, b1, 1, 1 - 0.5 * k);
      take(b0, b1);
      note('fall', T(b0), T(b1));
    }
    if (gimmick >= 2 && !low) {
      // (5) キメの連続：1つ前の4分の1拍で止まり、直前で追いつく（カクッ、カクッ）
      const chords = new Map();
      for (const nt of chart.notes) if (nt.why === 'stab' || nt.why === 'layer') { const key = nt.beat.toFixed(3); chords.set(key, (chords.get(key) || 0) + 1); }
      const stabBeats = [...chords.entries()].filter(([, c]) => c >= 2).map(([b]) => +b).sort((a, b) => a - b);
      let cnt = 0;
      for (let i = 0; i < stabBeats.length; i++) {
        const bs = stabBeats[i];
        const inRun = (i > 0 && bs - stabBeats[i - 1] <= 2) || (i + 1 < stabBeats.length && stabBeats[i + 1] - bs <= 2);
        if (!inRun && gimmick < 3) continue;
        if (!free(bs - 0.5, bs) || hasNoteIn(T(bs - 0.5), T(bs) - 1e-3)) continue;
        fill(bs - 0.5, bs - 0.25, 0.12);
        fill(bs - 0.25, bs, 1.88);
        take(bs - 0.5, bs);
        if (cnt++ % 4 === 0) note('stutter', T(bs - 0.5), T(bs));
      }
      // (6) タタタタッ（刻み）：ワープ。1/8拍ごとに止まる・飛ぶ
      if (top) {
        for (const e of events.filter((x) => x.type === 'chop')) {
          const b0 = Math.round(B(e.t0) * 4) / 4, b1 = Math.round(B(e.t1) * 4) / 4;
          if (b1 - b0 < 0.75 || !free(b0, b1)) continue;
          for (let b = b0, j = 0; b < b1 - 1e-6; b += 0.125, j++) fill(b, b + 0.125, j % 2 ? 1.85 : 0.15);
          take(b0, b1);
          note('warp', T(b0), T(b1));
        }
      }
      // (7) ゆらゆら（ビブラート）：ゆらぐスクロール
      for (const sl of chart.slides) {
        if (sl.why !== 'vibrato') continue;
        const b0 = sl.pts[0].beat, b1 = sl.pts[sl.pts.length - 1].beat;
        if (!free(b0, b1)) continue;
        for (let i = idx(b0); i < idx(b1); i++) scale[i] = +(1 + 0.35 * Math.sin(((i - idx(b0)) / RES) * Math.PI * 2)).toFixed(3);
        take(b0, b1);
        note('wave', sl.pts[0].t, sl.pts[sl.pts.length - 1].t);
      }
    }
    // (8) サビ：キックが四つ打ちなら拍に合わせて脈打つ、そうでなければスネアの前で詰まる
    for (const s of secs) {
      if (s.kind !== 'chorus') continue;
      const last = isLastChorus(s);
      if (!(gimmick >= 3 || (gimmick >= 2 && last)) || (low && gimmick < 3)) continue;
      const b0 = Math.round(B(s.t0)), b1 = Math.round(B(s.t1));
      const beatSlots = slots.filter((x) => x.frac === 0 && x.t >= s.t0 && x.t < s.t1);
      const four = beatSlots.filter((x) => x.kick > 0.6).length >= 0.6 * beatSlots.length;
      let used = 0;
      for (let b = b0 + 1; b < b1; b++) {
        if (!free(b, b + 1)) continue;
        if (four) { fill(b, b + 0.5, 1 + 0.45 * k); fill(b + 0.5, b + 1, 1 - 0.45 * k); }
        else {
          // 次の拍がスネア（2拍目・4拍目）なら、その直前で詰まってから飛び込む
          const pos = (((b + 1 - tm.L) % 4) + 4) % 4;
          if (pos === 1 || pos === 3) { fill(b + 0.5, b + 0.75, 1 - 0.45 * k); fill(b + 0.75, b + 1, 1 + 0.45 * k); }
        }
        take(b, b + 1);
        used++;
      }
      if (used) note(four ? 'bounce' : 'backbeat', s.t0, s.t1);
    }
    // (9) 間奏・Cメロはゆっくり（先まで見える）
    if (gimmick >= 2) {
      for (const s of secs) {
        if (s.kind !== 'inter' && s.kind !== 'bridge') continue;
        const b0 = B(s.t0), b1 = B(s.t1);
        let any = false;
        for (let b = Math.ceil(b0); b < Math.floor(b1); b++) if (free(b, b + 1)) { fill(b, b + 1, 0.72); take(b, b + 1); any = true; }
        if (any) note('slow', s.t0, s.t1);
      }
    }
    // 最後のノーツのあとは余韻
    fill(lastBeat + 0.5, endBeat + 1, 0.3);
  }
  // 速度表 → 変化点
  const toChanges = (arr) => {
    const out = [{ beat: 0, timeScale: +arr[0].toFixed(3) }];
    for (let i = 1; i < n; i++) if (Math.abs(arr[i] - arr[i - 1]) > 1e-4) out.push({ beat: i / RES, timeScale: +arr[i].toFixed(3) });
    return out;
  };
  chart.groups[0].changes = toChanges(scale);

  // (10) 2つの速さ（全開・MASTER/APPEND）：サビで歌のノーツだけ遅く落ちてくる
  let layerGroup = -1;
  if (speedOn && gimmick >= 3 && top) {
    const s2 = Float32Array.from(scale);
    let any = false;
    for (const s of secs) {
      if (s.kind !== 'chorus') continue;
      const ns = chart.notes.filter((x) => x.t >= s.t0 && x.t < s.t1 && (x.why === 'vocal' || x.why === 'fastVocal') && !x.crit);
      if (ns.length < 8) continue;
      // 見え始め（2拍前）から遅くして、届く時刻は同じ
      for (let i = idx(B(s.t0) - 2); i < idx(B(s.t1)); i++) s2[i] = scale[i] * 0.62;
      for (const x of ns) x._layer = true;
      any = true;
      note('layer2', s.t0, s.t1);
    }
    if (any) {
      layerGroup = chart.groups.length;
      chart.groups.push({ changes: toChanges(s2) });
      for (const x of chart.notes) if (x._layer) { x.group = layerGroup; delete x._layer; }
    }
  }

  // ---- 飾りライン ----
  const guides = [];
  const parallax = gimmick >= 2;
  let deco = 0;
  if (parallax) { deco = chart.groups.length; chart.groups.push({ changes: [{ beat: 0, timeScale: 0.72 }] }); }
  const g = (color, fade, group, pts) => guides.push({ type: 'guide', color, fade, group, pts });
  const P = (beat, x, w = 1, ease = 'linear') => ({ beat, t: T(beat), x: Math.round(x - w / 2) + w / 2, w, ease });
  const colorOf = (kind) => (SECTION_STYLE[kind] || SECTION_STYLE.verse).guide;
  const used = new Set();
  const once = (type, t0, t1) => { const key = type + Math.round(t0); if (!used.has(key)) { used.add(key); note(type, t0, t1); } };

  // (a) サビのロングの鏡写しの光
  let mirrors = 0;
  for (const sl of chart.slides) {
    const sec = secAt(sl.pts[0].t);
    if (!sec || !['chorus', 'pre', 'bridge'].includes(sec.kind)) continue;
    const t0 = sl.pts[0].t, t1 = sl.pts[sl.pts.length - 1].t;
    const busy = chart.slides.some((o) => o !== sl && o.pts[0].t < t1 && o.pts[o.pts.length - 1].t > t0);
    if (busy || R() > 0.6) continue;
    g(sl.crit ? 'yellow' : colorOf(sec.kind), 'out', 0, sl.pts.map((p) => ({ beat: p.beat, t: p.t, x: 12 - p.x, w: p.w, ease: p.ease })));
    if (mirrors++ === 0) note('mirror', t0, t1);
  }
  // (b) ノーツの少ない区間に、旋律に沿って流れるリボン
  for (const s of secs) {
    if (!['intro', 'inter', 'outro', 'bridge'].includes(s.kind)) continue;
    const b0 = Math.ceil(B(s.t0) * 2) / 2, b1 = Math.floor(B(Math.min(s.t1, lastNoteT + 4)) * 2) / 2;
    let run = [];
    const flush = () => {
      if (run.length >= 4) { g('cyan', 'in', 0, run); once('ribbon', run[0].t, run[run.length - 1].t); }
      run = [];
    };
    for (let b = b0; b <= b1; b += 0.5) {
      const si = slotNear(slots, T(b));
      const p = si ? si.pitch : NaN;
      if (Number.isNaN(p)) { flush(); continue; }
      run.push(P(b, pitchToX(p), 1));
    }
    flush();
  }
  // (c) サビの頭：中央から広がる花火
  for (const s of secs) {
    if (s.kind !== 'chorus') continue;
    const b0 = Math.round(B(s.t0));
    if (b0 - 2 < 0) continue;
    for (const x of [0.5, 2.5, 4.5, 7.5, 9.5, 11.5]) g('yellow', 'in', deco, [P(b0 - 2, 6, 1, 'out'), P(b0, x, 1)]);
    once('firework', s.t0, s.t0);
    // 端で拍を刻むレール
    if (gimmick >= 2) {
      const b1 = Math.round(B(s.t1)), left = [], right = [];
      for (let b = b0; b <= b1; b += 0.5) {
        const kk = Math.round((b - b0) * 2) % 2;
        left.push(P(b, kk ? 1.5 : 0.5, 1));
        right.push(P(b, kk ? 10.5 : 11.5, 1));
      }
      g(colorOf('chorus'), 'none', deco, left);
      g(colorOf('chorus'), 'none', deco, right);
    }
  }
  if (gimmick >= 2) {
    // (d) ドーン！：稲妻がノーツに落ちる
    let bolts = 0;
    for (const nt of chart.notes) {
      if (!(nt.why === 'impact' || nt.wide) || bolts >= 24) continue;
      const bh = nt.beat;
      if (bh < 2.5) continue;
      const pts = [];
      for (let j = 0; j <= 8; j++) {
        const b = bh - 2 + j * 0.25;
        const xx = j === 8 ? nt.x : 6 + (j % 2 ? 1 : -1) * (2.5 - j * 0.25) + (R() - 0.5);
        pts.push(P(b, Math.max(0.5, Math.min(11.5, xx)), 1));
      }
      g('yellow', 'in', 0, pts);
      bolts++;
      once('lightning', T(bh - 2), nt.t);
    }
    // (e) ジャン！：キメの位置に光の柱
    let beams = 0;
    for (const nt of chart.notes) {
      if (!(nt.why === 'stab' || nt.why === 'layer') || beams >= 60) continue;
      g(nt.crit ? 'yellow' : 'cyan', 'in', 0, [P(nt.beat - 1, nt.x, nt.w), P(nt.beat, nt.x, nt.w)]);
      beams++;
      once('beam', nt.t, nt.t);
    }
    // (f) しゅわわわ：両端から吸い込まれる光
    for (const e of events.filter((x) => x.type === 'riser')) {
      const b1 = Math.round(B(e.t1)), b0 = Math.max(Math.ceil(B(e.t0)), b1 - 8);
      if (b1 - b0 < 2) continue;
      for (const [x0, x1] of [[0.5, 5.5], [11.5, 6.5], [1.5, 4.5], [10.5, 7.5]]) g('purple', 'in', deco, [P(b0, x0, 1, 'in'), P(b1, x1, 1)]);
      once('suck', T(b0), T(b1));
    }
  }
  // (g) 光の雨（全開のみ）：ラスサビと間奏
  if (gimmick >= 3) {
    for (const s of secs) {
      if (!((s.kind === 'chorus' && isLastChorus(s)) || s.kind === 'inter')) continue;
      for (let b = Math.ceil(B(s.t0)); b < Math.floor(B(s.t1)); b++) {
        for (let kk = 0; kk < 2; kk++) {
          const x = Math.floor(R() * 12) + 0.5;
          const off = kk * 0.5 + R() * 0.25;
          g(R() < 0.5 ? 'blue' : 'cyan', 'out', deco, [P(b + off, x, 1), P(b + off + 0.5, x, 1)]);
        }
      }
      once('rain', s.t0, s.t1);
    }
  }
  // (h) エンディング：両端から中央へ収束
  if (lastNoteT > 0) {
    const b = lastBeat;
    for (const [x0, x1] of [[0.5, 5.5], [11.5, 6.5], [3.5, 5.5], [8.5, 6.5]]) g('purple', 'out', 0, [P(b, x0, 1, 'out'), P(b + 4, x1, 1)]);
    note('converge', lastNoteT, T(b + 4));
  }
  chart.guides = guides.slice(0, 1400);
  fx.sort((a, b) => a.t0 - b.t0);
}

function slotNear(slots, t) {
  let lo = 0, hi = slots.length - 1;
  if (hi < 0) return null;
  while (hi - lo > 1) { const m = (lo + hi) >> 1; if (slots[m].t <= t) lo = m; else hi = m; }
  return Math.abs(slots[lo].t - t) < Math.abs(slots[hi].t - t) ? slots[lo] : slots[hi];
}
