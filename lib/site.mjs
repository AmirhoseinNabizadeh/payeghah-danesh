import { readFile } from 'node:fs/promises';
import { articleIdPattern, listArticles, readArticle, saveArticle } from './articles.mjs';

const page = await readFile(new URL('../index.html', import.meta.url), 'utf8');

const commonHeaders = {
  'Cache-Control': 'no-store',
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
const home = () => new Response(null, {
  status: 303,
  headers: { ...commonHeaders, Location: '/' },
});

export async function handle(request, store) {
  const url = new URL(request.url);
  const { pathname } = url;
  const { method } = request;
  if (['/signin', '/signout', '/setup'].includes(pathname)) return home();
  if (pathname === '/' && (method === 'GET' || method === 'HEAD')) {
    return html(method === 'HEAD' ? null : page);
  }
  const download = pathname.match(/^\/downloads\/(payeghah-danesh-v\d+\.\d+\.\d+\.zip)$/);
  if (download && ['GET', 'HEAD'].includes(method)) {
    const [, filename] = download;
    try {
      const archive = await readFile(new URL('../downloads/' + filename, import.meta.url));
      return new Response(method === 'HEAD' ? null : archive, {
        headers: {
          ...commonHeaders,
          'Cache-Control': 'public, max-age=86400, immutable',
          'Content-Type': 'application/zip',
          'Content-Disposition': 'attachment; filename="' + filename + '"',
          'Content-Length': String(archive.length),
        },
      });
    } catch (error) {
      if (error.code !== 'ENOENT') throw error;
      return json({ error: 'فایل این نسخه پیدا نشد.' }, 404);
    }
  }
  if (pathname === '/api/articles' && method === 'GET') {
    return json({ articles: await listArticles(store), canEdit: true });
  }
  const articlePath = pathname.match(/^\/api\/articles\/([^/]+)$/);
  if (!articlePath || !articleIdPattern.test(articlePath[1]) || !['POST', 'PUT', 'DELETE'].includes(method)) {
    return json({ error: 'مسیر مقاله پیدا نشد.' }, 404);
  }
  const origin = request.headers.get('Origin');
  if (request.headers.get('Sec-Fetch-Site') === 'cross-site' || (origin && origin !== url.origin)) {
    return json({ error: 'درخواست را از داخل همین سایت بفرست.' }, 403);
  }
  const [, id] = articlePath;
  const fields = method === 'DELETE' ? null : await readArticle(request);
  if (method !== 'DELETE' && !fields) return json({ error: 'عنوان، خلاصه یا متن مقاله معتبر نیست.' }, 400);
  const status = await saveArticle(store, method, id, fields);
  if (status === 404) return json({ error: 'مقاله دیگر در دسترس نیست.' }, status);
  if (status === 409) return json({ error: 'اطلاعات هم‌زمان تغییر کرد. دوباره تلاش کن.' }, status);
  return json({ id }, status);
}

