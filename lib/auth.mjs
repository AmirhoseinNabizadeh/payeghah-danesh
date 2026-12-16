import { createHash, randomBytes, scrypt, timingSafeEqual } from 'node:crypto';
import { promisify } from 'node:util';

const derive = promisify(scrypt);
const duration = 8 * 60 * 60;
const options = { N: 32768, r: 8, p: 3, maxmem: 40 * 1024 * 1024 };
const digest = value => createHash('sha256').update(value).digest('hex');
const equal = (first, second) => Boolean(first && second && first.length === second.length &&
  timingSafeEqual(Buffer.from(first), Buffer.from(second)));
const cookieName = secure => secure ? '__Host-kb-session' : 'kb-session';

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
      const current = store.get('admin-session');
      return Boolean(current?.expires > Date.now() && equal(digest(token), current.hash));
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
        const invalid = { status: 401, message: 'رمز ورود معتبر نیست یا لینک تنظیم رمز منقضی شده است.' };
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
          if (!store.setJSON('admin-credential', { salt, hash }, { onlyIfNew: true }).modified) return invalid;
        } else {
          if (!credential) return invalid;
          const hash = (await derive(password, credential.salt, 64, options)).toString('hex');
          if (!equal(hash, credential.hash)) return invalid;
        }
        const token = randomBytes(32).toString('hex');
        const previous = store.getWithMetadata('admin-session');
        const conditions = previous ? { onlyIfMatch: previous.etag } : { onlyIfNew: true };
        const saved = store.setJSON('admin-session', { hash: digest(token), expires: Date.now() + duration * 1000 }, conditions);
        if (!saved.modified) return { status: 409, message: 'نشست به‌روزرسانی شد. دوباره وارد شوید.' };
        attempts = 0;
        return { cookie: cookie(request, token, duration) };
      } finally {
        busy = false;
      }
    },
    signOut(request, store) {
      const current = store.getWithMetadata('admin-session');
      if (equal(digest(sessionToken(request)), current?.data.hash)) {
        store.setJSON('admin-session', { expires: 0 }, { onlyIfMatch: current.etag });
      }
      return cookie(request, '', 0);
    },
  };
}
