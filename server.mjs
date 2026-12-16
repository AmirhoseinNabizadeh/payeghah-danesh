import { createServer } from 'node:http';
import { mkdir, readFile } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import { handle } from './lib/site.mjs';
import { openStore } from './lib/store.mjs';
import { maxArticleMediaBytes } from './lib/media.mjs';
import { createAuth } from './lib/auth.mjs';

const production = process.env.KNOWLEDGE_HOSTED === '1';
const publicOrigin = process.env.KNOWLEDGE_PUBLIC_ORIGIN ? new URL(process.env.KNOWLEDGE_PUBLIC_ORIGIN).origin : undefined;
const auth = createAuth({
  setupHash: process.env.KNOWLEDGE_SETUP_HASH,
  setupUntil: process.env.KNOWLEDGE_SETUP_UNTIL,
  agentHash: process.env.KNOWLEDGE_AGENT_HASH,
});
const directory = resolve(process.env.KNOWLEDGE_DATA_DIR || '.data');
const limit = 262144;
const mountInfo = production ? await readFile('/proc/self/mountinfo', 'utf8') : '';
const mounted = !production || mountInfo.split('\n').some(line => line.split(' ')[4] === directory);
let store;
if (mounted) {
  await mkdir(directory, { recursive: true, mode: 0o700 });
  store = openStore(join(directory, 'knowledge.sqlite'));
}

function send(response, status, message) {
  response.writeHead(status, { 'Content-Type': 'text/plain; charset=utf-8', 'Cache-Control': 'no-store' });
  response.end(message);
}

async function receiveBody(request, limit) {
  if (Number(request.headers['content-length']) > limit) return null;
  const chunks = [];
  let bytes = 0;
  for await (const chunk of request.iterator({ destroyOnReturn: false })) {
    bytes += chunk.length;
    if (bytes > limit) return null;
    chunks.push(chunk);
  }
  return Buffer.concat(chunks);
}

createServer(async (incoming, outgoing) => {
  try {
    if (incoming.url === '/healthz') return send(outgoing, 200, store ? 'ready' : 'waiting for persistent storage');
    if (!store) return send(outgoing, 503, 'دیسک ماندگار پایگاه دانش هنوز متصل نیست.');
    const protocol = production ? 'https' : 'http';
    const url = new URL((publicOrigin || protocol + '://' + incoming.headers.host) + incoming.url);
    const options = { method: incoming.method, headers: incoming.headers };
    if (!['GET', 'HEAD'].includes(incoming.method)) {
      const multipart = incoming.headers['content-type']?.startsWith('multipart/form-data;');
      if (multipart) {
        const probe = new Request(url, options);
        const adminUpload = probe.headers.get('Origin') === url.origin && auth.isAdmin(probe, store);
        if (!adminUpload && !auth.isAgent(probe)) return send(outgoing, 401, 'برای بارگذاری وارد حساب مدیریت شوید.');
      }
      options.body = await receiveBody(incoming, multipart ? maxArticleMediaBytes + limit : limit);
      if (options.body === null) return send(outgoing, 413, 'متن درخواست از حد مجاز بزرگ‌تر است.');
    }

    const response = await handle(new Request(url, options), store, publicOrigin, auth);
    if (production) response.headers.set('Strict-Transport-Security', 'max-age=31536000');
    outgoing.writeHead(response.status, Object.fromEntries(response.headers));
    outgoing.end(Buffer.from(await response.arrayBuffer()));
  } catch (error) {
    if (error instanceof SyntaxError) return send(outgoing, 400, 'درخواست معتبر نیست.');
    console.error('Knowledge base request failed:', error.name);
    if (!outgoing.headersSent) send(outgoing, 500, 'دسترسی به پایگاه دانش ممکن نیست.');
    else outgoing.end();
  }
}).listen(Number(process.env.PORT || 8080), production ? '0.0.0.0' : '127.0.0.1');
