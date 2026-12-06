// 譜面の自動生成。音の特徴（スロット）→ ノーツを選ぶ → ロング → 同時押し → 配置 → 種類 → ギミック
import { DIFFS } from './difficulty.js';
import { TimeMap, rng, hashSeed } from './model.js';
import { addGimmicks } from './gimmick.js';
import { estimateLevel } from './level.js';

const clamp = (v, a, b) => (v < a ? a : v > b ? b : v);
const LEVEL_BONUS = [0.32, 0.22, 0.08, 0, 0];

export function generateChart(G, opts = {}) {
  const diffKey = opts.difficulty || 'master';
  const D = DIFFS[diffKey];
  const gimmick = opts.gimmick ?? 2;
  const seed = opts.seed ?? 1;
  const R = rng(hashSeed('otofumi', seed, diffKey));
  const tm = new TimeMap(G.beats, G.downbeat);
  const secs = G.structure.sections;
  const W = D.width;
  const slots = G.slots.filter((s) => s.t >= 0.05 && s.t <= G.last + 0.3);
  const N = slots.length;
  const secKind = (s) => secs[s.sec]?.kind || 'verse';
  const secI = (s) => secs[s.sec]?.intensity ?? 0.5;
  const beatLen = (t) => tm.beatLen(t);

  // ---- 旋律の高さ → 横位置 ----
  const ps = slots.filter((s) => !Number.isNaN(s.pitch)).map((s) => s.pitch).sort((a, b) => a - b);
  const pLo = ps.length ? ps[Math.floor(ps.length * 0.1)] : 60, pHi = ps.length ? ps[Math.floor(ps.length * 0.9)] : 72;
  const pitchToX = (p) => 2 + 8 * clamp((p - pLo) / Math.max(5, pHi - pLo), 0, 1);
  const slotTimes = slots.map((s) => s.t);
  const slotAt = (t) => {
    let lo = 0, hi = N - 1;
    while (hi - lo > 1) { const m = (lo + hi) >> 1; if (slotTimes[m] <= t) lo = m; else hi = m; }
    return Math.abs(slotTimes[lo] - t) <= Math.abs(slotTimes[hi] - t) ? lo : hi;
  };
  const pitchAt = (t) => {
    const i = slotAt(t);
    for (let d = 0; d < 3; d++) {
      for (const j of [i - d, i + d]) if (j >= 0 && j < N && !Number.isNaN(slots[j].pitch)) return slots[j].pitch;
    }
    return NaN;
  };

  // ---- 1. 小節ごとに「何に合わせるか」 ----
  const barInfo = new Map();
  for (const s of slots) {
    let b = barInfo.get(s.bar);
    if (!b) { b = { n: 0, voiced: 0, drum: 0 }; barInfo.set(s.bar, b); }
    b.n++;
    if (s.mel > 0 || !Number.isNaN(s.pitch)) b.voiced++;
    b.drum += s.kick + s.snare;
  }
  const focusOf = (s) => {
    const k = secKind(s);
    if (k === 'chorus') return 'mix';
    if (k === 'intro' || k === 'inter' || k === 'outro') return 'drum';
    const b = barInfo.get(s.bar);
    return b && b.voiced / b.n > 0.45 ? 'vocal' : 'drum';
  };

  // ---- 2. スロットの点数 ----
  for (const s of slots) {
    const f = focusOf(s);
    let sc;
    if (f === 'vocal') sc = 1.0 * s.mel + 0.35 * s.harm + 0.35 * s.kick + 0.3 * s.snare + 0.08 * s.hat;
    else if (f === 'drum') sc = 0.85 * s.kick + 0.85 * s.snare + 0.28 * s.hat + 0.35 * s.harm + 0.3 * s.mel;
    else sc = 0.7 * s.kick + 0.7 * s.snare + 0.22 * s.hat + 0.4 * s.harm + 0.6 * s.mel;
    sc = sc * 0.75 + 0.45 * s.crash + 0.2 * s.boom + LEVEL_BONUS[s.level];
    if (s.onset < 0.12 && s.mel === 0) sc *= 0.3;
    s.focus = f;
    s.score = sc;
  }

  // ---- 3. ノーツを置く位置を選ぶ（区間ごとの目標密度まで、強い音から順に） ----
  const chosen = new Set();
  const chosenTimes = [];
  const gapOk = (t) => {
    const g = Math.max(D.minGapSec, D.minGapBeat * beatLen(t)) - 1e-4;
    let lo = 0, hi = chosenTimes.length;
    while (lo < hi) { const m = (lo + hi) >> 1; if (chosenTimes[m] < t) lo = m + 1; else hi = m; }
    if (lo < chosenTimes.length && chosenTimes[lo] - t < g) return false;
    if (lo > 0 && t - chosenTimes[lo - 1] < g) return false;
    return true;
  };
  const addChosen = (i) => {
    if (chosen.has(i)) return;
    chosen.add(i);
    const t = slots[i].t;
    let lo = 0, hi = chosenTimes.length;
    while (lo < hi) { const m = (lo + hi) >> 1; if (chosenTimes[m] < t) lo = m + 1; else hi = m; }
    chosenTimes.splice(lo, 0, t);
  };
  const removeChosen = (i) => {
    if (!chosen.delete(i)) return;
    const k = chosenTimes.indexOf(slots[i].t);
    if (k >= 0) chosenTimes.splice(k, 1);
  };
  for (let k = 0; k < secs.length; k++) {
    const sec = secs[k];
    const idx = [];
    for (let i = 0; i < N; i++) {
      const s = slots[i];
      if (s.sec !== k || s.level > D.maxLevel) continue;
      if (s.score < D.floor) continue;
      if (D.run16Score && s.level >= 3 && s.score < D.run16Score) continue;
      idx.push(i);
    }
    const t0 = Math.max(sec.t0, G.first), t1 = Math.min(sec.t1, G.last + 0.3);
    const dur = Math.max(0, t1 - t0);
    const kindMul = sec.kind === 'chorus' ? 1.08 : sec.kind === 'intro' || sec.kind === 'outro' ? 0.75 : 1;
    const budget = Math.round(D.nps * (0.4 + 0.6 * sec.intensity) * kindMul * dur);
    idx.sort((a, b) => slots[b].score - slots[a].score);
    let n = 0;
    for (const i of idx) {
      if (n >= budget) break;
      if (!gapOk(slots[i].t)) continue;
      addChosen(i);
      n++;
    }
  }
  // 連打が長すぎるところを間引く（下の難易度）
  const order = () => [...chosen].sort((a, b) => a - b);
  if (D.maxRun < 999) {
    let run = [];
    const flush = () => {
      if (run.length > D.maxRun) {
        // 弱いものから、連打が上限以下になるまで抜く（ただし両端は残す）
        const inner = run.slice(1, -1).sort((a, b) => slots[a].score - slots[b].score);
        let len = run.length;
        for (const i of inner) {
          if (len <= D.maxRun) break;
          removeChosen(i);
          len--;
        }
      }
      run = [];
    };
    const ord = order();
    for (let j = 0; j < ord.length; j++) {
      const i = ord[j];
      if (run.length && slots[i].t - slots[run[run.length - 1]].t > 0.3 * beatLen(slots[i].t) + 1e-3) flush();
      run.push(i);
    }
    flush();
  }

  // ---- 4. ロングノーツ（伸ばす音） ----
  const holds = [];
  const melNotes = [...(G.notes || [])].sort((a, b) => a.t0 - b.t0);
  let lastHoldEnd = -1;
  for (const m of melNotes) {
    const bl = beatLen(m.t0);
    const durB = (m.t1 - m.t0) / bl;
    if (durB < D.holdMin || m.strength < 0.45) continue;
    const i = slotAt(m.t0);
    const s = slots[i];
    if (!s || Math.abs(s.t - m.t0) > 0.07 || s.level > D.maxLevel) continue;
    if (secKind(s) === 'intro' || secKind(s) === 'outro') { if (s.focus !== 'vocal') continue; }
    if (s.t < lastHoldEnd + ({ easy: 2, normal: 1.5, hard: 1.5 }[diffKey] || 1) * bl) continue;
    let end = tm.snap(Math.min(m.t1, s.t + D.holdMax * bl), D.holdQuant);
    if (end.t - s.t < D.holdMin * bl * 0.75) continue;
    if (end.t > G.last + 0.5) continue;
    holds.push({ slot: i, t0: s.t, t1: end.t, endBeat: end.beat, midi: m.midi });
    lastHoldEnd = end.t;
  }
  // 最後の音が長く伸びるなら、締めのロング
  {
    const lastSlotIdx = order().pop();
    if (lastSlotIdx !== undefined) {
      const s = slots[lastSlotIdx];
      const bl = beatLen(s.t);
      const tail = G.last - s.t;
      if (tail > 2 * bl && !holds.some((h) => h.slot === lastSlotIdx)) {
        const end = tm.snap(Math.min(G.last, s.t + 4 * bl), Math.min(2, D.holdQuant));
        if (end.t - s.t >= 1.5 * bl) holds.push({ slot: lastSlotIdx, t0: s.t, t1: end.t, endBeat: end.beat, midi: s.pitch, final: true });
      }
    }
  }
  holds.sort((a, b) => a.t0 - b.t0);
  for (const h of holds) {
    addChosen(h.slot);
    const bl = beatLen(h.t0);
    for (const i of order()) {
      const s = slots[i];
      if (i === h.slot) continue;
      if (s.t <= h.t0 - 1e-6) continue;
      if (D.tapsDuringHold === 'none') {
        if (s.t < h.t1 + Math.max(D.minGapSec, 0.5 * bl)) removeChosen(i);
      } else if (D.tapsDuringHold === 'beats') {
        if (s.t < h.t1 - 1e-6 && (s.level > 1 || s.score < 0.45)) removeChosen(i);
        else if (Math.abs(s.t - h.t1) < D.minGapSec) removeChosen(i);
      }
    }
  }
  const holdAt = (t) => holds.find((h) => t > h.t0 + 1e-6 && t < h.t1 - 1e-6);
  const holdBySlot = new Map(holds.map((h) => [h.slot, h]));

  // ---- 5. 同時押し ----
  const chord = new Set();
  if (D.chordRate > 0) {
    const cands = order().filter((i) => !holdBySlot.has(i) && !holdAt(slots[i].t) && !holds.some((h) => Math.abs(h.t1 - slots[i].t) < 1e-3));
    const acc = (s) => 0.9 * s.crash + 0.5 * s.boom + 0.6 * s.kick + 0.3 * s.snare + 0.5 * LEVEL_BONUS[s.level] + 0.3 * secI(s);
    cands.sort((a, b) => acc(slots[b]) - acc(slots[a]));
    const want = Math.round(D.chordRate * chosen.size);
    const gapB = diffKey === 'normal' ? 2 : 1;
    const picked = [];
    for (const i of cands) {
      if (picked.length >= want) break;
      const s = slots[i];
      if (secI(s) < 0.45 || s.level > 2) continue;
      if (picked.some((j) => Math.abs(slots[j].t - s.t) < gapB * beatLen(s.t) - 1e-3)) continue;
      picked.push(i);
    }
    for (const i of picked) chord.add(i);
  }

  // ---- 6. 配置 ----
  const notes = [];   // タップ
  const slides = [];  // ロング
  const snapX = (x, w = W) => clamp(Math.round(x - w / 2), 0, 12 - w) + w / 2;
  const reach = 6.5 - W / 2; // 片手の可動範囲の幅
  const xOf = (hand, r) => (hand === 0 ? W / 2 + r * reach : 12 - W / 2 - r * reach);
  const zone = (x, hand, w = W) => (hand === 0 ? clamp(x, w / 2, 6.5) : clamp(x, 5.5, 12 - w / 2));
  const pos = [xOf(0, 0.4), xOf(1, 0.4)];
  const lastT = [-10, -10];
  let lastHand = 1, lastAnyT = -10;
  const activeHolds = []; // {hand, t0, t1, pts}
  const holdXAt = (hd, t) => {
    const p = hd.pts;
    for (let k = 0; k + 1 < p.length; k++) {
      if (t >= p[k].t && t <= p[k + 1].t) {
        const u = (t - p[k].t) / Math.max(1e-6, p[k + 1].t - p[k].t);
        const e = p[k].ease === 'in' ? u * u : p[k].ease === 'out' ? 1 - (1 - u) * (1 - u) : u;
        return p[k].x + (p[k + 1].x - p[k].x) * e;
      }
    }
    return p[p.length - 1].x;
  };
  const busyAt = (t) => activeHolds.find((h) => t > h.t0 + 1e-6 && t < h.t1 + 1e-6);
  const keepAway = (x, hand, busy, t) => {
    if (!busy) return x;
    const bx = holdXAt(busy, t), bw = busy.w;
    const need = (bw + W) / 2;
    if (hand === 0) return Math.min(x, bx - need);
    return Math.max(x, bx + need);
  };

  // フレーズ（2小節）ごとに模様を決める
  const objs = order().map((i) => ({ i, s: slots[i], t: slots[i].t }));
  const phraseOf = (s) => (s.bar < 0 ? -1 : Math.floor(s.bar / 2));
  const phrases = new Map();
  for (const o of objs) {
    const p = phraseOf(o.s);
    if (!phrases.has(p)) phrases.set(p, []);
    phrases.get(p).push(o);
  }
  const MOTIFS = ['contour', 'mirror', 'stream', 'zigzag', 'pendulum', 'wave'];
  const R_SEQS = [[0, 0.45, 0.9, 0.45], [0.9, 0.45, 0, 0.45], [0, 0.9], [0.3, 0.3, 0.9, 0], [0.6, 0.2, 0.6, 1]];
  const pickMotif = (list) => {
    const beats = 8;
    const dens = list.length / beats;
    const s = list[0].s;
    const vocal = s.focus === 'vocal';
    const w = {};
    if (dens < 0.6) Object.assign(w, { contour: vocal ? 5 : 2, pendulum: 2, wave: 2, mirror: 1 });
    else if (dens < 1.6) Object.assign(w, { contour: vocal ? 4 : 1, mirror: 3, wave: 2.5, zigzag: 1.5, pendulum: 1 });
    else Object.assign(w, { stream: 4, zigzag: 2.5, mirror: 1.5, wave: 1 });
    let tot = 0;
    for (const k of MOTIFS) tot += w[k] || 0;
    let r = R() * tot;
    for (const k of MOTIFS) { r -= w[k] || 0; if (r <= 0) return k; }
    return 'mirror';
  };
  let prevPhrase = null; // {sig, placements}
  const sigOf = (list) => {
    const p0 = list[0].s.bar < 0 ? 0 : Math.floor(list[0].s.bar / 2) * 2;
    return list.map((o) => `${(o.s.bar - p0) * 4 + o.s.pos}:${Math.round(o.s.frac * 12)}:${chord.has(o.i) ? 'c' : holdBySlot.has(o.i) ? 'h' : 't'}`).join(',');
  };

  const placeTap = (o, motif, st) => {
    const t = o.t, s = o.s;
    const busy = busyAt(t);
    let hand;
    let x;
    const fast = t - lastAnyT < Math.max(0.27, 0.55 * beatLen(t));
    if (motif === 'contour' || motif === 'wave') {
      if (motif === 'contour') {
        const p = Number.isNaN(s.pitch) ? pitchAt(t) : s.pitch;
        x = Number.isNaN(p) ? pos[lastHand] + (R() - 0.5) * 2 : pitchToX(p);
      } else {
        const u = ((s.bar - st.bar0) * 4 + s.pos + s.frac) / 8;
        x = 6 + st.waveAmp * Math.sin(2 * Math.PI * (u * st.waveFreq + st.wavePhase));
      }
      hand = x < 6 ? 0 : 1;
      if (fast && hand === lastHand) hand = 1 - lastHand;
    } else {
      hand = fast || motif !== 'pendulum' ? 1 - lastHand : st.cnt % 2;
      const c = st.handCnt[hand]++;
      let r;
      if (motif === 'mirror') r = st.seq[c % st.seq.length];
      else if (motif === 'stream') { const pp = [0, 0.33, 0.67, 1, 0.67, 0.33]; r = pp[(c + st.off) % pp.length]; }
      else if (motif === 'zigzag') r = Math.floor((st.cnt) / 2) % 2 ? 0.1 : 0.85;
      else r = 0.1 + 0.25 * R();
      x = xOf(hand, r);
    }
    if (busy) hand = 1 - busy.hand;
    x = zone(x, hand);
    x = keepAway(x, hand, busy, t);
    // 同じ手で同じ場所を速く連打しない
    if (t - lastT[hand] < 0.3 && Math.abs(x - pos[hand]) < 0.9 && motif !== 'stream') {
      x += (x < 6 ? 1 : -1) * 1.5 * (R() < 0.5 ? 1 : -1);
      x = keepAway(zone(x, hand), hand, busy, t);
    }
    x = snapX(x);
    st.cnt++;
    return { hand, x };
  };

  const commit = (hand, x, t) => {
    pos[hand] = x; lastT[hand] = t; lastHand = hand; lastAnyT = t;
  };

  const buildPath = (hand, x0, h, style, free) => {
    const bl = beatLen(h.t0);
    const pts = [{ t: h.t0, beat: tm.slotBeat(slots[h.slot].beat, slots[h.slot].frac), x: x0, kind: 'start', ease: 'linear' }];
    const z = (x) => (free ? clamp(x, W / 2, 12 - W / 2) : zone(x, hand));
    // 伸ばしている間に旋律が動くなら、それに沿う
    const inner = melNotes.filter((m) => m.t0 > h.t0 + 0.6 * bl && m.t0 < h.t1 - 0.4 * bl);
    let x = x0;
    const midi0 = Number.isNaN(h.midi) ? NaN : h.midi;
    if (inner.length && !Number.isNaN(midi0) && style !== 'straight') {
      let prevMidi = midi0;
      for (const m of inner) {
        const sn = tm.snap(m.t0, D.holdQuant);
        if (sn.t <= pts[pts.length - 1].t + 0.2 * bl || sn.t >= h.t1 - 0.2 * bl) continue;
        const nx = snapX(z(x + (m.midi - prevMidi) * 0.75));
        if (Math.abs(nx - x) < 0.99) continue;
        pts[pts.length - 1].ease = 'in';
        const onBeat = Math.abs(sn.beat - Math.round(sn.beat)) < 1e-6;
        pts.push({ t: sn.t, beat: sn.beat, x: nx, kind: D.ticks && onBeat ? 'tick' : 'hidden', ease: 'linear' });
        x = nx; prevMidi = m.midi;
      }
    }
    if (pts.length === 1) {
      const durB = (h.t1 - h.t0) / bl;
      const inward = hand === 0 ? 1 : -1;
      const toward = Math.abs(x0 - 6) > 2.5 ? inward : -inward;
      if (style === 'drift') {
        pts[0].ease = R() < 0.5 ? 'out' : 'in';
        x = snapX(z(x0 + toward * (1.5 + Math.floor(R() * 2))));
      } else if (style === 's') {
        const mid = tm.snap((h.t0 + h.t1) / 2, 2);
        if (mid.t > h.t0 + 0.4 * bl && mid.t < h.t1 - 0.4 * bl) {
          const mx = snapX(z(x0 + toward * 2));
          pts[0].ease = 'out';
          pts.push({ t: mid.t, beat: mid.beat, x: mx, kind: 'hidden', ease: 'in' });
          x = snapX(z(mx + toward * 1.5));
        }
      } else if (style === 'zigzag' && durB >= 2) {
        let k = 1, sgn = toward;
        const b0 = pts[0].beat;
        for (let b = Math.ceil(b0 + 0.999); b < pts[0].beat + durB - 0.4; b++, k++) {
          const tt = tm.beatToTime(b);
          const nx = snapX(z(x0 + sgn * 2));
          pts.push({ t: tt, beat: b, x: nx, kind: D.ticks ? 'tick' : 'hidden', ease: 'linear' });
          sgn = -sgn;
          x = nx;
        }
        x = snapX(z(x0 + sgn * 1));
      } else if (style === 'swing' && durB >= 2) {
        const mid = tm.snap((h.t0 + h.t1) / 2, 2);
        const edge = hand === 0 ? W / 2 : 12 - W / 2;
        const mx = snapX(free ? (x0 < 6 ? 12 - W / 2 : W / 2) : edge);
        pts[0].ease = 'in';
        pts.push({ t: mid.t, beat: mid.beat, x: mx, kind: 'hidden', ease: 'out' });
        x = x0;
      }
    }
    pts.push({ t: h.t1, beat: h.endBeat, x, kind: 'end', ease: 'linear' });
    return pts;
  };

  const placeSlide = (o, motif, st) => {
    const h = holdBySlot.get(o.i);
    const free = D.tapsDuringHold === 'none';
    const pl = placeTap(o, Number.isNaN(h.midi) ? motif : 'contour', st);
    const durB = (h.t1 - h.t0) / beatLen(h.t0);
    const kind = secKind(o.s);
    let style;
    if (diffKey === 'easy' || durB < 1.5) style = R() < 0.5 ? 'straight' : 'drift';
    else {
      const r = R();
      if (D.ticks && kind === 'chorus' && durB >= 2 && r < 0.3) style = 'zigzag';
      else if (durB >= 2 && r < 0.45) style = 'swing';
      else if (r < 0.75) style = 's';
      else style = 'drift';
      if (h.final) style = 'drift';
    }
    // 両手ロング（左右対称）にするか
    const busyDuring = order().some((i) => i !== o.i && slots[i].t > h.t0 + 1e-6 && slots[i].t < h.t1 + 1e-6);
    const twin = !h.final && !busyDuring && !busyAt(h.t0) && (kind === 'chorus' || kind === 'pre') && durB >= 2 && R() < D.twin && !chord.has(o.i);
    const hand = twin ? (pl.x < 6 ? 0 : 1) : pl.hand;
    let x0 = pl.x;
    if (twin) x0 = snapX(hand === 0 ? Math.min(x0, 6 - W / 2) : Math.max(x0, 6 + W / 2));
    const pts = buildPath(hand, x0, h, style, free && !twin);
    if (twin) for (const p of pts) p.x = snapX(hand === 0 ? Math.min(p.x, 6 - W / 2) : Math.max(p.x, 6 + W / 2));
    const sl = { type: 'slide', hand, w: W, pts, crit: false, slot: o.i, h };
    slides.push(sl);
    activeHolds.push({ hand, t0: h.t0, t1: h.t1, pts, w: W });
    commit(hand, pts[pts.length - 1].x, h.t0);
    lastT[hand] = h.t1;
    if (twin) {
      const mp = pts.map((p) => ({ ...p, x: 12 - p.x }));
      const sl2 = { type: 'slide', hand: 1 - hand, w: W, pts: mp, crit: false, slot: o.i, h, twinOf: sl };
      slides.push(sl2);
      activeHolds.push({ hand: 1 - hand, t0: h.t0, t1: h.t1, pts: mp, w: W });
      pos[1 - hand] = mp[mp.length - 1].x; lastT[1 - hand] = h.t1;
    }
  };

  const phraseKeys = [...phrases.keys()].sort((a, b) => a - b);
  for (const pk of phraseKeys) {
    const list = phrases.get(pk);
    const sig = sigOf(list);
    const hasHold = list.some((o) => holdBySlot.has(o.i));
    // 前のフレーズとリズムが同じなら、左右反転してくり返す（対称な美しさ）
    if (prevPhrase && prevPhrase.sig === sig && !hasHold && !prevPhrase.hasHold && prevPhrase.mirrorable && pk === prevPhrase.pk + 1 && list.every((o) => !busyAt(o.t))) {
      list.forEach((o, k) => {
        const src = prevPhrase.out[k];
        if (src.chord) {
          const xl = 12 - src.xs[1], xr = 12 - src.xs[0];
          notes.push({ type: 'tap', t: o.t, slot: o.i, hand: 0, x: xl, w: W, chord: true });
          notes.push({ type: 'tap', t: o.t, slot: o.i, hand: 1, x: xr, w: W, chord: true });
          commit(0, xl, o.t); commit(1, xr, o.t);
        } else {
          const hand = 1 - src.hand, x = 12 - src.xs[0];
          notes.push({ type: 'tap', t: o.t, slot: o.i, hand, x, w: W });
          commit(hand, x, o.t);
        }
      });
      prevPhrase = { ...prevPhrase, pk, mirrorable: false };
      continue;
    }
    const motif = pickMotif(list);
    const st = {
      cnt: 0, handCnt: [0, 0], seq: R_SEQS[Math.floor(R() * R_SEQS.length)], off: Math.floor(R() * 6),
      bar0: list[0].s.bar < 0 ? list[0].s.bar : Math.floor(list[0].s.bar / 2) * 2,
      waveAmp: 3 + R() * 1.5, waveFreq: R() < 0.5 ? 0.5 : 1, wavePhase: R(),
    };
    const out = [];
    for (const o of list) {
      if (holdBySlot.has(o.i)) {
        placeSlide(o, motif, st);
        out.push({ hold: true });
        continue;
      }
      if (chord.has(o.i) && !busyAt(o.t)) {
        const s = o.s;
        const r = s.crash > 0.5 ? 0 : s.kick + s.boom > 1.2 ? 0.35 : 0.75;
        const xl = snapX(xOf(0, r)), xr = snapX(xOf(1, r));
        notes.push({ type: 'tap', t: o.t, slot: o.i, hand: 0, x: xl, w: W, chord: true });
        notes.push({ type: 'tap', t: o.t, slot: o.i, hand: 1, x: xr, w: W, chord: true });
        commit(0, xl, o.t); commit(1, xr, o.t);
        out.push({ chord: true, xs: [xl, xr] });
        continue;
      }
      const pl = placeTap(o, motif, st);
      notes.push({ type: 'tap', t: o.t, slot: o.i, hand: pl.hand, x: pl.x, w: W });
      commit(pl.hand, pl.x, o.t);
      out.push({ hand: pl.hand, xs: [pl.x] });
    }
    prevPhrase = { pk, sig, out, hasHold, mirrorable: true };
  }

  // ---- 7. ノーツの種類（フリック・金・トレース） ----
  const all = [];
  for (const n of notes) all.push({ t: n.t, hand: n.hand, x: n.x, ref: n, kind: 'tap' });
  for (const sl of slides) {
    all.push({ t: sl.pts[0].t, hand: sl.hand, x: sl.pts[0].x, ref: sl, kind: 'start' });
    all.push({ t: sl.pts[sl.pts.length - 1].t, hand: sl.hand, x: sl.pts[sl.pts.length - 1].x, ref: sl, kind: 'end' });
  }
  all.sort((a, b) => a.t - b.t);
  const nextAfter = (k) => {
    for (let j = k + 1; j < all.length; j++) if (all[j].t > all[k].t + 1e-4) return all[j];
    return null;
  };
  const nextSameHand = (k) => {
    for (let j = k + 1; j < all.length; j++) if (all[j].hand === all[k].hand && all[j].t > all[k].t + 1e-4) return all[j];
    return null;
  };
  const prevSameHand = (k) => {
    for (let j = k - 1; j >= 0; j--) if (all[j].hand === all[k].hand && all[j].t < all[k].t - 1e-4) return all[j];
    return null;
  };
  const secStarts = secs.map((s) => s.t0);
  const crossesSection = (t0, t1) => secStarts.some((b) => b > t0 + 1e-3 && b <= t1 + 1e-3);
  const endGap = { easy: 2.5, normal: 1.5, hard: 0.95, expert: 0.9, master: 0.9 }[diffKey];
  const maxFlick = Math.round({ easy: 0.08, normal: 0.12, hard: 0.16, expert: 0.18, master: 0.2 }[diffKey] * all.length);
  let flickCount = 0;
  for (let k = 0; k < all.length; k++) {
    const a = all[k];
    if (a.kind === 'start') continue;
    if (flickCount >= maxFlick) break;
    const s = a.kind === 'tap' ? slots[a.ref.slot] : null;
    const nx = nextAfter(k), ns = nextSameHand(k);
    const bl = beatLen(a.t);
    const gap = nx ? nx.t - a.t : 99;
    // まわりのノーツ間隔よりはっきり長く空くところ＝フレーズの終わり
    let localGap = 0;
    {
      const gs = [];
      for (let j = Math.max(1, k - 8); j <= Math.min(all.length - 1, k + 8); j++) {
        const d = all[j].t - all[j - 1].t;
        if (d > 1e-3) gs.push(d);
      }
      gs.sort((p, q) => p - q);
      localGap = gs.length ? gs[gs.length >> 1] : 0;
    }
    const phraseEnd = (gap >= endGap * bl - 1e-3 && gap >= 2.2 * localGap) || (nx && crossesSection(a.t, nx.t));
    const accent = s ? s.crash : 0;
    if (ns && ns.t - a.t < 0.2) continue;
    if (!phraseEnd && accent < 0.6) continue;
    if (a.kind === 'tap' && a.ref.chord && diffKey !== 'expert' && diffKey !== 'master' && accent < 0.6) continue;
    const pr = D.flickRate * (accent > 0.6 ? 1.3 : 1) * (a.kind === 'end' ? 0.8 : 1);
    if (R() > pr) continue;
    let dir = 'up';
    if (D.flickDirs && R() < D.flickDirs) {
      if (a.kind === 'end') {
        const p = a.ref.pts;
        const dx = p[p.length - 1].x - p[p.length - 2].x;
        dir = dx > 0.9 ? 'right' : dx < -0.9 ? 'left' : a.hand === 0 ? 'left' : 'right';
      } else if (a.ref.chord) dir = a.hand === 0 ? 'left' : 'right';
      else {
        const pv = prevSameHand(k);
        const dx = pv ? a.x - pv.x : 0;
        dir = dx > 1.4 ? 'right' : dx < -1.4 ? 'left' : 'up';
      }
    }
    if (a.kind === 'tap') a.ref.flick = dir;
    else a.ref.endFlick = dir;
    flickCount++;
  }
  // 同時押しは2つともフリックにそろえる
  const byT = new Map();
  for (const n of notes) {
    const key = n.t.toFixed(4);
    if (!byT.has(key)) byT.set(key, []);
    byT.get(key).push(n);
  }
  for (const grp of byT.values()) {
    if (grp.length === 2 && (grp[0].flick || grp[1].flick)) {
      for (const n of grp) if (!n.flick) n.flick = D.flickDirs ? (n.hand === 0 ? 'left' : 'right') : 'up';
    }
  }

  // 金ノーツ：サビの頭・大きなアクセント・曲の最後
  const firstObjAfter = (t, within) => all.find((a) => a.kind !== 'end' && a.t >= t - 0.03 && a.t <= t + within);
  const markCrit = (a) => {
    if (!a) return;
    const group = all.filter((b) => b.kind !== 'end' && Math.abs(b.t - a.t) < 1e-4);
    for (const b of group) b.ref.crit = true;
  };
  for (const sec of secs) {
    if (sec.kind !== 'chorus') continue;
    markCrit(firstObjAfter(sec.t0, beatLen(sec.t0)));
  }
  let lastAccentT = -99;
  for (const n of notes) {
    const s = slots[n.slot];
    if (s.crash > 0.8 && s.boom > 0.35 && secI(s) > 0.6 && n.t - lastAccentT > 16 * beatLen(n.t)) {
      n.crit = true;
      lastAccentT = n.t;
    }
  }
  // サビ中のいちばん長いロングを金に
  if (diffKey !== 'easy') {
    for (const sec of secs) {
      if (sec.kind !== 'chorus') continue;
      const inSec = slides.filter((sl) => sl.pts[0].t >= sec.t0 && sl.pts[0].t < sec.t1);
      if (!inSec.length) continue;
      inSec.sort((a, b) => (b.h.t1 - b.h.t0) - (a.h.t1 - a.h.t0));
      if (R() < 0.6) { inSec[0].crit = true; if (inSec[0].twinOf) inSec[0].twinOf.crit = true; }
    }
    for (const sl of slides) if (sl.twinOf && sl.twinOf.crit) sl.crit = true;
  }
  // 最後のノーツ
  const lastObj = [...all].reverse().find((a) => a.kind !== 'end');
  if (lastObj) {
    const group = all.filter((b) => b.kind !== 'end' && Math.abs(b.t - lastObj.t) < 1e-4);
    for (const b of group) {
      b.ref.crit = true;
      if (b.kind === 'tap') {
        b.ref.flick = 'up';
        if (group.length === 1 && W <= 4) { b.ref.w = W + 2; b.ref.x = snapX(6, W + 2); }
      } else if (b.kind === 'start') b.ref.endFlick = 'up';
    }
  }
  // ラスサビの頭は幅広の金ノーツ（上の難易度、ギミックあり）
  const lastChorus = secs.find((s) => s.kind === 'chorus' && s.last);
  if (lastChorus && gimmick >= 1 && (diffKey === 'expert' || diffKey === 'master' || diffKey === 'hard')) {
    const a = firstObjAfter(lastChorus.t0, 0.5 * beatLen(lastChorus.t0));
    if (a && a.kind === 'tap') {
      const grp = notes.filter((n) => Math.abs(n.t - a.t) < 1e-4);
      const keep = grp[0];
      for (const n of grp.slice(1)) n.dead = true;
      keep.w = 8; keep.x = 6; keep.crit = true; keep.wide = true;
      if (!keep.flick) keep.flick = 'up';
    }
  }

  // トレース：ハイハットの細かい連打
  if (D.trace) {
    const taps = notes.filter((n) => !n.dead && !n.chord).sort((a, b) => a.t - b.t);
    let run = [];
    const flush = () => {
      const need = diffKey === 'master' ? 4 : 6;
      if (run.length >= need) {
        const hatty = run.filter((n) => { const s = slots[n.slot]; return s.hat > Math.max(s.kick, s.snare) && s.mel < 0.3; }).length;
        if (hatty >= run.length * 0.6) for (const n of run.slice(1)) if (!n.crit) { n.trace = true; n.flick = null; }
      }
      run = [];
    };
    for (const n of taps) {
      if (run.length && n.t - run[run.length - 1].t > 0.27 * beatLen(n.t) + 1e-3) flush();
      run.push(n);
    }
    flush();
  }

  // ---- 8. 譜面データにまとめる ----
  const outNotes = [];
  for (const n of notes) {
    if (n.dead) continue;
    const s = slots[n.slot];
    outNotes.push({
      type: 'tap', t: n.t, beat: tm.slotBeat(s.beat, s.frac), x: n.x, w: n.w,
      crit: !!n.crit, trace: !!n.trace, flick: n.flick || null, hand: n.hand,
    });
  }
  const outSlides = slides.map((sl) => ({
    type: 'slide', crit: !!sl.crit, hand: sl.hand,
    pts: sl.pts.map((p, k) => ({
      t: p.t, beat: p.beat, x: p.x, w: sl.w, kind: p.kind, ease: p.ease,
      judge: 'normal', flick: k === sl.pts.length - 1 ? sl.endFlick || null : null,
    })),
  }));
  const chart = {
    meta: { title: opts.title || '', artist: opts.artist || '', difficulty: diffKey, diffName: D.name, seed, gimmick },
    timeMap: tm,
    tempo: tm.tempo,
    groups: [{ changes: [{ beat: 0, timeScale: 1 }] }],
    notes: outNotes,
    slides: outSlides,
    guides: [],
    sections: secs.map((s) => ({ t0: s.t0, t1: s.t1, kind: s.kind, label: s.label, intensity: s.intensity })),
    duration: G.duration,
  };
  fixOverlaps(chart);
  addGimmicks(chart, G, { gimmick, diffKey, R, slots, pitchToX, tm });
  chart.stats = stats(chart);
  chart.meta.level = estimateLevel(chart, diffKey);
  return chart;
}

// 同じ瞬間に重なるノーツを左右にずらす（どうしても無理なら外す）
// ロングの始点・中継点・終点は動かさず、タップの方をずらす
function fixOverlaps(chart) {
  const items = [];
  for (const n of chart.notes) items.push({ t: n.t, x: n.x, w: n.w, note: n });
  for (const sl of chart.slides) {
    sl.pts.forEach((p, k) => {
      if (p.kind === 'hidden') return;
      items.push({ t: p.t, x: p.x, w: p.w, fixed: true, start: k === 0 ? sl : null });
    });
  }
  items.sort((a, b) => a.t - b.t);
  const overlap = (a, b) => Math.abs(a.x - b.x) < (a.w + b.w) / 2 - 1e-6;
  for (let i = 0; i < items.length;) {
    let j = i;
    while (j < items.length && items[j].t - items[i].t < 1e-4) j++;
    const grp = items.slice(i, j).filter((it) => !it.dead);
    i = j;
    if (grp.length < 2) continue;
    for (let pass = 0; pass < 3; pass++) {
      let changed = false;
      for (const a of grp) for (const b of grp) {
        if (a === b || a.dead || b.dead || !overlap(a, b)) continue;
        if (a.fixed && b.fixed) {
          // 動かせない同士：後から始まるロングを外す
          const victim = b.start ? b : a.start ? a : null;
          if (victim) { victim.dead = true; victim.start.dead = true; changed = true; }
          continue;
        }
        const mov = a.fixed ? b : b.fixed ? a : (a.x > b.x ? a : b);
        const other = mov === a ? b : a;
        const need = (mov.w + other.w) / 2;
        const cands = [other.x - need, other.x + need, other.x - need - 1, other.x + need + 1]
          .filter((x) => x >= mov.w / 2 - 1e-6 && x <= 12 - mov.w / 2 + 1e-6)
          .sort((p, q) => Math.abs(p - mov.x) - Math.abs(q - mov.x));
        const ok = cands.find((x) => grp.every((g) => g === mov || g.dead || !overlap({ x, w: mov.w }, g)));
        if (ok !== undefined) mov.x = ok; else mov.dead = true;
        changed = true;
      }
      if (!changed) break;
    }
    // 同じ瞬間は2つまで（両手）
    const alive = grp.filter((g) => !g.dead);
    if (alive.length > 2) for (const g of alive.filter((g) => !g.fixed).slice(0, alive.length - 2)) g.dead = true;
    for (const g of grp) if (g.note) { g.note.x = g.x; if (g.dead) g.note.dead = true; }
  }
  chart.notes = chart.notes.filter((n) => !n.dead);
  chart.slides = chart.slides.filter((s) => !s.dead);
}

export function stats(chart) {
  let combo = 0, taps = 0, flicks = 0, crits = 0, traces = 0;
  for (const n of chart.notes) {
    combo++;
    if (n.flick) flicks++;
    if (n.crit) crits++;
    if (n.trace) traces++; else taps++;
  }
  let holds = 0;
  for (const s of chart.slides) {
    holds++;
    // 始点・終点・中継点＋半拍ごとの判定
    combo += 2;
    for (const p of s.pts) if (p.kind === 'tick') combo++;
    const b0 = s.pts[0].beat, b1 = s.pts[s.pts.length - 1].beat;
    combo += Math.max(0, Math.floor((b1 - b0) * 2) - 1);
    if (s.pts[s.pts.length - 1].flick) flicks++;
  }
  return { combo, taps, flicks, crits, traces, holds, guides: chart.guides.length };
}
