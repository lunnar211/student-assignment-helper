import { ensembleDetect } from "./detectors";
import { sentences, wordCount } from "./text";

/** Strong humanize engine helpers (own implementation).
 *  Sentence-level burstiness + perplexity-proxy scoring, flagged-sentence
 *  targeting for the next pass. Honest: local estimate only, no detector
 *  bypass guarantee (ZeroGPT/GPTZero/Turnitin can still flag). */
const FORMAL = new Set("therefore however furthermore moreover consequently nevertheless regarding demonstrate indicates significant various essential crucial comprehensive additionally overall particularly effectively subsequently ultimately delve leverage utilize pivotal".split(" "));
const FILLER = new Set("honestly basically literally actually definitely really very just".split(" "));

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
  return sentences(text)
    .map((sentence) => {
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
  return `\nEngine feedback: local estimate ${e.avgAi}% AI-like (worst ${e.worstAi}%), burstiness ${burst} (aim >0.55). Rewrite hardest these flagged sentences with completely different structure, specific plain words, contractions, one 3-6 word sentence beside one long running sentence:\n${lines || "- none flagged; still vary rhythm harder"}`;
}
