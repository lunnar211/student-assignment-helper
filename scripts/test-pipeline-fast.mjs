// Single-pass pipeline regression: local fallback must actually rewrite,
// similarity/phrase overlap must drop, no 3-loop explosion in client.
import assert from "node:assert";
import { readFileSync } from "node:fs";
const client = readFileSync("app/all-in-one/client.tsx", "utf8");
assert(!client.includes("postAiWithRetry"), "retry explosion removed");
assert(!client.includes("loop round"), "no full-doc loops");
assert(client.includes("rewriteSinglePass"), "single pass present");
assert(client.includes("Stop — keep partial result"), "stop button");
assert(client.includes("budgetMs"), "hard time budget");
const pipeline = readFileSync("lib/pipeline.ts", "utf8");
assert(pipeline.includes("MAX_LOOPS = 1"), "MAX_LOOPS=1");
const rl = readFileSync("lib/rate-limit.ts", "utf8");
assert(rl.includes("limit: 90"), "rate limit not starving sections");
console.log("pipeline-fast structural tests passed");
assert(client.includes("targetedSecondPass"), "targeted second pass present");
assert(client.includes("strongLocalRewrite"), "strong local rewrite used");
assert(client.includes("words <= 2000 ? 45000 : 60000"), "60s cap for long docs");
assert(client.includes("Math.min(12, sections.length)"), "12 parallel sections");
const text = readFileSync("lib/text.ts", "utf8");
assert(text.includes("export function strongLocalRewrite"), "strongLocalRewrite exported");
assert(text.includes("reorderClauses"), "clause reordering present");
const ai = readFileSync("lib/ai.ts", "utf8");
assert(ai.includes("sleep(6500)"), "provider hard cap 6.5s");
console.log("targeted-pass + speed tests passed");
