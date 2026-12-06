// 難易度ごとの作り方の決まり
export const DIFFS = {
  easy: {
    name: 'EASY', color: '#5fd38d',
    maxLevel: 1,          // 置いてよい位置：0=小節頭 1=拍 2=8分 3=16分/3連
    minGapBeat: 0.95, minGapSec: 0.36,
    nps: 1.7, floor: 0.32,
    width: 5, chordRate: 0.0, holdMin: 2, holdQuant: 1, holdMax: 8,
    flickRate: 0.25, flickDirs: false, trace: false, ticks: false, twin: 0,
    tapsDuringHold: 'none', maxRun: 99,
  },
  normal: {
    name: 'NORMAL', color: '#4fb3ff',
    maxLevel: 2, minGapBeat: 0.5, minGapSec: 0.22,
    nps: 3.0, floor: 0.27,
    width: 4, chordRate: 0.06, holdMin: 1.5, holdQuant: 2, holdMax: 8,
    flickRate: 0.35, flickDirs: false, trace: false, ticks: false, twin: 0.12,
    tapsDuringHold: 'none', maxRun: 4,
  },
  hard: {
    name: 'HARD', color: '#ffc83d',
    maxLevel: 3, minGapBeat: 0.25, minGapSec: 0.13,
    nps: 4.6, floor: 0.22,
    width: 3, chordRate: 0.12, holdMin: 1, holdQuant: 4, holdMax: 8,
    flickRate: 0.45, flickDirs: 0.2, trace: false, ticks: true, twin: 0.28,
    tapsDuringHold: 'beats', maxRun: 4, run16Score: 0.55,
  },
  expert: {
    name: 'EXPERT', color: '#ff5a7a',
    maxLevel: 3, minGapBeat: 0.25, minGapSec: 0.09,
    nps: 6.6, floor: 0.17,
    width: 3, chordRate: 0.16, holdMin: 1, holdQuant: 4, holdMax: 8,
    flickRate: 0.55, flickDirs: 0.6, trace: true, ticks: true, twin: 0.38,
    tapsDuringHold: 'all', maxRun: 10,
  },
  master: {
    name: 'MASTER', color: '#c46bff',
    maxLevel: 3, minGapBeat: 0.25, minGapSec: 0.07,
    nps: 9.0, floor: 0.12,
    width: 3, chordRate: 0.2, holdMin: 1, holdQuant: 4, holdMax: 8,
    flickRate: 0.6, flickDirs: 0.8, trace: true, ticks: true, twin: 0.45,
    tapsDuringHold: 'all', maxRun: 999,
  },
};

export const DIFF_ORDER = ['easy', 'normal', 'hard', 'expert', 'master'];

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
