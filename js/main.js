// 画面のつなぎ込み
import { analyzeGrid } from './analysis/analyze.js';
import { generateChart } from './chart/generate.js';
import { DIFFS, DIFF_ORDER } from './chart/difficulty.js';
import { EVENT_INFO } from './analysis/events.js';
import { GIMMICK_INFO } from './chart/gimmick.js';
import { uscString } from './export/usc.js';
import { toSUS } from './export/sus.js';
import { drawJacket } from './export/jacket.js';
import { makeZip } from './export/zip.js';
import { Player } from './player/player.js';
import { Timeline } from './ui/timeline.js';
import { synthSong } from './demo/synth.js';
import { drawOverview } from './ui/overview.js';

const $ = (id) => document.getElementById(id);
const saved = JSON.parse(localStorage.getItem('otofumi') || '{}');
const state = {
  A: null, G: null, chart: null, levels: {},
  diff: saved.diff || 'master', gimmick: saved.gimmick ?? 2, seed: 1,
  buffer: null, gridOpts: {}, fileBase: 'otofumi',
};
const save = () => localStorage.setItem('otofumi', JSON.stringify({
  diff: state.diff, gimmick: state.gimmick, speed: player.speed, volM: player.musicVol, volS: player.sfxVol,
  hands: player.showHands,
}));

// 再生中に出す「どんな音 → どう置いた」
let whyItems = [];
let lastCap = null;
const fmt = (t) => `${Math.floor(t / 60)}:${String(Math.floor(t % 60)).padStart(2, '0')}`;
const timeline = new Timeline($('timeline'), (t) => player.seek(t));
const player = new Player($('game'), {
  onTime: (t) => {
    timeline.setTime(Math.max(0, t));
    const d = state.chart ? state.chart.duration : 0;
    const txt = `${fmt(Math.max(0, t))} / ${fmt(d)}`;
    if ($('timeV').textContent !== txt) $('timeV').textContent = txt;
    showWhy(t);
  },
  onEnd: () => { $('playBtn').textContent = '▶'; },
});
player.speed = saved.speed || 9;
player.showHands = saved.hands ?? true;
$('showHands').checked = player.showHands;
player.setVolumes(saved.volM ?? 0.8, saved.volS ?? 0.7);
$('speed').value = player.speed; $('speedV').textContent = (+player.speed).toFixed(1);
$('volM').value = player.musicVol; $('volS').value = player.sfxVol;

// ---------- 読み込み ----------
const drop = $('drop');
$('pickBtn').onclick = () => $('file').click();
$('file').onchange = (e) => { const f = e.target.files[0]; if (f) loadFile(f); e.target.value = ''; };
drop.addEventListener('dragover', (e) => { e.preventDefault(); drop.classList.add('over'); });
drop.addEventListener('dragleave', () => drop.classList.remove('over'));
drop.addEventListener('drop', (e) => {
  e.preventDefault(); drop.classList.remove('over');
  const f = e.dataTransfer.files[0];
  if (f) loadFile(f);
});
document.body.addEventListener('dragover', (e) => e.preventDefault());
document.body.addEventListener('drop', (e) => { e.preventDefault(); const f = e.dataTransfer.files[0]; if (f) loadFile(f); });
$('demoBtn').onclick = loadDemo;
$('helpBtn').onclick = () => $('help').showModal();

function showProgress(title, p, stage = '') {
  $('progress').hidden = false;
  $('progTitle').textContent = title;
  $('progFill').style.width = `${Math.round(p * 100)}%`;
  $('progStage').textContent = stage;
}

async function loadFile(file) {
  player.pause();
  state.fileBase = file.name.replace(/\.[^.]+$/, '');
  $('title').value = state.fileBase;
  $('artist').value = '';
  showProgress(`「${state.fileBase}」を読み込み中`, 0.01, '音声をデコードしています');
  $('work').hidden = true;
  let buffer;
  try {
    const arr = await file.arrayBuffer();
    const dec = new OfflineAudioContext(2, 1, 44100);
    buffer = await dec.decodeAudioData(arr);
  } catch (err) {
    showProgress('このファイルは読み込めませんでした', 0, 'mp3 / wav / ogg / m4a などの音声ファイルを選んでください');
    console.error(err);
    return;
  }
  const x = await toMono22k(buffer);
  runAnalysis(x, buffer);
}

async function toMono22k(buffer) {
  const len = Math.ceil(buffer.duration * 22050);
  const oc = new OfflineAudioContext(1, len, 22050);
  const src = oc.createBufferSource();
  src.buffer = buffer;
  src.connect(oc.destination);
  src.start();
  const r = await oc.startRendering();
  return r.getChannelData(0).slice();
}

function loadDemo() {
  player.pause();
  state.fileBase = 'サンプル曲';
  $('title').value = 'サンプル曲';
  $('artist').value = 'オトフミ';
  showProgress('サンプル曲を作っています', 0.01);
  setTimeout(() => {
    const song = synthSong({ tempo: [{ bar: 0, bpm: 168 }], offset: 0.62, seed: 21 });
    const ctx = new OfflineAudioContext(1, 1, 22050);
    const buffer = ctx.createBuffer(1, song.x.length, 22050);
    buffer.copyToChannel(song.x, 0);
    runAnalysis(song.x.slice(), buffer);
  }, 30);
}

function runAnalysis(x, buffer) {
  state.buffer = buffer;
  state.gridOpts = {};
  showProgress(`「${state.fileBase}」を解析中`, 0.02, '準備中');
  const worker = new Worker(new URL('./analysis/worker.js', import.meta.url), { type: 'module' });
  const t0 = performance.now();
  worker.onmessage = (e) => {
    const m = e.data;
    if (m.type === 'progress') showProgress(`「${state.fileBase}」を解析中`, m.p * 0.92, m.stage);
    else if (m.type === 'done') {
      worker.terminate();
      state.A = m.A;
      showProgress(`「${state.fileBase}」を解析中`, 0.96, '拍・構成を決めています');
      setTimeout(() => {
        afterAnalysis();
        console.info(`解析 ${(performance.now() - t0).toFixed(0)}ms`);
      }, 20);
    } else if (m.type === 'error') {
      worker.terminate();
      showProgress('解析に失敗しました', 0, m.message.split('\n')[0]);
      console.error(m.message);
    }
  };
  worker.onerror = (e) => showProgress('解析に失敗しました', 0, e.message || '');
  worker.postMessage({ x }, [x.buffer]);
}

function afterAnalysis() {
  const keepT = player.now();
  state.G = analyzeGrid(state.A, state.gridOpts);
  const G = state.G;
  $('progress').hidden = true;
  $('work').hidden = false;
  drop.classList.add('compact');
  $('bpmV').textContent = G.mode === 'segments' ? G.segments.map((s) => s.bpm.toFixed(1)).join('→') : formatBpm(G.bpm);
  $('confV').textContent = `${Math.round(G.confidence * 100)}%`;
  $('durV').textContent = fmt(G.duration);
  let note = '';
  if (G.mode === 'segments') note = `途中でテンポが変わる曲として解析しました（${G.segments.length}区間）。`;
  if (G.confidence < 0.75) note += '拍が取りにくい曲です。正しいBPMがわかるなら手で入れると良くなります。';
  $('tempoNote').textContent = note;
  $('tempoNote').hidden = !note;
  timeline.setData({ duration: G.duration, waveform: state.A.waveform, sections: G.structure.sections });
  if (player.buffer !== state.buffer) player.setAudio(state.buffer);
  state.levels = {};
  regenerate();
  if (keepT > 0) player.seek(Math.min(keepT, G.duration));
}

const formatBpm = (b) => (Math.abs(b - Math.round(b)) < 0.005 ? String(Math.round(b)) : b.toFixed(2));

// ---------- 譜面 ----------
const diffBox = $('diffs');
for (const k of DIFF_ORDER) {
  const b = document.createElement('button');
  b.type = 'button';
  b.dataset.k = k;
  b.style.setProperty('--c', DIFFS[k].color);
  b.innerHTML = `${DIFFS[k].name}<span class="lv">–</span>`;
  b.onclick = () => { state.diff = k; save(); regenerate(); };
  diffBox.appendChild(b);
}
const setSeg = (box, v) => { for (const b of box.querySelectorAll('button')) b.classList.toggle('on', b.dataset.v === String(v)); };
setSeg($('gimmick'), state.gimmick);
$('gimmick').onclick = (e) => {
  const b = e.target.closest('button'); if (!b) return;
  state.gimmick = +b.dataset.v; setSeg($('gimmick'), state.gimmick); save(); state.levels = {}; regenerate();
};
$('reroll').onclick = () => { state.seed++; state.levels = {}; regenerate(); };
$('title').oninput = $('artist').oninput = () => { if (state.chart) { state.chart.meta.title = $('title').value; state.chart.meta.artist = $('artist').value; } };

function genOpts(diff) {
  return { difficulty: diff, gimmick: state.gimmick, seed: state.seed, title: $('title').value, artist: $('artist').value };
}

function regenerate() {
  if (!state.G) return;
  const chart = generateChart(state.G, genOpts(state.diff));
  state.chart = chart;
  state.levels[state.diff] = chart.meta.level;
  player.setChart(chart);
  timeline.setChart(chart);
  for (const b of diffBox.children) b.classList.toggle('on', b.dataset.k === state.diff);
  $('seedV').textContent = `パターン ${state.seed}`;
  const s = chart.stats;
  const cells = [['推定Lv', chart.meta.level], ['コンボ', s.combo], ['フリック', s.flicks], ['ロング', s.holds], ['中継点', s.ticks], ['トレース', s.traces], ['トレースフリック', s.traceFlicks], ['金', s.crits], ['飾りライン', s.guides], ['速度変化', Math.max(0, chart.groups[0].changes.length - 1)]];
  $('stats').innerHTML = cells.map(([k, v]) => `<div><span class="k">${k}</span><span class="v">${v}</span></div>`).join('');
  renderWhy(chart);
  updateLevels();
}

// ---------- どんな音 → どう置いた ----------
const esc = (s) => String(s).replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c]);
function renderWhy(chart) {
  const list = (items, info, cls, box) => {
    const byType = new Map();
    for (const r of items) {
      if (!info[r.type]) continue;
      if (!byType.has(r.type)) byType.set(r.type, []);
      byType.get(r.type).push(r);
    }
    const rows = [...byType.entries()].sort((a, b) => a[1][0].t0 - b[1][0].t0);
    box.innerHTML = rows.map(([type, rs]) => {
      const i = info[type];
      return `<button type="button" class="why-row ${cls}" data-type="${type}" data-cls="${cls}"><span class="snd">${esc(i.sound)}</span><span class="nt">${esc(i.note || i.effect)}</span><span class="cnt">${rs.length}か所</span></button>`;
    }).join('');
    for (const b of box.querySelectorAll('button')) {
      const rs = byType.get(b.dataset.type);
      let k = -1;
      b.onclick = () => {
        k = (k + 1) % rs.length;
        player.seek(Math.max(0, rs[k].t0 - 1.2));
        b.querySelector('.cnt').textContent = `${k + 1} / ${rs.length}`;
      };
    }
  };
  list(chart.reasons || [], EVENT_INFO, 'nt', $('whyNotes'));
  list(chart.effects || [], GIMMICK_INFO, 'fx', $('whyFx'));
  // 再生中の字幕用（ノーツの理由を優先、ギミックは別に）
  whyItems = [
    ...(chart.reasons || []).filter((r) => EVENT_INFO[r.type] && !['vocal', 'drums'].includes(r.type)).map((r) => ({ t0: r.t0, t1: r.t1, snd: EVENT_INFO[r.type].sound, nt: EVENT_INFO[r.type].note, fx: false })),
    ...(chart.effects || []).filter((r) => GIMMICK_INFO[r.type] && !['mirror', 'ribbon', 'rain', 'converge'].includes(r.type)).map((r) => ({ t0: r.t0, t1: r.t1, snd: GIMMICK_INFO[r.type].sound, nt: GIMMICK_INFO[r.type].effect, fx: true })),
  ].sort((a, b) => a.t0 - b.t0);
  lastCap = null;
}
function showWhy(t) {
  let cur = null;
  // いま鳴っている（直前に始まった）ものの中で一番新しいもの
  for (const w of whyItems) {
    if (w.t0 > t + 0.05) break;
    if (t <= Math.max(w.t1, w.t0 + 0.9) + 0.25) cur = w;
  }
  if (cur === lastCap) return;
  lastCap = cur;
  const cap = $('whyCap');
  cap.hidden = !cur;
  if (!cur) return;
  cap.classList.toggle('fx', cur.fx);
  cap.querySelector('.snd').textContent = cur.snd;
  cap.querySelector('.nt').textContent = cur.nt;
}

// 他の難易度のレベルは後から計算して表示
let lvTimer = 0;
function updateLevels() {
  clearTimeout(lvTimer);
  const paint = () => {
    for (const b of diffBox.children) {
      const lv = state.levels[b.dataset.k];
      b.querySelector('.lv').textContent = lv ?? '–';
    }
  };
  paint();
  const todo = DIFF_ORDER.filter((k) => state.levels[k] === undefined);
  if (!todo.length) return;
  lvTimer = setTimeout(() => {
    const k = todo[0];
    state.levels[k] = generateChart(state.G, genOpts(k)).meta.level;
    updateLevels();
  }, 60);
}

$('overviewBtn').onclick = () => {
  if (!state.chart) return;
  const c = state.chart;
  $('ovTitle').textContent = `譜面の全体図　${$('title').value}　${c.meta.diffName} Lv${c.meta.level}`;
  drawOverview($('ovCanvas'), c, { hands: player.showHands });
  $('overview').showModal();
};

// ---------- BPM・タイミングの手直し ----------
$('bpmHalf').onclick = () => { $('bpmIn').value = ((+$('bpmIn').value || state.G.bpm) / 2).toFixed(3); };
$('bpmDouble').onclick = () => { $('bpmIn').value = ((+$('bpmIn').value || state.G.bpm) * 2).toFixed(3); };
$('dbShift').onclick = () => { state.gridOpts.downbeatShift = ((state.gridOpts.downbeatShift || 0) + 1) % 4; afterAnalysis(); };
$('regrid').onclick = () => {
  const bpm = parseFloat($('bpmIn').value);
  state.gridOpts.bpm = bpm > 0 ? bpm : undefined;
  state.gridOpts.offsetMs = parseFloat($('offIn').value) || 0;
  afterAnalysis();
};
$('resetGrid').onclick = () => { state.gridOpts = {}; $('bpmIn').value = ''; $('offIn').value = 0; afterAnalysis(); };

// ---------- 再生 ----------
$('playBtn').onclick = togglePlay;
async function togglePlay() {
  if (!state.chart) return;
  if (player.playing) { player.pause(); $('playBtn').textContent = '▶'; }
  else { await player.play(); $('playBtn').textContent = '❚❚'; }
}
window.addEventListener('keydown', (e) => {
  if (e.code !== 'Space' || /INPUT|TEXTAREA|SELECT|BUTTON/.test(e.target.tagName)) return;
  e.preventDefault();
  togglePlay();
});
$('mode').onclick = (e) => {
  const b = e.target.closest('button'); if (!b) return;
  setSeg($('mode'), b.dataset.v);
  player.setMode(b.dataset.v);
  $('stageHint').hidden = b.dataset.v !== 'play';
};
$('showHands').onchange = () => { player.showHands = $('showHands').checked; save(); };
$('speed').oninput = (e) => { player.speed = +e.target.value; $('speedV').textContent = (+e.target.value).toFixed(1); save(); };
$('volM').oninput = $('volS').oninput = () => { player.setVolumes(+$('volM').value, +$('volS').value); save(); };

// ---------- 書き出し ----------
const safe = (s) => (s || 'otofumi').replace(/[\\/:*?"<>|]/g, '_').slice(0, 60);
function download(blob, name) {
  const a = document.createElement('a');
  a.href = URL.createObjectURL(blob);
  a.download = name;
  document.body.appendChild(a);
  a.click();
  setTimeout(() => { URL.revokeObjectURL(a.href); a.remove(); }, 1000);
}
const baseName = (c) => `${safe($('title').value || state.fileBase)}_${c.meta.diffName}`;
$('exUsc').onclick = () => state.chart && download(new Blob([uscString(state.chart)], { type: 'application/json' }), `${baseName(state.chart)}.usc`);
$('exSus').onclick = () => state.chart && download(new Blob([toSUS(state.chart)], { type: 'text/plain' }), `${baseName(state.chart)}.sus`);
$('exJacket').onclick = () => {
  if (!state.chart) return;
  const cv = drawJacket(document.createElement('canvas'), state.chart, $('title').value, $('artist').value);
  cv.toBlob((b) => download(b, `${safe($('title').value)}_jacket.png`), 'image/png');
};
$('exZip').onclick = async () => {
  if (!state.G) return;
  const files = [];
  for (const k of DIFF_ORDER) {
    const c = generateChart(state.G, genOpts(k));
    files.push({ name: `${baseName(c)}.usc`, data: uscString(c) });
    files.push({ name: `sus/${baseName(c)}.sus`, data: toSUS(c) });
  }
  const cv = drawJacket(document.createElement('canvas'), state.chart, $('title').value, $('artist').value);
  const png = await new Promise((res) => cv.toBlob(res, 'image/png'));
  files.push({ name: 'jacket.png', data: new Uint8Array(await png.arrayBuffer()) });
  const g = state.G;
  files.push({
    name: 'はじめに読んでね.txt',
    data: [
      `曲名: ${$('title').value}`,
      `BPM: ${g.mode === 'segments' ? g.segments.map((s) => s.bpm.toFixed(3)).join(' → ') : g.bpm.toFixed(3)}`,
      `ギミック: ${['なし', '控えめ', 'ふつう', '全開'][state.gimmick]} / パターン ${state.seed}`,
      '',
      '・.usc は MikuMikuWorld for Chart Cyanvas で開いて手直しできます。',
      '・Chart Cyanvas に .usc と元の音源・jacket.png を上げると Sonolus で遊べます。',
      '・譜面は曲の頭（0秒）にぴったり合わせてあるので、音源のオフセットは0のままで大丈夫です。',
      '・最初の数拍は曲頭から1小節目までの「つなぎ」で、BPMが少し違うことがあります（遊ぶ人には見えません）。',
    ].join('\r\n'),
  });
  download(makeZip(files), `${safe($('title').value)}_譜面.zip`);
};

// 開発用：コンソールから中身を見られるように
window.otofumi = { state, player };
