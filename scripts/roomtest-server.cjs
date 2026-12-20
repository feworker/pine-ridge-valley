// Test-only wrapper: execute the unchanged server.js and add GET /assets/*.
// Production hosting should add the same static route to the integrated server.
const fs = require('node:fs');
const path = require('node:path');
const Module = require('node:module');
const root = path.resolve(process.argv[2] || path.join(__dirname, '..'));
const source = fs.readFileSync(path.join(root, 'server.js'), 'utf8');
const marker = 'const server=http.createServer((req,res)=>{';
const at = source.lastIndexOf(marker);
if (at < 0) throw new Error('server HTTP block not found');
const route = `const route=req.url.split('?')[0];
    if(route.startsWith('/assets/')){
      const file=path.join(${JSON.stringify(root)},route);
      if(!file.startsWith(${JSON.stringify(path.join(root, 'assets'))}+'/')){res.writeHead(404);res.end();return}
      const types={'.webp':'image/webp','.jpg':'image/jpeg','.mp3':'audio/mpeg','.bin':'application/octet-stream'};
      res.setHeader('Cache-Control','no-store');
      res.setHeader('Content-Type',types[path.extname(file)]||'application/octet-stream');
      const src=fs.createReadStream(file);src.on('error',()=>{res.writeHead(404);res.end()});src.pipe(res);return;
    }`;
const patched = source.slice(at).replace("const route=req.url.split('?')[0];", route);
const m = new Module(path.join(root, 'server.js'), module);
m.filename = path.join(root, 'server.js');
m.paths = Module._nodeModulePaths(root);
m._compile(source.slice(0, at) + '\nconst path=require("node:path");\n' + patched, m.filename);
