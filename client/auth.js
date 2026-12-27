import {firebaseConfig} from './auth-config.js';

// Keep the chess workspace independent of authentication and remote SDK loading.
const button=document.getElementById('authButton'), dialog=document.getElementById('modal');
const byId=id=>document.getElementById(id);
let sdk, auth, user=null, ready=false, unavailable=false, busy=false, mode='signin';
let verifiedSession=null, sessionEpoch=0, sessionError=false, verificationNotice='';
let creditBalance=null,creditTotal=3,creditUnlimited=false,creditError=false,creditEpoch=0;
const isAccountDialog=()=>dialog.open&&dialog.classList.contains('auth-dialog');
const googleMark='<svg width="19" height="19" viewBox="0 0 48 48" aria-hidden="true"><path fill="#4285F4" d="M43.6 24.5c0-1.4-.1-2.8-.4-4.1H24v7.8h10.9a9.3 9.3 0 0 1-4 6.1v5.1h6.6c3.9-3.6 6.1-8.8 6.1-14.9z"/><path fill="#34A853" d="M24 44c5.5 0 10.1-1.8 13.5-4.9l-6.6-5.1c-1.8 1.2-4.2 1.9-6.9 1.9-5.3 0-9.8-3.6-11.4-8.4H5.8v5.3A20 20 0 0 0 24 44z"/><path fill="#FBBC05" d="M12.6 27.5c-.4-1.2-.6-2.4-.6-3.5s.2-2.4.6-3.5v-5.3H5.8a20 20 0 0 0 0 17.6l6.8-5.3z"/><path fill="#EA4335" d="M24 12c3 0 5.7 1 7.8 3l5.8-5.8A19.3 19.3 0 0 0 24 4 20 20 0 0 0 5.8 15.2l6.8 5.3A12 12 0 0 1 24 12z"/></svg>';
const messages={
 'auth/invalid-email':'Enter a valid email address.',
 'auth/invalid-credential':'That email or password is incorrect.',
 'auth/wrong-password':'That email or password is incorrect.',
 'auth/user-not-found':'That email or password is incorrect.',
 'auth/email-already-in-use':'Unable to create this account. Try signing in or resetting your password.',
 'auth/weak-password':'Choose a stronger password (at least 8 characters).',
 'auth/popup-closed-by-user':'Sign-in was cancelled. Try again when you are ready.',
 'auth/popup-blocked':'Your browser blocked the Google sign-in window. Allow pop-ups and try again.',
 'auth/cancelled-popup-request':'Sign-in was cancelled. Please try again.',
 'auth/account-exists-with-different-credential':'Use the sign-in method already associated with this email.',
 'auth/network-request-failed':'Could not connect. Check your connection and try again.',
 'auth/too-many-requests':'Too many attempts. Please wait a little before trying again.',
 'auth/unauthorized-domain':'Sign-in is not yet authorised on this domain.',
 'auth/operation-not-allowed':'This sign-in method is not available yet.',
 'auth/user-disabled':'This account is disabled.'
};
function message(text,kind='error'){
 const el=byId('authMessage'); if(!el)return; el.textContent=text;el.dataset.kind=kind;
}
function initials(value){return (value||'?').trim().charAt(0).toUpperCase()||'?'}
function header(){
 const signed=!!user;
 button.dataset.signedIn=String(signed);button.querySelector('.auth-label').textContent=signed?'Account':'Sign in';
 button.querySelector('.auth-user-icon').hidden=signed;
 const initial=button.querySelector('.auth-initial');initial.hidden=!signed;initial.textContent=signed?initials(user.displayName||user.email):'';
 button.title=signed?'Your account':'Sign in';button.setAttribute('aria-label',button.title);
}
function setBusy(value){
 busy=value;
 if(isAccountDialog()){
  const body=byId('modalBody');body.setAttribute('aria-busy',String(value));body.querySelectorAll('button,input').forEach(e=>{e.disabled=value});
 }
}
async function run(action){
 if(busy||!auth)return;setBusy(true);message('');
 try{await action()}catch(e){message(messages[e?.code]||'Something went wrong. Please try again.')}
 finally{setBusy(false)}
}
async function refreshIdentity(u=user,force=false){
 const epoch=++sessionEpoch;verifiedSession=null;sessionError=false;
 if(!u)return;
 try{
  const token=await u.getIdToken(force);
  const response=await fetch('/api/session',{headers:{Authorization:'Bearer '+token},cache:'no-store'});
  if(!response.ok)throw new Error('Session verification failed');
  const info=await response.json();
  if(epoch!==sessionEpoch||auth.currentUser?.uid!==u.uid)return;
  if(info.uid!==u.uid)throw new Error('Account mismatch');
  verifiedSession=info;
  if(info.emailVerified)await refreshCredits(u);
 }catch{if(epoch===sessionEpoch)sessionError=true}
 if(epoch===sessionEpoch&&isAccountDialog()&&!busy)renderAccount();
}
function updateCreditDisplay(){
 const el=byId('accountCreditCount');
 if(el)el.textContent=!verifiedSession?.emailVerified?'Verify your email':creditError?'Unavailable':creditBalance===null?'Checking…':creditUnlimited?'Unlimited':creditBalance+' credits';
}
function setCredits(value,uid=user?.uid,unlimited=false,total=creditTotal){
 if(!user||user.uid!==uid||!Number.isInteger(value)||value<0||value>1000000)return;
 creditBalance=value;creditUnlimited=unlimited===true;creditTotal=total;creditError=false;updateCreditDisplay();
 window.dispatchEvent(new CustomEvent('winchess:credits',{detail:{remaining:value,unlimited:creditUnlimited}}));
}
async function refreshCredits(u=user){
 if(!u)return;const epoch=++creditEpoch;
 try{
  const token=await u.getIdToken();
  const response=await fetch('/api/credits',{headers:{Authorization:'Bearer '+token},cache:'no-store'});
  if(!response.ok)throw Error('Credit check failed');
  const info=await response.json();
  if(epoch===creditEpoch&&user?.uid===u.uid)setCredits(info.remaining,u.uid,info.unlimited,info.total);
 }catch{if(epoch===creditEpoch&&user?.uid===u.uid){creditError=true;updateCreditDisplay()}}
}
function openMarkup(title,html){window.modal(title,html,'auth-dialog');byId('modalBody').setAttribute('aria-busy',String(busy))}
function renderAccount(){
 if(!isAccountDialog()&&dialog.open)return;
 if(!user){renderForm('signin');return}
 const verified=!!verifiedSession?.emailVerified;
 const verifying=!verifiedSession&&!sessionError;
 openMarkup('Your account',`<div class="auth-stack"><div class="auth-account-row"><span class="auth-initial" id="accountInitial"></span><div class="auth-account-copy"><strong id="accountName"></strong><p id="accountEmail"></p></div></div><div class="auth-status" id="accountStatus" data-verified="${verified}"><i></i><span></span></div>${!verified&&!verifying&&!sessionError?'<div class="auth-verification"><p>Verify your email before using AI credits.</p><div class="pair"><button class="auth-link" id="authResend" type="button">Resend email</button><button class="auth-link" id="authCheck" type="button">I’ve verified</button></div></div>':''}${sessionError?'<button type="button" class="action outline auth-secondary" id="authCheck">Retry account verification</button>':''}<p class="auth-message" id="authMessage" role="status" aria-live="polite"></p><button class="action outline auth-secondary" type="button" id="authSignOut">Sign out</button></div>`);
 byId('accountInitial').textContent=initials(user.displayName||user.email);
 byId('accountName').textContent=user.displayName||'Win at Chess player';
 byId('accountEmail').textContent=user.email||'Signed in';
 byId('accountStatus').querySelector('span').textContent=verified?'Email verified':verifying?'Checking your account…':sessionError?'Could not verify your session':'Email not verified';
 const card=document.createElement('div');card.className='auth-credit';
 card.innerHTML='<div><strong>AI credits</strong><span id="accountCreditCount"></span></div><p>One credit per request, including requests that fail after starting.</p>';
 byId('accountStatus').insertAdjacentElement('afterend',card);updateCreditDisplay();
 if(verificationNotice)message(verificationNotice,'success');
 byId('authResend')?.addEventListener('click',()=>run(async()=>{await sdk.sendEmailVerification(user,{url:location.origin+'/'});verificationNotice='Verification email sent. Check your inbox.';message(verificationNotice,'success')}));
 byId('authCheck')?.addEventListener('click',()=>run(async()=>{await sdk.reload(user);await refreshIdentity(user,true);verificationNotice='';renderAccount()}));
 byId('authSignOut').onclick=()=>run(async()=>{await sdk.signOut(auth);verificationNotice='';if(isAccountDialog())renderForm('signin')});
}
function renderForm(next=mode,preserveEmail=''){
 mode=next;
 if(user){renderAccount();return}
 if(!ready){openMarkup('Sign in','<div class="auth-wait"><i></i>Connecting securely…</div>');return}
 if(unavailable){openMarkup('Sign in','<div class="auth-stack"><p class="auth-intro">Sign-in is temporarily unavailable. Your chessboard and analysis still work.</p><button id="authRetry" class="action gold auth-submit">Retry</button></div>');byId('authRetry').onclick=()=>{ready=false;unavailable=false;renderForm();initialize()};return}
 const create=mode==='signup',reset=mode==='reset';
 openMarkup(reset?'Reset password':create?'Create your account':'Sign in',`<div class="auth-stack">${reset?'<p class="auth-intro">Enter your email and we’ll send you a link to reset your password.</p>':`<button id="authGoogle" type="button" class="auth-provider">${googleMark}Continue with Google</button><div class="auth-or">or continue with email</div>`}<form id="authForm" class="auth-form"><label class="auth-field">Email<input id="authEmail" type="email" autocomplete="email" placeholder="you@example.com" required maxlength="254"></label>${reset?'':`<label class="auth-field">Password<input id="authPassword" type="password" autocomplete="${create?'new-password':'current-password'}" placeholder="${create?'At least 8 characters':'Enter password'}" ${create?'minlength="8"':''} required maxlength="128"></label>`}${!reset&&!create?'<button id="authForgot" class="auth-link auth-forgot" type="button">Forgot password?</button>':''}<p id="authMessage" class="auth-message" role="status" aria-live="polite"></p><button class="action gold auth-submit" id="authSubmit" type="submit">${reset?'Send reset link':create?'Create account':'Sign in'}</button></form><div class="auth-switch">${reset?'Remember your password?':create?'Already have an account?':'New to Win at Chess?'} <button class="auth-link" type="button" id="authSwitch">${!reset&&!create?'Create account':'Sign in'}</button></div></div>`);
 byId('authEmail').value=preserveEmail;
 byId('authSwitch').onclick=()=>renderForm(mode==='signin'?'signup':'signin',byId('authEmail').value);
 byId('authForgot')?.addEventListener('click',()=>renderForm('reset',byId('authEmail').value));
 byId('authGoogle')?.addEventListener('click',()=>run(async()=>{
  const provider=new sdk.GoogleAuthProvider();provider.setCustomParameters({prompt:'select_account'});
  await sdk.signInWithPopup(auth,provider);await refreshIdentity(auth.currentUser,true);if(isAccountDialog())renderAccount();
 }));
 byId('authForm').onsubmit=e=>{
  e.preventDefault();const email=byId('authEmail').value.trim(),password=byId('authPassword')?.value;
  run(async()=>{
   if(reset){
    try{await sdk.sendPasswordResetEmail(auth,email,{url:location.origin+'/'})}catch(e){if(e?.code!=='auth/user-not-found')throw e}
    message('If an account exists, a reset link has been sent.','success');return;
   }
   if(create){
    const credential=await sdk.createUserWithEmailAndPassword(auth,email,password);
    try{await sdk.sendEmailVerification(credential.user,{url:location.origin+'/'});verificationNotice='Verification email sent. Check your inbox.'}catch{verificationNotice=''}
   }else await sdk.signInWithEmailAndPassword(auth,email,password);
   await refreshIdentity(auth.currentUser,true);if(isAccountDialog())renderAccount();
  });
 };
}
button.onclick=()=>{verificationNotice='';if(user)renderAccount();else renderForm('signin')};
window.WinAuth={
 userId:()=>user?.uid||null,
 balance:()=>creditBalance,
 unlimited:()=>creditUnlimited,
 token:async()=>{if(!user){const e=Error('Sign in to use AI explanations.');e.code='sign_in';throw e}return user.getIdToken()},
 open:()=>button.click(),
 setCredits,
 refreshCredits
};
async function initialize(){
 if(!firebaseConfig){ready=true;unavailable=true;if(isAccountDialog())renderForm();return}
 try{
  const [app,authSdk]=await Promise.all([import('https://www.gstatic.com/firebasejs/13.5.1/firebase-app.js'),import('https://www.gstatic.com/firebasejs/13.5.1/firebase-auth.js')]);
  sdk=authSdk;auth=sdk.getAuth(app.getApps().length?app.getApp():app.initializeApp(firebaseConfig));
  sdk.onAuthStateChanged(auth,u=>{
   const previousUid=user?.uid||null;user=u;ready=true;header();
   if(previousUid!==(u?.uid||null)){creditBalance=null;creditUnlimited=false;creditTotal=3;creditError=false;creditEpoch++;window.dispatchEvent(new CustomEvent('winchess:authchange'))}
   if(!u){verifiedSession=null;sessionError=false;sessionEpoch++}
   else if(!busy)refreshIdentity(u);
   if(isAccountDialog()&&!busy){if(user)renderAccount();else renderForm('signin')}
  },()=>{ready=true;unavailable=true;if(isAccountDialog())renderForm()});
 }catch{ready=true;unavailable=true;if(isAccountDialog())renderForm()}
}
initialize();
