import { articleIdPattern } from './articles.mjs';

export async function agentStatus(store) {
  return (await store.get('agent-runs')) ?? [];
}

export async function saveAgentRun(store, data) {
  if (!data || !articleIdPattern.test(data.id ?? '')) return 400;
  const states = ['pending', 'running', 'succeeded', 'failed', 'unknown'];
  if (!['running', 'succeeded', 'partial', 'failed'].includes(data.status)) return 400;
  if (!states.includes(data.email) || !states.includes(data.publication)) return 400;
  if (!Array.isArray(data.articleIds) || data.articleIds.length > 10 || !data.articleIds.every(id => articleIdPattern.test(id))) return 400;
  if (typeof data.message !== 'string' || data.message.length > 500) return 400;
  const time = new Date(data.startedAt);
  if (!Number.isFinite(time.getTime()) || time.toISOString() !== data.startedAt) return 400;
  const run = {
    id: data.id, status: data.status, email: data.email, publication: data.publication,
    startedAt: data.startedAt, updatedAt: new Date().toISOString(),
    articleIds: [...new Set(data.articleIds)], message: data.message,
  };
  for (let attempt = 0; attempt < 4; attempt++) {
    const snapshot = await store.getWithMetadata('agent-runs');
    const rows = snapshot?.data ?? [];
    const previous = rows.find(row => row.id === run.id);
    if (previous && previous.startedAt !== run.startedAt) return 409;
    const next = [run, ...rows.filter(row => row.id !== run.id)].sort((a, b) => b.startedAt.localeCompare(a.startedAt)).slice(0, 100);
    const conditions = snapshot ? { onlyIfMatch: snapshot.etag } : { onlyIfNew: true };
    if ((await store.setJSON('agent-runs', next, conditions)).modified) return 200;
  }
  return 409;
}
