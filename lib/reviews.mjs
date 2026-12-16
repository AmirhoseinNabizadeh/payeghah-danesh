import { createHash } from 'node:crypto';
import MarkdownIt from 'markdown-it';
import { normalizeSearch } from './categories.mjs';

const kinds = ['links', 'sources', 'visuals', 'duplicate', 'other'];
const markdown = new MarkdownIt({ html: false, linkify: true });

export function seoChecklist(article, articles) {
  const tokens = markdown.parse(article.body, {});
  const inline = tokens.flatMap(token => token.children ?? []);
  const imageDescriptions = [
    ...inline.filter(token => token.type === 'image').map(token => token.content),
    ...(article.media ?? []).filter(item => item.kind === 'image').map(item => item.label ?? ''),
  ];
  const title = normalizeSearch(article.title);
  const summary = normalizeSearch(article.summary ?? '');
  const check = (id, label, passed, hint) => ({ id, label, passed, hint });
  return [
    check('title', 'عنوان متمایز', !articles.some(item => item.id !== article.id && normalizeSearch(item.title) === title),
      'عنوان با مقالهٔ دیگری یکسان است؛ موضوع خاص این مقاله را در عنوان مشخص کن.'),
    check('description', 'توضیح متای اختصاصی', Boolean(summary) && summary !== title &&
      !articles.some(item => item.id !== article.id && normalizeSearch(item.summary ?? '') === summary),
      'خلاصه‌ای مشخص و متفاوت از عنوان و خلاصهٔ مقاله‌های دیگر بنویس.'),
    check('headings', 'تیترهای بخش‌بندی', tokens.some(token => token.type === 'heading_open' && ['h1', 'h2'].includes(token.tag)),
      'بخش‌های اصلی متن را با تیتر سطح دوم مشخص کن.'),
    check('image-alt', 'تصویر با متن جایگزین', imageDescriptions.length > 0 && imageDescriptions.every(label => label.trim()),
      'تصویر مرتبط اضافه کن و برای هر تصویر توضیحی بنویس که موضوع آن را مشخص کند.'),
  ];
}
export function reviewFingerprint(article) {
  const { title, summary, body, category, media = [] } = article;
  return createHash('sha256').update(JSON.stringify([title, summary, body, category, media])).digest('hex');
}

export async function reviewFor(store, article) {
  const fingerprint = reviewFingerprint(article);
  const saved = await store.get('review:' + article.id);
  if (saved?.fingerprint === fingerprint) return saved;
  return { fingerprint, findings: [], decision: 'pending', checkedAt: null };
}

export async function saveReview(store, article, method, data) {
  if (data?.fingerprint !== reviewFingerprint(article)) return 409;
  if (method === 'POST' && (!Array.isArray(data.findings) || data.findings.length > 20 || data.findings.some(item =>
    !item || !kinds.includes(item.kind) || typeof item.message !== 'string' || !item.message.trim() ||
    item.message.length > 500 || (item.anchor !== undefined &&
      (typeof item.anchor !== 'string' || !/^(?:section-[1-9][0-9]*|media)?$/.test(item.anchor)))
  ))) return 400;
  if (method === 'PUT' && !['pending', 'accepted', 'rejected'].includes(data.decision)) return 400;

  const key = 'review:' + article.id;
  for (let attempt = 0; attempt < 4; attempt++) {
    const snapshot = await store.getWithMetadata(key);
    const current = snapshot?.data?.fingerprint === data.fingerprint ? snapshot.data : {
      fingerprint: data.fingerprint, findings: [], decision: 'pending', checkedAt: null,
    };
    const next = method === 'POST' ? {
      ...current, findings: data.findings.map(({ kind, message, anchor }) => ({ kind, message: message.trim(), anchor: anchor || '' })),
      checkedAt: new Date().toISOString(),
    } : { ...current, decision: data.decision };
    const purged = 'purged-article:' + article.id;
    const conditions = snapshot ? { onlyIfMatch: snapshot.etag, unlessExists: purged } :
      { onlyIfNew: true, unlessExists: purged };
    if ((await store.setJSON(key, next, conditions)).modified) return 200;
    if (await store.get(purged)) return 410;
  }
  return 409;
}

export function automaticFindings(article) {
  const hasImage = article.media?.some(item => item.kind === 'image') || /!\[[^\]]*\]\((?:https:\/\/|\/media\/)/.test(article.body);
  return hasImage ? [] : [{ kind: 'visuals', message: 'تصویری برای مقاله ثبت نشده است.', anchor: '' }];
}
