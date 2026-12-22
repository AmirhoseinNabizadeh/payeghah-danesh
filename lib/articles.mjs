import { readMedia } from './media.mjs';
import { getCategory, withCategory } from './categories.mjs';
import { randomUUID } from 'node:crypto';
import MarkdownIt from 'markdown-it';

const collection = 'articles';
const markdown = new MarkdownIt();
const uploadPrefix = 'upload:file-';
const uploadImage = /\(upload:file-(0|[1-9]\d*)\)[ \t]*$/;
export const articleIdPattern = /^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/;

export async function listArticles(store) {
  const articles = (await store.get(collection, { type: 'json' })) ?? [];
  return articles.filter(article => !article.deletedAt).sort((first, second) => second.publishedAt.localeCompare(first.publishedAt)).map(publicArticle);
}

export async function findArticle(store, id) {
  const articles = (await store.get(collection, { type: 'json' })) ?? [];
  const found = articles.find(article => article.id === id);
  return found && !found.deletedAt ? publicArticle(found) : null;
}

function publicArticle({ history, ...article }) {
  return withCategory(article);
}

export async function trashArticles(store) {
  return ((await store.get(collection)) ?? []).filter(article => article.deletedAt).map(publicArticle);
}

export async function articleHistory(store, id) {
  const article = ((await store.get(collection)) ?? []).find(item => item.id === id);
  return article ? article.history ?? [] : null;
}

function revision(article, action) {
  const { history, ...content } = article;
  return { revisionId: randomUUID(), savedAt: new Date().toISOString(), action, article: content };
}

function placeUploadedImages(body, fields, method) {
  if (!body.includes(uploadPrefix)) return body;
  const lines = body.split(/\r\n|\n|\r/);
  const tokens = markdown.parse(body, {});
  const uploadedIds = new Set(fields.uploads?.map(upload => upload.id));
  for (const [index, token] of tokens.entries()) {
    const image = token.children?.find(child => child.type === 'image' && child.attrGet('src')?.startsWith(uploadPrefix));
    if (!image) continue;
    if (method !== 'POST' || tokens[index - 1]?.type !== 'paragraph_open' ||
        token.level !== 1 || token.children.length !== 1 || !token.map) return null;
    const [line, end] = token.map;
    const marker = uploadImage.exec(lines[line]);
    if (end !== line + 1 || !marker || image.attrGet('src') !== uploadPrefix + marker[1]) return null;
    const item = fields.media?.[Number(marker[1])];
    if (item?.kind !== 'image' || !uploadedIds.has(item.fileId)) return null;
    lines[line] = lines[line].slice(0, marker.index) + '(/media/' + item.fileId + ')';
  }
  return lines.join('\n');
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
  fields.body = placeUploadedImages(body, fields, request.method);
  if (fields.body === null || fields.body.length > 30000) return null;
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
    if (method === 'POST' && await store.get('purged-article:' + id)) return 410;
    const articles = snapshot?.data ?? [];
    const index = articles.findIndex(article => article.id === id);
    if (method === 'POST' && index !== -1) return 200;
    if (method === 'PUT' && index === -1) return 404;
    if (method === 'DELETE' && index === -1) return 200;
    const previousArticle = articles[index];
    if (method === 'DELETE' && previousArticle.deletedAt) return 200;
    if (method === 'PUT' && previousArticle.deletedAt) return 404;
    if (method === 'RESTORE' && !previousArticle) return 404;
    if (method === 'RESTORE' && !previousArticle.deletedAt) return 200;
    let restored;
    if (method === 'REVISION') {
      restored = previousArticle?.history?.find(entry => entry.revisionId === content.revisionId)?.article;
      if (!restored || previousArticle.deletedAt) return 404;
    }

    let files;
    if (content.media) {
      const previous = new Map((articles[index]?.media ?? []).filter(item => item.fileId).map(item => [item.fileId, item.kind]));
      const newIds = new Set(uploads.map(file => file.id));
      const keep = new Set();
      for (const { fileId, kind } of content.media ?? []) {
        if (!fileId || newIds.has(fileId)) continue;
        if (previous.get(fileId) !== kind || keep.has(fileId)) return 400;
        keep.add(fileId);
      }
      for (const item of previousArticle?.media ?? []) if (item.fileId) keep.add(item.fileId);
      for (const entry of previousArticle?.history ?? []) {
        for (const item of entry.article.media ?? []) if (item.fileId) keep.add(item.fileId);
      }
      files = { articleId: id, keep, uploads };
    }
    if (method === 'POST') articles.unshift(withCategory({ id, ...content, publishedAt: content.publishedAt ?? new Date().toISOString() }));
    if (previousArticle) {
      const { history = [], ...prior } = previousArticle;
      if (method === 'PUT' && JSON.stringify({ ...prior, ...content }) === JSON.stringify(prior)) return 200;
      const changes = {
        PUT: content,
        DELETE: { deletedAt: new Date().toISOString() },
        RESTORE: { deletedAt: undefined },
        REVISION: restored ? { ...restored, deletedAt: undefined, publishedAt: prior.publishedAt } : {},
      };
      articles[index] = {
        ...prior, ...changes[method],
        history: [revision(previousArticle, method), ...history],
        updatedAt: new Date().toISOString(),
      };
    }

    const conditions = snapshot ? { onlyIfMatch: snapshot.etag } : { onlyIfNew: true };
    const result = await store.setJSON(collection, articles, conditions, files);
    if (result.full) return 413;
    if (result.modified) return 200;
  }
  return 409;
}

export async function purgeArticle(store, id, title) {
  for (let attempt = 0; attempt < 4; attempt++) {
    const snapshot = await store.getWithMetadata(collection);
    const article = snapshot?.data.find(item => item.id === id);
    if (!article) return 404;
    if (!article.deletedAt) return 409;
    if (article.title !== title) return 400;
    const remaining = snapshot.data.filter(item => item.id !== id);
    const result = await store.setJSON(collection, remaining, { onlyIfMatch: snapshot.etag },
      { articleId: id, keep: new Set(), uploads: [], purge: true });
    if (result.modified) return 200;
  }
  return 409;
}
