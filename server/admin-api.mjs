import {AdminError, adminIdentity, checkOrigin, clearCookie, requireSession, startSession} from './admin-security.mjs';
import {balanceFrom, settingsFrom, validateSettings} from './managed-credits.mjs';

const reply = (data,status=200,extra={}) => Response.json(data,{status,headers:{
  'Cache-Control':'private, no-store','X-Content-Type-Options':'nosniff',...extra
}});
const uidValue = value => {
  if (typeof value !== 'string' || !/^[A-Za-z0-9_-]{1,128}$/.test(value)) throw new AdminError('Invalid account ID.');
  return value;
};
const publicUser = u => ({
  uid:u.uid, email:u.email || '', displayName:u.displayName || '', disabled:u.disabled,
  emailVerified:u.emailVerified, providers:u.providerData.map(p=>p.providerId),
  created:u.metadata.creationTime, lastSignIn:u.metadata.lastSignInTime
});
async function audit(identity, action, target, summary) {
  try { await identity.db.collection('adminAudit').add({actor:identity.uid,action,target,at:Date.now(),...(summary?{summary}:{})}); return {}; }
  catch { console.error('Admin audit write failed'); return {auditWarning:'The audit record could not be saved.'}; }
}
const version = snap => snap?.updateTime ? snap.updateTime.seconds+':'+snap.updateTime.nanoseconds : 'none';
const creditVersion = (current,legacy,settings) => [version(current),version(legacy),version(settings)].join('|');
async function detailsMany(identity, users) {
  const {db}=identity;
  const config=await db.doc('appSettings/coach').get(), settings=settingsFrom(config.data());
  if (!users.length) return [];
  const refs=users.flatMap(u=>[db.doc('managedCredits/'+u.uid),db.doc('freeCredits/'+u.uid)]);
  const snaps=await db.getAll(...refs);
  return users.map((user,i)=>({...publicUser(user),credits:{
    ...balanceFrom(snaps[i*2].data(),snaps[i*2+1].data(),settings),
    total:settings.defaultCredits,revision:creditVersion(snaps[i*2],snaps[i*2+1],config)
  }}));
}
async function getUser(identity, uid) {
  try { return await identity.auth.getUser(uidValue(uid)); }
  catch (e) { if (e.code === 'auth/user-not-found') throw new AdminError('Account not found.',404); throw e; }
}
function protectOwner(identity, user) {
  if (user.uid === identity.uid || user.email?.toLowerCase() === identity.config.email)
    throw new AdminError('The administrator account is protected from this change.',403);
}
async function get(request, identity, session) {
  const params = new URL(request.url).searchParams, view = params.get('view') || 'session';
  if (view === 'session') return reply({authenticated:true,email:identity.email,uid:identity.uid,expiresAt:session.expiresAt});
  if (view === 'settings') {
    const [config,stats] = await Promise.all([identity.db.doc('appSettings/coach').get(), identity.db.doc('adminStats/usage').get()]);
    return reply({settings:settingsFrom(config.data()),revision:version(config),requests:stats.data()?.requests || 0});
  }
  if (view === 'modelCheck') {
    const model=(params.get('model')||'').trim();
    if (!/^[A-Za-z0-9][A-Za-z0-9._-]{0,79}\/[A-Za-z0-9][A-Za-z0-9._:-]{0,119}$/.test(model))
      throw new AdminError('Enter a provider/model slug to check.');
    let response;
    try {
      const [author,slug]=model.split('/');
      response=await fetch('https://openrouter.ai/api/v1/model/'+encodeURIComponent(author)+'/'+encodeURIComponent(slug),
        {signal:AbortSignal.timeout(7000),cache:'no-store'});
    } catch { throw new AdminError('The model catalogue is unavailable. Try again later.',503,'unavailable'); }
    if (response.status===404) return reply({listed:false});
    if (!response.ok) throw new AdminError('The model catalogue is unavailable. Try again later.',503,'unavailable');
    let modelInfo;
    try { modelInfo=(await response.json()).data; } catch {}
    if (!modelInfo || !Array.isArray(modelInfo.supported_parameters))
      throw new AdminError('The catalogue did not return capability information.',503,'unavailable');
    return reply({listed:true,id:modelInfo.id,parameters:modelInfo.supported_parameters.filter(p=>['reasoning','structured_outputs','response_format'].includes(p))});
  }
  if (view === 'activity') {
    let query=identity.db.collection('adminAudit').orderBy('at','desc').limit(30);
    const cursor=params.get('page');
    if (cursor) {
      if (!/^[A-Za-z0-9]{20}$/.test(cursor)) throw new AdminError('Invalid activity page.');
      const snap=await identity.db.doc('adminAudit/'+cursor).get();
      if (!snap.exists) throw new AdminError('Activity page is unavailable.');
      query=query.startAfter(snap);
    }
    const result=await query.get();
    return reply({events:result.docs.map(d=>{const v=d.data();return {id:d.id,action:v.action,target:v.target,at:v.at,actor:v.actor,summary:v.summary}}),
      nextPage:result.size===30?result.docs.at(-1).id:null});
  }
  if (view !== 'users') throw new AdminError('Unknown view.',404);
  const query = (params.get('query') || '').trim(), page = params.get('page') || undefined;
  if (query.length > 254 || (page && page.length > 2048)) throw new AdminError('Invalid search.');
  if (query) {
    let user;
    try { user = query.includes('@') ? await identity.auth.getUserByEmail(query) : await identity.auth.getUser(uidValue(query)); }
    catch (e) { if (e.code === 'auth/user-not-found') return reply({users:[],nextPage:null}); throw e; }
    return reply({users:await detailsMany(identity,[user]),nextPage:null});
  }
  const result = await identity.auth.listUsers(40,page);
  // Keep Firestore read fan-out bounded to a single page.
  const users = await detailsMany(identity,result.users);
  return reply({users,nextPage:result.pageToken || null});
}
async function post(request, identity, body) {
  if (body.action === 'login') return reply({ok:true},200,{'Set-Cookie':await startSession(identity,body.password)});
  const session = await requireSession(request,identity);
  if (body.action === 'logout') {
    await session.ref.delete();
    return reply({ok:true},200,{'Set-Cookie':clearCookie()});
  }
  if (body.action === 'settings') {
    let settings;
    try { settings = validateSettings(body.settings); } catch { throw new AdminError('Check the AI settings and try again.'); }
    const ref=identity.db.doc('appSettings/coach');
    await identity.db.runTransaction(async tx=>{
      const current=await tx.get(ref);
      if (body.revision!==version(current)) throw new AdminError('Settings changed elsewhere. Reload the saved values before editing again.',409,'conflict');
      tx.set(ref,settings);
    });
    const auditResult=await audit(identity,'settings','coach',{model:settings.model,thinking:settings.thinking});
    return reply({ok:true,settings,...auditResult});
  }
  const user = await getUser(identity,body.uid);
  if (body.action === 'credits') {
    const absolute=body.remaining!==undefined, delta=body.delta!==undefined;
    if ((!absolute&&!delta&&typeof body.unlimited!=='boolean') || (absolute&&delta) ||
        (absolute&&(!Number.isInteger(body.remaining)||body.remaining<0||body.remaining>1000000)) ||
        (delta&&(!Number.isInteger(body.delta)||Math.abs(body.delta)>1000000)) ||
        (body.unlimited!==undefined&&typeof body.unlimited!=='boolean'))
      throw new AdminError('Enter a valid credit balance.');
    const ref = identity.db.doc('managedCredits/'+user.uid);
    let summary;
    await identity.db.runTransaction(async tx=>{
      const [current,legacy,settings] = await tx.getAll(ref,identity.db.doc('freeCredits/'+user.uid),identity.db.doc('appSettings/coach'));
      const balance = balanceFrom(current.data(),legacy.data(),{defaultCredits:settings.data()?.defaultCredits ?? 3});
      if (absolute && body.revision!==creditVersion(current,legacy,settings))
        throw new AdminError('Balance changed since you opened this account. Refresh and try again.',409,'conflict');
      const remaining=absolute?body.remaining:balance.remaining+(delta?body.delta:0);
      if (remaining<0||remaining>1000000) throw new AdminError('Balance must be between 0 and 1,000,000.');
      const unlimited=body.unlimited??balance.unlimited;
      summary={previousBalance:balance.remaining,balance:remaining,previousUnlimited:balance.unlimited,unlimited};
      tx.set(ref,{...balance,remaining,unlimited});
    });
    return reply({ok:true,...await audit(identity,'credits',user.uid,summary)});
  }
  if (body.action === 'updateUser') {
    protectOwner(identity,user);
    if (!body.changes || typeof body.changes !== 'object') throw new AdminError('Invalid account changes.');
    const changes = {};
    if (typeof body.changes.displayName === 'string') {
      const name = body.changes.displayName.trim();
      if (name.length > 100) throw new AdminError('Name is too long.');
      changes.displayName = name;
    }
    if (typeof body.changes.email === 'string' && body.changes.email.trim() !== user.email) {
      const email = body.changes.email.trim().toLowerCase();
      if (email.length > 254 || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) throw new AdminError('Enter a valid email.');
      changes.email = email;
      changes.emailVerified = false;
    }
    if (typeof body.changes.disabled === 'boolean') changes.disabled = body.changes.disabled;
    if (!Object.keys(changes).length) throw new AdminError('No account changes provided.');
    const updated = await identity.auth.updateUser(user.uid,changes);
    let revokeWarning;
    if (changes.disabled === true) {
      try { await identity.auth.revokeRefreshTokens(user.uid); }
      catch { revokeWarning='Session revocation needs attention.'; console.error('Admin token revocation failed'); }
    }
    const auditResult=await audit(identity,'updateUser',user.uid,{
      ...(typeof changes.disabled==='boolean'?{disabled:changes.disabled}:{}),
      ...((changes.displayName!==undefined||changes.email!==undefined)?{profileChanged:true}:{})
    });
    return reply({ok:true,user:publicUser(updated),...auditResult,...(revokeWarning?{auditWarning:[revokeWarning,auditResult.auditWarning].filter(Boolean).join(' ')}:{})});
  }
  if (body.action === 'deleteUser') {
    protectOwner(identity,user);
    if (body.confirm !== (user.email || user.uid)) throw new AdminError('Type the account email to confirm deletion.');
    await identity.auth.deleteUser(user.uid);
    let cleanup = true;
    try {
      const batch = identity.db.batch();
      batch.delete(identity.db.doc('managedCredits/'+user.uid));
      batch.delete(identity.db.doc('freeCredits/'+user.uid));
      await batch.commit();
    } catch { cleanup = false; console.error('Account credit cleanup failed'); }
    return reply({ok:true,cleanup,...await audit(identity,'deleteUser',user.uid)});
  }
  throw new AdminError('Unknown action.',404);
}
// The identity resolver is injectable for isolated contract tests.
export function createAdminHandler({identify=adminIdentity}={}) {
 return async function handleAdmin(request) {
  try {
    if (!['GET','POST'].includes(request.method)) return reply({error:'Method not allowed.'},405);
    if (request.method === 'POST') checkOrigin(request);
    const identity = await identify(request);
    if (request.method === 'GET') {
      const session=await requireSession(request,identity);
      return await get(request,identity,session);
    }
    if (!request.headers.get('content-type')?.toLowerCase().startsWith('application/json') ||
        Number(request.headers.get('content-length')) > 8192) throw new AdminError('Invalid request.');
    const raw = await request.text();
    if (raw.length > 8192) throw new AdminError('Request is too large.',413);
    let body;
    try { body = JSON.parse(raw); } catch { throw new AdminError('Invalid request.'); }
    if (!body || typeof body !== 'object') throw new AdminError('Invalid request.');
    return await post(request,identity,body);
  } catch (e) {
    if (e instanceof AdminError) return reply({error:e.message,code:e.code},e.status);
    if (e.code === 'auth/email-already-exists') return reply({error:'That email is already in use.'},409);
    console.error('Admin operation failed',typeof e.code === 'string' ? e.code : 'service error');
    return reply({error:'Admin service unavailable. Check the server configuration.'},503);
  }
 };
}
export const adminHandler=createAdminHandler();
