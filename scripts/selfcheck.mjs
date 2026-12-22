// 无依赖的 headless Chrome 自检：打开页面，截车库、战斗、开镜四张图，并收集脚本报错。
// 用法：node scripts/selfcheck.mjs [--url <地址>] [--out <目录>] [--tag <前缀>]
//   --url  默认是本目录上一级的 index.html（file://）；也可填 http://localhost:12345/ 或线上地址
//   --out  截图输出目录，默认 shots
//   --tag  截图文件名前缀，默认 local
import { mkdirSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { launch, sleep } from './cdp.mjs';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const args = process.argv.slice(2);
const flag = (name, fallback) => { const i = args.indexOf('--' + name); return i >= 0 ? args[i + 1] : fallback; };
const url = flag('url', pathToFileURL(join(root, 'index.html')).href);
const outDir = resolve(flag('out', join(root, 'shots')));
const tag = flag('tag', 'local');
const expectedRoster = Number(flag('expect-roster', 6));
if (!Number.isInteger(expectedRoster) || expectedRoster < 1) throw new Error('--expect-roster must be a positive integer');
mkdirSync(outDir, { recursive: true });

const chrome = await launch();
const page = await chrome.newPage();
const summary = { url, chrome: chrome.browser, shots: [] };
const shot = async name => { const file = join(outDir, `${tag}-${name}.png`); await page.shot(file); summary.shots.push(file); };
try {
  await page.goto(url);
  await page.waitFor(`document.getElementById('boot').hidden===true`, '车库载入', 300000);
  await sleep(4000);
  summary.title = await page.evaluate('document.title');
  summary.garage = await page.evaluate(`({car:choice.name+' '+choice.alias,nation:choice.country,map:arenas[selectedMap],softwareGPU})`);
  await shot('garage');

  await page.click('#single');
  await page.waitFor(`home===false && !document.getElementById('game').hidden && document.getElementById('countdown').hidden`, '进入战场');
  await sleep(3000);
  summary.spawn = await page.evaluate(`(()=>{const overlaps=[];for(let i=0;i<tanks.length;i++)for(let j=i+1;j<tanks.length;j++)if(overlap(tanks[i],tanks[j]))overlaps.push([i,j]);return {
    validPoses:tanks.every(t=>Number.isFinite(t.x)&&Number.isFinite(t.z)&&Math.abs(t.x)<=360&&Math.abs(t.z)<=360&&fits(t,t.x,t.z,t.a)),overlaps,
    tags:tags.length,tagSlots:tags.filter(Boolean).length}})()`);
  await shot('battle-start');

  await page.key('rawKeyDown', 'KeyW');
  await sleep(1500);
  for (let i = 1; i <= 12; i++) { await page.mouse('mouseMoved', 800 + i * 6, 450 - i); await sleep(120); }
  await sleep(4000);
  await page.key('keyUp', 'KeyW');
  summary.drive = await page.evaluate(`({elapsed:+game.elapsed.toFixed(2),speed:+player.speed.toFixed(2),hp:player.hp,allies:livingAllies(),enemies:living(),total:tanks.length,playerCar:player.spec.num,mirrored:tanks.every((t,i)=>t.spec.kind===tanks[Math.floor(i/2)*2].spec.kind),yaw:+game.yaw.toFixed(3),modal})`);
  if (summary.drive.allies !== expectedRoster || summary.drive.enemies !== expectedRoster || summary.drive.total !== expectedRoster * 2)
    page.problems.push(`roster expected ${expectedRoster} per side, got ${summary.drive.allies}/${summary.drive.enemies} of ${summary.drive.total}`);
  if (expectedRoster === 6 && (!summary.drive.mirrored || summary.drive.playerCar !== 1 || !summary.spawn.validPoses || summary.spawn.overlaps.length || summary.spawn.tags !== 12 || summary.spawn.tagSlots !== 11))
    page.problems.push(`6v6 battle invariant failed: ${JSON.stringify({drive:summary.drive,spawn:summary.spawn})}`);
  await shot('battle-drive');

  await page.key('rawKeyDown', 'ShiftLeft');
  await page.key('keyUp', 'ShiftLeft');
  await sleep(2500);
  summary.scope = await page.evaluate(`({scope:game.scope,modal})`);
  if (!summary.scope.scope || summary.scope.modal) page.problems.push(`scope state failed: ${JSON.stringify(summary.scope)}`);
  await shot('battle-scope');
} catch (e) {
  page.problems.push('selfcheck: ' + e.message);
  try { await shot('failure'); } catch {}
}
summary.problems = page.problems;
console.log(JSON.stringify(summary, null, 2));
chrome.close();
process.exit(page.problems.length ? 1 : 0);
