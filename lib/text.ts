export function wordCount(text: string): number {
  const words = text.trim().split(/\s+/).filter(Boolean);
  return text.trim() === "" ? 0 : words.length;
}

export function charCount(text: string): number {
  return text.length;
}

export function sentenceCount(text: string): number {
  const s = text.split(/[.!?]+/).map((x) => x.trim()).filter(Boolean);
  return s.length;
}

export function sentences(text: string): string[] {
  return text
    .split(/(?<=[.!?])\s+/)
    .map((x) => x.trim())
    .filter(Boolean);
}

export function countSyllables(word: string): number {
  const w = word.toLowerCase().replace(/[^a-z]/g, "");
  if (w.length <= 3) return 1;
  const groups = w.replace(/(?:[^laeiouy]es|ed|[^laeiouy]e)$/, "").match(/[aeiouy]{1,2}/g);
  const n = groups ? groups.length : 1;
  return Math.max(1, n);
}

export function fleschReadingEase(text: string): number {
  const words = wordCount(text);
  const sents = Math.max(1, sentenceCount(text));
  if (words === 0) return 0;
  const syllables = text
    .split(/\s+/)
    .filter(Boolean)
    .reduce((acc, w) => acc + countSyllables(w), 0);
  const score = 206.835 - 1.015 * (words / sents) - 84.6 * (syllables / words);
  return Math.max(0, Math.min(100, Math.round(score * 10) / 10));
}

export function fleschKincaidGrade(text: string): number {
  const words = wordCount(text);
  const sents = Math.max(1, sentenceCount(text));
  if (words === 0) return 0;
  const syllables = text
    .split(/\s+/)
    .filter(Boolean)
    .reduce((acc, w) => acc + countSyllables(w), 0);
  const grade = 0.39 * (words / sents) + 11.8 * (syllables / words) - 15.59;
  return Math.max(0, Math.round(grade * 10) / 10);
}

export function readabilityLabel(ease: number): { label: string; color: string } {
  if (ease >= 90) return { label: "Very easy — a 5th grader can read it", color: "text-emerald-600 bg-emerald-50 border-emerald-200" };
  if (ease >= 80) return { label: "Easy — plain everyday English", color: "text-emerald-600 bg-emerald-50 border-emerald-200" };
  if (ease >= 70) return { label: "Fairly easy — most adults read it fine", color: "text-teal-600 bg-teal-50 border-teal-200" };
  if (ease >= 60) return { label: "Standard — typical school writing", color: "text-sky-600 bg-sky-50 border-sky-200" };
  if (ease >= 50) return { label: "Fairly difficult — needs some focus", color: "text-amber-600 bg-amber-50 border-amber-200" };
  if (ease >= 30) return { label: "Difficult — university level", color: "text-orange-600 bg-orange-50 border-orange-200" };
  return { label: "Very difficult — academic / technical", color: "text-rose-600 bg-rose-50 border-rose-200" };
}

export function tokenize(text: string): string[] {
  return text
    .toLowerCase()
    .replace(/[^a-z0-9\s]/g, " ")
    .split(/\s+/)
    .filter((w) => w.length > 0);
}

/* ---------------- AI detection (heuristic estimate — never a guarantee) ---------------- */

const AI_PHRASES = [
  "moreover", "furthermore", "additionally", "in conclusion", "in summary",
  "it is important to note", "it is worth noting", "in today's fast-paced world",
  "in today's world", "delve", "delve into", "crucial", "pivotal", "landscape",
  "tapestry", "vibrant", "underscore", "leverage", "utilize", "significantly",
  "overall", "in essence", "a testament to", "plays a crucial role",
  "it is essential to", "one cannot overlook", "in the realm of",
  "shed light on", "navigate the complexities", "embark on",
  "a wide range of", "in recent years", "has become increasingly",
  "when it comes to", "at the end of the day", "firstly", "secondly", "lastly",
];

export interface DetectResult {
  score: number;
  verdict: string;
  reasons: string[];
  stats: {
    words: number;
    sentences: number;
    avgSentenceLength: number;
    sentenceLengthStdDev: number;
    repeatedTrigrams: number;
    aiPhraseHits: string[];
  };
}

export function detectAI(text: string): DetectResult {
  const words = tokenize(text);
  const sents = sentences(text);
  const wordList = text.split(/\s+/).filter(Boolean);
  const reasons: string[] = [];

  const sentLengths = sents.map((s) => tokenize(s).length).filter((n) => n > 0);
  const avgLen = sentLengths.length
    ? sentLengths.reduce((a, b) => a + b, 0) / sentLengths.length
    : 0;
  const variance = sentLengths.length
    ? sentLengths.reduce((a, b) => a + (b - avgLen) ** 2, 0) / sentLengths.length
    : 0;
  const stdDev = Math.sqrt(variance);
  const burstiness = avgLen > 0 ? stdDev / avgLen : 0;

  // Repeated 3-word phrases (humans rarely repeat long phrases)
  const trigrams = new Map<string, number>();
  for (let i = 0; i + 2 < words.length; i++) {
    const tri = words.slice(i, i + 3).join(" ");
    trigrams.set(tri, (trigrams.get(tri) || 0) + 1);
  }
  let repeatedTrigrams = 0;
  for (const c of trigrams.values()) if (c > 1) repeatedTrigrams += c - 1;

  const lower = text.toLowerCase();
  const aiPhraseHits = AI_PHRASES.filter((p) => lower.includes(p));

  let score = 12; // base: short / mixed text starts low

  // 1. Uniform sentence length (low burstiness) — classic AI tell. Up to +34.
  if (sents.length >= 3) {
    if (burstiness < 0.25) { score += 34; reasons.push("Your sentences are almost all the same length. Human writing mixes short and long sentences much more."); }
    else if (burstiness < 0.4) { score += 20; reasons.push("Sentence lengths are quite uniform — human writing usually varies more."); }
    else if (burstiness < 0.55) { score += 8; reasons.push("Sentence length varies a little, which looks more human."); }
    else { reasons.push("Sentence lengths vary a lot — that is a strong human-like pattern."); }
  }

  // 2. Long, even sentences. Up to +12.
  if (avgLen > 28) { score += 12; reasons.push(`Average sentence is ${avgLen.toFixed(0)} words long — AI text tends to run long and even.`); }
  else if (avgLen > 22) { score += 6; reasons.push(`Average sentence is ${avgLen.toFixed(0)} words — slightly long and even.`); }

  // 3. Repeated phrases. Up to +20.
  const repeatedRate = words.length ? repeatedTrigrams / words.length * 100 : 0;
  if (repeatedRate >= 2.2) { score += 20; reasons.push(`Found ${repeatedTrigrams} repeated 3-word phrases — AI text often reuses the same phrasing.`); }
  else if (repeatedRate >= 1.1) { score += 10; reasons.push(`Found ${repeatedTrigrams} repeated 3-word phrases.`); }
  else if (words.length > 60) { reasons.push("No repeated phrases found — good, that looks human."); }

  // 4. Stock AI phrases. Up to +24.
  if (aiPhraseHits.length >= 4) { score += 24; reasons.push(`Found ${aiPhraseHits.length} phrases AI tools use a lot: “${aiPhraseHits.slice(0, 4).join("”, “")}”.`); }
  else if (aiPhraseHits.length >= 2) { score += 14; reasons.push(`Found ${aiPhraseHits.length} common AI phrases: “${aiPhraseHits.join("”, “")}”.`); }
  else if (aiPhraseHits.length === 1) { score += 6; reasons.push(`Found one common AI phrase: “${aiPhraseHits[0]}”.`); }
  else if (words.length > 60) { reasons.push("No stock AI phrases found — good."); }

  // 5. Very short text cannot be judged well.
  if (words.length < 60) {
    reasons.unshift("This text is short — short samples are hard to judge, so treat this score with extra care.");
  }

  score = Math.max(1, Math.min(98, Math.round(score)));
  const verdict =
    score < 30 ? "Likely human-written"
    : score < 55 ? "Mixed — some AI-like patterns"
    : score < 75 ? "Likely AI-written"
    : "Very likely AI-written";

  return {
    score,
    verdict,
    reasons,
    stats: {
      words: wordList.length,
      sentences: sents.length,
      avgSentenceLength: Math.round(avgLen * 10) / 10,
      sentenceLengthStdDev: Math.round(stdDev * 10) / 10,
      repeatedTrigrams,
      aiPhraseHits,
    },
  };
}

/* ---------------- Similarity ---------------- */

export interface SimilarityResult {
  similarity: number;
  overlapWords: string[];
  stats: { wordsA: number; wordsB: number; commonWords: number; uniqueA: number; uniqueB: number };
}

export function similarity(a: string, b: string): SimilarityResult {
  const tokensA = tokenize(a);
  const tokensB = tokenize(b);
  const setA = new Set(tokensA);
  const setB = new Set(tokensB);
  const common = [...setA].filter((w) => setB.has(w));

  // Dice coefficient on unique words
  const sim = setA.size + setB.size === 0
    ? 0
    : (2 * common.length) / (setA.size + setB.size) * 100;

  // Rank overlapping words by how often they appear in both texts
  const freqA = new Map<string, number>();
  const freqB = new Map<string, number>();
  for (const w of tokensA) freqA.set(w, (freqA.get(w) || 0) + 1);
  for (const w of tokensB) freqB.set(w, (freqB.get(w) || 0) + 1);
  const overlapWords = common
    .map((w) => ({ w, n: Math.min(freqA.get(w) || 0, freqB.get(w) || 0) }))
    .sort((x, y) => y.n - x.n || x.w.localeCompare(y.w))
    .slice(0, 30)
    .map((x) => x.w);

  return {
    similarity: Math.round(sim * 10) / 10,
    overlapWords,
    stats: {
      wordsA: tokensA.length,
      wordsB: tokensB.length,
      commonWords: common.length,
      uniqueA: setA.size,
      uniqueB: setB.size,
    },
  };
}

/* ---------------- Chunking (long texts) ---------------- */

/** Split text into chunks of at most `maxWords` words, on paragraph/sentence boundaries. */
export function splitIntoChunks(text: string, maxWords = 700): string[] {
  const paragraphs = text.split(/\n\s*\n/).map((p) => p.trim()).filter(Boolean);
  if (paragraphs.length === 0) return [text];
  const chunks: string[] = [];
  let current = "";
  let currentWords = 0;

  const pushCurrent = () => {
    if (current.trim()) chunks.push(current.trim());
    current = "";
    currentWords = 0;
  };

  for (const para of paragraphs) {
    const paraWords = wordCount(para);
    if (currentWords + paraWords <= maxWords) {
      current = current ? `${current}\n\n${para}` : para;
      currentWords += paraWords;
      continue;
    }
    if (paraWords > maxWords) {
      pushCurrent();
      let sentBuf = "";
      let sentWords = 0;
      for (const s of sentences(para)) {
        const w = wordCount(s);
        if (sentWords + w > maxWords && sentBuf) {
          chunks.push(sentBuf.trim());
          sentBuf = "";
          sentWords = 0;
        }
        sentBuf = sentBuf ? `${sentBuf} ${s}` : s;
        sentWords += w;
      }
      if (sentBuf.trim()) chunks.push(sentBuf.trim());
      continue;
    }
    pushCurrent();
    current = para;
    currentWords = paraWords;
  }
  pushCurrent();
  return chunks.length ? chunks : [text];
}

/** Split text into chunks of at most `maxChars` characters, on sentence boundaries. */
export function splitIntoCharChunks(text: string, maxChars = 4500): string[] {
  const sents = sentences(text);
  if (sents.length === 0) return [text];
  const chunks: string[] = [];
  let cur = "";
  for (const s of sents) {
    if (cur && cur.length + s.length + 1 > maxChars) {
      chunks.push(cur);
      cur = "";
    }
    cur = cur ? `${cur} ${s}` : s;
  }
  if (cur) chunks.push(cur);
  return chunks.length ? chunks : [text];
}

/* ---------------- AI-cliché scrub (deterministic) ---------------- */

const CLICHE_REPLACEMENTS: [RegExp, string][] = [
  [/\bin today's fast-paced world\b/gi, "these days"],
  [/\bin today'?s world\b/gi, "these days"],
  [/\bit is important to note that\b/gi, ""],
  [/\bit is important to note\b/gi, ""],
  [/\bit is worth noting that\b/gi, ""],
  [/\bit is worth noting\b/gi, ""],
  [/\bin conclusion\b/gi, ""],
  [/\bin summary\b/gi, ""],
  [/\bmoreover\b/gi, "Also"],
  [/\bfurthermore\b/gi, "Also"],
  [/\badditionally\b/gi, "Also"],
  [/\bdelve into\b/gi, "look at"],
  [/\bdelve\b/gi, "look at"],
  [/\butilize\b/gi, "use"],
  [/\butilised\b/gi, "used"],
  [/\butilized\b/gi, "used"],
  [/\bleverage\b/gi, "use"],
  [/\bin essence\b/gi, ""],
  [/\ba testament to\b/gi, "proof of"],
  [/\bplays a crucial role\b/gi, "matters a lot"],
  [/\bplay a crucial role\b/gi, "matter a lot"],
  [/\bit is essential to\b/gi, "it matters for"],
  [/\bshed light on\b/gi, "explain"],
  [/\bembark on\b/gi, "start"],
  [/\bnavigate the complexities of\b/gi, "deal with"],
  [/\bin the realm of\b/gi, "in"],
  // Humanizer-dialect filler (ZeroGPT flagged this style 100% AI):
  [/\bhonestly,?\s+/gi, ""],
  [/\bbasically,?\s+/gi, ""],
  [/\bpretty much\s+/gi, ""],
  [/\bfor sure\b/gi, ""],
  [/\bI guess\s+/gi, ""],
  [/\bdefinitely\s+/gi, ""],
  [/\bliterally\s+/gi, ""],
  [/\bneedless to say,?\s+/gi, ""],
  [/\bof course,?\s+/gi, ""],
];

/** Deterministically strip stock AI phrases. Never changes facts — only wording. */
export function scrubCliches(text: string): string {
  let out = text;
  for (const [re, rep] of CLICHE_REPLACEMENTS) out = out.replace(re, rep);
  // Clean up commas left behind by removed phrases ("In conclusion, X" -> "X").
  out = out.replace(/(^|[.!?]\s+),\s*/g, "$1");
  out = out.replace(/,\s*,/g, ",");
  out = out.replace(/ {2,}/g, " ");
  out = out.replace(/\s+([,.!?;:])/g, "$1");
  out = out.replace(/\n{3,}/g, "\n\n");
  out = out.replace(/(^|[.!?]\s+)([a-z])/g, (_m, pre, c) => pre + c.toUpperCase());
  return out.trim();
}

/** Deterministic human-rhythm pass: contractions, split long even sentences,
 *  vary starters. This targets burstiness — the signal ZeroGPT-style
 *  detectors weigh most. Facts unchanged. */
/** Repair degenerate model output: duplicated words, glued punctuation. */
export function repairDegenerate(text: string): string {
  return text
    .replace(/\b(\w+)(\s+\1\b)+/gi, "$1")
    // Dangling conjunctions left by sentence splitting / model output:
    // "...success and. Next" / "...success and; grammar" -> "...success. Next"
    .replace(/\s*,?\s*\b(and|but|or|so|yet)\s*([.!?;])/gi, "$2")
    .replace(/\b(and|but|or)\s*,\s*([.!?;])/gi, "$2")
    .replace(/([.!?])\s*(and|but|or)\s*([.!?;])/gi, "$1")
    .replace(/;\s*;/g, ";")
    .replace(/([.!?])\s*,\s*/g, "$1 ")
    .replace(/\s+,/g, ",")
    .replace(/([.!?])([A-Z])/g, "$1 $2")
    .replace(/\s+([,.!?;:])/g, "$1")
    .replace(/([,.!?;:])(\S)/g, "$1 $2")
    .replace(/\btodays\b/gi, "today's")
    .replace(/\beveryones\b/gi, "everyone's")
    .replace(/\btheir are\b/gi, "there are")
    .replace(/\bthere future\b/gi, "their future")
    .replace(/\bit help\b/gi, "it helps")
    .replace(/\bi\b/g, "I")
    .replace(/([.!?]\s+)([a-z])/g, (_m, pre, c) => pre + c.toUpperCase())
    .replace(/^\s*([a-z])/, (_m, c) => c.toUpperCase());
}
/** Aggressive deterministic polish: split long sentences, contractions,
 *  plain words. Used when detector score still fails after AI passes. */
export function aggressiveRhythm(text: string): string {
  let out = humanRhythm(text);
  out = out.split(/\n\s*\n/).map(p => sentences(p).flatMap(s => {
    let parts = [s];
    for (let guard = 0; guard < 3; guard++) {
      parts = parts.flatMap(part => {
        const w = part.split(/\s+/);
        if (w.length <= 13) return [part];
        let cut = -1;
        for (let i = 5; i < w.length - 4; i++) {
          if ((/[,;:]$/.test(w[i]) || /^(and|but|because|which|while)$/i.test(w[i])) && !/^(is|are|was|were|has|have|had|will|would|can|could|should)$/i.test(w[i + 1] || "")) { cut = i; break; }
        }
        if (cut < 5) return [part];
        const isConj = /^(and|but|because|which|while)$/i.test(w[cut]);
        const a = w.slice(0, isConj ? cut : cut + 1).join(" ").replace(/[,;:]$/, "") + ".";
        let b = w.slice(isConj ? cut + 1 : cut + 1).join(" ");
        if (/^(because|which|while)$/i.test(w[cut])) b = `${w[cut]} ${b}`;
        b = b.charAt(0).toUpperCase() + b.slice(1);
        if (!/[.!?]$/.test(b)) b += ".";
        return [a, b];
      });
    }
    return parts;
  }).join(" ")).join("\n\n");
  // Diversify repeated sentence starters (It/This/That, The/A) — a strong
  // detector signal, and plain better writing.
  // (Starter swapping The->A / It->That broke grammar; removed.)
  return repairDegenerate(out);
}
export function humanRhythm(text: string): string {
  const cites: string[] = [];
  text = text.replace(/\([^)]*\d{4}[^)]*\)/g, (m)=>{cites.push(m); return ` CITATION${cites.length-1} `;});
  let out = scrubCliches(text)
    .replace(/\btherefore\b/gi,"so").replace(/\bhowever\b/gi,"but")
    .replace(/\bconsequently\b/gi,"so").replace(/\bnevertheless\b/gi,"still")
    .replace(/\bin the field of\b/gi,"in").replace(/\bdue to the fact that\b/gi,"because")
    .replace(/\bin order to\b/gi,"to").replace(/\ba large number of\b/gi,"many")
    .replace(/\bdemonstrates\b/gi,"shows").replace(/\bdemonstrate\b/gi,"show")
    .replace(/\bindicates\b/gi,"shows").replace(/\bapproximately\b/gi,"about")
    .replace(/\bsignificant\b/gi,"big").replace(/\bsignificantly\b/gi,"")
    .replace(/\bessential\b/gi,"needed").replace(/\bvarious\b/gi,"different")
    .replace(/\bnumerous\b/gi,"many").replace(/\bregarding\b/gi,"about")
    .replace(/\bconcerning\b/gi,"about").replace(/\bpreviously\b/gi,"before")
    .replace(/\bsubsequently\b/gi,"later").replace(/\bultimately\b/gi,"in the end")
    .replace(/\bcurrently\b/gi,"now").replace(/\binitial\b/gi,"first")
    .replace(/\bdo not\b/gi,"don't").replace(/\bdoes not\b/gi,"doesn't")
    .replace(/\bdid not\b/gi,"didn't").replace(/\bis not\b/gi,"isn't")
    .replace(/\bare not\b/gi,"aren't").replace(/\bwas not\b/gi,"wasn't")
    .replace(/\bI am\b/g,"I'm").replace(/\bI have\b/g,"I've")
    .replace(/\bI will\b/g,"I'll").replace(/\bwe have\b/gi,"we've").replace(/\bcannot\b/gi,"can't")
    .replace(/\bit is\b/gi,"it's").replace(/\bthat is\b/gi,"that's")
    .replace(/\bthere is\b/gi,"there's").replace(/\byou are\b/gi,"you're")
    .replace(/\bwe are\b/gi,"we're").replace(/\bthey are\b/gi,"they're")
    .replace(/\bwill not\b/gi,"won't").replace(/\bshould not\b/gi,"shouldn't")
    .replace(/\bindividuals\b/gi,"people").replace(/\bdevelopment\b/gi,"growth")
    .replace(/\bcomprehensive\b/gi,"full").replace(/\beffectively\b/gi,"well")
    .replace(/\bparticularly\b/gi,"especially").replace(/\bspecifically\b/gi,"in particular")
    .replace(/\boverall\b/gi,"").replace(/\badditionally\b/gi,"also")
    .replace(/\bfurthermore\b/gi,"also").replace(/\bmoreover\b/gi,"also")
    .replace(/\bconsequently\b/gi,"so").replace(/\bnevertheless\b/gi,"still")
    .replace(/\bapproximately\b/gi,"about").replace(/\bsufficient\b/gi,"enough")
    .replace(/\bopposite goals\b/gi,"different goals")
    .replace(/\bconcerning\b/gi,"about").replace(/\bnevertheless\b/gi,"still")
    .replace(/\bconsequently\b/gi,"so").replace(/\badditionally\b/gi,"also")
    .replace(/\befficiently\b/gi,"well").replace(/\bsubsequently\b/gi,"later")
    .replace(/\bultimately\b/gi,"in the end").replace(/\bpreviously\b/gi,"before")
    .replace(/\bcurrently\b/gi,"now").replace(/\binitially\b/gi,"at first")
    .replace(/\bessential\b/gi,"needed").replace(/\bvarious\b/gi,"different")
    .replace(/\bnumerous\b/gi,"many").replace(/\bregarding\b/gi,"about");
  const paras = out.split(/\n\s*\n/).map(p=>{
    let sents = sentences(p);
    // split sentences >26 words at a comma/and into short+long (burstiness)
    sents = sents.flatMap(s=>{
      const w=s.split(/\s+/); if(w.length<=17) return [s];
      const mid=Math.floor(w.length/2);
      let cut=-1; for(let i=mid-6;i<Math.min(w.length-5,mid+8);i++){ if(/,$/.test(w[i])||w[i]==="and"||w[i]==="but"){cut=i;break;} }
      if(cut<5) return [s];
      const isConj=/^(and|but)$/i.test(w[cut]);
      const a=w.slice(0,isConj?cut:cut+1).join(" ").replace(/,$/,"")+".";
      let b=w.slice(cut+1).join(" ").replace(/^(and|but)\s+/i,"");
      // Fragment guard: second half needs its own subject, else keep whole.
      if(!/^(it|this|that|they|he|she|we|you|i|the|a|an|there|these|those|students|people|teachers)\b/i.test(b)) return [s];
      b=b.charAt(0).toUpperCase()+b.slice(1); if(!/[.!?]$/.test(b)) b+=".";
      return [a,b];
    });
    if(sents.length>=6){
      const shaped:string[]=[];
      for(let i=0;i<sents.length;i++){
        if(i%5===4&&i+1<sents.length&&sents[i].split(/\s+/).length<=14&&sents[i+1].split(/\s+/).length<=14){
          shaped.push(`${sents[i].replace(/[.!?]$/,"")}; ${sents[i+1].charAt(0).toLowerCase()+sents[i+1].slice(1)}`); i++;
        } else shaped.push(sents[i]);
      }
      sents=shaped;
    }
    // if still uniform, merge two short neighbours once
    if(sents.length>=4){
      const lens=sents.map(s=>s.split(/\s+/).length);
      const avg=lens.reduce((a,b)=>a+b,0)/lens.length;
      const sd=Math.sqrt(lens.reduce((a,b)=>a+(b-avg)**2,0)/lens.length);
      if(sd/avg<0.35 && sents.length>=2){
        const a=sents[0].replace(/[.!?]$/,""); const b=sents[1];
        sents=[`${a}, and ${b.charAt(0).toLowerCase()+b.slice(1)}`,...sents.slice(2)];
      }
    }
    return sents.join(" ");
  });
  let joined = repairDegenerate(paras.join("\n\n").trim());
  cites.forEach((c,i)=>{ joined = joined.replace(new RegExp(`CITATION${i}`,"g"), c); });
  return joined;
}

/* ---------------- Local fallback rewrite (APIs down / quota out) ----------------
 * Deterministic synonym + phrase + rhythm rewrite. Weaker than an AI rewrite,
 * but a section is NEVER silently kept in the original words. Citations,
 * numbers and heading lines are preserved. */
const LOCAL_SYNONYMS: Record<string, string> = {
  important:"key", significant:"major", crucial:"vital", essential:"needed", various:"different",
  numerous:"many", approximately:"about", sufficient:"enough", demonstrates:"shows", demonstrate:"show",
  indicates:"shows", indicate:"show", provides:"gives", provide:"give", requires:"needs", require:"need",
  includes:"covers", include:"cover", involves:"means", involve:"mean", contains:"holds", contain:"hold",
  obtained:"got", obtain:"get", achieved:"reached", achieve:"reach", improved:"better", improve:"better",
  developed:"built", develop:"build", created:"made", create:"make", produced:"made", produce:"make",
  increased:"rose", increase:"rise", decreased:"fell", decrease:"fall", reduced:"cut", reduce:"cut",
  enhanced:"improved", enhance:"improve", conducted:"done", conduct:"do",
  performed:"done", perform:"do", considered:"seen", consider:"see", regarded:"seen", described:"called",
  describe:"call", explained:"set out", explain:"set out", discussed:"talked about", discuss:"talk about",
  examined:"looked at", examine:"look at", analysed:"studied", analyzed:"studied", analyse:"study", analyze:"study",
  identified:"found", identify:"find", determined:"worked out", determine:"work out", established:"set up",
  establish:"set up", implemented:"put in place", implement:"put in place", introduced:"brought in",
  introduce:"bring in", maintained:"kept", maintain:"keep", ensured:"made sure", ensure:"make sure",
  enabled:"let", enable:"let", allowed:"let", allow:"let", assisted:"helped", assist:"help",
  therefore:"so", however:"but", consequently:"so", nevertheless:"still", furthermore:"also",
  moreover:"also", additionally:"also", subsequently:"later", previously:"before", currently:"now",
  initially:"at first", ultimately:"in the end", particularly:"especially", specifically:"in particular",
  generally:"usually", typically:"usually", frequently:"often", immediately:"at once", recently:"lately",
  effectively:"well", efficiently:"well", successfully:"well", carefully:"with care", clearly:"plainly",
  individuals:"people", individual:"person", communities:"groups", community:"group", organisations:"groups",
  organizations:"groups", organisation:"group", organization:"group", institutions:"bodies", institution:"body",
  environment:"setting", development:"growth", improvement:"gain", improvements:"gains", achievement:"success",
  achievements:"successes", opportunity:"chance", opportunities:"chances", challenge:"problem", challenges:"problems",
  advantage:"plus point", advantages:"plus points", disadvantage:"drawback", disadvantages:"drawbacks",
  benefit:"gain", benefits:"gains", factor:"thing", factors:"things", aspect:"side", aspects:"sides",
  method:"way", methods:"ways", approach:"way", approaches:"ways", technique:"way", techniques:"ways",
  process:"steps", procedure:"steps", system:"setup", structure:"setup", framework:"setup",
  knowledge:"learning", understanding:"grasp", information:"details", evidence:"proof", research:"study",
  education:"schooling", training:"practice", skills:"abilities",
  ability:"skill", abilities:"skills", experience:"practice", performance:"results", quality:"standard",
  quantity:"amount", amount:"level", level:"amount", degree:"extent", extent:"degree", majority:"most",
  minority:"few", portion:"part", section:"part", component:"part", components:"parts", element:"part",
  elements:"parts", feature:"trait", features:"traits", characteristic:"trait", characteristics:"traits",
  purpose:"aim", objective:"goal", objectives:"goals", aim:"goal", goal:"aim", target:"goal",
  result:"outcome", results:"outcomes", outcome:"result", outcomes:"results", effect:"impact", effects:"impacts",
  impact:"effect", influence:"effect", role:"part", function:"job", functions:"jobs", activity:"task",
  activities:"tasks", task:"job", tasks:"jobs", work:"effort", effort:"work", attempt:"try", attempts:"tries",
  issue:"problem", issues:"problems", difficulty:"trouble", difficulties:"troubles", concern:"worry",
  concerns:"worries", solution:"answer", solutions:"answers", decision:"choice", decisions:"choices",
  choice:"decision", choices:"decisions", selection:"choice", management:"running", leadership:"guidance",
  communication:"contact", relationship:"link", relationships:"links", connection:"link", connections:"links",
  difference:"gap", differences:"gaps", similarity:"likeness", similarities:"likenesses", change:"shift",
  changes:"shifts", growth:"rise", progress:"advance", success:"achievement", failure:"setback",
  resource:"supply", resources:"supplies", material:"stuff", materials:"stuff", equipment:"gear",
  technology:"tech", device:"tool", devices:"tools", tool:"aid", tools:"aids", application:"use",
  applications:"uses", usage:"use", practice:"habit", behaviour:"conduct", behavior:"conduct",
  attitude:"outlook", attitudes:"outlooks", opinion:"view", opinions:"views", belief:"view", beliefs:"views",
  concept:"idea", concepts:"ideas", theory:"idea", theories:"ideas", principle:"rule", principles:"rules",
  strategy:"plan", strategies:"plans", policy:"rule", policies:"rules", regulation:"rule", regulations:"rules",
  requirement:"need", requirements:"needs", condition:"state", conditions:"states", situation:"position",
  circumstances:"position", context:"setting", background:"history", history:"past", future:"time ahead",
  period:"time", duration:"length", stage:"phase", stages:"phases", phase:"stage", phases:"stages",
  beginning:"start", conclusion:"end", summary:"overview", introduction:"opening", analysis:"study",
  evaluation:"review", assessment:"review", examination:"check", investigation:"study", observation:"finding",
  observations:"findings", finding:"result", findings:"results", data:"figures", figure:"number",
  figures:"numbers", value:"worth", values:"worth", cost:"price", price:"cost", rate:"pace",
  average:"typical", total:"whole", complete:"full", entire:"whole", whole:"full", main:"chief",
  primary:"main", major:"big", minor:"small", large:"big", huge:"very big", vast:"huge", broad:"wide",
  wide:"broad", narrow:"tight", complex:"hard", complicated:"hard", simple:"plain", difficult:"hard",
  easy:"simple", hard:"tough", strong:"firm", weak:"poor", effective:"useful", useful:"handy",
  valuable:"useful", positive:"good", negative:"bad", beneficial:"helpful", harmful:"damaging",
  appropriate:"suitable", suitable:"fitting", necessary:"needed", possible:"likely", likely:"probable",
  certain:"sure", specific:"particular", general:"broad", common:"usual", regular:"normal", normal:"usual",
  special:"particular", unique:"one-off", similar:"alike", different:"unlike", same:"identical",
  new:"fresh", modern:"current", recent:"latest", early:"first", late:"last", final:"last",
  additional:"extra", extra:"added", further:"more", other:"another", another:"a different",
  several:"a few", many:"lots of", much:"a lot of", most:"nearly all", some:"a number of",
  every:"each", each:"every", all:"every", any:"some", no:"not any", first:"earliest", second:"next",
  help:"aid", helps:"aids", helped:"aided", make:"create", makes:"creates", made:"created",
  use:"apply", uses:"applies", used:"applied", using:"applying", get:"gain", gets:"gains",
  give:"offer", gives:"offers", given:"offered", take:"accept", takes:"accepts", show:"display",
  shows:"displays", shown:"displayed", find:"discover", finds:"discovers", found:"discovered",
  keep:"hold", keeps:"holds", kept:"held", bring:"carry", brings:"carries", brought:"carried",
  start:"begin", starts:"begins", started:"began", end:"finish", ends:"finishes", ended:"finished",
  become:"turn into", becomes:"turns into", became:"turned into", remain:"stay", remains:"stays",
  remained:"stayed", seem:"appear", seems:"appears", appear:"seem", appears:"seems",
  lead:"cause", leads:"causes", led:"caused", cause:"bring about", causes:"brings about",
  result_in:"lead to", focus:"centre", focuses:"centres", based:"built", related:"linked",
  associated:"linked", connected:"linked", involved:"mixed up", concerned:"worried",
  available:"on hand", responsible:"in charge", capable:"able", unable:"not able", able:"capable",
  aware:"conscious", familiar:"known", known:"familiar", popular:"well liked", famous:"well known",
};
function matchCase(src: string, rep: string): string {
  if (src === src.toUpperCase() && src.length > 1) return rep.toUpperCase();
  if (/^[A-Z]/.test(src)) return rep.charAt(0).toUpperCase() + rep.slice(1);
  return rep;
}
export function localRewrite(text: string): string {
  const protectedParts: string[] = [];
  let work = text.replace(/\([^)]*\d{4}[^)]*\)|\b\d+(?:[.,]\d+)?%?\b/g, (m) => {
    protectedParts.push(m); return `\u0001${protectedParts.length - 1}\u0001`;
  });
  work = work.split("\n").map((line) => {
    const t = line.trim();
    // Heading / title lines stay verbatim (structure, not prose).
    if (/^#{1,6}\s/.test(t) || (wordCount(t) <= 8 && t && !/[.!?]$/.test(t) && !t.includes(". "))) return line;
    return line.replace(/[A-Za-z][A-Za-z'-]*/g, (w) => {
      const rep = LOCAL_SYNONYMS[w.toLowerCase()];
      return rep ? matchCase(w, rep) : w;
    });
  }).join("\n");
  let out = humanRhythm(work); // gentler: aggressive split made fragments
  protectedParts.forEach((p, i) => { out = out.replace(`\u0001${i}\u0001`, p); });
  return repairDegenerate(out);
}

/** 4-word phrase overlap (Dice %) — catches near-verbatim copying that
 *  unique-word similarity misses/misreads on same-topic rewrites. */
export function phraseSimilarity(a: string, b: string): number {
  const grams = (t: string) => {
    const w = tokenize(t); const s = new Set<string>();
    for (let i = 0; i + 3 < w.length; i++) s.add(w.slice(i, i + 4).join(" "));
    return s;
  };
  const A = grams(a), B = grams(b);
  if (!A.size || !B.size) return 0;
  const common = [...A].filter((g) => B.has(g)).length;
  return Math.round(((2 * common) / (A.size + B.size)) * 1000) / 10;
}
