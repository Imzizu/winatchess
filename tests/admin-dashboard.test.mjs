import test from 'node:test';
import assert from 'node:assert/strict';
import {scryptSync} from 'node:crypto';
import {createAdminHandler} from '../server/admin-api.mjs';
import {DEFAULT_SETTINGS,reserveManagedCredit} from '../server/managed-credits.mjs';

function fixture() {
  const docs=new Map(),versions=new Map();let serial=0,queue=Promise.resolve(),failAudit=false;
  const put=(path,value)=>{docs.set(path,structuredClone(value));versions.set(path,++serial)};
  const snap=ref=>({exists:docs.has(ref.path),data:()=>docs.get(ref.path),
    ...(versions.has(ref.path)?{updateTime:{seconds:versions.get(ref.path),nanoseconds:0}}:{})});
  const doc=path=>({path,get:async()=>snap({path}),delete:async()=>{docs.delete(path);versions.delete(path)}});
  const db={doc,getAll:async(...refs)=>refs.map(snap),
    runTransaction(fn){
      const result=queue.then(()=>fn({get:async r=>snap(r),getAll:async(...refs)=>refs.map(snap),
        set:(r,v)=>put(r.path,v),delete:r=>{docs.delete(r.path);versions.delete(r.path)}}));
      queue=result.catch(()=>{});return result;
    },
    collection:path=>({add:async value=>{if(failAudit)throw Error('audit unavailable');put(path+'/'+(++serial),value)}}),
    batch:()=>{const paths=[];return {delete:r=>paths.push(r.path),commit:async()=>paths.forEach(p=>{docs.delete(p);versions.delete(p)})}}
  };
  const user=(uid,email)=>({uid,email,displayName:uid,disabled:false,emailVerified:true,
    providerData:[{providerId:'google.com'}],metadata:{creationTime:'2026-01-01',lastSignInTime:'2026-01-02'}});
  const users=new Map([['owner',user('owner','admin@example.com')],['u',user('u','u@example.com')]]);
  const auth={
    getUser:async uid=>{if(!users.has(uid))throw Object.assign(Error(),{code:'auth/user-not-found'});return users.get(uid)},
    getUserByEmail:async email=>{const u=[...users.values()].find(x=>x.email===email);if(!u)throw Object.assign(Error(),{code:'auth/user-not-found'});return u},
    listUsers:async()=>({users:[...users.values()]}),
    updateUser:async(uid,changes)=>{const u={...users.get(uid),...changes};users.set(uid,u);return u},
    revokeRefreshTokens:async()=>{},deleteUser:async uid=>users.delete(uid)
  };
  const salt=Buffer.alloc(16,2);
  const identity={uid:'owner',email:'admin@example.com',db,auth,config:{email:'admin@example.com',
    hash:'scrypt$'+salt.toString('hex')+'$'+scryptSync('test-password',salt,64).toString('hex'),secret:'s'.repeat(32)}};
  const handler=createAdminHandler({identify:async()=>identity});let cookie='';
  async function call(view,body) {
    const url='https://winatchess.online/api/admin'+(body?'':'?'+new URLSearchParams({view,...(view==='users'?{query:'u'}:{})}));
    const response=await handler(new Request(url,{method:body?'POST':'GET',
      headers:{origin:'https://winatchess.online',...(body?{'content-type':'application/json'}:{}),...(cookie?{cookie}:{})},
      ...(body?{body:JSON.stringify(body)}:{})}));
    return {status:response.status,data:await response.json(),cookie:response.headers.get('set-cookie')};
  }
  return {db,docs,users,call,setCookie:v=>cookie=v,failAudit:v=>failAudit=v};
}
async function login(f) {
  const r=await f.call(null,{action:'login',password:'test-password'});
  assert.equal(r.status,200);assert.match(r.cookie,/HttpOnly; Secure; SameSite=Strict/);
  f.setCookie(r.cookie.split(';')[0]);
}
test('admin session requires a password, rejects tampering and is revoked on logout',async()=>{
  const f=fixture();
  assert.equal((await f.call('settings')).status,401);
  assert.equal((await f.call(null,{action:'login',password:'wrong'})).status,401);
  await login(f);
  assert.ok((await f.call('session')).data.expiresAt>Date.now());
  assert.equal((await f.call(null,{action:'logout'})).status,200);
  assert.equal((await f.call('session')).status,401);
  f.setCookie('__Host-wac-admin=invalid.signature');
  assert.equal((await f.call('session')).status,401);
});
test('settings require the current revision and persist the validated values',async()=>{
  const f=fixture();await login(f);
  const initial=await f.call('settings');assert.equal(initial.data.revision,'none');
  const settings={...DEFAULT_SETTINGS,model:'test/model',defaultCredits:5};
  assert.equal((await f.call(null,{action:'settings',settings,revision:'none'})).status,200);
  assert.equal((await f.call('settings')).data.settings.model,'test/model');
  assert.equal((await f.call(null,{action:'settings',settings,revision:'none'})).status,409);
  assert.equal((await f.call(null,{action:'settings',settings:{...settings,defaultCredits:-1},revision:'none'})).status,400);
});
test('stale absolute credits cannot overwrite a debit and adjustments use the latest balance',async()=>{
  const f=fixture();await login(f);
  const revision=(await f.call('users')).data.users[0].credits.revision;
  await reserveManagedCredit(f.db,'u');
  assert.equal((await f.call(null,{action:'credits',uid:'u',remaining:8,revision})).status,409);
  assert.equal((await f.call(null,{action:'credits',uid:'u',delta:3})).status,200);
  assert.equal(f.docs.get('managedCredits/u').remaining,5);
  assert.equal((await f.call(null,{action:'credits',uid:'u',unlimited:true})).status,200);
  assert.equal(f.docs.get('managedCredits/u').remaining,5);
  assert.equal((await f.call(null,{action:'credits',uid:'u',unlimited:false})).status,200);
  assert.equal(f.docs.get('managedCredits/u').remaining,5);
  assert.equal((await f.call(null,{action:'credits',uid:'u',delta:-6})).status,400);
});
test('owner protection and audit warnings preserve completed mutations',async()=>{
  const f=fixture();await login(f);
  assert.equal((await f.call(null,{action:'deleteUser',uid:'owner',confirm:'admin@example.com'})).status,403);
  assert.equal((await f.call(null,{action:'updateUser',uid:'owner',changes:{disabled:true}})).status,403);
  assert.equal((await f.call(null,{action:'deleteUser',uid:'u',confirm:'wrong'})).status,400);
  f.failAudit(true);
  const result=await f.call(null,{action:'updateUser',uid:'u',changes:{disabled:true}});
  assert.equal(result.status,200);assert.ok(result.data.auditWarning);assert.equal(f.users.get('u').disabled,true);
  const deleted=await f.call(null,{action:'deleteUser',uid:'u',confirm:'u@example.com'});
  assert.equal(deleted.status,200);assert.equal(deleted.data.cleanup,true);assert.equal(f.users.has('u'),false);
});
