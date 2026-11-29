import { readFileSync } from 'node:fs';
import { createHash, createPublicKey, verify } from 'node:crypto';
import { releaseSigningPayload } from '../src/update-policy.ts';

const origin = 'https://hamiya-customer.yenedeen.workers.dev';
const base = 'https://api.cloudflare.com/client/v4/accounts/37e54394b554f4b7a9f03b7e2b0672f4/r2/buckets/hamiya-releases/objects/';
const token = process.env.CLOUDFLARE_API_TOKEN;
const publicKey = process.env.VITE_HAMIYA_UPDATE_PUBLIC_KEY;
const commit = process.env.GITHUB_SHA;
if (!token || !publicKey || !/^[a-f0-9]{40}$/.test(commit || '')) throw new Error('Release credentials or commit unavailable');
const verifier = createPublicKey({key:Buffer.from(publicKey,'base64'),format:'der',type:'spki'});
const digest = bytes => createHash('sha256').update(bytes).digest('hex');
const metadata = readFileSync('dist/updates/latest.json');
const release = JSON.parse(metadata);
const key = 'updates/hamiya-' + commit + '.zip';
const archive = readFileSync('dist/' + key);
function validateSignature(m) {
  if (m.schema !== 1 || m.appId !== 'com.hamiyainvestmentgroup.customer' ||
      !/^[a-f0-9]{40}$/.test(m.commit) || m.url !== origin+'/updates/hamiya-'+m.commit+'.zip' ||
      !/^[A-Za-z0-9+/]{86}==$/.test(m.signature || '') ||
      !verify('sha256',Buffer.from(releaseSigningPayload(m)),{key:verifier,dsaEncoding:'ieee-p1363'},Buffer.from(m.signature,'base64')))
    throw new Error('Untrusted signed release metadata');
}
validateSignature(release);
if (release.commit !== commit || release.bytes !== archive.length || archive.length > 50_000_000 ||
    archive.length === 0 || release.checksum !== digest(archive))
  throw new Error('Release bundle integrity failure');

async function request(path, method='GET', bytes, contentType) {
  const headers = {Authorization:'Bearer '+token};
  if (contentType) headers['Content-Type'] = contentType;
  const response = await fetch(base+path,{method,headers,body:bytes,signal:AbortSignal.timeout(120000)});
  if (method==='GET' && response.status===404) return null;
  if (!response.ok) throw new Error('R2 '+method+' failed: HTTP '+response.status);
  if (method==='PUT') {
    const data=await response.json();
    if (!data.success) throw new Error('R2 upload rejected');
    return null;
  }
  return Buffer.from(await response.arrayBuffer());
}
async function assertHead() {
  const gh=process.env.GITHUB_TOKEN;
  if (!gh) throw new Error('GitHub branch-head verification unavailable');
  const r=await fetch('https://api.github.com/repos/Mahiruni/HamiyaApp/git/ref/heads/main',
    {headers:{Authorization:'Bearer '+gh,Accept:'application/vnd.github+json'},signal:AbortSignal.timeout(15000)});
  if (!r.ok || (await r.json()).object?.sha!==commit) throw new Error('Release superseded or branch head unavailable');
}
async function publicRead(path) {
  const r=await fetch(origin+'/'+path+'?verify='+commit,{cache:'no-store',signal:AbortSignal.timeout(120000)});
  if (!r.ok) throw new Error('Public release verification failed: HTTP '+r.status);
  return Buffer.from(await r.arrayBuffer());
}
await assertHead();
const current = await request('updates/latest.json');
if (current) {
  const previous = JSON.parse(current);
  validateSignature(previous);
  if (previous.commit === commit) {
    const bytes = await publicRead(key);
    if (bytes.length !== previous.bytes || digest(bytes) !== previous.checksum) throw new Error('Previously published archive failed integrity check');
    const live = await publicRead('updates/latest.json');
    if (!live.equals(current)) throw new Error('Public manifest differs from R2');
    console.log('Signed release already published and verified: '+previous.version);
    process.exit(0);
  }
}
const existing=await request(key);
if (existing && !existing.equals(archive)) throw new Error('Immutable archive conflict; publish a new commit');
if (!existing) await request(key,'PUT',archive,'application/octet-stream');
const uploaded=await publicRead(key);
if (uploaded.length!==release.bytes || digest(uploaded)!==release.checksum) throw new Error('Public archive checksum mismatch');
await assertHead();
// Publish the signed pointer only after the archive is publicly readable and verified.
await request('updates/latest.json','PUT',metadata,'application/json');
const live=await publicRead('updates/latest.json');
if (!live.equals(metadata)) throw new Error('Public manifest verification failed');
validateSignature(JSON.parse(live));
console.log('Signed Cloudflare update published and verified: '+release.version);
