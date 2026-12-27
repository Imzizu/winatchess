import {firebaseConfig} from '../client/auth-config.js';

const TOTAL=3;
const base=`https://firestore.googleapis.com/v1/projects/${encodeURIComponent(firebaseConfig.projectId)}/databases/(default)/documents/freeCredits/`;
const headers=token=>({Authorization:'Bearer '+token,'Content-Type':'application/json'});

export class CreditError extends Error {
 constructor(message,status=503){super(message);this.status=status}
}
async function readRecord(uid,token){
 let response;
 try{response=await fetch(base+encodeURIComponent(uid),{headers:headers(token),cache:'no-store',signal:AbortSignal.timeout(8000)})}
 catch{throw new CreditError('Could not check AI credits. Please try again.')}
 if(response.status===404)return {remaining:TOTAL,version:null};
 if(!response.ok)throw new CreditError('Could not check AI credits. Please sign in again or try later.',response.status===401?401:503);
 const doc=await response.json();
 const raw=doc.fields?.remaining?.integerValue;
 const remaining=typeof raw==='string'&&/^\d+$/.test(raw)?Number(raw):NaN;
 if(!Number.isInteger(remaining)||remaining<0||remaining>TOTAL||typeof doc.updateTime!=='string')throw new CreditError('The AI credit balance is unavailable.');
 return {remaining,version:doc.updateTime};
}
export async function getCredits(uid,token){return (await readRecord(uid,token)).remaining}

// Firestore preconditions make every debit atomic across function instances.
// Security rules permit an owner only to initialise at two or decrement by one;
// they cannot delete, refill, or modify another account's credit document.
export async function useCredit(uid,token){
 for(let attempt=0;attempt<8;attempt++){
  const current=await readRecord(uid,token);
  if(current.remaining===0)return {remaining:0,used:false};
  const precondition=current.version?'currentDocument.updateTime='+encodeURIComponent(current.version):'currentDocument.exists=false';
  let response;
  try{response=await fetch(base+encodeURIComponent(uid)+'?'+precondition,{
   method:'PATCH',headers:headers(token),body:JSON.stringify({fields:{remaining:{integerValue:String(current.remaining-1)}}}),signal:AbortSignal.timeout(8000)
  })}catch{throw new CreditError('Could not reserve an AI credit. Please check your balance before retrying.')}
  if(response.ok)return {remaining:current.remaining-1,used:true};
  let error={};try{error=await response.json()}catch{}
  if([409,412].includes(response.status)||['ALREADY_EXISTS','ABORTED','FAILED_PRECONDITION'].includes(error.error?.status))continue;
  throw new CreditError('Could not reserve an AI credit. Please try again.');
 }
 throw new CreditError('Your balance is being updated. Please try again shortly.',409);
}
