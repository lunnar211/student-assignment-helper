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
import { wordCount, sentences, humanRhythm, aggressiveRhythm, repairDegenerate } from "@/lib/text";
import { PROMPT_LIBRARY, PROMPT_CATEGORIES, searchPrompts } from "@/lib/prompts";
import { ACCEPTED, extractFileText } from "@/lib/extract";
import { plagiarismReport, repeatedPhrases } from "@/lib/report";
import { ensembleDetect, DETECTOR_RESEARCH } from "@/lib/detectors";
import { evaluateLoop, loopScore, MAX_LOOPS, type LoopVerdict } from "@/lib/pipeline";
import { applyToBlocks, blocksFromText, blocksToHtml, blocksToMd, blocksToRtf, DOWNLOAD_FORMATS, makePdf, type FormatInfo } from "@/lib/format";

const MAX_CHARS = 30000;
const MIN_CHARS = 30;
const MAX_FILE_MB = 10;

const EXAMPLE_TEXT =
  "Education is very important for every student. Moreover, it is important to note that education plays a crucial role in todays fast-paced world. Their are many benefits of education, it help students to learn new things and it makes there future better. In conclusion, education is the key to success and it is essential to everyones life.";

type StepStatus = "idle" | "running" | "done" | "failed";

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
): Promise<{ ok: boolean; data: Record<string, unknown> }> {
  // One retry on network errors / 5xx (the AI backends are flaky). A 400 is a
  // real validation error — retrying it would fail the same way.
  for (let attempt = 0; attempt < 2; attempt++) {
    try {
      const res = await fetch(url, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(body),
      });
      let data: Record<string, unknown> = {};
      try {
        data = (await res.json()) as Record<string, unknown>;
      } catch {
        // Keep empty data on a bad response.
      }
      if (res.ok || res.status === 400) return { ok: res.ok, data };
    } catch {
      // Network error — retry once below.
    }
    if (attempt === 0) await new Promise((r) => setTimeout(r, 1500));
  }
  return { ok: false, data: { error: "network error" } };
}

/**
 * AI steps (paraphrase / humanize) run on a free backend that rate-limits
 * under bursts. If a call comes back with the "fallback" answer, wait 10
 * seconds (lets the rate-limit window pass) and try once more. The page can
 * wait — unlike the server route, it has no 60-second limit.
 */
async function postAiWithRetry(
  url: string,
  body: unknown,
): Promise<{ ok: boolean; data: Record<string, unknown> }> {
  let last = await postJson(url, body);
  for (let attempt = 1; attempt < 3; attempt++) {
    if (last.ok && last.data.provider !== "fallback") return last;
    await new Promise((r) => setTimeout(r, 4000 * attempt));
    last = await postJson(url, body);
  }
  return last;
}


/** Long text: call humanize section-by-section from the browser (no 60s
 *  server limit per section). A failed/partial section is retried in
 *  smaller chunks (450 -> ~225 -> ~110 words) after a short delay, so
 *  sections are not kept original. */
function splitHalf(text: string): string[] {
  const paras = text.split(/\n\s*\n/).map((x) => x.trim()).filter(Boolean);
  const units = paras.length > 1 ? paras : sentences(text);
  if (units.length < 2) return [text];
  const half = wordCount(text) / 2; const a: string[] = []; const b: string[] = []; let n = 0;
  for (const u of units) { if (n < half) { a.push(u); n += wordCount(u); } else b.push(u); }
  if (!a.length || !b.length) return [text];
  const joiner = paras.length > 1 ? "\n\n" : " ";
  return [a.join(joiner), b.join(joiner)];
}
async function humanizeSection(text: string, tone: string, depth = 0, level = "aggressive"): Promise<{ text: string; provider: string; failed: number; passes: number; sections: number }> {
  const r = await postJson("/api/humanize", { text, tone, level });
  const failed = typeof r.data.failedSections === "number" ? (r.data.failedSections as number) : 0;
  const passes = typeof r.data.passes === "number" ? (r.data.passes as number) : 1;
  if (r.ok && r.data.provider !== "fallback" && typeof r.data.result === "string" && failed === 0) {
    return { text: r.data.result as string, provider: String(r.data.provider), failed: 0, passes, sections: 1 };
  }
  if (depth < 3 && wordCount(text) > 110) {
    const parts = splitHalf(text);
    if (parts.length > 1) {
      await new Promise((res) => setTimeout(res, 2500));
      const outs: string[] = []; let f = 0; let provider = "fallback"; let ps = passes; let secs = 0;
      for (const part of parts) {
        const sub = await humanizeSection(part, tone, depth + 1, level);
        outs.push(sub.text); f += sub.failed; secs += sub.sections; ps = Math.max(ps, sub.passes);
        if (provider === "fallback" && sub.provider !== "fallback") provider = sub.provider;
      }
      return { text: outs.join("\n\n"), provider, failed: f, passes: ps, sections: secs };
    }
  }
  if (r.ok && typeof r.data.result === "string" && (r.data.result as string).trim()) {
    return { text: r.data.result as string, provider: String(r.data.provider ?? "fallback"), failed, passes, sections: 1 };
  }
  const local = humanRhythm(text);
  return { text: local, provider: "local-rhythm", failed: local === text ? 1 : 0, passes, sections: 1 };
}
const sectionCache=new Map<string,string>();
async function humanizeLong(text: string, tone: string, level = "aggressive", onProgress?: (done:number,total:number)=>void): Promise<{ ok: boolean; data: Record<string, unknown> }> {
  if (wordCount(text) <= 450) {
    const r = await humanizeSection(text, tone, 0, level);
    return { ok: r.provider !== "fallback", data: { result: r.text, provider: r.provider, aiScore: ensembleDetect(r.text).avgAi, passes: r.passes, chunkCount: r.sections, failedSections: r.failed } };
  }
  const paras = text.split(/\n\s*\n/).map((x) => x.trim()).filter(Boolean);
  const sections: string[] = []; let buf = "";
  for (const para of paras) {
    if (wordCount(para) > 450) { if (buf) { sections.push(buf); buf = ""; } sections.push(...splitHalf(para)); continue; }
    if (buf && wordCount(buf) + wordCount(para) > 450) { sections.push(buf); buf = ""; }
    buf = buf ? `${buf}\n\n${para}` : para;
  }
  if (buf) sections.push(buf);
  const outputs: string[] = new Array(sections.length).fill("");
  let failedSections = 0; let provider = "fallback"; let passes = 1; let chunkCount = 0; let next = 0;
  async function worker() {
    while (next < sections.length) {
      const i = next++;
      const ck=level+"|"+sections[i].slice(0,3000);
      const cached=sectionCache.get(ck);
      const r = cached ? {text:cached,provider:"cache",failed:0,passes:1,sections:1} : await humanizeSection(sections[i], tone, 0, level);
      if(!cached&&r.failed===0) sectionCache.set(ck,r.text);
      outputs[i] = r.text; onProgress?.(outputs.filter(Boolean).length, sections.length); failedSections += r.failed; chunkCount += r.sections; passes = Math.max(passes, r.passes);
      if (provider === "fallback" && r.provider !== "fallback") provider = r.provider;
    }
  }
  await Promise.all(Array.from({ length: Math.min(3, sections.length) }, () => worker()));
  const joined = outputs.join("\n\n");
  return { ok: provider !== "fallback", data: { result: joined, provider, aiScore: ensembleDetect(joined).avgAi, passes, chunkCount, failedSections } };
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

  const run = async () => {
    const original = text.trim();
    if (original.length < MIN_CHARS || running) return;
    setRunning(true);
    setError("");
    setResult(null);
    setSteps(STEP_DEFS.map(() => ({ status: "idle" as StepStatus, note: "" })));

    let aiBefore: DetectResult | null = null;
    let grammarBeforeCount = 0;
    let paraphrased: string | null = null;
    let humanized: string | null = null;
    let finalText = original;
    let fixes: AppliedFix[] = [];
    let aiAfter: DetectResult | null = null;
    let similarity: SimilarityResult | null = null;

    try {
      // Steps 1 + 2 in parallel: grammar + AI check on the original.
      updateStep(0, "running");
      updateStep(1, "running");
      const [grammarFirst, detectFirst] = await Promise.allSettled([
        postJson("/api/grammar", { text: original }),
        postJson("/api/detect", { text: original }),
      ]);

      if (
        grammarFirst.status === "fulfilled" &&
        grammarFirst.value.ok &&
        grammarFirst.value.data.provider !== "unavailable" &&
        !grammarFirst.value.data.error
      ) {
        const g = grammarFirst.value.data as unknown as GrammarResponse;
        grammarBeforeCount = g.matches.length;
        updateStep(
          0,
          "done",
          grammarBeforeCount === 0
            ? "No issues found"
            : `${grammarBeforeCount} issue${grammarBeforeCount === 1 ? "" : "s"} found`,
        );
      } else {
        updateStep(0, "failed", "couldn't run this step");
      }

      if (
        detectFirst.status === "fulfilled" &&
        detectFirst.value.ok &&
        typeof detectFirst.value.data.score === "number"
      ) {
        aiBefore = detectFirst.value.data as unknown as DetectResult;
        updateStep(1, "done", `${aiBefore.score}% likely AI — ${aiBefore.verdict}`);
      } else {
        updateStep(1, "failed", "couldn't run this step");
      }

      // Steps 3-6 LOOP: paraphrase -> humanize -> grammar fix -> similarity +
      // AI re-check + all-detector compare + original-format check.
      // Not pass -> loop back automatically (max MAX_LOOPS), keep best round.
      let verdict: LoopVerdict | null = null;
      const loopHistory: string[] = [];
      let best: { finalText: string; paraphrased: string | null; humanized: string | null; fixes: AppliedFix[]; aiAfter: DetectResult | null; similarity: SimilarityResult | null; verdict: LoopVerdict } | null = null;
      let loopInput = original;
      const maxLoops = MAX_LOOPS;
      for (let loop = 1; loop <= maxLoops; loop++) {
      setLoopNote(loop === 1 ? `Round 1 of ${maxLoops} — steps 3-6` : `Not pass yet — loop round ${loop} of ${maxLoops}: paraphrase + humanize + fix + re-check again`);
      // Step 3: paraphrase (sequential — step 4 depends on it).
      updateStep(2, "running", `Round ${loop}: rewriting`);
      const para = await postAiWithRetry("/api/paraphrase", { text: loopInput, tone });
      if (
        para.ok &&
        para.data.provider !== "fallback" &&
        typeof para.data.result === "string" &&
        (para.data.result as string).trim().length > 0
      ) {
        paraphrased = para.data.result as string;
        updateStep(2, "done", `${wordCount(paraphrased)} words rewritten`);
      } else {
        updateStep(2, "failed", "couldn't run this step");
      }

      // Step 4: humanize the paraphrased text (or the original if paraphrase failed).
      updateStep(3, "running");
      const humanizeInput = paraphrased ?? loopInput;
      const hum = await humanizeLong(humanizeInput, tone, level, (d,t)=>updateStep(3,"running",`Section ${d} of ${t} done`));
      if (
        hum.ok &&
        hum.data.provider !== "fallback" &&
        typeof hum.data.result === "string" &&
        (hum.data.result as string).trim().length > 0
      ) {
        humanized = hum.data.result as string;
        const aiScore =
          typeof hum.data.aiScore === "number" ? (hum.data.aiScore as number) : null;
        const passes =
          typeof hum.data.passes === "number" ? (hum.data.passes as number) : 1;
        const failedSections = typeof hum.data.failedSections === "number" ? (hum.data.failedSections as number) : 0;
        const chunkCount = typeof hum.data.chunkCount === "number" ? (hum.data.chunkCount as number) : 0;
        updateStep(
          3,
          failedSections > 0 ? "failed" : "done",
          `${wordCount(humanized)} words in ${chunkCount} sections${aiScore !== null ? ` · AI score now ${aiScore}% after ${passes} pass${passes === 1 ? "" : "es"}` : ""}${failedSections > 0 ? ` · ${failedSections} section(s) kept original — check them` : ""}`,
        );
      } else {
        // Humanize failed — the pipeline still continues with the paraphrased
        // text (or the original), so the later steps can still run.
        updateStep(3, "failed", "couldn't run this step — using the paraphrased text instead");
      }

      // Step 5: grammar-check the final text and auto-apply every correction.
      updateStep(4, "running");
      const base = humanized ?? paraphrased ?? loopInput;
      const grammarFinal = await postJson("/api/grammar", { text: base });
      if (
        grammarFinal.ok &&
        grammarFinal.data.provider !== "unavailable" &&
        !grammarFinal.data.error
      ) {
        const g = grammarFinal.data as unknown as GrammarResponse;
        fixes = fixesFromMatches(g.matches, base);
        finalText = g.corrected || base;
        updateStep(
          4,
          "done",
          fixes.length === 0
            ? "Already clean — no fixes needed"
            : `${fixes.length} fix${fixes.length === 1 ? "" : "es"} applied automatically`,
        );
      } else {
        finalText = base;
        updateStep(4, "failed", "couldn't run this step — showing the text without the final grammar pass");
      }

      finalText = repairDegenerate(finalText);
      // Step 6 in parallel: similarity (final vs original) + AI re-check on the final text.
      updateStep(5, "running");
      const [simRes, detectFinal] = await Promise.allSettled([
        postJson("/api/similarity", { textA: original, textB: finalText }),
        postJson("/api/detect", { text: finalText }),
      ]);

      if (
        simRes.status === "fulfilled" &&
        simRes.value.ok &&
        typeof simRes.value.data.similarity === "number"
      ) {
        similarity = simRes.value.data as unknown as SimilarityResult;
      }
      if (
        detectFinal.status === "fulfilled" &&
        detectFinal.value.ok &&
        typeof detectFinal.value.data.score === "number"
      ) {
        aiAfter = detectFinal.value.data as unknown as DetectResult;
      }

      if (similarity || aiAfter) {
        const parts: string[] = [];
        if (similarity) parts.push(`${similarity.similarity}% similar to your original`);
        if (aiAfter) parts.push(`now ${aiAfter.score}% likely AI`);
        updateStep(5, "done", parts.join(" · "));
      } else {
        updateStep(5, "failed", "couldn't run this step");
      }

      verdict = evaluateLoop(finalText, similarity?.similarity ?? null, formatInfo);
      loopHistory.push(`Round ${loop}: avg ${verdict.ensemble.avgAi}% AI · worst ${verdict.ensemble.worstAi}% · similarity ${similarity?.similarity ?? "?"}% · format ${verdict.format.ok ? "preserved ✓" : "mismatch ✗"} — ${verdict.pass ? "PASS ✓" : "not pass: " + verdict.reasons.join("; ")}`);
      if (!verdict.pass) {
        const polished = aggressiveRhythm(finalText);
        if (polished && polished !== finalText) {
          const pv = evaluateLoop(polished, similarity?.similarity ?? null, formatInfo);
          if (loopScore(pv) < loopScore(verdict)) { finalText = polished; verdict = pv; loopHistory.push(`Round ${loop} local polish: avg ${pv.ensemble.avgAi}% AI · worst ${pv.ensemble.worstAi}% — ${pv.pass ? "PASS ✓" : "not pass: " + pv.reasons.join("; ")}`); }
        }
      }
      if (!best || loopScore(verdict) < loopScore(best.verdict)) best = { finalText, paraphrased, humanized, fixes, aiAfter, similarity, verdict };
      updateStep(5, verdict.pass ? "done" : "failed", loopHistory[loopHistory.length - 1]);
      if (verdict.pass || loop === maxLoops) break;
      if (best && loopScore(verdict) > loopScore(best.verdict) + 12) break; // worsening — keep best, stop burning time
      loopInput = finalText; paraphrased = null; humanized = null; fixes = []; aiAfter = null; similarity = null;
      }
      if (best) { finalText = best.finalText; paraphrased = best.paraphrased; humanized = best.humanized; fixes = best.fixes; aiAfter = best.aiAfter; similarity = best.similarity; verdict = best.verdict; }
      setLoopNote(verdict?.pass ? `PASS ✓ in ${loopHistory.length} round${loopHistory.length===1?"":"s"} — all detectors compared + format preserved` : `Loops done — best round kept. Still: ${verdict?.reasons.join("; ") ?? ""}. Add your own words for best result.`);
      setResult({
        loops: loopHistory.length, verdict, loopHistory,
        original,
        finalText,
        aiBefore,
        aiAfter,
        paraphrased,
        humanized,
        grammarBeforeCount,
        fixes,
        similarity,
      });
    } catch {
      setError("Something went wrong while running the fixes. Your original text is still above — please try again.");
    } finally {
      setRunning(false);
    }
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
            {running ? "Fixing everything…" : "Fix Everything"}
          </PrimaryButton>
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
              ? `Working… step ${runningStep + 1} of ${STEP_DEFS.length}`
              : "All steps finished"}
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
                        state.status === "failed" ? "text-rose-700" : "text-slate-900"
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

            
            {result.verdict && <div className="card mt-5 p-5"><h3 className="text-sm font-semibold">{result.verdict.pass ? "✅ Loop PASS" : "⚠️ Loop finished — best round kept"} · {result.loops} round{result.loops===1?"":"s"}</h3><ul className="mt-2 space-y-1 text-xs text-slate-600">{result.loopHistory.map((h,i)=><li key={i}>{h}</li>)}</ul><p className="mt-2 text-xs">{result.verdict.format.detail}</p>{!result.verdict.pass && <p className="mt-1 text-xs text-rose-600">Still: {result.verdict.reasons.join("; ")} — no detector pass is guaranteed; adding your own words helps most.</p>}</div>}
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
        <div className="mt-4 space-y-2">{sentences(result.finalText).map((sent,i)=><div key={i} className="flex gap-2 text-sm"><span className="flex-1">{sent}</span><button disabled={rewriting!==null} className="shrink-0 rounded-full bg-slate-900 px-3 py-1 text-xs font-semibold text-white disabled:opacity-50" onClick={async()=>{setRewriting(i);const r=await postAiWithRetry("/api/paraphrase",{text:sent,tone});if(r.ok&&typeof r.data.result==="string"){const parts=sentences(result.finalText);parts[i]=(r.data.result as string).trim();setResult({...result,finalText:parts.join(" ")});}setRewriting(null);}}>{rewriting===i?"Rewriting…":"Rewrite"}</button></div>)}</div>
      </div>}
    </ToolShell>
  );
}
