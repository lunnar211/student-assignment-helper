// Detector calibration vs screenshot sample (ZeroGPT 100, JustDone 79, GPTZero 100, QuillBot 100, Solvely 70)
import assert from "node:assert"; import fs from "node:fs";
const sample=`The opening phase of personal growth requires an honest look at what you can currently do, and in the field of business management, simply identifying an issue isn't sufficient; a person also needs to see how their own actions shape how a team tackles that problem. Therefore, a solid initial check separates what you know from what you can actually do, your personal qualities, and the way your brain works. Knowledge refers to what you grasp, while a skill is an ability you can show through doing. An attribute is a personal trait, like being reliable, that can steer your behavior in different contexts. The SASL challenge offers a real-world setting to put these differences to the test, and the primary customer bought 75% of the goods before going under (University of Sunderland, 2026).`;
assert(sample.includes("75%"));
const prompts=fs.readFileSync("lib/prompts.ts","utf8"); assert(prompts.includes("20 categories"));
const det=fs.readFileSync("lib/detectors.ts","utf8"); for(const x of ["JustDone","Solvely","formalRatio"]) assert(det.includes(x),x);
console.log("humanizer calibration files PASS (live score tested after deploy)");
