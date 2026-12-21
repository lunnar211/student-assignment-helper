// AI-failure honesty tests (21 Dec 2026): when every AI provider is
// down, paraphrase/humanize/summarize must return an error — never a
// "result" containing the unavailable message. Partial failures must
// carry a plain-language warning. Source assertions, no network.
import { readFileSync } from "node:fs";
import assert from "node:assert";

const read = (p) => readFileSync(p, "utf8");

const ai = read("lib/ai.ts");
assert.match(ai, /export const AI_UNAVAILABLE_TEXT/);

for (const route of ["paraphrase", "summarize"]) {
  const src = read(`app/api/${route}/route.ts`);
  assert.match(src, /provider === "fallback"/, `${route} checks total failure`);
  assert.match(src, /error: AI_UNAVAILABLE_TEXT/, `${route} returns error on total failure`);
  assert.match(src, /failedChunks > 0/, `${route} warns on partial failure`);
  assert.match(src, /warning/, `${route} sends warning field`);
}

const humanize = read("app/api/humanize/route.ts");
assert.match(humanize, /error: AI_UNAVAILABLE_TEXT/, "humanize returns error on total failure");
assert.ok(!/result: FALLBACK_TEXT/.test(humanize), "humanize never returns fallback as result");
assert.match(humanize, /failedSections > 0/, "humanize warns on partial failure");

// Clients surface the warning and show the what-changed panel.
for (const page of ["paraphraser", "humanizer", "summarizer"]) {
  const src = read(`app/${page}/client.tsx`);
  assert.match(src, /WarningBanner/, `${page} shows warning banner`);
  assert.match(src, /ResultCompare/, `${page} shows what-changed panel`);
  assert.match(src, /data\.error/, `${page} treats error field as error`);
}

// What-changed panel is client-side only: no fetch, no storage.
const compare = read("components/ResultCompare.tsx");
assert.ok(!/fetch\(|localStorage|sessionStorage/.test(compare), "compare panel sends/stores nothing");
assert.match(compare, /similarity\(original, result\)/);

console.log("ai-fallback tests passed");
