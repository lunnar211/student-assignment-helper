import { sentences, tokenize, wordCount } from "./text";

export interface MatchedSentence { sentence: string; overlap: number; matchedPhrase: string }
export interface PlagiarismReport {
  similarityPercent: number; matchedWords: number; totalWords: number;
  matchedSentences: MatchedSentence[]; repeatedPhrases: { phrase: string; count: number }[];
  verdict: string; note: string;
}
const STOP = new Set("the a an and or of to in is are was were for on with as by at from this that it be has have had not but".split(" "));
function ngrams(words: string[], n: number) {
  const s = new Set<string>();
  for (let i = 0; i + n <= words.length; i++) s.add(words.slice(i, i + n).join(" "));
  return s;
}
/** Honest overlap report against text YOU provide. Not a web/Turnitin database. */
export function plagiarismReport(text: string, source: string): PlagiarismReport {
  const words = tokenize(text).filter((w) => !STOP.has(w));
  const srcWords = tokenize(source).filter((w) => !STOP.has(w));
  const srcGrams = ngrams(srcWords, 5);
  const covered = new Array(words.length).fill(false);
  for (let i = 0; i + 5 <= words.length; i++)
    if (srcGrams.has(words.slice(i, i + 5).join(" ")))
      for (let j = i; j < i + 5; j++) covered[j] = true;
  const matchedWords = covered.filter(Boolean).length;
  const pct = words.length ? Math.round((matchedWords / words.length) * 1000) / 10 : 0;
  const matchedSentences: MatchedSentence[] = [];
  for (const s of sentences(text)) {
    const sw = tokenize(s).filter((w) => !STOP.has(w));
    if (sw.length < 5) continue;
    let hit = "";
    for (let i = 0; i + 5 <= sw.length; i++) {
      const g = sw.slice(i, i + 5).join(" ");
      if (srcGrams.has(g)) { hit = g; break; }
    }
    if (hit) matchedSentences.push({ sentence: s, overlap: Math.round((5 / sw.length) * 100), matchedPhrase: hit });
  }
  return {
    similarityPercent: pct, matchedWords, totalWords: wordCount(text),
    matchedSentences: matchedSentences.slice(0, 50), repeatedPhrases: repeatedPhrases(text),
    verdict: pct < 10 ? "Low overlap with the source you provided" : pct < 30 ? "Moderate overlap — rewrite matched parts in your own words and cite" : "High overlap — rewrite and cite before submitting",
    note: "This compares only against the source text you paste here. It is NOT a Turnitin/web database check and cannot guarantee a plagiarism score.",
  };
}
export function repeatedPhrases(text: string, n = 6) {
  const words = tokenize(text);
  const counts = new Map<string, number>();
  for (let i = 0; i + n <= words.length; i++) {
    const g = words.slice(i, i + n).join(" ");
    counts.set(g, (counts.get(g) || 0) + 1);
  }
  return [...counts.entries()].filter(([, c]) => c > 1)
    .sort((a, b) => b[1] - a[1]).slice(0, 30)
    .map(([phrase, count]) => ({ phrase, count }));
}
/** Self-plagiarism: overlap with your own previous work + internal repetition. */
export function selfPlagiarismReport(text: string, previous: string) {
  const base = previous.trim() ? plagiarismReport(text, previous) : null;
  const repeats = repeatedPhrases(text);
  return {
    similarityPercent: base?.similarityPercent ?? 0,
    matchedSentences: base?.matchedSentences ?? [],
    repeatedPhrases: repeats,
    verdict: !previous.trim()
      ? repeats.length ? "Repeated phrases found inside this text" : "No repeated 6-word phrases inside this text"
      : base!.verdict,
    note: "Self-plagiarism check compares against your own previous text you paste, plus repeated phrases inside this document. Estimate only.",
  };
}
