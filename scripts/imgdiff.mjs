// 无依赖的 PNG 对比工具：解码两张 8 位 PNG，输出差异统计；加 --grid 时再打印第一张的粗粒度色块图。
// 用法：node scripts/imgdiff.mjs <a.png> <b.png> [--grid N]
import { readFileSync } from 'node:fs';
import { inflateSync } from 'node:zlib';

function decodePNG(buf) {
  let pos = 8, width = 0, height = 0, depth = 0, type = 0;
  const idat = [];
  while (pos < buf.length) {
    const len = buf.readUInt32BE(pos), name = buf.toString('latin1', pos + 4, pos + 8);
    const data = buf.subarray(pos + 8, pos + 8 + len);
    if (name === 'IHDR') {
      width = data.readUInt32BE(0); height = data.readUInt32BE(4); depth = data[8]; type = data[9];
      if (data[12] !== 0) throw new Error('不支持隔行 PNG');
    } else if (name === 'IDAT') idat.push(data);
    else if (name === 'IEND') break;
    pos += 12 + len;
  }
  const ch = { 0: 1, 2: 3, 4: 2, 6: 4 }[type];
  if (depth !== 8 || !ch) throw new Error(`不支持的 PNG 格式 depth=${depth} type=${type}`);
  const raw = inflateSync(Buffer.concat(idat)), stride = width * ch, out = Buffer.alloc(stride * height);
  for (let y = 0; y < height; y++) {
    const f = raw[y * (stride + 1)], src = y * (stride + 1) + 1, dst = y * stride;
    for (let x = 0; x < stride; x++) {
      const a = x >= ch ? out[dst + x - ch] : 0, b = y ? out[dst + x - stride] : 0;
      const c = x >= ch && y ? out[dst + x - stride - ch] : 0;
      let v = raw[src + x];
      if (f === 1) v += a; else if (f === 2) v += b; else if (f === 3) v += (a + b) >> 1;
      else if (f === 4) { const p = a + b - c, pa = Math.abs(p - a), pb = Math.abs(p - b), pc = Math.abs(p - c); v += pa <= pb && pa <= pc ? a : pb <= pc ? b : c; }
      out[dst + x] = v & 255;
    }
  }
  return { width, height, ch, data: out };
}
const stats = img => {
  const { width, height, ch, data } = img, n = width * height, sum = [0, 0, 0];
  let dark = 0;
  for (let i = 0; i < n; i++) {
    const r = data[i * ch], g = data[i * ch + 1], b = data[i * ch + 2];
    sum[0] += r; sum[1] += g; sum[2] += b;
    if (r + g + b < 48) dark++;
  }
  return { width, height, mean: sum.map(v => +(v / n).toFixed(1)), nearBlackPct: +(dark / n * 100).toFixed(1) };
};
const [fa, fb, ...rest] = process.argv.slice(2);
if (!fa || !fb) { console.error('用法：node scripts/imgdiff.mjs <a.png> <b.png> [--grid N]'); process.exit(2); }
const A = decodePNG(readFileSync(fa)), B = decodePNG(readFileSync(fb));
const report = { a: stats(A), b: stats(B) };
if (A.width === B.width && A.height === B.height && A.ch === B.ch) {
  const n = A.width * A.height;
  let abs = 0, over16 = 0, over64 = 0;
  for (let i = 0; i < n; i++) {
    const d = Math.max(Math.abs(A.data[i * A.ch] - B.data[i * B.ch]), Math.abs(A.data[i * A.ch + 1] - B.data[i * B.ch + 1]), Math.abs(A.data[i * A.ch + 2] - B.data[i * B.ch + 2]));
    abs += Math.abs(A.data[i * A.ch] - B.data[i * B.ch]) + Math.abs(A.data[i * A.ch + 1] - B.data[i * B.ch + 1]) + Math.abs(A.data[i * A.ch + 2] - B.data[i * B.ch + 2]);
    if (d > 16) over16++;
    if (d > 64) over64++;
  }
  report.diff = { meanAbs: +(abs / (n * 3)).toFixed(2), over16Pct: +(over16 / n * 100).toFixed(2), over64Pct: +(over64 / n * 100).toFixed(2) };
} else report.diff = '尺寸或通道不同，无法逐像素比较';
console.log(JSON.stringify(report));
const gi = rest.indexOf('--grid');
if (gi >= 0) {
  const cols = Number(rest[gi + 1]) || 16, rows = Math.round(cols * A.height / A.width / 2) * 2 || 9;
  for (let r = 0; r < rows; r++) {
    let line = '';
    for (let c = 0; c < cols; c++) {
      const s = [0, 0, 0];
      let n = 0;
      for (let y = Math.floor(r * A.height / rows); y < Math.floor((r + 1) * A.height / rows); y += 4)
        for (let x = Math.floor(c * A.width / cols); x < Math.floor((c + 1) * A.width / cols); x += 4) {
          const i = (y * A.width + x) * A.ch; s[0] += A.data[i]; s[1] += A.data[i + 1]; s[2] += A.data[i + 2]; n++;
        }
      line += s.map(v => Math.round(v / n).toString(16).padStart(2, '0')).join('') + ' ';
    }
    console.log(line);
  }
}
