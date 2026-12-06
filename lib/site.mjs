import { readFile } from 'node:fs/promises';
import { articleIdPattern, listArticles, readArticle, saveArticle } from './articles.mjs';
import { checkPassword, configureOwner, getOwner, hasSession, noSessionCookie, sessionCookie } from './auth.mjs';
import { loginPage } from './login-page.mjs';

const page = await readFile(new URL('../index.html', import.meta.url), 'utf8');

const commonHeaders = {
  'Cache-Control': 'private, no-store',
  'X-Content-Type-Options': 'nosniff',
  'Referrer-Policy': 'no-referrer',
  'X-Robots-Tag': 'noindex, nofollow',
};
const htmlHeaders = {
  ...commonHeaders,
  'Content-Type': 'text/html; charset=utf-8',
  'Content-Security-Policy': "default-src 'none'; script-src 'unsafe-inline'; style-src 'unsafe-inline'; connect-src 'self'; base-uri 'none'; form-action 'self'; frame-ancestors 'none'",
};
const html = (body, status = 200) => new Response(body, { status, headers: htmlHeaders });
const json = (body, status = 200) => Response.json(body, { status, headers: commonHeaders });
const home = (cookie) => new Response(null, {
  status: 303,
  headers: { ...commonHeaders, Location: '/', ...(cookie ? { 'Set-Cookie': cookie } : {}) },
});

export async function handle(request, store, setupDigest) {
  const url = new URL(request.url);
  const { pathname } = url;
  const { method } = request;
  const mightWrite = ['POST', 'PUT', 'DELETE'].includes(method);
  if (mightWrite && request.headers.get('Origin') !== url.origin) return json({}, 403);
  const owner = await getOwner(store);

  if (pathname === '/signout' && method === 'POST') return home(noSessionCookie());
  if (pathname === '/setup' && owner) return home();
  if (pathname === '/setup' && method === 'GET') return html(loginPage({ setup: true }));
  if (pathname === '/signin' || pathname === '/setup') {
    if (method !== 'POST') return home();
    const raw = await request.text();
    if (raw.length > 2000) return json({}, 400);
    const form = new URLSearchParams(raw);
    const password = form.get('password') ?? '';
    if (pathname === '/setup') {
      const key = form.get('key') ?? '';
      const created = key && password.length >= 12 && password.length <= 128
        ? await configureOwner(store, key, password, setupDigest) : null;
      if (created) return home(sessionCookie(created));
      return html(loginPage({ setup: true, message: 'راه‌اندازی انجام نشد. لینک اولیه را دوباره باز کن.' }), 403);
    }
    if (owner && password && password.length <= 128 && await checkPassword(owner, password)) {
      return home(sessionCookie(owner));
    }
    return html(loginPage({ message: 'رمز ورود درست نیست.' }), 401);
  }

  const authenticated = hasSession(request, owner);
  if (pathname === '/' && (method === 'GET' || method === 'HEAD')) {
    return html(method === 'HEAD' ? null : authenticated ? page : loginPage());
  }
  if (!authenticated) return json({}, 401);
  if (pathname === '/api/articles' && method === 'GET') {
    return json({ articles: await listArticles(store), canEdit: true });
  }
  const articlePath = pathname.match(/^\/api\/articles\/([^/]+)$/);
  if (!articlePath || !articleIdPattern.test(articlePath[1]) || !mightWrite) return json({}, 404);
  const [, id] = articlePath;
  const fields = method === 'DELETE' ? null : await readArticle(request);
  if (method !== 'DELETE' && !fields) return json({}, 400);
  const status = await saveArticle(store, method, id, fields);
  return json({ id }, status);
}

