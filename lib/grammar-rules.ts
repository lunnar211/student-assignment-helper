/**
 * Local grammar safety net on top of LanguageTool.
 *
 * LanguageTool's free spelling rule suggests look-alike words for
 * over-regularised irregular past tenses ("runned" -> "runner"), and the
 * route used to apply its first suggestion blindly. These deterministic
 * rules run after LanguageTool: they fix the suggestion for irregular
 * past-tense mistakes generally (any irregular verb + "-ed"), and they
 * catch he/she/it + base-verb agreement ("he go" -> "he goes") even if
 * the provider misses it. They never invent text beyond the one word.
 */

export interface GrammarMatchLike {
  message: string;
  shortMessage: string;
  offset: number;
  length: number;
  replacements: string[];
  ruleId: string;
  ruleDescription: string;
}

/** Irregular verb base -> correct simple past. */
const IRREGULAR_PAST: Record<string, string> = {
  arise: "arose", awake: "awoke", bear: "bore", beat: "beat", become: "became",
  begin: "began", bend: "bent", bet: "bet", bite: "bit", blow: "blew",
  break: "broke", bring: "brought", build: "built", buy: "bought",
  catch: "caught", choose: "chose", come: "came", cost: "cost", cut: "cut",
  deal: "dealt", dig: "dug", do: "did", draw: "drew", drink: "drank",
  drive: "drove", eat: "ate", fall: "fell", feed: "fed", feel: "felt",
  fight: "fought", find: "found", fly: "flew", forbid: "forbade",
  forget: "forgot", forgive: "forgave", freeze: "froze", get: "got",
  give: "gave", go: "went", grow: "grew", hang: "hung", have: "had",
  hear: "heard", hide: "hid", hit: "hit", hold: "held", hurt: "hurt",
  keep: "kept", know: "knew", lay: "laid", lead: "led", leave: "left",
  lend: "lent", let: "let", lie: "lay", lose: "lost", make: "made",
  mean: "meant", meet: "met", pay: "paid", put: "put", read: "read",
  ride: "rode", ring: "rang", rise: "rose", run: "ran", say: "said",
  see: "saw", seek: "sought", sell: "sold", send: "sent", set: "set",
  shake: "shook", shine: "shone", shoot: "shot", show: "showed",
  shut: "shut", sing: "sang", sink: "sank", sit: "sat", sleep: "slept",
  speak: "spoke", spend: "spent", stand: "stood", steal: "stole",
  stick: "stuck", strike: "struck", swear: "swore", sweep: "swept",
  swim: "swam", take: "took", teach: "taught", tear: "tore",
  tell: "told", think: "thought", throw: "threw", understand: "understood",
  wake: "woke", wear: "wore", win: "won", write: "wrote",
};

/**
 * If `word` is an irregular verb wrongly given a regular "-ed" ending
 * ("runned", "goed", "eated", "buyed", "swimmed"), return the correct
 * past tense. Returns null for correct or unknown words — including
 * verbs whose regular "-ed" form is also correct ("showed").
 */
export function irregularPastCorrection(word: string): string | null {
  const w = word.toLowerCase();
  // Real words that only look like stem + "-ed".
  if (w === "seed" || w === "deed") return null;
  if (!w.endsWith("ed") || w.length < 4) return null;
  // Candidate stems: "eated"->eat, "goed"->go, "runned"->runn->run,
  // "swimmed"->swimm->swim, "comed"->come (drop only the d).
  const stems = new Set<string>();
  stems.add(w.slice(0, -2));
  stems.add(w.slice(0, -1));
  const undoubled = w.slice(0, -2);
  if (undoubled.length > 2 && undoubled.at(-1) === undoubled.at(-2)) {
    stems.add(undoubled.slice(0, -1));
  }
  for (const stem of stems) {
    const past = IRREGULAR_PAST[stem];
    if (past && past !== w) return past;
  }
  return null;
}

/** Common base verbs for he/she/it agreement checks. */
const BASE_VERBS = new Set([
  ...Object.keys(IRREGULAR_PAST),
  "act", "add", "agree", "allow", "answer", "appear", "ask", "believe",
  "belong", "call", "carry", "change", "clean", "close", "cook", "cry",
  "dance", "decide", "die", "enjoy", "enter", "explain", "finish", "fix",
  "follow", "happen", "help", "hope", "improve", "include", "join",
  "jump", "kill", "laugh", "learn", "like", "listen", "live", "look",
  "love", "move", "need", "offer", "open", "pass", "play", "prepare",
  "provide", "rain", "reach", "remember", "reply", "report", "require",
  "return", "save", "seem", "serve", "share", "smile", "snow", "start",
  "stop", "study", "talk", "thank", "travel", "try", "turn", "use",
  "visit", "wait", "walk", "want", "wash", "watch", "work", "worry",
]);

/** Third-person singular present: go->goes, study->studies, watch->watches. */
export function thirdPersonSingular(verb: string): string {
  const v = verb.toLowerCase();
  if (v === "have") return "has";
  if (/(s|x|z|ch|sh|o)$/.test(v)) return `${v}es`;
  if (/[^aeiou]y$/.test(v)) return `${v.slice(0, -1)}ies`;
  return `${v}s`;
}

function matchCase(original: string, replacement: string): string {
  if (original === original.toUpperCase() && original.length > 1) {
    return replacement.toUpperCase();
  }
  if (original[0] === original[0]?.toUpperCase()) {
    return replacement[0].toUpperCase() + replacement.slice(1);
  }
  return replacement;
}

interface LocalFix {
  offset: number;
  length: number;
  word: string;
  correction: string;
  message: string;
  ruleId: string;
}

function localFixes(text: string): LocalFix[] {
  const fixes: LocalFix[] = [];

  for (const m of text.matchAll(/\b[A-Za-z]+\b/g)) {
    const word = m[0];
    const past = irregularPastCorrection(word);
    if (past) {
      fixes.push({
        offset: m.index,
        length: word.length,
        word,
        correction: matchCase(word, past),
        message: `“${word}” is not a word. The past tense is “${matchCase(word, past)}”.`,
        ruleId: "LOCAL_IRREGULAR_PAST",
      });
    }
  }

  for (const m of text.matchAll(/\b(he|she|it)\s+([A-Za-z]+)\b/gi)) {
    const verb = m[2];
    const lower = verb.toLowerCase();
    if (!BASE_VERBS.has(lower)) continue;
    // Same spelling in present and past ("he read yesterday") — leave
    // those to the provider, which can see the tense context.
    if (IRREGULAR_PAST[lower] === lower) continue;
    const correction = thirdPersonSingular(lower);
    if (correction === lower) continue;
    const offset = m.index + m[0].length - verb.length;
    fixes.push({
      offset,
      length: verb.length,
      word: verb,
      correction: matchCase(verb, correction),
      message: `With “${m[1].toLowerCase()}”, use “${matchCase(verb, correction)}”, not “${verb}”.`,
      ruleId: "LOCAL_SUBJECT_VERB_AGREEMENT",
    });
  }

  return fixes;
}

/**
 * Merge local fixes into provider matches: a local fix replaces the
 * suggestions of any provider match covering the same word (so the
 * corrected text applies the right word), and is added as its own
 * match when the provider missed the mistake. Overlapping provider
 * matches are dropped so one word is never corrected twice.
 */
export function enhanceGrammarMatches<T extends GrammarMatchLike>(
  text: string,
  providerMatches: T[],
): GrammarMatchLike[] {
  const fixes = localFixes(text);
  const used = new Set<number>();
  const out: GrammarMatchLike[] = [];

  for (const fix of fixes) {
    const covering = providerMatches.findIndex(
      (m, i) =>
        !used.has(i) &&
        m.offset < fix.offset + fix.length &&
        fix.offset < m.offset + m.length,
    );
    if (covering >= 0) used.add(covering);
    out.push({
      message: fix.message,
      shortMessage: "Grammar fix",
      offset: fix.offset,
      length: fix.length,
      replacements: [fix.correction],
      ruleId: fix.ruleId,
      ruleDescription:
        fix.ruleId === "LOCAL_IRREGULAR_PAST"
          ? "Irregular verbs do not take a regular -ed ending."
          : "He, she and it take the -s form of the verb in the present tense.",
    });
  }

  const taken = out.map((m) => [m.offset, m.offset + m.length] as const);
  providerMatches.forEach((m, i) => {
    if (used.has(i)) return;
    const overlaps = taken.some(
      ([start, end]) => m.offset < end && start < m.offset + m.length,
    );
    if (!overlaps) out.push(m);
  });

  return out.sort((a, b) => a.offset - b.offset);
}
