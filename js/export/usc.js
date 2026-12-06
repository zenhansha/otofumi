// USC（Universal Sekai Chart, version 2）への書き出し。
// MikuMikuWorld for Chart Cyanvas / Chart Cyanvas で読める形式。
// 座標：lane = ノーツ中心 − 6（−6〜6）、size = 幅の半分。
const r6 = (v) => Math.round(v * 1e6) / 1e6;

export function toUSC(chart) {
  const objects = [];
  for (const t of chart.tempo) objects.push({ type: 'bpm', beat: r6(t.beat), bpm: r6(t.bpm) });
  for (const g of chart.groups) {
    objects.push({ type: 'timeScaleGroup', changes: g.changes.map((c) => ({ beat: r6(c.beat), timeScale: c.timeScale })) });
  }
  const lane = (x) => r6(x - 6);
  const size = (w) => r6(w / 2);
  for (const n of chart.notes) {
    const o = { type: 'single', beat: r6(n.beat), critical: n.crit, trace: n.trace, lane: lane(n.x), size: size(n.w), timeScaleGroup: n.group || 0 };
    if (n.flick) o.direction = n.flick;
    objects.push(o);
  }
  for (const s of chart.slides) {
    const conns = s.pts.map((p, k) => {
      const base = { beat: r6(p.beat), lane: lane(p.x), size: size(p.w), timeScaleGroup: 0 };
      if (k === 0) return { type: 'start', ...base, critical: s.crit, ease: p.ease, judgeType: p.judge || 'normal' };
      if (k === s.pts.length - 1) {
        const e = { type: 'end', ...base, critical: s.crit, judgeType: p.judge || 'normal' };
        if (p.flick) e.direction = p.flick;
        return e;
      }
      // 見える中継点は critical を持つ。形を作るだけの点は critical を書かない
      if (p.kind === 'tick') return { type: 'tick', ...base, critical: s.crit, ease: p.ease };
      return { type: 'tick', ...base, ease: p.ease };
    });
    objects.push({ type: 'slide', critical: s.crit, connections: conns });
  }
  for (const g of chart.guides) {
    objects.push({
      type: 'guide', color: g.color, fade: g.fade,
      midpoints: g.pts.map((p) => ({ beat: r6(p.beat), ease: p.ease, lane: lane(p.x), size: size(p.w), timeScaleGroup: g.group || 0 })),
    });
  }
  return { version: 2, usc: { offset: 0, objects } };
}

export function uscString(chart) {
  return JSON.stringify(toUSC(chart));
}
