// 重い解析を画面と別のスレッドで動かす
import { analyzeAudio } from './analyze.js';

self.onmessage = (e) => {
  const { x } = e.data;
  try {
    const A = analyzeAudio(x, (stage, p) => self.postMessage({ type: 'progress', stage, p }));
    const F = A.features;
    const transfer = [A.fine.buffer, A.waveform.buffer];
    for (const k of Object.keys(F)) if (F[k] && F[k].buffer instanceof ArrayBuffer) transfer.push(F[k].buffer);
    self.postMessage({ type: 'done', A }, transfer);
  } catch (err) {
    self.postMessage({ type: 'error', message: String(err && err.stack || err) });
  }
};
