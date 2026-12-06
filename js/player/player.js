// 譜面のプレビュー再生（自動演奏）と、タッチ/マウス/キーボードでの試しプレイ
import { ScaledTime, easeValue } from '../chart/model.js';
import { Sfx } from './sfx.js';

// タップ（水色）と金ノーツは色だけでなく形も変える：金は明るいふち取り＋中央の◆、少し背が高い
const COLORS = {
  tap: ['#62dcff', '#1690e0'],
  crit: ['#ffe27a', '#ff9f0a'],
  flick: ['#ffb3d9', '#ff4f9a'],
  trace: ['#e9ff9e', '#9fe23a'],
  slide: ['#9cffd4', '#25d58e'],
};
const GUIDE_RGB = {
  neutral: '200,210,230', red: '255,90,100', green: '90,240,160', blue: '110,140,255',
  yellow: '255,214,90', purple: '190,120,255', cyan: '90,220,255', black: '40,40,60',
};
const SECTION_RGB = {
  intro: '138,147,166', verse: '79,209,165', pre: '86,194,255', chorus: '255,203,71',
  inter: '111,139,255', bridge: '183,124,255', outro: '155,124,214',
};
const HAND_COL = { L: '#ff9b54', R: '#8fa8ff' };
const WIN = { perfect: 0.042, great: 0.083, good: 0.108, bad: 0.125 };
const KEYS = ['KeyA', 'KeyS', 'KeyD', 'KeyF', 'KeyG', 'KeyH', 'KeyJ', 'KeyK', 'KeyL', 'Semicolon', 'Quote', 'Backslash'];

export class Player {
  constructor(canvas, opts = {}) {
    this.cv = canvas;
    this.g = canvas.getContext('2d');
    this.onTime = opts.onTime || (() => {});
    this.onEnd = opts.onEnd || (() => {});
    this.ac = null;
    this.buffer = null;
    this.chart = null;
    this.playing = false;
    this.t = 0;
    this.speed = 9;          // ノーツ速度
    this.showHands = true;   // 想定運指（L/R）を出す
    this.offsetMs = 0;       // 見た目のずれ補正
    this.mode = 'auto';      // auto | play
    this.musicVol = 0.8;
    this.sfxVol = 0.7;
    this.fx = [];
    this.contacts = new Map();
    this.score = null;
    this.banner = null;
    this._raf = 0;
    this._bindInput();
    const loop = () => { this._raf = requestAnimationFrame(loop); this._frame(); };
    loop();
  }

  async _ensureAudio() {
    if (!this.ac) {
      this.ac = new (window.AudioContext || window.webkitAudioContext)({ latencyHint: 'interactive' });
      this.musicGain = this.ac.createGain();
      this.musicGain.gain.value = this.musicVol;
      this.musicGain.connect(this.ac.destination);
      this.sfxGain = this.ac.createGain();
      this.sfxGain.gain.value = this.sfxVol;
      this.sfxGain.connect(this.ac.destination);
      this.sfx = new Sfx(this.ac, this.sfxGain);
    }
    if (this.ac.state === 'suspended') await this.ac.resume();
  }

  setAudio(buffer) { this.buffer = buffer; this.stop(); }
  setVolumes(music, sfx) {
    this.musicVol = music; this.sfxVol = sfx;
    if (this.musicGain) { this.musicGain.gain.value = music; this.sfxGain.gain.value = sfx; }
  }

  setChart(chart) {
    const keepT = this.now();
    const wasPlaying = this.playing;
    if (wasPlaying) this.pause();
    this.chart = chart;
    const tm = chart.timeMap;
    this.groups = chart.groups.map((g) => new ScaledTime(g.changes, tm));
    const S = (g, t) => this.groups[g || 0].at(t);
    // 描画・判定用のリスト
    this.notes = chart.notes.map((n) => ({ ...n, s: S(n.group, n.t), kind: n.trace ? 'trace' : n.flick ? 'flick' : 'tap' })).sort((a, b) => a.t - b.t);
    this.slides = chart.slides.map((sl) => {
      const samples = [];
      for (let k = 0; k + 1 < sl.pts.length; k++) {
        const a = sl.pts[k], b = sl.pts[k + 1];
        const steps = Math.max(2, Math.min(40, Math.ceil((b.t - a.t) * 30)));
        for (let j = 0; j < steps; j++) {
          const u = j / steps;
          const t = a.t + (b.t - a.t) * u;
          samples.push({ t, s: S(0, t), x: a.x + (b.x - a.x) * easeValue(a.ease, u), w: a.w + (b.w - a.w) * u });
        }
      }
      const e = sl.pts[sl.pts.length - 1];
      samples.push({ t: e.t, s: S(0, e.t), x: e.x, w: e.w });
      return { ...sl, samples, t0: sl.pts[0].t, t1: e.t };
    });
    this.guides = chart.guides.map((gd) => {
      const samples = [];
      for (let k = 0; k + 1 < gd.pts.length; k++) {
        const a = gd.pts[k], b = gd.pts[k + 1];
        const steps = Math.max(2, Math.min(30, Math.ceil((b.t - a.t) * 24)));
        for (let j = 0; j < steps; j++) {
          const u = j / steps;
          const t = a.t + (b.t - a.t) * u;
          samples.push({ t, s: S(gd.group, t), x: a.x + (b.x - a.x) * easeValue(a.ease, u), w: a.w, u: (samples.length) });
        }
      }
      const e = gd.pts[gd.pts.length - 1];
      samples.push({ t: e.t, s: S(gd.group, e.t), x: e.x, w: e.w });
      const n = samples.length - 1;
      samples.forEach((p, i) => { p.f = n ? i / n : 0; });
      return { ...gd, samples, t0: gd.pts[0].t, t1: e.t };
    });
    // 小節線・拍線
    const lines = [];
    const endBeat = tm.timeToBeat(chart.duration);
    for (let b = 0; b <= endBeat; b++) {
      const t = tm.beatToTime(b);
      const L0 = tm.L;
      lines.push({ t, s: S(0, t), bar: b >= L0 ? (b - L0) % 4 === 0 : b % 4 === 0 });
    }
    this.lines = lines;
    // 判定・打鍵音のイベント
    const ev = [];
    for (const n of this.notes) ev.push({ t: n.t, kind: n.crit ? 'crit' : n.kind, note: n, x: n.x, w: n.w });
    for (const sl of this.slides) {
      ev.push({ t: sl.t0, kind: sl.crit ? 'crit' : 'tap', slide: sl, part: 'start', x: sl.pts[0].x, w: sl.pts[0].w });
      const b0 = sl.pts[0].beat, b1 = sl.pts[sl.pts.length - 1].beat;
      const tickBeats = new Set(sl.pts.filter((p) => p.kind === 'tick').map((p) => p.beat.toFixed(4)));
      for (const p of sl.pts) if (p.kind === 'tick') ev.push({ t: p.t, kind: 'tick', slide: sl, part: 'tick', x: p.x, w: p.w, visible: true });
      for (let b = Math.floor(b0 * 2) / 2 + 0.5; b < b1 - 1e-6; b += 0.5) {
        if (tickBeats.has(b.toFixed(4)) || b <= b0 + 1e-6) continue;
        ev.push({ t: tm.beatToTime(b), kind: 'hold', slide: sl, part: 'hold', silent: true });
      }
      const e = sl.pts[sl.pts.length - 1];
      ev.push({ t: sl.t1, kind: e.flick ? 'flick' : sl.crit ? 'crit' : 'tap', slide: sl, part: 'end', x: e.x, w: e.w, flick: e.flick });
    }
    ev.sort((a, b) => a.t - b.t);
    this.events = ev;
    this.totalCombo = ev.length;
    this.resetJudge();
    this.t = Math.min(keepT, chart.duration);
    if (wasPlaying) this.play();
  }

  resetJudge() {
    if (!this.events) return;
    for (const e of this.events) { e.done = false; e.res = null; e.sched = false; e.pending = null; if (e.note) e.note.hit = null; }
    this.score = { perfect: 0, great: 0, good: 0, bad: 0, miss: 0, combo: 0, maxCombo: 0 };
    this.fx = [];
    this.evPtr = 0;
    this.schedPtr = 0;
  }

  now() {
    if (!this.playing || !this.ac) return this.t;
    let ctxNow = this.ac.currentTime;
    const ts = this.ac.getOutputTimestamp ? this.ac.getOutputTimestamp() : null;
    if (ts && ts.contextTime > 0 && ts.performanceTime > 0) ctxNow = ts.contextTime + (performance.now() - ts.performanceTime) / 1000;
    else ctxNow -= this.ac.outputLatency || this.ac.baseLatency || 0;
    return ctxNow - this.startCtx + this.startOffset;
  }

  async play() {
    if (!this.buffer || !this.chart) return;
    await this._ensureAudio();
    if (this.playing) return;
    if (this.t >= this.chart.duration - 0.05) this.t = 0;
    // 曲頭から始めるときは、最初のノーツが画面の奥から落ちてくるまでの「待ち時間」を入れる
    let pre = 0;
    if (this.t <= 0.001 && this.events && this.events.length) {
      const vis = 6.6 / this.speed;
      pre = Math.min(3, Math.max(0, vis + 1.2 - this.events[0].t));
      this.t = -pre;
    }
    const src = this.ac.createBufferSource();
    src.buffer = this.buffer;
    src.connect(this.musicGain);
    this.startCtx = this.ac.currentTime + 0.08;
    this.startOffset = this.t;
    src.start(this.startCtx + pre, Math.max(0, this.t));
    src.onended = () => { if (this.src === src && this.playing) { this.playing = false; this.t = this.chart.duration; this.onEnd(); } };
    this.src = src;
    this.playing = true;
    this._resetPointers(this.t);
  }

  pause() {
    if (!this.playing) return;
    this.t = this.now();
    this.playing = false;
    try { this.src.stop(); } catch { /* 既に止まっている */ }
    this.src = null;
  }

  stop() { this.pause(); this.t = 0; this.resetJudge(); }

  seek(t) {
    const was = this.playing;
    this.pause();
    this.t = Math.max(0, Math.min(t, this.chart ? this.chart.duration : t));
    this._resetPointers(this.t);
    if (was) this.play();
  }

  _resetPointers(t) {
    if (!this.events) return;
    // 試しプレイ中に戻ったら成績をやり直す
    if (this.mode === 'play') this.resetJudge();
    let i = 0;
    while (i < this.events.length && this.events[i].t < t - 0.001) {
      if (this.mode === 'auto') this.events[i].done = true;
      i++;
    }
    for (let j = 0; j < this.events.length; j++) {
      const e = this.events[j];
      if (j < i && this.mode === 'auto') { if (e.note) e.note.hit = 'perfect'; continue; }
      if (j >= i) { e.done = false; e.sched = false; if (e.note) e.note.hit = null; }
    }
    this.evPtr = this.mode === 'auto' ? i : 0;
    this.schedPtr = i;
  }

  setMode(m) { this.mode = m; this.resetJudge(); this._resetPointers(this.now()); }

  // ---------- 入力 ----------
  _laneFromPx(px) {
    const L = this.layout;
    if (!L) return 6;
    return 6 + ((px - L.cx) / L.fw) * 6;
  }
  _bindInput() {
    const cv = this.cv;
    const down = (id, lane, py, px) => {
      const c = { id, lane, x0: px, y0: py, lx: px, ly: py, lt: performance.now(), holding: null, flickAt: -1 };
      this.contacts.set(id, c);
      if (this.mode === 'play' && this.playing) this._press(c);
    };
    cv.addEventListener('pointerdown', (e) => {
      if (this.mode !== 'play') return;
      cv.setPointerCapture(e.pointerId);
      const r = cv.getBoundingClientRect();
      down('p' + e.pointerId, this._laneFromPx((e.clientX - r.left) * this.dpr), (e.clientY - r.top) * this.dpr, (e.clientX - r.left) * this.dpr);
      e.preventDefault();
    });
    cv.addEventListener('pointermove', (e) => {
      const c = this.contacts.get('p' + e.pointerId);
      if (!c) return;
      const r = cv.getBoundingClientRect();
      const px = (e.clientX - r.left) * this.dpr, py = (e.clientY - r.top) * this.dpr;
      c.lane = this._laneFromPx(px);
      const nowP = performance.now();
      const dist = Math.hypot(px - c.lx, py - c.ly);
      if (dist > 22 * this.dpr && nowP - c.lt < 120) { c.flickAt = this.now(); this._flick(c, px - c.lx); }
      if (nowP - c.lt > 60) { c.lx = px; c.ly = py; c.lt = nowP; }
    });
    const up = (e) => this.contacts.delete('p' + e.pointerId);
    cv.addEventListener('pointerup', up);
    cv.addEventListener('pointercancel', up);
    window.addEventListener('keydown', (e) => {
      if (this.mode !== 'play' || e.repeat) return;
      const k = KEYS.indexOf(e.code);
      if (k < 0) return;
      if (e.target && /INPUT|TEXTAREA|SELECT/.test(e.target.tagName)) return;
      e.preventDefault();
      down('k' + e.code, k + 0.5, 0, 0);
      const c = this.contacts.get('k' + e.code);
      c.key = true;
    });
    window.addEventListener('keyup', (e) => this.contacts.delete('k' + e.code));
  }

  _covers(e, lane, extra = 0.6) {
    const x = e.slide && e.part !== 'start' ? this._slideX(e.slide, this.now()) : e.x;
    const w = e.w || 3;
    return lane >= x - w / 2 - extra && lane <= x + w / 2 + extra;
  }

  _press(c) {
    const now = this.now();
    let best = null;
    for (let i = this.evPtr; i < this.events.length; i++) {
      const e = this.events[i];
      if (e.t > now + WIN.bad) break;
      if (e.done || e.pending) continue;
      if (!(e.part === 'start' || (e.note && e.note.kind !== 'trace'))) continue;
      if (Math.abs(e.t - now) > WIN.bad || !this._covers(e, c.lane)) continue;
      best = e; break;
    }
    if (!best) return;
    if (best.note && best.note.flick && !c.key) { best.pending = c.id; return; }
    this._judge(best, now - best.t);
    if (best.part === 'start') c.holding = best.slide;
  }

  _flick(c, dx) {
    const now = this.now();
    for (let i = this.evPtr; i < this.events.length; i++) {
      const e = this.events[i];
      if (e.t > now + WIN.bad) break;
      if (e.done) continue;
      const isFlickNote = e.note && e.note.flick && (e.pending === c.id || this._covers(e, c.lane, 1));
      const isEndFlick = e.part === 'end' && e.flick && c.holding === e.slide;
      if ((isFlickNote || isEndFlick) && Math.abs(e.t - now) <= WIN.bad) {
        this._judge(e, now - e.t);
        if (isEndFlick) c.holding = null;
        return;
      }
    }
    void dx;
  }

  _judge(e, dt) {
    const a = Math.abs(dt);
    const res = a <= WIN.perfect ? 'perfect' : a <= WIN.great ? 'great' : a <= WIN.good ? 'good' : a <= WIN.bad ? 'bad' : 'miss';
    e.done = true; e.res = res;
    if (e.note) e.note.hit = res;
    const sc = this.score;
    sc[res]++;
    if (res === 'perfect' || res === 'great') { sc.combo++; sc.maxCombo = Math.max(sc.maxCombo, sc.combo); }
    else sc.combo = 0;
    if (!e.silent && res !== 'miss') {
      this._spawn(e);
      if (this.mode === 'play' && this.sfx) this.sfx.play(e.kind, 0, 1);
    }
    if (!e.silent || res === 'miss') this.banner = { res, at: performance.now() };
  }

  _slideX(sl, t) {
    const sm = sl.samples;
    if (t <= sm[0].t) return sm[0].x;
    for (let k = 0; k + 1 < sm.length; k++) {
      if (t <= sm[k + 1].t) {
        const u = (t - sm[k].t) / Math.max(1e-6, sm[k + 1].t - sm[k].t);
        return sm[k].x + (sm[k + 1].x - sm[k].x) * u;
      }
    }
    return sm[sm.length - 1].x;
  }

  _spawn(e) {
    const x = e.slide && e.part !== 'start' ? this._slideX(e.slide, e.t) : e.x;
    this.fx.push({ x, w: e.w || 3, kind: e.kind, at: performance.now() });
    if (this.fx.length > 60) this.fx.shift();
  }

  _updateJudge(now) {
    const ev = this.events;
    if (!ev) return;
    if (this.mode === 'auto') {
      while (this.evPtr < ev.length && ev[this.evPtr].t <= now) {
        const e = ev[this.evPtr++];
        if (!e.done) this._judge(e, 0);
      }
      // 打鍵音の先読み予約
      if (this.playing && this.sfx) {
        while (this.schedPtr < ev.length && ev[this.schedPtr].t < now + 0.25) {
          const e = ev[this.schedPtr++];
          if (e.t < now - 0.03 || e.silent) continue;
          this.sfx.play(e.kind, this.startCtx + (e.t - this.startOffset), e.kind === 'tick' ? 0.7 : 1);
        }
      }
      return;
    }
    // 試しプレイ：トレース・ロング・見逃し
    const held = [...this.contacts.values()];
    for (let i = this.evPtr; i < ev.length; i++) {
      const e = ev[i];
      if (e.t > now + 0.02) break;
      if (e.done) continue;
      if (e.note && e.note.kind === 'trace' && e.t <= now) {
        if (held.some((c) => this._covers(e, c.lane, 0.8))) { this._judge(e, 0); continue; }
      }
      if (e.slide && (e.part === 'tick' || e.part === 'hold' || (e.part === 'end' && !e.flick)) && e.t <= now) {
        const ok = held.some((c) => (c.holding === e.slide || this._covers(e, c.lane, 1.2)));
        if (ok) { this._judge(e, 0); if (e.part === 'end') for (const c of held) if (c.holding === e.slide) c.holding = null; continue; }
      }
      if (e.t < now - WIN.bad) this._judge(e, 1);
    }
    while (this.evPtr < ev.length && ev[this.evPtr].done) this.evPtr++;
  }

  // ---------- 描画 ----------
  _resize() {
    const dpr = Math.min(2, window.devicePixelRatio || 1);
    const r = this.cv.getBoundingClientRect();
    const w = Math.max(10, Math.round(r.width * dpr)), h = Math.max(10, Math.round(r.height * dpr));
    if (this.cv.width !== w || this.cv.height !== h) { this.cv.width = w; this.cv.height = h; }
    this.dpr = dpr;
    const fw = Math.min(w * 0.44, h * 0.6);
    this.layout = { w, h, cx: w / 2, yj: h * 0.84, yv: h * 0.04, fw, Z: 5.2 };
  }

  _proj(u, x) {
    const L = this.layout;
    const k = 1 / (1 + Math.max(-0.15, u) * L.Z);
    return { x: L.cx + ((x - 6) / 6) * L.fw * k, y: L.yv + (L.yj - L.yv) * k, k };
  }

  _frame() {
    this._resize();
    const g = this.g, L = this.layout;
    const now = this.now();
    if (this.playing && this.chart && now >= this.chart.duration) { this.pause(); this.t = this.chart.duration; this.onEnd(); }
    this._updateJudge(now);
    this.onTime(now);
    // 背景
    const sec = this.chart ? this.chart.sections.find((s) => now >= s.t0 && now < s.t1) : null;
    const rgb = sec ? SECTION_RGB[sec.kind] || '120,140,200' : '120,140,200';
    g.fillStyle = '#070a16';
    g.fillRect(0, 0, L.w, L.h);
    const glow = g.createRadialGradient(L.cx, L.yj * 0.55, 10, L.cx, L.yj * 0.55, L.h * 0.9);
    glow.addColorStop(0, `rgba(${rgb},0.20)`);
    glow.addColorStop(1, 'rgba(7,10,22,0)');
    g.fillStyle = glow;
    g.fillRect(0, 0, L.w, L.h);
    this._drawField(rgb);
    if (!this.chart) { this._drawEmpty(); return; }
    const vis = 6.6 / this.speed;
    const S0 = this.groups[0].at(now);
    const uOf = (s, gi = 0) => (s - (gi ? this.groups[gi].at(now) : S0)) / vis;
    // 拍線
    for (const ln of this.lines) {
      const u = uOf(ln.s);
      if (u < 0 || u > 1.02) continue;
      const a = this._proj(u, 0), b = this._proj(u, 12);
      g.strokeStyle = ln.bar ? `rgba(255,255,255,${0.22 * a.k + 0.05})` : `rgba(255,255,255,${0.08 * a.k})`;
      g.lineWidth = ln.bar ? 2 : 1;
      g.beginPath(); g.moveTo(a.x, a.y); g.lineTo(b.x, b.y); g.stroke();
    }
    // ガイド
    for (const gd of this.guides) {
      if (gd.t1 < now - 0.1 || gd.samples[0].s - this.groups[gd.group || 0].at(now) > vis * 1.1) continue;
      g.save();
      g.globalCompositeOperation = 'lighter';
      this._drawRibbon(gd.samples, gd.group || 0, uOf, (p) => {
        const fa = gd.fade === 'in' ? p.f : gd.fade === 'out' ? 1 - p.f : 1;
        return `rgba(${GUIDE_RGB[gd.color] || GUIDE_RGB.neutral},${0.05 + 0.2 * fa})`;
      }, now, false, 0.62);
      g.restore();
    }
    // ロング
    for (const sl of this.slides) {
      if (sl.t1 < now - 0.05 || sl.samples[0].s - S0 > vis * 1.1) continue;
      const c = sl.crit ? '255,200,70' : '60,235,160';
      this._drawRibbon(sl.samples, 0, uOf, () => `rgba(${c},0.38)`, now, true);
      // 中継点
      for (const p of sl.pts) {
        if (p.kind !== 'tick' || p.t < now) continue;
        const u = uOf(this.groups[0].at(p.t));
        if (u > 1.02) continue;
        const q = this._proj(u, p.x);
        this._diamond(q.x, q.y, 9 * q.k * this.dpr + 3, sl.crit ? COLORS.crit : COLORS.slide);
      }
    }
    // ロングの始点・終点
    for (const sl of this.slides) {
      if (sl.t1 < now - 0.05) continue;
      const st = sl.pts[0], en = sl.pts[sl.pts.length - 1];
      const stKind = st.judge === 'trace' ? (sl.crit ? 'critTrace' : 'trace') : sl.crit ? 'crit' : 'slide';
      if (st.t >= now - 0.02) this._drawNote(uOf(this.groups[0].at(st.t)), st.x, st.w, stKind, null, 1, false, sl.hand);
      else {
        // 押している位置
        const x = this._slideX(sl, now);
        this._drawNote(0, x, st.w, sl.crit ? 'crit' : 'slide', null, 0.75);
      }
      this._drawNote(uOf(this.groups[0].at(en.t)), en.x, en.w, sl.crit ? 'crit' : 'slide', en.flick, 1, true);
    }
    // タップ
    for (let i = this.notes.length - 1; i >= 0; i--) {
      const n = this.notes[i];
      if (n.t < now - 0.12) continue;
      const u = uOf(n.s, n.group || 0);
      if (u > 1.02 || u < -0.08) continue;
      if (n.hit && n.hit !== 'miss') continue;
      this._drawNote(u, n.x, n.w, n.trace ? (n.crit ? 'critTrace' : 'trace') : n.crit ? 'crit' : n.kind, n.flick, 1, false, n.hand);
    }
    this._drawJudgeLine();
    this._drawFx();
    this._drawHud(now, sec);
  }

  _drawField(rgb) {
    const g = this.g, L = this.layout;
    const a = this._proj(1.02, 0), b = this._proj(1.02, 12), c = this._proj(-0.1, 12), d = this._proj(-0.1, 0);
    const grad = g.createLinearGradient(0, a.y, 0, c.y);
    grad.addColorStop(0, 'rgba(20,26,52,0.0)');
    grad.addColorStop(0.5, 'rgba(20,28,58,0.75)');
    grad.addColorStop(1, 'rgba(26,34,70,0.95)');
    g.fillStyle = grad;
    g.beginPath(); g.moveTo(a.x, a.y); g.lineTo(b.x, b.y); g.lineTo(c.x, c.y); g.lineTo(d.x, d.y); g.closePath(); g.fill();
    for (let i = 0; i <= 12; i++) {
      const p = this._proj(1.02, i), q = this._proj(-0.1, i);
      const edge = i === 0 || i === 12, mid = i === 6;
      g.strokeStyle = edge ? `rgba(${rgb},0.75)` : mid ? 'rgba(255,255,255,0.16)' : i % 2 === 0 ? 'rgba(255,255,255,0.07)' : 'rgba(255,255,255,0.035)';
      g.lineWidth = edge ? 2.5 : 1;
      g.beginPath(); g.moveTo(p.x, p.y); g.lineTo(q.x, q.y); g.stroke();
    }
    void L;
  }

  _drawJudgeLine() {
    const g = this.g;
    const a = this._proj(0, 0), b = this._proj(0, 12);
    g.save();
    g.shadowColor = 'rgba(160,220,255,0.9)';
    g.shadowBlur = 14 * this.dpr;
    g.strokeStyle = 'rgba(230,245,255,0.95)';
    g.lineWidth = 3 * this.dpr;
    g.beginPath(); g.moveTo(a.x - 6, a.y); g.lineTo(b.x + 6, b.y); g.stroke();
    g.restore();
    // 押している場所（試しプレイ）
    if (this.mode === 'play') {
      for (const c of this.contacts.values()) {
        const p = this._proj(0, c.lane);
        g.fillStyle = 'rgba(255,255,255,0.18)';
        const w = (this.layout.fw / 6) * 1.2;
        g.fillRect(p.x - w / 2, p.y - this.layout.h * 0.25, w, this.layout.h * 0.25);
      }
    }
  }

  _drawRibbon(sm, gi, uOf, colorFn, now, clip, widthMul = 1) {
    const g = this.g;
    const pts = [];
    for (let i = 0; i < sm.length; i++) {
      const p = sm[i];
      let u = uOf(p.s, gi);
      if (clip && p.t < now) {
        // 判定線より手前は切る
        const nx = sm[i + 1];
        if (nx && nx.t > now) {
          const f = (now - p.t) / Math.max(1e-6, nx.t - p.t);
          pts.push({ u: 0, x: p.x + (nx.x - p.x) * f, w: p.w, f: p.f, ref: p });
        }
        continue;
      }
      if (u > 1.05) {
        const pv = pts[pts.length - 1];
        if (pv && pv.u <= 1.05) pts.push({ u: 1.05, x: p.x, w: p.w, f: p.f, ref: p });
        break;
      }
      if (u < -0.1) continue;
      pts.push({ u, x: p.x, w: p.w, f: p.f, ref: p });
    }
    for (let i = 0; i + 1 < pts.length; i++) {
      const a = pts[i], b = pts[i + 1];
      const ha = (a.w * widthMul) / 2 - 0.1, hb = (b.w * widthMul) / 2 - 0.1;
      const pa = this._proj(a.u, a.x - ha), pb = this._proj(a.u, a.x + ha);
      const pc = this._proj(b.u, b.x + hb), pd = this._proj(b.u, b.x - hb);
      g.fillStyle = colorFn(a.ref || a);
      g.beginPath(); g.moveTo(pa.x, pa.y); g.lineTo(pb.x, pb.y); g.lineTo(pc.x, pc.y); g.lineTo(pd.x, pd.y); g.closePath(); g.fill();
    }
  }

  _drawNote(u, x, w, kind, flick, alpha = 1, isEnd = false, hand = null) {
    if (u > 1.02 || u < -0.1) return;
    const g = this.g, L = this.layout;
    const l = this._proj(u, x - w / 2 + 0.08), r = this._proj(u, x + w / 2 - 0.08);
    const crit = kind === 'crit' || kind === 'critTrace';
    const h = Math.max(3, L.fw * 0.075 * l.k) * (crit && kind === 'crit' ? 1.15 : 1);
    const col = crit ? COLORS.crit : COLORS[kind] || COLORS.tap;
    g.save();
    g.globalAlpha = alpha * Math.min(1, (1.05 - u) * 6);
    if (kind === 'trace' || kind === 'critTrace') {
      const hh = h * 0.6;
      g.fillStyle = col[1];
      roundRect(g, l.x, l.y - hh / 2, r.x - l.x, hh, hh / 2);
      g.fill();
      if (crit) { g.strokeStyle = '#fff6cf'; g.lineWidth = Math.max(1, hh * 0.18); g.stroke(); }
      this._diamond((l.x + r.x) / 2, l.y, hh * 0.9, col);
    } else {
      const grad = g.createLinearGradient(0, l.y - h / 2, 0, l.y + h / 2);
      grad.addColorStop(0, col[0]);
      grad.addColorStop(1, col[1]);
      g.fillStyle = grad;
      g.shadowColor = col[1];
      g.shadowBlur = (crit ? 18 : 8) * l.k * this.dpr;
      roundRect(g, l.x, l.y - h / 2, r.x - l.x, h, h * 0.45);
      g.fill();
      g.shadowBlur = 0;
      if (crit) {
        // 金：明るいふち取り＋両端の濃い帯＋中央の◆
        g.strokeStyle = '#fff8d8';
        g.lineWidth = Math.max(1.5, h * 0.16);
        roundRect(g, l.x, l.y - h / 2, r.x - l.x, h, h * 0.45);
        g.stroke();
        g.fillStyle = 'rgba(200,90,0,0.55)';
        const cap = Math.min(h * 0.9, (r.x - l.x) * 0.18);
        roundRect(g, l.x + h * 0.25, l.y - h * 0.28, cap, h * 0.56, h * 0.2); g.fill();
        roundRect(g, r.x - h * 0.25 - cap, l.y - h * 0.28, cap, h * 0.56, h * 0.2); g.fill();
        const cx = (l.x + r.x) / 2, s = h * 0.42;
        g.fillStyle = '#ffffff';
        g.beginPath(); g.moveTo(cx, l.y - s); g.lineTo(cx + s, l.y); g.lineTo(cx, l.y + s); g.lineTo(cx - s, l.y); g.closePath(); g.fill();
      } else {
        // タップ：ふちなし、上に細い光だけ
        g.fillStyle = 'rgba(255,255,255,0.5)';
        roundRect(g, l.x + h * 0.45, l.y - h * 0.3, r.x - l.x - h * 0.9, h * 0.14, h * 0.07);
        g.fill();
      }
      if (isEnd && !flick) {
        g.strokeStyle = 'rgba(255,255,255,0.6)';
        g.lineWidth = 1.5;
        roundRect(g, l.x, l.y - h / 2, r.x - l.x, h, h * 0.45);
        g.stroke();
      }
    }
    if (flick) {
      const cx = (l.x + r.x) / 2, cy = l.y - h * 1.15;
      const s = Math.max(6, h * 1.35);
      const dir = flick === 'left' ? -1 : flick === 'right' ? 1 : 0;
      g.fillStyle = crit ? COLORS.crit[0] : COLORS.flick[1];
      g.beginPath();
      g.moveTo(cx + dir * s * 0.9, cy - s * 0.9);
      g.lineTo(cx - s * 0.75 + dir * s * 0.2, cy + s * 0.15);
      g.lineTo(cx + s * 0.75 + dir * s * 0.2, cy + s * 0.15);
      g.closePath();
      g.fill();
      g.strokeStyle = 'rgba(255,255,255,0.85)';
      g.lineWidth = Math.max(1, h * 0.12);
      g.stroke();
    }
    // 想定運指：ノーツの下に L / R
    if (hand && this.showHands && u > 0.005) {
      const cx = (l.x + r.x) / 2, cy = l.y + h * 0.5 + Math.max(5, h * 0.55);
      const rr = Math.max(4.5, h * 0.5);
      g.globalAlpha *= 0.92;
      g.fillStyle = HAND_COL[hand] || '#ccc';
      g.beginPath(); g.arc(cx, cy, rr, 0, Math.PI * 2); g.fill();
      if (rr >= 6) {
        g.fillStyle = '#0a0e1d';
        g.font = `800 ${Math.round(rr * 1.3)}px "Segoe UI", sans-serif`;
        g.textAlign = 'center';
        g.textBaseline = 'middle';
        g.fillText(hand, cx, cy + 0.5);
      }
    }
    g.restore();
  }

  _diamond(x, y, s, col) {
    const g = this.g;
    g.fillStyle = col[0];
    g.strokeStyle = col[1];
    g.lineWidth = 2;
    g.beginPath(); g.moveTo(x, y - s); g.lineTo(x + s, y); g.lineTo(x, y + s); g.lineTo(x - s, y); g.closePath();
    g.fill(); g.stroke();
  }

  _drawFx() {
    const g = this.g, L = this.layout;
    const tnow = performance.now();
    this.fx = this.fx.filter((f) => tnow - f.at < 420);
    for (const f of this.fx) {
      const a = (tnow - f.at) / 420;
      const p = this._proj(0, f.x);
      const col = f.kind === 'crit' ? '255,205,80' : f.kind === 'flick' ? '255,90,170' : f.kind === 'trace' ? '200,255,110' : f.kind === 'tick' ? '120,255,190' : '120,230,255';
      const w = (L.fw / 6) * f.w;
      g.save();
      g.globalCompositeOperation = 'lighter';
      g.fillStyle = `rgba(${col},${0.4 * (1 - a)})`;
      g.beginPath();
      g.ellipse(p.x, p.y, w * (0.45 + a * 0.35), w * 0.12 * (0.6 + a), 0, 0, Math.PI * 2);
      g.fill();
      // 光の柱
      const ch = L.h * 0.2 * (1 - a * 0.5);
      const grad = g.createLinearGradient(0, p.y, 0, p.y - ch);
      grad.addColorStop(0, `rgba(${col},${0.32 * (1 - a)})`);
      grad.addColorStop(1, `rgba(${col},0)`);
      g.fillStyle = grad;
      g.fillRect(p.x - w / 2, p.y - ch, w, ch);
      g.restore();
    }
  }

  _drawHud(now, sec) {
    const g = this.g, L = this.layout, d = this.dpr;
    const sc = this.score;
    g.textAlign = 'center';
    if (sc && sc.combo >= 2) {
      g.fillStyle = 'rgba(255,255,255,0.85)';
      g.font = `700 ${Math.round(L.fw * 0.16)}px "Segoe UI", "Hiragino Sans", sans-serif`;
      g.fillText(String(sc.combo), L.cx + L.fw * 0.8, L.h * 0.42);
      g.font = `600 ${Math.round(L.fw * 0.045)}px "Segoe UI", sans-serif`;
      g.fillStyle = 'rgba(255,255,255,0.55)';
      g.fillText('COMBO', L.cx + L.fw * 0.8, L.h * 0.42 + L.fw * 0.07);
    }
    if (this.banner && performance.now() - this.banner.at < 500) {
      const b = this.banner;
      const col = { perfect: '#ffe17a', great: '#ff8fd1', good: '#7fe9ff', bad: '#9aa7c7', miss: '#8890a0' }[b.res];
      g.fillStyle = col;
      g.font = `800 ${Math.round(L.fw * 0.085)}px "Segoe UI", sans-serif`;
      g.fillText(b.res.toUpperCase(), L.cx, L.yj - L.h * 0.3);
    }
    g.textAlign = 'left';
    g.font = `600 ${Math.round(13 * d)}px "Hiragino Sans", "Yu Gothic UI", sans-serif`;
    g.fillStyle = 'rgba(255,255,255,0.75)';
    if (sec) g.fillText(sec.label, 14 * d, 22 * d);
    if (this.mode === 'play' && sc) {
      g.textAlign = 'right';
      g.fillText(`PERFECT ${sc.perfect}  GREAT ${sc.great}  GOOD ${sc.good}  BAD ${sc.bad}  MISS ${sc.miss}`, L.w - 14 * d, 22 * d);
    }
    void now;
  }

  _drawEmpty() {
    const g = this.g, L = this.layout;
    g.fillStyle = 'rgba(255,255,255,0.5)';
    g.textAlign = 'center';
    g.font = `600 ${Math.round(14 * (this.dpr || 1))}px "Hiragino Sans", "Yu Gothic UI", sans-serif`;
    g.fillText('ここに譜面のプレビューが出ます', L.cx, L.h * 0.45);
  }
}

function roundRect(g, x, y, w, h, r) {
  r = Math.max(0, Math.min(r, h / 2, Math.abs(w) / 2));
  g.beginPath();
  g.moveTo(x + r, y);
  g.lineTo(x + w - r, y);
  g.quadraticCurveTo(x + w, y, x + w, y + r);
  g.lineTo(x + w, y + h - r);
  g.quadraticCurveTo(x + w, y + h, x + w - r, y + h);
  g.lineTo(x + r, y + h);
  g.quadraticCurveTo(x, y + h, x, y + h - r);
  g.lineTo(x, y + r);
  g.quadraticCurveTo(x, y, x + r, y);
  g.closePath();
}
