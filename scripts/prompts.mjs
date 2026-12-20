// Check the file:// boot warning and actionable static-host room failure.
// Usage: node scripts/prompts.mjs [--url http://127.0.0.1:12481/]
import { dirname, join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { launch, sleep } from './cdp.mjs';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const args = process.argv.slice(2);
const i = args.indexOf('--url');
const url = i >= 0 ? args[i + 1] : 'http://127.0.0.1:12481/';
const chrome = await launch();
const page = await chrome.newPage();
const result = { problems: [] };
try {
  await page.goto(pathToFileURL(join(root, 'index.html')).href);
  await page.waitFor(`document.getElementById('bootMessage').textContent.includes('HTTP')`, 'file warning', 30000);
  result.file = await page.evaluate(`({bootVisible:!document.getElementById('boot').hidden,message:document.getElementById('bootMessage').textContent})`);
  await page.shot(join(root, 'shots/prompt-file.png'));

  await page.goto(url);
  await page.waitFor(`document.getElementById('boot').hidden===true`, 'garage', 300000);
  await page.click('#multi');
  await page.waitFor(`!document.getElementById('room').hidden`, 'room panel');
  await page.evaluate(`document.getElementById('nick').value='静态访客'`);
  await page.click('#create');
  await page.waitFor(`document.getElementById('hint').textContent.includes('node server.js')`, 'room hint', 30000);
  result.room = await page.evaluate(`({hint:document.getElementById('hint').textContent,entryVisible:!document.getElementById('entry').hidden,roomVisible:!document.getElementById('room').hidden})`);
  await page.shot(join(root, 'shots/prompt-room.png'));
  if (!result.file.bootVisible || !result.room.entryVisible) result.problems.push('prompt UI not visible');
} catch (e) {
  result.problems.push(e.message);
}
console.log(JSON.stringify(result, null, 2));
chrome.close();
process.exit(result.problems.length ? 1 : 0);
