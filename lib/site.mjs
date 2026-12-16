import { readFile } from 'node:fs/promises';
import { articleIdPattern, articleHistory, trashArticles, findArticle, listArticles, readArticle, saveArticle, purgeArticle } from './articles.mjs';
import { agentStatus, saveAgentRun } from './agent.mjs';
import { automaticFindings, reviewFingerprint, reviewFor, saveReview, seoChecklist } from './reviews.mjs';
import { mediaResponse } from './media.mjs';
import { createAuth } from './auth.mjs';
import { articlePage, dashboardPage, notFoundPage, trashPage, historyPage, agentPage, reviewPage, loginPage } from './views.mjs';

const disabledAuth = createAuth();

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
  'Referrer-Policy': 'same-origin',
  'Content-Type': 'text/html; charset=utf-8',
  'Content-Security-Policy': "default-src 'none'; script-src 'self'; style-src 'self'; font-src 'self'; img-src 'self' https: blob:; media-src 'self' https:; frame-src https://www.aparat.com https://www.youtube-nocookie.com; connect-src 'self'; base-uri 'none'; form-action 'self'; frame-ancestors 'none'",
};
const html = (body, status = 200, indexable = false) => {
  const headers = new Headers(htmlHeaders);
  if (indexable) headers.delete('X-Robots-Tag');
  return new Response(body, { status, headers });
};
const json = (body, status = 200) => Response.json(body, { status, headers: commonHeaders });
const redirect = (location, cookie) => new Response(null, {
  status: 303,
  headers: { ...commonHeaders, Location: location, ...(cookie ? { 'Set-Cookie': cookie } : {}) },
});

export async function handle(request, store, publicOrigin, auth = disabledAuth) {
  const url = new URL(request.url);
  const { pathname } = url;
  const { method } = request;
  const reading = method === 'GET' || method === 'HEAD';
  const canonical = path => new URL(path, publicOrigin || url.origin).href;
  const origin = request.headers.get('Origin');
  const sameOrigin = origin === (publicOrigin || url.origin);
  if (!reading && (request.headers.get('Sec-Fetch-Site') === 'cross-site' || (origin && !sameOrigin))) {
    return json({ error: 'درخواست را از داخل همین سایت بفرست.' }, 403);
  }
  const admin = auth.isAdmin(request, store);
  if (pathname === '/signin' || pathname === '/setup') {
    const setup = pathname === '/setup';
    if (admin || (setup && !auth.canSetUp(store))) return redirect(admin ? '/' : '/signin');
    if (reading) return html(method === 'HEAD' ? null : loginPage(setup));
    if (method !== 'POST') return json({ error: 'روش درخواست پشتیبانی نمی‌شود.' }, 405);
    if (!sameOrigin || !request.headers.get('Content-Type')?.startsWith('application/x-www-form-urlencoded')) {
      return json({ error: 'از فرم ورود همین سایت استفاده کنید.' }, 403);
    }
    const result = await auth.signIn(request, store, setup);
    return result.cookie ? redirect('/', result.cookie) : html(loginPage(setup, result.message), result.status);
  }
  if (pathname === '/signout') {
    if (method !== 'POST') return redirect('/');
    return sameOrigin ? redirect('/', auth.signOut(request, store)) : json({ error: 'درخواست ورود معتبر نیست.' }, 403);
  }
  if (!reading) {
    const agentWrite = method === 'POST' && (/^\/api\/(?:articles|reviews)\/[\da-f-]+$/.test(pathname) ||
      pathname === '/api/agent-runs');
    if (!(admin && sameOrigin) && !(agentWrite && auth.isAgent(request))) {
      return json({ error: 'برای این عملیات وارد حساب مدیریت شوید.' }, admin ? 403 : 401);
    }
  }
  if (reading && !admin && (pathname === '/trash' || /^\/article\/[^/]+\/history$/.test(pathname))) {
    return redirect('/signin');
  }
  if (pathname === '/robots.txt' && reading) {
    const body = 'User-agent: *\nAllow: /\nSitemap: ' + canonical('/sitemap.xml') + '\n';
    return new Response(method === 'HEAD' ? null : body, { headers: { 'Content-Type': 'text/plain; charset=utf-8' } });
  }
  if (pathname === '/sitemap.xml' && reading) {
    const headers = { 'Content-Type': 'application/xml; charset=utf-8', 'Cache-Control': 'no-store' };
    if (method === 'HEAD') return new Response(null, { headers });
    const articles = await listArticles(store);
    const urls = articles.filter(article => articleIdPattern.test(article.id)).map(article => {
      const lastModified = new Date(article.updatedAt || article.publishedAt);
      const date = Number.isFinite(lastModified.getTime()) ? '<lastmod>' + lastModified.toISOString() + '</lastmod>' : '';
      return '<url><loc>' + canonical('/article/' + article.id) + '</loc>' + date + '</url>';
    });
    return new Response('<?xml version="1.0" encoding="UTF-8"?>\n' +
      '<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">\n' +
      ['<url><loc>' + canonical('/') + '</loc></url>', ...urls].join('\n') + '\n</urlset>\n', { headers });
  }
  if (pathname === '/trash' && reading) return html(method === 'HEAD' ? null : trashPage(await trashArticles(store)));
  if (pathname === '/agent' && reading) {
    if (method === 'HEAD') return html(null);
    const [runs, articles] = await Promise.all([agentStatus(store), listArticles(store)]);
    const linkedIds = new Set(runs.flatMap(run => run.articleIds));
    const linked = await Promise.all(articles.filter(article => linkedIds.has(article.id))
      .map(async article => [article.id, { article, review: await reviewFor(store, article) }]));
    return html(agentPage(runs, new Map(linked), admin));
  }
  if (pathname === '/reviews' && reading) {
    if (method === 'HEAD') return html(null);
    const articles = await listArticles(store);
    const entries = await Promise.all(articles.map(async article => ({
      article, review: await reviewFor(store, article), automatic: automaticFindings(article),
      seo: seoChecklist(article, articles),
    })));
    return html(reviewPage(entries, url.searchParams.get('status'), admin));
  }
  const reviewPath = pathname.match(/^\/api\/reviews\/([0-9a-f-]+)$/);
  if (reviewPath && articleIdPattern.test(reviewPath[1]) && ['GET', 'POST', 'PUT'].includes(method)) {
    const article = await findArticle(store, reviewPath[1]);
    if (!article) return json({ error: 'مقاله پیدا نشد.' }, 404);
    if (method === 'GET') return json({
      review: await reviewFor(store, article), automatic: automaticFindings(article),
      seo: seoChecklist(article, await listArticles(store)),
    });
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
    const history = await articleHistory(store, historyPath[1]);
    if (!history) return html(method === 'HEAD' ? null : notFoundPage(), 404);
    return html(method === 'HEAD' ? null : historyPage(historyPath[1], history));
  }
  const purgePath = pathname.match(/^\/api\/articles\/([0-9a-f-]+)\/purge$/);
  if (purgePath && method === 'POST' && articleIdPattern.test(purgePath[1])) {
    const { title } = (await request.json()) ?? {};
    if (typeof title !== 'string' || title.length > 120 || !title) {
      return json({ error: 'عنوان کامل مقاله را وارد کنید.' }, 400);
    }
    const status = await purgeArticle(store, purgePath[1], title);
    const errors = {
      400: 'عنوان واردشده با عنوان مقاله یکسان نیست.',
      404: 'مقاله دیگر در سطل زباله نیست.',
      409: 'وضعیت مقاله تغییر کرده است. سطل زباله را تازه‌سازی کنید.',
    };
    return json(status === 200 ? { purged: true } : { error: errors[status] }, status);
  }
  const restorePath = pathname.match(/^\/api\/articles\/([0-9a-f-]+)\/restore(?:\/([0-9a-f-]+))?$/);
  if (restorePath && method === 'POST' && articleIdPattern.test(restorePath[1])) {
    const status = await saveArticle(store, restorePath[2] ? 'REVISION' : 'RESTORE', restorePath[1], { revisionId: restorePath[2] });
    return json(status === 200 ? { restored: true } : { error: 'نسخه یا مقاله برای بازیابی پیدا نشد.' }, status);
  }
  if (pathname === '/' && reading) {
    const archiveVariant = url.searchParams.has('q') || url.searchParams.has('category');
    return html(method === 'HEAD' ? null : dashboardPage(await listArticles(store), url.searchParams,
      archiveVariant ? '' : canonical('/'), admin), 200, !archiveVariant);
  }
  const articlePagePath = pathname.match(/^\/article\/([^/]+)\/?$/);
  if (articlePagePath && reading) {
    const id = articlePagePath[1];
    const article = articleIdPattern.test(id) ? await findArticle(store, id) : null;
    if (!article) return html(method === 'HEAD' ? null : notFoundPage(), 404);
    return html(method === 'HEAD' ? null : articlePage(article, await listArticles(store),
      canonical('/article/' + article.id), admin), 200, true);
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
    return json({ articles: await listArticles(store), canEdit: admin });
  }
  const articlePath = pathname.match(/^\/api\/articles\/([^/]+)$/);
  if (!articlePath || !articleIdPattern.test(articlePath[1])) {
    return json({ error: 'مسیر مقاله پیدا نشد.' }, 404);
  }
  const [, id] = articlePath;
  if (method === 'GET') {
    const article = await findArticle(store, id);
    return article ? json({ article, canEdit: admin, reviewFingerprint: reviewFingerprint(article) }) : json({ error: 'مقاله دیگر در دسترس نیست.' }, 404);
  }
  if (!['POST', 'PUT', 'DELETE'].includes(method)) return json({ error: 'این روش برای مقاله پشتیبانی نمی‌شود.' }, 405);
  const fields = method === 'DELETE' ? null : await readArticle(request);
  if (method !== 'DELETE' && !fields) return json({ error: 'عنوان، متن یا یکی از رسانه‌ها معتبر نیست.' }, 400);
  const status = await saveArticle(store, method, id, fields);
  if (status === 400) return json({ error: 'یکی از پرونده‌های رسانه‌ای دیگر به این مقاله تعلق ندارد.' }, status);
  if (status === 413) return json({ error: 'فضای ذخیرهٔ رسانه کافی نیست. فایل کوچک‌تر یا نشانی وب را وارد کن.' }, status);
  if (status === 404) return json({ error: 'مقاله دیگر در دسترس نیست.' }, status);
  if (status === 410) return json({ error: 'این شناسه متعلق به مقاله‌ای است که برای همیشه حذف شده است.' }, status);
  if (status === 409) return json({ error: 'اطلاعات هم‌زمان تغییر کرد. دوباره تلاش کن.' }, status);
  return json({ id }, status);
}

