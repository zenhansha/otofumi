// 解析の流れをまとめる。重い部分（analyzeAudio）はWorkerで、軽い部分（analyzeGrid）は何度でもやり直せる。
import { SR, logSpectrogram, hpssMask, frameFeatures, fineOnsets, waveformPeaks } from './spectral.js';
import { melodyTrack, melodyNotes } from './melody.js';
import { analyzeTempo, findDownbeat } from './tempo.js';
import { analyzeStructure } from './structure.js';
import { buildSlots } from './slots.js';
import { detectEvents } from './events.js';

export function analyzeAudio(x, onProgress = () => {}) {
  const duration = x.length / SR;
  onProgress('スペクトルを計算中', 0.02);
  const spec = logSpectrogram(x, (p) => onProgress('スペクトルを計算中', 0.02 + 0.3 * p));
  onProgress('ドラムと伴奏を分離中', 0.34);
  const mask = hpssMask(spec.data, spec.T);
  onProgress('音の特徴を計算中', 0.55);
  const F = frameFeatures(spec, mask);
  onProgress('メロディを追跡中', 0.68);
  const mel = melodyTrack(F.harmMag, spec.T);
  F.pitch = mel.pitch;
  F.melStrength = mel.strength;
  delete F.harmMag;
  const notes = melodyNotes(mel.pitch, mel.strength, F.harm, spec.fps);
  onProgress('立ち上がりを1ms単位で検出中', 0.82);
  const fine = fineOnsets(x);
  const waveform = waveformPeaks(x);
  onProgress('解析完了', 1);
  return { features: F, fps: spec.fps, duration, fine, notes, waveform };
}

// opts: { bpm: 手入力のBPM, offsetMs: 全体のずらし, downbeatShift: 1拍目のずらし }
export function analyzeGrid(A, opts = {}) {
  const { features: F, fps, duration, fine, notes } = A;
  const tempo = analyzeTempo(F, fps, fine, duration, opts);
  let beats = tempo.beats;
  if (opts.offsetMs) beats = beats.map((t) => t + opts.offsetMs / 1000);
  // 少しでも負になる拍は落とす（曲頭より前には置けない）
  while (beats.length && beats[0] < -0.001) beats = beats.slice(1);
  let downbeat = findDownbeat(F, fps, beats);
  if (opts.downbeatShift) downbeat = (((downbeat + opts.downbeatShift) % 4) + 4) % 4;
  const structure = analyzeStructure(F, fps, beats, downbeat, duration, F.pitch);
  const slots = buildSlots(F, fps, beats, downbeat, notes, structure, tempo.onset, fine);
  const events = detectEvents(F, fps, beats, slots, notes, structure, tempo.first, tempo.last);
  return {
    bpm: tempo.bpm,
    mode: tempo.mode,
    segments: tempo.segments.map((s) => ({ t0: s.t0, t1: s.t1, bpm: 60 / s.P })),
    confidence: tempo.confidence,
    beats,
    downbeat,
    structure,
    slots,
    events,
    notes,
    duration,
    first: tempo.first,
    last: tempo.last,
  };
}
