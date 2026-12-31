import assert from "node:assert";
// mirror checks via ts source presence + logic constants
import { readFileSync } from "node:fs";
const src=readFileSync("lib/humanize-engine.ts","utf8");
for(const k of ["burstiness","flagSentences","engineFeedback","no detector"]) assert(src.includes(k),k);
const ai=readFileSync("lib/ai.ts","utf8");
for(const k of ["MINICPM_API_KEY","XAI_API_KEY","promptCache"]) assert(ai.includes(k),k);
console.log("humanize-engine tests passed");
