import { detectAI, sentences, tokenize } from "./text";

/**
 * Multi-method AI-score ensemble.
 * Research (Dec 2026): top detectors (ZeroGPT, GPTZero, Copyleaks, QuillBot,
 * Sapling, Turnitin) disagree with each other — same text can be 97% human on
 * one and 100% AI on another. They mostly weigh perplexity (predictable words)
 * + burstiness (sentence-length variation). No free humanizer reliably beats
 * ZeroGPT/Turnitin, and Turnitin flags humanizer text. So we do NOT claim to
 * run those sites. We run 6 independent local heuristics modelled on the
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
  const punctDiv = new Set(text.match(/[,;:!?—–()-]/g)||[]).size;
  const base = detectAI(text);

  const methods: MethodScore[] = [
    { id:"burstiness", name:"Burstiness check", styleOf:"ZeroGPT-style signal", aiScore: clamp(sents.length<3?45: burst<0.25?88: burst<0.4?68: burst<0.55?42:18), humanScore:0, signal:`Sentence-length variation ${(burst*100).toFixed(0)}% (human writing varies a lot)` },
    { id:"perplexity", name:"Perplexity proxy", styleOf:"GPTZero-style signal", aiScore: clamp(30 + commonRatio*90 - ttr*35), humanScore:0, signal:`Predictable common words ${(commonRatio*100).toFixed(0)}%, vocabulary variety ${(ttr*100).toFixed(0)}%` },
    { id:"phrases", name:"Stock-phrase check", styleOf:"Copyleaks-style signal", aiScore: clamp(12 + base.stats.aiPhraseHits.length*18 + base.stats.repeatedTrigrams*7), humanScore:0, signal: base.stats.aiPhraseHits.length?`AI phrases: ${base.stats.aiPhraseHits.slice(0,4).join(", ")}`:"No stock AI phrases found" },
    { id:"rhythm", name:"Rhythm & starters", styleOf:"QuillBot-style signal", aiScore: clamp(75 - starterDiv*45 - Math.min(punctDiv,6)*4), humanScore:0, signal:`Sentence starters ${(starterDiv*100).toFixed(0)}% different, ${punctDiv} punctuation types` },
    { id:"voice", name:"Natural voice check", styleOf:"Sapling-style signal", aiScore: clamp(62 - Math.min(contractions,8)*6 - (avg<16?12:0) + (avg>26?14:0)), humanScore:0, signal:`${contractions} contractions, avg sentence ${avg.toFixed(0)} words` },
    { id:"combined", name:"Combined heuristic", styleOf:"Our original detector", aiScore: base.score, humanScore:0, signal: base.verdict },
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
