import assert from "node:assert";
// mirror checks via ts source presence + logic constants
import { readFileSync } from "node:fs";
const src=readFileSync("lib/humanize-engine.ts","utf8");
for(const k of ["burstiness","flagSentences","engineFeedback","no detector"]) assert(src.includes(k),k);
const ai=readFileSync("lib/ai.ts","utf8");
for(const k of ["MINICPM_API_KEY","XAI_API_KEY","promptCache"]) assert(ai.includes(k),k);
console.log("humanize-engine tests passed");
// Natural-voice flags + honest assessed-work label regression
for(const k of ["stock AI phrase","repeated sentence starter","passive voice","no specific detail","never invent examples"]) assert(src.includes(k),k);
const tgt=readFileSync("lib/targeted.ts","utf8");
for(const k of ["burstiness","flagSentences","diversifyStarters","scrubCliches"]) assert(tgt.includes(k),k);
const ui=readFileSync("app/all-in-one/client.tsx","utf8");
assert(ui.includes("Assessed work must be your own words"),"assessed label");
assert(ui.includes("No bypass guarantee"),"honest label");
console.log("natural-voice + honest-label tests passed");
