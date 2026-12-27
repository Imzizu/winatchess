import test from 'node:test';
import assert from 'node:assert/strict';
import {randomBytes,scryptSync} from 'node:crypto';
import {adminConfig, passwordMatches, checkOrigin} from '../server/admin-security.mjs';
import {balanceFrom, DEFAULT_SETTINGS, validateSettings, reserveManagedCredit} from '../server/managed-credits.mjs';
import {adminHandler} from '../server/admin-api.mjs';

test('password hashes and origins are checked',()=>{
  const salt=randomBytes(16), hash='scrypt$'+salt.toString('hex')+'$'+scryptSync('correct',salt,64).toString('hex');
  assert.equal(passwordMatches('correct',hash),true);
  assert.equal(passwordMatches('incorrect',hash),false);
  assert.equal(passwordMatches('correct','bad'),false);
  assert.doesNotThrow(()=>checkOrigin(new Request('https://winatchess.online/api/admin',{headers:{origin:'https://winatchess.online'}})));
  assert.throws(()=>checkOrigin(new Request('https://winatchess.online/api/admin',{headers:{origin:'https://evil.example'}})));
});
test('settings and legacy balances are validated',()=>{
  assert.deepEqual(validateSettings(DEFAULT_SETTINGS),DEFAULT_SETTINGS);
  assert.throws(()=>validateSettings({...DEFAULT_SETTINGS,model:'bad model'}));
  assert.throws(()=>validateSettings({...DEFAULT_SETTINGS,defaultCredits:-1}));
  assert.deepEqual(balanceFrom(undefined,{remaining:1},DEFAULT_SETTINGS),{remaining:1,unlimited:false,requests:2});
  assert.deepEqual(balanceFrom({remaining:9,unlimited:true,requests:4},null,DEFAULT_SETTINGS),{remaining:9,unlimited:true,requests:4});
});
function memoryDb(initial={}) {
  const docs=new Map(Object.entries(initial)); let chain=Promise.resolve();
  const ref=path=>({path});
  const snap=r=>({data:()=>docs.get(r.path),exists:docs.has(r.path)});
  return {docs,doc:ref,runTransaction(fn) {
    const operation=chain.then(()=>fn({
      getAll:async(...refs)=>refs.map(snap),
      set:(r,value,opts)=>docs.set(r.path,opts?.merge?{...docs.get(r.path),...value}:value)
    }));
    chain=operation.catch(()=>{}); return operation;
  }};
}
test('managed credits migrate legacy balances and enforce limits',async()=>{
  const db=memoryDb({'freeCredits/u':{remaining:1}});
  const results=await Promise.all([reserveManagedCredit(db,'u'),reserveManagedCredit(db,'u')]);
  assert.deepEqual(results.map(r=>r.used),[true,false]);
  assert.equal(db.docs.get('managedCredits/u').remaining,0);
  assert.equal(db.docs.get('adminStats/usage').requests,1);
});
test('unlimited access records usage without spending balance',async()=>{
  const db=memoryDb({'managedCredits/u':{remaining:0,unlimited:true,requests:0}});
  const result=await reserveManagedCredit(db,'u');
  assert.equal(result.used,true);assert.equal(result.remaining,0);assert.equal(result.requests,1);
});
test('admin mutations reject cross-origin requests before processing',async()=>{
  const response=await adminHandler(new Request('https://winatchess.online/api/admin',{
    method:'POST',headers:{origin:'https://evil.example','content-type':'application/json'},body:'{}'
  }));
  assert.equal(response.status,403);
});
