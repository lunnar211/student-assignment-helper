import { NextResponse } from "next/server";
import { rateLimit, AI_RATE_LIMIT } from "@/lib/rate-limit";
import { AI_UNAVAILABLE_TEXT, generateCandidates, pingProviders, providerStatus } from "@/lib/ai";
import { humanRhythm, scrubCliches, similarity, wordCount } from "@/lib/text";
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
- Only rewritten text. Keep paragraph breaks.`;
const PROMPTS=[(t:string)=>`Rewrite as a real student writing reflectively, ${t}. Rebuild every sentence from scratch, change order inside paragraphs where meaning allows.\n${RULES}\n\nText:\n`,(t:string)=>`Rewrite like explaining to a classmate, ${t}, fluent natural English. Short punchy lines, then a longer joined one. Vary rhythm a lot.\n${RULES}\n\nText:\n`,(t:string)=>`Rewrite in plain simple English a school student would write, ${t}. Everyday words, contractions, personal voice, uneven lengths.\n${RULES}\n\nText:\n`];
function scoreCandidate(text:string,original:string){const e=ensembleDetect(text);const sim=similarity(original,text).similarity;const r=wordCount(text)/Math.max(1,wordCount(original));const lp=r<0.8||r>1.2?25:r<0.9||r>1.1?8:0;return{e,sim,total:e.avgAi+e.worstAi*0.5+Math.max(0,sim-55)*0.4+lp};}
export async function POST(req:Request){
 const limited=rateLimit(req,AI_RATE_LIMIT.limit,AI_RATE_LIMIT.windowMs); if(limited)return limited;
 let body:unknown; try{body=await req.json();}catch{return NextResponse.json({error:"Invalid JSON body."},{status:400});}
 const {text,tone:rawTone}=body as {text?:unknown;tone?:unknown};
 if(typeof text!=="string"||text.trim().length<10)return NextResponse.json({error:"Text is required and must be at least 10 characters long."},{status:400});
 if(text.length>MAX_HUMANIZE_CHARS)return NextResponse.json({error:`Text must be at most ${MAX_HUMANIZE_CHARS.toLocaleString()} characters long.`},{status:400});
 const tone=typeof rawTone==="string"&&rawTone.trim()?rawTone.trim().slice(0,60):"natural student tone";
 const original=text.trim(); const before=ensembleDetect(original);
 let best=original; let bestScore=scoreCandidate(original,original); let provider="fallback"; let passes=0; const history:string[]=[]; let current=original;
 const started=Date.now(); for(let pass=1;pass<=3;pass++){ if(pass>1&&Date.now()-started>35000)break;
  const feedback=pass>1?`\nDetector feedback: ${bestScore.e.methods.filter(m=>m.aiScore>=40).map(m=>`${m.name} ${m.aiScore}% (${m.signal})`).join("; ")}. More uneven sentences, simpler words, more personal.`:"";
  const candidates=await generateCandidates(PROMPTS.map(p=>p(tone)+current+feedback),{maxTokens:1600,temperature:0.88});
  if(!candidates.length){ if(pass<2&&Date.now()-started<25000){await new Promise(r=>setTimeout(r,3000)); continue;} break; } passes=pass; let improved=false;
  for(const c of candidates){const cleaned=humanRhythm(scrubCliches(c.text)); if(wordCount(cleaned)<wordCount(original)*0.6)continue; const nums=original.match(/\d+(?:\.\d+)?%?/g)||[]; if(nums.some(n=>!cleaned.includes(n)))continue; const cites=original.match(/\([^)]*\d{4}[^)]*\)/g)||[]; if(cites.some(c=>!cleaned.includes(c)))continue; if(/found this|desk last night|break from the books/i.test(cleaned))continue; const sc=scoreCandidate(cleaned,original); if(sc.sim>78)continue; history.push(`pass ${pass} via ${c.provider}: avg ${sc.e.avgAi}% worst ${sc.e.worstAi}% sim ${sc.sim}%`); if(sc.total<bestScore.total){best=cleaned;bestScore=sc;provider=c.provider;improved=true;}}
  current=best; if(bestScore.e.avgAi<28&&bestScore.e.worstAi<55)break; if(!improved&&pass>=2)break;
 }
 if(provider==="fallback"||best===original)return NextResponse.json({error:AI_UNAVAILABLE_TEXT,provider:"fallback",aiScore:null,passes:0,ensembleBefore:before,providers:providerStatus()});
 return NextResponse.json({result:best,provider,words:wordCount(best),aiScore:bestScore.e.avgAi,ensemble:bestScore.e,ensembleBefore:before,similarity:bestScore.sim,passes,history,providers:providerStatus(),note:"Local estimate only — ZeroGPT/GPTZero/Turnitin can still flag it. No bypass guarantee."});
}

export async function GET(req:Request){const ping=new URL(req.url).searchParams.get("ping");return NextResponse.json({providers:providerStatus(),...(ping?{ping:await pingProviders()}:{})});}
