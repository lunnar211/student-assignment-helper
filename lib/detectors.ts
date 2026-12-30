import { detectAI, sentences, tokenize } from "./text";

/**
 * Multi-method AI-score ensemble.
 * Research (Dec 2026): top detectors (ZeroGPT, GPTZero, Copyleaks, QuillBot,
 * Sapling, Turnitin) disagree with each other — same text can be 97% human on
 * one and 100% AI on another. They mostly weigh perplexity (predictable words)
 * + burstiness (sentence-length variation). No free humanizer reliably beats
 * ZeroGPT/Turnitin, and Turnitin flags humanizer text. So we do NOT claim to
 * run those sites. We run 7 independent local heuristics modelled on the
 * signals those detectors publish, compare them, and iterate the humanizer
 * against the worst score. Estimate only — never a pass guarantee.
 */
export interface MethodScore { id: string; name: string; styleOf: string; aiScore: number; humanScore: number; signal: string; }
export interface EnsembleResult { methods: MethodScore[]; avgAi: number; worstAi: number; bestAi: number; humanized: number; verdict: string; }

const clamp = (n: number) => Math.max(1, Math.min(98, Math.round(n)));
const COMMON = new Set("the of and a to in is you that it he was for on are as with his they i at be this have from or one had by word but not what all were we when your can said there use an each which she do how their if will up other about out many then them these so some her would make like him into time has look two more write go see number no way could people my than first water been call who oil its now find long down day did get come made may part".split(" "));

export function ensembleDetect(text: string): EnsembleResult {
  const words = tokenize(text); const sents = sentences(text);
  const lens = sents.map(s => tokenize(s).length).filter(n => n > 0);
  const avg = lens.length ? lens.reduce((a,b)=>a+b,0)/lens.length : 0;
  const sd = lens.length ? Math.sqrt(lens.reduce((a,b)=>a+(b-avg)**2,0)/lens.length) : 0;
  const burst = avg ? sd/avg : 0;
  const unique = new Set(words).size; const ttr = words.length ? unique/words.length : 0;
  const commonRatio = words.length ? words.filter(w=>COMMON.has(w)).length/words.length : 0;
  const contractions = (text.match(/\b\w+'(t|s|re|ve|ll|d|m)\b/gi)||[]).length;
  const starters = sents.map(s=>tokenize(s)[0]).filter(Boolean);
  const starterDiv = starters.length ? new Set(starters).size/starters.length : 1;
  const starterCounts = new Map<string,number>(); starters.forEach(w=>starterCounts.set(w,(starterCounts.get(w)||0)+1));
  const topStarterShare = starters.length ? Math.max(...starterCounts.values())/starters.length : 0;
  // Type-token ratio falls naturally as text gets longer (Heaps' law):
  // compare against a length-adjusted expectation, not a fixed 0.5.
  const expectedTtr = words.length>2000?0.26:words.length>1000?0.32:words.length>400?0.42:0.52;
  const ttrDeficit = Math.max(0, expectedTtr - ttr);
  const punctDiv = new Set(text.match(/[,;:!?—–()-]/g)||[]).size;
  const base = detectAI(text);
  const formalWords = "therefore however furthermore moreover consequently nevertheless regarding concerning approximately demonstrate demonstrates indicate indicates significant significantly various numerous essential crucial pivotal comprehensive furthermore additionally overall particularly specifically effectively efficiently furthermore initial currently previously subsequently ultimately regarding".split(" ");
  const formalHits = words.filter(w=>formalWords.includes(w)).length;
  const formalRatio = words.length?formalHits/words.length:0;
  const longWords = words.filter(w=>w.length>=9).length; const longRatio=words.length?longWords/words.length:0;
  const firstPerson = (text.match(/\b(I|my|me|we|our)\b/g)||[]).length;
  const passive = (text.match(/\b(is|are|was|were|be|been|being)\s+\w+(ed|en)\b/gi)||[]).length;
  const nominal = words.filter(w=>/(tion|sion|ment|ness|ity|ance|ence)$/.test(w)).length;
  const uniformPenalty = burst<0.3?26:burst<0.45?16:burst<0.6?6:0;
  // Rates, not raw counts — raw counts made every long text hit 98% on the
  // worst method (formalHits*4, passive*3) however human it read.
  const per100 = (n:number)=>words.length?n/words.length*100:0;
  const contractionRate = Math.min(per100(contractions),3);
  const firstPersonRate = Math.min(per100(firstPerson),3);
  const formalPer100 = per100(formalHits);
  const passivePerSent = sents.length?passive/sents.length:0;
  const repeatedPer100 = per100(base.stats.repeatedTrigrams);
  const hedging = words.filter(w=>["may","might","could","perhaps","possibly","generally","typically","often","usually","tend","tends"].includes(w)).length;
  const quantifiers = words.filter(w=>["many","various","numerous","several","multiple","significant","substantial","considerable"].includes(w)).length;
  const transitions = words.filter(w=>["therefore","however","moreover","furthermore","additionally","consequently","nevertheless","overall","finally","firstly","secondly"].includes(w)).length;
  const hedgePer100 = per100(hedging), quantPer100 = per100(quantifiers), transPer100 = per100(transitions);
  // Humanizer-dialect filler: ZeroGPT flagged our own output 100% AI while
  // local score was 13% — text was generic, every word predictable, padded
  // with filler ("honestly", "for sure", "pretty much", "I guess", "big
  // deal"). External detectors weigh perplexity (predictable next word);
  // penalise filler + generic phrases + very common-word density so
  // candidate selection stops picking that dialect.
  const filler = (text.match(/\b(honestly|basically|pretty much|for sure|i guess|a big deal|big deal|so much|definitely|really|very|just|actually|literally|in fact|of course|needless to say|when it comes to|plays? (a|an) (big|important|vital|key) (role|part)|shapes? what comes next|trip through life|busy world|good things)\b/gi)||[]).length;
  const fillerPer100 = per100(filler);
  const shortRatio = lens.length ? lens.filter(n=>n<=8).length/lens.length : 0;
  const predictPenalty = Math.max(0, commonRatio-0.42)*140 + Math.min(fillerPer100*6, 48);

  const methods: MethodScore[] = [
    { id:"burstiness", name:"Burstiness check", styleOf:"ZeroGPT-style signal", aiScore: clamp(30 + predictPenalty*0.7 - shortRatio*14 + uniformPenalty*Math.min(1,sents.length/8) + (avg>20?22:avg>16?12:avg>14?5:-6) + formalRatio*220 - contractionRate*5), humanScore:0, signal:`Sentence variation ${(burst*100).toFixed(0)}%, avg ${avg.toFixed(0)} words, formal words ${(formalRatio*100).toFixed(1)}%` },
    { id:"perplexity", name:"Perplexity proxy", styleOf:"GPTZero-style signal", aiScore: clamp(16 + predictPenalty + Math.max(0,commonRatio-0.40)*60 + ttrDeficit*90 + Math.max(0,longRatio-0.06)*160 + uniformPenalty*0.6), humanScore:0, signal:`${filler} filler/generic phrases, predictable words ${(commonRatio*100).toFixed(0)}%, long words ${(longRatio*100).toFixed(0)}%, variety ${(ttr*100).toFixed(0)}% (expected ~${(expectedTtr*100).toFixed(0)}% at this length)` },
    { id:"phrases", name:"Stock-phrase check", styleOf:"Copyleaks-style signal", aiScore: clamp(10 + base.stats.aiPhraseHits.length*11 + Math.min(repeatedPer100*4,18) + Math.min(formalPer100*7,30) + Math.min(transPer100*6,14) + Math.min(quantPer100*4,10)), humanScore:0, signal: `${formalHits} formal words · ${transitions} transitions · ${quantifiers} quantifiers${base.stats.aiPhraseHits.length?` · AI phrases: ${base.stats.aiPhraseHits.slice(0,3).join(", ")}`:""}` },
    { id:"rhythm", name:"Rhythm & starters", styleOf:"QuillBot-style signal", aiScore: clamp(14 + Math.max(0,topStarterShare-0.10)*130*Math.min(1,sents.length/10) - Math.min(punctDiv,6)*2 + uniformPenalty*Math.min(1,sents.length/8) + (avg>20?14:avg>16?6:0)), humanScore:0, signal:`Top starter ${(topStarterShare*100).toFixed(0)}% of sentences, starters ${(starterDiv*100).toFixed(0)}% different, ${punctDiv} punctuation types, avg ${avg.toFixed(0)} words` },
    { id:"voice", name:"Natural voice check", styleOf:"JustDone-style signal", aiScore: clamp(40 + Math.min(fillerPer100*5,40) - contractionRate*8 - firstPersonRate*6 + (avg>18?18:avg>14?8:-8) + formalRatio*180 + Math.min(hedgePer100*4,10)), humanScore:0, signal:`${contractions} contractions, ${firstPerson} personal words, ${hedging} hedging words, avg sentence ${avg.toFixed(0)} words` },
    { id:"academic", name:"Academic-formality check", styleOf:"Solvely/Turnitin-style signal", aiScore: clamp(16 + Math.max(0,longRatio-0.06)*170 + Math.max(0,nominal/Math.max(1,sents.length)-0.7)*10 + Math.min(passivePerSent*26,20) + formalRatio*160 - contractionRate*6), humanScore:0, signal:`${nominal} nominalisations, ${passive} passive forms, long words ${(longRatio*100).toFixed(0)}%` },
    { id:"combined", name:"Combined heuristic", styleOf:"Our original detector", aiScore: clamp(base.score + formalRatio*120 + (avg>20?12:0) - contractionRate*4), humanScore:0, signal: base.verdict },
  ];
  methods.forEach(m=>m.humanScore=100-m.aiScore);
  const scores = methods.map(m=>m.aiScore);
  const avgAi = Math.round(scores.reduce((a,b)=>a+b,0)/scores.length);
  const worstAi = Math.max(...scores), bestAi = Math.min(...scores);
  return { methods, avgAi, worstAi, bestAi, humanized: 100-avgAi,
    verdict: avgAi<30?"Reads human across most methods":avgAi<55?"Mixed — some methods still flag it":"Reads AI-like across most methods" };
}

export const DETECTOR_RESEARCH = [
  { site:"ZeroGPT", free:"15,000 chars, no signup", note:"Aggressive flagging; Dec 2026 test: no free humanizer beat it" },
  { site:"GPTZero", free:"10,000 words/month", note:"Academic standard; can disagree completely with ZeroGPT" },
  { site:"Copyleaks", free:"Basic web checks", note:"Sensitive, multilingual, plagiarism too" },
  { site:"QuillBot Detector", free:"1,200 words/scan", note:"Balanced; paraphraser limited free" },
  { site:"Sapling", free:"2,000 chars/scan", note:"Per-token probabilities" },
  { site:"Turnitin", free:"Institution only", note:"Flags humanizer text since Aug 2025 — no tool can guarantee a pass" },
];
