import {firebaseConfig} from '../client/auth-config.js';

// Google validates the bearer ID token against this project's account service.
// Never trust the caller's claimed UID, email, or emailVerified property.
export async function authenticate(request){
 if(!firebaseConfig?.apiKey||!firebaseConfig?.projectId)return {status:503,error:'Authentication not configured'};
 const header=request.headers.get('Authorization')||'';
 const match=header.match(/^Bearer ([A-Za-z0-9_.-]{20,8192})$/);
 if(!match)return {status:401,error:'Sign in required'};
 try{
  const res=await fetch('https://identitytoolkit.googleapis.com/v1/accounts:lookup?key='+encodeURIComponent(firebaseConfig.apiKey),{
   method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({idToken:match[1]}),signal:AbortSignal.timeout(8000)
  });
  if(!res.ok)return {status:res.status===400||res.status===401||res.status===403?401:503,error:res.status===400||res.status===401||res.status===403?'Invalid or expired sign-in':'Authentication service unavailable'};
  const data=await res.json(),account=data.users?.[0];
  if(!account||typeof account.localId!=='string'||!account.localId||account.disabled)return {status:401,error:'Invalid account'};
  return {status:200,uid:account.localId,email:typeof account.email==='string'?account.email:null,emailVerified:account.emailVerified===true};
 }catch{return {status:503,error:'Authentication service unavailable'}}
}
