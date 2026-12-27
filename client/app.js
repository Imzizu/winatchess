'use strict';
const $=id=>document.getElementById(id);
const {Chess, DEFAULT_POSITION, validateFen}=Rules;
const DEMO='d4 d5 c4 c6 e3 Bf5 Nc3 dxc4 Bxc4 e6 e4 b5 exf5 Ne7'.split(' ');
const COLORS={w:'White',b:'Black'}, TYPES={k:'king',q:'queen',r:'rook',b:'bishop',n:'knight',p:'pawn'};
const FILES='abcdefgh';
const sqAt=i=>FILES[i%8]+(8-Math.floor(i/8));
const sqIndex=s=>(8-Number(s[1]))*8+FILES.indexOf(s[0]);
const screenIdx=(s,flip)=>flip?63-sqIndex(s):sqIndex(s);
const toPiece=p=>p?p.color+p.type:'';
const moveFor=uci=>({from:uci.slice(0,2),to:uci.slice(2,4),promotion:uci[4]});
const sideOf=char=>char===char.toUpperCase()?'w':'b';
const toCells=placement=>placement.replace(/\//g,'').replace(/\d/g,d=>'.'.repeat(+d)).split('');
const fromCells=cells=>Array.from({length:8},(_,i)=>cells.slice(i*8,i*8+8).join('').replace(/\.+/g,s=>s.length)).join('/');
const getCode=char=>char==='.'?'':sideOf(char)+char.toLowerCase();
const safe=s=>String(s).replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
function saved(){
 try{return JSON.parse(localStorage.getItem('gambit.v1'))||{}}catch{return {}}
}
const prefs={theme:'blue',depth:16,arrows:true,coords:true,enabled:true,legal:true,rank:true,green:false,
 playDifficulty:'challenge',playHints:'request',playHintsLast:'request',compliment:false,...saved().prefs};
if(!Object.hasOwn(PlayMode.levels,prefs.playDifficulty))prefs.playDifficulty='challenge';
if(!['off','request','always'].includes(prefs.playHints))prefs.playHints='request';
if(!['request','always'].includes(prefs.playHintsLast))prefs.playHintsLast='request';
let flipped=false,base=DEFAULT_POSITION,game=new Chess(),moves=[],cursor=0,selection='',targets=[],drag=null,queuedPromotion=null;
let lines=[],focusLine=-1,hoverLock=null,toastTimer,thinking=false,scanToken=0,terminal='',renderedSnapshot=null;
let playMode=false,playSide='w',playReview=false,hintRevealed=false,pausedForModal=false;
let hintsSeen=false,hiddenSnapshot=null;
function playContext(){
 return {on:playMode,reviewing:playReview,modal:playMode&&$('modal').open,turn:game.turn(),
  side:playSide,hints:prefs.playHints,revealed:hintRevealed,analysisEnabled:prefs.enabled,terminal,
  compliment:!!prefs.compliment,hintsSeen};
}
const playPhase=()=>PlayMode.phase(playContext());
const searchPurpose=()=>PlayMode.searchPurpose(playContext());
const canCommit=(computer=false)=>PlayMode.canCommit(playContext(),computer);
function storeState(){
 try{localStorage.setItem('gambit.v1',JSON.stringify({base,moves:moves.map(m=>m.lan),cursor,flipped,prefs}))}catch{}
}
function toast(message,action,callback,delay=3700){
 clearTimeout(toastTimer);const box=$('toast');box.textContent=message;box.hidden=false;
 if(action){const a=document.createElement('button');a.textContent=action;a.onclick=()=>{box.hidden=true;callback()};box.append(a)}
 const dismiss=document.createElement('button');dismiss.className='dismiss';dismiss.setAttribute('aria-label','Dismiss');dismiss.innerHTML=icon('x',16);dismiss.onclick=()=>box.hidden=true;box.append(dismiss);
 toastTimer=setTimeout(()=>box.hidden=true,delay);
}
function switchState(id,on){$(id).setAttribute('aria-checked',String(on))}
function undoable(){return {base,moves:moves.map(m=>m.lan),cursor,flipped}}
function restore(state){
 let test=new Chess(state.base);let record=state.moves.map(m=>test.move(m));
 base=state.base;moves=record;cursor=Math.min(state.cursor,moves.length);flipped=state.flipped;
 go(cursor);
}
function replacePosition(fen,history=[],atBlack=false,message='Position loaded'){
 const previous=undoable();
 let next=new Chess(fen);const trail=history.map(s=>next.move(s));
 base=fen;game=next;moves=trail;cursor=moves.length;flipped=playMode?playSide==='b':atBlack;
 playReview=false;pausedForModal=false;
 if($('modal').open)$('modal').close();
 syncBoard();
 if(message)toast(message,'Undo',()=>restore(previous),6000);
}
function go(n){
 n=Math.max(0,Math.min(n,moves.length));game=new Chess(base);cursor=n;
 if(playMode)playReview=cursor<moves.length;
 for(let i=0;i<cursor;i++)game.move(moveFor(moves[i].lan));
 syncBoard();
}
function undoMove(){
 const target=PlayMode.undoIndex(moves,cursor,playMode,playSide);
 if(target===null||$('modal').open)return;
 moves.length=target;
 // Rebuild the actual position and invalidate any outstanding engine reply.
 go(target);
}
function winner(){
 if(game.isCheckmate())return 'Checkmate · '+(game.turn()==='w'?'Black':'White')+' wins';
 if(game.isStalemate())return 'Stalemate';
 if(game.isInsufficientMaterial())return 'Draw · Insufficient material';
 if(game.isThreefoldRepetition())return 'Draw · Threefold repetition';
 if(game.isDrawByFiftyMoves())return 'Draw · Fifty-move rule';
 return '';
}
function commit(from,to,promotion,animate=true,computer=false){
 if(!canCommit(computer))return false;
 const choices=game.moves({square:from,verbose:true}).filter(m=>m.to===to);
 if(!choices.length)return false;
 if(!promotion&&choices[0].isPromotion()){
  if(computer)return false;
  queuedPromotion={from,to};$('promotion').hidden=false;
  $('promotion').innerHTML='<div role="group" aria-label="Choose promotion">'+['q','r','b','n'].map(p=>'<button aria-label="Promote to '+TYPES[p]+'" data-type="'+p+'">'+fig(game.turn()+p)+'</button>').join('')+'</div>';
  $('promotion').querySelector('button').focus();return false;
 }
 if(promotion&&!choices.some(m=>m.promotion===promotion))return false;
 // Capture the ranking for the position before the move, not the opponent's reply.
 const rank=computer?0:PlayMode.complimentRank(playContext(),hiddenSnapshot,game.fen(),from+to+(promotion||''));
 let m;try{m=game.move({from,to,promotion})}catch{return false}
 if(moves[cursor]?.lan!==m.lan){moves.length=cursor;moves.push(m)}
 const badgeSquare=$('complimentOverlay').dataset.square;
 cursor++;syncBoard(!!(computer&&badgeSquare&&game.get(badgeSquare)?.color===playSide));
 if(animate&&!matchMedia('(prefers-reduced-motion: reduce)').matches){
  const node=$('board').querySelector('[data-square="'+to+'"] .piece');
  const a=screenIdx(from,flipped),b=screenIdx(to,flipped),w=$('board').clientWidth/8;
  if(node){const tile=node.parentNode;tile.style.overflow='visible';tile.style.zIndex='2';
   const ani=node.animate([{transform:'translate('+((a%8-b%8)*w)+'px,'+((Math.floor(a/8)-Math.floor(b/8))*w)+'px)'},{transform:'none'}],{duration:145,easing:'cubic-bezier(.2,.8,.3,1)'});
   ani.onfinish=()=>{tile.style.overflow='';tile.style.zIndex=''};
  }
 }
 if(rank)showCompliment(to,rank,m.san);
 return true;
}
function clearCompliment(){
 const overlay=$('complimentOverlay');overlay.innerHTML='';delete overlay.dataset.square;
}
function showCompliment(square,rank,san){
 const overlay=$('complimentOverlay'),i=screenIdx(square,flipped);
 const x=(i%8)*100+74,y=Math.floor(i/8)*100+26;
 overlay.dataset.square=square;
 overlay.innerHTML='<g class="compliment-badge" data-rank="'+rank+'" style="--tone:var(--m'+rank+')"><circle cx="'+x+'" cy="'+y+'" r="22"/><text x="'+x+'" y="'+y+'" text-anchor="middle" dominant-baseline="central">'+rank+'</text></g>';
 overlay.firstElementChild.addEventListener('animationend',e=>{if(e.target===overlay.firstElementChild)clearCompliment()},{once:true});
 $('announcer').textContent=san+' — '+['','Best move','Second-best move','Third-best move'][rank]+'. '+(terminal||COLORS[game.turn()]+' to move');
}
function clearPromotion(){queuedPromotion=null;$('promotion').hidden=true;$('promotion').innerHTML=''}
$('promotion').onclick=e=>{const k=e.target.closest('[data-type]')?.dataset.type,p=queuedPromotion;clearPromotion();if(p&&k)commit(p.from,p.to,k);else selectSq('')};
function selectSq(sq){
 if(!canCommit())sq='';
 selection=sq;targets=sq?game.moves({square:sq,verbose:true}):[];
 renderBoard();drawLines()
}
function pieceLabel(piece,sq){
 return sq+(piece?', '+COLORS[piece.color]+' '+TYPES[piece.type]:'');
}
function tileHtml(i,sq,code,cls='',attrs=''){
 const rank=i<64&&i%8===0&&prefs.coords?'<span class="coord rank">'+sq[1]+'</span>':'';
 const file=i>=56&&prefs.coords?'<span class="coord file">'+sq[0]+'</span>':'';
 return '<button class="square '+((i+Math.floor(i/8))%2?'dark ':'')+cls+'" data-square="'+sq+'" '+attrs+'>'+rank+file+(code?fig(code):'')+'</button>';
}
function renderBoard(){
 Annotations.clear(true);
 const last=moves[cursor-1],check=game.inCheck(),active=document.activeElement;
 const keyFocus=$('board').contains(active)&&active.matches(':focus-visible')?active.dataset.square:null;
 let content='';
 for(let i=0;i<64;i++){
  const sq=sqAt(flipped?63-i:i),piece=game.get(sq),valid=targets.some(m=>m.to===sq);
  const mine=piece?.color===game.turn()&&canCommit();
  const classes=[last?.from===sq?'from':'',last?.to===sq?'to':'',sq===selection?'selected':'',valid&&prefs.legal?(piece?'capture':'valid'):'',check&&piece?.color===game.turn()&&piece.type==='k'?'danger':''].join(' ');
  const attrs=(mine?' data-draggable="true"':'')+' tabindex="'+(sq===(keyFocus||selection||sqAt(flipped?11:52))?'0':'-1')+'" aria-label="'+pieceLabel(piece,sq)+(valid?', legal target':'')+'" aria-pressed="'+(selection===sq)+'"';
  content+=tileHtml(i,sq,toPiece(piece),classes,attrs);
 }
 $('board').innerHTML=content;
 if(keyFocus)$('board').querySelector('[data-square="'+keyFocus+'"]').focus({preventScroll:true});
}
function atPointer(e){
 const r=$('board').getBoundingClientRect();
 const x=Math.floor(8*(e.clientX-r.left)/r.width),y=Math.floor(8*(e.clientY-r.top)/r.height);
 return x<0||x>=8||y<0||y>=8?'':sqAt(flipped?63-y*8-x:y*8+x);
}
function tap(sq){
 if(!sq||!canCommit())return;
 if(selection&&targets.some(m=>m.to===sq))commit(selection,sq);
 else selectSq(sq!==selection&&game.get(sq)?.color===game.turn()?sq:'');
}
$('board').addEventListener('pointerdown',e=>{
 if(!e.isPrimary||e.button!==0||!canCommit())return;
 const sq=atPointer(e);if(!sq)return;
 e.preventDefault();
 $('board').setPointerCapture(e.pointerId);
 drag={sq,id:e.pointerId,x:e.clientX,y:e.clientY,code:toPiece(game.get(sq)),wasSelected:selection===sq};
 if(drag.code[0]===game.turn()&&selection!==sq)selectSq(sq);
});
$('board').addEventListener('pointermove',e=>{
 if(!drag||e.pointerId!==drag.id||drag.code[0]!==game.turn())return;
 if(!drag.ghost&&Math.hypot(e.clientX-drag.x,e.clientY-drag.y)<5)return;
 if(!drag.ghost){
  drag.ghost=document.createElement('div');drag.ghost.id='drag-ghost';drag.ghost.innerHTML=fig(drag.code);
  drag.ghost.style.setProperty('--drag',$('board').offsetWidth/8+'px');document.body.append(drag.ghost);
  $('board').querySelector('[data-square="'+drag.sq+'"]').classList.add('dragging');
 }
 const sq=atPointer(e);
 if(sq!==drag.over){
  drag.over=sq;$('board').querySelector('.drop-target')?.classList.remove('drop-target');
  if(sq)$('board').querySelector('[data-square="'+sq+'"]').classList.add('drop-target');
 }
 drag.ghost.style.left=e.clientX+'px';drag.ghost.style.top=e.clientY+'px';
});
function clearDrag(){
 if(!drag)return;
 drag.ghost?.remove();$('board').querySelector('.dragging')?.classList.remove('dragging');$('board').querySelector('.drop-target')?.classList.remove('drop-target');drag=null;
}
$('board').addEventListener('pointerup',e=>{
 if(!drag||drag.id!==e.pointerId)return;
 const d=drag,sq=atPointer(e);clearDrag();
 if(d.ghost){
  if(targets.some(m=>m.to===sq))commit(d.sq,sq,undefined,false);else selectSq('');
 }else if(sq===d.sq){
  if(d.code[0]!==game.turn()||d.wasSelected)tap(sq);
 }
});
$('board').addEventListener('lostpointercapture',clearDrag);
$('board').addEventListener('pointercancel',clearDrag);
$('board').addEventListener('click',e=>{if(e.detail===0)tap(e.target.closest('button')?.dataset.square)});
$('board').addEventListener('keydown',e=>{
 const i=screenIdx(e.target.dataset.square,flipped),offset={ArrowUp:-8,ArrowDown:8,ArrowLeft:-1,ArrowRight:1}[e.key];
 if(!offset)return;e.preventDefault();e.stopPropagation();
 if(i+offset<0||i+offset>63||Math.abs(offset)===1&&Math.floor(i/8)!==Math.floor((i+offset)/8))return;
 const next=$('board').children[i+offset];e.target.tabIndex=-1;next.tabIndex=0;next.focus({preventScroll:true});
});
function renderHistory(){
 let h='';
 for(const [i,m] of moves.entries()){
  const n=m.before.split(' ')[5];
  if(m.color==='w'||i===0)h+='<span>'+n+(m.color==='b'?'...':'.')+'</span>';
  h+='<button data-ply="'+(i+1)+'" aria-label="Move '+n+', '+COLORS[m.color]+', '+m.san+'" aria-current="'+(i+1===cursor)+'">'+m.san+'</button>';
 }
 $('timeline').innerHTML=h||'<span class="origin">'+(base===DEFAULT_POSITION?'Starting position':'Custom position')+'</span>';
 $('first').disabled=$('prev').disabled=cursor===0;
 $('last').disabled=$('next').disabled=cursor===moves.length;
 const undoTarget=PlayMode.undoIndex(moves,cursor,playMode,playSide);
 $('undoMove').disabled=undoTarget===null;
 $('undoMove').title=cursor<moves.length?'Return to the latest position to undo':playMode?'Undo your last move':'Undo the last move';
 const node=$('timeline').querySelector('[aria-current=true]');
 $('timeline').scrollLeft=node?node.getBoundingClientRect().left-$('timeline').getBoundingClientRect().left-($('timeline').clientWidth-node.offsetWidth)/2:0;
}
$('timeline').onclick=e=>{if(e.target.dataset.ply)go(Number(e.target.dataset.ply))};
$('timeline').onwheel=e=>{if($('timeline').scrollWidth>$('timeline').clientWidth&&Math.abs(e.deltaY)>Math.abs(e.deltaX)){e.preventDefault();$('timeline').scrollLeft+=e.deltaY}};
$('first').onclick=()=>go(0);$('prev').onclick=()=>go(cursor-1);
$('next').onclick=()=>go(cursor+1);$('last').onclick=()=>go(moves.length);
$('undoMove').onclick=undoMove;
// Mouse wheel up reviews earlier positions; wheel down advances through history.
// Accumulate small trackpad deltas so tiny scroll events don't skip many moves.
let wheelSum=0,wheelAt=0,wheelStepAt=-Infinity;
$('boardWrap').addEventListener('wheel',e=>{
 if(e.ctrlKey||e.metaKey||!e.deltaY||Math.abs(e.deltaX)>Math.abs(e.deltaY)||drag||queuedPromotion||$('modal').open||!moves.length)return;
 e.preventDefault();
 const now=performance.now(),delta=e.deltaY*(e.deltaMode===1?16:e.deltaMode===2?100:1),dir=Math.sign(delta);
 if(now-wheelAt>180||Math.sign(wheelSum)!==dir)wheelSum=0;
 wheelAt=now;wheelSum+=delta;
 if(Math.abs(wheelSum)<30||now-wheelStepAt<75)return;
 wheelSum=0;wheelStepAt=now;
 const target=Math.max(0,Math.min(moves.length,cursor+dir));
 if(target!==cursor)go(target);
},{passive:false});
function syncBoard(preserveCompliment=false){
 clearDrag();clearPromotion();selection='';targets=[];focusLine=-1;hoverLock=null;
 hintRevealed=false;hintsSeen=false;hiddenSnapshot=null;
 if(!preserveCompliment)clearCompliment();
 Coach.positionChanged(game.fen());
 terminal=winner();renderBoard();renderHistory();storeState();
 $('turn').value=game.turn();$('turnText').textContent=COLORS[game.turn()]+' to move';
 $('turnLabel').querySelector('.disc').classList.toggle('black',game.turn()==='b');
 $('announcer').textContent=terminal||((moves[cursor-1]?.san||'')+' '+COLORS[game.turn()]+' to move'+(game.inCheck()?', check':''));
 beginSearch();
}
function drawLines(){
 const overlay=$('arrows');
 const ranks=['var(--m1)','var(--m2)','var(--m3)'];
 if(!prefs.arrows||!PlayMode.isHint(playPhase())||selection||!lines.length){
  overlay.innerHTML='';overlay.classList.remove('arrows-enter');return;
 }
 const entering=!overlay.firstElementChild;
 const data=lines.map((l,i)=>{
  const from=l.uci.slice(0,2),to=l.uci.slice(2,4);
  return {i,...BoardArrows.layout(from,to,game.get(from)?.type==='n',flipped)};
 });
 const layers=data.map(layout=>{
  const {i,to,ux,uy,len}=layout;
  const peers=data.filter(a=>a.to===to&&a.ux===ux&&a.uy===uy);
  const shared=data.filter(a=>a.to===to).length>1;
  // Keep arrowheads distinct when more than one move arrives at a square.
  const lane=(peers.findIndex(a=>a.i===i)-(peers.length-1)/2)*23;
  const blocked=!!game.get(to)||shared;
  const alpha=focusLine>=0&&focusLine!==i?.15:focusLine===i?1:.89;
  const {path,nx,ny}=BoardArrows.shape(layout,{lane,blocked,color:ranks[i],alpha});
  const num=prefs.rank?'<text class="arrow-rank" opacity="'+(focusLine>=0&&focusLine!==i?.15:1)+'" x="'+nx+'" y="'+ny+'" text-anchor="middle" dominant-baseline="central">'+(i+1)+'</text>':'';
  return {path,num,i,len};
 }).sort((a,b)=>b.i-a.i);
 overlay.innerHTML=layers.map(a=>a.path).join('')+layers.map(a=>a.num).join('');
 // Animate the arrival of a new position's suggestions, not every depth update.
 if(entering){
  overlay.classList.remove('arrows-enter');
  void overlay.getBoundingClientRect();
  overlay.classList.add('arrows-enter');
 }
}
function evaluation(cp,mate,label){
 let pct=mate?(cp>0?100:0):50+48*Math.tanh(cp/475);
 const bar=document.querySelector('.evaluation');bar.querySelector('.eval-fill').style.width=pct+'%';
 bar.classList.toggle('black-eval',cp<0);
 bar.querySelector('.eval-value').textContent=label??(cp===0?'0.0':(cp>0?'+':'−')+(Math.abs(cp)/100).toFixed(1));
 bar.setAttribute('aria-valuenow',Math.round(pct));bar.setAttribute('aria-valuetext',bar.querySelector('.eval-value').textContent);
}
const fmtScore=p=>p.mate?(p.cp<0?'−':'')+'M'+Math.abs(p.mate):(p.cp>0?'+':p.cp<0?'−':'')+(Math.abs(p.cp)/100).toFixed(2);
const engineMsg=(title,detail='',btn='',action)=>{const el=$('variations');el.innerHTML='<div class="engine-msg"><strong>'+title+'</strong>'+(detail?'<p>'+detail+'</p>':'')+(btn?'<button class="action outline">'+btn+'</button>':'')+'</div>';if(btn)el.querySelector('button').onclick=action};
function publish(batch,depth){
 if(!batch?.length||!PlayMode.isHint(playPhase()))return;
 const parsed=batch.map(({pv,cp,mate})=>{
  const test=new Chess(game.fen()),san=[],piece=toPiece(test.get(pv[0].slice(0,2)));
  for(const uci of pv.slice(0,12)){try{san.push(test.move(moveFor(uci)).san)}catch{break}}
  return {uci:pv[0],san,pv:pv.slice(0,san.length),cp,mate,piece};
 }).filter(q=>q.san.length);
 if(!parsed.length)return;
 if(playMode)hintsSeen=true;
 lines=parsed;
 const best=lines[0];evaluation(best.cp,best.mate,best.mate?fmtScore(best):undefined);
 $('depthText').textContent='Depth '+depth;$('progressFill').style.width=Math.min(100,100*depth/prefs.depth)+'%';
 if(!hoverLock){
  renderedSnapshot={fen:game.fen(),depth,lines:parsed,playMode};
  const focused=document.activeElement?.closest('.line');
  const focusedUci=focused?.dataset.uci,focusedExplain=document.activeElement?.matches('.explain-btn');
  $('variations').innerHTML=lines.map((l,i)=>{
   const more=playMode?'':l.san.slice(1,6).join(' ');
   return '<div class="line" data-uci="'+l.uci+'" data-idx="'+i+'"><button type="button" class="line-play" aria-label="Play '+l.san[0]+', evaluation '+fmtScore(l)+'" title="Play '+l.san[0]+'"><span class="rank-num">'+(i+1)+'</span><span class="line-info"><span class="san">'+fig(l.piece,l.piece[0]==='b'?'black':'')+l.san[0]+'</span>'+(more?'<span class="pv">'+more+'</span>':'')+'</span></button><span class="line-end"><span class="score">'+fmtScore(l)+'</span><button class="explain-btn" type="button" data-explain="'+l.uci+'" aria-label="Explain '+l.san[0]+'" aria-pressed="'+Coach.selected(game.fen(),l.uci)+'"><svg aria-hidden="true" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linejoin="round"><path d="M12 2.5 14.8 9.2 21.5 12 14.8 14.8 12 21.5 9.2 14.8 2.5 12 9.2 9.2Z"/></svg>Explain</button></span></div>';
  }).join('');
  if(focusedUci)$('variations').querySelector('[data-uci="'+focusedUci+'"] '+(focusedExplain?'.explain-btn':'.line-play'))?.focus({preventScroll:true});
  drawLines();
 }
}
function highlightLine(e){
 const row=e.target.closest('.line');if(!row||e.pointerType==='touch')return;
 const n=Number(row.dataset.idx);if(focusLine===n)return;
 focusLine=n;drawLines();
}
$('variations').addEventListener('pointerover',highlightLine);
$('variations').addEventListener('focusin',highlightLine);
function blurLine(){focusLine=-1;drawLines()}
$('variations').addEventListener('pointerleave',blurLine);
$('variations').addEventListener('focusout',blurLine);
$('variations').addEventListener('pointerdown',e=>{hoverLock=e.target.closest('.line')?.dataset.uci||null});
window.addEventListener('pointerup',()=>setTimeout(()=>{hoverLock=null},100));
$('variations').addEventListener('click',e=>{
 if(!canCommit()||!PlayMode.isHint(playPhase()))return;
 const explain=e.target.closest('.explain-btn');
 if(explain){
  const i=Number(explain.closest('.line').dataset.idx),snapshot=renderedSnapshot;
  if(snapshot?.fen===game.fen()&&snapshot.lines[i]?.uci===explain.dataset.explain)Coach.explain(snapshot,i);
  return;
 }
 const move=e.target.closest('.line')?.dataset.uci;if(!move)return;
 const {from,to,promotion}=moveFor(move);commit(from,to,promotion);
});
let worker,ready=false,active=null,queued=null,serial=0,watchdog;
function send(cmd){worker.postMessage(cmd)}
function jobCurrent(job){
 return job.id===serial&&job.fen===game.fen()&&job.purpose===searchPurpose();
}
function armWatchdog(ms){clearTimeout(watchdog);watchdog=setTimeout(crash,ms)}
function crash(){
 clearTimeout(watchdog);worker?.terminate();worker=null;active=null;queued=null;ready=false;thinking=false;serial++;
 if(searchPurpose()==='compliment')return;
 $('depthText').textContent='Unavailable';$('progressFill').style.opacity=0;
 if(playMode){playStatus('Stockfish unavailable','The engine needs to restart.','Retry',beginSearch);return}
 engineMsg('Stockfish could not start','Allow WebAssembly in this browser and try again.','Retry',beginSearch);
}
function loadStockfish(){
 if(worker)return;
 try{
  const file='stockfish-19-lite-single';
  const instance=worker=new Worker(asset(file+'.js')+'#'+encodeURIComponent(asset(file+'.wasm')));
  worker.onerror=()=>{if(worker===instance)crash()};
  worker.onmessage=({data})=>{
   if(worker!==instance||typeof data!=='string')return;
   for(const raw of data.split('\n')){
    const msg=raw.trim();
    if(msg==='uciok'){send('setoption name Hash value 32');send('isready');continue}
    if(msg==='readyok'){
     clearTimeout(watchdog);ready=true;
     if(active?.state==='preparing'){
      if(jobCurrent(active)){
       active.state='searching';
       send('position fen '+active.position);
       send(active.purpose==='opponent'?'go movetime '+active.profile.milliseconds:'go depth '+active.targetDepth);
       if(active.purpose==='opponent')armWatchdog(15000);
      }else active=null;
     }
     pump();continue;
    }
    if(!active)continue;
    if(msg.startsWith('bestmove')){
     if(active.state==='preparing')continue;
     clearTimeout(watchdog);
     const job=active;active=null;
     if(jobCurrent(job)){
      thinking=false;$('progressFill').style.opacity=0;
      if(job.purpose==='opponent'){
       const uci=msg.split(/\s+/)[1];
       const move=/^[a-h][1-8][a-h][1-8][qrbn]?$/.test(uci||'')?moveFor(uci):null;
       // Only a current, legal computer reply can change the actual game.
       if(!move||!commit(move.from,move.to,move.promotion,true,true))
        playStatus('Computer could not move','Try the current position again.','Retry',beginSearch);
      }else if(job.purpose!=='compliment'){
       if(job.complete)publish(job.complete,job.depth);
       if(!lines.length)engineMsg('No moves found','Try a different position.');
      }
     }
     pump();continue;
    }
    if(active.purpose==='opponent'||active.state!=='searching'||!jobCurrent(active)||!msg.startsWith('info depth '))continue;
    const hit=msg.match(/\bdepth (\d+).*?\bmultipv (\d+) score (cp|mate) (-?\d+).*\bpv (.+)$/);
    if(!hit)continue;
    const d=+hit[1],k=+hit[2]-1,val=+hit[4]*active.sign,mate=hit[3]==='mate'?val:0;
    if(k===0||active.bufferDepth!==d){active.buffer=[];active.bufferDepth=d}
    active.buffer[k]={pv:hit[5].trim().split(/\s+/),cp:mate?Math.sign(mate)*10000:val,mate};
    if(k+1===active.count&&active.buffer.filter(Boolean).length===active.count){
     active.complete=active.buffer.slice();active.depth=d;
     if(active.purpose==='compliment'){
      // A full MultiPV batch from one depth, stored privately. No scores,
      // candidate moves, arrows, or thinking progress reach the UI.
      if(!hiddenSnapshot||d>=hiddenSnapshot.depth)hiddenSnapshot={fen:active.fen,depth:d,batch:active.complete};
     }else if(d>=(active.minPublishDepth||0)&&(!lines.length&&d>=5||performance.now()-active.last>130&&d>=6)){
      publish(active.complete,d);active.last=performance.now();
     }
    }
   }
  };
  send('uci');armWatchdog(25000);
 }catch{crash()}
}
function pump(){
 if(!worker||!ready||active||!queued)return;
 active=queued;queued=null;
 if(!jobCurrent(active)){active=null;return}
 const p=active.profile;
 active.state='preparing';ready=false;
 send('setoption name MultiPV value '+p.multipv);
 send('setoption name Skill Level value '+p.skill);
 send('setoption name UCI_LimitStrength value '+p.limit);
 if(p.elo!==null)send('setoption name UCI_Elo value '+p.elo);
 send('isready');armWatchdog(15000);
}
function playStatus(title,detail='',btn='',action,spinner=false){
 const el=$('variations');
 el.innerHTML='<div class="play-status" role="status">'+
  (spinner?'<i class="play-spinner" aria-hidden="true"></i>':'<span class="status-icon">'+icon('gamepad',22)+'</span>')+
  '<strong>'+title+'</strong>'+(detail?'<p>'+detail+'</p>':'')+
  (btn?'<button class="action '+(title==='Your turn'?'gold':'outline')+'" type="button">'+btn+'</button>':'')+'</div>';
 if(btn)el.querySelector('button').onclick=action;
}
function syncPlayUI(){
 document.body.classList.toggle('play-mode',playMode);
 switchState('playToggle',playMode);$('playToggle').title=playMode?'Return to analysis':'Play against Stockfish';
 $('playControls').hidden=!playMode;
 $('playSide').value=playSide;$('playDifficulty').value=prefs.playDifficulty;$('playHints').value=prefs.playHints;
 $('compliment').hidden=!playMode||prefs.playHints==='always';
 switchState('compliment',!!prefs.compliment);
 switchState('engine',playMode?prefs.playHints!=='off':prefs.enabled);
 $('engine').setAttribute('aria-label',playMode?'Player move hints':'Stockfish analysis');
 $('engine').title=playMode?'Toggle move hints (Space)':'Toggle analysis (Space)';
 $('boardWrap').dataset.computerTurn=String(playMode&&game.turn()!==playSide);
}
function beginSearch(){
 serial++;queued=null;
 const purpose=playPhase();
 const search=searchPurpose();
 syncPlayUI();
 renderedSnapshot=null;
 if(active?.state==='searching'){active.state='stopping';send('stop');armWatchdog(15000)}
 if(playMode&&!PlayMode.isHint(purpose))Coach.close();
 lines=[];focusLine=-1;hoverLock=null;drawLines();thinking=false;
 $('progressFill').style.opacity='0';$('progressFill').style.width='0';
 $('depthText').textContent='Depth '+prefs.depth;
 // Keep the evaluation bar present, but reveal it only with player analysis.
 evaluation(0,false,playMode?'—':'-');
 if(terminal){
  const mate=game.isCheckmate();evaluation(mate?(game.turn()==='w'?-1:1):0,mate,mate?'Mate':'½–½');
  engineMsg(terminal,'Step back to try another line.');return;
 }
 if(purpose==='analysis-paused'){engineMsg('Analysis paused','Move pieces freely or resume to see the best moves.','Resume analysis',toggleEngine);return}
 if(purpose==='modal'){playStatus('Game paused','Close the dialog to continue.');return}
 if(purpose==='review'){
  playStatus('Reviewing position','Return to the latest move, or continue from here.','Play from here',()=>{
   moves.length=cursor;playReview=false;syncBoard();
  });return;
 }
 if(purpose==='request'){
  playStatus('Your turn','Try a move yourself or reveal Stockfish’s three best moves.','Reveal hints',()=>{hintRevealed=true;beginSearch()});
  if(search!=='compliment')return;
 }else if(purpose==='off'){
  playStatus('Your turn','Move hints are off.');
  if(search!=='compliment')return;
 }else if(purpose==='opponent'){
  playStatus('Computer thinking',PlayMode.levels[prefs.playDifficulty].label+' · '+COLORS[game.turn()]+' to move','',null,true);
 }else{
  $('depthText').textContent='Analysing…';$('progressFill').style.opacity='.9';
  if(purpose==='hint')playStatus('Finding your best moves','','',null,true);else engineMsg('Analysing…');
 }
 const cached=purpose==='hint'&&hiddenSnapshot?.fen===game.fen()?hiddenSnapshot:null;
 if(cached){
  publish(cached.batch,cached.depth);
  if(cached.depth>=prefs.depth){$('progressFill').style.opacity='0';return}
 }
 thinking=true;
 const path=moves.slice(0,cursor).map(m=>m.lan).join(' ');
 queued={id:serial,fen:game.fen(),purpose:search,profile:PlayMode.profile(search,prefs.playDifficulty),targetDepth:prefs.depth,
  position:base+(path?' moves '+path:''),sign:game.turn()==='w'?1:-1,count:Math.min(3,game.moves().length),buffer:[],last:0,minPublishDepth:cached?.depth||0};
 loadStockfish();pump()
}
function setHintMode(mode){
 if(!['off','request','always'].includes(mode))return;
 prefs.playHints=mode;if(mode!=='off')prefs.playHintsLast=mode;
 hintRevealed=false;storeState();
 // The opponent search is independent of assistance settings.
 if(playPhase()==='opponent'){syncPlayUI();return}
 beginSearch();
}
function toggleEngine(){
 if(playMode){setHintMode(prefs.playHints==='off'?prefs.playHintsLast:'off');return}
 prefs.enabled=!prefs.enabled;switchState('engine',prefs.enabled);storeState();beginSearch();
}
function setPlayMode(on){
 if(playMode===on)return;
 Coach.close();playMode=on;playReview=on&&cursor<moves.length;hintRevealed=false;
 if(on)playSide=flipped?'b':'w';
 pausedForModal=on&&$('modal').open;
 syncBoard();
}
function toggleArrows(){prefs.arrows=!prefs.arrows;switchState('draw',prefs.arrows);storeState();drawLines()}
function flip(){flipped=!flipped;clearCompliment();clearDrag();selection='';targets=[];clearPromotion();renderBoard();drawLines();storeState()}
$('engine').onclick=toggleEngine;$('draw').onclick=toggleArrows;$('flip').onclick=flip;
$('playToggle').onclick=()=>setPlayMode(!playMode);
$('playSide').onchange=()=>{
 if(!playMode)return;
 playSide=$('playSide').value;flipped=playSide==='b';Coach.close();syncBoard();
};
$('playDifficulty').onchange=()=>{
 if(!Object.hasOwn(PlayMode.levels,$('playDifficulty').value))return;
 prefs.playDifficulty=$('playDifficulty').value;storeState();
 if(playPhase()==='opponent')beginSearch();
};
$('playHints').onchange=()=>setHintMode($('playHints').value);
$('compliment').onclick=()=>{
 if(!playMode||prefs.playHints==='always')return;
 const previous=searchPurpose();
 prefs.compliment=!prefs.compliment;
 if(!prefs.compliment){hiddenSnapshot=null;clearCompliment()}
 storeState();
 if(searchPurpose()!==previous)beginSearch();else syncPlayUI();
};
$('depth').onchange=()=>{prefs.depth=+$('depth').value;hiddenSnapshot=null;storeState();if(playPhase()!=='opponent')beginSearch();else $('depthText').textContent='Depth '+prefs.depth};

$('turn').onchange=()=>{
 const t=$('turn').value;const parts=game.fen().split(' ');parts[1]=t;parts[3]='-';
 const fen=parts.join(' ');const problem=invalidPosition(fen);
 if(problem){$('turn').value=game.turn();toast(problem);return}
 replacePosition(fen,[],flipped,COLORS[t]+' to move');
};
$('reset').onclick=()=>replacePosition(DEFAULT_POSITION,[],false,'New board');
function invalidPosition(fen){
 const valid=validateFen(fen);if(!valid.ok)return valid.error.replace(/^Invalid FEN:\s*/,'').replace(/^./,x=>x.toUpperCase());
 const [board,turn,rights,ep]=fen.split(' '),cells=toCells(board);
 for(const color of ['w','b']){
  const own=cells.filter(c=>c!=='.'&&sideOf(c)===color);
  if(own.length>16||own.filter(c=>c.toLowerCase()==='p').length>8)return 'Too many '+COLORS[color].toLowerCase()+' pieces or pawns.';
 }
 if(rights!=='-'&&Array.from(rights).some(x=>!Reader.inferCastling(board).includes(x)))return 'Castling rights need a king and rook on their home squares.';
 if(ep!=='-'&&(cells[sqIndex(ep)]!=='.'||cells[sqIndex(ep)+(turn==='w'?8:-8)]!==(turn==='w'?'p':'P')))return 'Check the en passant square.';
 try{
  const current=new Chess(fen);
  const otherKing=cells.indexOf(turn==='w'?'k':'K');
  if(otherKing<0||current.isAttacked(sqAt(otherKing),turn))return 'The king in check must be on the side to move. Check both kings and the turn.';
 }catch{return 'Check the pieces and the side to move.'}
 return '';
}
function modal(title,content,cls=''){
 $('dialogTitle').textContent=title;$('modalBody').innerHTML=content;$('modal').className=cls;
 if(!$('modal').open){
  $('modal').showModal();
  if(playMode){pausedForModal=true;clearDrag();clearPromotion();selection='';targets=[];renderBoard();beginSearch()}
 }
}
$('close').onclick=()=>$('modal').close();
$('modal').addEventListener('click',e=>{if(e.target===$('modal'))$('modal').close()});
$('modal').addEventListener('close',()=>{
 scanToken++;$('modalBody').innerHTML='';
 if(playMode&&pausedForModal){pausedForModal=false;renderBoard();beginSearch()}
});
function setupBoard(fen=game.fen(),orientation=flipped,review=null){
 const [start,t,c,ep,hm,fm]=fen.split(' ');let cells=toCells(start),pen='.',rights=c,pointOfView=orientation,changed=false;
 let weak=review?.weak||[];
 const choices='KQRBNPkqrbnp.'.split('').map(x=>'<button data-pen="'+x+'" title="'+(x==='.'?'Erase':COLORS[sideOf(x)]+' '+TYPES[x.toLowerCase()])+'" aria-label="'+(x==='.'?'Eraser':COLORS[sideOf(x)]+' '+TYPES[x.toLowerCase()])+'">'+(x==='.'?icon('eraser'):fig(getCode(x)))+'</button>').join('');
 modal(review?'Check the screenshot':'Edit position',
  (review?'<p class="hint">'+(weak.length?'Check the highlighted squares, then confirm the turn.':'Confirm the pieces and side to move.')+'</p>':'')+
  '<div class="edit-layout"><div id="miniBoard" class="edit-board"></div><div class="palette-side"><p class="hint">Choose a piece, then select a square.</p>'+
  '<div class="palette">'+choices+'</div><div class="pair"><button class="sub-btn" id="editFlip">'+icon('flip',17)+(review?'Reverse position':'Flip board')+'</button><button class="sub-btn" id="clearEdit">Clear</button></div>'+
  '<label class="field">Side to move<select id="editTurn"><option value="w">White</option><option value="b">Black</option></select></label>'+
  '<fieldset class="castle"><legend>Castling rights</legend>'+['K','Q','k','q'].map((k,i)=>'<label><input type="checkbox" data-right="'+k+'">'+['White O-O','White O-O-O','Black O-O','Black O-O-O'][i]+'</label>').join('')+'</fieldset></div></div>'+
  '<p id="editError" class="error" role="alert"></p><div class="dialog-actions"><button class="action outline" id="editCancel">Cancel</button><button class="action gold" id="editApply">Analyse position</button></div>','editor');
 $('editTurn').value=t;
 function renderEdit(){
  $('miniBoard').innerHTML=cells.map((_,i)=>{
   const idx=pointOfView?63-i:i;const char=cells[idx],sq=sqAt(idx);
   return tileHtml(i,sq,getCode(char),weak.includes(idx)?'uncertain':'','aria-label="'+sq+' '+(char==='.'?'empty':COLORS[sideOf(char)]+' '+TYPES[char.toLowerCase()])+'"');
  }).join('');
  const valid=Reader.inferCastling(fromCells(cells));
  document.querySelectorAll('[data-right]').forEach(el=>{el.disabled=!valid.includes(el.dataset.right);el.checked=!el.disabled&&rights.includes(el.dataset.right)});
  document.querySelectorAll('[data-pen]').forEach(el=>el.setAttribute('aria-pressed',String(el.dataset.pen===pen)));
  $('editError').textContent='';
 }
 $('miniBoard').onclick=e=>{
  const sq=e.target.closest('[data-square]')?.dataset.square;if(!sq)return;
  const idx=sqIndex(sq);cells[idx]=pen;weak=weak.filter(i=>i!==idx);changed=true;renderEdit();
 };
 document.querySelector('.palette').onclick=e=>{const code=e.target.closest('[data-pen]')?.dataset.pen;if(code){pen=code;renderEdit()}};
 $('editFlip').onclick=()=>{
  if(review){cells.reverse();weak=weak.map(k=>63-k);rights=Reader.inferCastling(fromCells(cells));changed=true}
  pointOfView=!pointOfView;renderEdit();
 };
 $('clearEdit').onclick=()=>{cells.fill('.');rights='-';weak=[];changed=true;renderEdit()};
 function castling(){return Array.from(document.querySelectorAll('[data-right]:checked')).map(el=>el.dataset.right).join('')||'-'}
 document.querySelectorAll('[data-right]').forEach(el=>el.onchange=()=>{rights=castling()});
 $('editCancel').onclick=()=>$('modal').close();
 $('editApply').onclick=()=>{
  const turn=$('editTurn').value,keep=!changed&&t===turn;
  const next=[fromCells(cells),turn,castling(),keep?ep:'-',keep?hm:'0',fm].join(' ');
  const err=invalidPosition(next);if(err){$('editError').textContent=err;return}
  if(next===game.fen()&&pointOfView===flipped){$('modal').close();return}
  replacePosition(next,[],pointOfView);
 };
 renderEdit();
}
$('edit').onclick=()=>setupBoard();
function normalizeFen(value){
 const parts=value.trim().split(/\s+/);
 if(!/^[1-8pnbrqkPNBRQK/]+$/.test(parts[0]))return '';
 if(parts.length===1)parts.push('w');
 if(parts.length===2)parts.push(Reader.inferCastling(parts[0])||'-');
 if(parts.length===3)parts.push('-');
 if(parts.length===4)parts.push('0','1');
 return parts.join(' ');
}
function fenModal(value=''){
 modal('Load FEN','<label class="field">Paste a FEN string<textarea spellcheck="false" id="fen" rows="3" placeholder="rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq - 0 1"></textarea></label><p class="error" id="fenError" role="alert"></p><div class="dialog-actions"><button class="action outline" id="fenCurrent">Use current</button><button class="action gold" id="fenApply">Analyse position</button></div>');
 $('fen').value=value;$('fen').focus();
 $('fenCurrent').onclick=()=>{$('fen').value=game.fen();$('fen').select()};
 $('fenApply').onclick=()=>{
  const fen=normalizeFen($('fen').value);const err=fen?invalidPosition(fen):'Enter a valid chess position.';
  if(err){$('fenError').textContent=err;return}
  replacePosition(fen,[],flipped)
 };
 $('fen').onkeydown=e=>{if(e.key==='Enter'){e.preventDefault();$('fenApply').click()}};
}
$('fenBtn').onclick=()=>fenModal();
$('copy').onclick=async()=>{
 const fen=game.fen();
 try{await navigator.clipboard.writeText(fen);toast('FEN copied')}
 catch{modal('Copy FEN','<p class="hint">Select and copy the position below.</p><textarea id="currentFen" rows="3" readonly>'+safe(fen)+'</textarea>');$('currentFen').select()}
};
const themes={blue:['#e7edf3','#577fa5','#bbcf9a','#96b886'],forest:['#ebedce','#719271','#e0e98c','#acbb59'],walnut:['#f0d9b5','#b68865','#e9df7b','#c6a453'],slate:['#d9dce3','#778095','#cad4ad','#9eb086']};
function applyPrefs(){
 if(!themes[prefs.theme])prefs.theme='blue';
 themes[prefs.theme].forEach((v,i)=>document.documentElement.style.setProperty(['--light','--dark','--from','--to'][i],v));
 document.documentElement.classList.toggle('green-arrows',prefs.green);
 $('depth').value=prefs.depth;switchState('draw',prefs.arrows);syncPlayUI();
}
function settings(){
 modal('Board settings','<h3>Board colour</h3><div class="themes">'+Object.entries(themes).map(([name,[a,b]])=>'<button data-theme="'+name+'"><i style="--a:'+a+';--b:'+b+'"></i>'+name+'</button>').join('')+'</div>'+
 [['coords','Coordinates'],['rank','Number the arrows'],['green','Use green for all arrows'],['legal','Show legal moves']].map(([key,label])=>'<div class="setting">'+label+'<button class="toggle" role="switch" aria-label="'+label+'" data-pref="'+key+'" aria-checked="'+prefs[key]+'"></button></div>').join('')+
 '<p class="hint">Stockfish 19 Lite runs on this device. Scores are shown from White’s perspective. A positive score favours White.</p>'+
 '<div class="pair"><button id="demo" class="sub-btn">Load example position</button><a id="credits" target="_blank" rel="noopener" href="notices.txt">Licences</a></div>');
 if(window.bundledAsset)$('credits').href=asset('notices.txt');
 const buttons=document.querySelectorAll('[data-theme]');
 const show=()=>buttons.forEach(el=>el.setAttribute('aria-pressed',String(el.dataset.theme===prefs.theme)));
 buttons.forEach(el=>el.onclick=()=>{prefs.theme=el.dataset.theme;applyPrefs();storeState();show()});show();
 document.querySelectorAll('[data-pref]').forEach(el=>el.onclick=()=>{
  const key=el.dataset.pref;prefs[key]=!prefs[key];el.setAttribute('aria-checked',String(prefs[key]));applyPrefs();storeState();renderBoard();drawLines();
 });
 $('demo').onclick=()=>replacePosition(DEFAULT_POSITION,DEMO,false,'Example loaded');
}
$('settings').onclick=settings;
const mac=/Mac|iPhone|iPad/.test(navigator.platform),pasteKey=mac?'⌘ V':'Ctrl V';
document.querySelectorAll('.pastekey').forEach(el=>el.textContent=pasteKey);
function shortcuts(){
 modal('Keyboard shortcuts',[[pasteKey,'Paste screenshot or FEN'],['← / →','Previous or next move'],['Home / End','First or last position'],['1 / 2 / 3','Play a suggested move'],['F','Flip the board'],['A','Toggle arrows'],['E','Edit position'],['Space','Toggle analysis'],['Esc','Cancel selection'],['?','Keyboard shortcuts']].map(([key,label])=>'<div class="keyline">'+label+'<kbd>'+key+'</kbd></div>').join(''));
}
$('shortcuts').onclick=shortcuts;
document.addEventListener('keydown',e=>{
 if(e.metaKey||e.ctrlKey||e.altKey||$('modal').open)return;
 if(e.key==='Escape'){clearDrag();selectSq('');clearPromotion();return}
 if(queuedPromotion||e.target.matches('textarea,input,select')||e.key===' '&&e.target.matches('button'))return;
 const action={ArrowLeft:()=>go(cursor-1),ArrowRight:()=>go(cursor+1),Home:()=>go(0),End:()=>go(moves.length),' ':toggleEngine,f:flip,a:toggleArrows,e:()=>setupBoard(),'?':shortcuts}[e.key.length===1?e.key.toLowerCase():e.key];
 if(action){e.preventDefault();action();return}
 if(/^[123]$/.test(e.key))$('variations').querySelectorAll('.line')[Number(e.key)-1]?.click();
});
function pastePrompt(message){
 modal('Import screenshot','<div class="paste-prompt">'+icon('photo',35)+'<p>'+message+'</p><button class="action gold" id="browse">'+icon('upload',17)+'Choose image</button></div><p class="hint">Use a clear, straight-on screenshot with all 64 squares visible. Images are processed on this device.</p>');
 $('browse').onclick=()=>$('file').click();
}
async function importImage(blob){
 if(!blob||!/^image\/(png|jpeg|webp|avif|bmp|gif|x-png)$/i.test(blob.type)){pastePrompt('Choose a PNG, JPG or WebP screenshot.');return}
 if(blob.size>35000000){pastePrompt('Choose an image under 35 MB.');return}
 const id=++scanToken;
 modal('Reading the board','<div class="reading"><i></i>Recognising pieces on your device…</div>');
 try{
  const res=await readBoard(blob);
  if(id!==scanToken)return;
  if(!res){pastePrompt('No complete board found. Crop around the board and paste again.');return}
  if(!res.reliable||res.weak.length||invalidPosition(res.fen)){setupBoard(res.fen,res.flipped,res);return}
  const turn=COLORS[res.fen.split(' ')[1]];
  replacePosition(res.fen,[],res.flipped,'Screenshot loaded · '+turn+' to move');
  if(matchMedia('(max-width: 899px)').matches)$('boardWrap').scrollIntoView({block:'center'});
 }catch(err){
  console.warn('Image recognition',err);
  if(id===scanToken)pastePrompt('This image could not be read. Try a clear PNG or JPG of the whole board.');
 }
}
async function pasteImage(){
 try{
  const items=await navigator.clipboard.read();
  for(const item of items){const type=item.types.find(value=>value.startsWith('image/'));if(type){await importImage(await item.getType(type));return}}
  for(const item of items)if(item.types.includes('text/plain')){
   const input=await (await item.getType('text/plain')).text();if(tryFen(input))return;
  }
 }catch{}
 pastePrompt('Copy a board screenshot, then press <kbd>'+pasteKey+'</kbd> anywhere on this page.');
}
function tryFen(text){
 if(!text||text.length>300||text.split('/').length!==8)return false;
 const fen=normalizeFen(text);
 if(!fen)return false;
 if(invalidPosition(fen))fenModal(text);else replacePosition(fen,[],flipped,'FEN loaded');
 return true;
}
$('paste').onclick=$('mobilePaste').onclick=pasteImage;
$('upload').onclick=()=>$('file').click();
$('file').onchange=e=>{const blob=e.target.files[0];if(blob)importImage(blob);e.target.value=''};
window.addEventListener('paste',e=>{
 const data=e.clipboardData;if(!data)return;
 const image=Array.from(data.items).find(i=>i.type.startsWith('image/'))?.getAsFile();
 if(image){e.preventDefault();importImage(image)}
 else if(!e.target.matches('textarea,input')&&tryFen(data.getData('text/plain')))e.preventDefault();
});
let over=0;
window.addEventListener('dragenter',e=>{if(e.dataTransfer.types.includes('Files')){e.preventDefault();over++;$('drop').hidden=false}});
window.addEventListener('dragover',e=>{if(e.dataTransfer.types.includes('Files'))e.preventDefault()});
window.addEventListener('dragleave',()=>{over=Math.max(0,over-1);if(!over)$('drop').hidden=true});
window.addEventListener('drop',e=>{e.preventDefault();over=0;$('drop').hidden=true;const f=e.dataTransfer.files[0];if(f)importImage(f)});
window.addEventListener('blur',()=>{clearDrag();over=0;$('drop').hidden=true});
applyPrefs();
const savedGame=saved();
try{
 if(savedGame.base&&!invalidPosition(savedGame.base))restore(savedGame);
 else replacePosition(DEFAULT_POSITION,DEMO,false,'');
}catch{replacePosition(DEFAULT_POSITION,DEMO,false,'')}
