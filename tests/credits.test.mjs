import test from 'node:test';
import assert from 'node:assert/strict';
import {POST} from '../api/explain.js';
import {GET as getBalance} from '../api/credits.js';

const token='a'.repeat(40),uid='test-owner';
const payload={fen:'rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq - 0 1',depth:16,selected:0,lines:[{pv:['e2e4','e7e5'],cp:25,mate:0}]};
const request=(body=payload,credential=token)=>new Request('https://winatchess.online/api/explain',{method:'POST',headers:{'Content-Type':'application/json',Origin:'https://winatchess.online',...(credential?{Authorization:'Bearer '+credential}:{})},body:JSON.stringify(body)});

function fakeServices({verified=true,failModel=false}={}){
 let record=null,version=0,modelCalls=0;
 const fetch=async(url,options={})=>{
  url=String(url);
  if(url.includes('identitytoolkit.googleapis.com'))return Response.json({users:[{localId:uid,emailVerified:verified}]});
  if(url.includes('firestore.googleapis.com')){
   if(!options.method){
    if(record===null)return Response.json({error:{status:'NOT_FOUND'}},{status:404});
    return Response.json({fields:{remaining:{integerValue:String(record)}},updateTime:'version-'+version});
   }
   const u=new URL(url),expected=u.searchParams.get('currentDocument.updateTime'),exists=u.searchParams.get('currentDocument.exists');
   if((exists==='false'&&record!==null)||(expected!==null&&expected!=='version-'+version))return Response.json({error:{status:'FAILED_PRECONDITION'}},{status:409});
   record=Number(JSON.parse(options.body).fields.remaining.integerValue);version++;
   return Response.json({fields:{remaining:{integerValue:String(record)}},updateTime:'version-'+version});
  }
  if(url.includes('openrouter.ai')){
   modelCalls++;
   if(failModel)return Response.json({error:'unavailable'},{status:503});
   return Response.json({choices:[{message:{content:JSON.stringify({bullets:[{text:'Controls the centre.'},{text:'Develops the position.'}]})}}]});
  }
  throw Error('Unexpected service URL');
 };
 return {fetch,get remaining(){return record===null?3:record},get modelCalls(){return modelCalls}};
}

test('three credits are atomic across simultaneous explanation requests',async()=>{
 const oldFetch=globalThis.fetch,oldKey=process.env.OPENROUTER_API_KEY;
 const fake=fakeServices();globalThis.fetch=fake.fetch;process.env.OPENROUTER_API_KEY='test';
 try{
  const before=await getBalance(new Request('https://winatchess.online/api/credits',{headers:{Authorization:'Bearer '+token}}));
  assert.deepEqual(await before.json(),{remaining:3,total:3});
  const responses=await Promise.all([POST(request()),POST(request()),POST(request()),POST(request())]);
  assert.deepEqual(responses.map(r=>r.status).sort(),[200,200,200,402]);
  assert.equal(fake.remaining,0);assert.equal(fake.modelCalls,3);
  const denied=responses.find(r=>r.status===402);assert.equal((await denied.json()).remaining,0);
 }finally{globalThis.fetch=oldFetch;if(oldKey===undefined)delete process.env.OPENROUTER_API_KEY;else process.env.OPENROUTER_API_KEY=oldKey}
});

test('unauthenticated, unverified and invalid requests do not use a credit',async()=>{
 const oldFetch=globalThis.fetch,oldKey=process.env.OPENROUTER_API_KEY;
 const fake=fakeServices({verified:false});globalThis.fetch=fake.fetch;process.env.OPENROUTER_API_KEY='test';
 try{
  assert.equal((await POST(request(payload,null))).status,401);
  assert.equal((await POST(request())).status,403);
  assert.equal(fake.remaining,3);assert.equal(fake.modelCalls,0);
  const verified=fakeServices();globalThis.fetch=verified.fetch;
  assert.equal((await POST(request({invalid:true}))).status,400);
  assert.equal(verified.remaining,3);assert.equal(verified.modelCalls,0);
 }finally{globalThis.fetch=oldFetch;if(oldKey===undefined)delete process.env.OPENROUTER_API_KEY;else process.env.OPENROUTER_API_KEY=oldKey}
});

test('provider failures report the credit used and resulting balance',async()=>{
 const oldFetch=globalThis.fetch,oldKey=process.env.OPENROUTER_API_KEY;
 const fake=fakeServices({failModel:true});globalThis.fetch=fake.fetch;process.env.OPENROUTER_API_KEY='test';
 try{
  const response=await POST(request());const data=await response.json();
  assert.equal(response.status,502);assert.equal(data.remaining,2);assert.match(data.error,/used one credit/);assert.equal(fake.modelCalls,1);
 }finally{globalThis.fetch=oldFetch;if(oldKey===undefined)delete process.env.OPENROUTER_API_KEY;else process.env.OPENROUTER_API_KEY=oldKey}
});
