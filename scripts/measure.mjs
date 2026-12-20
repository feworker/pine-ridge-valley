// Record boot time, JS heap, transfer bytes and number of initial requests.
// Usage: node scripts/measure.mjs --url <url> [--tag multi|original]
import { writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { launch, sleep } from './cdp.mjs';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const args = process.argv.slice(2);
const flag = (n, d) => { const i = args.indexOf('--' + n); return i >= 0 ? args[i + 1] : d; };
const tag = flag('tag', 'multi');
const url = flag('url', 'http://127.0.0.1:12481/');
const chrome = await launch();
const page = await chrome.newPage();
let bytes = 0, requests = 0;
const sizes = new Map();
page.send('Network.enable');
page.send('Runtime.enable');
const original = page.send;
// cdp.mjs hides event listeners, so use Performance Resource Timing after load.
const t0 = Date.now();
try {
  await page.goto(url);
  await page.waitFor(`document.getElementById('boot').hidden===true`, 'garage', 300000);
  const bootMs = Date.now() - t0;
  await sleep(1500);
  const result = await page.evaluate(`(()=>{
    const resources=performance.getEntriesByType('resource').map(r=>({name:r.name,transfer:r.transferSize||0,decoded:r.decodedBodySize||0,duration:r.duration}));
    return {
      bootMs:${bootMs},
      heap:performance.memory?{usedJSHeapSize:performance.memory.usedJSHeapSize,totalJSHeapSize:performance.memory.totalJSHeapSize}:null,
      resources,
      requests:resources.length,
      transferBytes:resources.reduce((n,r)=>n+r.transfer,0),
      decodedBytes:resources.reduce((n,r)=>n+r.decoded,0),
      htmlBytes:performance.getEntriesByType('navigation')[0]?.decodedBodySize||0,
      assetsRequested:window.__assets?.requested||null,
    };
  })()`);
  result.problems = page.problems;
  result.resources = result.resources.map(r => ({ name: r.name.split('/').pop(), transfer: r.transfer, decoded: r.decoded }));
  result.tag = tag;
  console.log(JSON.stringify(result, null, 2).slice(0, 12000));
  writeFileSync(join(root, 'shots', `measure-${tag}.json`), JSON.stringify(result, null, 2));
} finally {
  chrome.close();
  process.exit(0);
}
