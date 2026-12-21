"use client";

import { useState } from "react";
import { FileText, AlignLeft, Sparkles } from "lucide-react";
import { ClearButton, ErrorBanner, LoadingSkeleton, PrimaryButton, ResultCard, ToolShell, WarningBanner } from "@/components/ToolShell";
import WordStats from "@/components/WordStats";
import ResultCompare from "@/components/ResultCompare";
import { downloadDocx } from "@/lib/download";

const MAX_CHARS = 30000;

type Length = "Short" | "Medium" | "Detailed";
const LENGTHS: Length[] = ["Short", "Medium", "Detailed"];

const LENGTH_HINT: Record<Length, string> = {
  Short: "3–5 sentences — just the main point",
  Medium: "About a third of the original — every key point",
  Detailed: "About half the original — key points plus details",
};

const EXAMPLES = [
  {
    label: "Example: why sleep matters",
    text: "Sleep is one of the most important parts of a healthy life, yet many students treat it as optional. During sleep, the brain sorts through the day's learning and moves short-term memories into long-term storage, which is why a good night's sleep before an exam helps more than an all-nighter. Sleep also clears waste products from the brain, repairs the body, and keeps the immune system working. People who sleep less than seven hours a night for a long time face a higher risk of heart disease, diabetes, and depression, and they make more mistakes at work and in exams. The best way to improve sleep is simple but not easy: keep a regular bedtime, avoid screens for an hour before bed, keep the room dark and cool, and skip caffeine after lunch. Even small changes, like going to bed thirty minutes earlier, can make a real difference to memory, mood, and marks.",
  },
  {
    label: "Example: the water cycle",
    text: "The water cycle is the journey water takes around the Earth, driven by energy from the sun. It begins when the sun heats water in oceans, lakes, and rivers, turning it into water vapour through evaporation. Plants also release water vapour into the air through their leaves, a process called transpiration. As the vapour rises, it cools and changes back into tiny liquid droplets, forming clouds — this is condensation. When the droplets grow heavy enough, they fall back to Earth as rain or snow, which is precipitation. Some of this water flows into rivers and back to the sea, some soaks into the ground to become groundwater, and some is stored as ice in glaciers. The cycle then repeats, moving the same water around the planet again and again.",
  },
];

export default function SummarizerPage() {
  const [text, setText] = useState("");
  const [length, setLength] = useState<Length>("Medium");
  const [result, setResult] = useState<{ result: string; provider?: string; words?: number; warning?: string } | null>(null);
  const [error, setError] = useState("");
  const [loading, setLoading] = useState(false);
  const [downloading, setDownloading] = useState(false);

  const downloadDocxFile = async () => {
    if (!result || downloading) return;
    setDownloading(true);
    try {
      await downloadDocx("Summary.docx", result.result);
    } finally {
      setDownloading(false);
    }
  };

  const run = async () => {
    if (!text.trim() || loading) return;
    setLoading(true);
    setError("");
    setResult(null);
    try {
      const res = await fetch("/api/summarize", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ text, length }),
      });
      const data = await res.json();
      if (!res.ok || data.error) {
        setError(data.error || "Something went wrong. Please try again.");
      } else {
        setResult(data);
      }
    } catch {
      setError("Could not reach the server. Check your connection and try again.");
    } finally {
      setLoading(false);
    }
  };

  return (
    <ToolShell
      icon={<AlignLeft className="h-4 w-4" />}
      badge="AI Summarizer"
      variant="manuscript"
      kicker="Tool 07 · Shorten"
      redNote="long chapter → short, clear summary"
      title="Summarize long text in seconds"
      description="Paste a long article, chapter or essay and get a clear summary that keeps the facts. Pick how short you want it — free, no login."
    >
      <div className="card p-5 sm:p-6">
        <label htmlFor="summarize-input" className="text-sm font-semibold text-slate-900">
          Your text
        </label>
        <textarea
          id="summarize-input"
          value={text}
          onChange={(e) => { setText(e.target.value.slice(0, MAX_CHARS)); setResult(null); setError(""); }}
          rows={9}
          placeholder="Paste the long text you want to shorten here… (at least 50 characters)"
          className="mt-2 w-full resize-y rounded-2xl border border-slate-200 bg-white px-4 py-3 text-[15px] leading-relaxed text-slate-800 placeholder:text-slate-400 focus:border-brand-500 focus:ring-2 focus:ring-brand-200 focus:outline-none"
        />
        <div className="mt-2 flex flex-wrap items-center justify-between gap-2">
          <WordStats text={text} />
          <span className="text-xs font-medium text-slate-400">
            {text.length.toLocaleString()} / {MAX_CHARS.toLocaleString()} characters
          </span>
        </div>

        <div className="mt-5">
          <p className="text-sm font-semibold text-slate-900">Summary length</p>
          <div className="mt-2 flex flex-wrap gap-2" role="group" aria-label="Summary length">
            {LENGTHS.map((l) => (
              <button
                key={l}
                onClick={() => setLength(l)}
                aria-pressed={length === l}
                className={`rounded-full px-4 py-2 text-sm font-medium transition-all duration-200 active:scale-95 ${
                  length === l
                    ? "bg-[#1c2b4a] text-white shadow-md"
                    : "bg-slate-100 text-slate-600 hover:bg-slate-200"
                }`}
              >
                {l}
              </button>
            ))}
          </div>
          <p className="mt-2 text-xs text-slate-500">{LENGTH_HINT[length]}</p>
        </div>

        <div className="mt-6 flex flex-wrap items-center gap-3">
          <PrimaryButton onClick={run} disabled={!text.trim()} loading={loading}>
            <AlignLeft className="h-4 w-4" />
            Summarize
          </PrimaryButton>
          <ClearButton
            onClick={() => { setText(""); setResult(null); setError(""); }}
            disabled={!text && !result && !error}
          />
          <span className="text-xs text-slate-400">
            Tip: check the numbers in the summary against your original before submitting.
          </span>
        </div>

        <div className="mt-5 flex flex-wrap gap-2">
          {EXAMPLES.map((ex) => (
            <button
              key={ex.label}
              onClick={() => {
                setText(ex.text);
                setResult(null);
                setError("");
              }}
              className="inline-flex items-center gap-1.5 rounded-full border border-brand-200 bg-brand-50 px-3.5 py-1.5 text-xs font-semibold text-brand-700 transition-colors hover:bg-brand-100"
            >
              <Sparkles className="h-3.5 w-3.5" />
              Try an example
              <span className="font-normal text-brand-500">— {ex.label.replace("Example: ", "")}</span>
            </button>
          ))}
        </div>
      </div>

      {loading && <LoadingSkeleton />}
      {error && <ErrorBanner message={error} />}
      {result && (
        <>
          <ResultCard
            title={`Summary — ${length}`}
            text={result.result}
            words={result.words}
            provider={result.provider}
            downloadName="Summary.txt"
          />
          {result.warning && <WarningBanner message={result.warning} />}
          <ResultCompare original={text} result={result.result} mode="summary" />
          <div className="mt-4 flex flex-wrap gap-3">
            <button
              onClick={downloadDocxFile}
              disabled={downloading}
              className="inline-flex items-center gap-2 rounded-full bg-white px-5 py-2.5 text-sm font-semibold text-slate-900 shadow-sm ring-1 ring-slate-200 transition-all hover:bg-slate-50 active:scale-95 disabled:opacity-50"
            >
              <FileText className="h-4 w-4" />
              {downloading ? "Preparing…" : "Download .docx"}
            </button>
          </div>
        </>
      )}
    </ToolShell>
  );
}
