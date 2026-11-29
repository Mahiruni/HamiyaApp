// Cloudflare entrypoint; ASSETS points to the built dist directory.
export default {
  async fetch(request, env) {
    const url = new URL(request.url);
    const path = url.pathname;
    const releasePath = /^\/updates\/(latest\.json|hamiya-[a-f0-9]{40}\.zip)$/.test(path);
    if (releasePath || path === '/api/android') {
      const headers = new Headers({
        'Access-Control-Allow-Origin': '*',
        'Access-Control-Allow-Methods': 'GET, HEAD, OPTIONS',
        'X-Content-Type-Options': 'nosniff',
      });
      if (request.method === 'OPTIONS') return new Response(null, { status: 204, headers });
      if (!['GET', 'HEAD'].includes(request.method)) {
        headers.set('Allow', 'GET, HEAD, OPTIONS');
        return new Response(null, { status: 405, headers });
      }
      const key = path === '/api/android' ? 'android/Hamiya.apk' : path.slice(1);
      const object = env.RELEASES && await (request.method === 'HEAD'
        ? env.RELEASES.head(key) : env.RELEASES.get(key));
      if (!object) {
        headers.set('Cache-Control', 'no-store');
        return new Response(null, { status: 503, headers });
      }
      headers.set('Content-Length', String(object.size));
      headers.set('ETag', object.httpEtag);
      headers.set('Content-Type', path.endsWith('.json') ? 'application/json' :
        path === '/api/android' ? 'application/vnd.android.package-archive' : 'application/zip');
      headers.set('Cache-Control', path.endsWith('.zip') ? 'public, max-age=31536000, immutable' : 'no-store');
      if (path === '/api/android') headers.set('Content-Disposition', 'attachment; filename="Hamiya.apk"');
      return new Response(request.method === 'HEAD' ? null : object.body, { headers });
    }
    if (path.startsWith('/updates/') || path.startsWith('/api/')) return new Response(null, { status: 404 });
    if (path === '/') {
      url.pathname = '/index.html';
      return env.ASSETS.fetch(new Request(url, request));
    }
    if (path === '/app' || path === '/app/') {
      url.pathname = '/app.html';
      return env.ASSETS.fetch(new Request(url, request));
    }
    return env.ASSETS.fetch(request);
  },
};
