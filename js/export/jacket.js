// ジャケット画像（512×512）を曲の構成と譜面から作る
const SECTION_CSS = {
  intro: '#8a93a6', verse: '#4fd1a5', pre: '#56c2ff', chorus: '#ffcb47',
  inter: '#6f8bff', bridge: '#b77cff', outro: '#9b7cd6',
};

export function drawJacket(canvas, chart, title, artist) {
  const S = 512;
  canvas.width = S; canvas.height = S;
  const g = canvas.getContext('2d');
  let h = 0;
  for (const ch of (title || 'otofumi')) h = (h * 31 + ch.charCodeAt(0)) >>> 0;
  const hue = h % 360;
  const bg = g.createLinearGradient(0, 0, S, S);
  bg.addColorStop(0, `hsl(${hue},55%,14%)`);
  bg.addColorStop(1, `hsl(${(hue + 60) % 360},60%,8%)`);
  g.fillStyle = bg;
  g.fillRect(0, 0, S, S);
  // 曲の構成を同心円の帯に
  const dur = chart.duration || 1;
  const cx = S * 0.5, cy = S * 0.42;
  for (const s of chart.sections) {
    const a0 = -Math.PI / 2 + (s.t0 / dur) * Math.PI * 2, a1 = -Math.PI / 2 + (s.t1 / dur) * Math.PI * 2;
    g.strokeStyle = SECTION_CSS[s.kind] || '#888';
    g.globalAlpha = 0.35 + 0.6 * (s.intensity || 0.5);
    g.lineWidth = 18 + 26 * (s.intensity || 0.5);
    g.beginPath();
    g.arc(cx, cy, 150, a0 + 0.01, a1 - 0.01);
    g.stroke();
  }
  g.globalAlpha = 1;
  // ノーツを放射状の点に
  for (const n of chart.notes) {
    const a = -Math.PI / 2 + (n.t / dur) * Math.PI * 2;
    const r = 70 + (n.x / 12) * 50;
    g.fillStyle = n.crit ? '#ffd45a' : n.flick ? '#ff5aa8' : 'rgba(150,235,255,0.85)';
    g.beginPath();
    g.arc(cx + Math.cos(a) * r, cy + Math.sin(a) * r, n.crit ? 3 : 1.6, 0, Math.PI * 2);
    g.fill();
  }
  // 文字（下の帯）
  g.fillStyle = 'rgba(6,8,18,0.82)';
  g.fillRect(0, S * 0.76, S, S * 0.24);
  g.fillStyle = '#ffffff';
  g.textAlign = 'center';
  g.textBaseline = 'middle';
  let size = 44;
  const t = title || '無題';
  g.font = `800 ${size}px "Hiragino Sans", "Yu Gothic UI", "Noto Sans JP", sans-serif`;
  while (g.measureText(t).width > S * 0.9 && size > 18) { size -= 2; g.font = `800 ${size}px "Hiragino Sans", "Yu Gothic UI", "Noto Sans JP", sans-serif`; }
  g.fillText(t, S / 2, S * 0.845);
  if (artist) {
    g.font = '600 22px "Hiragino Sans", "Yu Gothic UI", "Noto Sans JP", sans-serif';
    g.fillStyle = 'rgba(255,255,255,0.75)';
    g.fillText(artist, S / 2, S * 0.93);
  }
  return canvas;
}
