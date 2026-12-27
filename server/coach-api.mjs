// Single-purpose move explanation endpoint. All model credentials stay server-side.
const MODEL_DEFAULT = "google/gemini-helium";
const UCI = /^[a-h][1-8][a-h][1-8][qrbn]?$/;
const MAX_BODY = 8192;
const MAX_ACTIVE = 2;
const activeUsers = new Map();
const COACH_PROMPT = `You are a precise chess coach explaining a specific move that Stockfish has already evaluated. You are NOT choosing a move.
Use the supplied FEN, side to move, selected move, legal principal variation, evaluation, and competing Stockfish lines. The evaluation is FROM WHITE'S PERSPECTIVE; for Black, lower is better. Do not claim that you know Stockfish's internal reasoning; explain the likely chess reasons supported by the position and line.
Lead with the single most important concrete reason this move works: a tactical threat, forced defence, winning material, a specific square/file or king-safety issue. Prefer concrete moves, targets and threats over vague principles. If the key is a quiet move, identify exactly what it improves or prevents. Explain the selected move even if another candidate ranks higher. Where helpful cite a short legal fragment from the supplied line as evidence; make clear whose moves are whose. Only cite tactics you can establish from the supplied position and variation; never hallucinate a piece, illegal continuation, forced mate or material win. If the evidence is insufficient, acknowledge what is uncertain instead of inventing an answer.
Give both bullets a concrete board reference where useful. Mark every MOVE in the selected principal variation as [[ply:SAN]], copying its exact one-based ply and san fields. For example, if the line starts e4, c5, Nf3, write "After [[2:c5]], [[3:Nf3]] prepares d4." Never invent a ply. Only reference moves from the selected line. Mark SQUARES including pawn or piece locations and target squares as [[e4]], for example "attacks the [[f6]] knight" or "defends the pawn on [[e4]]". For a diagonal or file use a range such as [[a2-g8]]. Name important pieces by their current squares. Do not mix up a pawn move like [[1:e4]] and the square [[e4]]. The app renders these references as interactive text.
Return exactly TWO compact bullet points, each 8–14 words, maximum 28 visible words total. The first states the strongest concrete reason; the second gives a distinct supporting reason or short verified variation. Write economical chess coaching language. No intro, recap, headings, greeting, markdown, repetition, evaluation-only statements, or unrelated move suggestions. Do not output chain-of-thought. Return the requested JSON object with "bullets": [{"text":"..."}].`;
const RESPONSE_SCHEMA = {
  type:"object", additionalProperties:false, required:["bullets"],
  properties:{bullets:{type:"array", minItems:2, maxItems:2, items:{
    type:"object", additionalProperties:false, required:["text"],
    properties:{text:{type:"string"}}
  }}}
};
const PLAY_COACH_PROMPT = 'The user is playing a game against the computer. Explain only the player’s selected move, the immediate positional or tactical reason, and relevant squares or pieces. Reference only the selected move [[1:SAN]] and squares. Do not mention opponent replies, any hypothetical SAN moves, future move sequences, or suggested opponent moves. Only describe threats in ordinary words. Use the same two compact bullets.';
const json = (data,status=200) => Response.json(data,{
  status, headers:{"Cache-Control":"private, no-store","X-Content-Type-Options":"nosniff"}
});
const fail = (error,status) => json({error},status);
const turnName = c => c === "w" ? "White" : "Black";

// Reconstruct every supplied engine line with the same legal move library used
// on the board. This also keeps free-form user/model instructions out of input.
export function groundPosition(raw) {
  if (!raw || typeof raw!=="object" || typeof raw.fen!=="string" ||
      raw.fen.length>140 || !/^[prnbqkPRNBQK1-8/]+ [wb] (?:-|[KQkq]{1,4}) (?:-|[a-h][36]) \d{1,4} \d{1,5}$/.test(raw.fen) ||
      !Number.isInteger(raw.depth) || raw.depth<1 || raw.depth>40 ||
      !Array.isArray(raw.lines) || raw.lines.length<1 || raw.lines.length>3 ||
      !Number.isInteger(raw.selected) || raw.selected<0 || raw.selected>=raw.lines.length) throw new Error("invalid analysis");
  const start = new Rules.Chess(raw.fen);
  const side = start.turn();
  const lines = raw.lines.map((line,idx)=>{
    if (!line || !Array.isArray(line.pv) || line.pv.length<1 || line.pv.length>12 ||
        line.pv.some(v=>typeof v!=="string"||!UCI.test(v)) ||
        !Number.isInteger(line.cp) || Math.abs(line.cp)>100000 ||
        !Number.isInteger(line.mate) || Math.abs(line.mate)>1000) throw new Error("invalid engine line");
    const position = new Rules.Chess(start.fen());
    const moves = (raw.playMode===true?line.pv.slice(0,1):line.pv).map(uci=>{
      const ply=position.move({from:uci.slice(0,2),to:uci.slice(2,4),promotion:uci[4]});
      if (!ply) throw new Error("illegal move");
      return {uci, san:ply.san, side:turnName(ply.color), fenAfter:position.fen()};
    });
    return {rank:idx+1,move:moves[0].san,uci:moves[0].uci,
      evaluation:line.mate?{mateFor:line.mate>0?"White":"Black",moves:Math.abs(line.mate)}:{centipawnsWhite:line.cp,pawnsWhite:line.cp/100},
      principalVariation:moves.map((p,i)=>({ply:i+1,side:p.side,san:p.san,uci:p.uci})),
      fenAfterMove:moves[0].fenAfter,fenAfterVariation:moves.at(-1).fenAfter};
  });
  if(new Set(lines.map(l=>l.uci)).size!==lines.length) throw new Error("duplicate moves");
  const pieces = start.board().flat().filter(Boolean).map(p=>p.color+p.type+"@"+p.square);
  return {fen:start.fen(),sideToMove:turnName(side),pieces,engine:"Stockfish 19 Lite",depth:raw.depth,playMode:raw.playMode===true,
    selected:lines[raw.selected],otherCandidates:lines.filter((_,i)=>i!==raw.selected)};
}

export function parseExplanation(content) {
  if(typeof content!=="string" || !content.trim()) throw new Error("empty response");
  let parsed;
  try {parsed=JSON.parse(content.trim().replace(/^\x60\x60\x60(?:json)?\s*/i,"").replace(/\s*\x60\x60\x60$/,""));}
  catch { throw new Error("invalid response format"); }
  if(!Array.isArray(parsed.bullets)||parsed.bullets.length<1||parsed.bullets.length>3)throw new Error("invalid bullets");
  const bullets=parsed.bullets.map(b=>{
    if(typeof b?.text!=="string")throw new Error("invalid bullet");
    const text=b.text.replace(/^[\s•*\-]+/,"").replace(/\s+/g," ").trim();
    if(!text||text.length>360)throw new Error("long or empty bullet");
    return {text};
  });
  return {bullets};
}

async function explain(request,env){
  if(request.method!=="POST")return new Response("Method not allowed",{status:405,headers:{"Allow":"POST"}});
  const uid=request.headers.get("oai-authenticated-user-id");
  if(!uid)return fail("Sign in to Gambit to use explanations.",401);
  const origin=request.headers.get("Origin");
  if(request.headers.get("Sec-Fetch-Site")==="cross-site" || (origin&&origin!==new URL(request.url).origin))
    return fail("This request must come from Gambit.",403);
  if(!request.headers.get("Content-Type")?.toLowerCase().startsWith("application/json"))
    return fail("Invalid explanation request.",415);
  if(Number(request.headers.get("Content-Length"))>MAX_BODY)return fail("Analysis payload is too large.",413);
  if(!env.OPENROUTER_API_KEY)return fail("AI explanations are not configured yet.",503);
  let position;
  try{
    const input=await request.text();
    if(input.length>MAX_BODY)return fail("Analysis payload is too large.",413);
    position=groundPosition(JSON.parse(input));
  }catch{return fail("This engine line is no longer valid. Choose Explain again.",400)}
  const count=activeUsers.get(uid)||0;
  if(count>=MAX_ACTIVE)return fail("An explanation is already loading. Try again shortly.",429);
  activeUsers.set(uid,count+1);
  try{
    const provider=await fetch("https://openrouter.ai/api/v1/chat/completions",{
      method:"POST",
      headers:{"Authorization":"Bearer "+env.OPENROUTER_API_KEY,"Content-Type":"application/json","X-Title":"Gambit"},
      signal:AbortSignal.timeout(40000),
      body:JSON.stringify({
        model:env.OPENROUTER_MODEL||MODEL_DEFAULT,
        reasoning:{effort:"minimal",exclude:true},
        max_tokens:420,
        temperature:0.2,
        stream:false,
        provider:{require_parameters:true},
        messages:[{role:"system",content:COACH_PROMPT+(position.playMode?'\n'+PLAY_COACH_PROMPT:'')},{role:"user",content:JSON.stringify(position)}],
        response_format:{type:"json_schema",json_schema:{name:"move_explanation",strict:true,schema:RESPONSE_SCHEMA}}
      })
    });
    if(!provider.ok){
      const code=provider.status;
      if(code===401 || code===403)return fail("OpenRouter couldn't authenticate the configured key.",502);
      if(code===402)return fail("OpenRouter credits are exhausted.",502);
      if(code===429)return fail("The model is busy. Try again in a moment.",429);
      return fail("The model couldn't complete this explanation. Try again.",502);
    }
    const result=await provider.json();
    const content=result?.choices?.[0]?.message?.content;
    const output=parseExplanation(content);
    return json({version:1,move:{uci:position.selected.uci,san:position.selected.move,rank:position.selected.rank},
      depth:position.depth,bullets:output.bullets});
  }catch(error){
    return fail(error?.name==="TimeoutError"||error?.name==="AbortError"?
      "The explanation took too long. Try again.":"Couldn't get a usable explanation. Try again.",502);
  }finally{
    const left=(activeUsers.get(uid)||1)-1;
    if(left>0)activeUsers.set(uid,left);else activeUsers.delete(uid);
  }
}

export default {
  async fetch(request,env){
    const url=new URL(request.url);
    if(url.pathname==="/api/explain")return explain(request,env);
    if(url.pathname.startsWith("/api/"))return fail("Not found",404);
    if(env.ASSETS?.fetch)return env.ASSETS.fetch(request);
    return new Response("Not found",{status:404});
  }
};
