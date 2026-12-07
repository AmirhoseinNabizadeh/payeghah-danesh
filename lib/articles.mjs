import { readMedia } from './media.mjs';
import { getCategory, withCategory } from './categories.mjs';

const collection = 'articles';
export const articleIdPattern = /^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/;

export async function listArticles(store) {
  const articles = (await store.get(collection, { type: 'json' })) ?? [];
  return articles.sort((first, second) => second.publishedAt.localeCompare(first.publishedAt)).map(withCategory);
}

export async function findArticle(store, id) {
  const articles = (await store.get(collection, { type: 'json' })) ?? [];
  const found = articles.find(article => article.id === id);
  return found && withCategory(found);
}

export async function readArticle(request) {
  const type = request.headers.get('Content-Type') ?? '';
  let raw;
  let form;
  if (type.startsWith('application/json')) {
    raw = await request.text();
  } else if (type.startsWith('multipart/form-data;')) {
    try {
      form = await request.formData();
    } catch {
      return null;
    }
    raw = form.get('article');
  }
  if (typeof raw !== 'string' || raw.length > 65000) return null;
  const data = JSON.parse(raw);
  if (!data || !['title', 'summary', 'body'].every(key => typeof data[key] === 'string')) return null;
  const title = data.title.trim();
  const summary = data.summary.trim();
  const body = data.body.trim();
  if (!title || !body || title.length > 120 || summary.length > 300 || body.length > 30000) return null;
  const fields = { title, summary, body };
  if (data.category !== undefined) {
    if (data.category !== '' && !getCategory(data.category)) return null;
    fields.category = data.category;
  }
  if (data.media !== undefined) {
    const attachments = await readMedia(data.media, form);
    if (!attachments) return null;
    Object.assign(fields, attachments);
  }
  if (request.method === 'POST' && data.publishedAt !== undefined) {
    const date = typeof data.publishedAt === 'string' ? new Date(data.publishedAt) : null;
    if (!date || !Number.isFinite(date.getTime()) || date.toISOString() !== data.publishedAt) return null;
    fields.publishedAt = data.publishedAt;
  }
  return fields;
}

export async function saveArticle(store, method, id, fields) {
  const { uploads = [], ...content } = fields ?? {};
  for (let attempt = 0; attempt < 4; attempt++) {
    const snapshot = await store.getWithMetadata(collection, { type: 'json' });
    const articles = snapshot?.data ?? [];
    const index = articles.findIndex(article => article.id === id);
    if (method === 'POST' && index !== -1) return 200;
    if (method === 'PUT' && index === -1) return 404;
    if (method === 'DELETE' && index === -1) return 200;

    let files;
    if (method === 'DELETE' || content.media) {
      const previous = new Map((articles[index]?.media ?? []).filter(item => item.fileId).map(item => [item.fileId, item.kind]));
      const newIds = new Set(uploads.map(file => file.id));
      const keep = new Set();
      for (const { fileId, kind } of content.media ?? []) {
        if (!fileId || newIds.has(fileId)) continue;
        if (previous.get(fileId) !== kind || keep.has(fileId)) return 400;
        keep.add(fileId);
      }
      files = { articleId: id, keep, uploads };
    }
    if (method === 'POST') articles.unshift(withCategory({ id, ...content, publishedAt: content.publishedAt ?? new Date().toISOString() }));
    if (method === 'PUT') articles[index] = { ...articles[index], ...content };
    if (method === 'DELETE') articles.splice(index, 1);

    const conditions = snapshot ? { onlyIfMatch: snapshot.etag } : { onlyIfNew: true };
    const result = await store.setJSON(collection, articles, conditions, files);
    if (result.full) return 413;
    if (result.modified) return 200;
  }
  return 409;
}
