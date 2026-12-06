const collection = 'articles';
export const articleIdPattern = /^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/;

export async function listArticles(store) {
  const articles = (await store.get(collection, { type: 'json' })) ?? [];
  return articles.sort((first, second) => second.publishedAt.localeCompare(first.publishedAt));
}

export async function readArticle(request) {
  if (!request.headers.get('Content-Type')?.startsWith('application/json')) return null;
  const raw = await request.text();
  if (raw.length > 65000) return null;
  const data = JSON.parse(raw);
  if (!data || !['title', 'summary', 'body'].every(key => typeof data[key] === 'string')) return null;
  const title = data.title.trim();
  const summary = data.summary.trim();
  const body = data.body.trim();
  if (!title || !body || title.length > 120 || summary.length > 300 || body.length > 30000) return null;
  const fields = { title, summary, body };
  if (request.method === 'POST' && data.publishedAt !== undefined) {
    const date = typeof data.publishedAt === 'string' ? new Date(data.publishedAt) : null;
    if (!date || !Number.isFinite(date.getTime()) || date.toISOString() !== data.publishedAt) return null;
    fields.publishedAt = data.publishedAt;
  }
  return fields;
}

export async function saveArticle(store, method, id, fields) {
  for (let attempt = 0; attempt < 4; attempt++) {
    const snapshot = await store.getWithMetadata(collection, { type: 'json' });
    const articles = snapshot?.data ?? [];
    const index = articles.findIndex(article => article.id === id);
    if (method === 'POST' && index !== -1) return 200;
    if (method === 'PUT' && index === -1) return 404;
    if (method === 'DELETE' && index === -1) return 200;

    if (method === 'POST') articles.unshift({ id, ...fields, publishedAt: fields.publishedAt ?? new Date().toISOString() });
    if (method === 'PUT') articles[index] = { ...articles[index], ...fields };
    if (method === 'DELETE') articles.splice(index, 1);

    const conditions = snapshot ? { onlyIfMatch: snapshot.etag } : { onlyIfNew: true };
    const result = await store.setJSON(collection, articles, conditions);
    if (result.modified) return 200;
  }
  return 409;
}
