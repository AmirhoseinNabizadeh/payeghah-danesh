import assert from 'node:assert/strict';
import { createHash, randomUUID, scryptSync } from 'node:crypto';
import { test } from 'node:test';
import { handle } from '../lib/site.mjs';
import { openStore } from '../lib/store.mjs';
import { createAuth } from '../lib/auth.mjs';
import { saveReview } from '../lib/reviews.mjs';

const origin = 'https://knowledge.example';
const article = { title: 'مقالهٔ آزمایشی', summary: '', body: 'متن فارسی' };
const testAdmin = { isAdmin: () => true };

test('full text, related articles and review decisions follow the published revision', async () => {
  const store = openStore(':memory:');
  const id = randomUUID();
  const related = randomUUID();
  const path = '/api/articles/' + id;
  const review = '/api/reviews/' + id;
  const published = { title: 'برنامه انتقال سرویس', summary: 'روش مدیریت مهاجرت', body: '## شروع\n\nکلیدواژهٔ منحصربه‌فرد', category: 'digital' };
  await visit(store, path, 'POST', published);
  await visit(store, '/api/articles/' + related, 'POST', { ...published, title: 'آزمون بازیابی سرویس', body: 'متنی دیگر' });
  const archive = await (await visit(store, '/?q=' + encodeURIComponent('منحصربه‌فرد'))).text();
  assert.match(archive, /۱ مقاله/);
  const page = await (await visit(store, '/article/' + id)).text();
  assert.match(page, /مطالب مرتبط/);
  assert.ok(page.includes('/article/' + related));
  const { reviewFingerprint: fingerprint } = await (await visit(store, path)).json();
  assert.equal((await visit(store, review, 'POST', { fingerprint, findings: [{ kind: 'sources', message: 'منبع لازم است', anchor: 'section-1' }] })).status, 200);
  assert.match(await (await visit(store, '/reviews')).text(), /منبع لازم است/);
  assert.equal((await visit(store, review, 'PUT', { fingerprint, decision: 'accepted' })).status, 200);
  assert.match(await (await visit(store, '/reviews?status=accepted')).text(), /برنامه انتقال سرویس/);
  await visit(store, path, 'PUT', { ...published, body: 'نسخهٔ تغییرکرده' });
  assert.equal((await visit(store, review, 'PUT', { fingerprint, decision: 'rejected' })).status, 409);
  assert.equal((await (await visit(store, review)).json()).review.decision, 'pending');
});

function visit(store, path, method = 'GET', body, headers = {}) {
  return handle(new Request(origin + path, {
    method,
    headers: { Origin: origin, ...(body === undefined ? {} : { 'Content-Type': 'application/json' }), ...headers },
    body: body === undefined ? undefined : JSON.stringify(body),
  }), store, undefined, testAdmin);
}

test('public articles and sitemap share canonical URLs and exclude trash', async () => {
  const store = openStore(':memory:');
  const id = randomUUID();
  const archived = randomUUID();
  for (const articleId of [id, archived]) await visit(store, '/api/articles/' + articleId, 'POST', article);
  await visit(store, '/api/articles/' + archived, 'DELETE');
  const publicOrigin = 'https://public.example';
  const path = '/article/' + id;
  const live = (path, method = 'GET') => handle(new Request(origin + path, { method }), store, publicOrigin, testAdmin);
  const page = await live(path + '/?campaign=example');
  assert.equal(page.headers.get('x-robots-tag'), null);
  assert.ok((await page.text()).includes('<link rel="canonical" href="' + publicOrigin + path + '">'));
  const head = await live(path, 'HEAD');
  assert.equal(head.headers.get('x-robots-tag'), null);
  assert.equal(await head.text(), '');
  const main = await live('/');
  assert.equal(main.headers.get('x-robots-tag'), null);
  assert.ok((await main.text()).includes('<link rel="canonical" href="' + publicOrigin + '/">'));
  const sitemap = await live('/sitemap.xml');
  assert.match(sitemap.headers.get('content-type'), /application\/xml/);
  const xml = await sitemap.text();
  assert.ok(xml.includes('<loc>' + publicOrigin + path + '</loc>'));
  assert.ok(xml.includes('<lastmod>'));
  assert.ok(!xml.includes(archived));
  assert.ok((await (await live('/robots.txt')).text()).includes('Sitemap: ' + publicOrigin + '/sitemap.xml'));
  for (const hidden of ['/reviews', '/agent', '/trash', path + '/history', '/?q=example', '/api/articles', '/article/' + archived]) {
    assert.match((await live(hidden)).headers.get('x-robots-tag'), /noindex/);
  }
  assert.equal((await live('/article/' + archived)).status, 404);
});

test('SEO checklist recalculates edits without setting the review decision', async () => {
  const store = openStore(':memory:');
  const id = randomUUID();
  const path = '/api/articles/' + id;
  const review = '/api/reviews/' + id;
  await visit(store, path, 'POST', article);
  await visit(store, '/api/articles/' + randomUUID(), 'POST', article);
  const initial = await (await visit(store, review)).json();
  assert.deepEqual(initial.seo.map(check => check.passed), [false, false, false, false]);
  await visit(store, path, 'PUT', {
    title: 'راهنمای تنظیمات تازه', summary: 'توضیح مستقل دربارهٔ تنظیمات',
    body: '## مراحل\n\n![تصویر تنظیمات](https://example.com/image.png)',
  });
  const revised = await (await visit(store, review)).json();
  assert.deepEqual(revised.seo.map(check => check.passed), [true, true, true, true]);
  assert.equal(revised.review.decision, 'pending');
  assert.match(await (await visit(store, '/reviews')).text(), /چک‌لیست سئو · ۴ از ۴ مورد/);
});

test('administrators can open the dashboard and use article actions', async () => {
  const store = openStore(':memory:');
  store.setJSON('owner', { legacy: true }, { onlyIfNew: true });

  const home = await visit(store, '/');
  assert.equal(home.status, 200);
  const html = await home.text();
  assert.match(html, /<h1>پایگاه دانش<\/h1>/);
  assert.match(html, /id="first-new"/);
  assert.doesNotMatch(html, /type="password"/);

  const collection = '/api/articles';
  const item = collection + '/' + randomUUID();
  assert.deepEqual((await (await visit(store, collection)).json()).articles, []);
  assert.equal((await visit(store, item, 'POST', article)).status, 200);
  assert.equal((await visit(store, item, 'PUT', { ...article, title: 'عنوان ویرایش‌شده' })).status, 200);
  const { articles } = await (await visit(store, collection)).json();
  assert.equal(articles[0].title, 'عنوان ویرایش‌شده');
  assert.equal(articles[0].body, article.body);
  assert.equal((await visit(store, item, 'DELETE')).status, 200);
  assert.deepEqual((await (await visit(store, collection)).json()).articles, []);
});

test('management writes require a valid session and same origin, or scoped agent access', async () => {
  const store = openStore(':memory:');
  const code = 'a'.repeat(64);
  const token = 'b'.repeat(64);
  const hash = value => createHash('sha256').update(value).digest('hex');
  const auth = createAuth({ setupHash: hash(code), setupUntil: new Date(Date.now() + 10_000).toISOString(), agentHash: hash(token) });
  const request = (path, args) => handle(new Request(origin + path, args), store, origin, auth);
  const id = randomUUID();
  const api = '/api/articles/' + id;
  const headers = { 'Content-Type': 'application/json' };
  assert.doesNotMatch(await (await request('/')).text(), /data-new|id="editor"/);
  assert.equal((await request('/trash')).headers.get('Location'), '/signin');
  const setupPage = await request('/setup');
  assert.equal(setupPage.headers.get('Referrer-Policy'), 'same-origin');
  assert.match(await setupPage.text(), /name="code" type="password"/);
  assert.equal((await request('/article/' + id + '/history')).headers.get('Location'), '/signin');
  for (const [path, method] of [[api, 'POST'], [api, 'PUT'], [api, 'DELETE'], [api + '/restore', 'POST'],
    ['/api/reviews/' + id, 'POST'], ['/api/reviews/' + id, 'PUT'], [api + '/purge', 'POST'], ['/api/agent-runs', 'POST']]) {
    assert.equal((await request(path, { method })).status, 401);
  }
  const agent = { ...headers, Authorization: 'Bearer ' + token };
  assert.equal((await request(api, { method: 'POST', headers: agent, body: JSON.stringify(article) })).status, 200);
  const { reviewFingerprint } = await (await request(api)).json();
  const review = '/api/reviews/' + id;
  assert.equal((await request(review, { method: 'POST', headers: agent, body: JSON.stringify({
    fingerprint: reviewFingerprint, findings: [],
  }) })).status, 200);
  assert.ok((await (await request(review)).json()).review.checkedAt);
  assert.equal((await request(review, { method: 'PUT', headers: agent, body: JSON.stringify({
    fingerprint: reviewFingerprint, decision: 'accepted',
  }) })).status, 401);
  assert.equal((await request(api, { method: 'DELETE', headers: agent })).status, 401);
  assert.equal((await request(api + '/purge', { method: 'POST', headers: agent, body: JSON.stringify({ title: article.title }) })).status, 401);
  const password = 'a strong secret for testing';
  const setup = await request('/setup', { method: 'POST', headers: { Origin: origin },
    body: new URLSearchParams({ password, confirm: password, code }) });
  assert.equal(setup.status, 303);
  assert.match(setup.headers.get('Set-Cookie'), /__Host-kb-session=.*HttpOnly; SameSite=Strict; Max-Age=28800; Secure/);
  assert.equal((await request('/setup')).headers.get('Location'), '/signin');
  const Cookie = setup.headers.get('Set-Cookie').split(';')[0];
  const session = store.getWithMetadata('admin-session');
  store.setJSON('admin-session', session.data.sessions[0], { onlyIfMatch: session.etag });
  assert.doesNotMatch(JSON.stringify(store.get('admin-credential')), /a strong secret/);
  assert.match(await (await request('/article/' + id, { headers: { Cookie } })).text(), /data-edit/);
  const signIn = await request('/signin', { method: 'POST', headers: { Origin: origin }, body: new URLSearchParams({ username: 'admin', password }) });
  assert.equal(signIn.status, 303);
  const alternate = signIn.headers.get('Set-Cookie').split(';')[0];
  for (const cookie of [Cookie, alternate]) {
    assert.match(await (await request('/agent', { headers: { Cookie: cookie } })).text(), /data-new/);
  }
  assert.equal((await request(api, { method: 'DELETE', headers: { Cookie } })).status, 403);
  assert.equal((await request(api, { method: 'DELETE', headers: { Cookie, Origin: origin } })).status, 200);
  assert.equal((await request('/signout', { method: 'POST', headers: { Cookie, Origin: origin } })).status, 303);
  assert.equal((await request(api + '/restore', { method: 'POST', headers: { Cookie, Origin: origin } })).status, 401);
  assert.match(await (await request('/agent', { headers: { Cookie: alternate } })).text(), /data-new/);
});

test('other websites cannot send cross-origin mutations through a browser', async () => {
  const store = openStore(':memory:');
  const item = '/api/articles/' + randomUUID();
  assert.equal((await visit(store, item, 'POST', article, { Origin: 'https://elsewhere.example' })).status, 403);
  assert.equal((await visit(store, item, 'POST', article, { Origin: origin })).status, 200);
});

test('temporary admin access expires and is disabled by permanent setup', async () => {
  const store = openStore(':memory:');
  const auth = createAuth();
  const username = 'temporary-test';
  const password = 'fixture';
  const salt = 'test-fixture-salt';
  const hash = scryptSync(password, salt, 64, { N: 32768, r: 8, p: 3, maxmem: 40 * 1024 * 1024 }).toString('hex');
  store.setJSON('admin-temporary-credential', { username, salt, hash, expires: Date.now() + 60_000 }, { onlyIfNew: true });
  const signIn = name => handle(new Request(origin + '/signin', {
    method: 'POST', headers: { Origin: origin }, body: new URLSearchParams({ username: name, password }),
  }), store, origin, auth);
  assert.equal((await signIn('wrong')).status, 401);
  const session = await signIn(username);
  assert.equal(session.status, 303);
  const headers = { Cookie: session.headers.get('Set-Cookie').split(';')[0] };
  const temporary = store.getWithMetadata('admin-temporary-credential');
  assert.ok(store.get('admin-session').sessions[0].expires <= temporary.data.expires);
  store.setJSON('admin-temporary-credential', { ...temporary.data, expires: Date.now() - 1 }, { onlyIfMatch: temporary.etag });
  assert.equal((await signIn(username)).status, 401);
  store.setJSON('admin-credential', { username, salt, hash: '0'.repeat(128) }, { onlyIfNew: true });
  assert.equal(auth.isAdmin(new Request(origin, { headers }), store), false);
});

test('imported article dates determine order and survive retries and edits', async () => {
  const store = openStore(':memory:');
  const recent = '/api/articles/' + randomUUID();
  const older = '/api/articles/' + randomUUID();
  const newDate = '2026-12-06T05:30:00.000Z';
  const oldDate = '2026-10-20T05:30:00.000Z';
  assert.equal((await visit(store, recent, 'POST', { ...article, publishedAt: newDate })).status, 200);
  assert.equal((await visit(store, older, 'POST', { ...article, publishedAt: oldDate })).status, 200);
  assert.equal((await visit(store, older, 'POST', { ...article, publishedAt: oldDate })).status, 200);
  assert.equal((await visit(store, older, 'PUT', { ...article, title: 'اصلاح متن', publishedAt: newDate })).status, 200);
  assert.equal((await visit(store, older, 'POST', { ...article, publishedAt: '2026-02-30T00:00:00.000Z' })).status, 400);
  const { articles } = await (await visit(store, '/api/articles')).json();
  assert.deepEqual(articles.map(item => item.publishedAt), [newDate, oldDate]);
  assert.equal(articles[1].title, 'اصلاح متن');
});

test('direct article pages render readable Markdown, media, and a real not-found status', async () => {
  const store = openStore(':memory:');
  const id = randomUUID();
  const body = '## بخش اول\n\nمتن **پررنگ** و [منبع](https://example.com/)\n\n![نمودار نمونه](https://example.com/chart.png)\n\nنمودار نمونه\n\n## بخش دوم\n\n<script>ignored</script>';
  const media = [
    { kind: 'image', url: 'https://example.com/chart.png', label: 'نمودار نمونه' },
    { kind: 'audio', url: 'https://example.com/episode.mp3', label: 'نسخهٔ صوتی' },
    { kind: 'video', url: 'https://youtu.be/aqz-KE-bpKQ', label: 'ویدیو' },
    { kind: 'link', url: 'https://example.com/source', label: 'پیوند تکمیلی' },
  ];
  assert.equal((await visit(store, '/api/articles/' + id, 'POST', { ...article, body, media })).status, 200);
  const home = await (await visit(store, '/')).text();
  assert.ok(home.includes('/article/' + id));
  const page = await visit(store, '/article/' + id);
  assert.equal(page.status, 200);
  const content = await page.text();
  assert.match(content, /<h1>مقالهٔ آزمایشی<\/h1>/);
  assert.match(content, /<h2 id="section-1">بخش اول<\/h2>/);
  assert.match(content, /<strong>پررنگ<\/strong>/);
  assert.equal((content.match(/<img src="https:\/\/example\.com\/chart\.png"/g) ?? []).length, 1);
  assert.match(content, /<figcaption><span>نمودار نمونه<\/span><a class="image-original" href="https:\/\/example\.com\/chart\.png"/);
  assert.doesNotMatch(content, /<p>نمودار نمونه<\/p>/);
  assert.match(content, /<audio src="https:\/\/example\.com\/episode\.mp3"/);
  assert.match(content, /youtube-nocookie\.com\/embed\/aqz-KE-bpKQ/);
  assert.match(content, /href="https:\/\/example\.com\/source"/);
  assert.doesNotMatch(content, /<script>ignored<\/script>/);
  assert.equal((await visit(store, '/article/' + randomUUID())).status, 404);
});

test('multipart uploads stay with article history and survive moving to trash', async () => {
  const store = openStore(':memory:');
  const id = randomUUID();
  const path = '/api/articles/' + id;
  const form = new FormData();
  const data = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+a0Z8AAAAASUVORK5CYII=', 'base64');
  form.append('article', JSON.stringify({ ...article, media: [{ kind: 'image', label: 'توضیح عکس' }] }));
  form.append('file-0', new File([data], 'photo.png', { type: 'image/png' }));
  assert.equal((await handle(new Request(origin + path, { method: 'POST', headers: { Origin: origin }, body: form }), store, undefined, testAdmin)).status, 200);
  const saved = (await (await visit(store, path)).json()).article;
  const mediaPath = '/media/' + saved.media[0].fileId;
  const file = await visit(store, mediaPath, 'GET', undefined, { Range: 'bytes=0-7' });
  assert.equal(file.status, 206);
  assert.equal(file.headers.get('Content-Type'), 'image/png');
  assert.deepEqual(Buffer.from(await file.arrayBuffer()), data.subarray(0, 8));
  assert.equal((await visit(store, path, 'PUT', { ...article, title: 'عنوان جدید' })).status, 200);
  assert.deepEqual((await (await visit(store, path)).json()).article.media, saved.media);
  const other = '/api/articles/' + randomUUID();
  assert.equal((await visit(store, other, 'POST', { ...article, media: saved.media })).status, 400);
  assert.equal((await visit(store, path, 'DELETE')).status, 200);
  assert.equal((await visit(store, mediaPath)).status, 200);
  assert.equal((await visit(store, path + '/restore', 'POST')).status, 200);
  assert.deepEqual((await (await visit(store, path)).json()).article.media, saved.media);
});

test('agents can publish uploaded images in their intended paragraphs in one request', async () => {
  const store = openStore(':memory:');
  const id = randomUUID();
  const path = '/api/articles/' + id;
  const token = 'b'.repeat(64);
  const auth = createAuth({ agentHash: createHash('sha256').update(token).digest('hex') });
  const headers = { Authorization: 'Bearer ' + token };
  const body = [
    '![عکس شاخص](upload:file-0)',
    'مقدمهٔ مقاله',
    '## روش محاسبه',
    '![نمودار روش](upload:file-1)',
    'شرح روش',
  ].join('\n\n');
  const media = [
    { kind: 'image', label: 'توضیح عکس شاخص' },
    { kind: 'image', label: 'توضیح نمودار' },
  ];
  const png = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+a0Z8AAAAASUVORK5CYII=', 'base64');
  const send = (articlePath, text, items = media) => {
    const form = new FormData();
    form.append('article', JSON.stringify({ ...article, body: text, media: items }));
    form.append('file-0', new File([png], 'cover.png', { type: 'image/png' }));
    if (items.length > 1) form.append('file-1', new File([png], 'chart.png', { type: 'image/png' }));
    return handle(new Request(origin + articlePath, { method: 'POST', headers, body: form }), store, origin, auth);
  };

  const invalidPath = '/api/articles/' + randomUUID();
  assert.equal((await send(invalidPath, body, media.slice(0, 1))).status, 400);
  assert.equal((await send(invalidPath, body.replace('![نمودار روش]', 'توضیح ![نمودار روش]'))).status, 400);
  assert.equal((await visit(store, invalidPath)).status, 404);

  assert.equal((await send(path, body)).status, 200);
  const { article: saved } = await (await visit(store, path)).json();
  const [cover, chart] = saved.media.map(item => '/media/' + item.fileId);
  assert.notEqual(cover, chart);
  assert.equal(saved.body, body.replace('upload:file-0', cover).replace('upload:file-1', chart));
  assert.equal((await visit(store, cover)).headers.get('Content-Type'), 'image/png');
  assert.equal((await visit(store, chart)).headers.get('Content-Type'), 'image/png');

  const page = await (await visit(store, '/article/' + id)).text();
  const prose = page.slice(page.indexOf('<div class="prose">'));
  const coverPosition = prose.indexOf('<img src="' + cover + '"');
  const chartPosition = prose.indexOf('<img src="' + chart + '"');
  const headingPosition = prose.indexOf('<h2 id="section-1">روش محاسبه</h2>');
  assert.ok(coverPosition > 0 && coverPosition < prose.indexOf('<p>مقدمهٔ مقاله</p>'));
  assert.ok(headingPosition > coverPosition && chartPosition > headingPosition && chartPosition < prose.indexOf('<p>شرح روش</p>'));
  assert.match(prose, /<figcaption><span>توضیح نمودار<\/span>/);
  assert.doesNotMatch(page, /id="media"|upload:file-/);
  assert.equal((await send(path, body)).status, 200);
  assert.deepEqual((await (await visit(store, path)).json()).article, saved);
});

test('deletion retries and revision restores preserve prior versions and original dates', async () => {
  const store = openStore(':memory:');
  const id = randomUUID();
  const path = '/api/articles/' + id;
  const original = { ...article, publishedAt: '2026-10-19T05:30:00.000Z' };
  await visit(store, path, 'POST', original);
  await visit(store, path, 'PUT', { ...article, title: 'نسخه دوم' });
  const { articleHistory } = await import('../lib/articles.mjs');
  const history = await articleHistory(store, id);
  assert.equal(history.length, 1);
  assert.equal(history[0].article.title, article.title);
  assert.equal((await visit(store, path + '/restore/' + history[0].revisionId, 'POST')).status, 200);
  const restored = (await (await visit(store, path)).json()).article;
  assert.equal(restored.title, article.title);
  assert.equal(restored.publishedAt, original.publishedAt);
  assert.equal((await articleHistory(store, id)).length, 2);
  await visit(store, path, 'DELETE');
  await visit(store, path, 'DELETE');
  assert.equal((await articleHistory(store, id)).length, 3);
  assert.equal((await visit(store, '/article/' + id)).status, 404);
  assert.match(await (await visit(store, '/trash')).text(), /بازیابی مقاله/);
  await visit(store, path, 'POST', original);
  assert.equal((await visit(store, path)).status, 404);
  await visit(store, path + '/restore', 'POST');
  assert.equal((await visit(store, path)).status, 200);
  assert.equal((await articleHistory(store, id)).length, 4);
});

test('permanent deletion requires the current trash title and preserves other articles and shared media', async () => {
  const store = openStore(':memory:');
  const id = randomUUID();
  const other = randomUUID();
  const reference = randomUUID();
  const api = '/api/articles/' + id;
  const purge = api + '/purge';
  const png = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+a0Z8AAAAASUVORK5CYII=', 'base64');
  const form = new FormData();
  form.append('article', JSON.stringify({ ...article, media: [{ kind: 'image', label: '' }, { kind: 'image', label: '' }] }));
  for (const index of [0, 1]) form.append('file-' + index, new File([png], 'photo.png', { type: 'image/png' }));
  assert.equal((await handle(new Request(origin + api, { method: 'POST', headers: { Origin: origin }, body: form }), store, undefined, testAdmin)).status, 200);
  const published = await (await visit(store, api)).json();
  const [unshared, shared] = published.article.media.map(item => '/media/' + item.fileId);
  await visit(store, '/api/articles/' + other, 'POST', { ...article, title: 'مقالهٔ دوم در سطل زباله' });
  const remaining = { ...article, title: 'مقالهٔ عمومی مستقل', body: '![تصویر پیوندخورده](' + shared + ')' };
  await visit(store, '/api/articles/' + reference, 'POST', remaining);
  await visit(store, '/api/reviews/' + id, 'POST', { fingerprint: published.reviewFingerprint, findings: [] });
  assert.equal((await visit(store, purge, 'POST', { title: article.title })).status, 409);
  await visit(store, api, 'DELETE');
  await visit(store, '/api/articles/' + other, 'DELETE');
  assert.equal((await visit(store, purge, 'POST', { title: 'مقالهٔ دوم در سطل زباله' })).status, 400);
  assert.equal((await visit(store, unshared)).status, 200);
  assert.equal((await visit(store, purge, 'POST', { title: article.title })).status, 200);
  assert.equal((await visit(store, purge, 'POST', { title: article.title })).status, 404);
  assert.equal((await visit(store, api + '/restore', 'POST')).status, 404);
  assert.equal((await visit(store, api, 'POST', article)).status, 410);
  assert.equal((await visit(store, '/article/' + id + '/history')).status, 404);
  assert.equal((await visit(store, unshared)).status, 404);
  assert.equal((await visit(store, shared)).status, 200);
  assert.equal(store.get('review:' + id), null);
  assert.equal(await saveReview(store, published.article, 'POST', { fingerprint: published.reviewFingerprint, findings: [] }), 410);
  assert.equal(store.get('review:' + id), null);
  const trash = await (await visit(store, '/trash')).text();
  assert.ok(trash.includes('data-purge="' + other + '"'));
  assert.ok(!trash.includes(id));
  assert.equal((await (await visit(store, '/api/articles/' + reference)).json()).article.body, remaining.body);
});

test('agent run reports are updated idempotently and reflect independent delivery outcomes', async () => {
  const store = openStore(':memory:');
  const articleId = randomUUID();
  const articleApi = '/api/articles/' + articleId;
  const reviewApi = '/api/reviews/' + articleId;
  await visit(store, articleApi, 'POST', article);
  const { reviewFingerprint } = await (await visit(store, articleApi)).json();
  await visit(store, reviewApi, 'POST', { fingerprint: reviewFingerprint, findings: [] });
  await visit(store, reviewApi, 'PUT', { fingerprint: reviewFingerprint, decision: 'accepted' });
  const report = { id: randomUUID(), startedAt: '2026-12-08T05:30:00.000Z', status: 'running', email: 'pending', publication: 'running', articleIds: [], message: 'در حال آماده‌سازی' };
  assert.equal((await visit(store, '/api/agent-runs', 'POST', report)).status, 200);
  assert.equal((await visit(store, '/api/agent-runs', 'POST', { ...report, status: 'partial', email: 'succeeded', publication: 'failed', articleIds: [articleId, randomUUID()] })).status, 200);
  const { runs } = await (await visit(store, '/api/agent-runs')).json();
  assert.equal(runs.length, 1);
  assert.equal(runs[0].email, 'succeeded');
  assert.equal(runs[0].publication, 'failed');
  const dashboard = await (await visit(store, '/agent')).text();
  assert.match(dashboard, /بخشی ناموفق/);
  assert.match(dashboard, /انتشار در سایت<\/dt><dd><span class="status-pill status-failed">ناموفق/);
  assert.match(dashboard, /ارسال ایمیل<\/dt><dd><span class="status-pill status-succeeded">موفق/);
  assert.match(dashboard, /۱ از ۲ ثبت شده/);
  assert.ok(dashboard.includes('/reviews?status=accepted#review-' + articleId));
  assert.match(dashboard, /مقاله در آرشیو عمومی در دسترس نیست/);
  const queue = await (await visit(store, '/reviews?status=accepted')).text();
  assert.ok(queue.includes('id="review-' + articleId + '"'));
  assert.match(queue, /بررسی خودکار سایت/);
  await visit(store, articleApi, 'PUT', { ...article, body: 'نسخهٔ جدید مقاله' });
  const updated = await (await visit(store, '/agent')).text();
  assert.match(updated, /۰ از ۲ ثبت شده/);
  assert.ok(updated.includes('/reviews?status=pending#review-' + articleId));
});

test('archive categories cover legacy content and agent articles while preserving an editor selection', async () => {
  const store = openStore(':memory:');
  const legacy = { ...article, id: randomUUID(), title: 'مدیریت مصرف برق', publishedAt: '2026-10-19T05:30:00.000Z' };
  store.setJSON('articles', [legacy], { onlyIfNew: true });
  const id = randomUUID();
  const api = '/api/articles/' + id;
  const generated = { ...article, title: 'کیفیت محصول داده', publishedAt: '2026-12-06T05:30:00.000Z' };
  assert.equal((await visit(store, api, 'POST', generated)).status, 200);
  const { articles } = await (await visit(store, '/api/articles')).json();
  assert.deepEqual(articles.map(item => item.category), ['data', 'energy']);
  const energy = await (await visit(store, '/?category=energy&q=' + encodeURIComponent('برق'))).text();
  assert.match(energy, /aria-current="true">\s*<span class="filter-label">انرژی و پایداری<\/span>/);
  assert.ok(energy.includes('/article/' + legacy.id));
  assert.doesNotMatch(energy, new RegExp('class="article-card topic-data"'));
  assert.equal((await visit(store, api, 'PUT', { ...generated, category: 'platforms' })).status, 200);
  assert.equal((await visit(store, api, 'POST', generated)).status, 200);
  assert.equal((await (await visit(store, api)).json()).article.category, 'platforms');
  assert.equal((await visit(store, api, 'PUT', { ...generated, category: 'unknown' })).status, 400);
});
