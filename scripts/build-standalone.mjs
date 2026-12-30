import { mkdir, readFile, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import * as esbuild from 'esbuild';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const rootDir = path.resolve(__dirname, '..');
const outDir = path.join(rootDir, 'dist-standalone');
const outFile = path.join(outDir, 'grandmaster-3d-chess.html');

function escapeInlineScript(code) {
  return code.replace(/<\/script/gi, '<\\/script');
}

function escapeInlineStyle(css) {
  return css.replace(/<\/style/gi, '<\\/style');
}

async function collectModelAssets() {
  const modelsDir = path.join(rootDir, 'public', 'models');
  const manifestPath = path.join(modelsDir, 'manifest.json');
  const manifestRaw = await readFile(manifestPath);
  const manifest = JSON.parse(manifestRaw.toString('utf8'));

  const assets = {
    'models/manifest.json': {
      mime: 'application/json',
      b64: manifestRaw.toString('base64'),
    },
  };

  const relUrls = new Set();
  if (manifest.board?.url) relUrls.add(manifest.board.url);
  if (manifest.pieces) {
    for (const cfg of Object.values(manifest.pieces)) {
      if (cfg?.url) relUrls.add(cfg.url);
      if (cfg?.whiteUrl) relUrls.add(cfg.whiteUrl);
      if (cfg?.blackUrl) relUrls.add(cfg.blackUrl);
    }
  }

  for (const relUrl of relUrls) {
    const cleanRel = String(relUrl).replace(/^\.\//, '').replace(/^\//, '');
    const absPath = path.join(rootDir, 'public', cleanRel);
    const bytes = await readFile(absPath);
    const mime = cleanRel.endsWith('.glb')
      ? 'model/gltf-binary'
      : cleanRel.endsWith('.gltf')
        ? 'model/gltf+json'
        : 'application/octet-stream';
    assets[cleanRel] = {
      mime,
      b64: bytes.toString('base64'),
    };
  }

  return assets;
}

async function buildStandalone() {
  const [workerResult, appResult, assets, templateHtml] = await Promise.all([
    esbuild.build({
      entryPoints: [path.join(rootDir, 'src/ai/aiWorker.ts')],
      bundle: true,
      format: 'iife',
      minify: true,
      target: 'es2020',
      write: false,
    }),
    esbuild.build({
      entryPoints: [path.join(rootDir, 'src/main.ts')],
      bundle: true,
      format: 'iife',
      minify: true,
      target: 'es2020',
      outdir: outDir,
      write: false,
      define: {
        'import.meta.url': '"https://chess3d.local/"',
      },
    }),
    collectModelAssets(),
    readFile(path.join(rootDir, 'index.html'), 'utf8'),
  ]);

  const workerCode = workerResult.outputFiles[0].text;
  const appJsFile = appResult.outputFiles.find((f) => f.path.endsWith('.js'));
  const appCssFile = appResult.outputFiles.find((f) => f.path.endsWith('.css'));

  if (!appJsFile || !appCssFile) {
    throw new Error('Expected both JS and CSS outputs from esbuild standalone build.');
  }

  const preBootShim = `(function(){
window.__CHESS3D_STANDALONE__=true;
window.__CHESS3D_WORKER_SOURCE__=${JSON.stringify(workerCode)};
var ASSETS=${JSON.stringify(assets)};
function resolveKey(raw){
if(!raw)return null;
var s=String(raw).split('?')[0].split('#')[0].replace(/^https?:\\/\\/chess3d\\.local\\//i,'').replace(/^\\.\\//,'').replace(/^\\//,'');
if(ASSETS[s])return s;
var i=s.indexOf('models/');
if(i>=0){var t=s.slice(i);if(ASSETS[t])return t;}
return null;
}
function decodeB64(b64){
var bin=atob(b64),len=bin.length,out=new Uint8Array(len);
for(var i=0;i<len;i++)out[i]=bin.charCodeAt(i);
return out;
}
var NativeReq=window.Request;
if(NativeReq){
function PatchedRequest(input,init){
if(typeof input==='string'){var k=resolveKey(input);if(k)return new NativeReq('https://chess3d.local/'+k,init);}
return new NativeReq(input,init);
}
PatchedRequest.prototype=NativeReq.prototype;
try{Object.setPrototypeOf(PatchedRequest,NativeReq);}catch(_e){}
window.Request=PatchedRequest;
}
var nativeFetch=window.fetch?window.fetch.bind(window):null;
window.fetch=function(input,init){
var u=typeof input==='string'?input:(input&&typeof input==='object'&&'url' in input?input.url:String(input));
var k=resolveKey(u);
if(k){
var e=ASSETS[k],bytes=decodeB64(e.b64);
return Promise.resolve(new Response(bytes,{status:200,statusText:'OK',headers:{'Content-Type':e.mime,'Content-Length':String(bytes.byteLength)}}));
}
if(nativeFetch)return nativeFetch(input,init);
return Promise.reject(new Error('Network fetch unavailable in standalone build: '+u));
};
})();`;

  // Strip external Google Fonts tags (CSP-safe & 100% offline) and dev module script
  let html = templateHtml
    .replace(/<link[^>]+fonts\.googleapis\.com[^>]*>\s*/gi, '')
    .replace(/<link[^>]+fonts\.gstatic\.com[^>]*>\s*/gi, '')
    .replace(/<script\s+type="module"\s+src="\/src\/main\.ts"><\/script>/i, '');

  const inlineStyleTag = `<style>\n${escapeInlineStyle(appCssFile.text)}\n</style>`;
  const inlineScripts = [
    '<!-- STANDALONE_BUILD_MARKER -->',
    `<script>\n${escapeInlineScript(preBootShim)}\n</script>`,
    `<script>\n${escapeInlineScript(appJsFile.text)}\n</script>`,
  ].join('\n');

  html = html.replace('</head>', `${inlineStyleTag}\n  </head>`);
  html = html.replace('</body>', `${inlineScripts}\n  </body>`);

  await mkdir(outDir, { recursive: true });
  await writeFile(outFile, html, 'utf8');

  const sizeKb = (Buffer.byteLength(html, 'utf8') / 1024).toFixed(1);
  console.log(
    `[standalone] Wrote ${path.relative(rootDir, outFile)} (${sizeKb} KB, ${Object.keys(assets).length} embedded 3D model assets)`
  );
}

buildStandalone().catch((err) => {
  console.error('[standalone] Build failed:', err);
  process.exit(1);
});
