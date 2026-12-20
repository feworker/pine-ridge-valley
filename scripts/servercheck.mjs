// 无浏览器、无第三方依赖的服务端自检。端口从 12490 起，避免与 roomcheck 冲突。
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { createHash } from 'node:crypto';
import http from 'node:http';
import net from 'node:net';
import { mkdtemp, mkdir, rm, symlink, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { gunzipSync, brotliDecompressSync } from 'node:zlib';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const port = Number(process.env.PRV_CHECK_PORT || 12490);
const origin = `http://127.0.0.1:${port}`;
const temp = await mkdtemp(join(tmpdir(), 'prv-servercheck-'));
const web = join(temp, 'public');
await mkdir(join(web, 'assets'), { recursive: true });
const index = Buffer.from('<!doctype html><meta charset="utf-8"><title>ServerCheck</title>\n' + '松岭山谷 '.repeat(100));
const picture = Buffer.from('fake-webp-' + '图片数据'.repeat(100));
const audio = Buffer.from('fake-mp3-' + '声音数据'.repeat(100));
const plain = Buffer.from('no content hash\n' + 'cache me carefully '.repeat(100));
const large = Buffer.alloc(1024 * 1024 + 37, 0x5a);
const chinese = Buffer.from('中文文件名内容');
await writeFile(join(web, 'index.html'), index);
await writeFile(join(web, 'assets/a-0123abcd.webp'), picture);
await writeFile(join(web, 'assets/0123456789abcdef.mp3'), audio);
await writeFile(join(web, 'assets/plain.txt'), plain);
await writeFile(join(web, 'assets/large.bin'), large);
await writeFile(join(web, 'assets/地图.txt'), chinese);
await writeFile(join(temp, 'outside.html'), 'outside');
await symlink(join(temp, 'outside.html'), join(web, 'assets/link.html'));

const child = spawn(process.execPath, [join(root, 'server.js')], {
  cwd: root,
  env: { ...process.env, PORT: String(port), PRV_ROOT: web, PRV_TRACE_MAPS: '1' },
  stdio: ['ignore', 'pipe', 'pipe'],
});
let log = '';
child.stdout.on('data', data => { log += data.toString(); });
child.stderr.on('data', data => { log += data.toString(); });
const started = performance.now();
const result = { port, checks: [], timings: {}, responses: {} };
let ws;
const pass = name => { result.checks.push({ name, ok: true }); };
const request = (path, options = {}) => new Promise((resolvePromise, reject) => {
  const req = http.request(origin + path, {
    method: options.method || 'GET', headers: options.headers || {},
  }, response => {
    const chunks = [];
    response.on('data', chunk => chunks.push(chunk));
    response.on('end', () => resolvePromise({
      response: { statusCode: response.statusCode, headers: new Headers(response.headers) },
      body: Buffer.concat(chunks),
    }));
  });
  req.on('error', reject);
  req.end();
});
const rawStatus = path => new Promise((resolvePromise, reject) => {
  const socket = net.connect(port, '127.0.0.1');
  let data = '';
  socket.on('connect', () => socket.write(`GET ${path} HTTP/1.1\r\nHost: localhost\r\nConnection: close\r\n\r\n`));
  socket.on('data', chunk => { data += chunk.toString('latin1'); });
  socket.on('end', () => resolvePromise(Number(data.split('\r\n')[0].split(' ')[1])));
  socket.on('error', reject);
});
const sleep = ms => new Promise(resolve => setTimeout(resolve, ms));
function connect(url) {
  return new Promise((resolvePromise, reject) => {
    const socket = new WebSocket(url);
    socket.addEventListener('open', () => resolvePromise(socket), { once: true });
    socket.addEventListener('error', () => reject(new Error('WebSocket connection failed')), { once: true });
  });
}

try {
  let healthy = false;
  for (let i = 0; i < 600; i++) {
    try { if ((await fetch(origin + '/health')).ok) { healthy = true; break; } } catch {}
    await sleep(50);
  }
  assert.ok(healthy, 'server did not become healthy');
  result.timings.startupMs = +(performance.now() - started).toFixed(1);
  assert.ok(!log.includes('arena built'), 'an arena was built during startup');
  pass('startup builds no arenas');

  const identity = await request('/');
  assert.equal(identity.response.statusCode, 200);
  assert.equal(identity.response.headers.get('content-type'), 'text/html; charset=utf-8');
  assert.equal(identity.response.headers.get('cache-control'), 'no-cache');
  assert.equal(identity.body.compare(index), 0);
  assert.equal(identity.response.headers.get('vary'), 'Accept-Encoding');
  const etag = identity.response.headers.get('etag');
  assert.match(etag, /^"[A-Za-z0-9_-]+"$/);
  result.responses.index = {
    bytes: identity.body.length, etag,
    cacheControl: identity.response.headers.get('cache-control'),
    contentType: identity.response.headers.get('content-type'),
  };
  pass('index bytes, MIME and no-cache policy');

  const notModified = await request('/', { headers: { 'If-None-Match': etag } });
  assert.equal(notModified.response.statusCode, 304);
  assert.equal(notModified.body.length, 0);
  assert.equal(notModified.response.headers.get('etag'), etag);
  pass('ETag conditional request returns 304');

  for (const [encoding, decoder] of [['gzip', gunzipSync], ['br', brotliDecompressSync]]) {
    const compressed = await request('/assets/a-0123abcd.webp', { headers: { 'Accept-Encoding': encoding } });
    assert.equal(compressed.response.statusCode, 200);
    assert.equal(compressed.response.headers.get('content-encoding'), encoding);
    assert.equal(compressed.response.headers.get('cache-control'), 'public, max-age=31536000, immutable');
    assert.equal(compressed.response.headers.get('content-type'), 'image/webp');
    assert.equal(decoder(compressed.body).compare(picture), 0);
    result.responses[encoding] = {
      bytes: compressed.body.length,
      contentType: compressed.response.headers.get('content-type'),
      cacheControl: compressed.response.headers.get('cache-control'),
    };
    pass(`${encoding} negotiation preserves bytes and hashed cache policy`);
  }

  const audioResponse = await request('/assets/0123456789abcdef.mp3', { headers: { 'Accept-Encoding': 'gzip' } });
  assert.equal(audioResponse.response.headers.get('cache-control'), 'public, max-age=31536000, immutable');
  assert.equal(audioResponse.response.headers.get('content-type'), 'audio/mpeg');
  assert.equal(gunzipSync(audioResponse.body).compare(audio), 0);
  pass('audio MIME and gzip bytes');

  const plainResponse = await request('/assets/plain.txt');
  assert.equal(plainResponse.response.headers.get('cache-control'), 'no-cache');
  assert.ok(plainResponse.response.headers.get('etag'));
  assert.equal(plainResponse.body.compare(plain), 0);
  const largeResponse = await request('/assets/large.bin');
  assert.equal(largeResponse.body.length, large.length);
  assert.equal(createHash('sha256').update(largeResponse.body).digest('hex'), createHash('sha256').update(large).digest('hex'));
  const chineseResponse = await request('/assets/' + encodeURIComponent('地图.txt'));
  assert.equal(chineseResponse.response.statusCode, 200);
  assert.equal(chineseResponse.body.compare(chinese), 0);
  pass('unhashed, >1 MiB and percent-encoded Chinese files');

  const head = await request('/assets/a-0123abcd.webp', { method: 'HEAD', headers: { 'Accept-Encoding': 'gzip' } });
  assert.equal(head.response.statusCode, 200);
  assert.equal(head.body.length, 0);
  assert.equal(Number(head.response.headers.get('content-length')), result.responses.gzip.bytes);
  pass('HEAD headers without body');

  for (const [path, status] of [
    ['/missing', 404], ['/assets/missing.webp', 404], ['/assets/link.html', 403],
  ]) {
    const response = await request(path);
    assert.equal(response.response.statusCode, status, `${path}: ${response.response.statusCode}`);
  }
  for (const path of ['/../server.js', '/%2e%2e/server.js', '/assets/%2e%2e/%2e%2e/server.js', '/assets/%252e%252e/server.js']) {
    assert.equal(await rawStatus(path), 403, path);
  }
  pass('unknown paths, traversal and escaping symlink rejected');

  ws = await connect(`ws://127.0.0.1:${port}/room`);
  const inbox = [];
  let waiter;
  ws.addEventListener('message', event => {
    const packet = JSON.parse(event.data);
    if (waiter) { const resolveWaiter = waiter; waiter = null; resolveWaiter(packet); }
    else inbox.push(packet);
  });
  const next = () => inbox.length ? Promise.resolve(inbox.shift()) : new Promise(resolve => { waiter = resolve; });
  const send = packet => ws.send(JSON.stringify(packet));
  const command = async (packet, predicate = p => p.op === 'lobby') => {
    send(packet);
    for (;;) { const response = await next(); if (predicate(response)) return response; }
  };
  await next(); // hello
  await command({ op: 'create', nick: '自检', car: 0 });
  await command({ op: 'bot', delta: 1 });
  assert.ok(!log.includes('arena built'), 'map built while only in lobby');
  pass('room creation and map selection do not build arenas');

  await command({ op: 'map', map: 2 });
  const firstStart = performance.now();
  const match = await command({ op: 'start' }, p => p.op === 'match' || p.op === 'error');
  assert.equal(match.op, 'match', JSON.stringify(match));
  assert.equal(match.map, 2);
  result.timings.firstArenaMs = +(performance.now() - firstStart).toFixed(1);
  await sleep(100);
  assert.match(log, /arena built 2 /);
  assert.ok(!log.includes('arena built 0 '));
  pass('specified map builds on first start and is cached');

  send({ op: 'leave' });
  await sleep(50);
  await command({ op: 'create', nick: '随机', car: 0 });
  await command({ op: 'bot', delta: 1 });
  await command({ op: 'map', map: -1 });
  const randomMatch = await command({ op: 'start' }, p => p.op === 'match' || p.op === 'error');
  assert.equal(randomMatch.op, 'match', JSON.stringify(randomMatch));
  await sleep(100);
  assert.match(log, new RegExp(`arena built ${randomMatch.map} `));
  pass('random map start builds the selected arena');

  result.ok = true;
  console.log(JSON.stringify(result, null, 2));
} catch (error) {
  result.ok = false;
  result.error = error.stack || error.message;
  result.serverLog = log.split('\n').slice(-12).join('\n');
  console.log(JSON.stringify(result, null, 2));
  process.exitCode = 1;
} finally {
  try { ws?.close(); } catch {}
  child.kill('SIGKILL');
  await rm(temp, { recursive: true, force: true });
  setTimeout(() => process.exit(process.exitCode || 0), 50).unref();
}
