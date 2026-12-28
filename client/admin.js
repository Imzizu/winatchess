import {firebaseConfig} from './auth-config.js';
const $=id=>document.getElementById(id);
const state={user:null,view:'overview',epoch:0,busy:false,expires:0,settings:null,settingsRevision:null,settingsDirty:false,
  users:[],query:'',pages:[null],next:null,selected:null,detailDirty:false,detailStale:false,activity:[],activityNext:null};
let sdk,auth,expiryTimer,warningTimer,confirmResolve,lockPending=false;
const lockedKey='wac-admin-locked';
function rememberLock(value){try{if(value)sessionStorage.setItem(lockedKey,'1');else sessionStorage.removeItem(lockedKey)}catch{}}
function isLocked(){try{return sessionStorage.getItem(lockedKey)==='1'}catch{return false}}
const views=['overview','accounts','settings','activity'];
const currentRoute=()=>views.includes(location.hash.slice(1))?location.hash.slice(1):'overview';
const fields=['model','thinking','defaultCredits','instructions'];
const names={credits:'Credits updated',updateUser:'Account updated',deleteUser:'Account deleted',settings:'AI settings updated'};
const icon=name=>{const svg=document.createElementNS('http://www.w3.org/2000/svg','svg');svg.setAttribute('class','icon');svg.setAttribute('aria-hidden','true');const use=document.createElementNS(svg.namespaceURI,'use');use.setAttribute('href','#i-'+name);svg.append(use);return svg};
const el=(tag,text,cls)=>{const node=document.createElement(tag);if(text!==undefined)node.textContent=text;if(cls)node.className=cls;return node};
function msg(id,text='',kind=''){const node=$(id);node.textContent=text;node.dataset.kind=kind;node.hidden=!text}
function notify(text,kind='success'){msg('notice',text,kind)}
function date(value){if(!value)return '—';const d=new Date(value);return Number.isNaN(d.getTime())?'—':new Intl.DateTimeFormat(undefined,{dateStyle:'medium',timeStyle:'short'}).format(d)}
function labelCredit(c){return c.unlimited?'Unlimited':c.remaining+' credits'}
async function api(view,data={},post=false){
 const user=state.user,epoch=state.epoch;if(!user)throw Error('Sign in to continue.');
 const token=await user.getIdToken();const params=new URLSearchParams({view});
 for(const key of ['query','page','model'])if(data[key])params.set(key,data[key]);
 const response=await fetch('/api/admin'+(post?'':'?'+params),{method:post?'POST':'GET',credentials:'same-origin',cache:'no-store',signal:AbortSignal.timeout(15000),
 headers:{Authorization:'Bearer '+token,...(post?{'Content-Type':'application/json'}:{})},...(post?{body:JSON.stringify({action:view,...data})}:{})});
 const body=await response.json().catch(()=>({error:'The admin service is unavailable.'}));
 if(epoch!==state.epoch)throw Object.assign(Error('Session changed.'),{code:'stale'});
 if(!response.ok)throw Object.assign(Error(body.error||'Request failed.'),{code:body.code,status:response.status});
 return body;
}
function clearDashboard(){
 state.epoch++;clearTimeout(expiryTimer);clearTimeout(warningTimer);state.expires=0;state.settings=null;state.settingsRevision=null;state.settingsDirty=false;
 state.users=[];state.query='';state.pages=[null];state.next=null;state.selected=null;state.detailDirty=false;state.detailStale=false;state.activity=[];state.activityNext=null;
 if($('detail').open)$('detail').close();
 if($('confirmDialog').open)$('confirmDialog').close();
 if(confirmResolve){confirmResolve(false);confirmResolve=null}
 for(const id of ['users','recentActivity','activityList','adminEmail','detailTitle','detailMeta','requests','accountStatus','modelMetric','modelThinking','creditMetric','usageMetric','pageLabel','charCount','settingsDirty'])$(id).replaceChildren();
 $('adminEmail').removeAttribute('title');delete $('settingsDirty').dataset.dirty;
 for(const id of [...fields,'search','editName','editEmail','balance','adjustAmount','confirmValue'])$(id).value='';
 $('expiryWarning').hidden=true;$('showPassword').checked=false;$('adminPassword').type='password';
 $('unlimited').checked=false;$('settingsForm').hidden=true;msg('detailMessage');msg('notice');msg('settingsState');msg('modelCheckState');
 $('dashboard').hidden=true;$('gate').hidden=false;$('adminPassword').value='';
}
function gate(text='',kind=''){
 clearDashboard();$('signIn').hidden=!!state.user;$('passwordForm').hidden=!state.user;
 $('signedEmail').textContent=state.user?.email||'';$('gateIntro').textContent=state.user?'Enter your admin password to unlock the dashboard.':'Sign in with your administrator account to continue.';
 msg('gateMessage',text,kind);
}
function handleError(e,where){
 if(e.code==='stale')return;
 if(['identity','session','access'].includes(e.code)){gate(e.message,'error');return}
 const authErrors={'auth/invalid-credential':'Email or password is incorrect.','auth/wrong-password':'Email or password is incorrect.',
 'auth/popup-closed-by-user':'Google sign-in was cancelled.','auth/popup-blocked':'Your browser blocked the sign-in window.',
 'auth/network-request-failed':'Sign-in could not connect. Check your connection and retry.'};
 msg(where,authErrors[e.code]||(['TimeoutError','AbortError'].includes(e.name)?'The request timed out. Try again.':e.message)||'Something went wrong.','error');
}
async function run(fn,where='notice'){
 if(state.busy)return;state.busy=true;document.body.setAttribute('aria-busy','true');
 const controls=[...document.querySelectorAll('button')].filter(b=>b.id!=='logout'&&!b.closest('#confirmDialog'));const previous=controls.map(b=>b.disabled);
 controls.forEach(b=>b.disabled=true);
 try{await fn()}catch(e){handleError(e,where)}
 finally{state.busy=false;document.body.removeAttribute('aria-busy');controls.forEach((b,i)=>{if(b.isConnected)b.disabled=previous[i]});updateControls()}
}
function updateControls(){
 $('previous').disabled=state.busy||state.pages.length<=1;$('next').disabled=state.busy||!state.next;
 $('moreActivity').hidden=!state.activityNext;
 $('discardSettings').disabled=!state.settingsDirty;
 $('settingsDirty').textContent=state.settingsDirty?'Unsaved changes':'Saved';
 $('settingsDirty').dataset.dirty=String(state.settingsDirty);
 $('charCount').textContent=$('instructions').value.length+' / 3000 characters';
}
function setExpiry(exp){
 state.expires=exp;clearTimeout(expiryTimer);clearTimeout(warningTimer);$('expiryWarning').hidden=true;
 if(Number.isFinite(exp)){
  expiryTimer=setTimeout(()=>gate('Your admin session expired. Unlock again to continue.','error'),Math.max(0,exp-Date.now()));
  warningTimer=setTimeout(()=>{$('expiryWarning').hidden=false},Math.max(0,exp-Date.now()-120000));
 }
}
async function unlock(){
 const session=await api('session');rememberLock(false);setExpiry(session.expiresAt);
 $('gate').hidden=true;$('dashboard').hidden=false;$('adminEmail').textContent=session.email;$('adminEmail').title=session.email;
 const view=currentRoute();state.view=view;showView(view);
 if(view==='overview')await loadOverview();if(view==='accounts')await loadUsers();
 if(view==='settings')await loadSettings();if(view==='activity')await loadActivity(true);
}
function showView(view){
 state.view=view;
 for(const name of ['overview','accounts','settings','activity'])$(name+'Panel').hidden=name!==view;
 document.querySelectorAll('[data-view]').forEach(b=>{if(b.dataset.view===view)b.setAttribute('aria-current','page');else b.removeAttribute('aria-current')});
 msg('notice');
}
async function navigate(view,fromHistory=false){
 if(!views.includes(view)||view===state.view)return;
 if(state.busy){if(fromHistory)history.replaceState(null,'','#'+state.view);return}
 if(state.view==='settings'&&state.settingsDirty&&!await confirmAction('Discard unsaved settings?','Your changes have not been saved.','Discard')){
  if(fromHistory)history.replaceState(null,'','#'+state.view);return;
 }
 if(state.view==='settings'&&state.settingsDirty){fillSettings(state.settings,state.settingsRevision)}
 if(!fromHistory)history.pushState(null,'','#'+view);
 showView(view);
 await run(async()=>{if(view==='overview')await loadOverview();if(view==='accounts')await loadUsers();if(view==='settings'&&!state.settings)await loadSettings();if(view==='activity')await loadActivity(true)},view==='settings'?'settingsState':'notice');
}
function activityRows(container,items){
 container.replaceChildren();if(!items.length){container.append(el('p','No recorded activity yet.','empty'));return}
 for(const item of items){
  const row=el('div',undefined,'activity-row'),copy=el('div',undefined,'activity-copy');
  copy.append(el('strong',names[item.action]||item.action||'Admin action'));
  const meta=el('div',undefined,'activity-meta');
  if(item.target)meta.append(el('small','Account · '+item.target));
  if(item.actor)meta.append(el('small',item.actor===state.user?.uid?'You':'Admin · '+item.actor.slice(0,10)));
  const s=item.summary;
  if(s?.model)meta.append(el('small',s.model+' · '+s.thinking));
  if(Number.isInteger(s?.balance))meta.append(el('small',s.previousBalance+' → '+s.balance+' credits'+(s.previousUnlimited!==s.unlimited?' · '+(s.unlimited?'Unlimited':'Limited'):'')));
  if(typeof s?.disabled==='boolean')meta.append(el('small',s.disabled?'Disabled':'Enabled'));
  if(s?.profileChanged)meta.append(el('small','Profile details changed'));
  if(meta.childElementCount)copy.append(meta);
  if(['credits','updateUser'].includes(item.action)&&item.target){
   const open=el('button','View account','quiet activity-open');open.type='button';
   open.onclick=async()=>{let user;await run(async()=>{const r=await api('users',{query:item.target});user=r.users[0];if(!user)notify('This account no longer exists.','error')});if(user)openDetail(user)};
   copy.append(open);
  }
  const time=el('time',date(item.at));if(Number.isFinite(item.at))time.dateTime=new Date(item.at).toISOString();row.append(copy,time);container.append(row);
 }
}
async function loadOverview(){
 const epoch=state.epoch;$('modelThinking').textContent='';
 $('modelMetric').textContent='Loading…';$('creditMetric').textContent='—';$('usageMetric').textContent='—';
 $('recentActivity').replaceChildren(el('p','Loading activity…','empty'));
 const results=await Promise.allSettled([api('settings'),api('activity')]);
 if(epoch!==state.epoch)return;
 const authFailure=results.find(r=>r.status==='rejected'&&['identity','session','access'].includes(r.reason.code));
 if(authFailure){handleError(authFailure.reason,'notice');return}
 if(results[0].status==='fulfilled'){
  const r=results[0].value;$('modelMetric').textContent=r.settings.model;$('modelThinking').textContent='Thinking: '+r.settings.thinking;
  $('creditMetric').textContent=r.settings.defaultCredits.toLocaleString();$('usageMetric').textContent=r.requests.toLocaleString();
 }else{$('modelMetric').textContent='Unavailable';handleError(results[0].reason,'notice')}
 if(results[1].status==='fulfilled')activityRows($('recentActivity'),results[1].value.events.slice(0,5));
 else{$('recentActivity').replaceChildren(el('p','Activity could not be loaded. Open Activity to retry.','empty'));if(['identity','session','access'].includes(results[1].reason.code))handleError(results[1].reason,'notice')}
}
function renderUsers(){
 const body=$('users');body.replaceChildren();
 const filter=$('filter').value;
 const users=state.users.filter(u=>filter==='all'||(filter==='active'&&!u.disabled)||(filter==='disabled'&&u.disabled)||
  (filter==='verified'&&u.emailVerified)||(filter==='unverified'&&!u.emailVerified)||(filter==='unlimited'&&u.credits.unlimited)||
  (filter==='limited'&&!u.credits.unlimited)||(filter==='low'&&!u.credits.unlimited&&u.credits.remaining>0&&u.credits.remaining<=3)||
  (filter==='zero'&&!u.credits.unlimited&&u.credits.remaining===0));
 const sort=$('sort').value;
 if(sort==='name')users.sort((a,b)=>(a.displayName||a.email||a.uid).localeCompare(b.displayName||b.email||b.uid));
 if(sort==='created'||sort==='lastSignIn')users.sort((a,b)=>(Date.parse(b[sort])||0)-(Date.parse(a[sort])||0));
 if(sort==='credits')users.sort((a,b)=>Number(a.credits.unlimited)-Number(b.credits.unlimited)||a.credits.remaining-b.credits.remaining);
 for(const u of users){
  const tr=el('tr'),account=el('td',undefined,'row-account');account.append(el('strong',u.displayName||u.email||u.uid),el('small',u.email||u.uid));
  const status=el('td');status.append(el('span',u.disabled?'Disabled':'Active','status '+(u.disabled?'disabled':'active')),el('small',u.emailVerified?'Verified':'Unverified'));
  const credits=el('td',labelCredit(u.credits),'credit-number'),last=el('td',date(u.lastSignIn)),action=el('td');
  const open=el('button','Details','quiet');open.type='button';open.setAttribute('aria-label','Details for '+(u.email||u.uid));open.onclick=()=>openDetail(u);action.append(open);
  tr.append(account,status,credits,last,action);body.append(tr);
 }
 $('usersState').textContent=users.length?'':filter!=='all'?'No accounts match this page filter.':'No matching accounts.';
 $('pageLabel').textContent='Page '+state.pages.length+' · '+users.length+' shown';
 updateControls();
}
async function loadUsers(proposal={query:state.query,pages:state.pages}){
 $('usersState').textContent='Loading accounts…';
 try{
  const r=await api('users',{query:proposal.query,page:proposal.pages.at(-1)});
  state.query=proposal.query;state.pages=proposal.pages;state.users=r.users;state.next=r.nextPage;renderUsers();
 }catch(e){$('usersState').textContent='Could not load accounts. Use Refresh to retry.';throw e}
}
function openDetail(u){
 if(state.busy)return;state.selected=u;state.detailDirty=false;state.detailStale=false;msg('detailMessage');
 $('detailTitle').textContent=u.displayName||u.email||u.uid;
 $('detailMeta').textContent=[u.email,u.emailVerified?'Email verified':'Email unverified',u.providers.join(', '),'Created '+date(u.created),'Last sign-in '+date(u.lastSignIn),'ID '+u.uid].filter(Boolean).join(' · ');
 $('editName').value=u.displayName;$('editEmail').value=u.email;$('balance').value=u.credits.remaining;$('unlimited').checked=u.credits.unlimited;
 $('adjustAmount').value='';
 $('requests').textContent=u.credits.requests+' recorded AI requests';
 const owner=u.uid===state.user.uid;
 $('accountStatus').textContent=owner?'Administrator account. Profile and deletion are protected.':u.disabled?'This account is disabled.':'This account is active.';
 $('accountEdit').querySelector('button').disabled=owner;$('toggleAccount').disabled=owner;$('deleteAccount').disabled=owner;
 $('toggleAccount').textContent=u.disabled?'Enable account':'Disable account';
 $('detail').showModal();
}
function detailSnapshot(){return JSON.stringify([$('editName').value,$('editEmail').value,$('balance').value,$('unlimited').checked,$('adjustAmount').value])}
let detailBaseline='';
function markDetail(){state.detailDirty=detailSnapshot()!==detailBaseline}
function confirmAction(title,text,accept='Confirm',typed=''){
 return new Promise(resolve=>{
  confirmResolve=resolve;$('confirmTitle').textContent=title;$('confirmText').textContent=text;$('acceptConfirm').textContent=accept;
  $('confirmLabel').hidden=!typed;$('confirmValue').required=!!typed;$('confirmValue').value='';$('acceptConfirm').disabled=!!typed;
  $('confirmForm').onsubmit=e=>{e.preventDefault();if(typed&&$('confirmValue').value!==typed)return;finish(true)};
  $('confirmValue').oninput=()=>{$('acceptConfirm').disabled=!!typed&&$('confirmValue').value!==typed};
  $('cancelConfirm').onclick=()=>finish(false);
  function finish(result){if(!confirmResolve)return;const cb=confirmResolve;confirmResolve=null;$('confirmDialog').close();cb(result)}
  $('confirmDialog').oncancel=e=>{e.preventDefault();finish(false)};$('confirmDialog').showModal();
 });
}
async function closeDetail(){
 if(state.busy)return;
 if(state.detailDirty&&!await confirmAction('Discard account changes?','Your unsaved changes will be lost.','Discard'))return;
 $('detail').close();state.selected=null;state.detailDirty=false;
}
function setDetailBaseline(){detailBaseline=detailSnapshot();state.detailDirty=false}
const originalOpen=openDetail;
openDetail=function(u){originalOpen(u);if($('detail').open)setDetailBaseline()};
async function refreshSelected(uid){
 const r=await api('users',{query:uid});if(!r.users.length){$('detail').close();state.selected=null;return}
 const u=r.users[0];state.selected=u;state.detailStale=false;$('detailTitle').textContent=u.displayName||u.email||u.uid;
 $('editName').value=u.displayName;$('editEmail').value=u.email;$('balance').value=u.credits.remaining;$('unlimited').checked=u.credits.unlimited;$('adjustAmount').value='';
 $('requests').textContent=u.credits.requests+' recorded AI requests';
 $('accountStatus').textContent=u.disabled?'This account is disabled.':'This account is active.';$('toggleAccount').textContent=u.disabled?'Enable account':'Disable account';
 $('detailMeta').textContent=[u.email,u.emailVerified?'Email verified':'Email unverified',u.providers.join(', '),'Created '+date(u.created),'Last sign-in '+date(u.lastSignIn),'ID '+u.uid].filter(Boolean).join(' · ');
 const index=state.users.findIndex(item=>item.uid===uid);if(index>=0)state.users[index]=u;
 renderUsers();setDetailBaseline();
}
async function afterAccountSave(uid,message,warning){
 state.detailStale=true;state.detailDirty=false;
 try{await refreshSelected(uid);msg('detailMessage',warning?message+' '+warning:message,warning?'error':'success')}
 catch(e){if(['identity','session','access','stale'].includes(e.code))throw e;
  msg('detailMessage',message+' Reload the account before making another change.','error')}
}
function canEditDetail(){
 if(!state.selected)return false;
 if(state.detailStale){msg('detailMessage','Reload the account before making another change.','error');return false}
 return true;
}
function fillSettings(settings,revision){
 state.settings=settings;state.settingsRevision=revision;state.settingsDirty=false;
 $('model').value=settings.model;$('thinking').value=settings.thinking;$('defaultCredits').value=settings.defaultCredits;$('instructions').value=settings.instructions;
 $('settingsForm').hidden=false;updateControls();
}
function readSettings(){return {model:$('model').value.trim(),thinking:$('thinking').value,defaultCredits:Number($('defaultCredits').value),instructions:$('instructions').value}}
function markSettings(){state.settingsDirty=JSON.stringify(readSettings())!==JSON.stringify(state.settings);updateControls()}
async function loadSettings(){
 msg('settingsState','Loading settings…');try{const r=await api('settings');fillSettings(r.settings,r.revision);msg('settingsState')}catch(e){msg('settingsState','Could not load settings. Reopen this section to retry.','error');throw e}
}
async function loadActivity(reset){
 const r=await api('activity',reset?{}:{page:state.activityNext});
 state.activity=reset?r.events:[...state.activity,...r.events];state.activityNext=r.nextPage;activityRows($('activityList'),state.activity);updateControls();
}
document.querySelectorAll('[data-view],[data-go]').forEach(b=>b.onclick=()=>navigate(b.dataset.view||b.dataset.go));
window.addEventListener('hashchange',()=>{if(!$('dashboard').hidden)navigate(currentRoute(),true)});
$('showPassword').onchange=()=>{$('adminPassword').type=$('showPassword').checked?'text':'password'};
$('google').onclick=()=>run(async()=>{const provider=new sdk.GoogleAuthProvider();provider.setCustomParameters({prompt:'select_account'});await sdk.signInWithPopup(auth,provider)},'gateMessage');
$('emailForm').onsubmit=e=>{e.preventDefault();run(async()=>{await sdk.signInWithEmailAndPassword(auth,$('email').value.trim(),$('accountPassword').value);$('accountPassword').value=''},'gateMessage')};
$('switchAccount').onclick=()=>run(()=>sdk.signOut(auth),'gateMessage');
$('passwordForm').onsubmit=e=>{e.preventDefault();if(lockPending||state.busy)return;run(async()=>{msg('gateMessage','Unlocking dashboard.');await api('login',{password:$('adminPassword').value},true);$('adminPassword').value='';msg('gateMessage');await unlock()},'gateMessage')};
$('logout').onclick=async()=>{
 if(state.settingsDirty&&!await confirmAction('Lock dashboard?','Unsaved settings will be discarded.','Lock'))return;
 if(lockPending)return;
 const user=state.user;lockPending=true;rememberLock(true);gate('Dashboard locked. Ending the server session.','success');
 try{
  const token=await user.getIdToken();
  const response=await fetch('/api/admin',{method:'POST',credentials:'same-origin',signal:AbortSignal.timeout(10000),
   headers:{Authorization:'Bearer '+token,'Content-Type':'application/json'},body:JSON.stringify({action:'logout'})});
  if(!response.ok)throw Error();
  if(!$('gate').hidden)msg('gateMessage','Dashboard locked.','success');
 }catch{if(!$('gate').hidden)msg('gateMessage','Dashboard locked on this device. Server sign-out could not be confirmed.','error')}
 finally{lockPending=false}
};
$('searchForm').onsubmit=e=>{e.preventDefault();run(()=>loadUsers({query:$('search').value.trim(),pages:[null]}))};
$('clearSearch').onclick=()=>run(async()=>{$('search').value='';$('filter').value='all';$('sort').value='default';await loadUsers({query:'',pages:[null]})});
$('filter').onchange=renderUsers;
$('sort').onchange=renderUsers;
$('refreshUsers').onclick=()=>run(()=>loadUsers());
$('refreshOverview').onclick=()=>run(loadOverview);
$('next').onclick=()=>{if(state.next)run(()=>loadUsers({query:state.query,pages:[...state.pages,state.next]}))};
$('previous').onclick=()=>{if(state.pages.length>1)run(()=>loadUsers({query:state.query,pages:state.pages.slice(0,-1)}))};
$('closeDetail').onclick=closeDetail;$('detail').oncancel=e=>{e.preventDefault();closeDetail()};
$('detail').addEventListener('input',markDetail);
$('copyUid').onclick=()=>run(async()=>{try{await navigator.clipboard.writeText(state.selected.uid);msg('detailMessage','Account ID copied.','success')}catch{msg('detailMessage','Could not copy the ID. Select it from the account details.','error')}},'detailMessage');
$('reloadDetail').onclick=async()=>{
 const u=state.selected;if(!u||state.busy)return;
 if(state.detailDirty&&!await confirmAction('Discard account changes?','Reloading will replace your unsaved changes.','Reload'))return;
 run(async()=>{await refreshSelected(u.uid);msg('detailMessage','Account reloaded.','success')},'detailMessage');
};
$('accountEdit').onsubmit=e=>{e.preventDefault();if(!canEditDetail())return;run(async()=>{
 const u=state.selected,changes={};if($('editName').value.trim()!==u.displayName)changes.displayName=$('editName').value.trim();
 if($('adjustAmount').value){msg('detailMessage','Apply or clear the credit adjustment first.','error');return}
 if($('editEmail').value.trim()!==u.email)changes.email=$('editEmail').value.trim();
 if(!Object.keys(changes).length){msg('detailMessage','No profile changes.');return}
 if($('balance').value!==String(u.credits.remaining)||$('unlimited').checked!==u.credits.unlimited){msg('detailMessage','Save or discard credit changes first.','error');return}
 const r=await api('updateUser',{uid:u.uid,changes},true);await afterAccountSave(u.uid,'Profile saved.',r.auditWarning);
},'detailMessage')};
$('creditEdit').onsubmit=async e=>{e.preventDefault();if(!canEditDetail()||state.busy)return;
 const u=state.selected,amount=Number($('balance').value);
 if(amount!==u.credits.remaining&&!await confirmAction('Set credit balance?','Change '+u.credits.remaining+' credits to '+amount+'?','Set balance'))return;
 run(async()=>{
 const u=state.selected,remaining=Number($('balance').value),unlimited=$('unlimited').checked;
 if($('adjustAmount').value){msg('detailMessage','Apply or clear the credit adjustment first.','error');return}
 if($('editName').value!==u.displayName||$('editEmail').value!==u.email){msg('detailMessage','Save profile changes first.','error');return}
 const data={uid:u.uid};if(remaining!==u.credits.remaining){data.remaining=remaining;data.revision=u.credits.revision}
 if(unlimited!==u.credits.unlimited)data.unlimited=unlimited;
 if(Object.keys(data).length===1){msg('detailMessage','No credit changes.');return}
 const r=await api('credits',data,true);await afterAccountSave(u.uid,'Credits saved.',r.auditWarning);
},'detailMessage')};
document.querySelectorAll('[data-grant]').forEach(b=>b.onclick=()=>{if(state.busy)return;const input=$('balance');input.value=Math.min(1000000,Number(input.value)+Number(b.dataset.grant));markDetail()});
$('applyAdjustment').onclick=async()=>{
 if(!canEditDetail()||state.busy)return;
 const u=state.selected;
 if($('editName').value!==u.displayName||$('editEmail').value!==u.email||$('balance').value!==String(u.credits.remaining)||$('unlimited').checked!==u.credits.unlimited){
  msg('detailMessage','Save or discard other edits before applying an adjustment.','error');return}
 const input=$('adjustAmount'),delta=Number(input.value);
 if(!input.value||!Number.isInteger(delta)||!delta||Math.abs(delta)>1000000){msg('detailMessage','Enter a nonzero whole-number adjustment.','error');return}
 if(!await confirmAction('Adjust credits?','Apply '+(delta>0?'+':'')+delta+' credits to the latest balance?','Apply'))return;
 run(async()=>{const r=await api('credits',{uid:u.uid,delta},true);await afterAccountSave(u.uid,'Credits adjusted.',r.auditWarning)},'detailMessage');
};
$('toggleAccount').onclick=async()=>{
 const u=state.selected;if(!canEditDetail()||state.busy)return;if(state.detailDirty){msg('detailMessage','Save or discard your edits before changing account access.','error');return}
 if(!await confirmAction(u.disabled?'Enable account?':'Disable account?',(u.email||u.uid)+(u.disabled?' will regain sign-in access.':' will lose sign-in and AI access.'),u.disabled?'Enable':'Disable'))return;
 run(async()=>{const r=await api('updateUser',{uid:u.uid,changes:{disabled:!u.disabled}},true);await afterAccountSave(u.uid,'Account access updated.',r.auditWarning)},'detailMessage');
};
$('deleteAccount').onclick=async()=>{
 const u=state.selected;if(!canEditDetail()||state.busy)return;
 if(state.detailDirty){msg('detailMessage','Save or discard your edits before deleting the account.','error');return}
 if(!await confirmAction('Delete account?',(u.email||u.uid)+' will lose its sign-in and stored credits permanently.','Delete account',u.email||u.uid))return;
 run(async()=>{const r=await api('deleteUser',{uid:u.uid,confirm:u.email||u.uid},true);$('detail').close();state.selected=null;state.detailDirty=false;
 const warning=!r.cleanup?'Credit cleanup needs attention.':r.auditWarning;notify(warning?'Account deleted. '+warning:'Account deleted.',warning?'error':'success');
 try{await loadUsers()}catch{notify('Account deleted. Refresh the directory to update it.','error')}},'detailMessage');
};
$('settingsForm').addEventListener('input',markSettings);
$('model').addEventListener('input',()=>msg('modelCheckState'));
$('checkModel').onclick=()=>run(async()=>{
 const model=$('model').value.trim();msg('modelCheckState','Checking the OpenRouter catalogue.');
 try{
  const r=await api('modelCheck',{model});
  if(!r.listed){msg('modelCheckState','This slug was not found in the public catalogue. Check the spelling or provider alias.','error');return}
  const missing=['reasoning','structured_outputs','response_format'].filter(p=>!r.parameters.includes(p));
  msg('modelCheckState',missing.length?'Listed as '+r.id+'. Catalogue does not report support for '+missing.join(', ')+'. Provider availability may vary.':'Listed as '+r.id+'. The catalogue reports reasoning and structured output support.',''+(missing.length?'error':'success'));
 }catch(e){if(['identity','session','access','stale'].includes(e.code))throw e;msg('modelCheckState',e.message,'error')}
},'modelCheckState');
$('discardSettings').onclick=()=>fillSettings(state.settings,state.settingsRevision);
$('restoreGuidance').onclick=()=>{$('instructions').value=state.settings.instructions;markSettings()};
$('reloadSettings').onclick=async()=>{
 if(state.busy)return;
 if(state.settingsDirty&&!await confirmAction('Discard unsaved settings?','Reloading will replace your draft with the saved values.','Reload'))return;
 run(()=>loadSettings(),'settingsState');
};
$('settingsForm').onsubmit=e=>{e.preventDefault();run(async()=>{
 const r=await api('settings',{settings:readSettings(),revision:state.settingsRevision},true);
 state.settingsDirty=false;
 try{await loadSettings();notify(r.auditWarning?'AI settings saved. '+r.auditWarning:'AI settings saved.',r.auditWarning?'error':'success')}
 catch(e){if(['identity','session','access','stale'].includes(e.code))throw e;
  state.settings=null;state.settingsRevision=null;$('settingsForm').hidden=true;msg('settingsState','Settings saved. Reload to view the latest values.','success')}
},'settingsState')};
$('refreshActivity').onclick=()=>run(()=>loadActivity(true));$('moreActivity').onclick=()=>run(()=>loadActivity(false));
window.addEventListener('beforeunload',e=>{if(state.settingsDirty||state.detailDirty){e.preventDefault();e.returnValue=''}});
document.addEventListener('visibilitychange',()=>{if(!document.hidden&&state.expires&&Date.now()>=state.expires)gate('Your admin session expired.','error')});
async function initialize(){
 try{
  const [app,authSdk]=await Promise.all([import('https://www.gstatic.com/firebasejs/13.5.1/firebase-app.js'),import('https://www.gstatic.com/firebasejs/13.5.1/firebase-auth.js')]);
  sdk=authSdk;auth=sdk.getAuth(app.getApps().length?app.getApp():app.initializeApp(firebaseConfig));
  $('google').disabled=false;$('emailForm').querySelector('button').disabled=false;
  sdk.onAuthStateChanged(auth,async u=>{
   if(state.user?.uid===u?.uid&&state.user)return;
   state.user=u;gate();
   if(u&&!isLocked()){try{await api('session');await run(unlock,'gateMessage')}catch(e){if(e.code!=='session')handleError(e,'gateMessage')}}
  });
 }catch{msg('gateMessage','Sign-in could not load. Refresh to retry.','error')}
}
initialize();
