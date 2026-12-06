// 譜面の自動生成。
// 「どんな音か」（イベント）→「どう置くか」を決め、叩く両手の動きまで考えて並べる。
//   1. 音が本当に鳴っている位置だけを候補にし、小節ごとのリズムの「指紋」が同じ小節は同じリズムにする
//   2. 音の種類ごとの特別な配置（ぎゅいーん→くねるスライド、ドコドコ→階段、チキチキ→トレース…）
//   3. 2小節ごとの模様（歌→音の高さ、ドラム→キックは左・スネアは右、サビ→両手で歌とドラム）
//   4. 両手の位置・最後に叩いた時刻・持っているロングを覚えて、無理のない手順に
//   5. フリック・金・トレース・トレースフリック・中継点
import { assignHands } from './fingering.js';
import { DIFFS } from './difficulty.js';
import { TimeMap, rng, hashSeed } from './model.js';
import { addGimmicks } from './gimmick.js';
import { estimateLevel } from './level.js';
import { EVENT_INFO } from '../analysis/events.js';

const clamp = (v, a, b) => (v < a ? a : v > b ? b : v);
const LEVEL_BONUS = [0.32, 0.22, 0.08, 0, -0.05];
// 想定運指の書き出し：0 = 左手 'L'、1 = 右手 'R'
const handName = (h) => (h === 1 ? 'R' : h === 0 ? 'L' : null);
const KIND_MUL = { chorus: 1.12, pre: 1.0, verse: 0.9, intro: 0.7, outro: 0.72, inter: 0.85, bridge: 0.92 };
const strHash = (s) => { let h = 2166136261; for (let i = 0; i < s.length; i++) { h ^= s.charCodeAt(i); h = Math.imul(h, 16777619); } return h >>> 0; };

export function generateChart(G, opts = {}) {
  const diffKey = opts.difficulty || 'master';
  const D = DIFFS[diffKey] || DIFFS.master;
  const gimmick = opts.gimmick ?? 2;
  const seed = opts.seed ?? 1;
  const R = rng(hashSeed('otofumi2', seed, diffKey));
  const tm = new TimeMap(G.beats, G.downbeat);
  const secs = G.structure.sections;
  const W = D.width;
  const slots = G.slots.filter((s) => s.t >= 0.05 && s.t <= G.last + 0.3);
  const N = slots.length;
  const beatLen = (t) => tm.beatLen(t);
  const tempoMul = clamp(Math.pow((G.bpm || 160) / 160, 0.6), 0.8, 1.35);
  const events = (G.events || []).filter((e) => e.t0 >= G.first - 0.1 && e.t0 <= G.last + 0.3);
  const useFeat = (name) => R() < (D.feats[name] || 0);
  const reasons = [];
  const why = (type, t0, t1 = t0) => {
    const info = EVENT_INFO[type];
    if (info) reasons.push({ type, t0, t1: Math.max(t0, t1), sound: info.sound, note: info.note });
  };
  const secK = (s) => secs[s.sec]?.kind || 'verse';
  const secI = (s) => secs[s.sec]?.intensity ?? 0.5;
  const sbeat = (s) => tm.slotBeat(s.beat, s.frac);
  const posCode = (s) => `${s.pos}:${Math.round(s.frac * 12)}`;
  const snapX = (x, w = W) => clamp(Math.round(x - w / 2), 0, 12 - w) + w / 2;

  // ---- 音の高さ → 横位置 ----
  const ps = slots.filter((s) => !Number.isNaN(s.pitch)).map((s) => s.pitch).sort((a, b) => a - b);
  const pLo = ps.length ? ps[Math.floor(ps.length * 0.08)] : 60, pHi = ps.length ? ps[Math.floor(ps.length * 0.92)] : 72;
  const pitchToX = (p) => 1.5 + 9 * clamp((p - pLo) / Math.max(6, pHi - pLo), 0, 1);
  const slotTimes = slots.map((s) => s.t);
  const slotAt = (t) => {
    let lo = 0, hi = N - 1;
    while (hi - lo > 1) { const m = (lo + hi) >> 1; if (slotTimes[m] <= t) lo = m; else hi = m; }
    return Math.abs(slotTimes[lo] - t) <= Math.abs(slotTimes[hi] - t) ? lo : hi;
  };
  const pitchAt = (t) => {
    const i = slotAt(t);
    for (let d = 0; d < 4; d++) for (const j of [i - d, i + d]) if (j >= 0 && j < N && !Number.isNaN(slots[j].pitch)) return slots[j].pitch;
    return NaN;
  };

  // ---- 1. 小節ごとに「何に合わせるか」と、スロットの点数 ----
  const bars = new Map();
  slots.forEach((s, i) => { if (!bars.has(s.bar)) bars.set(s.bar, []); bars.get(s.bar).push(i); });
  const voicedBar = new Map();
  for (const [b, idx] of bars) voicedBar.set(b, idx.filter((i) => slots[i].mel > 0 || !Number.isNaN(slots[i].pitch)).length / idx.length);
  const focusOf = (s) => {
    const k = secK(s), v = voicedBar.get(s.bar) || 0;
    if (k === 'chorus') return D.layer ? 'mix' : v > 0.45 ? 'vocal' : 'drum';
    if (k === 'intro' || k === 'inter' || k === 'outro') return v > 0.6 ? 'vocal' : 'drum';
    return v > 0.45 ? 'vocal' : 'drum';
  };
  for (const s of slots) {
    const f = focusOf(s);
    s.focus = f;
    let sc;
    if (f === 'vocal') sc = 1.0 * s.mel + 0.3 * s.harm + 0.35 * s.kick + 0.3 * s.snare + 0.08 * s.hat;
    else if (f === 'drum') sc = 0.85 * s.kick + 0.85 * s.snare + 0.3 * s.hat + 0.35 * s.harm + 0.3 * s.mel;
    else sc = 0.7 * s.kick + 0.7 * s.snare + 0.2 * s.hat + 0.4 * s.harm + 0.75 * s.mel;
    sc = sc * 0.75 + 0.45 * s.crash + 0.2 * s.boom + LEVEL_BONUS[s.level] + 0.22 * (s.fine || 0);
    // 何も鳴っていない位置には置かない（精度の要）
    const strongEv = s.mel > 0.3 || (s.fine || 0) >= 0.2;
    const audible = strongEv || s.onset >= (s.level >= 2 ? 0.38 : 0.22);
    if (!audible) sc *= s.onset >= 0.12 ? 0.45 : 0.2;
    else if (!strongEv && s.level >= 3) sc *= 0.8;
    s.aud = strongEv ? 1 : audible ? 0.7 : s.onset >= 0.15 ? 0.3 : 0;
    s.score = sc;
    s.snd = s.mel > 0.45 && s.mel >= 0.8 * Math.max(s.kick, s.snare) ? 'vocal'
      : s.kick >= s.snare && s.kick > 0.45 ? 'kick'
        : s.snare > 0.45 ? 'snare' : s.hat > 0.55 ? 'hat' : s.harm > 0.45 ? 'harm' : 'weak';
  }

  // ---- 2. リズムの指紋が同じ小節は、同じ位置を選ぶ（グルーヴを崩さない） ----
  const barKey = new Map();
  for (const [b, idx] of bars) {
    const sec = secs[slots[idx[0]].sec];
    const pat = idx.map((i) => {
      const s = slots[i];
      const on = (s.fine || 0) > 0.3 || s.onset > 0.45 || s.mel > 0.5;
      return on ? s.snd[0] : '.';
    }).join('');
    barKey.set(b, `${sec?.group ?? sec?.kind}|${sec?.kind}|${pat}`);
  }
  const keyBars = new Map();
  for (const [b, k] of barKey) { if (!keyBars.has(k)) keyBars.set(k, []); keyBars.get(k).push(b); }
  const chosen = new Set();
  for (const [, bl] of keyBars) {
    const posScore = new Map(), posLevel = new Map(), posBeat = new Map(), posAud = new Map();
    let target = 0;
    for (const b of bl) {
      const idx = bars.get(b);
      const s0 = slots[idx[0]];
      const sec = secs[s0.sec];
      const barDur = 4 * beatLen(s0.t);
      const inten = sec?.intensity ?? 0.5;
      target += D.nps * tempoMul * (0.35 + 0.65 * inten) * (KIND_MUL[sec?.kind] || 1) * barDur;
      for (const i of idx) {
        const s = slots[i], p = posCode(s);
        posScore.set(p, (posScore.get(p) || 0) + s.score / bl.length);
        posAud.set(p, (posAud.get(p) || 0) + s.aud / bl.length);
        posLevel.set(p, s.level);
        posBeat.set(p, s.pos + s.frac);
      }
    }
    target = Math.round(target / bl.length);
    const order = [...posScore.keys()].sort((a, b) => posScore.get(b) - posScore.get(a));
    const pick = [];
    for (const p of order) {
      if (pick.length >= target) break;
      const sc = posScore.get(p), lv = posLevel.get(p);
      if (lv > D.maxLevel || sc < D.floor) continue;
      // 鳴っていない位置は選ばない（拍の頭は少しゆるく）
      if (posAud.get(p) < (lv <= 1 ? 0.3 : 0.55)) continue;
      if (D.run16Score && lv >= 3 && sc < D.run16Score) continue;
      const pb = posBeat.get(p);
      if (pick.some((q) => Math.abs(posBeat.get(q) - pb) < D.minGapBeat - 1e-6)) continue;
      pick.push(p);
    }
    const set = new Set(pick);
    for (const b of bl) for (const i of bars.get(b)) if (set.has(posCode(slots[i])) && (slots[i].aud > 0 || slots[i].level <= 1)) chosen.add(i);
  }
  const order = () => [...chosen].sort((a, b) => a - b);
  // 小節をまたいだ間隔と、秒での最短間隔
  {
    let prev = -1;
    for (const i of order()) {
      if (prev >= 0) {
        const g = Math.max(D.minGapSec, D.minGapBeat * beatLen(slots[i].t)) - 1e-4;
        if (slots[i].t - slots[prev].t < g) {
          if (slots[i].score > slots[prev].score) { chosen.delete(prev); prev = i; } else chosen.delete(i);
          continue;
        }
      }
      prev = i;
    }
  }
  // 連打が長すぎるところを間引く（下の難易度）
  if (D.maxRun < 999) {
    let run = [];
    const flush = () => {
      if (run.length > D.maxRun) {
        const inner = run.slice(1, -1).sort((a, b) => slots[a].score - slots[b].score);
        let len = run.length;
        for (const i of inner) { if (len <= D.maxRun) break; chosen.delete(i); len--; }
      }
      run = [];
    };
    for (const i of order()) {
      if (run.length && slots[i].t - slots[run[run.length - 1]].t > 0.3 * beatLen(slots[i].t) + 1e-3) flush();
      run.push(i);
    }
    flush();
  }

  // ---- 3. 音の種類ごとの特別な配置 ----
  const claims = []; // {t0, t1, both}
  const claimed = (t0, t1, needBoth = true) => claims.some((c) => t0 < c.t1 + 1e-3 && t1 > c.t0 - 1e-3 && (c.both || needBoth));
  const removeChosenIn = (t0, t1) => { for (const i of order()) if (slots[i].t >= t0 - 1e-3 && slots[i].t <= t1 + 1e-3) chosen.delete(i); };
  const special = []; // 置き方が決まったもの：{kind, t, ...}
  const forceCrit = new Set(); // 金にする時刻（toFixed(3)）
  const slideReq = []; // ロングの注文：{t0, t1, beat0, beat1, path(hand)->pts, ...}

  // (a) 無音（ブレイク）：中は空けて、明けの1つ目を金に
  for (const e of events.filter((x) => x.type === 'silence')) {
    removeChosenIn(e.t0 + 0.02, e.t1 - 0.02);
    const after = order().find((i) => slots[i].t >= e.t1 - 0.03);
    if (after !== undefined) forceCrit.add(slots[after].t.toFixed(3));
    why('silence', e.t0, e.t1);
  }
  // (b) しゅわわわ（ライザー）：端から端へ流れるスライド、終わりで盛り上がりの頭へ
  for (const e of events.filter((x) => x.type === 'riser')) {
    if (!useFeat('riser')) continue;
    const en = tm.snap(e.t1, 1);
    let st = tm.snap(e.t0, 2);
    const maxB = D.append ? 8 : diffKey === 'normal' ? 4 : 6;
    if (en.beat - st.beat > maxB) st = { beat: en.beat - maxB, t: tm.beatToTime(en.beat - maxB) };
    const bl = beatLen(st.t);
    if (en.beat - st.beat < 2 || claimed(st.t, en.t)) continue;
    const both = !!D.append || D.tapsDuringHold === 'none';
    claims.push({ t0: st.t, t1: en.t, both });
    if (both) removeChosenIn(st.t, en.t - 0.5 * bl);
    const fromLeft = R() < 0.5;
    slideReq.push({ type: 'riser', t0: st.t, t1: en.t, b0: st.beat, b1: en.beat, x0: fromLeft ? 1.5 : 10.5, x1: fromLeft ? 9.5 : 2.5, twin: !!D.append, endFlick: diffKey === 'master' || D.append ? 'up' : null });
    const after = order().find((i) => slots[i].t >= en.t - 0.03);
    if (after !== undefined) forceCrit.add(slots[after].t.toFixed(3));
    why('riser', st.t, en.t);
  }
  // (c) ドコドコ（フィル）：両手で階段
  let fillDir = 1;
  for (const e of events.filter((x) => x.type === 'fill')) {
    if (!useFeat('fill')) continue;
    const ss = slots.filter((s) => e.beats.includes(s.beat) && s.level <= D.maxLevel && (diffKey !== 'hard' || s.level <= 2) && s.score > D.floor * 0.8);
    if (ss.length < 3 || claimed(ss[0].t, ss[ss.length - 1].t)) continue;
    const t0 = ss[0].t, t1 = ss[ss.length - 1].t;
    claims.push({ t0, t1, both: true });
    removeChosenIn(t0, t1);
    const stepL = ss.length >= 6 ? 1 : 2;
    let x = fillDir > 0 ? 1.5 : 10.5;
    ss.forEach((s, k) => {
      const hand = (k % 2 === 0) === (fillDir > 0) ? 0 : 1;
      special.push({ kind: 'tap', s, t: s.t, hand, x: snapX(x + (hand === 0 ? 0 : 2 * fillDir)), why: 'fill', fixedX: true });
      if (k % 2 === 1) x = clamp(x + fillDir * stepL, 1.5, 10.5);
    });
    const after = order().find((i) => slots[i].t > t1 + 0.02);
    if (after !== undefined && slots[after].level <= 1) forceCrit.add(slots[after].t.toFixed(3));
    fillDir = -fillDir;
    why('fill', t0, t1);
  }
  // (d) タタタタッ（刻み）：トレースの連打
  for (const e of events.filter((x) => x.type === 'chop')) {
    if (!useFeat('chop')) continue;
    const ss = e.slots.map((t) => slots[slotAt(t)]).filter((s) => s && s.level <= D.maxLevel);
    if (ss.length < 4 || claimed(ss[0].t, ss[ss.length - 1].t)) continue;
    const t0 = ss[0].t, t1 = ss[ss.length - 1].t;
    claims.push({ t0, t1, both: true });
    removeChosenIn(t0, t1);
    const cx = 3.5 + Math.floor(R() * 5);
    const asTrace = D.trace >= 0.3;
    ss.forEach((s, k) => {
      const hand = k % 2;
      const x = snapX(cx + (k % 2 ? 1.5 : -1.5) + (k >> 1) % 2 * 0.0);
      const lastOne = k === ss.length - 1;
      special.push({ kind: asTrace && k > 0 ? 'trace' : 'tap', s, t: s.t, hand, x, why: 'chop', fixedX: true, flick: lastOne && asTrace && R() < D.traceFlick ? (hand ? 'right' : 'left') : null });
    });
    why('chop', t0, t1);
  }
  // (e) ぎゅいーん／ひゅるる（音程が大きく動く）：くねるスライド
  const glides = events.filter((x) => (x.type === 'glideUp' || x.type === 'glideDown') && x.t1 - x.t0 >= Math.max(0.2, 0.45 * beatLen(x.t0)));
  for (const e of glides) {
    if (!useFeat('glide')) continue;
    const st = tm.snap(e.t0, 4);
    let en = tm.snap(e.t1, 4);
    const bl = beatLen(st.t);
    if (en.beat - st.beat < 0.5) en = { beat: st.beat + 0.5, t: tm.beatToTime(st.beat + 0.5) };
    if (claimed(st.t, en.t, false)) continue;
    claims.push({ t0: st.t, t1: en.t, both: D.tapsDuringHold === 'none' });
    if (D.tapsDuringHold === 'none') removeChosenIn(st.t, en.t + 0.4 * bl);
    else removeChosenIn(st.t + 0.01, en.t - 0.01);
    slideReq.push({ type: e.type, t0: st.t, t1: en.t, b0: st.beat, b1: en.beat, contour: e.contour, p0: e.p0, p1: e.p1, endFlick: e.type === 'glideUp' && D.flickRate >= 0.4 ? 'up' : null });
    why(e.type, st.t, en.t);
  }
  // (f) チキチキ（ハイハット）：空いている手でトレース
  if (D.trace > 0) {
    for (const e of events.filter((x) => x.type === 'hats')) {
      if (!useFeat('hats')) continue;
      let added = 0;
      for (const t of e.slots) {
        const s = slots[slotAt(t)];
        if (!s || s.level > (D.append ? 3 : 2) || claimed(s.t, s.t)) continue;
        if (chosen.has(slotAt(t))) continue;
        special.push({ kind: 'trace', s, t: s.t, hand: -1, x: -1, why: 'hats', soft: true });
        added++;
      }
      if (added >= 4) why('hats', e.t0, e.t1);
    }
  }
  // (g) ジャン！（キメ）：両手同時
  const stabs = new Set();
  const stabWhy = new Map();
  if (D.feats.stab) {
    const cand = events.filter((x) => x.type === 'stab').sort((a, b) => b.strength - a.strength);
    const want = Math.round(D.chordRate * chosen.size);
    for (const e of cand) {
      if (stabs.size >= want) break;
      if (!useFeat('stab')) continue;
      const i = slotAt(e.t0);
      if (!chosen.has(i) || Math.abs(slots[i].t - e.t0) > 0.04 || slots[i].level > 2) continue;
      if ([...stabs].some((j) => Math.abs(slots[j].t - slots[i].t) < 0.9 * beatLen(slots[i].t))) continue;
      stabs.add(i);
      why('stab', slots[i].t);
    }
  }
  // (g2) 歌とドラムが同時に強く鳴る所：両手で同時押し（重ねる難易度だけ）
  if (D.layer) {
    const want = Math.round(D.chordRate * chosen.size);
    const near = (i, gapB) => [...stabs].some((j) => Math.abs(slots[j].t - slots[i].t) < gapB * beatLen(slots[i].t));
    const cand = order().filter((i) => {
      const s = slots[i], k = secK(s);
      return (k === 'chorus' || k === 'pre' || secI(s) > 0.7) && s.level <= 2 && s.mel > 0.5 && Math.max(s.kick, s.snare) >= 0.95 && (s.fine || 0) >= 0.3;
    }).sort((a, b) => slots[b].score - slots[a].score);
    for (const i of cand) {
      if (stabs.size >= want) break;
      if (near(i, 1.5)) continue;
      stabs.add(i); stabWhy.set(i, 'layer');
      why('layer', slots[i].t);
    }
  }
  // (h) ドーン！ジャーン！：サビの頭と大きな立ち上がりは幅広の金
  const impacts = new Set();
  {
    const cands = [];
    for (const sec of secs) if (sec.kind === 'chorus') cands.push({ t: sec.t0, strength: 2 });
    for (const e of events.filter((x) => x.type === 'impact')) cands.push({ t: e.t0, strength: e.strength });
    cands.sort((a, b) => b.strength - a.strength);
    for (const c of cands) {
      const i = order().find((j) => Math.abs(slots[j].t - c.t) < 0.6 * beatLen(c.t) && slots[j].level <= 1);
      if (i === undefined) continue;
      if ([...impacts].some((j) => Math.abs(slots[j].t - slots[i].t) < 8 * beatLen(c.t))) continue;
      impacts.add(i);
      why('impact', slots[i].t);
    }
  }
  // (i) 〜〜（伸ばす音）：ロング。音程に沿って動き、こぶしには中継点
  //     ぎゅいーんと入ってくる音（しゃくり）は、その入りからロングにする
  const melNotes = [...(G.notes || [])].sort((a, b) => a.t0 - b.t0);
  {
    const sustains = events.filter((x) => x.type === 'sustain');
    const maxHolds = Math.max(2, Math.round(D.holdShare * chosen.size / 3));
    const gapB = { easy: 2, normal: 1.5, hard: 1.2 }[diffKey] || 0.75;
    const cands = [];
    for (const e of sustains) {
      const bl = beatLen(e.t0);
      if ((e.t1 - e.t0) / bl < D.holdMin) continue;
      const scoop = D.feats.glide ? events.find((g) => (g.type === 'glideUp' || g.type === 'glideDown') && Math.abs(g.t1 - e.t0) < 0.12 && e.t0 - g.t0 >= 0.2 * bl) : null;
      const tStart = scoop ? scoop.t0 : e.t0;
      const i = slotAt(tStart);
      const s = slots[i];
      if (!s || Math.abs(s.t - tStart) > 0.07 || s.level > D.maxLevel) continue;
      const en = tm.snap(Math.min(e.t1, s.t + D.holdMax * bl), D.holdQuant);
      if (en.t - s.t < D.holdMin * bl * 0.75 || en.t > G.last + 0.5) continue;
      const val = ((en.t - s.t) / bl) * (0.6 + (e.strength ?? 0.5)) * (secK(s) === 'chorus' ? 1.2 : 1) * (scoop ? 1.3 : 1);
      cands.push({ e, i, s, en, scoop, bl, val });
    }
    cands.sort((a, b) => b.val - a.val);
    const picked = [];
    for (const c of cands) {
      if (picked.length >= maxHolds) break;
      const g = gapB * c.bl;
      if (picked.some((p) => c.s.t < p.en.t + g && c.en.t > p.s.t - g)) continue;
      if (claimed(c.s.t, c.en.t, D.tapsDuringHold === 'none')) continue;
      picked.push(c);
    }
    picked.sort((a, b) => a.s.t - b.s.t);
    for (const { e, i, s, en, scoop, bl } of picked) {
      const vib = events.find((v) => v.type === 'vibrato' && v.t0 < en.t && v.t1 > s.t + bl) && useFeat('vibrato');
      const inner = melNotes.filter((m) => m.t0 > s.t + 0.45 * bl && m.t0 < en.t - 0.3 * bl);
      const glide = scoop || events.find((g) => (g.type === 'glideUp' || g.type === 'glideDown') && g.t0 > s.t && g.t1 < en.t + 0.1);
      claims.push({ t0: s.t, t1: en.t, both: D.tapsDuringHold === 'none' });
      chosen.delete(i);
      if (D.tapsDuringHold === 'none') removeChosenIn(s.t, en.t + Math.max(D.minGapSec, 0.5 * bl));
      else if (D.tapsDuringHold === 'beats') {
        for (const j of order()) { const sj = slots[j]; if (sj.t > s.t && sj.t < en.t && (sj.level > 1 || sj.score < 0.45)) chosen.delete(j); }
      } else if (scoop) removeChosenIn(s.t + 0.01, e.t0 + 0.03);
      slideReq.push({ type: vib ? 'vibrato' : 'sustain', s, t0: s.t, t1: en.t, b0: sbeat(s), b1: en.beat, midi: e.midi, inner, glide, scoop });
      if (vib) why('vibrato', s.t, en.t);
      else if (scoop) why(scoop.type, s.t, en.t);
      else if (inner.length >= 2 && D.ticks) why('melisma', s.t, en.t);
      else why('sustain', s.t, en.t);
    }
  }

  // (j) すき間の小さな音（ゴースト・刻み）：上の難易度は、なぞるだけのトレースで拾う
  if (D.append || diffKey === 'master') {
    const rate = D.append ? 0.8 : 0.3;
    const used = new Set(special.map((o) => o.s));
    let added = 0, first = -1, lastT = -1;
    for (let i = 0; i < N; i++) {
      const s = slots[i];
      if (chosen.has(i) || used.has(s) || s.aud < 0.7 || s.level < 2 || s.level > 3) continue;
      if (secI(s) < 0.45 || !(s.hat > 0.6 || s.perc > 0.6 || s.snare > 0.55)) continue;
      if (claimed(s.t, s.t)) continue;
      if (R() > rate) continue;
      special.push({ kind: 'trace', s, t: s.t, hand: -1, x: -1, why: 'ghost', soft: true });
      if (first < 0) first = s.t;
      if (lastT >= 0 && s.t - lastT > 8 * beatLen(s.t)) { why('ghost', first, lastT); first = s.t; }
      lastT = s.t; added++;
    }
    if (added && first >= 0) why('ghost', first, lastT);
  }

  // ---- 4. 並べる（両手の動き） ----
  let failWhy = "";
  const hands = [{ x: 3.5, t: -9 }, { x: 8.5, t: -9 }];
  const holding = []; // {hand, t0, t1, pts, w}
  const notes = [];
  const slides = [];
  let lastHand = 1, lastAnyT = -9;
  const holdXAt = (hd, t) => {
    const p = hd.pts;
    for (let k = 0; k + 1 < p.length; k++) {
      if (t >= p[k].t - 1e-6 && t <= p[k + 1].t + 1e-6) {
        const u = (t - p[k].t) / Math.max(1e-6, p[k + 1].t - p[k].t);
        const e = p[k].ease === 'in' ? u * u : p[k].ease === 'out' ? 1 - (1 - u) * (1 - u) : u;
        return p[k].x + (p[k + 1].x - p[k].x) * e;
      }
    }
    return p[p.length - 1].x;
  };
  const busyHand = (t) => holding.filter((h) => t > h.t0 + 1e-4 && t < h.t1 + 0.02).map((h) => h.hand);
  // 手と位置を決める。だめなら null
  const assign = (t, want, prefHand, w = W, opts2 = {}) => {
    const busy = busyHand(t);
    const free = [0, 1].filter((h) => !busy.includes(h));
    if (!free.length) { failWhy = "nofree"; return null; }
    const fast = t - lastAnyT < Math.max(0.24, 0.45 * beatLen(t));
    let hand = prefHand >= 0 ? prefHand : want < 6 ? 0 : 1;
    if (!opts2.keepHand && fast && hand === lastHand && free.includes(1 - lastHand)) hand = 1 - lastHand;
    if (!free.includes(hand)) hand = free[0];
    // 同じ手の連打が速すぎるなら、もう一方の手へ
    if (t - hands[hand].t < D.handGap && free.includes(1 - hand) && t - hands[1 - hand].t >= D.handGap) hand = 1 - hand;
    if (t - hands[hand].t < D.handGap * 0.85) { failWhy = "handgap"; return null; }
    const other = 1 - hand;
    const oh = holding.find((h) => h.hand === other && t > h.t0 + 1e-4 && t < h.t1 + 0.02);
    const ox = oh ? holdXAt(oh, t) : t - hands[other].t < 0.25 ? hands[other].x : null;
    const ow = oh ? oh.w : W;
    // 速すぎる移動はおさえる
    const maxMove = D.move * Math.max(0.03, t - hands[hand].t);
    const lim = (v) => (Math.abs(v - hands[hand].x) > maxMove ? hands[hand].x + Math.sign(v - hands[hand].x) * maxMove : v);
    const fits = (v) => v - w / 2 >= -1e-6 && v + w / 2 <= 12 + 1e-6 && (ox === null || Math.abs(v - ox) >= (w + ow) / 2 - 1e-6);
    let x = want;
    // 片手の届く範囲（ロングを持っていない間は交差しない）
    if (!oh) x = hand === 0 ? Math.min(x, 7.5) : Math.max(x, 4.5);
    x = snapX(lim(x), w);
    if (!fits(x)) {
      // 相手の手（またはロング）とぶつかる：同じ側にずらす。だめなら反対側へ回り込む
      const need = (w + ow) / 2;
      const side = (v) => (hand === 0 ? v < ox : v > ox) ? 0 : 1.5;
      const cands = [ox - need, ox + need, ox - need - 1, ox + need + 1].map((c) => snapX(lim(c), w)).filter(fits);
      if (!cands.length) { failWhy = 'overlap'; return null; }
      cands.sort((p, q) => Math.abs(p - x) + side(p) - Math.abs(q - x) - side(q));
      x = cands[0];
    }
    return { hand, x, w };
  };
  // 新しいロングが、もう一方の手で持っているロングと交差・重ならないように寄せる（だめなら false）
  const avoidHolds = (pts, hand, w) => {
    const t0 = pts[0].t, t1 = pts[pts.length - 1].t;
    const others = holding.filter((h) => h.hand !== hand && h.t1 > t0 + 1e-4 && h.t0 < t1 - 1e-4);
    for (const h of others) {
      const me = { pts };
      const ta = Math.max(t0, h.t0);
      const side = Math.sign(holdXAt(me, ta) - holdXAt(h, ta)) || (hand === 0 ? -1 : 1);
      const need = (w + h.w) / 2;
      // 自分と相手の点の時刻、その中間で調べる
      const times = [...new Set([...pts.map((p) => p.t), ...h.pts.map((p) => p.t)])].filter((t) => t >= ta - 1e-4 && t <= Math.min(t1, h.t1) + 1e-4).sort((a, b) => a - b);
      const all = [];
      for (let i = 0; i < times.length; i++) { all.push(times[i]); if (i + 1 < times.length) all.push((times[i] + times[i + 1]) / 2); }
      for (const t of all) {
        const ox = holdXAt(h, t), x = holdXAt(me, t);
        const bad = side < 0 ? x > ox - need + 1e-6 : x < ox + need - 1e-6;
        if (!bad) continue;
        const nx = snapX(side < 0 ? ox - need : ox + need, w);
        if (nx - w / 2 < -1e-6 || nx + w / 2 > 12 + 1e-6 || (side < 0 ? nx > ox - need + 1e-6 : nx < ox + need - 1e-6)) return false;
        const k = pts.findIndex((p) => Math.abs(p.t - t) < 1e-4);
        if (k >= 0) pts[k].x = nx;
        else {
          // 形を作る点を足す
          const j = pts.findIndex((p) => p.t > t);
          const beat = tm.timeToBeat(t);
          pts.splice(j, 0, { t, beat, x: nx, kind: 'hidden', ease: 'linear' });
        }
      }
    }
    return true;
  };
  const commit = (hand, x, t) => { hands[hand].x = x; hands[hand].t = t; lastHand = hand; lastAnyT = t; };

  // 声の高さの動き → くねる形（なめらかにしてから折れ点だけ残す）
  const contourShape = (t0, t1, x0, step) => {
    const i0 = slotAt(t0), i1 = slotAt(t1);
    const raw = [];
    for (let i = i0; i <= i1; i++) if (!Number.isNaN(slots[i].pitch)) raw.push({ t: slots[i].t, p: slots[i].pitch });
    if (raw.length < 3) return null;
    const ps = raw.map((r, k) => {
      const a = raw[Math.max(0, k - 1)].p, b = r.p, c = raw[Math.min(raw.length - 1, k + 1)].p;
      return Math.max(Math.min(a, b), Math.min(Math.max(a, b), c));
    });
    for (let k = 1; k < ps.length; k++) { while (ps[k] - ps[k - 1] > 7) ps[k] -= 12; while (ps[k - 1] - ps[k] > 7) ps[k] += 12; }
    const range = Math.max(...ps) - Math.min(...ps);
    if (range < 1.5) return null;
    const k = clamp(6 / Math.max(3, range), 0.35, 1.0);
    const xs = raw.map((r, j) => ({ t: r.t, x: x0 + step * (ps[j] - ps[0]) * k }));
    const keep = new Set([0, xs.length - 1]);
    const dp = (a, b) => {
      let best = -1, bd = 0.7;
      for (let j = a + 1; j < b; j++) {
        const u = (xs[j].t - xs[a].t) / Math.max(1e-6, xs[b].t - xs[a].t);
        const d = Math.abs(xs[j].x - (xs[a].x + u * (xs[b].x - xs[a].x)));
        if (d > bd) { bd = d; best = j; }
      }
      if (best >= 0) { keep.add(best); dp(a, best); dp(best, b); }
    };
    dp(0, xs.length - 1);
    return [...keep].sort((a, b) => a - b).map((j) => xs[j]);
  };
  // 曲がり方：折り返しに向かう区間は「速く→ゆっくり」、折り返しから出る区間は「ゆっくり→速く」
  const applyEases = (pts) => {
    const dir = (k) => Math.sign(Math.round(pts[k + 1].x - pts[k].x));
    for (let k = 0; k + 1 < pts.length; k++) {
      const d = dir(k);
      if (!d) { pts[k].ease = 'linear'; continue; }
      const prev = k > 0 ? dir(k - 1) : 0, next = k + 2 < pts.length ? dir(k + 1) : 0;
      const intoTurn = next !== d, fromTurn = prev !== d;
      pts[k].ease = intoTurn && fromTurn ? (R() < 0.5 ? 'out' : 'in') : intoTurn ? 'out' : fromTurn ? 'in' : 'linear';
    }
  };

  const tickRate = { hard: 0.2, expert: 0.35, master: 0.55, append: 0.8 }[diffKey] || 0;
  // ロングの形
  const buildSlidePts = (req, hand, x0) => {
    const bl = beatLen(req.t0);
    const pts = [{ t: req.t0, beat: req.b0, x: x0, kind: 'start', ease: 'linear' }];
    const z = (x) => clamp(x, W / 2, 12 - W / 2);
    let x = x0;
    if (req.type === 'riser') {
      // 加速しながら横断。拍ごとに中継点
      const nb = Math.round(req.b1 - req.b0);
      for (let k = 1; k < nb; k++) {
        const u = k / nb;
        const xx = snapX(req.x0 + (req.x1 - req.x0) * u * u);
        pts.push({ t: tm.beatToTime(req.b0 + k), beat: req.b0 + k, x: xx, kind: D.ticks ? 'tick' : 'hidden', ease: 'linear' });
      }
      x = snapX(req.x1);
    } else if (req.type === 'glideUp' || req.type === 'glideDown') {
      // 音程の形どおりに、くねりながら動く
      const travel = clamp(Math.abs(req.p1 - req.p0) * 0.55, 3, 8) * (req.type === 'glideUp' ? 1 : -1);
      const c = req.contour && req.contour.length >= 2 ? req.contour : [{ t: req.t0, p: req.p0 }, { t: req.t1, p: req.p1 }];
      const dp = (req.p1 - req.p0) || 1;
      let prevB = req.b0, k = 0;
      for (const q of c.slice(1, -1)) {
        const sn = tm.snap(q.t, 8);
        if (sn.beat <= prevB + 0.24 || sn.beat >= req.b1 - 0.12) continue;
        const xx = snapX(z(x0 + travel * clamp((q.p - req.p0) / dp, -0.2, 1.2)));
        if (Math.abs(xx - x) < 0.99) continue;
        pts[pts.length - 1].ease = k++ % 2 ? 'in' : 'out';
        pts.push({ t: sn.t, beat: sn.beat, x: xx, kind: 'hidden', ease: 'linear' });
        x = xx; prevB = sn.beat;
      }
      pts[pts.length - 1].ease = k % 2 ? 'in' : 'out';
      x = snapX(z(x0 + travel));
    } else if (req.type === 'vibrato') {
      // 波打つ：半拍ごとに左右へゆれる
      let sgn = 1;
      for (let b = req.b0 + 0.5; b < req.b1 - 0.2; b += 0.5) {
        pts[pts.length - 1].ease = 'out';
        const xx = snapX(z(x0 + sgn));
        pts.push({ t: tm.beatToTime(b), beat: b, x: xx, kind: 'hidden', ease: 'in' });
        sgn = -sgn;
      }
      x = x0;
    } else {
      // 伸ばす音：こぶし（中の音程の変化）に沿って動き、見える中継点を置く
      let prevMidi = req.midi;
      for (const m of req.inner || []) {
        const sn = tm.snap(m.t0, D.holdQuant);
        if (sn.t <= pts[pts.length - 1].t + 0.2 * bl || sn.t >= req.t1 - 0.2 * bl) continue;
        const nx = Number.isNaN(prevMidi) ? x : snapX(z(x + clamp((m.midi - prevMidi) * 0.7, -3, 3)));
        const visible = D.ticks;
        if (Math.abs(nx - x) < 0.99 && !visible) continue;
        pts[pts.length - 1].ease = Math.abs(nx - x) > 0.5 ? 'in' : 'linear';
        pts.push({ t: sn.t, beat: sn.beat, x: nx, kind: visible ? 'tick' : 'hidden', ease: 'linear' });
        x = nx; prevMidi = m.midi;
      }
      const cs = pts.length === 1 && (req.b1 - req.b0) >= 1 ? contourShape(req.t0, req.t1, x0, x0 <= 6 ? 1 : -1) : null;
      if (cs) {
        // 声の高さどおりにくねる（形を作る点は見えない）
        let prevB = req.b0;
        for (const q of cs.slice(1, -1)) {
          const sn = tm.snap(q.t, 4);
          if (sn.beat <= prevB + 0.24 || sn.beat >= req.b1 - 0.2) continue;
          const xx = snapX(z(q.x));
          if (Math.abs(xx - x) < 0.99) continue;
          pts.push({ t: sn.t, beat: sn.beat, x: xx, kind: 'hidden', ease: 'linear' });
          x = xx; prevB = sn.beat;
        }
        const xe = snapX(z(cs[cs.length - 1].x));
        if (Math.abs(xe - x) >= 0.99) x = xe;
        if (pts.length > 1 || x !== x0) {
          pts.push({ t: req.t1, beat: req.b1, x, kind: 'end', ease: 'linear' });
          applyEases(pts);
          // 曲がり角が半拍の位置なら、見える中継点にする
          for (const p of pts) if (p.kind === 'hidden' && D.ticks && Math.abs(p.beat * 2 - Math.round(p.beat * 2)) < 1e-6 && R() < tickRate) p.kind = 'tick';
          req.curvy = true;
          return pts;
        }
      }
      if (pts.length === 1) {
        const durB = req.b1 - req.b0;
        const toward = x0 < 6 ? 1 : -1;
        if (req.glide) {
          // ロングの中で音程がぐーんと動く
          pts[0].ease = 'in';
          x = snapX(z(x0 + (req.glide.type === 'glideUp' ? 3 : -3)));
        } else if (durB >= 2 && R() < 0.5) {
          const mid = tm.snap((req.t0 + req.t1) / 2, 2);
          if (mid.t > req.t0 + 0.4 * bl && mid.t < req.t1 - 0.4 * bl) {
            pts[0].ease = 'out';
            const mx = snapX(z(x0 + toward * 2));
            pts.push({ t: mid.t, beat: mid.beat, x: mx, kind: D.ticks && Math.abs(mid.beat - Math.round(mid.beat)) < 1e-6 ? 'tick' : 'hidden', ease: 'in' });
            x = snapX(z(mx + toward));
          }
        } else if (durB >= 1.5) {
          pts[0].ease = R() < 0.5 ? 'out' : 'in';
          x = snapX(z(x0 + toward * (1 + Math.floor(R() * 2))));
        }
      }
    }
    // まっすぐな長いロング（サビ）：拍ごとに見える中継点で、持っている間もリズムを刻む
    if (pts.length === 1 && x === x0 && D.ticks && req.type === 'sustain' && req.b1 - req.b0 >= 2 && R() < (D.append ? 0.7 : diffKey === 'master' ? 0.35 : 0)) {
      const kind = req.s ? secK(req.s) : 'verse';
      if (kind === 'chorus' || kind === 'pre' || D.append) {
        for (let b = Math.floor(req.b0) + 1; b < req.b1 - 0.4; b++) pts.push({ t: tm.beatToTime(b), beat: b, x, kind: 'tick', ease: 'linear' });
      }
    }
    pts.push({ t: req.t1, beat: req.b1, x, kind: 'end', ease: 'linear' });
    return pts;
  };

  // 2小節ごとの模様
  const phraseOf = (s) => (s.bar < 0 ? -1 : Math.floor(s.bar / 2));
  const KITS = [
    { kick: 4.5, snare: 7.5 }, { kick: 2.5, snare: 9.5 }, { kick: 7.5, snare: 4.5 }, { kick: 3.5, snare: 8.5 },
  ];
  const SHAPES = ['stairsUp', 'stairsDown', 'trill', 'zigzag', 'wave'];
  const phraseMem = new Map(); // key -> {xs: [...], count}
  const objs = [];
  const specialSlots = new Set(special.map((o) => o.s));
  for (const i of order()) {
    const s = slots[i];
    if (specialSlots.has(s)) continue;
    objs.push({ kind: stabs.has(i) ? 'chord' : impacts.has(i) ? 'wide' : 'tap', s, t: s.t, i });
  }
  for (const o of special) objs.push(o);
  for (const r of slideReq) objs.push({ kind: 'slide', t: r.t0, req: r, s: r.s || slots[slotAt(r.t0)] });
  objs.sort((a, b) => a.t - b.t || (a.kind === 'slide' ? -1 : 1));

  // フレーズごとの「望む位置」を先に決める
  const byPhrase = new Map();
  for (const o of objs) {
    if (o.kind !== 'tap') continue;
    const p = phraseOf(o.s);
    if (!byPhrase.has(p)) byPhrase.set(p, []);
    byPhrase.get(p).push(o);
  }
  for (const [p, list] of byPhrase) {
    const b0 = list[0].s.bar;
    const key = `${barKey.get(p * 2)}/${barKey.get(p * 2 + 1)}/${list.length}`;
    const mem = phraseMem.get(key);
    const h = strHash(key + seed);
    if (mem && mem.xs.length === list.length) {
      // 同じリフのくり返し：同じ形。2回目ごとに左右反転
      mem.count++;
      const mirror = mem.count % 2 === 1;
      list.forEach((o, k) => { o.want = mirror ? 12 - mem.xs[k] : mem.xs[k]; o.repeat = true; });
      continue;
    }
    const kit = KITS[h % KITS.length];
    const swap = Math.floor(Math.max(0, b0) / 4) % 2 === 1;
    let prevX = 6;
    list.forEach((o, k) => {
      const s = o.s;
      const pit = Number.isNaN(s.pitch) ? pitchAt(s.t) : s.pitch;
      let x;
      if (s.focus === 'vocal' || (s.focus === 'drum' && s.snd === 'vocal')) {
        x = Number.isNaN(pit) ? prevX + (R() - 0.5) * 3 : pitchToX(pit);
      } else if (s.focus === 'drum') {
        x = s.snd === 'kick' ? kit.kick : s.snd === 'snare' ? kit.snare : s.snd === 'hat' ? (k % 2 ? 10.5 : 1.5) : 6 + (R() - 0.5) * 4;
      } else {
        // サビ：歌は片側で音の高さに沿い、ドラムはもう片側
        const vocalSide = swap ? 0 : 1;
        if (s.snd === 'vocal' || s.mel > 0.4) {
          const u = Number.isNaN(pit) ? 0.5 : clamp((pit - pLo) / Math.max(6, pHi - pLo), 0, 1);
          x = vocalSide === 1 ? 6.5 + 4.5 * u : 1.5 + 4.5 * u;
        } else x = vocalSide === 1 ? (s.snd === 'snare' ? 4.5 : 2.5) : (s.snd === 'snare' ? 7.5 : 9.5);
      }
      o.want = x;
      prevX = x;
    });
    // 速い連打（16分以上で4つ以上）は形で：階段・トリル・ジグザグ・波
    let run = [];
    const flushRun = () => {
      if (run.length >= 4) {
        const vocalRun = run.filter((o) => o.s.snd === 'vocal').length > run.length / 2;
        let shape = SHAPES[(h >> 3) % SHAPES.length];
        if (vocalRun) {
          const pa = pitchAt(run[0].t), pb = pitchAt(run[run.length - 1].t);
          if (!Number.isNaN(pa) && !Number.isNaN(pb) && Math.abs(pb - pa) >= 2) shape = pb > pa ? 'stairsUp' : 'stairsDown';
        }
        const start = clamp(run[0].want, 2, 10);
        run.forEach((o, k) => {
          if (shape === 'stairsUp') o.want = clamp(start - 2 + k * 1, 1.5, 10.5);
          else if (shape === 'stairsDown') o.want = clamp(start + 2 - k * 1, 1.5, 10.5);
          else if (shape === 'trill') o.want = k % 2 ? 7.5 : 4.5;
          else if (shape === 'zigzag') o.want = [3.5, 6, 8.5, 6][k % 4];
          else o.want = 6 + 3.5 * Math.sin((k / run.length) * Math.PI * 2);
          o.shape = shape;
        });
      }
      run = [];
    };
    for (const o of list) {
      if (run.length && o.t - run[run.length - 1].t > 0.3 * beatLen(o.t) + 1e-3) flushRun();
      run.push(o);
    }
    flushRun();
    phraseMem.set(key, { xs: list.map((o) => o.want), count: 0 });
  }

  // 実際に置く
  const dbg = { chosen: chosen.size, objs: objs.length, fail: 0, failTrace: 0 };
  for (const o of objs) {
    const t = o.t;
    if (o.kind === 'slide') {
      const r = o.req;
      if (r.twin) {
        // 両手で左右対称（外から内へ）
        if (busyHand(t).length) continue;
        const ptsL = buildSlidePts({ ...r, x0: 1.5, x1: 4.5 }, 0, snapX(1.5));
        const ptsR = ptsL.map((p) => ({ ...p, x: 12 - p.x }));
        for (const [hand, pts] of [[0, ptsL], [1, ptsR]]) {
          const sl = { type: 'slide', hand, w: W, pts, crit: false, why: r.type, endFlick: r.endFlick ? (hand ? 'right' : 'left') : null };
          slides.push(sl);
          holding.push({ hand, t0: r.t0, t1: r.t1, pts, w: W });
          hands[hand].x = pts[pts.length - 1].x; hands[hand].t = r.t1;
        }
        lastAnyT = t;
        continue;
      }
      let want = r.x0 ?? (r.midi !== undefined && !Number.isNaN(r.midi) ? pitchToX(r.midi) : r.p0 !== undefined ? (r.type === 'glideUp' ? 3.5 : 8.5) : 6);
      if (r.type === 'glideUp') want = Math.min(want, 12 - W / 2 - clamp(Math.abs(r.p1 - r.p0) * 0.55, 3, 8));
      if (r.type === 'glideDown') want = Math.max(want, W / 2 + clamp(Math.abs(r.p1 - r.p0) * 0.55, 3, 8));
      const a = assign(t, want, -1);
      if (!a) continue;
      const pts = buildSlidePts(r, a.hand, a.x);
      // 相手の手（ロング）とぶつからないか（ロング全体で）
      if (!avoidHolds(pts, a.hand, W)) { dbg.slideSkip = (dbg.slideSkip || 0) + 1; continue; }
      const sl = { type: 'slide', hand: a.hand, w: W, pts, crit: false, why: r.type, endFlick: r.endFlick };
      // 両手ロング（サビで左右対称）
      const durB = r.b1 - r.b0;
      const kind = r.s ? secK(r.s) : 'verse';
      const twin = r.type === 'sustain' && !busyHand(t).length && (kind === 'chorus' || kind === 'pre') && durB >= 2 && R() < D.twin && !objs.some((q) => q !== o && q.kind !== 'slide' && q.t > t + 1e-3 && q.t < r.t1 + 1e-3);
      if (twin) for (const p of pts) p.x = snapX(a.hand === 0 ? Math.min(p.x, 6 - W / 2) : Math.max(p.x, 6 + W / 2));
      slides.push(sl);
      holding.push({ hand: a.hand, t0: r.t0, t1: r.t1, pts, w: W });
      commit(a.hand, pts[pts.length - 1].x, t);
      hands[a.hand].t = r.t1;
      if (twin) {
        const mp = pts.map((p) => ({ ...p, x: 12 - p.x }));
        slides.push({ type: 'slide', hand: 1 - a.hand, w: W, pts: mp, crit: false, why: r.type, twinOf: sl });
        holding.push({ hand: 1 - a.hand, t0: r.t0, t1: r.t1, pts: mp, w: W });
        hands[1 - a.hand].x = mp[mp.length - 1].x; hands[1 - a.hand].t = r.t1;
      }
      continue;
    }
    if (o.kind === 'chord' || (o.kind === 'wide' && W <= 3 && diffKey !== 'easy' && diffKey !== 'normal' ? false : o.kind === 'wide' && (diffKey === 'easy' || diffKey === 'normal'))) {
      if (busyHand(t).length) { o.kind = 'tap'; } else {
        // 左右対称のほか、いまの手の位置のまま押す形も混ぜる
        let xl, xr;
        if (R() < 0.5 || o.s.crash > 0.5) {
          const spread = o.s.crash > 0.5 ? 3.5 + Math.floor(R() * 2) : 2.5 + Math.floor(R() * 2);
          xl = snapX(6 - spread); xr = snapX(6 + spread);
        } else {
          xl = snapX(clamp(hands[0].x, W / 2, 6 - W / 2)); xr = snapX(clamp(hands[1].x, 6 + W / 2, 12 - W / 2));
          if (xr - xl < W) { xl = snapX(6 - W / 2 - 0.5); xr = snapX(6 + W / 2 + 0.5); }
        }
        const cw = o.kind === 'chord' ? (stabWhy.get(o.i) || 'stab') : 'impact';
        notes.push({ type: 'tap', t, s: o.s, hand: 0, x: xl, w: W, chord: true, why: cw, crit: o.kind === 'wide' });
        notes.push({ type: 'tap', t, s: o.s, hand: 1, x: xr, w: W, chord: true, why: cw, crit: o.kind === 'wide' });
        commit(0, xl, t); commit(1, xr, t);
        continue;
      }
    }
    if (o.kind === 'wide') {
      if (busyHand(t).length) o.kind = 'tap';
      else {
        const w = D.append ? 8 : 6;
        notes.push({ type: 'tap', t, s: o.s, hand: lastHand, x: 6, w, crit: true, wide: true, why: 'impact' });
        commit(0, 3.5, t); commit(1, 8.5, t);
        continue;
      }
    }
    // 普通のタップ・トレース
    let want = o.x >= 0 && o.x !== undefined ? o.x : o.want ?? 6;
    if (o.kind === 'trace' && o.soft) {
      // チキチキ：空いている手で外側をなぞる
      const busy = busyHand(t);
      const hand = busy.includes(0) ? 1 : busy.includes(1) ? 0 : lastHand === 0 ? 1 : 0;
      want = hand === 0 ? 1.5 + (Math.floor(t / beatLen(t)) % 2) : 10.5 - (Math.floor(t / beatLen(t)) % 2);
      const near = notes.some((n) => Math.abs(n.t - t) < 0.12 * beatLen(t));
      if (near) continue;
      const a = assign(t, want, hand, W, { keepHand: true });
      if (!a) { dbg.failTrace++; continue; }
      notes.push({ type: 'tap', t, s: o.s, hand: a.hand, x: a.x, w: W, trace: true, why: o.why || 'hats' });
      commit(a.hand, a.x, t);
      continue;
    }
    // APPEND：音の種類で幅を変える（キックは太く、ハイハットは細く）
    const wN = D.append && !o.fixedX ? (o.s.crash > 0.5 ? 5 : o.s.snd === 'kick' ? 4 : o.s.snd === 'hat' || o.kind === 'trace' ? 2 : 3) : W;
    const a = assign(t, want, o.hand ?? -1, wN, { keepHand: o.fixedX }) || (wN !== W ? assign(t, want, o.hand ?? -1, W, { keepHand: o.fixedX }) : null);
    if (!a) { dbg.fail++; dbg[failWhy] = (dbg[failWhy] || 0) + 1; continue; }
    const n = { type: 'tap', t, s: o.s, hand: a.hand, x: a.x, w: a.w || W, why: o.why || (o.s.focus === 'drum' ? 'drums' : 'vocal'), shape: o.shape };
    if (o.kind === 'trace') n.trace = true;
    if (o.flick) n.flick = o.flick;
    notes.push(n);
    commit(a.hand, a.x, t);
  }

  // ---- 5. ノーツの種類 ----
  notes.sort((a, b) => a.t - b.t);
  const all = [];
  for (const n of notes) all.push({ t: n.t, hand: n.hand, x: n.x, ref: n, kind: 'tap' });
  for (const sl of slides) {
    all.push({ t: sl.pts[0].t, hand: sl.hand, x: sl.pts[0].x, ref: sl, kind: 'start' });
    all.push({ t: sl.pts[sl.pts.length - 1].t, hand: sl.hand, x: sl.pts[sl.pts.length - 1].x, ref: sl, kind: 'end' });
  }
  all.sort((a, b) => a.t - b.t);
  const nextAfter = (k) => { for (let j = k + 1; j < all.length; j++) if (all[j].t > all[k].t + 1e-4) return all[j]; return null; };
  const nextSameHand = (k) => { for (let j = k + 1; j < all.length; j++) if (all[j].hand === all[k].hand && all[j].t > all[k].t + 1e-4) return all[j]; return null; };
  const prevSameHand = (k) => { for (let j = k - 1; j >= 0; j--) if (all[j].hand === all[k].hand && all[j].t < all[k].t - 1e-4) return all[j]; return null; };
  const secStarts = secs.map((s) => s.t0);
  const crossesSection = (t0, t1) => secStarts.some((b) => b > t0 + 1e-3 && b <= t1 + 1e-3);

  // (a) 速い歌（早口）：上の難易度は、音の高さに沿ったトレースに
  if (D.trace >= 0.3) {
    let run = [];
    const flush = (nextT) => {
      if (run.length >= 4) {
        const vocal = run.filter((n) => n.s && (n.s.snd === 'vocal' || n.s.mel > 0.3)).length >= run.length * 0.6;
        if (vocal && R() < D.trace + 0.2) {
          for (const n of run.slice(1)) if (!n.crit && !n.chord && !n.wide) { n.trace = true; n.flick = null; n.why = 'fastVocal'; }
          // 流れの終わりに間があれば、トレースフリックで払って終わる
          const last = run[run.length - 1];
          if (last.trace && nextT - last.t >= 0.45 * beatLen(last.t) && R() < D.traceFlick) {
            const pv = run[run.length - 2];
            last.flick = !D.flickDirs ? 'up' : last.x > pv.x + 0.9 ? 'right' : last.x < pv.x - 0.9 ? 'left' : 'up';
          }
          why('fastVocal', run[0].t, run[run.length - 1].t);
        }
      }
      run = [];
    };
    for (const n of notes) {
      if (n.chord || n.wide || n.why === 'fill' || n.why === 'chop' || n.why === 'hats') { flush(n.t); continue; }
      if (run.length && n.t - run[run.length - 1].t > 0.27 * beatLen(n.t) + 1e-3) flush(n.t);
      run.push(n);
    }
    flush(99999);
    // 強い音のあいだの弱い16分（ゴースト）もトレースに
    for (const n of notes) {
      if (n.trace || n.chord || n.wide || !n.s) continue;
      if (n.s.level >= 3 && n.s.score < 0.55 && R() < D.trace * 0.6) { n.trace = true; n.why = n.why || 'vocal'; }
    }
  }
  // (b) フリック：フレーズの終わり・アクセント
  const endGap = { easy: 2.5, normal: 1.5, hard: 0.95, expert: 0.9, master: 0.85, append: 0.8 }[diffKey];
  const maxFlick = Math.round(({ easy: 0.08, normal: 0.12, hard: 0.16, expert: 0.18, master: 0.2, append: 0.24 }[diffKey] || 0.2) * all.length);
  let flickCount = notes.filter((n) => n.flick).length;
  for (let k = 0; k < all.length; k++) {
    const a = all[k];
    if (a.kind === 'start' || flickCount >= maxFlick) continue;
    if (a.kind === 'tap' && (a.ref.flick || a.ref.wide)) continue;
    const s = a.kind === 'tap' ? a.ref.s : null;
    const nx = nextAfter(k), ns = nextSameHand(k);
    const bl = beatLen(a.t);
    const gap = nx ? nx.t - a.t : 99;
    let localGap = 0;
    {
      const gs = [];
      for (let j = Math.max(1, k - 8); j <= Math.min(all.length - 1, k + 8); j++) { const d = all[j].t - all[j - 1].t; if (d > 1e-3) gs.push(d); }
      gs.sort((p, q) => p - q);
      localGap = gs.length ? gs[gs.length >> 1] : 0;
    }
    const phraseEnd = (gap >= endGap * bl - 1e-3 && gap >= 1.8 * localGap) || (nx && crossesSection(a.t, nx.t));
    // 強いアクセント（シンバル・強いスネア）
    const accent = s ? Math.max(s.crash, s.snare >= 1.2 && s.level <= 1 && (s.fine || 0) >= 0.5 ? 0.65 : 0) : 0;
    if (ns && ns.t - a.t < 0.2) continue;
    if (!phraseEnd && accent < 0.6) continue;
    if (a.kind === 'tap' && a.ref.chord && !D.layer && accent < 0.6) continue;
    const pr = D.flickRate * (phraseEnd ? (accent > 0.6 ? 1.3 : 1) : 0.45) * (a.kind === 'end' ? 0.8 : 1);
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
        // 歌が上がって終わるなら上、横に動いてきたらその向き
        const pa = s ? pitchAt(a.t) : NaN, pb = s ? pitchAt(a.t - bl) : NaN;
        dir = dx > 1.4 ? 'right' : dx < -1.4 ? 'left' : !Number.isNaN(pa) && !Number.isNaN(pb) && pa < pb - 2 ? (a.hand === 0 ? 'left' : 'right') : 'up';
      }
    }
    if (a.kind === 'tap') {
      a.ref.flick = dir;
      // トレースフリック：速い流れの終わり
      if (a.ref.trace || (D.traceFlick && localGap < 0.3 * bl && R() < D.traceFlick)) { a.ref.trace = true; a.ref.why = a.ref.why || 'phraseEnd'; }
    } else if (!a.ref.endFlick) a.ref.endFlick = dir;
    flickCount++;
    why(phraseEnd ? 'phraseEnd' : 'accent', a.t);
  }
  // 同時押しは2つともフリックにそろえる
  {
    const byT = new Map();
    for (const n of notes) { const key = n.t.toFixed(4); if (!byT.has(key)) byT.set(key, []); byT.get(key).push(n); }
    for (const grp of byT.values()) {
      if (grp.length === 2 && (grp[0].flick || grp[1].flick)) for (const n of grp) if (!n.flick) n.flick = D.flickDirs ? (n.hand === 0 ? 'left' : 'right') : 'up';
    }
  }
  // (c) 金：サビの頭・大きな立ち上がり・ブレイク明け・ライザーの終わり・曲の最後
  for (const n of notes) {
    if (forceCrit.has(n.t.toFixed(3))) n.crit = true;
    if (n.wide) n.crit = true;
  }
  if (diffKey !== 'easy') {
    for (const sec of secs) {
      if (sec.kind !== 'chorus') continue;
      const inSec = slides.filter((sl) => sl.pts[0].t >= sec.t0 && sl.pts[0].t < sec.t1);
      if (!inSec.length) continue;
      inSec.sort((a, b) => (b.pts[b.pts.length - 1].t - b.pts[0].t) - (a.pts[a.pts.length - 1].t - a.pts[0].t));
      if (R() < 0.6) { inSec[0].crit = true; if (inSec[0].twinOf) inSec[0].twinOf.crit = true; }
    }
    for (const sl of slides) if (sl.twinOf && sl.twinOf.crit) sl.crit = true;
  }
  const lastObj = [...all].reverse().find((a) => a.kind !== 'end');
  if (lastObj) {
    const group = all.filter((b) => b.kind !== 'end' && Math.abs(b.t - lastObj.t) < 1e-4);
    for (const b of group) {
      b.ref.crit = true;
      if (b.kind === 'tap') {
        b.ref.flick = 'up'; b.ref.trace = false;
        if (group.length === 1 && W <= 4) { b.ref.w = W + 2; b.ref.x = snapX(6, W + 2); }
      } else if (b.kind === 'start') b.ref.endFlick = 'up';
    }
  }
  // ラスサビの頭は幅広の金（上の難易度）
  const lastChorus = secs.find((s) => s.kind === 'chorus' && s.last);
  if (lastChorus && gimmick >= 1 && ['hard', 'expert', 'master', 'append'].includes(diffKey)) {
    const grp = notes.filter((n) => Math.abs(n.t - lastChorus.t0) < 0.5 * beatLen(lastChorus.t0));
    if (grp.length && !busyHand(grp[0].t).length) {
      const keep = grp[0];
      for (const n of grp.slice(1)) if (Math.abs(n.t - keep.t) < 1e-4) n.dead = true;
      keep.w = D.append ? 10 : 8; keep.x = 6; keep.crit = true; keep.wide = true; keep.trace = false;
      if (!keep.flick) keep.flick = 'up';
    }
  }
  // APPEND：ロングの始まりをトレースに（直前から流れるようにつなぐ）
  if (D.append) {
    for (const sl of slides) {
      const t0 = sl.pts[0].t;
      const prev = notes.filter((n) => n.t < t0 - 1e-3 && n.t > t0 - 0.35 * beatLen(t0));
      if (prev.length && R() < 0.6) sl.startTrace = true;
    }
  }

  // ---- 6. 譜面データにまとめる ----
  const outNotes = [];
  for (const n of notes) {
    if (n.dead) continue;
    const beat = n.s ? sbeat(n.s) : tm.timeToBeat(n.t);
    outNotes.push({ type: 'tap', t: n.t, beat, x: n.x, w: n.w, crit: !!n.crit, trace: !!n.trace, flick: n.flick || null, hand: handName(n.hand), why: n.why || null });
  }
  const outSlides = slides.map((sl) => ({
    type: 'slide', crit: !!sl.crit, hand: handName(sl.hand), why: sl.why || null,
    pts: sl.pts.map((p, k) => ({
      t: p.t, beat: p.beat, x: p.x, w: sl.w, kind: p.kind, ease: p.ease,
      judge: k === 0 && sl.startTrace ? 'trace' : 'normal', flick: k === sl.pts.length - 1 ? sl.endFlick || null : null,
    })),
  }));
  // 理由：同じ種類が続くものはまとめる
  reasons.sort((a, b) => a.t0 - b.t0);
  const mergedWhy = [];
  for (const r of reasons) {
    const p = mergedWhy.find((q) => q.type === r.type && r.t0 - q.t1 < 4 * beatLen(r.t0));
    if (p && (r.type === 'phraseEnd' || r.type === 'accent' || r.type === 'layer' || r.type === 'ghost' || r.type === 'stab' || r.type === 'impact' || r.type === 'fastVocal' || r.type === 'sustain' || r.type === 'hats')) { p.t1 = Math.max(p.t1, r.t1); p.count = (p.count || 1) + 1; continue; }
    mergedWhy.push({ ...r });
  }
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
    reasons: mergedWhy,
    debug: dbg,
  };
  fixOverlaps(chart);
  dbg.finger = assignHands(chart, D);
  addGimmicks(chart, G, { gimmick, diffKey, R, slots, pitchToX, tm, events });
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
    const alive = grp.filter((g) => !g.dead);
    if (alive.length > 2) for (const g of alive.filter((g) => !g.fixed).slice(0, alive.length - 2)) g.dead = true;
    for (const g of grp) if (g.note) { g.note.x = g.x; if (g.dead) g.note.dead = true; }
  }
  chart.notes = chart.notes.filter((n) => !n.dead);
  chart.slides = chart.slides.filter((s) => !s.dead);
  // 指は2本：その瞬間に押さえているロング＋同時に叩くもの ≤ 2（だめなら軽いものから外す）
  const groups = new Map();
  const add = (t, g) => { const k = t.toFixed(4); if (!groups.has(k)) groups.set(k, []); groups.get(k).push(g); };
  for (const n of chart.notes) add(n.t, { note: n, pri: n.crit ? 2 : n.trace ? 0 : 1 });
  for (const sl of chart.slides) add(sl.pts[0].t, { slide: sl, pri: 3 + (sl.pts[sl.pts.length - 1].t - sl.pts[0].t) });
  const keys = [...groups.keys()].sort((p, q) => +p - +q);
  for (const k of keys) {
    const t = +k;
    const held = chart.slides.filter((sl) => !sl.dead && sl.pts[0].t < t - 1e-4 && sl.pts[sl.pts.length - 1].t > t + 1e-4).length;
    const alive = groups.get(k).filter((g) => !(g.note ? g.note.dead : g.slide.dead)).sort((p, q) => p.pri - q.pri);
    while (held + alive.length > 2 && alive.length) {
      const v = alive.shift();
      if (v.note) v.note.dead = true; else v.slide.dead = true;
    }
  }
  chart.notes = chart.notes.filter((n) => !n.dead);
  chart.slides = chart.slides.filter((sl) => !sl.dead);
}

export function stats(chart) {
  let combo = 0, taps = 0, flicks = 0, crits = 0, traces = 0, traceFlicks = 0, ticks = 0;
  for (const n of chart.notes) {
    combo++;
    if (n.flick) flicks++;
    if (n.crit) crits++;
    if (n.trace) { traces++; if (n.flick) traceFlicks++; } else taps++;
  }
  let holds = 0;
  for (const s of chart.slides) {
    holds++;
    combo += 2;
    for (const p of s.pts) if (p.kind === 'tick') { combo++; ticks++; }
    const b0 = s.pts[0].beat, b1 = s.pts[s.pts.length - 1].beat;
    combo += Math.max(0, Math.floor((b1 - b0) * 2) - 1);
    if (s.pts[s.pts.length - 1].flick) flicks++;
  }
  return { combo, taps, flicks, crits, traces, traceFlicks, ticks, holds, guides: chart.guides.length };
}
