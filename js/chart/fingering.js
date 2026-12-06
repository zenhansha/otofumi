// 想定運指：できあがった譜面の位置から、左右どちらの手で打つかを決め直す。
//   ・同じ手で速すぎる連打にしない（トレースはなぞるだけなので短くてよい）
//   ・手を交差させない（直前に反対の手が打った位置・押さえているロングより向こう側へ行かない）
//   ・ロングを押さえている手は使わない、同時押しは左のノーツ＝左手
// 先を読んで決める（いくつかの割り当て方を並べて、点数のよいものを残していく）。
// それでも無理な所は、トレースにする・反対側へずらす・外す の順で直す。
import { easeValue } from './model.js';

const clamp = (v, a, b) => (v < a ? a : v > b ? b : v);

function slideXAt(sl, t) {
  const p = sl.pts;
  if (t <= p[0].t) return p[0].x;
  for (let k = 0; k + 1 < p.length; k++) {
    if (t <= p[k + 1].t) {
      const u = (t - p[k].t) / Math.max(1e-6, p[k + 1].t - p[k].t);
      return p[k].x + (p[k + 1].x - p[k].x) * easeValue(p[k].ease, u);
    }
  }
  return p[p.length - 1].x;
}

export function assignHands(chart, D) {
  const HG = D.handGap;
  const objs = [];
  for (const n of chart.notes) objs.push({ ref: n, t: n.t, t1: n.t, x: n.x, w: n.w, pri: n.crit ? 3 : n.trace ? 0 : n.flick ? 2 : 1, orig: n.hand });
  for (const s of chart.slides) objs.push({ ref: s, slide: s, t: s.pts[0].t, t1: s.pts[s.pts.length - 1].t, x: s.pts[0].x, w: s.pts[0].w, pri: 9, orig: s.hand });
  objs.sort((a, b) => a.t - b.t || a.x - b.x);
  const moments = [];
  for (const o of objs) {
    const m = moments[moments.length - 1];
    if (m && Math.abs(m[0].t - o.t) < 1e-4) m.push(o); else moments.push([o]);
  }
  const isTrace = (o) => !o.slide && o.ref.trace;
  const cost = (S, h, o) => {
    const H = S[h], O = S[h === 'L' ? 'R' : 'L'];
    if (H.until > o.t - 0.02) return Infinity;
    let c = 0;
    const gap = o.t - H.t;
    const need = isTrace(o) ? HG * 0.4 : HG;
    if (gap < need) c += 30 + (70 * (need - gap)) / need;
    else if (gap < 2 * HG) c += ((isTrace(o) ? 1 : 2) * (2 * HG - gap)) / HG;
    const dist = Math.abs(o.x - H.x);
    if (gap < 1.2) {
      const sp = dist / Math.max(gap, 0.03), lim = D.move * (isTrace(o) ? 1.6 : 1);
      if (sp > lim) c += 3 * (sp / lim - 1);
    }
    c += 0.04 * dist;
    const oHold = O.until > o.t + 0.02;
    if (oHold || o.t - O.t < 0.3) {
      const ox = oHold ? slideXAt(O.sl, o.t) : O.x;
      const bad = h === 'L' ? o.x - ox : ox - o.x;
      if (bad > -0.01) c += oHold ? 60 + 10 * bad : 8 + 3 * bad;
    }
    c += 0.15 * Math.max(0, h === 'L' ? o.x - 6 : 6 - o.x);
    if (o.orig === h) c -= 0.2;
    return c;
  };
  const step = (S, assigns, add) => {
    const T = { L: S.L, R: S.R, cost: S.cost + add, node: { prev: S.node, assigns } };
    for (const [h, o] of assigns) {
      T[h] = o.slide
        ? { t: o.t1, x: o.slide.pts[o.slide.pts.length - 1].x, until: o.t1, sl: o.slide }
        : { t: o.t, x: o.x, until: -9, sl: null };
    }
    return T;
  };
  const expand = (beam, ms) => {
    const out = [];
    for (const S of beam) {
      if (ms.length === 1) {
        for (const h of ['L', 'R']) {
          const c = cost(S, h, ms[0]);
          if (c < Infinity) out.push(step(S, [[h, ms[0]]], c));
        }
      } else {
        const [a, b] = ms;
        const c1 = cost(S, 'L', a);
        if (c1 === Infinity) continue;
        const S1 = step(S, [['L', a]], c1);
        const c2 = cost(S1, 'R', b);
        if (c2 === Infinity) continue;
        out.push(step(S1, [['R', b]], c2));
      }
    }
    return out;
  };
  let beam = [{ L: { t: -9, x: 3.5, until: -9, sl: null }, R: { t: -9, x: 8.5, until: -9, sl: null }, cost: 0, node: null }];
  const dead = new Set();
  for (const M of moments) {
    let ms = M.slice(0, 2).sort((a, b) => a.x - b.x);
    for (const o of M.slice(2)) dead.add(o);
    let next = expand(beam, ms);
    while (!next.length && ms.some((o) => !o.slide)) {
      const v = ms.filter((o) => !o.slide).reduce((m, o) => (o.pri < m.pri ? o : m));
      dead.add(v);
      ms = ms.filter((o) => o !== v);
      next = ms.length ? expand(beam, ms) : [];
    }
    if (!next.length) { for (const o of ms) dead.add(o); continue; }
    next.sort((a, b) => a.cost - b.cost);
    const seen = new Set();
    beam = [];
    for (const S of next) {
      const k = `${S.L.t.toFixed(3)}|${S.L.x}|${S.R.t.toFixed(3)}|${S.R.x}`;
      if (seen.has(k)) continue;
      seen.add(k);
      beam.push(S);
      if (beam.length >= 32) break;
    }
  }
  for (let nd = beam[0].node; nd; nd = nd.prev) for (const [h, o] of nd.assigns) o.hand = h;
  let live = objs.filter((o) => !dead.has(o) && o.hand);
  const fixes = { traced: 0, moved: 0, dropped: dead.size };

  // 同じ手で速すぎる所：上の難易度はトレースに（なぞるだけ）、それ以外は軽い方を外す
  for (const h of ['L', 'R']) {
    let prev = null;
    for (const o of live.filter((x) => x.hand === h)) {
      if (prev) {
        const gap = o.t - prev.t1;
        const need = isTrace(o) ? HG * 0.4 : HG * 0.85;
        if (gap < need - 1e-6) {
          if (!o.slide && !o.ref.crit && D.trace >= 0.3 && gap >= HG * 0.4) { o.ref.trace = true; fixes.traced++; }
          else {
            const v = o.slide ? prev : prev.slide ? o : o.pri < prev.pri ? o : prev;
            if (!v.slide) { dead.add(v); fixes.dropped++; if (v === prev) prev = o; continue; }
          }
        }
      }
      prev = o;
    }
  }
  live = live.filter((o) => !dead.has(o));

  // 交差：直前（0.2秒以内）に反対の手が打った位置より向こう側のタップは、手前側へずらす（無理なら外す）
  const snapX = (x, w) => clamp(Math.round(x - w / 2 + 1e-9), 0, 12 - w) + w / 2;
  for (let i = 0; i < live.length; i++) {
    const c = live[i];
    if (c.slide || dead.has(c)) continue;
    let o = null;
    for (let j = i - 1; j >= 0 && c.t - live[j].t < 0.2; j--) {
      if (dead.has(live[j]) || live[j].hand === c.hand || Math.abs(live[j].t - c.t) < 1e-4) continue;
      o = live[j];
      break;
    }
    // 反対の手が押さえているロングも見る
    const hold = live.find((s) => s.slide && s.hand !== c.hand && !dead.has(s) && c.t > s.t + 1e-4 && c.t < s.t1 - 1e-4);
    const ox = hold ? slideXAt(hold.slide, c.t) : o ? o.x : null;
    if (ox === null) continue;
    const ow = hold ? hold.w : o.w;
    const crossing = c.hand === 'L' ? c.x > ox + 0.5 || (hold && c.x > ox - (c.w + ow) / 2 + 1e-6) : c.x < ox - 0.5 || (hold && c.x < ox + (c.w + ow) / 2 - 1e-6);
    if (!crossing) continue;
    const need = (c.w + ow) / 2;
    const lo = c.hand === 'L' ? c.w / 2 : ox + (hold ? need : 0);
    const hi = c.hand === 'L' ? ox - (hold ? need : 0) : 12 - c.w / 2;
    let x = null;
    if (lo <= hi + 1e-9) {
      x = snapX(clamp(c.x, lo, hi), c.w);
      if (x < lo - 1e-9) x += 1;
      if (x > hi + 1e-9) x -= 1;
      if (x < lo - 1e-9 || x > hi + 1e-9) x = null;
    }
    // 同時に鳴るノーツと重ならないか
    if (x !== null) {
      const mates = live.filter((m) => m !== c && !dead.has(m) && Math.abs(m.t - c.t) < 1e-4);
      if (mates.some((m) => Math.abs(m.x - x) < (m.w + c.w) / 2 - 1e-6)) x = null;
    }
    if (x !== null) { c.x = x; c.ref.x = x; fixes.moved++; }
    else if (isTrace(c) || hold) { dead.add(c); fixes.dropped++; }
  }
  live = live.filter((o) => !dead.has(o));

  for (const o of live) o.ref.hand = o.hand;
  const keep = new Set(live.map((o) => o.ref));
  chart.notes = chart.notes.filter((n) => keep.has(n));
  chart.slides = chart.slides.filter((s) => keep.has(s));
  return fixes;
}
