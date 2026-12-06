// 難易度ごとの作り方の決まり
//   maxLevel   置いてよい細かさ：0=小節頭 1=拍 2=8分 3=16分/3連 4=6連
//   nps        いちばん盛り上がる区間での目安（1秒あたりのノーツ数、BPM160基準）
//   handGap    同じ手で続けて叩ける最短の間隔（秒）
//   move       片手が1秒に動ける最大のレーン数
//   trace      トレースを使う度合い（0〜1）
//   feats      音の種類ごとの特別な配置を使うか
export const DIFFS = {
  easy: {
    name: 'EASY', color: '#5fd38d',
    maxLevel: 1, minGapBeat: 0.95, minGapSec: 0.36, handGap: 0.5, move: 14,
    nps: 1.7, floor: 0.32,
    width: 5, chordRate: 0.0, holdMin: 2, holdQuant: 1, holdMax: 8, holdShare: 0.35,
    flickRate: 0.25, flickDirs: 0, trace: 0, traceFlick: 0, ticks: false, twin: 0,
    tapsDuringHold: 'none', maxRun: 99, layer: false,
    feats: { impact: 1, riser: 0, fill: 0, glide: 0, vibrato: 0, chop: 0, hats: 0, stab: 0 },
  },
  normal: {
    name: 'NORMAL', color: '#4fb3ff',
    maxLevel: 2, minGapBeat: 0.5, minGapSec: 0.22, handGap: 0.32, move: 18,
    nps: 3.0, floor: 0.27,
    width: 4, chordRate: 0.05, holdMin: 1.5, holdQuant: 2, holdMax: 8, holdShare: 0.3,
    flickRate: 0.35, flickDirs: 0, trace: 0, traceFlick: 0, ticks: false, twin: 0.12,
    tapsDuringHold: 'none', maxRun: 4, layer: false,
    feats: { impact: 1, riser: 0.5, fill: 0, glide: 0.4, vibrato: 0, chop: 0, hats: 0, stab: 0.3 },
  },
  hard: {
    name: 'HARD', color: '#ffc83d',
    maxLevel: 3, minGapBeat: 0.25, minGapSec: 0.13, handGap: 0.2, move: 26,
    nps: 4.8, floor: 0.22,
    width: 3, chordRate: 0.1, holdMin: 1, holdQuant: 4, holdMax: 8, holdShare: 0.28,
    flickRate: 0.45, flickDirs: 0.3, trace: 0.1, traceFlick: 0, ticks: true, twin: 0.25,
    tapsDuringHold: 'beats', maxRun: 4, run16Score: 0.55, layer: false,
    feats: { impact: 1, riser: 1, fill: 0.7, glide: 1, vibrato: 0.5, chop: 0.3, hats: 0, stab: 0.7 },
  },
  expert: {
    name: 'EXPERT', color: '#ff5a7a',
    maxLevel: 3, minGapBeat: 0.25, minGapSec: 0.085, handGap: 0.13, move: 34,
    nps: 7.0, floor: 0.16,
    width: 3, chordRate: 0.14, holdMin: 1, holdQuant: 4, holdMax: 8, holdShare: 0.25,
    flickRate: 0.55, flickDirs: 0.65, trace: 0.35, traceFlick: 0.3, ticks: true, twin: 0.35,
    tapsDuringHold: 'all', maxRun: 6, run16Score: 0.35, layer: true,
    feats: { impact: 1, riser: 1, fill: 1, glide: 1, vibrato: 1, chop: 1, hats: 0.4, stab: 1 },
  },
  master: {
    name: 'MASTER', color: '#c46bff',
    maxLevel: 4, minGapBeat: 1 / 6, minGapSec: 0.06, handGap: 0.1, move: 42,
    nps: 9.6, floor: 0.11,
    width: 3, chordRate: 0.18, holdMin: 1, holdQuant: 4, holdMax: 8, holdShare: 0.22,
    flickRate: 0.6, flickDirs: 0.8, trace: 0.55, traceFlick: 0.55, ticks: true, twin: 0.42,
    tapsDuringHold: 'all', maxRun: 999, layer: true,
    feats: { impact: 1, riser: 1, fill: 1, glide: 1, vibrato: 1, chop: 1, hats: 0.8, stab: 1 },
  },
  append: {
    name: 'APPEND', color: '#f0e6ff',
    maxLevel: 4, minGapBeat: 1 / 6, minGapSec: 0.055, handGap: 0.09, move: 48,
    nps: 10.4, floor: 0.1,
    width: 3, chordRate: 0.2, holdMin: 0.75, holdQuant: 4, holdMax: 8, holdShare: 0.3,
    flickRate: 0.7, flickDirs: 1, trace: 0.9, traceFlick: 0.9, ticks: true, twin: 0.6,
    tapsDuringHold: 'all', maxRun: 999, layer: true, append: true,
    feats: { impact: 1, riser: 1, fill: 1, glide: 1, vibrato: 1, chop: 1, hats: 1, stab: 1 },
  },
};

export const DIFF_ORDER = ['easy', 'normal', 'hard', 'expert', 'master', 'append'];

// 区間の種類ごとの色（ガイドの色名はUSCの色）
export const SECTION_STYLE = {
  intro: { guide: 'neutral', css: '#8a93a6' },
  verse: { guide: 'green', css: '#4fd1a5' },
  pre: { guide: 'cyan', css: '#56c2ff' },
  chorus: { guide: 'yellow', css: '#ffcb47' },
  inter: { guide: 'blue', css: '#6f8bff' },
  bridge: { guide: 'purple', css: '#b77cff' },
  outro: { guide: 'purple', css: '#9b7cd6' },
};
