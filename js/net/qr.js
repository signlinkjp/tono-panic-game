/**
 * SHOOTOUT 4 — 純JS SVG QRコード生成（Byte モード・Version 1〜6 自動選択）
 * 外部ライブラリ不要・オフラインでも動作する。
 */

const GF_EXP = new Uint8Array(512);
const GF_LOG = new Uint8Array(256);
(() => {
  let x = 1;
  for (let i = 0; i < 255; i += 1) {
    GF_EXP[i] = x;
    GF_LOG[x] = i;
    x <<= 1;
    if (x & 0x100) x ^= 0x11d;
  }
  for (let i = 255; i < 512; i += 1) GF_EXP[i] = GF_EXP[i - 255];
})();

function gfMul(a, b) {
  if (a === 0 || b === 0) return 0;
  return GF_EXP[GF_LOG[a] + GF_LOG[b]];
}

function rsGenerator(degree) {
  let poly = [1];
  for (let i = 0; i < degree; i += 1) {
    const next = new Array(poly.length + 1).fill(0);
    const factor = GF_EXP[i];
    for (let j = 0; j < poly.length; j += 1) {
      next[j] ^= poly[j];
      next[j + 1] ^= gfMul(poly[j], factor);
    }
    poly = next;
  }
  return poly;
}

function rsRemainder(data, ecCount) {
  const gen = rsGenerator(ecCount);
  const res = new Array(data.length + ecCount).fill(0);
  for (let i = 0; i < data.length; i += 1) res[i] = data[i];
  for (let i = 0; i < data.length; i += 1) {
    const coef = res[i];
    if (coef === 0) continue;
    for (let j = 1; j < gen.length; j += 1) {
      res[i + j] ^= gfMul(gen[j], coef);
    }
  }
  return res.slice(data.length);
}

/* ECC Level L (single block versions 1..6) */
const VERSIONS = [
  { ver: 1, size: 21, dataBytes: 19, ecBytes: 7, align: [] },
  { ver: 2, size: 25, dataBytes: 34, ecBytes: 10, align: [6, 18] },
  { ver: 3, size: 29, dataBytes: 55, ecBytes: 15, align: [6, 22] },
  { ver: 4, size: 33, dataBytes: 80, ecBytes: 20, align: [6, 26] },
  { ver: 5, size: 37, dataBytes: 108, ecBytes: 26, align: [6, 30] },
  { ver: 6, size: 41, dataBytes: 136, ecBytes: 18, blocks: 2, align: [6, 34] },
];

export function encodeQrMatrix(text) {
  const bytes = new TextEncoder().encode(String(text || ''));
  const spec = VERSIONS.find((v) => (v.blocks ? v.dataBytes : v.dataBytes) - 2 >= bytes.length) || VERSIONS[VERSIONS.length - 1];
  const size = spec.size;

  const bits = [];
  const pushBits = (val, len) => {
    for (let i = len - 1; i >= 0; i -= 1) bits.push((val >>> i) & 1);
  };

  pushBits(0b0100, 4); /* Byte mode */
  pushBits(bytes.length, 8);
  for (const b of bytes) pushBits(b, 8);

  const totalDataBits = spec.dataBytes * 8;
  for (let i = 0; i < 4 && bits.length < totalDataBits; i += 1) bits.push(0);
  while (bits.length % 8 !== 0) bits.push(0);

  const codewords = [];
  for (let i = 0; i < bits.length; i += 8) {
    let v = 0;
    for (let j = 0; j < 8; j += 1) v = (v << 1) | (bits[i + j] || 0);
    codewords.push(v);
  }
  const padBytes = [0xec, 0x11];
  let pi = 0;
  while (codewords.length < spec.dataBytes) {
    codewords.push(padBytes[pi % 2]);
    pi += 1;
  }

  let stream;
  if (spec.blocks === 2) {
    const half = spec.dataBytes / 2;
    const b1 = codewords.slice(0, half);
    const b2 = codewords.slice(half);
    const e1 = rsRemainder(b1, spec.ecBytes);
    const e2 = rsRemainder(b2, spec.ecBytes);
    stream = [];
    for (let i = 0; i < half; i += 1) stream.push(b1[i], b2[i]);
    for (let i = 0; i < spec.ecBytes; i += 1) stream.push(e1[i], e2[i]);
  } else {
    stream = codewords.concat(rsRemainder(codewords, spec.ecBytes));
  }

  const grid = Array.from({ length: size }, () => new Int8Array(size).fill(-1));
  const fixed = Array.from({ length: size }, () => new Uint8Array(size));

  const setFixed = (r, c, val) => {
    if (r >= 0 && r < size && c >= 0 && c < size) {
      grid[r][c] = val ? 1 : 0;
      fixed[r][c] = 1;
    }
  };

  const placeFinder = (r0, c0) => {
    for (let r = -1; r <= 7; r += 1) {
      for (let c = -1; c <= 7; c += 1) {
        const rr = r0 + r;
        const cc = c0 + c;
        if (rr < 0 || rr >= size || cc < 0 || cc >= size) continue;
        const on = r >= 0 && r <= 6 && c >= 0 && c <= 6 && (
          r === 0 || r === 6 || c === 0 || c === 6 || (r >= 2 && r <= 4 && c >= 2 && c <= 4)
        );
        setFixed(rr, cc, on ? 1 : 0);
      }
    }
  };

  placeFinder(0, 0);
  placeFinder(0, size - 7);
  placeFinder(size - 7, 0);

  if (spec.align.length) {
    for (const r of spec.align) {
      for (const c of spec.align) {
        if (fixed[r][c]) continue;
        for (let dr = -2; dr <= 2; dr += 1) {
          for (let dc = -2; dc <= 2; dc += 1) {
            const on = Math.abs(dr) === 2 || Math.abs(dc) === 2 || (dr === 0 && dc === 0);
            setFixed(r + dr, c + dc, on ? 1 : 0);
          }
        }
      }
    }
  }

  for (let i = 8; i < size - 8; i += 1) {
    setFixed(6, i, i % 2 === 0 ? 1 : 0);
    setFixed(i, 6, i % 2 === 0 ? 1 : 0);
  }
  setFixed(size - 8, 8, 1);

  /* Reserve format info cells */
  for (let i = 0; i < 9; i += 1) {
    if (i !== 6) {
      fixed[8][i] = 1;
      fixed[i][8] = 1;
    }
  }
  for (let i = 0; i < 8; i += 1) {
    fixed[8][size - 1 - i] = 1;
    fixed[size - 1 - i][8] = 1;
  }

  /* Place data bits */
  const allBits = [];
  for (const cw of stream) {
    for (let i = 7; i >= 0; i -= 1) allBits.push((cw >>> i) & 1);
  }
  let bitIdx = 0;
  let dir = -1;
  for (let col = size - 1; col > 0; col -= 2) {
    if (col === 6) col -= 1;
    for (let step = 0; step < size; step += 1) {
      const row = dir === -1 ? size - 1 - step : step;
      for (const c of [col, col - 1]) {
        if (!fixed[row][c]) {
          const b = bitIdx < allBits.length ? allBits[bitIdx] : 0;
          bitIdx += 1;
          const mask = (row + c) % 2 === 0 ? 1 : 0; /* Mask 0 */
          grid[row][c] = b ^ mask;
        }
      }
    }
    dir = -dir;
  }

  /* Format info for ECC-L (01) + Mask 0 (000) -> 15-bit BCH = 0x77c4 */
  const fmt = 0x77c4;
  for (let i = 0; i <= 5; i += 1) {
    const bit = (fmt >>> (14 - i)) & 1;
    grid[8][i] = bit;
    grid[size - 1 - i][8] = bit;
  }
  grid[8][7] = (fmt >>> 8) & 1;
  grid[8][8] = (fmt >>> 7) & 1;
  grid[7][8] = (fmt >>> 6) & 1;
  grid[size - 7][8] = (fmt >>> 8) & 1;
  for (let i = 9; i < 15; i += 1) {
    const bit = (fmt >>> (14 - i)) & 1;
    grid[14 - i][8] = bit;
    grid[8][size - 15 + i] = bit;
  }

  return grid;
}

export function renderQrSvg(text, { sizePx = 220 } = {}) {
  const matrix = encodeQrMatrix(text);
  const n = matrix.length;
  const pad = 4;
  const view = n + pad * 2;
  let rects = '';
  for (let r = 0; r < n; r += 1) {
    for (let c = 0; c < n; c += 1) {
      if (matrix[r][c] === 1) {
        rects += `<rect x="${c + pad}" y="${r + pad}" width="1" height="1"/>`;
      }
    }
  }
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${view} ${view}" width="${sizePx}" height="${sizePx}" shape-rendering="crispEdges" role="img" aria-label="QR Code"><rect width="${view}" height="${view}" fill="#fff"/><g fill="#111">${rects}</g></svg>`;
}
