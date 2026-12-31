import { NextResponse } from "next/server";
import { rateLimit, AI_RATE_LIMIT } from "@/lib/rate-limit";
import { AI_UNAVAILABLE_TEXT, generateText, pingProviders, providerStatus } from "@/lib/ai";
import { aggressiveRhythm, humanRhythm, strongLocalRewrite, repairDegenerate, scrubCliches, similarity, splitIntoChunks, wordCount } from "@/lib/text";
import { ensembleDetect } from "@/lib/detectors";
import { engineFeedback, burstiness, flagSentences } from "@/lib/humanize-engine";
export const maxDuration = 60;
export const MAX_HUMANIZE_CHARS = 30000;
const RULES = `Hard rules:
- Keep every fact, number, name, date, citation like (University of Sunderland, 2026) and Appendix reference exactly.
- Do not add new facts, examples or opinions not in original. Do not cut points. Similar length (±15%).
- Write like one specific student, not a template: concrete, slightly unexpected word choices a person would pick, not the most obvious synonym. Name things plainly instead of generic phrases ("big deal", "good things", "busy world", "shapes the future" are banned).
- Rhythm must swing hard: some 3-6 word sentences, most 10-18, now and then one long 24-32 word sentence that runs on with commas/and because the thought did. Never three similar lengths in a row. Vary syntax too: start with a time/place phrase sometimes, a question once in a while, a parenthetical aside, a colon list taken from the original points.
- Rebuild sentence logic, not just words: change clause order, merge two short points, split one long point, turn a statement into its consequence where meaning allows.
- NO filler/humanizer dialect: honestly, basically, pretty much, for sure, I guess, definitely, really, very, just, actually, literally, of course, in fact. No stock connectors: moreover, furthermore, additionally, in conclusion, delve, crucial, pivotal, leverage, utilize, it is important to note.
- Contractions where natural, active voice, personal voice (I, my) only where original allows. Simple words, but not baby words — keep subject terms from the original.
- Keep the original's specific details, examples and named things in the foreground; never replace a concrete point with a general claim. Uneven paragraphs: do not make every paragraph the same length or start them the same way. Avoid neat three-item lists unless the original list matters. First-person academic voice (I found, in my view) only where tone/original allows; never invent experience.
- Only rewritten text. Keep paragraph breaks. Keep headings exactly as they are.`;
const PROMPTS=[(t:string)=>`Rewrite as a real student writing reflectively, ${t}. Rebuild every sentence from scratch, change order inside paragraphs where meaning allows.\n${RULES}\n\nText:\n`,(t:string)=>`Rewrite like explaining your own work to a classmate, ${t}, fluent natural English with your own specific wording.\n${RULES}\n\nText:\n`,(t:string)=>`Rewrite in plain English a school student would write, ${t}, keeping the subject words but changing the sentence shapes completely.\n${RULES}\n\nText:\n`,(t:string)=>`Rewrite this a second time from a different angle, ${t}: start paragraphs differently, front-load different clauses, keep every point.\n${RULES}\n\nText:\n`];
function scoreCandidate(text:string,original:string){const e=ensembleDetect(text);const sim=similarity(original,text).similarity;const r=wordCount(text)/Math.max(1,wordCount(original));const lp=r<0.85||r>1.15?35:r<0.92||r>1.08?12:0;const garble=(text.match(/(^|[.!?]\s+),|\bhas a lot \w+ed\b|\b(a|an) (integration|importance|education)\b/gi)||[]).length*8;return{e,sim,total:e.avgAi+e.worstAi*0.6+Math.max(0,sim-50)*0.35+lp+garble};}
/** Headings / title lines / table rows are structure, not prose — keep verbatim. */
function isStructureLine(p:string){const t=p.trim();return /^#{1,6}\s/.test(t)||/^\*\*[^*]+\*\*$/.test(t)||/^\|/.test(t)||(wordCount(t)<=10&&!/[.!?]$/.test(t)&&!t.includes(". "));}
function validChunk(out:string,input:string){
  const r=wordCount(out)/Math.max(1,wordCount(input));
  const lo=wordCount(input)<=180?0.65:0.80, hi=wordCount(input)<=180?1.50:1.30; if(r<lo||r>hi)return false;
  const nums=input.match(/\d+(?:\.\d+)?%?/g)||[]; if(nums.some(n=>!out.includes(n)))return false;
  const cites=input.match(/\([^)]*\d{4}[^)]*\)/g)||[]; if(cites.some(c=>!out.includes(c)))return false;
  const outCites=out.match(/\([^)]*\d{4}[^)]*\)/g)||[]; if(outCites.some(c=>!input.includes(c)))return false; // no invented citations
  const outNums=out.match(/\d+(?:\.\d+)?%?/g)||[]; if(outNums.some(n=>!input.includes(n)))return false; // no invented numbers
  if(/found this|desk last night|break from the books|CITATION\d|late nights and early mornings|lecturers actually care/i.test(out))return false;
  // Fidelity: must share real content words with input (rejects unrelated
  // hallucinated candidates from flaky free providers).
  const stop=new Set("the a an and or but of to in is are was were it its this that with for on as at by from i my me we our you your he she they them his her their be been being have has had do does did will would can could should may might must not no yes so if then than too very just".split(" "));
  const inWords=new Set(input.toLowerCase().replace(/[^a-z\s]/g," ").split(/\s+/).filter(w=>w.length>2&&!stop.has(w)));
  const outWords=new Set(out.toLowerCase().replace(/[^a-z\s]/g," ").split(/\s+/).filter(Boolean));
  if(inWords.size>=8){const shared=[...inWords].filter(w=>outWords.has(w)).length; if(shared/inWords.size<0.25)return false;}
  if(wordCount(input)>80&&similarity(input,out).similarity>93)return false; // too close to original = detector sees same text
  return true;
}
async function humanizeChunk(chunk:string,tone:string,seed:number,feedback="",bestOf=1):Promise<{text:string;provider:string;ok:boolean;failed:number}>{
  const words=wordCount(chunk);
  // Best-of-N (own implementation): sample diverse candidates in parallel,
  // fidelity-guard each, keep least-AI-detected. Short/worst sections only.
  if(bestOf>1){
    const cands=await Promise.all(Array.from({length:bestOf},(_,i)=>humanizeChunk(chunk,tone,seed+i*7,feedback,1)));
    const good=cands.filter(c=>c.ok);
    if(good.length) return good.sort((a,b)=>scoreCandidate(a.text,chunk).total-scoreCandidate(b.text,chunk).total)[0];
  }
  const attempts=1;
  let bestInvalid:{text:string;provider:string;total:number}|null=null; let sawFallback=false;
  for(let attempt=0;attempt<attempts;attempt++){
    const prompt=PROMPTS[(seed+attempt)%PROMPTS.length](tone)+chunk+feedback;
    const {text,provider}=await generateText(prompt,{maxTokens:Math.min(1500,Math.max(500,Math.ceil(words*1.9)+250)),temperature:0.95+attempt*0.07,rotate:seed+attempt});
    if(provider==="fallback"){sawFallback=true;continue;}
    const cleaned=repairDegenerate(humanRhythm(scrubCliches(text)));
    if(validChunk(cleaned,chunk))return{text:cleaned,provider,ok:true,failed:0};
    const tot=scoreCandidate(cleaned,chunk).total;
    if(cleaned.trim()&&similarity(chunk,cleaned).similarity>=40&&wordCount(cleaned)/Math.max(1,wordCount(chunk))>=0.65&&wordCount(cleaned)/Math.max(1,wordCount(chunk))<=1.5&&!/CITATION\d/i.test(cleaned)&&(!bestInvalid||tot<bestInvalid.total))bestInvalid={text:cleaned,provider,total:tot};
  }
  // Failed section: retry in smaller chunks instead of keeping original.
  if(words>260&&!sawFallback){ // quota-out: splitting just re-burns provider timeouts
    const parts=splitIntoChunks(chunk,Math.max(90,Math.ceil(words/2)));
    if(parts.length>1){
      const rs=await Promise.all(parts.map((p,i)=>humanizeChunk(p,tone,seed+i+3,feedback)));
      const outs=rs.map(r=>r.text); const failed=rs.reduce((a,r)=>a+r.failed,0);
      const provider=rs.find(r=>r.ok)?.provider??"fallback";
      return{text:outs.join("\n\n"),provider,ok:failed===0,failed};
    }
  }
  if(bestInvalid&&similarity(chunk,bestInvalid.text).similarity<=93&&bestInvalid.total<scoreCandidate(chunk,chunk).total)return{text:bestInvalid.text,provider:bestInvalid.provider,ok:true,failed:0};
  // Last resort: deterministic rhythm transform — never silently original.
  const local=strongLocalRewrite(chunk);
  const nums=chunk.match(/\d+(?:\.\d+)?%?/g)||[]; const cites=chunk.match(/\([^)]*\d{4}[^)]*\)/g)||[];
  if(local!==chunk&&nums.every(n=>local.includes(n))&&cites.every(c=>local.includes(c)))return{text:local,provider:"local-rhythm",ok:true,failed:0};
  return{text:chunk,provider:"fallback",ok:false,failed:1};
}
export async function POST(req:Request){
 const limited=rateLimit(req,AI_RATE_LIMIT.limit,AI_RATE_LIMIT.windowMs); if(limited)return limited;
 let body:unknown; try{body=await req.json();}catch{return NextResponse.json({error:"Invalid JSON body."},{status:400});}
 const {text,tone:rawTone,level:rawLevel}=body as {text?:unknown;tone?:unknown;level?:unknown};
 const level=["light","medium","aggressive","ninja"].includes(String(rawLevel))?String(rawLevel):"aggressive";
 const targetAvg=level==="light"?30:level==="medium"?18:level==="ninja"?10:12; // ninja/aggressive aim 88-90%+ human on local estimate
 const maxPass=level==="light"?1:level==="medium"?1:2; // capped: 4 passes x 22 sections = hours
 if(typeof text!=="string"||text.trim().length<10)return NextResponse.json({error:"Text is required and must be at least 10 characters long."},{status:400});
 if(text.length>MAX_HUMANIZE_CHARS)return NextResponse.json({error:`Text must be at most ${MAX_HUMANIZE_CHARS.toLocaleString()} characters long.`},{status:400});
 const tone=typeof rawTone==="string"&&rawTone.trim()?rawTone.trim().slice(0,60):"natural student tone";
 const original=text.trim(); const before=ensembleDetect(original);
 const started=Date.now();
 // Long text MUST go paragraph-by-paragraph: one 3,000+ word call truncates
 // at the output-token cap and the whole step fails. ~620-word chunks,
 // 3 in parallel, headings kept verbatim.
 const paras=original.split(/\n\s*\n/).map(p=>p.trim()).filter(Boolean);
 type Block={text:string;structure:boolean};
 const blocks:Block[]=[]; let buf="";
 const flush=()=>{if(buf.trim())blocks.push({text:buf.trim(),structure:false});buf="";};
 for(const p of paras){
   if(isStructureLine(p)){flush();blocks.push({text:p,structure:true});continue;}
   if(wordCount(p)>320){flush();for(const c of splitIntoChunks(p,260))blocks.push({text:c,structure:false});continue;}
   if(buf&&wordCount(buf)+wordCount(p)>300)flush();
   buf=buf?`${buf}\n\n${p}`:p;
 }
 flush();
 const proseIdx=blocks.map((b,i)=>b.structure?-1:i).filter(i=>i>=0);
 const outputs=blocks.map(b=>b.text);
 let failedSections=0; const providersUsed=new Set<string>(); const history:string[]=[];
 let next=0;
 async function worker(){
   while(next<proseIdx.length){
     const bi=proseIdx[next++]; const chunk=blocks[bi].text;
     const r=await humanizeChunk(chunk,tone,bi,"",wordCount(original)<=180?2:1);
     outputs[bi]=r.text; if(r.ok)providersUsed.add(r.provider); failedSections+=r.failed;
   }
 }
 await Promise.all(Array.from({length:Math.min(6,proseIdx.length||1)},()=>worker()));
 let passes=1;
 let best=outputs.join("\n\n"); let bestScore=scoreCandidate(best,original);
 history.push(`pass 1 chunked: ${proseIdx.length} sections, ${failedSections} failed, avg ${bestScore.e.avgAi}% worst ${bestScore.e.worstAi}% sim ${bestScore.sim}%`);
 // Extra passes on sections still scoring >=18, target avg <20.
 for(let pass=2;pass<=maxPass&&[...providersUsed].some(p=>p!=="local-rhythm")&&(bestScore.e.avgAi>=targetAvg||bestScore.e.worstAi>=45)&&Date.now()-started<7000;pass++){ // quota out -> local only, extra passes just burn time
   const ranked=[...proseIdx].sort((a,b)=>ensembleDetect(outputs[b]).avgAi-ensembleDetect(outputs[a]).avgAi);
   const redo=ranked.filter(bi=>ensembleDetect(outputs[bi]).avgAi>=12).slice(0,Math.max(1,Math.ceil(proseIdx.length*0.75)));
   if(!redo.length)break;
   let n2=0;
   async function worker2(){
     while(n2<redo.length){
       const bi=redo[n2++]; const cur=outputs[bi]; const curScore=scoreCandidate(cur,blocks[bi].text);
       const fb=engineFeedback(cur)+`\nDetector feedback: still ${curScore.e.avgAi}% AI-like (worst ${curScore.e.worstAi}%). Rewrite with harder rhythm swing (3-6 word lines next to one 24-32 word line), more specific/unexpected word choices, zero filler (honestly/basically/pretty much/for sure/I guess/definitely/really/very), no generic phrases, different syntax (question, aside, colon list from original points), contractions, different starters.`;
       const r=await humanizeChunk(cur,tone,bi+pass,fb,curScore.e.avgAi>=25?2:1); // best-of-2 only hardest sections
       if(r.ok&&scoreCandidate(r.text,blocks[bi].text).total<curScore.total){outputs[bi]=r.text;providersUsed.add(r.provider);}
     }
   }
   await Promise.all(Array.from({length:Math.min(4,redo.length)},()=>worker2()));
   passes=pass;
   const joined=outputs.join("\n\n"); const sc=scoreCandidate(joined,original);
   history.push(`pass ${pass} worst sections: avg ${sc.e.avgAi}% worst ${sc.e.worstAi}% sim ${sc.sim}%`);
   if(sc.total<bestScore.total){best=joined;bestScore=sc;}else break;
 }
 // Provider variance: a bad run can ship local-rhythm text scoring 40%+.
 // Short/medium text gets fresh best-of-3 attempts until target or time.
 for(let extra=0;extra<2&&bestScore.e.avgAi>=targetAvg&&wordCount(original)<=250&&Date.now()-started<7000;extra++){
   const r=await humanizeChunk(original,tone,extra*13+5,engineFeedback(best),3);
   if(r.ok){const sc=scoreCandidate(r.text,original);history.push(`fresh attempt ${extra+1}: avg ${sc.e.avgAi}% worst ${sc.e.worstAi}%`);if(sc.total<bestScore.total){best=r.text;bestScore=sc;providersUsed.add(r.provider);}}
 }
 if(proseIdx.length>0&&failedSections>=proseIdx.length){
   return NextResponse.json({error: AI_UNAVAILABLE_TEXT,provider:"fallback",aiScore:null,passes:0,failedSections,chunkCount:proseIdx.length,ensembleBefore:before,providers:providerStatus()});
 }
 // Deterministic polish variants: keep whichever scores best (fixes
 // dangling conjunctions + long even sentences AI passes leave behind).
 for (const variant of [repairDegenerate(best), aggressiveRhythm(best), aggressiveRhythm(aggressiveRhythm(best))]) {
   if (!variant || variant === best) continue;
   const sc = scoreCandidate(variant, original);
   if (sc.total < bestScore.total) { best = variant; bestScore = sc; history.push(`local polish: avg ${sc.e.avgAi}% worst ${sc.e.worstAi}%`); }
 }
 best = repairDegenerate(best); bestScore = scoreCandidate(best, original);
 // Final fidelity gate: unrelated provider output never ships.
 if (bestScore.sim < 18) { const local = aggressiveRhythm(original); if (local) { best = repairDegenerate(local); bestScore = scoreCandidate(best, original); history.push(`fidelity gate: provider output unrelated, local rewrite used avg ${bestScore.e.avgAi}% worst ${bestScore.e.worstAi}%`); } }
 const provider=[...providersUsed][0]??"fallback";
 const warning=failedSections > 0?`${failedSections} of ${proseIdx.length} sections could not be humanized and are shown in your original words — please check those parts.` : undefined;
 return NextResponse.json({result:best,level,targetAvg,provider,words:wordCount(best),aiScore:bestScore.e.avgAi,ensemble:bestScore.e,ensembleBefore:before,similarity:bestScore.sim,passes,history,chunkCount:proseIdx.length,failedSections,warning,providers:providerStatus(),burstiness:burstiness(best),flaggedSentences:flagSentences(best).length,note:"Local estimate only — ZeroGPT/GPTZero/Turnitin can still flag it. No bypass guarantee."});
}

export async function GET(req:Request){const ping=new URL(req.url).searchParams.get("ping");return NextResponse.json({providers:providerStatus(),...(ping?{ping:await pingProviders()}:{})});}
