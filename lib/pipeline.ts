import { ensembleDetect, type EnsembleResult } from "./detectors";
import { applyToBlocks, blocksFromText, type FormatInfo } from "./format";

/**
 * All-in-One loop gate (steps 1-6, then loop back if not pass).
 * Pass = all detector methods compared + original format preserved.
 * Honest: local methods modelled on ZeroGPT/GPTZero/Copyleaks/QuillBot/
 * Sapling signals — not those sites, no pass guarantee anywhere else.
 */
export const MAX_LOOPS = 1; // single pass: 3 full-document loops took 1-3h on 3,700 words
export const PASS_AVG_AI = 20;      // ensemble average must read human
export const PASS_WORST_AI = 50;    // no single method may strongly flag
export const PASS_SIMILARITY = 70;  // final vs original overlap ceiling %

export interface FormatCheck { ok: boolean; detail: string; headings: number; tables: number; lists: number; paragraphs: number; }
export interface LoopVerdict { pass: boolean; reasons: string[]; ensemble: EnsembleResult; format: FormatCheck; similarity: number | null; }

/** Check final text still maps onto original structure (headings/tables/lists/paragraphs). */
export function checkFormatPreserved(format: FormatInfo | null, finalText: string): FormatCheck {
  if (!format) {
    const b = blocksFromText(finalText);
    return { ok: finalText.trim().length > 0, detail: "No file uploaded — plain text, nothing to preserve", headings: 0, tables: 0, lists: 0, paragraphs: b.filter(x => x.type === "p").length };
  }
  const mapped = applyToBlocks(format.blocks, finalText);
  const count = (t: string) => mapped.filter(b => b.type === t).length;
  const headings = mapped.filter(b => b.type.startsWith("h")).length;
  const tables = count("table"), lists = count("li"), paragraphs = count("p");
  const empty = mapped.filter(b => (b.type === "p" || b.type === "li") && !b.text.trim()).length;
  const ok = headings === format.headings && tables === format.tables && lists === format.lists && paragraphs === format.paragraphs && empty === 0;
  return { ok, headings, tables, lists, paragraphs,
    detail: ok
      ? `Original ${format.ext.toUpperCase()} format preserved: ${headings} headings · ${tables} tables · ${lists} list items · ${paragraphs} paragraphs`
      : `Format mismatch: original ${format.headings}h/${format.tables}t/${format.lists}li/${format.paragraphs}p vs final ${headings}h/${tables}t/${lists}li/${paragraphs}p${empty ? ` · ${empty} empty` : ""}` };
}

export function evaluateLoop(finalText: string, similarity: number | null, format: FormatInfo | null): LoopVerdict {
  const ensemble = ensembleDetect(finalText);
  const fmt = checkFormatPreserved(format, finalText);
  const reasons: string[] = [];
  if (ensemble.avgAi >= PASS_AVG_AI) reasons.push(`Detector average ${ensemble.avgAi}% AI (need <${PASS_AVG_AI}%)`);
  if (ensemble.worstAi >= PASS_WORST_AI) reasons.push(`Worst method ${ensemble.worstAi}% AI (need <${PASS_WORST_AI}%)`);
  if (similarity !== null && similarity >= PASS_SIMILARITY) reasons.push(`Similarity ${similarity}% to original (need <${PASS_SIMILARITY}%)`);
  if (!fmt.ok) reasons.push(fmt.detail);
  return { pass: reasons.length === 0, reasons, ensemble, format: fmt, similarity };
}

/** Lower is better — used to keep the best round if max loops reached. */
export function loopScore(v: LoopVerdict): number {
  return v.ensemble.avgAi + v.ensemble.worstAi / 2 + (v.similarity ?? 0) / 2 + (v.format.ok ? 0 : 50);
}
