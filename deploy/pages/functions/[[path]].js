// Pages Function for the landing-page mirror (.kiro/specs/pages-host, R2, R11, R15).
// Nobody can reach the rack from pages.dev, so nothing is passed on to it: the spring's state and the board row are
// static snapshots from the mirror's own files (R11, R15), the camera is refused, every other rack route is refused,
// and everything else is a static file. The Function makes no request to any other host.

export const STATE = '/evidence/rack-state.json';       // written by tools/pages-build.mjs from the rack snapshot (R15)
export const SNAPSHOT = '/evidence/wizard-boards.json'; // written by tools/pages-build.mjs, undated (R11, R13a)
const ROUTES = new Map([['/heart/api/state', STATE], ['/ears/api/job/boards', SNAPSHOT]]);
const FRAME = '/ears/api/job/frame';
const BLOCKED = ['/heart/', '/ears/', '/strip/', '/minds/', '/kit/api/', '/brain/'];

function json(status, body, extra) {
  const h = { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store', 'x-content-type-options': 'nosniff' };
  return new Response(JSON.stringify(body), { status, headers: Object.assign(h, extra || {}) });
}

// A snapshot from the static files. Anything but a 2xx from them is 503 (never 401 or 403: front.js reads those as "shut").
async function fromAssets(request, env, path) {
  try {
    if (!env || !env.ASSETS || typeof env.ASSETS.fetch !== 'function') throw new Error();
    const r = await env.ASSETS.fetch(new Request(new URL(path, request.url), { method: 'GET' }));
    if (!r || r.status < 200 || r.status > 299) throw new Error();
    const body = request.method === 'HEAD' ? null : await r.arrayBuffer();
    return new Response(body, { status: 200, headers: { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store', 'x-content-type-options': 'nosniff', 'x-preview': 'snapshot' } });
  } catch {
    return json(503, { error: 'snapshot missing' });
  }
}

export async function handle(request, env) {
  const url = new URL(request.url);
  const m = request.method;
  if (m !== 'GET' && m !== 'HEAD') return json(405, { error: 'method not allowed' }, { allow: 'GET, HEAD' });
  if (ROUTES.has(url.pathname)) return fromAssets(request, env, ROUTES.get(url.pathname));
  if (url.pathname === FRAME) return json(403, { error: 'no camera on this mirror' });
  if (BLOCKED.some((p) => url.pathname.startsWith(p))) return json(403, { error: 'read-only mirror: run it on the rack' });
  if (env && env.ASSETS && typeof env.ASSETS.fetch === 'function') return env.ASSETS.fetch(request);
  return new Response('not found', { status: 404 });
}

export function onRequest(context) {
  return handle(context.request, context.env);
}
