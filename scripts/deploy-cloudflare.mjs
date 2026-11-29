import { readFileSync, readdirSync } from 'node:fs';
import { join, relative, extname } from 'node:path';
import { createHash } from 'node:crypto';

// Direct Cloudflare API upload; only the dedicated Hamiya Worker is in scope.
const account = '37e54394b554f4b7a9f03b7e2b0672f4';
const worker = 'hamiya-customer';
const origin = 'https://hamiya-customer.yenedeen.workers.dev';
const base = 'https://api.cloudflare.com/client/v4/accounts/' + account;
const token = process.env.CLOUDFLARE_API_TOKEN;
if (!token) throw new Error('CLOUDFLARE_API_TOKEN is missing');
async function api(path, method, body, auth = token, type) {
  const headers = { Authorization: 'Bearer ' + auth };
  if (type) headers['Content-Type'] = type;
  const r = await fetch(base + path, { method, headers, body, signal: AbortSignal.timeout(120000) });
  const data = await r.json().catch(() => null);
  if (!r.ok || !data?.success) {
    // Report only status and numeric error codes, never credentials or upload JWTs.
    throw new Error(method + ' ' + path + ' failed: HTTP ' + r.status + ' codes ' + (data?.errors || []).map(e => e.code).join(','));
  }
  return data.result;
}
const manifest = {};
const files = new Map();
const types = { html:'text/html; charset=utf-8',js:'application/javascript',mjs:'application/javascript',css:'text/css',json:'application/json',webmanifest:'application/manifest+json',svg:'image/svg+xml',webp:'image/webp',png:'image/png',jpg:'image/jpeg',jpeg:'image/jpeg',avif:'image/avif',ico:'image/x-icon',ttf:'font/ttf',woff:'font/woff',woff2:'font/woff2',txt:'text/plain',pdf:'application/pdf' };
function walk(dir) {
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    const path = join(dir, entry.name);
    if (path === 'dist/updates') continue;
    if (entry.isDirectory()) walk(path);
    else if (entry.isFile()) {
      const bytes = readFileSync(path);
      const ext = extname(path).slice(1).toLowerCase();
      const hash = createHash('sha256').update(bytes.toString('base64') + ext).digest('hex').slice(0,32);
      if (bytes.length > 25 * 1024 * 1024) throw new Error('Asset exceeds Cloudflare size limit: ' + path);
      manifest['/' + relative('dist',path).split('\\').join('/')] = { hash, size: bytes.length };
      files.set(hash, {bytes, type:types[ext] || 'application/octet-stream'});
    }
  }
}
walk('dist');
if (!manifest['/index.html'] || !manifest['/app.html']) throw new Error('Both web entrypoints are required');
const commit = process.env.GITHUB_SHA;
if (!/^[a-f0-9]{40}$/.test(commit || '')) throw new Error('Missing full deployment commit');
for (const [file, marker] of [['index.html','marketing-root'],['app.html','hamiya-startup']]) {
  const html = readFileSync('dist/'+file,'utf8');
  if (!html.includes(commit) || !html.includes(marker)) throw new Error('Local built HTML verification failed: '+file);
}
const session = await api('/workers/scripts/'+worker+'/assets-upload-session','POST',JSON.stringify({manifest}),token,'application/json');
let completion = session.buckets.length === 0 ? session.jwt : undefined;
for (const bucket of session.buckets) {
  const form = new FormData();
  for (const hash of bucket) {
    const file = files.get(hash);
    if (!file) throw new Error('Unexpected asset hash');
    form.append(hash, new Blob([file.bytes.toString('base64')],{type:file.type}),hash);
  }
  const result = await api('/workers/assets/upload?base64=true','POST',form,session.jwt);
  if (result?.jwt) completion = result.jwt;
}
if (!completion) throw new Error('Asset upload incomplete');
const form = new FormData();
form.append('metadata',new Blob([JSON.stringify({
  main_module:'worker.mjs', compatibility_date:'2026-11-29',
  bindings:[{name:'ASSETS',type:'assets'},{name:'RELEASES',type:'r2_bucket',bucket_name:'hamiya-releases'}],
  assets:{jwt:completion,config:{html_handling:'auto-trailing-slash',not_found_handling:'none',run_worker_first:['/updates/*','/api/*']}},
  keep_bindings:['secret_text']
})],{type:'application/json'}));
form.append('worker.mjs',new Blob([readFileSync('cloudflare/worker.mjs')],{type:'application/javascript+module'}),'worker.mjs');
await api('/workers/scripts/'+worker,'PUT',form);
console.log('Hamiya Worker assets uploaded; verifying web entrypoints');
for (const [path, marker] of [['/','marketing-root'],['/app','hamiya-startup']]) {
  let verified = false;
  for (let attempt = 1; attempt <= 12; attempt++) {
    try {
      const response = await fetch(origin+path+'?build='+commit+'&attempt='+attempt,{
        cache:'no-store',redirect:'follow',headers:{'Cache-Control':'no-cache','Accept':'text/html'},signal:AbortSignal.timeout(15000)
      });
      const html = await response.text();
      const hasCommit = html.includes(commit);
      const hasMarker = html.includes(marker);
      const sameOrigin = new URL(response.url).origin === origin;
      console.log('Verification '+path+' attempt '+attempt+': HTTP '+response.status+', URL '+response.url+', content-type '+response.headers.get('content-type')+', bytes '+Buffer.byteLength(html)+', commit '+hasCommit+', expected shell '+hasMarker);
      if (response.ok && sameOrigin && hasCommit && hasMarker) { verified = true; break; }
    } catch (error) {
      console.log('Verification '+path+' attempt '+attempt+': '+error.name+' '+error.message);
    }
    if (attempt < 12) await new Promise(resolve => setTimeout(resolve,5000));
  }
  if (!verified) throw new Error('Deployed entrypoint failed verification: '+path);
}
console.log('Cloudflare website verified at '+origin);
