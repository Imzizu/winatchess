import {createHmac, randomBytes, scryptSync, timingSafeEqual, createHash} from 'node:crypto';
import {adminServices} from './firebase-admin.mjs';

const COOKIE = '__Host-wac-admin';
const LIFETIME = 20 * 60 * 1000;
export class AdminError extends Error {
  constructor(message, status = 400, code = 'invalid_request') { super(message); this.status = status; this.code = code; }
}
export function adminConfig() {
  const email = (process.env.ADMIN_EMAIL || '').trim().toLowerCase();
  const hash = process.env.ADMIN_PASSWORD_HASH || '';
  const secret = process.env.ADMIN_SESSION_SECRET || '';
  return email && /^scrypt\$[a-f0-9]{32}\$[a-f0-9]{128}$/.test(hash) && secret.length >= 32
    ? {email, hash, secret} : null;
}
export function passwordMatches(password, hash) {
  if (typeof password !== 'string' || password.length > 256) return false;
  const [,salt,expected] = hash.split('$');
  if (!/^[a-f0-9]{32}$/.test(salt || '') || !/^[a-f0-9]{128}$/.test(expected || '')) return false;
  return timingSafeEqual(scryptSync(password, Buffer.from(salt,'hex'), 64), Buffer.from(expected,'hex'));
}
const mac = (payload, secret) => createHmac('sha256', secret).update(payload).digest('base64url');
const digest = value => createHash('sha256').update(value).digest('hex');
function cookieValue(request) {
  const cookies = request.headers.get('cookie') || '';
  return cookies.split(';').map(s=>s.trim()).find(s=>s.startsWith(COOKIE+'='))?.slice(COOKIE.length+1) || '';
}
export const clearCookie = () => COOKIE+'=; Path=/; HttpOnly; Secure; SameSite=Strict; Max-Age=0';
export async function adminIdentity(request) {
  const config = adminConfig(), services = adminServices();
  if (!config || !services) throw new AdminError('Admin setup is incomplete.', 503, 'configuration');
  const match = (request.headers.get('authorization') || '').match(/^Bearer ([A-Za-z0-9_.-]{20,8192})$/);
  if (!match) throw new AdminError('Sign in with the administrator account.', 401, 'identity');
  let identity;
  try { identity = await services.auth.verifyIdToken(match[1], true); }
  catch { throw new AdminError('Sign in again to continue.', 401, 'identity'); }
  if (!identity.email_verified || identity.email?.toLowerCase() !== config.email)
    throw new AdminError('This account does not have admin access.', 403, 'access');
  return {uid:identity.uid, email:identity.email, config, ...services};
}
export function checkOrigin(request) {
  if (request.headers.get('origin') !== new URL(request.url).origin ||
      request.headers.get('sec-fetch-site') === 'cross-site')
    throw new AdminError('Invalid request origin.', 403);
}
export async function startSession(identity, password) {
  const ref = identity.db.doc('adminLimits/'+identity.uid);
  const now = Date.now();
  const allowed = await identity.db.runTransaction(async tx=>{
    const snap = await tx.get(ref), value = snap.data() || {};
    const start = Number.isFinite(value.start) && now-value.start < 15*60*1000 ? value.start : now;
    const attempts = start === value.start ? (value.attempts || 0) : 0;
    if (attempts >= 8) return false;
    tx.set(ref,{start,attempts:attempts+1});
    return true;
  });
  if (!allowed) throw new AdminError('Too many attempts. Try again in 15 minutes.', 429, 'rate_limit');
  if (!passwordMatches(password, identity.config.hash)) throw new AdminError('Incorrect admin password.', 401, 'password');
  const nonce = randomBytes(32).toString('base64url'), exp = now+LIFETIME;
  const payload = Buffer.from(JSON.stringify({uid:identity.uid,nonce,exp})).toString('base64url');
  await identity.db.runTransaction(async tx=>{
    tx.delete(ref);
    tx.set(identity.db.doc('adminSessions/'+digest(nonce)),{uid:identity.uid,exp});
  });
  return COOKIE+'='+payload+'.'+mac(payload,identity.config.secret)+'; Path=/; HttpOnly; Secure; SameSite=Strict; Max-Age=1200';
}
export async function requireSession(request, identity) {
  const value = cookieValue(request);
  const [payload,signature,...extra] = value.split('.');
  const expected = payload ? mac(payload,identity.config.secret) : '';
  if (extra.length || !signature || signature.length !== expected.length ||
      !/^[A-Za-z0-9_-]{43}$/.test(signature) || !timingSafeEqual(Buffer.from(signature),Buffer.from(expected)))
    throw new AdminError('Enter the admin password to continue.', 401, 'session');
  let data;
  try { data = JSON.parse(Buffer.from(payload,'base64url').toString('utf8')); }
  catch { throw new AdminError('Admin session expired.', 401, 'session'); }
  if (data.uid !== identity.uid || !Number.isSafeInteger(data.exp) || data.exp <= Date.now() ||
      typeof data.nonce !== 'string' || !/^[A-Za-z0-9_-]{43}$/.test(data.nonce))
    throw new AdminError('Admin session expired.', 401, 'session');
  const ref = identity.db.doc('adminSessions/'+digest(data.nonce)), snap = await ref.get();
  if (!snap.exists || snap.data().uid !== identity.uid || snap.data().exp !== data.exp)
    throw new AdminError('Admin session expired.', 401, 'session');
  return {ref, expiresAt:data.exp};
}
