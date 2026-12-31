"use client";

import { useRef, useState } from "react";
import { AnimatePresence, motion } from "framer-motion";
import {
  Check,
  CheckCircle2,
  ChevronDown,
  Copy,
  Download,
  FileText,
  FileUp,
  Loader2,
  ScanSearch,
  Scale,
  Sparkles,
  Upload,
  Wand2,
  Wrench,
  XCircle,
  AlertTriangle,
} from "lucide-react";
import { Document, Packer, Paragraph, TextRun, HeadingLevel, Table, TableRow, TableCell } from "docx";
import {
  ClearButton,
  ErrorBanner,
  LoadingSkeleton,
  PrimaryButton,
  ResultCard,
  ToolShell,
} from "@/components/ToolShell";
import WordStats from "@/components/WordStats";
import type { DetectResult, SimilarityResult } from "@/lib/text";
import { wordCount, sentences, repairDegenerate, aggressiveRhythm, strongLocalRewrite, similarity as localSimilarity, phraseSimilarity } from "@/lib/text";
import { PROMPT_LIBRARY, PROMPT_CATEGORIES, searchPrompts } from "@/lib/prompts";
import { ACCEPTED, extractFileText } from "@/lib/extract";
import { plagiarismReport, repeatedPhrases } from "@/lib/report";
import { ensembleDetect, DETECTOR_RESEARCH } from "@/lib/detectors";
import { evaluateLoop, type LoopVerdict } from "@/lib/pipeline";
import { applyToBlocks, blocksFromText, blocksToHtml, blocksToMd, blocksToRtf, DOWNLOAD_FORMATS, makePdf, type FormatInfo } from "@/lib/format";

const MAX_CHARS = 30000;
const MIN_CHARS = 30;
const MAX_FILE_MB = 10;

const EXAMPLE_TEXT =
  "Education is very important for every student. Moreover, it is important to note that education plays a crucial role in todays fast-paced world. Their are many benefits of education, it help students to learn new things and it makes there future better. In conclusion, education is the key to success and it is essential to everyones life.";

type StepStatus = "idle" | "running" | "done" | "partial" | "failed"; // partial = finished, usable result, threshold not fully met (amber, not a hang/error)

interface StepState {
  status: StepStatus;
  note: string;
}

const STEP_DEFS = [
  { title: "Grammar check — original", hint: "Finding mistakes in your text" },
  { title: "AI check — original", hint: "Estimating how AI-like it reads" },
  { title: "Paraphrase", hint: "Rewriting in clear, standard English" },
  { title: "Humanize", hint: "Making it sound like a real person wrote it" },
  { title: "Auto-fix grammar — final", hint: "Checking the final text and applying every fix" },
  { title: "Similarity + AI re-check", hint: "Comparing the final text with your original" },
];

interface GrammarMatch {
  message: string;
  shortMessage?: string;
  offset: number;
  length: number;
  replacements?: string[];
  ruleId?: string;
  ruleDescription?: string;
}

interface GrammarResponse {
  matches: GrammarMatch[];
  corrected: string;
  provider?: string;
  error?: string;
}

interface AppliedFix {
  problem: string;
  fix: string;
  message: string;
}

interface AllInOneResult {
  original: string;
  finalText: string;
  aiBefore: DetectResult | null;
  aiAfter: DetectResult | null;
  paraphrased: string | null;
  humanized: string | null;
  grammarBeforeCount: number;
  fixes: AppliedFix[];
  similarity: SimilarityResult | null;
  loops: number;
  verdict: LoopVerdict | null;
  loopHistory: string[];
}

async function postJson(
  url: string,
  body: unknown,
  timeoutMs = 30000,
  signal?: AbortSignal,
): Promise<{ ok: boolean; data: Record<string, unknown> }> {
  try {
    const res = await fetch(url, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(body),
      signal: signal ? AbortSignal.any([signal, AbortSignal.timeout(timeoutMs)]) : AbortSignal.timeout(timeoutMs),
    });
    let data: Record<string, unknown> = {};
    try { data = (await res.json()) as Record<string, unknown>; } catch { /* keep empty */ }
    return { ok: res.ok, data };
  } catch {
    return { ok: false, data: { error: "timeout or network error" } };
  }
}

/** SINGLE-PASS rewrite (paraphrase+humanize in one call per section).
 *  Old design: 3 loops x paraphrase retries x humanize recursion = 1-3 hours
 *  on 3,700 words. Now: ~350-word sections, 4 parallel, hard per-section
 *  timeout, one retry only if budget remains, local rewrite fallback so a
 *  section is NEVER kept in the original words. */
const sectionCache = new Map<string, string>();
function splitSections(text: string, maxWords = 450): string[] {
  const paras = text.split(/\n\s*\n/).map((x) => x.trim()).filter(Boolean);
  const sections: string[] = []; let buf = "";
  const pushBuf = () => { if (buf) { sections.push(buf); buf = ""; } };
  for (const para of paras) {
    if (wordCount(para) > maxWords) {
      pushBuf();
      let cur = "";
      for (const sent of sentences(para)) {
        if (cur && wordCount(cur) + wordCount(sent) > maxWords) { sections.push(cur); cur = ""; }
        cur = cur ? `${cur} ${sent}` : sent;
      }
      if (cur) sections.push(cur);
      continue;
    }
    if (buf && wordCount(buf) + wordCount(para) > maxWords) pushBuf();
    buf = buf ? `${buf}\n\n${para}` : para;
  }
  pushBuf();
  return sections.length ? sections : [text];
}
interface RewriteOutcome { text: string; aiSections: number; localSections: number; total: number; stopped: boolean; sections: string[]; outputs: string[]; }
async function rewriteSinglePass(
  text: string, tone: string, level: string, deadline: number, signal: AbortSignal,
  onProgress: (done: number, total: number, ai: number, local: number) => void,
): Promise<RewriteOutcome> {
  const sections = splitSections(text);
  const outputs: string[] = new Array(sections.length).fill("");
  let aiSections = 0, localSections = 0, done = 0, next = 0;
  async function worker() {
    while (next < sections.length) {
      const i = next++;
      const sec = sections[i];
      const ck = level + "|" + tone + "|" + sec.slice(0, 3000);
      const cached = sectionCache.get(ck);
      if (cached) { outputs[i] = cached; aiSections++; done++; onProgress(done, sections.length, aiSections, localSections); continue; }
      let out = ""; let usedAi = false;
      // One attempt only, short deadline: waiting on quota-out providers
      // was the slow part. Local strong rewrite is instant fallback.
      if (!signal.aborted && Date.now() < deadline) {
        const budget = Math.max(4000, Math.min(8000, deadline - Date.now()));
        const r = await postJson("/api/humanize", { text: sec, tone, level }, budget, signal);
        if (r.ok && typeof r.data.result === "string" && (r.data.result as string).trim()
            && r.data.provider !== "fallback" && Number(r.data.failedSections ?? 0) === 0) {
          out = r.data.result as string; usedAi = r.data.provider !== "local-rhythm";
        }
      }
      if (!out) { out = strongLocalRewrite(sec); }
      if (usedAi) { aiSections++; sectionCache.set(ck, out); } else localSections++;
      outputs[i] = out; done++;
      onProgress(done, sections.length, aiSections, localSections);
    }
  }
  await Promise.all(Array.from({ length: Math.min(12, sections.length) }, () => worker()));
  return { text: outputs.join("\n\n"), aiSections, localSections, total: sections.length, stopped: signal.aborted || Date.now() > deadline, sections, outputs };
}

/** Targeted second pass: ONLY sections still failing thresholds get
 *  re-rewritten FROM THE ORIGINAL with variant rounds (2, then 3).
 *  Bug fixed 31 Dec: candidates used to be strongLocalRewrite(cur) and
 *  strongLocalRewrite(orig) — the first reverses synonyms (similarity
 *  goes UP), the second is identical to the first-pass output, so the
 *  composite never improved and redone was always 0 on local sections.
 *  Variant rounds use different synonym choices + sentence transforms.
 *  Accept when similarity+phrase improves materially and AI does not
 *  get much worse; numbers/citations must survive. Instant, local. */
function targetedSecondPass(sections: string[], outputs: string[]): { outputs: string[]; redone: number; attempted: number } {
  const metrics = (orig: string, out: string) => ({
    sim: localSimilarity(orig, out).similarity,
    phrase: phraseSimilarity(orig, out),
    ai: ensembleDetect(out).avgAi,
  });
  const preserves = (orig: string, out: string) => {
    const nums = orig.match(/\d+(?:\.\d+)?%?/g) || [];
    const cites = orig.match(/\([^)]*\d{4}[^)]*\)/g) || [];
    const ratio = wordCount(out) / Math.max(1, wordCount(orig));
    // Narrative citations "Twenge (2019)" may become "(Twenge, 2019)":
    // require the year, not the exact bracket string.
    return ratio >= 0.8 && ratio <= 1.22 && nums.every((n) => out.includes(n))
      && cites.every((c) => out.includes(c) || out.includes(c.match(/\d{4}/)?.[0] ?? c));
  };
  let redone = 0; let attempted = 0;
  const result = outputs.map((cur, i) => {
    const orig = sections[i];
    if (!cur || wordCount(orig) < 40) return cur;
    let best = cur; let bm = metrics(orig, cur);
    // Reference-list sections stay verbatim by design; never target them.
    const refLines = orig.split("\n").filter((l) => /^[A-Z][A-Za-z'-]+,\s+[A-Z]\.\s/.test(l.trim())).length;
    if (refLines >= 3) return cur;
    if (bm.sim < 65 && bm.phrase < 15 && bm.ai < 20) return cur;
    attempted++;
    // Auto rounds until thresholds met: variant rounds + chained rewrites
    // (r2 output re-rewritten with r3 choices compounds the change).
    const candidates = [
      strongLocalRewrite(orig, 2),
      strongLocalRewrite(orig, 3),
      strongLocalRewrite(orig, 4),
      strongLocalRewrite(strongLocalRewrite(orig, 2), 3),
      strongLocalRewrite(strongLocalRewrite(orig, 3), 4),
      aggressiveRhythm(strongLocalRewrite(orig, 2)),
      aggressiveRhythm(aggressiveRhythm(strongLocalRewrite(orig, 3))),
    ];
    for (const cand of candidates) {
      if (bm.sim < 65 && bm.phrase < 15 && bm.ai < 20) break;
      if (cand === best || !preserves(orig, cand)) continue;
      const cm = metrics(orig, cand);
      const gain = (bm.sim + bm.phrase + Math.max(0, bm.ai - 20) / 2) - (cm.sim + cm.phrase + Math.max(0, cm.ai - 20) / 2);
      if (gain >= 1.5 && cm.ai <= bm.ai + 12) { best = cand; bm = cm; }
    }
    if (best !== cur) redone++;
    return best;
  });
  return { outputs: result, redone, attempted };
}

function fixesFromMatches(
  matches: GrammarMatch[],
  base: string,
): AppliedFix[] {
  const fixes: AppliedFix[] = [];
  for (const m of matches) {
    const replacement = m.replacements?.[0];
    if (!replacement) continue;
    if (m.offset < 0 || m.offset + m.length > base.length) continue;
    fixes.push({
      problem: base.slice(m.offset, m.offset + m.length),
      fix: replacement,
      message: m.shortMessage || m.message || "Grammar fix",
    });
  }
  return fixes;
}

export default function AllInOnePage() {
  const [text, setText] = useState("");
  const [fileName, setFileName] = useState("");
  const [formatInfo, setFormatInfo] = useState<FormatInfo|null>(null);
  const [pageCount, setPageCount] = useState<number | null>(null);
  const [fileNote, setFileNote] = useState("");
  const [dragActive, setDragActive] = useState(false);
  const [extracting, setExtracting] = useState(false);
  const [steps, setSteps] = useState<StepState[]>(
    STEP_DEFS.map(() => ({ status: "idle" as StepStatus, note: "" })),
  );
  const [running, setRunning] = useState(false);
  const [result, setResult] = useState<AllInOneResult | null>(null);
  const [error, setError] = useState("");
  const [copied, setCopied] = useState(false);
  const [downloading, setDownloading] = useState(false);
  const [showParaphrased, setShowParaphrased] = useState(false);
  const [showHumanized, setShowHumanized] = useState(false);
  const [loopNote, setLoopNote] = useState("");
  const [tone, setTone] = useState("personal"); const [level, setLevel] = useState("aggressive");
  const [promptQuery, setPromptQuery] = useState(""); const [promptCat, setPromptCat] = useState("All");
  const [rewriting, setRewriting] = useState<number|null>(null);
  const fileInputRef = useRef<HTMLInputElement>(null);

  const updateStep = (index: number, status: StepStatus, note = "") => {
    setSteps((prev) => {
      const next = [...prev];
      next[index] = { status, note };
      return next;
    });
  };

  const extractTextFromFile = async (file: File) => {
    setExtracting(true); setFileNote(""); setPageCount(null);
    try {
      if (file.size > MAX_FILE_MB * 1024 * 1024) { setFileNote(`That file is over ${MAX_FILE_MB} MB.`); return; }
      const r = await extractFileText(file);
      if (!r.text.trim()) { setFileNote("No text found — scanned image file? Paste text instead."); return; }
      setFormatInfo(r.format); applyExtracted(r.text, file.name, r.pages ?? null, `Format checked first: ${r.format.ext.toUpperCase()} · ${r.format.headings} headings · ${r.format.tables} tables · ${r.format.lists} list items · ${r.format.paragraphs} paragraphs${r.format.fonts.length?` · fonts ${r.format.fonts.join(", ")}`:""}. Download will keep same format/structure.`);
    } catch (e) { setFileNote(e instanceof Error ? e.message : "Could not read that file."); }
    finally { setExtracting(false); }
  };

  const applyExtracted = (
    content: string,
    name: string,
    pages: number | null,
    note: string,
  ) => {
    const truncated = content.length > MAX_CHARS;
    setText(content.slice(0, MAX_CHARS));
    setFileName(name);
    setPageCount(pages);
    setResult(null);
    setError("");
    setFileNote(
      `${note}${pages ? ` ${pages} page${pages === 1 ? "" : "s"}.` : ""}${
        truncated ? ` Only the first ${MAX_CHARS.toLocaleString()} characters were kept (the tools accept up to 30,000 characters).` : ""
      }`,
    );
  };

  const handleFile = (file: File | undefined | null) => {
    if (!file || extracting) return;

    void extractTextFromFile(file);
  };

  const abortRef = useRef<AbortController | null>(null);
  const [elapsed, setElapsed] = useState(0);
  const run = async () => {
    const original = text.trim();
    if (original.length < MIN_CHARS || running) return;
    const ctrl = new AbortController(); abortRef.current = ctrl;
    const words = wordCount(original);
    const budgetMs = words <= 600 ? 30000 : words <= 2000 ? 45000 : 60000; // speed target: 3,760 words under 60s total
    const startedAt = Date.now(); const deadline = startedAt + budgetMs;
    setRunning(true); setError(""); setResult(null); setElapsed(0);
    setSteps(STEP_DEFS.map(() => ({ status: "idle" as StepStatus, note: "" })));
    const timer = setInterval(() => setElapsed(Math.round((Date.now() - startedAt) / 1000)), 1000);
    let aiBefore: DetectResult | null = null;
    let grammarBeforeCount = 0;
    let finalText = original;
    let fixes: AppliedFix[] = [];
    let stopped = false;
    try {
      // Steps 1+2 run in background; they never block the rewrite.
      updateStep(0, "running"); updateStep(1, "running");
      const grammarFirstP = postJson("/api/grammar", { text: original }, 35000, ctrl.signal);
      const detectFirstP = postJson("/api/detect", { text: original }, 15000, ctrl.signal);

      // Steps 3+4 merged: ONE rewrite pass, section-parallel.
      updateStep(2, "running", "Single pass — paraphrase + humanize together");
      updateStep(3, "running", "Sections rewriting in parallel…");
      const rw = await rewriteSinglePass(original, tone, level, deadline - 15000, ctrl.signal,
        (d, t, ai, local) => {
          const eta = d > 0 ? Math.max(0, Math.round(((Date.now() - startedAt) / d) * (t - d) / 1000)) : 0;
          updateStep(3, "running", `Section ${d} of ${t} done (${ai} AI, ${local} local) · ~${eta}s left · cap ${Math.round(budgetMs / 1000)}s`);
        });
      stopped = rw.stopped;
      // Targeted second pass on failing sections only (instant, local).
      const targeted = targetedSecondPass(rw.sections, rw.outputs);
      finalText = repairDegenerate(targeted.outputs.join("\n\n"));
      const sim0 = localSimilarity(original, finalText);
      updateStep(2, "done", `${wordCount(finalText)} words rewritten in one pass`);
      const humanizePass = sim0.similarity < 70 && phraseSimilarity(original, finalText) < 20;
      updateStep(3, humanizePass ? "done" : "partial",
        `${humanizePass ? "Finished ✓" : "Finished — partial (still improving needed, download works)"} · ${rw.total} sections: ${rw.aiSections} AI-rewritten, ${rw.localSections} local rewrite (AI quota/time), ${targeted.redone}/${targeted.attempted} targeted second-pass — none kept original · word similarity ${sim0.similarity}% · phrase overlap ${phraseSimilarity(original, finalText)}%${stopped ? " · stopped/time cap — partial result below" : ""}`);

      // Step 5: grammar auto-fix, verified by actual diff.
      updateStep(4, "running");
      if (!ctrl.signal.aborted && Date.now() < deadline) {
        const gf = await postJson("/api/grammar", { text: finalText }, Math.max(5000, Math.min(15000, deadline - Date.now())), ctrl.signal);
        if (gf.ok && !gf.data.error && typeof gf.data.corrected === "string") {
          const g = gf.data as unknown as GrammarResponse & { appliedFixes?: number; changed?: boolean };
          const base = finalText;
          fixes = fixesFromMatches(g.matches ?? [], base);
          finalText = repairDegenerate(g.corrected || base);
          const diff = finalText !== base;
          updateStep(4, "done", diff
            ? `${g.appliedFixes ?? fixes.length} grammar fixes applied (verified: text changed)`
            : "Grammar checked — no changes needed");
          if (!diff) fixes = [];
        } else updateStep(4, "partial", "Finished — partial: grammar service busy — final text shown without this pass, download still works");
      } else updateStep(4, "partial", "Skipped (stop/time cap) — partial result below, download works");

      // Background steps 1+2, capped wait.
      const capWait = <T,>(p: Promise<T>) => Promise.race([p, new Promise<never>((_, rej) => setTimeout(() => rej(new Error("cap")), 4000))]);
      const [grammarFirst, detectFirst] = await Promise.allSettled([capWait(grammarFirstP), capWait(detectFirstP)]);
      if (grammarFirst.status === "fulfilled" && grammarFirst.value.ok && !grammarFirst.value.data.error) {
        grammarBeforeCount = ((grammarFirst.value.data as unknown as GrammarResponse).matches ?? []).length;
        updateStep(0, "done", grammarBeforeCount === 0 ? "No issues found" : `${grammarBeforeCount} issues found`);
      } else updateStep(0, "partial", "Couldn't run this check — rewrite still finished below");
      if (detectFirst.status === "fulfilled" && detectFirst.value.ok && typeof detectFirst.value.data.score === "number") {
        aiBefore = detectFirst.value.data as unknown as DetectResult;
        updateStep(1, "done", `${aiBefore.score}% likely AI — ${aiBefore.verdict}`);
      } else updateStep(1, "partial", "Couldn't run this check — rewrite still finished below");

      // Step 6 local instant: similarity + AI re-check (no API round trip).
      const similarity = localSimilarity(original, finalText);
      const ens = ensembleDetect(finalText);
      const aiAfter: DetectResult = { score: ens.avgAi, verdict: ens.avgAi < 30 ? "Likely human-written" : ens.avgAi < 55 ? "Mixed — some AI-like patterns" : "Likely AI-written", reasons: [], stats: { words: wordCount(finalText), sentences: sentences(finalText).length, avgSentenceLength: 0, sentenceLengthStdDev: 0, repeatedTrigrams: 0, aiPhraseHits: [] } };
      const verdict = evaluateLoop(finalText, similarity.similarity, formatInfo);
      const secs = Math.round((Date.now() - startedAt) / 1000);
      updateStep(5, verdict.pass ? "done" : "partial",
        `${verdict.pass ? "Finished ✓ PASS" : "Finished — PARTIAL (not stuck; result below is downloadable)"} · Word similarity ${similarity.similarity}% · phrase overlap ${phraseSimilarity(original, finalText)}% · local AI avg ${ens.avgAi}% (worst ${ens.worstAi}%) · finished in ${secs}s${verdict.pass ? "" : " · Still: " + verdict.reasons.join("; ")}`);
      setLoopNote(stopped
        ? `Stopped/time cap at ${secs}s — partial result kept and downloadable. Run again to finish remaining sections (done sections are cached).`
        : `${verdict.pass ? "✅ PASS" : "⚠️ PARTIAL — finished, not stuck"} in ${secs}s (cap ${Math.round(budgetMs / 1000)}s). Download buttons below always work. One pass + auto targeted rounds on failing sections only. Word similarity counts shared vocabulary (subject terms naturally stay); phrase overlap is the near-verbatim copying signal. Local scores are estimates; external detectors (ZeroGPT etc.) can still flag it. No bypass guarantee.`);
      setResult({ loops: 1, verdict, loopHistory: [`Single pass ${secs}s: ${rw.aiSections} AI + ${rw.localSections} local sections, similarity ${similarity.similarity}%, phrase ${phraseSimilarity(original, finalText)}%, AI avg ${ens.avgAi}%`],
        original, finalText, aiBefore, aiAfter, paraphrased: null, humanized: finalText, grammarBeforeCount, fixes, similarity });
    } catch {
      // Partial result always downloadable, never a dead end.
      setError("Something went wrong — partial result below if any section finished. Your original text is still above.");
      if (finalText !== original) setResult({ loops: 1, verdict: null, loopHistory: [], original, finalText, aiBefore, aiAfter: null, paraphrased: null, humanized: finalText, grammarBeforeCount, fixes, similarity: localSimilarity(original, finalText) });
    } finally { clearInterval(timer); setRunning(false); abortRef.current = null; }
  };

  const copyFinal = async () => {
    if (!result) return;
    try {
      await navigator.clipboard.writeText(result.finalText);
    } catch {
      const ta = document.createElement("textarea");
      ta.value = result.finalText;
      document.body.appendChild(ta);
      ta.select();
      document.execCommand("copy");
      document.body.removeChild(ta);
    }
    setCopied(true);
    setTimeout(() => setCopied(false), 2000);
  };

  const downloadTxt = () => {
    if (!result) return;
    const blob = new Blob([result.finalText], { type: "text/plain;charset=utf-8" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = "Assignment-Helper-Fixed-Text.txt";
    a.click();
    URL.revokeObjectURL(url);
  };

  const downloadSameFormat = async (chosen?: string) => {
    if (!result || downloading) return; setDownloading(true);
    try {
      const blocks = formatInfo ? applyToBlocks(formatInfo.blocks, result.finalText) : blocksFromText(result.finalText);
      const ext = chosen || formatInfo?.ext || "docx";
      let blob: Blob; let name: string;
      if (ext === "pdf") { blob = makePdf(blocks, fileName || "Fixed Document"); name = "Assignment-Helper-Fixed.pdf"; }
      else if (ext === "txt") { blob = new Blob([result.finalText],{type:"text/plain"}); name = "Assignment-Helper-Fixed.txt"; }
      else if (ext === "md") { blob = new Blob([blocksToMd(blocks)],{type:"text/markdown"}); name = "Assignment-Helper-Fixed.md"; }
      else if (ext === "html") { blob = new Blob([blocksToHtml(blocks,fileName||"Fixed Document")],{type:"text/html"}); name = "Assignment-Helper-Fixed.html"; }
      else if (ext === "rtf") { blob = new Blob([blocksToRtf(blocks)],{type:"application/rtf"}); name = "Assignment-Helper-Fixed.rtf"; }
      else if (ext === "csv") { blob = new Blob([blocks.map(b=>b.rows?b.rows.map(r=>r.map(c=>`"${c.replace(/"/g,'""')}"`).join(",")).join("\n"):`"${b.text.replace(/"/g,'""')}"`).join("\n")],{type:"text/csv"}); name = "Assignment-Helper-Fixed.csv"; }
      else if (ext === "json") { blob = new Blob([JSON.stringify({title:fileName,blocks,text:result.finalText},null,2)],{type:"application/json"}); name = "Assignment-Helper-Fixed.json"; }
      else if (ext === "odt") { const JSZip=(await import("jszip")).default; const z=new JSZip(); z.file("mimetype","application/vnd.oasis.opendocument.text",{compression:"STORE"}); z.file("content.xml",`<?xml version="1.0"?><office:document-content xmlns:office="urn:oasis:names:tc:opendocument:xmlns:office:1.0" xmlns:text="urn:oasis:names:tc:opendocument:xmlns:text:1.0"><office:body><office:text>${blocks.map(b=>`<text:p>${b.text.replace(/&/g,"&amp;").replace(/</g,"&lt;")}</text:p>`).join("")}</office:text></office:body></office:document-content>`); z.file("META-INF/manifest.xml",`<?xml version="1.0"?><manifest:manifest xmlns:manifest="urn:oasis:names:tc:opendocument:xmlns:manifest:1.0"><manifest:file-entry manifest:full-path="/" manifest:media-type="application/vnd.oasis.opendocument.text"/><manifest:file-entry manifest:full-path="content.xml" manifest:media-type="text/xml"/></manifest:manifest>`); blob=await z.generateAsync({type:"blob",mimeType:"application/vnd.oasis.opendocument.text"}); name="Assignment-Helper-Fixed.odt"; }
      else {
        const children = blocks.map(b => b.type==="table"&&b.rows
          ? new Table({ rows: b.rows.map(r=>new TableRow({children:r.map(c=>new TableCell({children:[new Paragraph(c)]}))})) })
          : new Paragraph({ text:b.text, heading:b.type==="h1"?HeadingLevel.HEADING_1:b.type==="h2"?HeadingLevel.HEADING_2:b.type==="h3"?HeadingLevel.HEADING_3:undefined, bullet:b.type==="li"?{level:0}:undefined, spacing:{after:160} }));
        blob = await Packer.toBlob(new Document({ sections:[{children}] })); name = "Assignment-Helper-Fixed.docx";
      }
      const a=document.createElement("a"); a.href=URL.createObjectURL(blob); a.download=name; a.click();
    } finally { setDownloading(false); }
  };
  const downloadDocx = downloadSameFormat;

  const canRun = text.trim().length >= MIN_CHARS && !running;
  const runningStep = steps.findIndex((s) => s.status === "running");

  return (
    <ToolShell
      icon={<Wand2 className="h-4 w-4" />}
      badge="All-in-One Fix"
      variant="desk"
      kicker="Flagship · All-in-One"
      redNote="✎ one desk, six jobs — grammar, AI check, paraphrase, humanize, fix, compare"
      title="Paste once. Fix everything."
      description="One click runs the whole pipeline: grammar check, AI check, paraphrase, humanize, auto grammar fix and a similarity check — and hands you the final text, ready to submit."
    >
      {/* ---------- Input card ---------- */}
      <div className="card p-5 sm:p-6">
        {/* PDF / TXT upload */}
        <div
          onDragOver={(e) => {
            e.preventDefault();
            setDragActive(true);
          }}
          onDragLeave={() => setDragActive(false)}
          onDrop={(e) => {
            e.preventDefault();
            setDragActive(false);
            handleFile(e.dataTransfer.files?.[0]);
          }}
          className={`flex flex-col items-center justify-center rounded-2xl border-2 border-dashed px-4 py-6 text-center transition-all duration-200 ${
            dragActive
              ? "border-brand-500 bg-brand-50/60"
              : "border-slate-200 bg-slate-50/60 hover:border-brand-300 hover:bg-brand-50/40"
          }`}
        >
          <span className="flex h-11 w-11 items-center justify-center rounded-md bg-[#1c2b4a] text-white">
            <FileUp className="h-5 w-5" />
          </span>
          <p className="mt-3 text-sm font-semibold text-slate-900">
            Drop your file here (PDF/DOCX/ODT/PPTX/XLSX/TXT), or{" "}
            <button
              type="button"
              onClick={() => fileInputRef.current?.click()}
              className="text-brand-600 underline decoration-brand-300 underline-offset-2 hover:text-brand-700"
            >
              choose a file
            </button>
          </p>
          <p className="mt-1 text-xs leading-relaxed text-slate-500">
            PDF, DOCX, ODT, PPTX, XLSX, TXT and more, up to {MAX_FILE_MB} MB. The text is extracted in your browser —
            your file never leaves your device.
          </p>
          <input
            ref={fileInputRef}
            type="file"
            accept={ACCEPTED}
            className="hidden"
            onChange={(e) => {
              handleFile(e.target.files?.[0]);
              e.target.value = "";
            }}
          />
          {extracting && (
            <p className="mt-3 inline-flex items-center gap-2 text-sm font-medium text-brand-700">
              <Loader2 className="h-4 w-4 animate-spin" />
              Reading your file…
            </p>
          )}
          {fileName && !extracting && (
            <p className="mt-3 inline-flex flex-wrap items-center justify-center gap-2 rounded-full bg-white px-3.5 py-1.5 text-xs font-semibold text-slate-700 ring-1 ring-slate-200">
              <FileText className="h-3.5 w-3.5 text-brand-600" />
              {fileName}
              {pageCount ? <span className="text-slate-400">· {pageCount} page{pageCount === 1 ? "" : "s"}</span> : null}
            </p>
          )}
        </div>
        {fileNote && (
          <p className="mt-3 rounded-xl border border-sky-200 bg-sky-50 px-4 py-3 text-sm leading-relaxed text-sky-800">
            {fileNote}
          </p>
        )}

        <label htmlFor="all-in-one-input" className="mt-6 block text-sm font-semibold text-slate-900">
          Your text
        </label>
        <textarea
          id="all-in-one-input"
          value={text}
          onChange={(e) => {
            setText(e.target.value.slice(0, MAX_CHARS));
            setResult(null);
          }}
          rows={10}
          placeholder="Paste your assignment, essay or SOP draft here — or upload a PDF above and it will appear here…"
          className="mt-2 w-full resize-y rounded-2xl border border-slate-200 bg-white px-4 py-3 text-[15px] leading-relaxed text-slate-800 placeholder:text-slate-400 focus:border-brand-500 focus:ring-2 focus:ring-brand-200 focus:outline-none"
        />
        <div className="mt-2 flex flex-wrap items-center justify-between gap-2">
          <WordStats text={text} />
          <span className="text-xs font-medium text-slate-400">
            {text.length.toLocaleString()} / {MAX_CHARS.toLocaleString()} characters
          </span>
        </div>

        <div className="mt-5 flex flex-wrap items-center gap-2 text-sm"><span className="font-semibold">Tone:</span>{["personal","casual","fluent","simple","formal","academic","creative","standard"].map(t=><button key={t} onClick={()=>setTone(t)} className={`rounded-full px-3 py-1.5 text-xs font-semibold ring-1 ${tone===t?"bg-slate-900 text-white":"bg-white ring-slate-200"}`}>{t}</button>)}<span className="text-xs text-slate-500">fluent English · rewrite full sentences · personalized suggestions below</span></div>
        <div className="mt-3 flex flex-wrap items-center gap-2 text-sm"><span className="font-semibold">Rewrite level:</span>{[["light","Light"],["medium","Medium"],["aggressive","Aggressive"],["ninja","Ninja (multi-pass)"]].map(([v,l])=><button key={v} onClick={()=>setLevel(v)} className={`rounded-full px-3 py-1.5 text-xs font-semibold ring-1 ${level===v?"bg-slate-900 text-white":"bg-white ring-slate-200"}`}>{l}</button>)}</div>
        <div className="mt-6 flex flex-wrap items-center gap-3">
          <PrimaryButton onClick={run} disabled={!canRun} loading={running}>
            <Sparkles className="h-4 w-4" />
            {running ? `Fixing… ${elapsed}s (tap Stop to keep partial)` : "Fix Everything"}
          </PrimaryButton>
          {running && <button onClick={() => abortRef.current?.abort()} className="inline-flex items-center gap-2 rounded-full bg-rose-600 px-5 py-2.5 text-sm font-semibold text-white shadow-sm hover:bg-rose-700 active:scale-95">Stop — keep partial result</button>}
          <ClearButton
            onClick={() => {
              setText("");
              setResult(null);
              setError("");
              setFileName("");
              setPageCount(null);
              setFileNote("");
            }}
            disabled={!text && !result && !error && !fileName}
          />
          <button
            onClick={() => {
              setText(EXAMPLE_TEXT);
              setResult(null);
              setError("");
              setFileName("");
              setPageCount(null);
              setFileNote("");
            }}
            className="inline-flex items-center gap-1.5 rounded-full border border-brand-200 bg-brand-50 px-3.5 py-2.5 text-xs font-semibold text-brand-700 transition-colors hover:bg-brand-100"
          >
            Try an example
          </button>
          {text.trim().length > 0 && text.trim().length < MIN_CHARS && (
            <span className="text-xs font-medium text-amber-700">
              Paste at least {MIN_CHARS} characters to run the full pipeline.
            </span>
          )}
        </div>
      </div>

      {/* ---------- Progress checklist ---------- */}
      {(running || steps.some((s) => s.status !== "idle")) && (
        <motion.div
          initial={{ opacity: 0, y: 16 }}
          animate={{ opacity: 1, y: 0 }}
          transition={{ duration: 0.4, ease: [0.22, 1, 0.36, 1] }}
          className="card mt-5 p-5 sm:p-6"
        >
          <h2 className="text-sm font-semibold text-slate-900">
            {running
              ? `Working… ${elapsed}s · step ${Math.max(1, runningStep + 1)} of ${STEP_DEFS.length} — progress below, Stop keeps partial`
              : result?.verdict
                ? (result.verdict.pass ? "✅ Finished — PASS · download below" : "⚠️ Finished — PARTIAL (not stuck) · download below")
                : "All steps finished — download below"}
          </h2>
          <ul className="mt-4 space-y-3">
            {STEP_DEFS.map((step, i) => {
              const state = steps[i];
              return (
                <li key={step.title} className="flex items-start gap-3">
                  <span className="mt-0.5 shrink-0">
                    {state.status === "running" && (
                      <Loader2 className="h-5 w-5 animate-spin text-brand-600" />
                    )}
                    {state.status === "done" && (
                      <CheckCircle2 className="h-5 w-5 text-emerald-500" />
                    )}
                    {state.status === "partial" && (
                      <AlertTriangle className="h-5 w-5 text-amber-500" />
                    )}
                    {state.status === "failed" && (
                      <XCircle className="h-5 w-5 text-rose-500" />
                    )}
                    {state.status === "idle" && (
                      <span className="flex h-5 w-5 items-center justify-center rounded-full bg-slate-100 text-[11px] font-bold text-slate-400 ring-1 ring-slate-200">
                        {i + 1}
                      </span>
                    )}
                  </span>
                  <span className="min-w-0 flex-1">
                    <span
                      className={`block text-sm font-semibold ${
                        state.status === "failed" ? "text-rose-700" : state.status === "partial" ? "text-amber-700" : "text-slate-900"
                      }`}
                    >
                      {step.title}
                    </span>
                    <span className="block text-xs leading-relaxed text-slate-500">
                      {state.note || step.hint}
                    </span>
                  </span>
                </li>
              );
            })}
          </ul>
        </motion.div>
      )}

      {loopNote && <div className="card mt-4 p-4 text-sm font-semibold text-slate-800">🔁 {loopNote}</div>}
      {running && <LoadingSkeleton lines={5} />}
      {error && <ErrorBanner message={error} />}

      {/* ---------- Results ---------- */}
      <AnimatePresence>
        {result && (
          <motion.div
            key="all-in-one-result"
            initial={{ opacity: 0, y: 16 }}
            animate={{ opacity: 1, y: 0 }}
            exit={{ opacity: 0, y: -8 }}
            transition={{ duration: 0.45, ease: [0.22, 1, 0.36, 1] }}
          >
            <ResultCard
              title="Your fixed text — ready to use"
              text={result.finalText}
              words={wordCount(result.finalText)}
              accent="emerald"
            />
            <div className="mt-4 flex flex-wrap gap-3">
              <button
                onClick={copyFinal}
                className="inline-flex items-center gap-2 rounded-full bg-slate-900 px-5 py-2.5 text-sm font-semibold text-white shadow-sm transition-all hover:bg-slate-700 active:scale-95"
              >
                {copied ? <Check className="h-4 w-4 text-emerald-400" /> : <Copy className="h-4 w-4" />}
                {copied ? "Copied!" : "Copy final text"}
              </button>
              <button
                onClick={downloadTxt}
                className="inline-flex items-center gap-2 rounded-full bg-white px-5 py-2.5 text-sm font-semibold text-slate-900 shadow-sm ring-1 ring-slate-200 transition-all hover:bg-slate-50 active:scale-95"
              >
                <Download className="h-4 w-4" />
                Download .txt
              </button>
              <button
                onClick={() => downloadDocx()}
                disabled={downloading}
                className="inline-flex items-center gap-2 rounded-full bg-white px-5 py-2.5 text-sm font-semibold text-slate-900 shadow-sm ring-1 ring-slate-200 transition-all hover:bg-slate-50 active:scale-95 disabled:opacity-50"
              >
                <FileText className="h-4 w-4" />
                {downloading ? "Preparing…" : `Download same format (${(formatInfo?.ext||"docx").toUpperCase()})`}
              </button>
              <span className="inline-flex flex-wrap items-center gap-1.5 text-xs font-semibold text-slate-500">Download as:{DOWNLOAD_FORMATS.map(f=><button key={f} onClick={()=>downloadSameFormat(f)} disabled={downloading} className={`rounded-full px-3 py-1.5 ring-1 ${f===(formatInfo?.ext||"docx")?"bg-emerald-600 text-white ring-emerald-600":"bg-white ring-slate-200 hover:bg-slate-50"}`}>{f.toUpperCase()}{f===formatInfo?.ext?" (same)":""}</button>)}</span>
              <button onClick={() => {
                const rep = plagiarismReport(result.finalText, result.original);
                const full = { plagiarismVsOriginal: rep, repeatedPhrases: repeatedPhrases(result.finalText), aiBefore: result.aiBefore, aiAfter: result.aiAfter, grammarFixes: result.fixes, note: "Estimate only. Not a Turnitin/web database check." };
                const blob = new Blob([JSON.stringify(full, null, 2)], { type: "text/plain" });
                const a = document.createElement("a"); a.href = URL.createObjectURL(blob); a.download = "Full-Report.txt"; a.click();
              }} className="inline-flex items-center gap-2 rounded-full bg-white px-5 py-2.5 text-sm font-semibold text-slate-900 shadow-sm ring-1 ring-slate-200 hover:bg-slate-50">
                <Download className="h-4 w-4" /> Download full report
              </button>
            </div>

            {/* Step result cards */}
            <div className="mt-6 grid gap-5 md:grid-cols-3">
              {/* AI before vs after */}
              <div className="card p-5">
                <p className="flex items-center gap-2 text-sm font-semibold text-slate-900">
                  <ScanSearch className="h-4 w-4 text-emerald-600" />
                  AI score — before vs after
                </p>
                {result.aiBefore && result.aiAfter ? (
                  <>
                    <div className="mt-4 flex items-end justify-center gap-3 text-center">
                      <div>
                        <p className="text-3xl font-bold text-slate-400">{result.aiBefore.score}%</p>
                        <p className="mt-1 text-xs font-medium text-slate-500">Before</p>
                        <p className="text-xs text-slate-400">{result.aiBefore.verdict}</p>
                      </div>
                      <span className="pb-6 text-xl font-bold text-slate-300">→</span>
                      <div>
                        <p className="text-3xl font-bold text-emerald-600">{result.aiAfter.score}%</p>
                        <p className="mt-1 text-xs font-medium text-slate-500">After</p>
                        <p className="text-xs text-slate-400">{result.aiAfter.verdict}</p>
                      </div>
                    </div>
                    <p className="mt-3 text-center text-xs leading-relaxed text-slate-500">
                      {result.aiAfter.score < result.aiBefore.score
                        ? `Down ${result.aiBefore.score - result.aiAfter.score} points — the final text reads more human.`
                        : result.aiAfter.score === result.aiBefore.score
                          ? "Same score — the wording changed, but the AI patterns stayed similar."
                          : `Up ${result.aiAfter.score - result.aiBefore.score} points — the rewrite still shows AI-like patterns, so read it once and add your own voice.`}
                    </p>
                  </>
                ) : (
                  <p className="mt-3 text-sm leading-relaxed text-slate-500">
                    The AI check could not run on{" "}
                    {result.aiBefore ? "the final text" : "your original text"} — that step
                    was skipped, the rest of the fixes still ran.
                  </p>
                )}
                <p className="mt-3 text-[11px] leading-relaxed text-slate-400">
                  Estimate only — heuristics, not a guarantee.
                </p>
              </div>

              {/* Similarity */}
              <div className="card p-5">
                <p className="flex items-center gap-2 text-sm font-semibold text-slate-900">
                  <Scale className="h-4 w-4 text-rose-500" />
                  Similarity — final vs original
                </p>
                {result.similarity ? (
                  <>
                    <p className="mt-4 text-center text-3xl font-bold text-slate-900">
                      {result.similarity.similarity}%
                    </p>
                    <p className="mt-2 text-center text-xs leading-relaxed text-slate-500">
                      {result.similarity.similarity >= 70
                        ? "Very close to your original — the meaning is fully kept, with light rewording."
                        : result.similarity.similarity >= 40
                          ? "Well reworded — clearly different wording, same meaning."
                          : "Very different wording — read it once to make sure every fact is still right."}
                    </p>
                    {result.similarity.overlapWords.length > 0 && (
                      <p className="mt-3 text-xs leading-relaxed text-slate-400">
                        Words that stayed the same:{" "}
                        {result.similarity.overlapWords.slice(0, 12).join(", ")}
                      </p>
                    )}
                  </>
                ) : (
                  <p className="mt-3 text-sm leading-relaxed text-slate-500">
                    The similarity check could not run — that step was skipped, the rest of
                    the fixes still ran.
                  </p>
                )}
              </div>

              {/* Grammar fixes */}
              <div className="card p-5">
                <p className="flex items-center gap-2 text-sm font-semibold text-slate-900">
                  <Wrench className="h-4 w-4 text-blue-500" />
                  Grammar fixes applied
                </p>
                <p className="mt-4 text-center text-3xl font-bold text-slate-900">
                  {result.fixes.length}
                </p>
                <p className="mt-2 text-center text-xs leading-relaxed text-slate-500">
                  {result.fixes.length === 0
                    ? "No grammar fixes were needed on the final text."
                    : `fix${result.fixes.length === 1 ? "" : "es"} applied automatically to your final text.`}
                </p>
                {result.grammarBeforeCount > 0 && (
                  <p className="mt-2 text-center text-xs text-slate-400">
                    Your original had {result.grammarBeforeCount} issue
                    {result.grammarBeforeCount === 1 ? "" : "s"} before the rewrite.
                  </p>
                )}
              </div>
            </div>

            
            {result.verdict && <div className="card mt-5 p-5"><h3 className="text-sm font-semibold">{result.verdict.pass ? "✅ Finished — PASS" : "⚠️ Finished — PARTIAL (not stuck, download above works)"} · {result.loops} round{result.loops===1?"":"s"}</h3><ul className="mt-2 space-y-1 text-xs text-slate-600">{result.loopHistory.map((h,i)=><li key={i}>{h}</li>)}</ul><p className="mt-2 text-xs">{result.verdict.format.detail}</p>{!result.verdict.pass && <p className="mt-1 text-xs text-rose-600">Still: {result.verdict.reasons.join("; ")} — no detector pass is guaranteed; adding your own words helps most.</p>}</div>}
            {/* Multi-detector comparison */}
            <div className="card mt-5 p-5 sm:p-6 overflow-x-auto">
              <h3 className="text-sm font-semibold text-slate-900">How humanized? 7 detector methods compared (ZeroGPT/JustDone/GPTZero/QuillBot/Solvely-style)</h3>
              <p className="mt-1 text-xs text-slate-500">Local methods modelled on signals ZeroGPT/GPTZero/Copyleaks publish (perplexity + burstiness). Not those sites themselves — detectors disagree with each other, and no tool can guarantee a ZeroGPT/Turnitin pass. Turnitin flags humanizer text.</p>
              <table className="mt-4 w-full text-sm"><thead><tr className="text-left text-xs text-slate-500"><th className="py-2">Method</th><th>Before AI%</th><th>After AI%</th><th>Humanized</th><th>Signal</th></tr></thead>
              <tbody>{ensembleDetect(result.finalText).methods.map((m,i)=>{const b=ensembleDetect(result.original).methods[i];return(<tr key={m.id} className="border-t border-slate-100"><td className="py-2 font-medium">{m.name}<span className="block text-[11px] text-slate-400">{m.styleOf}</span></td><td>{b.aiScore}%</td><td className="font-bold text-emerald-600">{m.aiScore}%</td><td>{m.humanScore}%</td><td className="text-xs text-slate-500">{m.signal}</td></tr>)})}</tbody></table>
              <p className="mt-3 text-sm font-semibold">Average: {ensembleDetect(result.original).avgAi}% AI → {ensembleDetect(result.finalText).avgAi}% AI · {ensembleDetect(result.finalText).humanized}% humanized · worst method {ensembleDetect(result.finalText).worstAi}%</p>
              {(()=>{const flagged=sentences(result.finalText).map(x=>({x,score:ensembleDetect(x).avgAi})).filter(y=>y.score>=35).sort((a,b)=>b.score-a.score).slice(0,8);return flagged.length?<div className="mt-4"><h4 className="text-xs font-semibold">Sentence heatmap — most AI-like sentences left</h4><ul className="mt-2 space-y-1">{flagged.map((f,i)=><li key={i} className="rounded bg-amber-50 px-2 py-1 text-xs"><b>{f.score}%</b> {f.x}</li>)}</ul></div>:<p className="mt-3 text-xs text-emerald-600">Sentence heatmap: no sentence scores 35%+ AI.</p>})()}
              <details className="mt-3 text-xs text-slate-500"><summary className="cursor-pointer font-semibold">Top detector sites researched</summary><ul className="mt-2 space-y-1">{DETECTOR_RESEARCH.map(d=><li key={d.site}><b>{d.site}</b> — free: {d.free}. {d.note}</li>)}</ul></details>
            </div>

            {/* Grammar fix list */}
            {result.fixes.length > 0 && (
              <div className="card mt-5 p-5 sm:p-6">
                <h3 className="text-sm font-semibold text-slate-900">
                  What was fixed ({result.fixes.length})
                </h3>
                <ul className="mt-4 space-y-3">
                  {result.fixes.map((f, i) => (
                    <li key={`${f.problem}-${i}`} className="text-sm leading-relaxed text-slate-600">
                      <span className="font-semibold text-slate-900">{f.message}:</span>{" "}
                      <span className="rounded bg-rose-50 px-1.5 py-0.5 font-medium text-rose-700 ring-1 ring-rose-200">
                        {f.problem}
                      </span>
                      {"  →  "}
                      <span className="rounded bg-emerald-50 px-1.5 py-0.5 font-medium text-emerald-700 ring-1 ring-emerald-200">
                        {f.fix}
                      </span>
                    </li>
                  ))}
                </ul>
              </div>
            )}

            {/* Collapsible intermediate versions */}
            {result.paraphrased && (
              <details className="card group mt-5 px-5 py-4 transition-all duration-200 open:shadow-md">
                <summary className="flex cursor-pointer list-none items-center justify-between gap-4 text-[15px] font-semibold text-slate-900">
                  Paraphrased version
                  <ChevronDown className="h-5 w-5 shrink-0 text-slate-400 transition-transform duration-300 group-open:rotate-180" />
                </summary>
                <p className="mt-3 text-sm leading-relaxed whitespace-pre-wrap text-slate-600">
                  {result.paraphrased}
                </p>
              </details>
            )}
            {result.humanized && (
              <details className="card group mt-3 px-5 py-4 transition-all duration-200 open:shadow-md">
                <summary className="flex cursor-pointer list-none items-center justify-between gap-4 text-[15px] font-semibold text-slate-900">
                  Humanized version
                  <ChevronDown className="h-5 w-5 shrink-0 text-slate-400 transition-transform duration-300 group-open:rotate-180" />
                </summary>
                <p className="mt-3 text-sm leading-relaxed whitespace-pre-wrap text-slate-600">
                  {result.humanized}
                </p>
              </details>
            )}

            <p className="mt-6 text-center text-xs leading-relaxed text-slate-400">
              Read the final text once in your own voice before submitting — and follow
              your school&apos;s rules about AI use.
            </p>
          </motion.div>
        )}
      </AnimatePresence>
      <div className="card mt-5 p-5 sm:p-6">
        <h3 className="text-sm font-semibold">2,000 AI prompts library ({PROMPT_LIBRARY.length} prompts)</h3>
        <div className="mt-3 flex flex-wrap gap-2"><input value={promptQuery} onChange={e=>setPromptQuery(e.target.value)} placeholder="Search prompts…" className="rounded-full border px-4 py-2 text-sm"/><select value={promptCat} onChange={e=>setPromptCat(e.target.value)} className="rounded-full border px-3 py-2 text-sm">{PROMPT_CATEGORIES.map(c=><option key={c}>{c}</option>)}</select></div>
        <ul className="mt-3 space-y-2">{searchPrompts(promptQuery,promptCat,12).map(pr=><li key={pr.id} className="flex gap-2 text-sm"><span className="font-semibold text-brand-600">{pr.category}</span><span className="flex-1">{pr.prompt}</span><button className="text-xs font-semibold underline" onClick={()=>navigator.clipboard?.writeText(pr.prompt)}>Copy</button><button className="text-xs font-semibold underline" onClick={()=>setText(pr.prompt)}>Use</button></li>)}</ul>
      </div>
      {result && <div className="card mt-5 p-5 sm:p-6"><h3 className="text-sm font-semibold">Personalized suggestions + rewrite any sentence with a click</h3>
        <ul className="mt-2 list-disc pl-5 text-sm text-slate-600">{ensembleDetect(result.finalText).methods.filter(m=>m.aiScore>=35).map(m=><li key={m.id}>{m.name}: {m.signal} — shorten some sentences, lengthen others, use simpler words and your own example.</li>)}{ensembleDetect(result.finalText).avgAi<35&&<li>Reads human locally. Still read aloud and add one personal example only you know.</li>}</ul>
        <div className="mt-4 space-y-2">{sentences(result.finalText).map((sent,i)=><div key={i} className="flex gap-2 text-sm"><span className="flex-1">{sent}</span><button disabled={rewriting!==null} className="shrink-0 rounded-full bg-slate-900 px-3 py-1 text-xs font-semibold text-white disabled:opacity-50" onClick={async()=>{setRewriting(i);const r=await postJson("/api/humanize",{text:sent,tone,level},25000);if(r.ok&&typeof r.data.result==="string"){const parts=sentences(result.finalText);parts[i]=(r.data.result as string).trim();setResult({...result,finalText:parts.join(" ")});}setRewriting(null);}}>{rewriting===i?"Rewriting…":"Rewrite"}</button></div>)}</div>
      </div>}
    </ToolShell>
  );
}
