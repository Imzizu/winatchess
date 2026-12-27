'use strict';
// Both the engine and coach use the same arrow silhouette and board geometry.
const BoardArrows=(()=>{
 const fmt=n=>Math.round(n*100)/100;
 const pt=(x,y)=>fmt(x)+' '+fmt(y);
 function xy(sq,flip){
  let i=(8-Number(sq[1]))*8+sq.charCodeAt(0)-97;
  if(flip)i=63-i;
  return [50+i%8*100,50+Math.floor(i/8)*100];
 }
 function layout(from,to,isKnight,flip){
  const [x,y]=xy(from,flip),[tx,ty]=xy(to,flip);
  const dx=tx-x,dy=ty-y,len=Math.hypot(dx,dy);
  const knight=isKnight&&Math.abs(dx*dy)===20000;
  const horizontal=knight&&Math.abs(dx)>Math.abs(dy);
  const ux=knight?(horizontal?0:Math.sign(dx)):dx/len;
  const uy=knight?(horizontal?Math.sign(dy):0):dy/len;
  return {from,to,x,y,tx,ty,dx,dy,ux,uy,len,knight,horizontal};
 }
 function shape({x,y,tx,ty,dx,dy,ux,uy,knight,horizontal},{lane=0,blocked=false,color,alpha=.89,className='candidate'}){
  tx-=uy*lane;ty+=ux*lane;
  const tip=blocked?-7:28,endX=tx+ux*tip,endY=ty+uy*tip;
  const head=46,join=39;
  const baseX=endX-ux*join,baseY=endY-uy*join;
  let shaft;
  if(knight){
   const bx=horizontal?tx:x,by=horizontal?y:ty;
   const ax=horizontal?Math.sign(dx):0,ay=horizontal?0:Math.sign(dy);
   const bend=16;
   shaft='M '+pt(x+ax*21,y+ay*21)+' L '+pt(bx-ax*bend,by-ay*bend)+
    ' Q '+pt(bx,by)+' '+pt(bx+ux*bend,by+uy*bend)+' L '+pt(baseX,baseY);
  }else{
   shaft='M '+pt(x+ux*21-uy*lane,y+uy*21+ux*lane)+' L '+pt(baseX,baseY);
  }
  const angle=Math.atan2(uy,ux)*180/Math.PI;
  const arrowHead='M -'+head+' -27 Q -'+head+' -31 -41 -28 L -2 -3 Q 3 0 -2 3 L -41 28 Q -'+head+' 31 -'+head+' 27 Z';
  const path='<g class="'+className+'" opacity="'+alpha+'" style="color:'+color+'">'+
   '<path d="'+shaft+'" fill="none" stroke="currentColor" stroke-width="23" stroke-linejoin="round" stroke-linecap="round"/>'+
   '<path d="'+arrowHead+'" transform="translate('+pt(endX,endY)+') rotate('+fmt(angle)+')" fill="currentColor"/>'+
   '</g>';
  return {path,nx:fmt(endX-ux*30),ny:fmt(endY-uy*30)};
 }
 return {layout,shape};
})();
