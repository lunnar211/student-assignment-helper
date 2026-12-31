import { ensembleDetect } from "./detectors";
import { sentences, wordCount } from "./text";

/** Strong humanize engine helpers (own implementation).
 *  Sentence-level burstiness + perplexity-proxy scoring, flagged-sentence
 *  targeting for the next pass. Honest: local estimate only, no detector
 *  bypass guarantee (ZeroGPT/GPTZero/Turnitin can still flag). */
const FORMAL = new Set("therefore however furthermore moreover consequently nevertheless regarding demonstrate indicates significant various essential crucial comprehensive additionally overall particularly effectively subsequently ultimately delve leverage utilize pivotal".split(" "));
const FILLER = new Set("honestly basically literally actually definitely really very just".split(" "));
const STOCK = /\b(in recent years|when it comes to|a wide range of|plays? (a|an) (key|vital|important|crucial) role|in today's (world|society)|it is important to note|in conclusion|firstly|secondly|delve into|tapestry|landscape of|ever[- ]evolving|fast[- ]paced world)\b/i;

export interface SentenceFlag { sentence: string; score: number; reasons: string[]; }

export function burstiness(text: string): number {
  const lens = sentences(text).map((s) => wordCount(s)).filter(Boolean);
  if (lens.length < 2) return 0;
  const avg = lens.reduce((a, b) => a + b, 0) / lens.length;
  const sd = Math.sqrt(lens.reduce((a, b) => a + (b - avg) ** 2, 0) / lens.length);
  return avg ? Math.round((sd / avg) * 100) / 100 : 0;
}

/** Perplexity proxy: predictable/formal word density + even sentence lengths. */
export function flagSentences(text: string, limit = 6): SentenceFlag[] {
  const lens = sentences(text).map((s) => wordCount(s));
  const avg = lens.length ? lens.reduce((a, b) => a + b, 0) / lens.length : 0;
  const starters = sentences(text).map((x) => (x.trim().match(/^[A-Za-z]+/)?.[0] ?? "").toLowerCase());
  const starterCount = new Map<string, number>();
  starters.forEach((w) => starterCount.set(w, (starterCount.get(w) ?? 0) + 1));
  return sentences(text)
    .map((sentence, idx) => {
      const words = sentence.toLowerCase().replace(/[^a-z'\s]/g, " ").split(/\s+/).filter(Boolean);
      const reasons: string[] = [];
      let score = 0;
      const formal = words.filter((w) => FORMAL.has(w)).length;
      const filler = words.filter((w) => FILLER.has(w)).length;
      if (formal) { score += formal * 22; reasons.push("formal connector words"); }
      if (filler) { score += filler * 10; reasons.push("filler words"); }
      if (words.length > 26) { score += 18; reasons.push("very long even sentence"); }
      if (avg && Math.abs(words.length - avg) < 3 && words.length > 14) { score += 12; reasons.push("same length as neighbours"); }
      if (!/\b\w+'(t|s|re|ve|ll|d)\b/i.test(sentence) && words.length > 16) { score += 8; reasons.push("no contractions"); }
      const longWords = words.filter((w) => w.length >= 10).length;
      if (/\b\w+,\s+\w+,?\s+and\s+\w+\b/.test(sentence)) { score += 10; reasons.push("neat three-item list"); }
      if (longWords >= 3) { score += longWords * 4; reasons.push("many long formal words"); }
      if (STOCK.test(sentence)) { score += 20; reasons.push("stock AI phrase"); }
      if ((starterCount.get(starters[idx]) ?? 0) >= 3 && idx > 0) { score += 10; reasons.push("repeated sentence starter"); }
      if (/\b(is|are|was|were|be|been|being)\s+\w+(ed|en)\b/i.test(sentence) && words.length > 14) { score += 8; reasons.push("passive voice"); }
      const abstract = words.filter((w) => /(tion|sion|ment|ness|ity|ance|ence)$/.test(w)).length;
      if (abstract >= 3) { score += abstract * 3; reasons.push("abstract nominalisations"); }
      // Long sentence with no concrete anchor (number, name, example, place)
      // reads generic — flag it so the next pass foregrounds a specific
      // detail ALREADY in the original (never invent one).
      if (words.length > 20 && !/\d/.test(sentence) && !/\b[A-Z][a-z]{2,}\b/.test(sentence.slice(1)) && !/\bfor example\b/i.test(sentence)) { score += 8; reasons.push("no specific detail"); }
      return { sentence, score, reasons };
    })
    .filter((f) => f.score >= 18)
    .sort((a, b) => b.score - a.score)
    .slice(0, limit);
}

export function engineFeedback(text: string): string {
  const e = ensembleDetect(text);
  const flags = flagSentences(text);
  const burst = burstiness(text);
  const lines = flags.map((f) => `- "${f.sentence.slice(0, 140)}" (${f.reasons.join(", ")})`).join("\n");
  const paras = text.split(/\n\s*\n/).map((x) => wordCount(x)).filter((n) => n > 20);
  const paraNote = paras.length >= 3 && Math.max(...paras) / Math.max(1, Math.min(...paras)) < 1.5
    ? " Paragraphs are near-uniform length — merge/split so lengths swing unevenly." : "";
  return `\nEngine feedback: local estimate ${e.avgAi}% AI-like (worst ${e.worstAi}%), burstiness ${burst} (aim >0.55).${paraNote} Rewrite hardest these flagged sentences with completely different structure, specific plain words, contractions, one 3-6 word sentence beside one long running sentence. Foreground a concrete detail, name or number ALREADY in the original — never invent examples, experience or facts. Natural voice only where the original allows it:\n${lines || "- none flagged; still vary rhythm harder"}`;
}
