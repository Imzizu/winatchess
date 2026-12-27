'use strict';
// Explanations are tied to a snapshot, independent of later engine updates.
const Coach=(()=>{
 const panel=document.getElementById('coachPanel'),importer=document.getElementById('importer');
 const importContent=document.getElementById('importContent'),output=document.getElementById('coachOutput');
 const title=document.getElementById('coachTitle'),meta=document.getElementById('coachMeta');
 const closeButton=document.getElementById('coachClose');
 const cache=new Map();
 let current=null,controller=null,epoch=0;
 window.addEventListener('winchess:authchange',()=>{cache.clear();if(current)close()});
 window.addEventListener('winchess:credits',updateMeta);
 const score=l=>l.mate?(l.cp<0?'−':'')+'M'+Math.abs(l.mate):(l.cp>0?'+':l.cp<0?'−':'')+(Math.abs(l.cp)/100).toFixed(2);
 const selected=(fen,uci)=>current?.snapshot.fen===fen&&current?.line.uci===uci;
 function syncButtons(){
  document.querySelectorAll('.explain-btn').forEach(btn=>btn.setAttribute('aria-pressed',String(!!current&&current.line.uci===btn.dataset.explain)));
 }
 function stop(){Annotations.reset();epoch++;controller?.abort();controller=null}
 function close(){
  stop();current=null;panel.hidden=true;importContent.hidden=false;
  importer.classList.remove('coach-mode');importer.style.removeProperty('--coach-height');
  output.replaceChildren();output.removeAttribute('aria-busy');syncButtons();
 }
 closeButton.onclick=close;
 function positionChanged(fen){if(current&&current.snapshot.fen!==fen)close()}
 function showPanel(){
  if(!importer.classList.contains('coach-mode')){
   importer.style.setProperty('--coach-height',Math.ceil(importer.getBoundingClientRect().height)+'px');
   importContent.hidden=true;panel.hidden=false;importer.classList.add('coach-mode');
  }
  output.scrollTop=0;
  if(matchMedia('(max-width: 899px)').matches){
   requestAnimationFrame(()=>{
    const board=document.getElementById('boardWrap').getBoundingClientRect();
    const card=importer.getBoundingClientRect();
    if(board.top>=0&&card.bottom<=innerHeight)return;
    const offset=Math.max(board.top-42,card.bottom-innerHeight+10);
    window.scrollBy({top:offset,behavior:matchMedia('(prefers-reduced-motion: reduce)').matches?'auto':'smooth'});
   });
  }
 }
 function showLoading(){
  output.setAttribute('aria-busy','true');output.replaceChildren();
  const el=document.createElement('div');el.className='coach-loading';el.setAttribute('role','status');
  const ring=document.createElement('i');ring.className='coach-spinner';ring.setAttribute('aria-hidden','true');
  const label=document.createElement('span');label.textContent='Explaining '+current.line.san[0]+'…';
  el.append(ring,label);output.append(el);
 }
 function showError(message,code){
  output.removeAttribute('aria-busy');output.replaceChildren();
  const el=document.createElement('div');el.className='coach-error';
  const text=document.createElement('p');text.textContent=message;
  el.append(text);
  if(code!=='no_credits'){
   const retry=document.createElement('button');retry.className='coach-retry';retry.type='button';
   retry.textContent=code==='sign_in'?'Sign in':code==='email_unverified'?'Verify email':'Try again';
   retry.onclick=()=>{if(code==='sign_in'||code==='email_unverified'){window.WinAuth?.open();return}const c=current;if(c)explain(c.snapshot,c.index,true)};
   el.append(retry);
  }
  output.append(el);
 }
 function showResult(result){
  output.removeAttribute('aria-busy');output.replaceChildren();
  const list=document.createElement('ul');list.className='coach-bullets';
  for(const bullet of result.bullets){
   const li=document.createElement('li');Annotations.write(li,bullet.text,current.steps,current.alternatives);list.append(li);
  }
  output.append(list);output.scrollTop=0;
  Annotations.refresh();
 }
 function updateMeta(){
  if(!current)return;
  const remaining=window.WinAuth?.balance();
  meta.textContent='Move '+(current.index+1)+' · '+score(current.line)+' · Depth '+current.snapshot.depth+(window.WinAuth?.unlimited()?' · Unlimited credits':Number.isInteger(remaining)?' · '+remaining+' '+(remaining===1?'credit':'credits')+' left':'');
 }
 async function explain(snapshot,index,force=false){
  const line=snapshot?.lines?.[index];if(!line)return;
  const playing=!!snapshot.playMode;
  const restricted=playing?snapshot.lines.map(l=>({...l,pv:l.pv.slice(0,1)})):snapshot.lines;
  // During play the model receives no opponent continuation, even in the
  // analysis of the player's candidate moves.
  const payload={fen:snapshot.fen,depth:snapshot.depth,selected:index,playMode:playing,
   lines:restricted.map(l=>({pv:l.pv,cp:l.cp,mate:l.mate}))};
  const account=window.WinAuth?.userId()||'';
  const key=account+':'+JSON.stringify(payload);
  if(!force&&current?.key===key&&controller)return;
  stop();
  const steps=Annotations.replay(snapshot.fen,restricted[index]);
  const alternatives=restricted.flatMap((candidate,i)=>i===index?[]:Annotations.replay(snapshot.fen,candidate));
  current={snapshot,index,line,key,steps,alternatives};const id=epoch;
  title.replaceChildren('Why ',steps.length?Annotations.link(line.san[0],steps[0]):line.san[0],'?');
  updateMeta();
  showPanel();syncButtons();
  if(account&&!force&&cache.has(key)){showResult(cache.get(key));Annotations.start();return}
  showLoading();Annotations.start();
  const abort=new AbortController();controller=abort;
  const timer=setTimeout(()=>abort.abort(),45000);
  try{
   if(!window.WinAuth){const e=Error('Sign in to use AI explanations.');e.code='sign_in';throw e}
   const token=await window.WinAuth.token();
   const response=await fetch('/api/explain',{method:'POST',credentials:'same-origin',headers:{'Content-Type':'application/json',Authorization:'Bearer '+token},body:JSON.stringify(payload),signal:abort.signal});
   let result;try{result=await response.json()}catch{throw Error('Explanation unavailable. Try again.')}
   if(Number.isInteger(result?.remaining))window.WinAuth.setCredits(result.remaining,account,result.unlimited);
   if(!response.ok){const e=Error(result?.error||'Explanation unavailable. Try again.');e.code=result?.code;throw e}
   if(!Array.isArray(result.bullets)||!result.bullets.length||result.bullets.some(b=>typeof b.text!=='string')||result.move?.uci!==line.uci)throw Error('Could not read this explanation. Try again.');
   cache.set(key,result);if(cache.size>40)cache.delete(cache.keys().next().value);
   if(epoch===id)showResult(result);
  }catch(error){if(epoch===id)showError(error.name==='AbortError'?'The explanation took too long. Check your balance before trying again.':error.message||'Explanation unavailable. Try again.',error.code)}
  finally{clearTimeout(timer);if(epoch===id)controller=null}
 }
 return {explain,positionChanged,selected,close};
})();
