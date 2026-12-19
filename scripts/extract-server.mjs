// 从 index.html 的 <script type="text/plain" id="rooms-node"> 里取出两处 /*@server*/ 标记之间的
// Node 房间服务代码，写成同目录的 server.js。index.html 改动后重新运行一次即可。
// 用法：node scripts/extract-server.mjs
import { readFileSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const html = readFileSync(join(root, 'index.html'), 'utf8');
const block = html.match(/<script type="text\/plain" id="rooms-node">([\s\S]*?)<\/script>/)?.[1];
if (!block) throw new Error('index.html 里找不到 rooms-node 脚本块');
const parts = block.split('/*@server*/');
if (parts.length !== 3) throw new Error(`期望两处 /*@server*/ 标记，实际 ${parts.length - 1} 处`);
const source = parts[1].replace(/^\n/, '');
writeFileSync(join(root, 'server.js'), source);
console.log(`server.js ${source.length} 字符`);
