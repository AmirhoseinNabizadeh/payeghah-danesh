import { createHash } from 'node:crypto';

const kinds = ['links', 'sources', 'visuals', 'duplicate', 'other'];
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
    const conditions = snapshot ? { onlyIfMatch: snapshot.etag } : { onlyIfNew: true };
    if ((await store.setJSON(key, next, conditions)).modified) return 200;
  }
  return 409;
}

export function automaticFindings(article) {
  const hasImage = article.media?.some(item => item.kind === 'image') || /!\[[^\]]*\]\((?:https:\/\/|\/media\/)/.test(article.body);
  return hasImage ? [] : [{ kind: 'visuals', message: 'تصویری برای مقاله ثبت نشده است.', anchor: '' }];
}
