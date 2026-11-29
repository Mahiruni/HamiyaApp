import test from 'node:test';
import assert from 'node:assert/strict';
import { resolveUpdateOrigin, legacyUpdateOrigin } from '../src/update-policy.ts';
import worker from '../cloudflare/worker.mjs';

test('release origins remain HTTPS and build-pinned', () => {
  assert.equal(resolveUpdateOrigin(), legacyUpdateOrigin);
  assert.equal(resolveUpdateOrigin('https://hamiya.example.com/'), 'https://hamiya.example.com');
  for (const value of ['http://hamiya.example.com', 'https://hamiya.example.com/path',
    'https://user@hamiya.example.com', 'https://hamiya.example.com?x=1']) {
    assert.throws(() => resolveUpdateOrigin(value));
  }
});
test('release metadata is never cached and missing bundles fail closed', async () => {
  const env = { RELEASES: { get: async key => key.endsWith('.json') ?
    { size: 2, httpEtag: '"a"', body: '{}' } : null } };
  const base = 'https://hamiya.example.com';
  const result = await worker.fetch(new Request(base + '/updates/latest.json'), env);
  assert.equal(result.status, 200);
  assert.equal(result.headers.get('Cache-Control'), 'no-store');
  assert.equal(result.headers.get('Access-Control-Allow-Origin'), '*');
  assert.equal((await worker.fetch(new Request(base + '/updates/hamiya-' + 'a'.repeat(40) + '.zip'), env)).status, 503);
});
test('app route preserves distinct marketing and application entries', async () => {
  const env = { ASSETS: { fetch: async request => new Response(new URL(request.url).pathname) } };
  assert.equal(await (await worker.fetch(new Request('https://hamiya.example.com/app'), env)).text(), '/app.html');
  assert.equal(await (await worker.fetch(new Request('https://hamiya.example.com/'), env)).text(), '/index.html');
});
