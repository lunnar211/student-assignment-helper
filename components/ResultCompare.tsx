"use client";

import { useMemo } from "react";
import { fleschKincaidGrade, fleschReadingEase, similarity, wordCount } from "@/lib/text";

/**
 * "What changed" panel shown under a rewrite/summary result.
 * Pure client-side maths on the student's own two texts — no extra
 * AI call, no tokens, nothing leaves the browser.
 */
export default function ResultCompare({
  original,
  result,
  mode,
}: {
  original: string;
  result: string;
  mode: "rewrite" | "summary";
}) {
  const stats = useMemo(() => {
    const before = wordCount(original);
    const after = wordCount(result);
    const sim = similarity(original, result).similarity;
    const easeBefore = fleschReadingEase(original);
    const easeAfter = fleschReadingEase(result);
    const gradeAfter = fleschKincaidGrade(result);
    const lengthPct = before > 0 ? Math.round((after / before) * 100) : 0;
    return { before, after, sim, easeBefore, easeAfter, gradeAfter, lengthPct };
  }, [original, result]);

  if (stats.before === 0 || stats.after === 0) return null;

  const verdict =
    mode === "summary"
      ? `Your summary is ${stats.lengthPct}% of the original length. Check the key facts and numbers are still there before you submit.`
      : stats.sim >= 70
        ? "Still close to your original wording. Read it once and change a few sentences into your own voice before submitting."
        : stats.sim >= 45
          ? "A fair amount of wording changed. Read it once, check the meaning is still yours, then make it sound like you."
          : "Most wording changed. Check every fact, name and number still matches your original before submitting.";

  const items = [
    { label: "Words", value: `${stats.before.toLocaleString()} → ${stats.after.toLocaleString()}` },
    {
      label: mode === "summary" ? "Length" : "Same words as original",
      value: mode === "summary" ? `${stats.lengthPct}%` : `${stats.sim}%`,
    },
    {
      label: "Readability",
      value: `${stats.easeBefore} → ${stats.easeAfter} (Grade ${stats.gradeAfter})`,
    },
  ];

  return (
    <div className="card mt-4 px-5 py-4" aria-label="What changed">
      <h3 className="text-sm font-semibold text-[#1c2b4a]">What changed</h3>
      <div className="mt-3 flex flex-wrap gap-2">
        {items.map((it) => (
          <span
            key={it.label}
            className="inline-flex items-center gap-1.5 rounded-full bg-slate-100 px-3 py-1 text-xs font-medium text-slate-600"
          >
            {it.label}: <strong className="text-slate-900">{it.value}</strong>
          </span>
        ))}
      </div>
      <p className="mt-3 text-sm leading-relaxed text-slate-600">{verdict}</p>
    </div>
  );
}
