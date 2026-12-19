import { createHash, randomBytes, scrypt, timingSafeEqual } from 'node:crypto';
import { promisify } from 'node:util';

const derive = promisify(scrypt);
const duration = 8 * 60 * 60;
const sessionLimit = 24;
const options = { N: 32768, r: 8, p: 3, maxmem: 40 * 1024 * 1024 };
const digest = value => createHash('sha256').update(value).digest('hex');
const equal = (first, second) => Boolean(first && second && first.length === second.length &&
  timingSafeEqual(Buffer.from(first), Buffer.from(second)));
const cookieName = secure => secure ? '__Host-kb-session' : 'kb-session';
const sessionList = data => data?.sessions ?? (data?.hash ? [data] : []);

export function createAuth({ setupHash, setupUntil, agentHash } = {}) {
  let attempts = 0;
  let windowEnd = 0;
  let busy = false;

  function sessionToken(request) {
    const secure = new URL(request.url).protocol === 'https:';
    const prefix = cookieName(secure) + '=';
    return request.headers.get('Cookie')?.split(';').map(part => part.trim())
      .find(part => part.startsWith(prefix))?.slice(prefix.length) ?? '';
  }

  function cookie(request, token, age) {
    const secure = new URL(request.url).protocol === 'https:';
    return cookieName(secure) + '=' + token + '; Path=/; HttpOnly; SameSite=Strict; Max-Age=' + age +
      (secure ? '; Secure' : '');
  }

  const canSetUp = store => Boolean(setupHash && Date.now() < Date.parse(setupUntil) && !store.get('admin-credential'));

  return {
    canSetUp,
    isAdmin(request, store) {
      const token = sessionToken(request);
      if (!/^[\da-f]{64}$/.test(token)) return false;
      const hash = digest(token);
      const current = sessionList(store.get('admin-session')).find(session => equal(hash, session.hash));
      return Boolean(current?.expires > Date.now() && (!current.temporary || !store.get('admin-credential')));
    },
    isAgent(request) {
      const bearer = request.headers.get('Authorization')?.match(/^Bearer ([\da-f]{64})$/i);
      return Boolean(bearer && equal(digest(bearer[1]), agentHash));
    },
    async signIn(request, store, setup) {
      if (Date.now() >= windowEnd) {
        windowEnd = Date.now() + 60_000;
        attempts = 0;
      }
      if (busy || attempts >= 8) return { status: 429, message: 'کمی صبر کنید و دوباره تلاش کنید.' };
      attempts++;
      busy = true;
      try {
        const form = await request.formData();
        const password = form.get('password');
        const credential = store.get('admin-credential');
        const temporary = store.get('admin-temporary-credential');
        const invalid = { status: 401, message: 'نام کاربری یا رمز معتبر نیست. اگر دسترسی موقت دارید، زمان انقضا را بررسی کنید.' };
        let temporarySession = false;
        if (typeof password !== 'string' || password.length > 128) return invalid;
        if (setup) {
          const code = form.get('code');
          if (!canSetUp(store) || typeof code !== 'string' || !equal(digest(code.trim()), setupHash)) {
            return { status: 401, message: 'کد تنظیم رمز را کامل وارد کنید. اگر کد منقضی شده، به کد تازه نیاز دارید.' };
          }
          if (password.length < 14 || password !== form.get('confirm')) {
            return { status: 400, message: 'رمز باید دست‌کم ۱۴ نویسه باشد و با تکرار آن یکسان باشد.' };
          }
          const salt = randomBytes(16).toString('hex');
          const hash = (await derive(password, salt, 64, options)).toString('hex');
          if (!store.setJSON('admin-credential', { salt, hash, username: temporary?.username ?? 'admin' }, { onlyIfNew: true }).modified) return invalid;
        } else {
          const eligible = credential ?? (temporary?.expires > Date.now() ? temporary : null);
          if (!eligible || form.get('username') !== (eligible.username ?? 'admin')) return invalid;
          const hash = (await derive(password, eligible.salt, 64, options)).toString('hex');
          if (!equal(hash, eligible.hash)) return invalid;
          temporarySession = !credential;
        }
        const token = randomBytes(32).toString('hex');
        const previous = store.getWithMetadata('admin-session');
        const conditions = previous ? { onlyIfMatch: previous.etag } : { onlyIfNew: true };
        const now = Date.now();
        const expires = temporarySession ? Math.min(now + duration * 1000, temporary.expires) : now + duration * 1000;
        if (expires <= now) return invalid;
        const current = { hash: digest(token), expires, temporary: temporarySession };
        const sessions = sessionList(previous?.data).filter(session => session.expires > now && (!setup || !session.temporary));
        const saved = store.setJSON('admin-session', { sessions: [current, ...sessions].slice(0, sessionLimit) }, conditions);
        if (!saved.modified) return { status: 409, message: 'نشست به‌روزرسانی شد. دوباره وارد شوید.' };
        attempts = 0;
        return { cookie: cookie(request, token, Math.floor((expires - now) / 1000)) };
      } finally {
        busy = false;
      }
    },
    signOut(request, store) {
      const current = store.getWithMetadata('admin-session');
      if (current) {
        const hash = digest(sessionToken(request));
        const sessions = sessionList(current.data);
        const remaining = sessions.filter(session => !equal(hash, session.hash));
        if (remaining.length !== sessions.length) {
          store.setJSON('admin-session', { sessions: remaining }, { onlyIfMatch: current.etag });
        }
      }
      return cookie(request, '', 0);
    },
  };
}
