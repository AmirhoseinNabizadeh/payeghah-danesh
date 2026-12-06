import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { test } from 'node:test';
import { handle } from '../lib/site.mjs';
import { openStore } from '../lib/store.mjs';

const origin = 'https://knowledge.example';
const article = { title: 'مقالهٔ آزمایشی', summary: '', body: 'متن فارسی' };

function visit(store, path, method = 'GET', body, headers = {}) {
  return handle(new Request(origin + path, {
    method,
    headers: body === undefined ? headers : { 'Content-Type': 'application/json', ...headers },
    body: body === undefined ? undefined : JSON.stringify(body),
  }), store);
}

test('anonymous visitors can open the dashboard and use all article actions', async () => {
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

test('old login pages return visitors to the dashboard', async () => {
  const store = openStore(':memory:');
  for (const route of ['/signin', '/signout', '/setup']) {
    const response = await visit(store, route, 'POST', {}, { Origin: 'null' });
    assert.equal(response.status, 303);
    assert.equal(response.headers.get('Location'), '/');
  }
});

test('other websites cannot send cross-origin mutations through a browser', async () => {
  const store = openStore(':memory:');
  const item = '/api/articles/' + randomUUID();
  assert.equal((await visit(store, item, 'POST', article, { Origin: 'https://elsewhere.example' })).status, 403);
  assert.equal((await visit(store, item, 'POST', article, { Origin: origin })).status, 200);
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
