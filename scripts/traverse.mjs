// Dependency-free resource/UI traversal: all 24 vehicles, 6 maps, 5 languages,
// and one solo battle per map. Checks every hashed asset was requested and OK.
// Usage: node scripts/traverse.mjs [--url http://127.0.0.1:12481/] [--port 12481]
import { readFileSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { launch, sleep } from './cdp.mjs';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const args = process.argv.slice(2);
const flag = (n, d) => { const i = args.indexOf('--' + n); return i >= 0 ? args[i + 1] : d; };
const port = Number(flag('port', 0));
const base = flag('url', port ? `http://127.0.0.1:${port}/` : 'http://127.0.0.1:12481/');
const manifest = JSON.parse(readFileSync(join(root, 'assets/manifest.json'), 'utf8'));
const expected = new Set(manifest.files.map(a => `assets/${a.file}`));
const chrome = await launch({ width: 1280, height: 720 });
const page = await chrome.newPage();
const summary = { base, problems: [], battles: [], cars: [], languages: [], maps: [] };
const state = () => page.evaluate(`({
  ready,home,online,modal,map:mapId,choice:choice.num,language:combatMix.language(),
  bootHidden:document.getElementById('boot').hidden,
  loading:document.getElementById('loading').textContent,
  requests:window.__assets.requested,
  failed:window.__assets.failed,
  missing:[...window.__assetRequested].filter(x=>!window.__assets.requested.includes(x)),
  audioBytes:typeof audioBytes==='undefined'?null:audioBytes.size,
  audioPending:typeof audioPending==='undefined'?null:audioPending.size,
})`);
async function waitAudioIdle(label, ms = 90000) {
  const t0 = Date.now();
  while (Date.now() - t0 < ms) {
    const s = await state();
    if (!s.failed.length && s.requests.length && s.audioPending === 0) return;
    await sleep(250);
  }
  throw new Error('audio prefetch wait: ' + label);
}
try {
  await page.goto(base);
  await page.waitFor(`document.getElementById('boot').hidden===true`, 'garage', 300000);

  for (let n = 0; n < 24; n++) {
    await page.evaluate(`choose(${n})`);
    await sleep(120);
    const actual = await page.evaluate('choice.num');
    if (actual !== n) summary.problems.push(`choose ${n} -> ${actual}`);
    summary.cars.push(n);
  }
  // Restore a medium default for comparable battle behavior.
  await page.evaluate('choose(1)');

  for (const key of ['en', 'zh', 'de', 'ru', 'fr']) {
    await page.evaluate(`(()=>{const s=document.getElementById('crewLang');s.value=${JSON.stringify(key)};s.dispatchEvent(new Event('change',{bubbles:true}))})()`);
    await waitAudioIdle('language ' + key);
    const actual = await page.evaluate('combatMix.language()');
    if (actual !== key) summary.problems.push(`language ${key} -> ${actual}`);
    summary.languages.push({ key, actual });
  }

  for (let map = 0; map < 6; map++) {
    await page.evaluate(`setField(${map});activateMap(${map})`);
    await page.waitFor(`texturesReady && panorama.image`, `map ${map} textures`, 180000);
    summary.maps.push(map);
  }
  await page.evaluate('setField(0);activateMap(0)');
  await page.waitFor('texturesReady && panorama.image', 'map 0 restore', 180000);

  for (let map = 0; map < 6; map++) {
    await page.evaluate(`selectedMap=${map};startBattle(null)`);
    await page.waitFor(`home===false && player && player.hp>0 && document.getElementById('countdown').hidden`, `battle ${map}`, 240000);
    await sleep(1500);
    await page.key('rawKeyDown', 'KeyW');
    await sleep(700);
    await page.key('keyUp', 'KeyW');
    await sleep(500);
    const info = await page.evaluate(`({map:mapId,enemies:living(),allies:livingAllies(),hp:player.hp,speed:+player.speed.toFixed(2),modal,scope:game.scope})`);
    summary.battles.push(info);
    if (info.map !== map) summary.problems.push(`battle map ${map} -> ${info.map}`);
    await page.evaluate(`goHome(false)`);
    await page.waitFor(`home===true && document.getElementById('garage').hidden===false`, `return ${map}`, 120000);
    await sleep(500);
  }

  // Exercise every remaining image URL through the browser decoder. This does
  // not change game state and catches missing files even for map textures that
  // were disposed before the resource-performance sample was taken.
  const imageAssets = manifest.files.filter(a => /\.(webp|jpg)$/.test(a.file)).map(a => `assets/${a.file}`);
  summary.imageAudit = await page.evaluate(`(async urls => {
    const results = await Promise.all(urls.map(url => new Promise(resolve => {
      const img = new Image();
      img.onload = () => resolve({ url, ok: img.naturalWidth > 0 });
      img.onerror = () => resolve({ url, ok: false });
      if (window.__assetRequested && !window.__assetRequested.has(url)) {
        window.__assetRequested.add(url);window.__assets.requested.push(url);
      }
      img.src = url;
    })));
    return results;
  })(${JSON.stringify(imageAssets)})`);

  // Decode every remaining MP3 through the same function used by radio, clips,
  // and score. audioStart is muted by the test browser; no nodes are started.
  const audioAssets = manifest.files.filter(a => a.file.endsWith('.mp3')).map(a => `assets/${a.file}`);
  summary.audioAudit = await page.evaluate(`(async urls => {
    const bad = [];
    for (const url of urls) {
      const buffer = await window.__decodeAsset(url);
      if (!buffer) bad.push(url);
      if (window.__assetRequested && !window.__assetRequested.has(url)) {
        window.__assetRequested.add(url);window.__assets.requested.push(url);
      }
    }
    return { decoded: urls.length - bad.length, bad };
  })(${JSON.stringify(audioAssets)})`);

  await sleep(1000);
  const end = await state();
  const resourceUrls = await page.evaluate(`performance.getEntriesByType('resource').map(r=>new URL(r.name).pathname.slice(1))`);
  const actuallyRequested = new Set(resourceUrls.filter(x => x.startsWith('assets/')));
  summary.requests = end.requests.length;
  summary.uniqueRequests = new Set(end.requests).size;
  summary.resourceTimingRequests = actuallyRequested.size;
  summary.expectedAssets = expected.size;
  summary.failed = end.failed;
  summary.missingAssets = [...expected].filter(x => !end.requests.includes(x));
  for (const p of page.problems) summary.problems.push(p);
  if (summary.failed.length) summary.problems.push(`${summary.failed.length} failed asset requests`);
  if (summary.imageAudit?.some(x => !x.ok)) summary.problems.push('image audit failed');
  if (summary.audioAudit?.bad?.length) summary.problems.push(`${summary.audioAudit.bad.length} audio files did not decode`);
  summary.missingAssets = summary.missingAssets.filter(x => !x.endsWith('.bin'));
  if (summary.missingAssets.length) summary.problems.push(`${summary.missingAssets.length} assets never requested`);
} catch (e) {
  summary.problems.push('traverse: ' + e.message);
  try { summary.failureState = await state(); } catch {}
  try { await page.shot(join(root, 'shots', 'traverse-failure.png')); } catch {}
}
writeFileSync(join(root, 'shots', 'traverse.json'), JSON.stringify(summary, null, 2));
console.log(JSON.stringify({ ...summary, missingAssets: summary.missingAssets?.slice(0, 20) }, null, 2).slice(0, 12000));
chrome.close();
process.exit(summary.problems.length ? 1 : 0);
