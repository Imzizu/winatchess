'use strict';
// The portable export provides the same files as blob URLs. No position or image is sent over the network.
function asset(file){return window.bundledAsset?window.bundledAsset(file):new URL('lib/'+file,document.baseURI).href}
let recognizer;
async function inference(){
 if(!recognizer){
  ort.env.wasm.numThreads=1;ort.env.wasm.proxy=false;ort.env.logLevel='error';
  ort.env.wasm.wasmPaths={mjs:asset('ort-wasm-simd-threaded.mjs'),wasm:asset('ort-wasm-simd-threaded.wasm')};
  recognizer=ort.InferenceSession.create(asset('chess-tiles-v2.onnx'),{executionProviders:['wasm']}).catch(e=>{recognizer=undefined;throw e});
 }
 return recognizer;
}
function midpoint(values){const sorted=values.slice().sort((a,b)=>a-b);return sorted[sorted.length>>1]}
function bgColor(rgba,w,h,X,Y,dx,dy){
 const freq=new Map();
 for(let j=2;j<34;j+=2)for(let i=2;i<34;i+=2){
  if(i>5&&j>5&&i<30&&j<30)continue;
  const x=Math.round(X+dx*i/36),y=Math.round(Y+dy*j/36);
  if(x<0||y<0||x>=w||y>=h)continue;
  const k=4*(x+y*w),r=rgba[k],g=rgba[k+1],b=rgba[k+2],pack=(r>>4)*256+(g>>4)*16+(b>>4);
  if(!freq.has(pack))freq.set(pack,[0,0,0,0]);
  const f=freq.get(pack);f[0]+=r;f[1]+=g;f[2]+=b;f[3]++;
 }
 const top=Array.from(freq.values()).sort((a,b)=>b[3]-a[3])[0]||[128,128,128,1];
 return top.slice(0,3).map(t=>Math.round(t/top[3]));
}
function colourDistance(a,b){return Math.hypot(...a.map((c,i)=>c-b[i]))}
// Remove vivid arrows, rating marks and number badges before a second recognition pass.
// Preserve the ordinary highlights on the last move's two squares.
function boardInfo(data,width,height,box,gray){
 const dx=(box.x1-box.x0)/8,dy=(box.y1-box.y0)/8;
 const clean={width,height,data:gray.data.slice()},backgrounds=[],mask=new Uint8Array(width*height);
 let removed=0;
 for(let n=0;n<64;n++){
  const x0=box.x0+n%8*dx,y0=box.y0+Math.floor(n/8)*dy;
  const bg=bgColor(data,width,height,x0,y0,dx,dy);backgrounds.push(bg);
  const grayBg=.299*bg[0]+.587*bg[1]+.114*bg[2];
  let bright=0;
  const xa=Math.max(0,Math.round(x0)),xb=Math.min(width,Math.round(x0+dx)),ya=Math.max(0,Math.round(y0)),yb=Math.min(height,Math.round(y0+dy));
  for(let y=ya;y<yb;y++)for(let x=xa;x<xb;x++){
   const p=y*width+x,k=p*4,r=data[k],g=data[k+1],b=data[k+2];
   if(Math.max(r,g,b)-Math.min(r,g,b)<52)continue;
   if(Math.abs(r-bg[0])+Math.abs(g-bg[1])+Math.abs(b-bg[2])<86)continue;
   mask[p]=1;clean.data[p]=grayBg;removed++;bright++;
  }
  if(bright<.021*dx*dy)continue;
  // A round destination badge can include a white border, a dark digit and a shadow.
  // Test a ring inside it, leaving real pieces under off-centre capture marks intact.
  let ring=0;
  for(let k=0;k<24;k++){
   const angle=k*Math.PI/12;
   const px=Math.round(x0+dx*(.5+.125*Math.cos(angle))),py=Math.round(y0+dy*(.5+.125*Math.sin(angle)));
   if(mask[py*width+px])ring++;
  }
  const badge=ring>=13;
  // Fill small dark text islands surrounded by the removed marker.
  for(let y=ya;y<yb;y++)for(let x=xa;x<xb;x++){
   const p=y*width+x;if(mask[p])continue;
   if(badge&&((x-x0)/dx-.5)**2+((y-y0)/dy-.5)**2<.26**2){clean.data[p]=grayBg;continue}
   if(Math.abs(gray.data[p]-grayBg)<10)continue;
   let covered=0;
   for(let d=0;d<8;d++){
    const angle=d*Math.PI/4;
    for(const r of [.04,.09,.14,.19,.24]){
     const X=Math.round(x+Math.cos(angle)*dx*r),Y=Math.round(y+Math.sin(angle)*dy*r);
     if(X<xa||X>=xb||Y<ya||Y>=yb)break;
     if(mask[Y*width+X]){covered++;break}
    }
   }
   if(covered>=6||badge&&covered>=2)clean.data[p]=grayBg;
  }
 }
 const parity=n=>(n+Math.floor(n/8))%2;
 const avg=[0,1].map(color=>[0,1,2].map(channel=>midpoint(backgrounds.filter((_,i)=>parity(i)===color).map(bg=>bg[channel]))));
 const highlights=[];
 backgrounds.forEach((bg,i)=>{if(colourDistance(bg,avg[parity(i)])>43)highlights.push(i)});
 return {clean,removed,highlights};
}
async function readBoard(blob){
 const bmp=await createImageBitmap(blob);
 const scale=Math.min(1,1600/Math.max(bmp.width,bmp.height));
 const width=Math.round(bmp.width*scale),height=Math.round(bmp.height*scale);
 if(Math.min(width,height)<96){bmp.close();return null}
 const canvas=document.createElement('canvas');canvas.width=width;canvas.height=height;
 const ctx=canvas.getContext('2d',{willReadFrequently:true});
 ctx.fillStyle='#fff';ctx.fillRect(0,0,width,height);ctx.drawImage(bmp,0,0,width,height);bmp.close();
 const {data}=ctx.getImageData(0,0,width,height);
 const session=await inference(),gray=Reader.rgbaToGray(data,width,height);
 async function classify(frame,box){
  const input=Reader.extractTiles(frame,box);
  const output=await session.run({tiles:new ort.Tensor('float32',input,[64,1024])});
  return Reader.probsToPlacement(output.probs.data);
 }
 let scan=await Reader.recognizeGray(gray,box=>classify(gray,box));
 if((!scan||!scan.plausible)&&Math.abs(width/height-1)<.02){
  const corners={x0:0,y0:0,x1:width,y1:height};
  if(Reader.boardness(gray,corners)>.72){
   const alt=await classify(gray,corners);
   if(!scan||alt.meanConfidence>scan.meanConfidence)scan={...alt,corners,reliable:alt.minConfidence>.74};
  }
 }
 if(!scan||scan.meanConfidence<.60||scan.placement==='8/8/8/8/8/8/8/8')return null;
 const {clean,removed,highlights}=boardInfo(data,width,height,scan.corners,gray);
 if(removed>Math.pow((scan.corners.x1-scan.corners.x0)/8,2)*.02){
  const extra=await classify(clean,scan.corners);
  if(extra.meanConfidence>=scan.meanConfidence-.004&&extra.placement.includes('K')&&extra.placement.includes('k')){
   scan={...scan,...extra,reliable:extra.minConfidence>=.7};
  }
 }
 const cells=toCells(scan.placement),{orientation,placement}=Reader.resolveOrientation(scan.placement);
 const flipped=orientation==='black',weak=[];
 scan.confidences.forEach((v,i)=>{if(v<.78){const k=i^56;weak.push(flipped?63-k:k)}});
 let turn=flipped?'b':'w',lastMove=false;
 if(highlights.length===2){
  const on=highlights.filter(i=>cells[i]!=='.');
  if(on.length===1){turn=sideOf(cells[on[0]])==='w'?'b':'w';lastMove=true}
 }
 const rights=Reader.inferCastling(placement)||'-';
 const build=t=>placement+' '+t+' '+rights+' - 0 1';
 if(invalidPosition(build(turn))&&!invalidPosition(build(turn==='w'?'b':'w')))turn=turn==='w'?'b':'w';
 return {fen:build(turn),flipped,weak,reliable:scan.reliable,lastMove};
}
