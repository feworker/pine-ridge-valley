// 极简 DevTools 协议客户端（无第三方依赖）：启动 headless Chrome，打开页面，
// 提供 evaluate / waitFor / click / key / mouse / shot，并收集页面报错。
import { spawn } from 'node:child_process';
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

export const sleep = ms => new Promise(r => setTimeout(r, ms));
const CHROME = process.env.CHROME || '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome';
const KEYS = { KeyW: ['w', 87], KeyA: ['a', 65], KeyS: ['s', 83], KeyD: ['d', 68], ShiftLeft: ['Shift', 16] };

export async function launch({ width = 1600, height = 900 } = {}) {
  if (!existsSync(CHROME)) throw new Error('找不到 Chrome，可用环境变量 CHROME 指定路径');
  const profile = mkdtempSync(join(tmpdir(), 'pine-ridge-chrome-'));
  const proc = spawn(CHROME, [
    '--headless=new', '--remote-debugging-port=0', `--user-data-dir=${profile}`, `--window-size=${width},${height}`,
    '--enable-unsafe-swiftshader', '--use-angle=swiftshader', '--ignore-gpu-blocklist',
    '--hide-scrollbars', '--mute-audio', '--no-first-run', '--no-default-browser-check', '--disable-extensions',
    'about:blank',
  ], { stdio: 'ignore' });
  // macOS 闲置时会进入系统睡眠，所有本地进程被冻结，headless Chrome 会卡在半路。
  // 测试期间用 caffeinate 阻止系统休眠（只阻止系统休眠，不唤醒显示器）；没有 caffeinate 时照常运行。
  const caf = process.platform === 'darwin' && existsSync('/usr/bin/caffeinate')
    ? spawn('/usr/bin/caffeinate', ['-i', '-s', '-w', String(proc.pid)], { stdio: 'ignore' })
    : null;
  const close = () => { try { proc.kill('SIGKILL'); } catch {} try { caf?.kill(); } catch {} try { rmSync(profile, { recursive: true, force: true }); } catch {} };
  for (const sig of ['SIGINT', 'SIGTERM']) process.once(sig, () => { close(); process.exit(sig === 'SIGINT' ? 130 : 143); });
  process.on('exit', close);

  const portFile = join(profile, 'DevToolsActivePort');
  for (let i = 0; i < 200 && !existsSync(portFile); i++) await sleep(100);
  const port = readFileSync(portFile, 'utf8').split('\n')[0].trim();
  const version = await (await fetch(`http://127.0.0.1:${port}/json/version`)).json();
  const ws = new WebSocket(version.webSocketDebuggerUrl);
  await new Promise((res, rej) => { ws.addEventListener('open', res, { once: true }); ws.addEventListener('error', rej, { once: true }); });

  let nextId = 0;
  const pending = new Map(), listeners = new Set();
  ws.addEventListener('message', ev => {
    const m = JSON.parse(ev.data);
    if (m.id) {
      const p = pending.get(m.id); pending.delete(m.id);
      if (p) m.error ? p.reject(new Error(m.error.message)) : p.resolve(m.result);
      return;
    }
    for (const l of listeners) l(m);
  });
  const send = (method, params = {}, sessionId) => new Promise((resolve, reject) => {
    const id = ++nextId; pending.set(id, { resolve, reject });
    ws.send(JSON.stringify({ id, method, params, sessionId }));
  });

  async function newPage({ newWindow = false } = {}) {
    // newWindow 让每个页面各占一个窗口，避免后台标签页暂停绘制
    const { targetId } = await send('Target.createTarget', { url: 'about:blank', newWindow });
    const { sessionId } = await send('Target.attachToTarget', { targetId, flatten: true });
    const problems = [], trace = [], waiters = [];
    const onEvent = m => {
      if (m.sessionId !== sessionId) return;
      const { method, params } = m;
      if (method === 'Runtime.exceptionThrown') problems.push('exception: ' + (params.exceptionDetails.exception?.description || params.exceptionDetails.text));
      if (method === 'Runtime.consoleAPICalled' && params.type === 'error') problems.push('console.error: ' + params.args.map(a => a.value ?? a.description).join(' '));
      if (method === 'Runtime.consoleAPICalled' && params.type === 'warning' && params.args[0]?.value?.startsWith('[trace]')) trace.push(params.args.map(a => a.value ?? a.description).join(' '));
      if (method === 'Log.entryAdded' && params.entry.level === 'error') problems.push('log: ' + params.entry.text + ' ' + (params.entry.url || ''));
      for (const w of [...waiters]) if (w.method === method) { waiters.splice(waiters.indexOf(w), 1); w.resolve(params); }
    };
    listeners.add(onEvent);
    const page = {
      problems, trace,
      send: (method, params) => send(method, params, sessionId),
      once: method => new Promise(resolve => waiters.push({ method, resolve })),
      async evaluate(expression) {
        const r = await page.send('Runtime.evaluate', { expression, returnByValue: true, awaitPromise: true });
        if (r.exceptionDetails) throw new Error(r.exceptionDetails.exception?.description || r.exceptionDetails.text);
        return r.result.value;
      },
      async waitFor(expression, label, timeout = 240000) {
        const t0 = Date.now();
        for (;;) {
          if (await page.evaluate(expression)) return;
          if (Date.now() - t0 > timeout) throw new Error(`等待超时：${label}`);
          await sleep(250);
        }
      },
      async goto(url) {
        const loaded = page.once('Page.loadEventFired');
        await page.send('Page.navigate', { url });
        await loaded;
      },
      async shot(file) {
        const { data } = await page.send('Page.captureScreenshot', { format: 'png' });
        writeFileSync(file, Buffer.from(data, 'base64'));
        return file;
      },
      async click(selector) {
        const { x, y } = await page.evaluate(`(()=>{const r=document.querySelector(${JSON.stringify(selector)}).getBoundingClientRect();return {x:r.left+r.width/2,y:r.top+r.height/2}})()`);
        await page.mouse('mouseMoved', x, y);
        await page.mouse('mousePressed', x, y, { button: 'left', buttons: 1, clickCount: 1 });
        await page.mouse('mouseReleased', x, y, { button: 'left', buttons: 0, clickCount: 1 });
      },
      mouse: (type, x, y, extra = {}) => page.send('Input.dispatchMouseEvent', { type, x, y, ...extra }),
      key: (type, code) => {
        const [key, vk] = KEYS[code];
        return page.send('Input.dispatchKeyEvent', { type, code, key, windowsVirtualKeyCode: vk, nativeVirtualKeyCode: vk });
      },
    };
    await page.send('Page.enable');
    await page.send('Runtime.enable');
    await page.send('Log.enable');
    await page.send('Emulation.setDeviceMetricsOverride', { width, height, deviceScaleFactor: 1, mobile: false });
    await page.send('Emulation.setFocusEmulationEnabled', { enabled: true });
    return page;
  }

  return { browser: version.Browser, newPage, close };
}
