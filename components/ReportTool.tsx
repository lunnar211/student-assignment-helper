"use client";
import { useRef, useState } from "react";
import { FileUp, Loader2, ShieldCheck, SpellCheck, Copy } from "lucide-react";
import { ClearButton, ErrorBanner, PrimaryButton, ResultCard, ToolShell } from "@/components/ToolShell";
import WordStats from "@/components/WordStats";
import { ACCEPTED, extractFileText } from "@/lib/extract";

type Mode = "plagiarism" | "self" | "proofread";
const CFG = {
  plagiarism: { badge: "Plagiarism Report", title: "Full plagiarism report", desc: "Paste your text and the source/original to compare. Sentence-by-sentence overlap report. Honest limit: no web/Turnitin database — compares only what you paste.", api: "/api/plagiarism", sourceLabel: "Source / original text to compare against", needSource: true },
  self: { badge: "Self-Plagiarism Checker", title: "Check reuse of your own work", desc: "Compare with your previous assignment and find repeated phrases inside this document. Estimate only.", api: "/api/self-plagiarism", sourceLabel: "Your previous work (optional)", needSource: false },
  proofread: { badge: "AI Proofreader", title: "AI proofreader — auto-fix", desc: "Fixes grammar, spelling, punctuation and awkward phrasing, keeping your meaning and voice. Upload DOCX/PDF/any supported file or paste text.", api: "/api/proofread", sourceLabel: "", needSource: false },
} as const;

export default function ReportTool({ mode }: { mode: Mode }) {
  const cfg = CFG[mode];
  const [text, setText] = useState(""); const [source, setSource] = useState("");
  const [result, setResult] = useState<Record<string, unknown> | null>(null);
  const [error, setError] = useState(""); const [loading, setLoading] = useState(false);
  const [note, setNote] = useState(""); const fileRef = useRef<HTMLInputElement>(null);
  const onFile = async (f?: File | null) => {
    if (!f) return; setNote("Reading file…");
    try { const r = await extractFileText(f); setText(r.text.slice(0, 30000)); setNote(`${f.name} loaded${r.pages ? ` · ${r.pages} pages` : ""}. File never left your device.`); }
    catch (e) { setNote(e instanceof Error ? e.message : "Could not read that file."); }
  };
  const run = async () => {
    setLoading(true); setError(""); setResult(null);
    try {
      const res = await fetch(cfg.api, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ text, source }) });
      const data = await res.json();
      if (!res.ok || data.error) setError(data.error || "Something went wrong."); else setResult(data);
    } catch { setError("Could not reach the server. Try again."); }
    finally { setLoading(false); }
  };
  const downloadReport = () => {
    if (!result) return;
    const blob = new Blob([JSON.stringify(result, null, 2)], { type: "text/plain" });
    const a = document.createElement("a"); a.href = URL.createObjectURL(blob);
    a.download = `${cfg.badge.replace(/\s+/g, "-")}-Report.txt`; a.click();
  };
  const matched = (result?.matchedSentences as { sentence: string; matchedPhrase: string }[]) ?? [];
  const repeats = (result?.repeatedPhrases as { phrase: string; count: number }[]) ?? [];
  return (
    <ToolShell icon={mode === "proofread" ? <SpellCheck className="h-4 w-4" /> : <ShieldCheck className="h-4 w-4" />}
      badge={cfg.badge} variant="desk" kicker="All-in-One tools" redNote="honest estimate — no fake guarantee"
      title={cfg.title} description={cfg.desc}>
      <div className="card p-5 sm:p-6">
        <button onClick={() => fileRef.current?.click()} className="flex w-full items-center justify-center gap-2 rounded-2xl border-2 border-dashed border-slate-200 bg-slate-50/60 px-4 py-5 text-sm font-semibold text-slate-800 hover:border-brand-300">
          <FileUp className="h-5 w-5" /> Upload PDF / DOCX / ODT / PPTX / XLSX / TXT file
        </button>
        <input ref={fileRef} type="file" accept={ACCEPTED} className="hidden" onChange={(e) => { void onFile(e.target.files?.[0]); e.target.value = ""; }} />
        {note && <p className="mt-3 rounded-xl border border-sky-200 bg-sky-50 px-4 py-3 text-sm text-sky-800">{note}</p>}
        <label className="mt-5 block text-sm font-semibold">Your text</label>
        <textarea value={text} onChange={(e) => setText(e.target.value.slice(0, 30000))} rows={9}
          className="mt-2 w-full rounded-2xl border border-slate-200 px-4 py-3 text-[15px] leading-relaxed focus:border-brand-500 focus:outline-none" placeholder="Paste your assignment here…" />
        <WordStats text={text} />
        {mode !== "proofread" && <>
          <label className="mt-5 block text-sm font-semibold">{cfg.sourceLabel}</label>
          <textarea value={source} onChange={(e) => setSource(e.target.value.slice(0, 30000))} rows={7}
            className="mt-2 w-full rounded-2xl border border-slate-200 px-4 py-3 text-[15px] leading-relaxed focus:border-brand-500 focus:outline-none" placeholder="Paste source / previous text here…" />
        </>}
        <div className="mt-6 flex flex-wrap gap-3">
          <PrimaryButton onClick={run} disabled={loading || text.trim().length < 30 || (cfg.needSource && source.trim().length < 30)} loading={loading}>
            {loading ? <Loader2 className="h-4 w-4 animate-spin" /> : null} {mode === "proofread" ? "Proofread & auto-fix" : "Generate report"}
          </PrimaryButton>
          <ClearButton onClick={() => { setText(""); setSource(""); setResult(null); setError(""); setNote(""); }} disabled={!text && !source} />
        </div>
      </div>
      {error && <ErrorBanner message={error} />}
      {result && mode === "proofread" && typeof result.result === "string" && <>
        <ResultCard title="Proofread text — ready to use" text={result.result} accent="emerald" />
        <button onClick={() => navigator.clipboard.writeText(result.result as string)} className="mt-4 inline-flex items-center gap-2 rounded-full bg-slate-900 px-5 py-2.5 text-sm font-semibold text-white"><Copy className="h-4 w-4" /> Copy</button>
      </>}
      {result && mode !== "proofread" && (
        <div className="card mt-5 p-5 sm:p-6">
          <p className="text-center text-4xl font-bold">{String(result.similarityPercent ?? 0)}%</p>
          <p className="mt-2 text-center text-sm font-semibold">{String(result.verdict ?? "")}</p>
          <p className="mt-2 text-center text-xs text-slate-500">{String(result.note ?? "")}</p>
          {matched.length > 0 && <><h3 className="mt-6 text-sm font-semibold">Matched sentences ({matched.length})</h3>
            <ul className="mt-3 space-y-3">{matched.map((m, i) => <li key={i} className="rounded-xl bg-rose-50 px-4 py-3 text-sm ring-1 ring-rose-200">{m.sentence}<span className="mt-1 block text-xs text-rose-700">Matched: “{m.matchedPhrase}”</span></li>)}</ul></>}
          {repeats.length > 0 && <><h3 className="mt-6 text-sm font-semibold">Repeated phrases inside your text</h3>
            <ul className="mt-3 space-y-2">{repeats.map((r, i) => <li key={i} className="text-sm">“{r.phrase}” × {r.count}</li>)}</ul></>}
          {matched.length === 0 && repeats.length === 0 && <p className="mt-4 text-center text-sm text-emerald-700">No matched sentences or repeated phrases found in what you provided.</p>}
          <button onClick={downloadReport} className="mt-6 rounded-full bg-slate-900 px-5 py-2.5 text-sm font-semibold text-white">Download full report</button>
        </div>
      )}
    </ToolShell>
  );
}
