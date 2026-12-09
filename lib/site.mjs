import { readFile } from 'node:fs/promises';
import { articleIdPattern, articleHistory, trashArticles, findArticle, listArticles, readArticle, saveArticle } from './articles.mjs';
import { agentStatus, saveAgentRun } from './agent.mjs';
import { automaticFindings, reviewFingerprint, reviewFor, saveReview } from './reviews.mjs';
import { mediaResponse } from './media.mjs';
import { articlePage, dashboardPage, notFoundPage, trashPage, historyPage, agentPage, reviewPage } from './views.mjs';

const assets = new Map([
  ['site.css', 'text/css; charset=utf-8'],
  ['dashboard.js', 'text/javascript; charset=utf-8'],
  ['vazirmatn.woff2', 'font/woff2'],
]);

const commonHeaders = {
  'Cache-Control': 'no-store',
  'X-Content-Type-Options': 'nosniff',
  'Referrer-Policy': 'no-referrer',
  'X-Robots-Tag': 'noindex, nofollow',
};
const htmlHeaders = {
  ...commonHeaders,
  'Content-Type': 'text/html; charset=utf-8',
  'Content-Security-Policy': "default-src 'none'; script-src 'self'; style-src 'self'; font-src 'self'; img-src 'self' https:; media-src 'self' https:; frame-src https://www.aparat.com https://www.youtube-nocookie.com; connect-src 'self'; base-uri 'none'; form-action 'self'; frame-ancestors 'none'",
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
  const reading = method === 'GET' || method === 'HEAD';
  if (['/signin', '/signout', '/setup'].includes(pathname)) return home();
  const origin = request.headers.get('Origin');
  if (!reading && (request.headers.get('Sec-Fetch-Site') === 'cross-site' || (origin && origin !== url.origin))) {
    return json({ error: 'درخواست را از داخل همین سایت بفرست.' }, 403);
  }
  if (pathname === '/trash' && reading) return html(method === 'HEAD' ? null : trashPage(await trashArticles(store)));
  if (pathname === '/agent' && reading) return html(method === 'HEAD' ? null : agentPage(await agentStatus(store)));
  if (pathname === '/reviews' && reading) {
    if (method === 'HEAD') return html(null);
    const articles = await listArticles(store);
    const entries = await Promise.all(articles.map(async article => ({
      article, review: await reviewFor(store, article), automatic: automaticFindings(article),
    })));
    return html(reviewPage(entries, url.searchParams.get('status')));
  }
  const reviewPath = pathname.match(/^\/api\/reviews\/([0-9a-f-]+)$/);
  if (reviewPath && articleIdPattern.test(reviewPath[1]) && ['GET', 'POST', 'PUT'].includes(method)) {
    const article = await findArticle(store, reviewPath[1]);
    if (!article) return json({ error: 'مقاله پیدا نشد.' }, 404);
    if (method === 'GET') return json({ review: await reviewFor(store, article), automatic: automaticFindings(article) });
    const status = await saveReview(store, article, method, await request.json());
    return json(status === 200 ? { saved: true } : { error: 'گزارش معتبر نیست یا مقاله تغییر کرده است. صفحه را تازه‌سازی کن.' }, status);
  }
  if (pathname === '/api/agent-runs' && method === 'GET') return json({ runs: await agentStatus(store) });
  if (pathname === '/api/agent-runs' && method === 'POST') {
    const status = await saveAgentRun(store, await request.json());
    return json(status === 200 ? { saved: true } : { error: 'گزارش اجرا معتبر نیست یا هم‌زمان تغییر کرده است.' }, status);
  }
  const historyPath = pathname.match(/^\/article\/([0-9a-f-]+)\/history$/);
  if (historyPath && reading && articleIdPattern.test(historyPath[1])) {
    return html(method === 'HEAD' ? null : historyPage(historyPath[1], await articleHistory(store, historyPath[1])));
  }
  const restorePath = pathname.match(/^\/api\/articles\/([0-9a-f-]+)\/restore(?:\/([0-9a-f-]+))?$/);
  if (restorePath && method === 'POST' && articleIdPattern.test(restorePath[1])) {
    const status = await saveArticle(store, restorePath[2] ? 'REVISION' : 'RESTORE', restorePath[1], { revisionId: restorePath[2] });
    return json(status === 200 ? { restored: true } : { error: 'نسخه یا مقاله برای بازیابی پیدا نشد.' }, status);
  }
  if (pathname === '/' && reading) {
    return html(method === 'HEAD' ? null : dashboardPage(await listArticles(store), url.searchParams));
  }
  const articlePagePath = pathname.match(/^\/article\/([^/]+)\/?$/);
  if (articlePagePath && reading) {
    const id = articlePagePath[1];
    const article = articleIdPattern.test(id) ? await findArticle(store, id) : null;
    return html(method === 'HEAD' ? null : article ? articlePage(article, await listArticles(store)) : notFoundPage(), article ? 200 : 404);
  }
  const asset = pathname.startsWith('/assets/') && pathname.slice(8);
  if (reading && assets.has(asset)) {
    const data = await readFile(new URL('../public/' + asset, import.meta.url));
    return new Response(method === 'HEAD' ? null : data, {
      headers: { ...commonHeaders, 'Content-Type': assets.get(asset), 'Cache-Control': 'public, max-age=300', 'Content-Length': String(data.length) },
    });
  }
  const mediaPath = pathname.match(/^\/media\/([^/]+)$/);
  if (mediaPath && reading) {
    const file = articleIdPattern.test(mediaPath[1]) && store.getMedia(mediaPath[1]);
    return file ? mediaResponse(request, file) : json({ error: 'فایل پیدا نشد.' }, 404);
  }
  const download = pathname.match(/^\/downloads\/(payeghah-danesh-v\d+\.\d+\.\d+\.zip)$/);
  if (download && reading) {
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
  if (!articlePath || !articleIdPattern.test(articlePath[1])) {
    return json({ error: 'مسیر مقاله پیدا نشد.' }, 404);
  }
  const [, id] = articlePath;
  if (method === 'GET') {
    const article = await findArticle(store, id);
    return article ? json({ article, canEdit: true, reviewFingerprint: reviewFingerprint(article) }) : json({ error: 'مقاله دیگر در دسترس نیست.' }, 404);
  }
  if (!['POST', 'PUT', 'DELETE'].includes(method)) return json({ error: 'این روش برای مقاله پشتیبانی نمی‌شود.' }, 405);
  const fields = method === 'DELETE' ? null : await readArticle(request);
  if (method !== 'DELETE' && !fields) return json({ error: 'عنوان، متن یا یکی از رسانه‌ها معتبر نیست.' }, 400);
  const status = await saveArticle(store, method, id, fields);
  if (status === 400) return json({ error: 'یکی از پرونده‌های رسانه‌ای دیگر به این مقاله تعلق ندارد.' }, status);
  if (status === 413) return json({ error: 'فضای ذخیرهٔ رسانه کافی نیست. فایل کوچک‌تر یا نشانی وب را وارد کن.' }, status);
  if (status === 404) return json({ error: 'مقاله دیگر در دسترس نیست.' }, status);
  if (status === 409) return json({ error: 'اطلاعات هم‌زمان تغییر کرد. دوباره تلاش کن.' }, status);
  return json({ id }, status);
}

