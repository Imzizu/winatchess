import {authenticate} from '../server/auth.mjs';
import {getCredits} from '../server/credits.mjs';
import {managedServices, managedBalance} from '../server/managed-credits.mjs';
const reply=(body,status=200)=>Response.json(body,{status,headers:{'Cache-Control':'private, no-store','X-Content-Type-Options':'nosniff'}});
export async function GET(request){
 const identity=await authenticate(request);
 if(identity.status!==200)return reply({error:identity.error},identity.status);
 if(!identity.emailVerified)return reply({error:'Verify your email to use AI credits.',code:'email_unverified'},403);
 const token=request.headers.get('Authorization').slice(7);
 try{
  const services=managedServices();
  if(services){const {remaining,unlimited,total}=await managedBalance(services.db,identity.uid);return reply({remaining,unlimited,total})}
  return reply({remaining:await getCredits(identity.uid,token),total:3})
 }
 catch(e){return reply({error:e.message||'Unable to check credits.'},e.status||503)}
}
