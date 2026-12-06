import { createHash, createHmac, randomBytes, scrypt, timingSafeEqual } from 'node:crypto';
import { promisify } from 'node:util';

const derive = promisify(scrypt);
const ownerKey = 'owner';
const cookieName = '__Host-knowledge-session';
const sessionAge = 8 * 60 * 60;
const cookieOptions = '; Path=/; HttpOnly; Secure; SameSite=Lax';
const digest = value => createHash('sha256').update(value).digest('hex');
const equal = (first, second) => timingSafeEqual(Buffer.from(digest(first), 'hex'), Buffer.from(digest(second), 'hex'));
const sign = (time, key) => createHmac('sha256', key).update(time).digest('base64url');

export function getOwner(store) {
  return store.get(ownerKey, { type: 'json' });
}

export async function configureOwner(store, setupKey, password, expectedDigest) {
  if (!expectedDigest || !equal(digest(setupKey), expectedDigest)) return null;
  const salt = randomBytes(16).toString('hex');
  const owner = {
    salt,
    hash: (await derive(password, salt, 32)).toString('hex'),
    sessionKey: randomBytes(32).toString('base64url'),
  };
  const result = await store.setJSON(ownerKey, owner, { onlyIfNew: true });
  return result.modified ? owner : null;
}

export async function checkPassword(owner, password) {
  const hash = (await derive(password, owner.salt, 32)).toString('hex');
  return equal(hash, owner.hash);
}

export function sessionCookie(owner) {
  const end = String(Math.floor(Date.now() / 1000) + sessionAge);
  return cookieName + '=' + end + '.' + sign(end, owner.sessionKey) + '; Max-Age=' + sessionAge + cookieOptions;
}

export function noSessionCookie() {
  return cookieName + '=; Max-Age=0' + cookieOptions;
}

export function hasSession(request, owner) {
  if (!owner) return false;
  const cookies = request.headers.get('Cookie')?.split(';') ?? [];
  const session = cookies.map(cookie => cookie.trim()).find(cookie => cookie.startsWith(cookieName + '='));
  const parts = session?.slice(cookieName.length + 1).split('.') ?? [];
  if (parts.length !== 2) return false;
  const [expires, signature] = parts;
  if (!/^\d{10}$/.test(expires) || Number(expires) <= Math.floor(Date.now() / 1000)) return false;
  return equal(signature, sign(expires, owner.sessionKey));
}
