import { aggressiveRhythm, diversifyStarters, humanRhythm, phraseSimilarity, repairDegenerate, scrubCliches, similarity, strongLocalRewrite, varyParagraphs, wordCount } from "./text";
import { burstiness, flagSentences } from "./humanize-engine";
import { ensembleDetect } from "./detectors";

/**
 * Fast targeted loop: keep re-rewriting ONLY failing sections, round after
 * round, until thresholds pass or the hard time cap is hit. Never stops
 * early with PARTIAL while budget remains and a candidate can still
 * improve the score. Sections run in parallel batches; progress is
 * reported every round. Local candidates are instant; when an AI
 * rewriter is supplied (provider alive) it joins each round too.
 * Honest: thresholds are our local estimate — no external-detector
 * pass is guaranteed.
 */
export const TARGET_SIM = 62;
export const TARGET_PHRASE = 15;
export const TARGET_AI = 18;

export interface SectionMetrics { sim: number; phrase: number; ai: number; worst: number; burst: number; flags: number }
export function sectionMetrics(orig: string, out: string): SectionMetrics {
  const e = ensembleDetect(out);
  return { sim: similarity(orig, out).similarity, phrase: phraseSimilarity(orig, out), ai: e.avgAi, worst: e.worstAi, burst: burstiness(out), flags: flagSentences(out, 10000).length };
}
export function docMetrics(orig: string, out: string): SectionMetrics {
  return sectionMetrics(orig, out);
}
export function passes(m: SectionMetrics): boolean {
  return m.sim < TARGET_SIM && m.phrase < TARGET_PHRASE && m.ai < TARGET_AI;
}
/** Lower is better. AI above target weighs most — that is the failing
 *  signal users see; phrase overlap next, then word similarity. */
export function composite(m: SectionMetrics): number {
  // Natural-voice terms: flat rhythm (burstiness <0.55) and flagged
  // stock/passive/generic sentences count against a candidate even when
  // the detector average looks fine — quality, not just score-chasing.
  return m.sim + m.phrase * 1.2 + Math.max(0, m.ai - TARGET_AI) * 1.6 + m.ai * 0.4 + Math.max(0, m.worst - 50) * 0.2
    + Math.max(0, 0.55 - m.burst) * 18 + Math.min(m.flags, 12) * 0.7;
}
function preserves(orig: string, out: string): boolean {
  const nums = orig.match(/\d+(?:\.\d+)?%?/g) || [];
  const cites = orig.match(/\([^)]*\d{4}[^)]*\)/g) || [];
  const ratio = wordCount(out) / Math.max(1, wordCount(orig));
  return ratio >= 0.8 && ratio <= 1.22 && nums.every((n) => out.includes(n))
    && cites.every((c) => out.includes(c) || out.includes(c.match(/\d{4}/)?.[0] ?? c));
}
function isReferenceSection(orig: string): boolean {
  return orig.split("\n").filter((l) => /^[A-Z][A-Za-z'-]+,\s+[A-Z]\.\s/.test(l.trim())).length >= 3;
}

export interface TargetedProgress {
  round: number; failing: number; total: number;
  metrics: SectionMetrics; elapsedMs: number; capMs: number;
}
export interface TargetedResult {
  outputs: string[]; redone: number; attempted: number; rounds: number;
  metrics: SectionMetrics; passed: boolean; stoppedBy: "pass" | "cap" | "no-improvement" | "aborted";
}

/**
 * @param deadline epoch ms hard cap for the loop (caller reserves time
 *                 after it for grammar/download).
 * @param aiRewrite optional AI re-rewrite for a section (returns "" when
 *                 provider quota-out); only called while budget remains.
 */
export async function targetedLoop(
  original: string,
  sections: string[],
  outputsIn: string[],
  deadline: number,
  opts: {
    signal?: AbortSignal;
    onProgress?: (p: TargetedProgress) => void;
    aiRewrite?: (section: string, round: number) => Promise<string>;
    maxRounds?: number;
  } = {},
): Promise<TargetedResult> {
  const started = Date.now();
  const capMs = Math.max(0, deadline - started);
  const outputs = [...outputsIn];
  const attemptedSet = new Set<number>();
  const redoneSet = new Set<number>();
  let rounds = 0;
  let staleRounds = 0;
  let stoppedBy: TargetedResult["stoppedBy"] = "no-improvement";
  const maxRounds = opts.maxRounds ?? 14;

  const currentDoc = () => repairDegenerate(outputs.join("\n\n"));
  let doc = docMetrics(original, currentDoc());

  while (rounds < maxRounds) {
    if (passes(doc)) { stoppedBy = "pass"; break; }
    if (opts.signal?.aborted) { stoppedBy = "aborted"; break; }
    if (Date.now() >= deadline) { stoppedBy = "cap"; break; }
    rounds++;

    // Failing sections this round (worst composite first).
    const failing = sections
      .map((orig, i) => ({ orig, i, m: sectionMetrics(orig, outputs[i]) }))
      .filter(({ orig, i, m }) => outputs[i] && wordCount(orig) >= 40 && !isReferenceSection(orig) && !passes(m))
      .sort((a, b) => composite(b.m) - composite(a.m));
    if (!failing.length) { stoppedBy = passes(doc) ? "pass" : "no-improvement"; break; }
    failing.forEach(({ i }) => attemptedSet.add(i));

    const before = composite(doc);
    // Parallel batches of sections; each section tries several instant
    // local candidates (variant rounds seeded by loop round) plus one
    // AI candidate when a provider is alive.
    const BATCH = 6;
    for (let b = 0; b < failing.length; b += BATCH) {
      if (Date.now() >= deadline || opts.signal?.aborted) break;
      const batch = failing.slice(b, b + BATCH);
      await Promise.all(batch.map(async ({ orig, i, m }) => {
        let best = outputs[i];
        let bm = m;
        const r = rounds + 1;
        const candidates: string[] = [
          strongLocalRewrite(orig, r),
          strongLocalRewrite(orig, r + 3),
          strongLocalRewrite(best, r + 1),
          aggressiveRhythm(strongLocalRewrite(orig, r + 1)),
          aggressiveRhythm(best),
          strongLocalRewrite(strongLocalRewrite(orig, r), r + 2),
          scrubCliches(diversifyStarters(humanRhythm(strongLocalRewrite(orig, r + 4)))),
          varyParagraphs(aggressiveRhythm(scrubCliches(best))),
          diversifyStarters(strongLocalRewrite(best, r + 5)),
        ];
        if (opts.aiRewrite && Date.now() < deadline - 4000) {
          try {
            const ai = await opts.aiRewrite(orig, rounds);
            if (ai && ai.trim()) candidates.push(ai);
          } catch { /* provider busy — local candidates still run */ }
        }
        for (const cand of candidates) {
          if (!cand || cand === best || !preserves(orig, cand)) continue;
          const cm = sectionMetrics(orig, cand);
          if (composite(cm) < composite(bm) - 0.4 && cm.ai <= bm.ai + 6) {
            best = cand; bm = cm;
          }
        }
        if (best !== outputs[i]) { outputs[i] = best; redoneSet.add(i); }
      }));
      // Yield so the UI progress timer can paint between batches.
      await new Promise((res) => setTimeout(res, 0));
    }

    doc = docMetrics(original, currentDoc());
    opts.onProgress?.({
      round: rounds,
      failing: failing.length,
      total: sections.length,
      metrics: doc,
      elapsedMs: Date.now() - started,
      capMs,
    });
    if (passes(doc)) { stoppedBy = "pass"; break; }
    // No-improvement only after several full rounds of variants — never
    // stop on the first flat round while budget remains.
    if (composite(doc) >= before - 0.4) {
      staleRounds++;
      if (staleRounds >= 4) { stoppedBy = "no-improvement"; break; }
    } else staleRounds = 0;
  }
  if (passes(doc)) stoppedBy = "pass";
  else if (Date.now() >= deadline && stoppedBy === "no-improvement") stoppedBy = "cap";

  return {
    outputs, redone: redoneSet.size, attempted: attemptedSet.size,
    rounds, metrics: doc, passed: passes(doc), stoppedBy,
  };
}
