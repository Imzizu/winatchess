import {authenticate} from '../server/auth.mjs';
import {useCredit} from '../server/credits.mjs';
import {managedServices, reserveManagedCredit, settingsFrom} from '../server/managed-credits.mjs';
import {groundPosition,parseExplanation,COACH_PROMPT,PLAY_COACH_PROMPT,RESPONSE_SCHEMA} from '../server/coach-core.mjs';

const MAX_BODY=8192;
const reply=(data,status=200)=>Response.json(data,{status,headers:{'Cache-Control':'private, no-store','X-Content-Type-Options':'nosniff'}});

export async function POST(request){
 const identity=await authenticate(request);
 if(identity.status!==200)return reply({error:identity.status===401?'Sign in to use AI explanations.':'Could not verify your account. Please try again.',code:identity.status===401?'sign_in':'auth_error'},identity.status);
 if(!identity.emailVerified)return reply({error:'Verify your email to use your AI credits.',code:'email_unverified'},403);
 const origin=request.headers.get('Origin');
 if(request.headers.get('Sec-Fetch-Site')==='cross-site'||(origin&&origin!==new URL(request.url).origin))return reply({error:'Invalid request origin.'},403);
 if(!request.headers.get('Content-Type')?.toLowerCase().startsWith('application/json'))return reply({error:'Invalid explanation request.'},415);
 if(Number(request.headers.get('Content-Length'))>MAX_BODY)return reply({error:'Analysis payload is too large.'},413);
 if(!process.env.OPENROUTER_API_KEY)return reply({error:'AI explanations are not configured yet.'},503);
 let position;
 try{const input=await request.text();if(input.length>MAX_BODY)throw Error('Too large');position=groundPosition(JSON.parse(input))}
 catch{return reply({error:'This engine line is no longer valid. Choose Explain again.'},400)}
 let reservation;
 try{
  const services=managedServices();
  reservation=services
   ?await reserveManagedCredit(services.db,identity.uid)
   :{...await useCredit(identity.uid,request.headers.get('Authorization').slice(7)),settings:settingsFrom()};
 }
 catch(e){return reply({error:e.message||'Could not check AI credits.'},e.status||503)}
 if(!reservation.used)return reply({error:'You have no AI credits remaining.',code:'no_credits',remaining:0},402);
 const {remaining,unlimited=false,settings}=reservation;
 try{
  const provider=await fetch('https://openrouter.ai/api/v1/chat/completions',{
   method:'POST',signal:AbortSignal.timeout(40000),
   headers:{Authorization:'Bearer '+process.env.OPENROUTER_API_KEY,'Content-Type':'application/json','X-Title':'Win at Chess'},
   body:JSON.stringify({model:settings.model,reasoning:{effort:settings.thinking,exclude:true},max_tokens:420,temperature:0.2,stream:false,provider:{require_parameters:true},messages:[{role:'system',content:COACH_PROMPT+(position.playMode?'\n'+PLAY_COACH_PROMPT:'')+(settings.instructions?'\nAdditional coaching style guidance:\n'+settings.instructions:'')},{role:'user',content:JSON.stringify(position)}],response_format:{type:'json_schema',json_schema:{name:'move_explanation',strict:true,schema:RESPONSE_SCHEMA}}})
  });
  if(!provider.ok){
   const problem=provider.status===429?'The model is busy.':provider.status===402?'The AI service is out of provider credits.':'The AI service could not complete this explanation.';
   return reply({error:problem+(unlimited?'':' This request used one credit.'),remaining,unlimited,code:'provider_error'},provider.status===429?429:502);
  }
  const result=await provider.json(),output=parseExplanation(result?.choices?.[0]?.message?.content);
  return reply({version:1,move:{uci:position.selected.uci,san:position.selected.move,rank:position.selected.rank},depth:position.depth,bullets:output.bullets,remaining,unlimited});
 }catch{return reply({error:'The AI request did not finish.'+(unlimited?'':' This request used one credit.'),remaining,unlimited,code:'provider_error'},502)}
}

export function GET(){return reply({error:'Method not allowed'},405)}
