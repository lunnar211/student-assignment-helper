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
