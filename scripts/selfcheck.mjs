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
  await shot('battle-start');

  await page.key('rawKeyDown', 'KeyW');
  await sleep(1500);
  for (let i = 1; i <= 12; i++) { await page.mouse('mouseMoved', 800 + i * 6, 450 - i); await sleep(120); }
  await sleep(4000);
  await page.key('keyUp', 'KeyW');
  summary.drive = await page.evaluate(`({elapsed:+game.elapsed.toFixed(2),speed:+player.speed.toFixed(2),hp:player.hp,allies:livingAllies(),enemies:living(),yaw:+game.yaw.toFixed(3),modal})`);
  await shot('battle-drive');

  await page.key('rawKeyDown', 'ShiftLeft');
  await page.key('keyUp', 'ShiftLeft');
  await sleep(2500);
  summary.scope = await page.evaluate(`({scope:game.scope,modal})`);
  await shot('battle-scope');
} catch (e) {
  page.problems.push('selfcheck: ' + e.message);
  try { await shot('failure'); } catch {}
}
summary.problems = page.problems;
console.log(JSON.stringify(summary, null, 2));
chrome.close();
process.exit(page.problems.length ? 1 : 0);
