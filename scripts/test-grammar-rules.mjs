// Grammar safety-net tests (27 Dec 2026): LanguageTool suggested
// "runner" for "runned" and the route applied it. Local rules must fix
// irregular past tenses generally and he/she/it agreement, without
// touching correct words.
import assert from "node:assert";
import {
  irregularPastCorrection,
  thirdPersonSingular,
  enhanceGrammarMatches,
} from "../lib/grammar-rules.ts";

for (const [wrong, right] of [
  ["runned", "ran"], ["goed", "went"], ["eated", "ate"], ["buyed", "bought"],
  ["swimmed", "swam"], ["teached", "taught"], ["writed", "wrote"],
  ["catched", "caught"], ["bringed", "brought"], ["thinked", "thought"],
  ["comed", "came"], ["sitted", "sat"], ["getted", "got"],
]) {
  assert.equal(irregularPastCorrection(wrong), right, `${wrong} -> ${right}`);
}
for (const ok of ["walked", "showed", "seed", "played", "studied", "run", "went"]) {
  assert.equal(irregularPastCorrection(ok), null, `${ok} left alone`);
}

assert.equal(thirdPersonSingular("go"), "goes");
assert.equal(thirdPersonSingular("have"), "has");
assert.equal(thirdPersonSingular("watch"), "watches");
assert.equal(thirdPersonSingular("study"), "studies");
assert.equal(thirdPersonSingular("play"), "plays");

// Provider match with a wrong first suggestion gets replaced, not applied.
const text = "I runned home and he go to school.";
const provider = [{
  message: "Possible spelling mistake found.", shortMessage: "",
  offset: 2, length: 6, replacements: ["runner", "ruined"],
  ruleId: "MORFOLOGIK_RULE_EN_US", ruleDescription: "",
}];
const merged = enhanceGrammarMatches(text, provider);
assert.equal(merged.length, 2, "runned + go, no duplicate");
assert.deepEqual(merged[0].replacements, ["ran"]);
assert.deepEqual(merged[1].replacements, ["goes"]);

// Correct text and past-tense "he read" stay untouched.
assert.equal(enhanceGrammarMatches("He read yesterday and she went home.", []).length, 0);
assert.equal(enhanceGrammarMatches("She watches TV every day.", []).length, 0);

console.log("grammar-rules tests passed");
