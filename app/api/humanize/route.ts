import { NextResponse } from "next/server";
import { rateLimit, AI_RATE_LIMIT } from "@/lib/rate-limit";
import { AI_UNAVAILABLE_TEXT, generateText, pingProviders, providerStatus } from "@/lib/ai";
import { humanRhythm, scrubCliches, similarity, splitIntoChunks, wordCount } from "@/lib/text";
import { ensembleDetect } from "@/lib/detectors";
export const maxDuration = 60;
export const MAX_HUMANIZE_CHARS = 30000;
const RULES = `Hard rules:
- Keep every fact, number, name, date, citation like (University of Sunderland, 2026) and Appendix reference exactly.
- Do not add new facts, examples, module/course/boss details or opinions not in original. Do not cut points. Similar length (±15%).
- Sentence pattern MUST be uneven: mix 3-7 word sentences, 10-15 word sentences, and one longer 25+ word sentence per paragraph. Never three same-length sentences in a row.
- Start every sentence differently. Active voice. Contractions (don't, it's, can't).
- Simple everyday words: therefore->so, however->but, demonstrate->show, significant->big, essential->needed.
- Personal student voice where original allows (I, my, for me). Occasional fragment/question fine.
- Never: moreover, furthermore, additionally, in conclusion, delve, crucial, pivotal, leverage, utilize, it is important to note.
- Only rewritten text. Keep paragraph breaks. Keep headings exactly as they are.`;
const PROMPTS=[(t:string)=>`Rewrite as a real student writing reflectively, ${t}. Rebuild every sentence from scratch, change order inside paragraphs where meaning allows.\n${RULES}\n\nText:\n`,(t:string)=>`Rewrite like explaining to a classmate, ${t}, fluent natural English. Short punchy lines, then a longer joined one. Vary rhythm a lot.\n${RULES}\n\nText:\n`,(t:string)=>`Rewrite in plain simple English a school student would write, ${t}. Everyday words, contractions, personal voice, uneven lengths.\n${RULES}\n\nText:\n`];
function scoreCandidate(text:string,original:string){const e=ensembleDetect(text);const sim=similarity(original,text).similarity;const r=wordCount(text)/Math.max(1,wordCount(original));const lp=r<0.8||r>1.2?25:r<0.9||r>1.1?8:0;return{e,sim,total:e.avgAi+e.worstAi*0.5+Math.max(0,sim-55)*0.4+lp};}
/** Headings / title lines / table rows are structure, not prose — keep verbatim. */
function isStructureLine(p:string){const t=p.trim();return /^#{1,6}\s/.test(t)||/^\*\*[^*]+\*\*$/.test(t)||/^\|/.test(t)||(wordCount(t)<=10&&!/[.!?]$/.test(t)&&!t.includes(". "));}
function validChunk(out:string,input:string){
  const r=wordCount(out)/Math.max(1,wordCount(input));
  if(r<0.72||r>1.35)return false;
  const nums=input.match(/\d+(?:\.\d+)?%?/g)||[]; if(nums.some(n=>!out.includes(n)))return false;
  const cites=input.match(/\([^)]*\d{4}[^)]*\)/g)||[]; if(cites.some(c=>!out.includes(c)))return false;
  if(/found this|desk last night|break from the books/i.test(out))return false;
  return true;
}
async function humanizeChunk(chunk:string,tone:string,seed:number,feedback=""):Promise<{text:string;provider:string;ok:boolean}>{
  for(let attempt=0;attempt<2;attempt++){
    const prompt=PROMPTS[(seed+attempt)%PROMPTS.length](tone)+chunk+feedback;
    const {text,provider}=await generateText(prompt,{maxTokens:1600,temperature:0.88+attempt*0.05,rotate:seed+attempt});
    if(provider==="fallback")continue;
    const cleaned=humanRhythm(scrubCliches(text));
    if(validChunk(cleaned,chunk))return{text:cleaned,provider,ok:true};
  }
  return{text:chunk,provider:"fallback",ok:false};
}
export async function POST(req:Request){
 const limited=rateLimit(req,AI_RATE_LIMIT.limit,AI_RATE_LIMIT.windowMs); if(limited)return limited;
 let body:unknown; try{body=await req.json();}catch{return NextResponse.json({error:"Invalid JSON body."},{status:400});}
 const {text,tone:rawTone}=body as {text?:unknown;tone?:unknown};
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
   if(wordCount(p)>780){flush();for(const c of splitIntoChunks(p,620))blocks.push({text:c,structure:false});continue;}
   if(buf&&wordCount(buf)+wordCount(p)>650)flush();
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
     const r=await humanizeChunk(chunk,tone,bi);
     outputs[bi]=r.text; if(r.ok)providersUsed.add(r.provider); else failedSections++;
   }
 }
 await Promise.all(Array.from({length:Math.min(3,proseIdx.length||1)},()=>worker()));
 let passes=1;
 let best=outputs.join("\n\n"); let bestScore=scoreCandidate(best,original);
 history.push(`pass 1 chunked: ${proseIdx.length} sections, ${failedSections} failed, avg ${bestScore.e.avgAi}% worst ${bestScore.e.worstAi}% sim ${bestScore.sim}%`);
 // Second pass only on the worst-scoring sections, inside the time budget.
 if((bestScore.e.avgAi>=30||bestScore.e.worstAi>=60)&&Date.now()-started<40000&&proseIdx.length>1){
   const ranked=[...proseIdx].sort((a,b)=>ensembleDetect(outputs[b]).avgAi-ensembleDetect(outputs[a]).avgAi);
   const redo=ranked.slice(0,Math.max(1,Math.ceil(proseIdx.length/2)));
   let n2=0;
   async function worker2(){
     while(n2<redo.length){
       const bi=redo[n2++]; const cur=outputs[bi];
       const fb=`\nDetector feedback: still reads AI-like. Much more uneven sentences (some 3-5 words), simpler words, more contractions and personal voice, different starters.`;
       const r=await humanizeChunk(cur,tone,bi+1,fb);
       if(r.ok&&scoreCandidate(r.text,blocks[bi].text).total<scoreCandidate(cur,blocks[bi].text).total){outputs[bi]=r.text;providersUsed.add(r.provider);}
     }
   }
   await Promise.all(Array.from({length:Math.min(3,redo.length)},()=>worker2()));
   passes=2;
   const joined=outputs.join("\n\n"); const sc=scoreCandidate(joined,original);
   history.push(`pass 2 worst sections: avg ${sc.e.avgAi}% worst ${sc.e.worstAi}% sim ${sc.sim}%`);
   if(sc.total<bestScore.total){best=joined;bestScore=sc;}
 }
 if(proseIdx.length>0&&failedSections>=proseIdx.length){
   return NextResponse.json({error: AI_UNAVAILABLE_TEXT,provider:"fallback",aiScore:null,passes:0,failedSections,chunkCount:proseIdx.length,ensembleBefore:before,providers:providerStatus()});
 }
 const provider=[...providersUsed][0]??"fallback";
 const warning=failedSections > 0?`${failedSections} of ${proseIdx.length} sections could not be humanized and are shown in your original words — please check those parts.` : undefined;
 return NextResponse.json({result:best,provider,words:wordCount(best),aiScore:bestScore.e.avgAi,ensemble:bestScore.e,ensembleBefore:before,similarity:bestScore.sim,passes,history,chunkCount:proseIdx.length,failedSections,warning,providers:providerStatus(),note:"Local estimate only — ZeroGPT/GPTZero/Turnitin can still flag it. No bypass guarantee."});
}

export async function GET(req:Request){const ping=new URL(req.url).searchParams.get("ping");return NextResponse.json({providers:providerStatus(),...(ping?{ping:await pingProviders()}:{})});}
