// 联机房间自检：启动 server.js，用三个独立的 headless Chrome 创建并加入房间，准备、开战，
// 检查服务端时钟、队友间的位置同步和开火事件，并截图。
// 用法：node scripts/roomcheck.mjs [--port 12480] [--out shots] [--tag room]
import { spawn } from 'node:child_process';
import { existsSync, mkdirSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { launch, sleep } from './cdp.mjs';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const args = process.argv.slice(2);
const flag = (name, fallback) => { const i = args.indexOf('--' + name); return i >= 0 ? args[i + 1] : fallback; };
const port = Number(flag('port', 12480));
const outDir = resolve(flag('out', join(root, 'shots')));
const tag = flag('tag', 'room');
const base = `http://localhost:${port}/`;
mkdirSync(outDir, { recursive: true });

const serverScript = process.env.ROOM_SERVER || (existsSync(join(root, 'assets')) ? join(root, 'scripts/roomtest-server.cjs') : join(root, 'server.js'));
const server = spawn(process.execPath, [serverScript, root], { cwd: root, env: { ...process.env, PORT: String(port) }, stdio: ['ignore', 'pipe', 'pipe'] });
let serverLog = '';
server.stdout.on('data', d => { serverLog += d; });
server.stderr.on('data', d => { serverLog += d; });
const stopServer = () => { try { server.kill('SIGKILL'); } catch {} };
process.on('exit', stopServer);

const summary = { base, shots: [], problems: [] };
const note = (page, text) => summary.problems.push((page?.label || '') + ' ' + text);
const until = async (page, expression, ms) => {
  const t0 = Date.now();
  while (Date.now() - t0 < ms) { if (await page.evaluate(expression)) return true; await sleep(100); }
  return false;
};
const chromes = [], pages = [];
try {
  for (let i = 0; i < 100; i++) {
    try { if ((await fetch(base + 'health')).ok) break; } catch {}
    await sleep(200);
  }
  summary.health = await (await fetch(base + 'health')).json();
  const res = await fetch(base);
  summary.page = { status: res.status, bytes: (await res.arrayBuffer()).byteLength };

  // 三个页面各用一个 Chrome，模拟三台机器，避免共用一个软件光栅器互相拖慢
  chromes.push(...await Promise.all([launch(), launch(), launch()]));
  const [A, B, C] = await Promise.all(chromes.map(b => b.newPage()));
  A.label = 'A'; B.label = 'B'; C.label = 'C';
  pages.push(A, B, C);
  const shot = async (page, name) => { const file = join(outDir, `${tag}-${name}.png`); await page.shot(file); summary.shots.push(file); };

  await A.goto(base);
  await A.waitFor(`document.getElementById('boot').hidden===true`, 'A 车库载入', 300000);
  await A.click('#multi');
  await A.waitFor(`!document.getElementById('room').hidden`, 'A 打开房间面板');
  await A.evaluate(`document.getElementById('nick').value='甲车'`);
  await A.click('#create');
  await A.waitFor(`!!network.room`, 'A 创建房间');
  const code = await A.evaluate('network.room.code');
  summary.code = code;

  // B 从邀请链接进入，C 在面板里填房间码加入
  await B.goto(base + '#room=' + code);
  await B.waitFor(`document.getElementById('boot').hidden===true && !document.getElementById('room').hidden`, 'B 打开邀请链接', 300000);
  summary.inviteCode = await B.evaluate(`document.getElementById('code').value`);
  await B.evaluate(`document.getElementById('nick').value='乙车'`);
  await B.click('#join');
  await B.waitFor(`!!network.room`, 'B 加入房间');
  await C.goto(base);
  await C.waitFor(`document.getElementById('boot').hidden===true`, 'C 车库载入', 300000);
  await C.click('#multi');
  await C.waitFor(`!document.getElementById('room').hidden`, 'C 打开房间面板');
  await C.evaluate(`document.getElementById('nick').value='丙车';document.getElementById('code').value=${JSON.stringify(code)}`);
  await C.click('#join');
  await C.waitFor(`!!network.room`, 'C 加入房间');
  await A.waitFor(`network.room.roster.length===3`, 'A 看到三名玩家');
  summary.roster = await A.evaluate(`network.room.roster.map(p=>({nick:p.nick,team:p.team,ready:p.ready}))`);
  summary.visibility = { A: await A.evaluate('document.visibilityState'), B: await B.evaluate('document.visibilityState'), C: await C.evaluate('document.visibilityState') };
  await shot(A, 'lobby');

  await B.click('#readyBtn');
  await C.click('#readyBtn');
  // 房主自己不需要准备，服务端只看其他玩家
  await A.waitFor(`network.room.roster.slice(1).every(p=>p.ready) && !document.getElementById('readyBtn').disabled`, 'B、C 准备', 30000);
  summary.ready = await A.evaluate(`network.room.roster.map(p=>({nick:p.nick,ready:p.ready}))`);
  await A.click('#readyBtn');
  for (const page of [A, B, C])
    await page.waitFor(`online===true && network.clock>=0 && document.getElementById('countdown').hidden`, page.label + ' 开战', 120000);
  const brief = page => page.evaluate(`({map:arenas[mapId],clock:+network.clock.toFixed(2),hp:player.hp,team:player.team,uid:player.uid})`);
  summary.start = { A: await brief(A), B: await brief(B), C: await brief(C) };

  const where = (page, uid) => page.evaluate(`(()=>{const t=tanks.find(t=>t.uid===${JSON.stringify(uid)});return {x:+t.x.toFixed(2),z:+t.z.toFixed(2),spotted:t.spotted,reload:+t.reload.toFixed(2),recoil:+t.recoil.toFixed(3),clock:+network.clock.toFixed(3),latest:t.destination&&{x:+t.destination.x.toFixed(2),z:+t.destination.z.toFixed(2)}}})()`);
  // 统计每个页面处理快照包的次数和耗时，用来区分"网络不同步"和"本机主线程忙不过来"
  const inputWatch = page => page.evaluate(`(()=>{const s=network.socket,original=s.send.bind(s),d=window.__inputs={n:0,move:0,aim:0,shot:0,heartbeat:0};
    s.send=data=>{try{const p=JSON.parse(data);if(p.op==='i'){d.n++;if(p.f||p.s)d.move++;if(p.shot)d.shot++;}}catch{}return original(data)};return d})()`);
  const inputLoad = page => page.evaluate(`({...window.__inputs})`);
  const watch = page => page.evaluate(`(()=>{const s=network.socket,on=s.onmessage,d=window.__net={n:0,ms:0,max:0,last:0,gap:0};
    s.onmessage=e=>{const t0=performance.now();if(d.last)d.gap+=t0-d.last;d.last=t0;on(e);const dt=performance.now()-t0;d.n++;d.ms+=dt;if(dt>d.max)d.max=dt}})()`);
  const load = page => page.evaluate(`(()=>{const d=window.__net;return {packets:d.n,avgHandlerMs:+(d.ms/d.n).toFixed(1),maxHandlerMs:+d.max.toFixed(1),avgIntervalMs:+(d.gap/Math.max(1,d.n-1)).toFixed(1)}})()`);
  const fps = page => page.evaluate(`new Promise(done=>{let n=0;const t0=performance.now();const tick=()=>{n++;performance.now()-t0<2000?requestAnimationFrame(tick):done(+(n/2).toFixed(1))};requestAnimationFrame(tick)})`);
  const aUid = summary.start.A.uid;
  // 三个页面共用一个软件光栅器，全尺寸绘制只有 2 帧左右，会拖慢快照的接收。
  // 量同步时先把视口缩小，量完再恢复成 1600×900 截图。
  const resize = (page, width, height) => page.send('Emulation.setDeviceMetricsOverride', { width, height, deviceScaleFactor: 1, mobile: false });
  for (const page of [A, B, C]) await resize(page, 480, 270);
  await sleep(2500);
  const before = { A: await where(A, aUid), C: await where(C, aUid) };
  for (const page of [A, B, C]) { await watch(page); await inputWatch(page); }
  await sleep(5000);
  const stationaryInputs = await inputLoad(A);
  await A.key('rawKeyDown', 'KeyW');
  await sleep(5000);
  const drivingInputs = await inputLoad(A);
  await A.key('keyUp', 'KeyW');
  await sleep(600);
  const after = { A: await where(A, aUid), C: await where(C, aUid), B: await where(B, aUid) };
  const dist = (p, q) => +Math.hypot(p.x - q.x, p.z - q.z).toFixed(2);
  summary.sync = {
    aMoved: dist(after.A, before.A),
    aMovedSeenByAllyC: dist(after.C, before.C),
    drawnGapAtoC: dist(after.A, after.C),
    // 两端最近一次收到的服务端快照位置之差，不受本机绘制帧率影响
    latestSnapshotGapAtoC: dist(after.A.latest, after.C.latest),
    // 采样顺序是先 A 后 C，C 的时钟更旧说明它的快照处理落后
    cClockBehindA: +(after.A.clock - after.C.clock).toFixed(3),
    aSpottedByEnemyB: after.B.spotted,
    clockGap: +Math.abs((await A.evaluate('network.clock')) - (await C.evaluate('network.clock'))).toFixed(3),
    fps: { A: await fps(A), B: await fps(B), C: await fps(C) },
    load: { A: await load(A), B: await load(B), C: await load(C) },
    inputs: {
      stationary5s: stationaryInputs,
      driving5sTotal: drivingInputs,
      driving5sDelta: Object.fromEntries(Object.entries(drivingInputs).map(([k, v]) => [k, v - stationaryInputs[k]])),
    },
  };
  for (const page of [A, B, C]) await resize(page, 1600, 900);
  await sleep(1500);

  await A.mouse('mouseMoved', 800, 450);
  await A.mouse('mousePressed', 800, 450, { button: 'left', buttons: 1, clickCount: 1 });
  await A.mouse('mouseReleased', 800, 450, { button: 'left', buttons: 0, clickCount: 1 });
  summary.fire = { aReloadOnServer: await until(A, `player.reload>0`, 3000), allySawShot: await until(C, `tanks.find(t=>t.uid===${JSON.stringify(aUid)}).recoil>0 || shots.length>0`, 3000) };
  await sleep(1500);
  await shot(A, 'battle-a');
  await shot(C, 'battle-c');
  for (const page of [A, B, C]) for (const p of page.problems) note(page, p);
} catch (e) {
  summary.problems.push('roomcheck: ' + e.message);
  summary.state = {};
  for (const page of pages) {
    for (const p of page.problems) note(page, p);
    try {
      summary.state[page.label] = await page.evaluate(`({room:network.room&&network.room.roster.map(p=>p.nick+(p.ready?'✓':'…')),button:document.getElementById('readyBtn').textContent,disabled:document.getElementById('readyBtn').disabled,hint:document.getElementById('hint').textContent,online})`);
      const file = join(outDir, `${tag}-failure-${page.label}.png`); await page.shot(file); summary.shots.push(file);
    } catch {}
  }
}
summary.serverLog = serverLog.trim().split('\n').slice(0, 5);
console.log(JSON.stringify(summary, null, 2));
for (const b of chromes) b.close();
stopServer();
process.exit(summary.problems.length ? 1 : 0);
