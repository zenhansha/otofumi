// 基数2の複素FFT（その場で計算）。実数フレームは2本まとめて1回で変換する。
export class FFT {
  constructor(n) {
    if (n & (n - 1)) throw new Error('FFT size must be a power of 2');
    this.n = n;
    this.cos = new Float64Array(n / 2);
    this.sin = new Float64Array(n / 2);
    for (let i = 0; i < n / 2; i++) {
      this.cos[i] = Math.cos((-2 * Math.PI * i) / n);
      this.sin[i] = Math.sin((-2 * Math.PI * i) / n);
    }
    this.rev = new Uint32Array(n);
    const bits = Math.log2(n);
    for (let i = 0; i < n; i++) {
      let r = 0;
      for (let b = 0; b < bits; b++) r |= ((i >> b) & 1) << (bits - 1 - b);
      this.rev[i] = r;
    }
  }

  transform(re, im) {
    const n = this.n, rev = this.rev;
    for (let i = 0; i < n; i++) {
      const j = rev[i];
      if (j > i) {
        let t = re[i]; re[i] = re[j]; re[j] = t;
        t = im[i]; im[i] = im[j]; im[j] = t;
      }
    }
    for (let size = 2; size <= n; size <<= 1) {
      const half = size >> 1, step = n / size;
      for (let start = 0; start < n; start += size) {
        for (let k = 0, w = 0; k < half; k++, w += step) {
          const a = start + k, b = a + half;
          const wr = this.cos[w], wi = this.sin[w];
          const xr = re[b] * wr - im[b] * wi;
          const xi = re[b] * wi + im[b] * wr;
          re[b] = re[a] - xr; im[b] = im[a] - xi;
          re[a] += xr; im[a] += xi;
        }
      }
    }
  }

  // a, b: 実数フレーム（長さn）。magA, magB に 0..n/2 の振幅を書き込む。
  realPair(a, b, magA, magB, re, im) {
    const n = this.n;
    for (let i = 0; i < n; i++) { re[i] = a[i]; im[i] = b ? b[i] : 0; }
    this.transform(re, im);
    for (let k = 0; k <= n / 2; k++) {
      const j = (n - k) & (n - 1);
      const ar = (re[k] + re[j]) * 0.5, ai = (im[k] - im[j]) * 0.5;
      magA[k] = Math.hypot(ar, ai);
      if (magB) {
        const br = (im[k] + im[j]) * 0.5, bi = (re[j] - re[k]) * 0.5;
        magB[k] = Math.hypot(br, bi);
      }
    }
  }
}
