'use strict';
// Search by role, so limited opponent strength never affects player assistance.
const PlayMode=(()=>{
 const levels={
  casual:{label:'Casual',elo:1320,milliseconds:650},
  challenge:{label:'Challenging',elo:1800,milliseconds:900},
  full:{label:'Full',elo:null,milliseconds:1600}
 };
 function profile(purpose,level='challenge'){
  const opponent=purpose==='opponent',setting=levels[level]||levels.challenge;
  return {
   multipv:opponent?1:3,skill:20,limit:opponent&&setting.elo!==null,
   elo:opponent?setting.elo:null,milliseconds:opponent?setting.milliseconds:null
  };
 }
 function phase({on,reviewing,modal,turn,side,hints,revealed,analysisEnabled,terminal}){
  if(terminal)return 'terminal';
  if(!on)return analysisEnabled?'analysis':'analysis-paused';
  if(modal)return 'modal';
  if(reviewing)return 'review';
  if(turn!==side)return 'opponent';
  if(hints==='off')return 'off';
  if(hints==='request'&&!revealed)return 'request';
  return 'hint';
 }
 const isHint=phase=>phase==='hint'||phase==='analysis';
 const hiddenHints=phase=>phase==='off'||phase==='request';
 function searchPurpose(context){
  const p=phase(context);
  return context.compliment&&hiddenHints(p)?'compliment':p;
 }
 function complimentRank(context,snapshot,fen,uci){
  if(!context.compliment||context.hintsSeen||!hiddenHints(phase(context))||snapshot?.fen!==fen)return 0;
  return snapshot.batch.slice(0,3).findIndex(line=>line.pv[0]===uci)+1;
 }
 function canCommit({on,reviewing,modal,turn,side,terminal},computer=false){
  if(terminal||modal)return false;
  if(!on)return !computer;
  if(reviewing)return false;
  return computer?turn!==side:turn===side;
 }
 // Undo is destructive; only enable it at the live end of the move history.
 function undoIndex(moves,cursor,on,side){
  if(!cursor||cursor!==moves.length)return null;
  if(!on)return cursor-1;
  for(let i=cursor-1;i>=0;i--)if(moves[i].color===side)return i;
  return null;
 }
 return {levels,profile,phase,isHint,hiddenHints,searchPurpose,complimentRank,canCommit,undoIndex};
})();
