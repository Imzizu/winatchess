'use strict';
// A reference is either a legal move in the frozen PV or a board location.
// Model text never supplies the coordinates of a move or any markup.
const Annotations=(()=>{
 const square=/^[a-h][1-8]$/;
 const normal=s=>s.replace(/0/g,'O').replace(/[+#?!]+$/,'');
 function replay(fen,line){
  const board=new Rules.Chess(fen),steps=[];
  for(const uci of line.pv){
   try{
    const move=board.move({from:uci.slice(0,2),to:uci.slice(2,4),promotion:uci[4]});
    steps.push({kind:'move',from:move.from,to:move.to,san:move.san,piece:move.piece,
     before:move.before,after:move.after,afterSan:steps.at(-1)?.san,ply:steps.length+1,color:move.color});
   }catch{break}
  }
  return steps;
 }
 function range(a,b){
  const dx=b.charCodeAt(0)-a.charCodeAt(0),dy=+b[1]-a[1];
  if(dx&&dy&&Math.abs(dx)!==Math.abs(dy))return null;
  return Array.from({length:1+Math.max(Math.abs(dx),Math.abs(dy))},(_,i)=>
   String.fromCharCode(a.charCodeAt(0)+Math.sign(dx)*i)+(+a[1]+Math.sign(dy)*i));
 }
 function squares(text,steps,context){
  const [a,b]=text.split(/[-–—]/);
  if(!square.test(a)||b&&!square.test(b))return null;
  const cells=b?range(a,b):[a];
  if(!cells)return null;
  const piece=context?.toLowerCase(),type={pawn:'p',knight:'n',bishop:'b',rook:'r',queen:'q',king:'k'}[piece];
  let before,afterSan;
  if(type&&steps.length&&new Rules.Chess(steps[0].before).get(a)?.type!==type){
   const arrival=steps.find(m=>m.to===a&&new Rules.Chess(m.after).get(a)?.type===type);
   before=arrival?.after;
   afterSan=arrival?.san;
  }
  return {kind:'square',cells,before,afterSan};
 }
 function tokens(text,steps,alternatives=[]){
  const result=[];
  const pattern=/\[\[([^\]\r\n]{1,32})\]\]|\b(?:[a-h][1-8][-–—][a-h][1-8]|(?:O-O(?:-O)?|0-0(?:-0)?|[KQRBN][a-h]?[1-8]?x?[a-h][1-8]|(?:[a-h]x)?[a-h][1-8](?:=[QRBN])?)[+#]?)(?![a-zA-Z0-9])/g;
  let end=0;
  for(const match of text.matchAll(pattern)){
   const left=text.slice(0,match.index),right=text.slice(match.index+match[0].length);
   const tagged=match[1]!==undefined,inner=match[1]??match[0];
   const explicit=inner.match(/^(\d{1,2}):(.+)$/);
   let label=explicit?explicit[2]:inner,ref=null;
   const piece=right.match(/^[\s-]*(pawn|knight|bishop|rook|queen|king)\b/i)?.[1]||
    left.match(/\b(pawn|knight|bishop|rook|queen|king)\s+(?:on|at|from)\s*$/i)?.[1];
   const isLocation=piece||/\b(?:on|at|from|controls?|defends?|targets?|square|attacks?|protects?|covers?|towards?)\s*$/i.test(left)||
    /^[ -]+(?:square|outpost|diagonal|file|weakness)\b/i.test(right);
   if(explicit){
    const step=steps[Number(explicit[1])-1];
    if(step&&normal(step.san)===normal(label))ref=step;
   }
   if(!ref&&!(square.test(label)&&(piece||(!explicit&&(tagged||isLocation))))){
    const hits=steps.filter(m=>normal(m.san)===normal(label));
    if(hits.length===1)ref=hits[0];
    if(!hits.length){
     const others=alternatives.filter(m=>normal(m.san)===normal(label));
     // Two lines may share a prefix. Never pick between different positions.
     if(others.length&&others.every(m=>m.before===others[0].before&&m.from===others[0].from)){
      ref={...others[0],alternative:true};
     }
    }
   }
   if(!ref&&!explicit&&/^[a-h][1-8](?:[-–—][a-h][1-8])?$/.test(label))ref=squares(label,steps,piece);
   if(ref?.kind==='move')label=ref.san;
   if(match.index>end)result.push({label:text.slice(end,match.index)});
   result.push({label,ref});end=match.index+match[0].length;
  }
  if(end<text.length)result.push({label:text.slice(end)});
  return result;
 }
 const wrap=document.getElementById('boardWrap'),overlay=document.getElementById('coachOverlay');
 const meta=document.getElementById('coachMeta'),board=document.getElementById('board');
 const panel=document.getElementById('coachPanel'),output=document.getElementById('coachOutput');
 const prev=document.getElementById('coachPrev'),next=document.getElementById('coachNext');
 const references=new WeakMap();
 let active=null,anchor=null,pinned=null,hovered=null,focused=null,originalMeta=null;
 let exitFrame=0,cleanupTimer=0;
 const items=()=>Array.from(panel.querySelectorAll('.board-ref'));
 function refresh(){
  const all=items(),i=all.indexOf(anchor);
  prev.disabled=i<=0;next.disabled=i<0||i===all.length-1;
  for(const node of all)node.setAttribute('aria-pressed',String(node===pinned));
 }
 // Render the difference per square. Keep the real board and its pieces intact,
 // fading only pieces that disappear, arrive or change in the preview position.
 function positionPieces(position,marks=[],immediate=false){
  clearTimeout(cleanupTimer);
  wrap.classList.toggle('coach-fading',!immediate);
  const highlighted=new Set(marks),changes=[];
  for(const tile of board.children){
   const sq=tile.dataset.square;
   tile.classList.toggle('coach-highlight',highlighted.has(sq));
   if(immediate){
    for(const node of tile.querySelectorAll('.coach-preview-piece'))node.remove();
    tile.querySelector('.piece')?.classList.remove('coach-piece-hidden');
    continue;
   }
   const p=position.get(sq),desired=p?p.color+p.type:'';
   const pieces=Array.from(tile.querySelectorAll('.piece'));
   const code=node=>node.querySelector('use')?.getAttribute('href')?.slice(1);
   let visible=desired&&pieces.find(node=>code(node)===desired);
   if(desired&&!visible){
    tile.insertAdjacentHTML('beforeend',fig(desired,'coach-preview-piece coach-piece-hidden'));
    visible=tile.lastElementChild;pieces.push(visible);
   }
   for(const node of pieces)changes.push([node,node!==visible]);
  }
  if(immediate)return;
  // Commit newly inserted pieces at zero opacity before revealing them.
  if(changes.length)void board.offsetWidth;
  for(const [node,hidden] of changes)node.classList.toggle('coach-piece-hidden',hidden);
  cleanupTimer=setTimeout(()=>{
   for(const node of board.querySelectorAll('.coach-preview-piece.coach-piece-hidden'))node.remove();
   wrap.classList.remove('coach-fading');
  },170);
 }
 function display(node,immediate=false){
  if(node===active&&!immediate)return;
  if(node&&(drag||queuedPromotion))return;
  active?.classList.remove('previewing');active=node;
  const ref=node&&references.get(node);
  if(originalMeta!==null){meta.textContent=originalMeta;originalMeta=null}
  const future=!!(ref?.before&&ref.before!==game.fen());
  const position=future?new Rules.Chess(ref.before):game;
  wrap.classList.toggle('annotating',!!ref);
  wrap.classList.toggle('future-preview',future);
  const marks=ref?(ref.kind==='move'?[ref.from,ref.to]:ref.cells):[];
  positionPieces(position,marks,immediate);
  if(future){
   originalMeta=meta.textContent;
   meta.textContent=(ref.alternative?'Alternative after ':'Preview after ')+ref.afterSan+' · '+(position.turn()==='w'?'White':'Black')+' to move';
  }
  if(ref?.kind==='move'){
   const layout=BoardArrows.layout(ref.from,ref.to,ref.piece==='n',flipped);
   // Castling is represented by the king's single legal move, like Stockfish.
   const {path}=BoardArrows.shape(layout,{blocked:!!position.get(ref.to),color:'var(--coach-arrow)',className:'purple-arrow'});
   overlay.innerHTML=path;overlay.removeAttribute('hidden');
   overlay.classList.remove('arrows-enter');
   void overlay.getBoundingClientRect();
   overlay.classList.add('arrows-enter');
  }else{
   overlay.setAttribute('hidden','');overlay.replaceChildren();
  }
  node?.classList.add('previewing');
 }
 function update(){cancelAnimationFrame(exitFrame);exitFrame=0;display(hovered||focused||pinned)}
 function deferUpdate(){cancelAnimationFrame(exitFrame);exitFrame=requestAnimationFrame(update)}
 function clear(immediate=false){
  cancelAnimationFrame(exitFrame);exitFrame=0;
  hovered=focused=pinned=null;
  // Board changes need synchronous cleanup. Ordinary dismissal crossfades.
  if(active||immediate)display(null,immediate);
  refresh();
 }
 function reset(){clear(true);anchor=null;refresh()}
 function choose(node){
  if(!node)return;
  anchor=pinned=node;hovered=focused=null;
  update();refresh();
 }
 function start(){choose(items()[0])}
 function navigate(dir){
  const all=items(),i=all.indexOf(anchor),node=all[i+dir];
  if(!node||i<0)return;
  choose(node);
  if(output.contains(node)){
   const card=output.getBoundingClientRect(),rect=node.getBoundingClientRect();
   if(rect.top<card.top)output.scrollTop-=card.top-rect.top+4;
   else if(rect.bottom>card.bottom)output.scrollTop+=rect.bottom-card.bottom+4;
  }
 }
 prev.addEventListener('click',()=>navigate(-1));
 next.addEventListener('click',()=>navigate(1));
 function link(label,ref){
  const node=document.createElement('button');
  node.type='button';node.className='board-ref';node.textContent=label;
  node.dataset.reference=ref.kind;
  node.setAttribute('aria-label',ref.kind==='move'?'Preview '+label+' from '+ref.from+' to '+ref.to:'Highlight '+label);
  node.setAttribute('aria-pressed','false');references.set(node,ref);
  node.addEventListener('pointerenter',e=>{if(e.pointerType==='mouse'){hovered=node;update()}});
  node.addEventListener('pointerleave',e=>{if(e.pointerType==='mouse'&&hovered===node){hovered=null;deferUpdate()}});
  let touching=false;
  node.addEventListener('pointerdown',e=>{touching=e.pointerType==='touch'||e.pointerType==='pen'});
  node.addEventListener('pointercancel',()=>{touching=false});
  node.addEventListener('focus',()=>{if(!touching&&node.matches(':focus-visible')){focused=node;update()}});
  node.addEventListener('blur',()=>{if(focused===node){focused=null;deferUpdate()}});
  node.addEventListener('click',e=>{
   if(touching||e.pointerType==='touch'||e.pointerType==='pen'||(e.detail&&matchMedia('(hover:none)').matches)){
    touching=false;
    if(pinned===node)clear();else choose(node);
   }else choose(node);
  });
  return node;
 }
 function write(parent,text,steps,alternatives){
  for(const {label,ref} of tokens(text,steps,alternatives))parent.append(ref?link(label,ref):document.createTextNode(label));
 }
 document.addEventListener('pointerdown',e=>{
  if(active&&!e.target.closest('#coachPanel .board-ref,#coachPanel .coach-nav'))clear(board.contains(e.target));
 },true);
 document.addEventListener('keydown',e=>{if(active&&e.key==='Escape'){clear();e.stopPropagation()}},true);
 window.addEventListener('blur',()=>clear());
 window.addEventListener('resize',()=>clear());
 return {clear,reset,start,refresh,write,replay,link,tokens};
})();
