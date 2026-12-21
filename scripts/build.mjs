// Rebuild the HTTP-playable multi-file edition from the immutable original.
// No dependencies; asset names and generated HTML are deterministic.
import { createHash } from 'node:crypto';
import { mkdirSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { patchSolo5v5 } from './solo-5v5.mjs';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const source = readFileSync(join(root, 'reference/index.original.html'), 'utf8');
const originalHash = createHash('sha256').update(source).digest('hex');
if (originalHash !== '5b9b2a31eeff51ce6a7883a2b2bfc11696139b70391032f6b8193e4fab0b826b')
  throw new Error('reference/index.original.html changed: ' + originalHash);

const ext = { 'image/webp': 'webp', 'image/jpeg': 'jpg', 'audio/mpeg': 'mp3' };
const assets = [];
let html = source.replace(/data:([^;,]+);base64,([A-Za-z0-9+/=]+)/g, (uri, mime, base64) => {
  if (!ext[mime]) throw new Error('Unexpected data URI MIME: ' + mime);
  const bytes = Buffer.from(base64, 'base64');
  const digest = createHash('sha256').update(bytes).digest('hex').slice(0, 16);
  const file = `${digest}.${ext[mime]}`;
  assets.push({ file, mime, bytes, occurrences: 1 });
  return `assets/${file}`;
});
if (assets.length !== 431) throw new Error(`Expected 431 data URIs, got ${assets.length}`);

// This is the only non-data-URI binary blob. It is decoded as text bytes by atob
// and expanded into half-float pixels, so preserve its exact byte sequence.
let binaryCount = 0;
html = html.replace(/const bytes=atob\("([A-Za-z0-9+/=]+)"\)/, (match, base64) => {
  binaryCount++;
  const bytes = Buffer.from(base64, 'base64');
  const digest = createHash('sha256').update(bytes).digest('hex').slice(0, 16);
  const file = `${digest}.bin`;
  assets.push({ file, mime: 'application/octet-stream', bytes, occurrences: 1 });
  return `const bytes=new Uint8Array(await (await fetch("assets/${file}")).arrayBuffer());`;
});
html = html.replaceAll('levels[bytes.charCodeAt(i++)]', 'levels[bytes[i++]]');
if (binaryCount !== 1) throw new Error(`Expected one workshop binary blob, got ${binaryCount}`);

// Shared byte cache lets language/score prefetch and first playback use one
// request. Decode gets a copy because decodeAudioData detaches ArrayBuffers.
const audioHelper = `
const audioBytes=new Map(),audioPending=new Set();
function fetchAudioBytes(url){
  if(!audioBytes.has(url)){
    const request=window.__assetFetch(url).then(response=>{
      if(!response.ok)throw new Error('音频载入失败 '+response.status+' '+url);
      return response.arrayBuffer();
    }).catch(err=>{audioBytes.delete(url);throw err});
    audioBytes.set(url,request);audioPending.add(request);
    request.finally(()=>audioPending.delete(request)).catch(()=>{});
  }
  return audioBytes.get(url);
}
`;
html = html.replace('const scoreData={', audioHelper + 'const scoreData={');

// Solo battles use five mirrored vehicle pairs. This patch only changes local
// roster/UI data and appended spawn points; the online 2–6 player rules remain
// in the original room protocol. All replacements are assertion-checked.
html = patchSolo5v5(html);

// Asset URLs are only consumed by CSS, image src, TextureLoader, or audio fetch.
// Keep a central async decoder and retain the original URL-keyed cache semantics.
const oldDecode = `  function decode(url){
    if(!url)return Promise.resolve(null);
    if(!decoded.has(url)){
      const s=atob(url.slice(url.indexOf(',')+1));
      const bytes=new Uint8Array(s.length);
      for(let j=0;j<s.length;j++)bytes[j]=s.charCodeAt(j);
      decoded.set(url,audio.decodeAudioData(bytes.buffer).catch(()=>null));
    }
    return decoded.get(url);
  }`;
const newDecode = `  function decode(url){
    if(!url)return Promise.resolve(null);
    if(!decoded.has(url)){
      const request=fetchAudioBytes(url);
      decoded.set(url,request.then(bytes=>audio.decodeAudioData(bytes.slice(0))).catch(err=>{
        console.error('音频解码失败',url,err.message);return null;
      }));
    }
    return decoded.get(url);
  }`;
if (!html.includes(oldDecode)) throw new Error('Audio decode block not found');
html = html.replace("      setTimeout(()=>{for(const url of Object.values(clips).flat())decode(url)},70);\n", '');
html = html.replace("  if(!muted&&level)audioStart();\n", '');
html = html.replace(oldDecode, newDecode);

const oldPrepare = `      const request=Promise.resolve().then(()=>{
        if(!uri)throw new Error('缺少配乐 '+id);
        const str=atob(uri.slice(uri.indexOf(',')+1)),bytes=new Uint8Array(str.length);
        for(let i=0;i<str.length;i++)bytes[i]=str.charCodeAt(i);
        return audio.decodeAudioData(bytes.buffer);
      });`;
const newPrepare = `      const request=fetchAudioBytes(uri).then(bytes=>audio.decodeAudioData(bytes.slice(0)));`;
if (!html.includes(oldPrepare)) throw new Error('Score decode block not found');
html = html.replace(oldPrepare, newPrepare);

// Defer hidden map-card and non-current country icon requests. The visible four
// garage cards and selected map still load before the original boot gate opens.
html = html.replace('<img alt="" src="\'+cards[i]+\'">', '<img alt="" data-src="\'+cards[i]+\'">');

// Protocol warning replaces the boot screen instead of producing a WebGL error.
html = html.replace('<div id="boot"><div id="loading"><strong>松岭山谷</strong>正在载入车库…</div></div>',
  `<div id="boot"><div id="loading"><strong>松岭山谷</strong><span id="bootMessage">正在载入车库…</span></div></div>`);
html = html.replace('<script>\n"use strict";', `<script>
"use strict";
if(location.protocol==='file:'){
  document.getElementById('bootMessage').textContent='多文件版本不能直接双击打开，请通过 HTTP 访问本目录（例如 node scripts/staticserve.mjs），或打开 reference/index.original.html 使用单文件原版。';
  document.getElementById('bootMessage').style.maxWidth='680px';
  document.getElementById('bootMessage').style.lineHeight='1.9';
  throw new Error('file protocol requires HTTP');
}`);

// Static hosting cannot provide the room WebSocket. Keep the panel and make the
// failure actionable without changing the Node room protocol.
html = html.replace("roomHint(was?'连接中断，已离开房间。可重新加入。':'无法连接房间服务，请使用在线版或稍后重试');",
  "roomHint(was?'连接中断，已离开房间。可重新加入。':'无法连接房间服务；静态托管没有联机功能，请运行 node server.js 后通过该服务打开页面。');");
html = html.replace('<div id="offline" hidden>联机需要房间服务器，请从在线游戏链接进入。双击本地文件可以在车库选车和单人出击。</div>',
  '<div id="offline" hidden>联机需要运行 Node 房间服务：在项目目录执行 node server.js，再打开 http://localhost:12345/。静态 HTTP 托管只能单人游玩。</div>');

const oldStart = `function startBattle(match=null){
  showMaps(false);dragPoint=null;`;
const newStart = `function startBattle(match=null){
  showMaps(false);dragPoint=null;
  if(!match&&selectedMap!==mapId){$('countdown').hidden=false;$('countdown').textContent='正在载入战场资源…';}`;
if (!html.includes(oldStart)) throw new Error('Battle start not found');
html = html.replace(oldStart, newStart);

// Send on meaningful input/aim changes immediately; unchanged input is only a
// one-second safety heartbeat. Shot requests are always sent by requestShot().
const oldInput = `function controls(shot=false){
  if(!online||!game.aim||game.ended||!player?.hp)return false;
  const down=k=>!game.paused&&keys.has('Key'+k)?1:0;
  return sendRoom({op:'i',f:down('W')-down('S'),s:down('A')-down('D'),a:game.aim.toArray(),sky:isSky(),shot});
}
setInterval(()=>{if(online&&network.ready)controls()},50);`;
const newInput = `const INPUT_HEARTBEAT_MS=1000;
let lastInputJSON='',lastInputSent=0;
function controls(shot=false,force=false){
  if(!online||!game.aim||game.ended||!player?.hp)return false;
  const down=k=>!game.paused&&keys.has('Key'+k)?1:0;
  const packet={op:'i',f:down('W')-down('S'),s:down('A')-down('D'),a:game.aim.toArray(),sky:isSky(),shot};
  const signature=JSON.stringify([packet.f,packet.s,packet.a,packet.sky]);
  const now=performance.now();
  if(!shot&&!force&&signature===lastInputJSON&&now-lastInputSent<INPUT_HEARTBEAT_MS)return true;
  if(!sendRoom(packet))return false;
  if(!shot){lastInputJSON=signature;lastInputSent=now}
  return true;
}
setInterval(()=>{if(online&&network.ready)controls()},50);`;
if (!html.includes(oldInput)) throw new Error('Input block not found');
const oldSelect = "reset();crew=next;language=crew===RADIO_CLIPS?'en':key;calibrate();";
const newSelect = oldSelect + "\n    for(const list of Object.values(next))for(const url of list)fetchAudioBytes(url).catch(()=>{});";
if (!html.includes(oldSelect)) throw new Error('Language select not found');
html = html.replace(oldSelect, newSelect);
html = html.replace("return {begin,motors,play,call,reset,has(key){return !!crew[key]?.length},language:()=>language,select(key){",
  "return {begin,motors,play,call,reset,decodeForAudit:url=>decode(url),has(key){return !!crew[key]?.length},language:()=>language,select(key){");
html = html.replace('function audioStart(){combatMix.begin()}',
  'function audioStart(){combatMix.begin()}\nwindow.__decodeAsset=url=>{audioStart();return combatMix.decodeForAudit(url)};');
const mouseMoveOld = `  game.pitch=clamp(game.pitch-e.movementY*k*.83,-.54,.37);
  dirty=true;
});`;
const mouseMoveNew = `  game.pitch=clamp(game.pitch-e.movementY*k*.83,-.54,.37);
  updateCamera();dirty=true;if(online)controls();
});`;
if (!html.includes(mouseMoveOld)) throw new Error('Mouse move block not found');
html = html.replace(mouseMoveOld, mouseMoveNew);
html = html.replace(oldInput, newInput);
html = html.replace("if(online&&!network.ready){network.ready=true;controls();sendRoom({op:'loaded'})}",
  "if(online&&!network.ready){network.ready=true;controls(false,true);sendRoom({op:'loaded'})}");

// Small additive resource scheduler. It waits for the original texture manager,
// then loads hidden card images, unselected country icons, and audio lazily.
const scheduler = `
<script>
(()=>{
  const requested=new Set();
  window.__assetRequested=requested;
  const complete=img=>{
    if(!img?.dataset.src||img.src)return;
    if(!img.dataset.observed){
      img.dataset.observed='1';
      const url=img.dataset.src;
      if(url.startsWith('assets/')&&!requested.has(url)){
        requested.add(url);window.__assets.requested.push(url);
      }
    }
    img.src=img.dataset.src;img.removeAttribute('data-src');
  };
  window.__assets={requested:[],failed:[]};
  window.__assetFetch=(input,init)=>{
    const url=typeof input==='string'?input:input.url;
    if(url.startsWith('assets/')&&!requested.has(url)){requested.add(url);window.__assets.requested.push(url);}
    return fetch(input,init).then(response=>{
      if(url.startsWith('assets/')&&!response.ok)
        window.__assets.failed.push({url,status:response.status});
      return response;
    }).catch(err=>{
      if(url.startsWith('assets/'))window.__assets.failed.push({url,error:err.message});
      throw err;
    });
  };
  const observe=()=>{
    for(const img of document.querySelectorAll('img[data-src]')){
      if(img.getClientRects().length&&img.closest('[hidden]')===null)complete(img);
    }
  };
  const iconTimer=setInterval(observe,120);
  setTimeout(()=>clearInterval(iconTimer),120000);
  window.addEventListener('load',()=>setTimeout(observe,0));
  document.addEventListener('click',()=>setTimeout(observe,0),true);
  const prefetchIcons=()=>{
    for(const img of document.querySelectorAll('img[data-src]'))complete(img);
  };
  // Hidden map cards are small. Fetch them only after the original garage gate
  // has opened, so they cannot compete with first-screen textures.
  const idle=setInterval(()=>{
    if(document.getElementById('boot').hidden){
      clearInterval(idle);setTimeout(prefetchIcons,2500);
    }
  },250);
})();
</script>`;
html = html.replace('<script>\n"use strict";', scheduler + '\n<script>\n"use strict";');

// The workshop environment participates in the original garage boot gate.
html = html.replace('function workshopEnvironment(){', 'async function workshopEnvironment(){');
if (!html.includes('if(!panorama.image || !texturesReady)return;')) throw new Error('Frame gate not found');
html = html.replace('if(!panorama.image || !texturesReady)return;',
  `if(!panorama.image || !texturesReady || (home&&!hangar.userData.environmentReady))return;
  if(!home&&$('countdown').textContent==='正在载入战场资源…')$('countdown').hidden=true;`);
const hangarLine = 'const hangar=buildHangar(),garageCam=new T.PerspectiveCamera(32,1,.1,140);';
if (!html.includes(hangarLine)) throw new Error('Hangar initialization not found');
html = html.replace(hangarLine, hangarLine + `
window.__workshopPromise=workshopEnvironment().then(texture=>{
  hangar.userData.environment=texture;hangar.userData.environmentReady=true;
  if(home&&displayModel){hangar.environment=texture;dirty=true}
}).catch(err=>console.error("工坊环境载入失败",err));`);
const workshopCall = 'if(!scene.environment)scene.environment=workshopEnvironment();';
if (!html.includes(workshopCall)) throw new Error('Workshop render call not found');
html = html.replace(workshopCall,
  'if(!scene.environment&&hangar.userData.environment)scene.environment=hangar.userData.environment;');

writeFileSync(join(root, 'index.html'), html);
mkdirSync(join(root, 'assets'), { recursive: true });
const kept = new Set([...assets.map(a => a.file), 'manifest.json']);
for (const file of readdirSync(join(root, 'assets')))
  if (!kept.has(file)) rmSync(join(root, 'assets', file));
for (const a of assets) writeFileSync(join(root, 'assets', a.file), a.bytes);
const manifest = {
  original: originalHash,
  count: assets.length,
  bytes: assets.reduce((n, a) => n + a.bytes.length, 0),
  files: assets.map(a => ({ file: a.file, mime: a.mime, bytes: a.bytes.length })),
};
writeFileSync(join(root, 'assets/manifest.json'), JSON.stringify(manifest, null, 2) + '\n');
console.log(`Built ${assets.length} assets (${manifest.bytes} decoded bytes), index.html ${Buffer.byteLength(html)} bytes`);
