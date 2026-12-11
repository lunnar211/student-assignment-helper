"use client";

import { useMemo, useState } from "react";
import { BookMarked, Check, Copy, Download } from "lucide-react";
import { ClearButton, ToolShell } from "@/components/ToolShell";
import {
  EMPTY_CITATION,
  formatCitation,
  missingFields,
  type CitationInput,
  type CitationStyle,
  type SourceType,
} from "@/lib/citations";

const SOURCE_TYPES: { value: SourceType; label: string }[] = [
  { value: "website", label: "Website" },
  { value: "book", label: "Book" },
  { value: "journal", label: "Journal article" },
];

const STYLES: { value: CitationStyle; label: string; hint: string }[] = [
  { value: "apa", label: "APA 7th", hint: "Most common for science & social science" },
  { value: "mla", label: "MLA 9th", hint: "Most common for English & humanities" },
  { value: "chicago", label: "Chicago 17th", hint: "History & some humanities" },
];

const EXAMPLES: { label: string; input: CitationInput }[] = [
  {
    label: "Example: website",
    input: {
      ...EMPTY_CITATION,
      sourceType: "website",
      authors: "Dipesh Karki",
      year: "2026",
      month: "11",
      day: "18",
      title: "How to write a statement of purpose",
      container: "Assignment Helper",
      url: "https://student-assignment-helper.vercel.app/guides/how-to-write-an-sop",
    },
  },
  {
    label: "Example: book",
    input: {
      ...EMPTY_CITATION,
      sourceType: "book",
      authors: "Bishnu Sharma",
      year: "2021",
      title: "Computer Science for Grade 10",
      container: "Janak Education Materials Centre",
      place: "Kathmandu",
      edition: "3rd",
    },
  },
  {
    label: "Example: journal article",
    input: {
      ...EMPTY_CITATION,
      sourceType: "journal",
      authors: "Sarita Dahal and Dipesh Karki",
      year: "2024",
      title: "How students in Nepal use AI writing tools",
      container: "Journal of Education and Technology",
      volume: "12",
      issue: "2",
      pages: "45-58",
      url: "https://doi.org/10.0000/example",
    },
  },
];

function Field({
  label,
  value,
  onChange,
  placeholder,
  hint,
}: {
  label: string;
  value: string;
  onChange: (v: string) => void;
  placeholder?: string;
  hint?: string;
}) {
  return (
    <label className="block">
      <span className="text-sm font-semibold text-slate-900">{label}</span>
      <input
        type="text"
        value={value}
        onChange={(e) => onChange(e.target.value)}
        placeholder={placeholder}
        className="mt-1.5 w-full rounded-xl border border-slate-200 bg-white px-4 py-2.5 text-[15px] text-slate-800 placeholder:text-slate-400 focus:border-brand-500 focus:ring-2 focus:ring-brand-200 focus:outline-none"
      />
      {hint && <span className="mt-1 block text-xs text-slate-500">{hint}</span>}
    </label>
  );
}

export default function CitationGeneratorPage() {
  const [input, setInput] = useState<CitationInput>(EMPTY_CITATION);
  const [style, setStyle] = useState<CitationStyle>("apa");
  const [copied, setCopied] = useState<"ref" | "intext" | null>(null);

  const set = (key: keyof CitationInput) => (v: string) =>
    setInput((prev) => ({ ...prev, [key]: v }));

  const missing = useMemo(() => missingFields(input), [input]);
  const ready = missing.length === 0;
  const formatted = useMemo(
    () => (ready ? formatCitation(input, style) : null),
    [input, style, ready],
  );

  const copyText = async (text: string, which: "ref" | "intext") => {
    try {
      await navigator.clipboard.writeText(text);
    } catch {
      const ta = document.createElement("textarea");
      ta.value = text;
      document.body.appendChild(ta);
      ta.select();
      document.execCommand("copy");
      document.body.removeChild(ta);
    }
    setCopied(which);
    setTimeout(() => setCopied(null), 2000);
  };

  const download = () => {
    if (!formatted) return;
    const styleLabel = STYLES.find((s) => s.value === style)?.label ?? style;
    const text = `Reference (${styleLabel})\n${formatted.reference}\n\nIn-text citation\n${formatted.inText}\n`;
    const blob = new Blob([text], { type: "text/plain;charset=utf-8" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = "Citation.txt";
    a.click();
    URL.revokeObjectURL(url);
  };

  const loadExample = (ex: (typeof EXAMPLES)[number]) => {
    setInput(ex.input);
    setCopied(null);
  };

  return (
    <ToolShell
      icon={<BookMarked className="h-4 w-4" />}
      badge="Citation Generator"
      variant="letter"
      kicker="Tool 08 · Reference"
      redNote="✎ no more guessing where the commas go"
      title="Cite it right, first time"
      description="Fill in the details of your source and get a correct reference in APA 7th, MLA 9th or Chicago 17th style — free, no login, and nothing is sent anywhere."
    >
      <div className="card p-5 sm:p-6">
        <p className="text-sm font-semibold text-slate-900">What are you citing?</p>
        <div className="mt-2 flex flex-wrap gap-2" role="group" aria-label="Source type">
          {SOURCE_TYPES.map((t) => (
            <button
              key={t.value}
              onClick={() => setInput((prev) => ({ ...prev, sourceType: t.value }))}
              aria-pressed={input.sourceType === t.value}
              className={`rounded-full px-4 py-2 text-sm font-medium transition-all duration-200 active:scale-95 ${
                input.sourceType === t.value
                  ? "bg-[#1c2b4a] text-white shadow-md"
                  : "bg-slate-100 text-slate-600 hover:bg-slate-200"
              }`}
            >
              {t.label}
            </button>
          ))}
        </div>

        <div className="mt-6 grid gap-4 sm:grid-cols-2">
          <Field
            label="Author"
            value={input.authors}
            onChange={set("authors")}
            placeholder="e.g. Dipesh Karki"
            hint="One or two authors — write “First Last”, or join two with “and”."
          />
          <Field
            label="Title"
            value={input.title}
            onChange={set("title")}
            placeholder={
              input.sourceType === "website"
                ? "Title of the web page"
                : input.sourceType === "book"
                  ? "Title of the book"
                  : "Title of the article"
            }
          />
          <Field
            label={
              input.sourceType === "website"
                ? "Website name"
                : input.sourceType === "book"
                  ? "Publisher"
                  : "Journal name"
            }
            value={input.container}
            onChange={set("container")}
            placeholder={
              input.sourceType === "website"
                ? "e.g. BBC News"
                : input.sourceType === "book"
                  ? "e.g. Oxford University Press"
                  : "e.g. Nature"
            }
          />
          <div className="grid grid-cols-3 gap-3">
            <Field label="Year" value={input.year} onChange={set("year")} placeholder="2026" />
            {input.sourceType === "website" ? (
              <>
                <Field label="Month" value={input.month} onChange={set("month")} placeholder="11" />
                <Field label="Day" value={input.day} onChange={set("day")} placeholder="18" />
              </>
            ) : (
              <>
                {input.sourceType === "book" ? (
                  <>
                    <Field label="Edition" value={input.edition} onChange={set("edition")} placeholder="3rd" />
                    <Field label="Place" value={input.place} onChange={set("place")} placeholder="Kathmandu" />
                  </>
                ) : (
                  <>
                    <Field label="Volume" value={input.volume} onChange={set("volume")} placeholder="12" />
                    <Field label="Issue" value={input.issue} onChange={set("issue")} placeholder="2" />
                  </>
                )}
              </>
            )}
          </div>
          {input.sourceType === "journal" && (
            <>
              <Field label="Pages" value={input.pages} onChange={set("pages")} placeholder="e.g. 45-58" />
              <Field label="DOI or URL" value={input.url} onChange={set("url")} placeholder="https://doi.org/…" />
            </>
          )}
          {input.sourceType === "website" && (
            <div className="sm:col-span-2">
              <Field label="URL" value={input.url} onChange={set("url")} placeholder="https://…" />
            </div>
          )}
        </div>

        <div className="mt-6">
          <p className="text-sm font-semibold text-slate-900">Citation style</p>
          <div className="mt-2 flex flex-wrap gap-2" role="group" aria-label="Citation style">
            {STYLES.map((s) => (
              <button
                key={s.value}
                onClick={() => setStyle(s.value)}
                aria-pressed={style === s.value}
                title={s.hint}
                className={`rounded-full px-4 py-2 text-sm font-medium transition-all duration-200 active:scale-95 ${
                  style === s.value
                    ? "bg-[#1c2b4a] text-white shadow-md"
                    : "bg-slate-100 text-slate-600 hover:bg-slate-200"
                }`}
              >
                {s.label}
              </button>
            ))}
          </div>
          <p className="mt-2 text-xs text-slate-500">
            {STYLES.find((s) => s.value === style)?.hint}. If your teacher asks for a different
            style, pick the one they named — the details above stay the same.
          </p>
        </div>

        <div className="mt-6 flex flex-wrap items-center gap-3">
          <ClearButton
            onClick={() => { setInput(EMPTY_CITATION); setCopied(null); }}
            disabled={!Object.values(input).some((v) => v)}
          >
            Clear all
          </ClearButton>
          <span className="text-xs text-slate-400">
            Your details never leave this page — the citation is built in your browser.
          </span>
        </div>

        <div className="mt-5 flex flex-wrap gap-2">
          {EXAMPLES.map((ex) => (
            <button
              key={ex.label}
              onClick={() => loadExample(ex)}
              className="inline-flex items-center gap-1.5 rounded-full border border-brand-200 bg-brand-50 px-3.5 py-1.5 text-xs font-semibold text-brand-700 transition-colors hover:bg-brand-100"
            >
              <BookMarked className="h-3.5 w-3.5" />
              Try an example
              <span className="font-normal text-brand-500">— {ex.label.replace("Example: ", "")}</span>
            </button>
          ))}
        </div>
      </div>

      {!ready && (
        <div className="mt-5 rounded-lg border border-amber-300 bg-amber-50 px-5 py-4 text-sm leading-relaxed text-amber-900" role="status">
          Fill in {missing.join(", ")} to build your citation.
        </div>
      )}

      {ready && formatted && (
        <div className="card mt-5 overflow-hidden border-[#1c2b4a]/30 bg-[#fffdf6]" aria-live="polite">
          <div className="flex flex-wrap items-center justify-between gap-2 border-b border-[#ddd5bd] px-5 py-3">
            <h2 className="text-sm font-semibold text-[#1c2b4a]">
              Your citation — {STYLES.find((s) => s.value === style)?.label}
            </h2>
            <button
              onClick={download}
              className="inline-flex items-center gap-1.5 rounded-full bg-white px-3.5 py-1.5 text-xs font-semibold text-[#1c2b4a] ring-1 ring-slate-300 transition-colors hover:bg-slate-50 active:scale-95"
            >
              <Download className="h-3.5 w-3.5" />
              Download .txt
            </button>
          </div>
          <div className="space-y-5 px-5 py-4">
            <div>
              <p className="font-mono text-xs tracking-widest text-slate-500 uppercase">Reference list entry</p>
              <p className="mt-2 text-[15px] leading-relaxed text-slate-800">{formatted.reference}</p>
              <button
                onClick={() => copyText(formatted.reference, "ref")}
                className="mt-3 inline-flex items-center gap-1.5 rounded-full bg-[#1c2b4a] px-3.5 py-1.5 text-xs font-semibold text-white shadow-sm transition-all duration-200 hover:bg-[#16233d] active:scale-95"
              >
                {copied === "ref" ? <Check className="h-3.5 w-3.5 text-emerald-400" /> : <Copy className="h-3.5 w-3.5" />}
                {copied === "ref" ? "Copied!" : "Copy reference"}
              </button>
            </div>
            <div className="border-t border-[#ddd5bd] pt-4">
              <p className="font-mono text-xs tracking-widest text-slate-500 uppercase">In-text citation</p>
              <p className="mt-2 text-[15px] leading-relaxed text-slate-800">{formatted.inText}</p>
              <button
                onClick={() => copyText(formatted.inText, "intext")}
                className="mt-3 inline-flex items-center gap-1.5 rounded-full bg-white px-3.5 py-1.5 text-xs font-semibold text-[#1c2b4a] ring-1 ring-slate-300 transition-colors hover:bg-slate-50 active:scale-95"
              >
                {copied === "intext" ? <Check className="h-3.5 w-3.5 text-emerald-400" /> : <Copy className="h-3.5 w-3.5" />}
                {copied === "intext" ? "Copied!" : "Copy in-text citation"}
              </button>
            </div>
            <p className="text-xs leading-relaxed text-slate-500">
              Tip: always check your teacher&apos;s or university&apos;s guide — a few departments
              change small details (like whether to include a DOI). The format above follows the
              standard APA 7th, MLA 9th and Chicago 17th rules.
            </p>
          </div>
        </div>
      )}
    </ToolShell>
  );
}
