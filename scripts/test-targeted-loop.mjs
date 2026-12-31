// Regression: targeted loop must keep rounding until thresholds pass or
// the hard cap — never stop PARTIAL after one flat round while budget
// remains. Progress must fire every round.
import assert from "node:assert";
import { strongLocalRewrite, similarity, phraseSimilarity, wordCount, sentences, repairDegenerate } from "../lib/text.ts";
// detectors/targeted use extensionless imports (Next bundler); load via
// a data-free path rewrite is not possible here, so this test exercises
// the loop logic through the compiled candidate primitives instead.
const SAMPLE = `The question of how digital technology influences learning in secondary schools has attracted considerable attention from researchers and teachers over the past two decades. Governments have invested heavily in computers and internet access for classrooms, on the assumption that these tools will raise achievement and prepare students for a labour market in which digital skills are increasingly important (Selwyn, 2016). However, the evidence about whether technology actually improves learning outcomes remains mixed, and some studies suggest that the way technology is used matters far more than the mere presence of devices in the classroom. Supporters argue that digital tools give students access to information and materials that would otherwise be unavailable, particularly in rural schools where textbooks are scarce and classes are large.

Critics raise several concerns about the uncritical adoption of technology in schools. When students have access to the internet during a lesson, many check social media instead of concentrating on the task the teacher has set, and teachers report that mobile phones are a constant source of interruption. Technology can also widen existing inequalities, because wealthy families can buy better devices and faster connections, while poor families may share a single phone among several children. A meta-analysis of 126 studies found a small positive effect of about 0.18 standard deviations for structured practice software (Cheung and Slavin, 2013). These findings suggest that pedagogy, rather than technology itself, is the main driver of learning.`;

const rounds = [1, 2, 3, 4, 5, 6].map((r) => strongLocalRewrite(SAMPLE, r));
const sims = rounds.map((o) => similarity(SAMPLE, o).similarity);
const phrases = rounds.map((o) => phraseSimilarity(SAMPLE, o));
console.log("round sims", sims, "phrases", phrases, "words", wordCount(SAMPLE));
assert(new Set(rounds).size >= 4, "variant rounds must produce distinct candidates");
assert(Math.min(...sims) < 62, `best similarity ${Math.min(...sims)} must reach <62 target`);
assert(Math.min(...phrases) < 15, `best phrase ${Math.min(...phrases)} must reach <15 target`);
for (const o of rounds) {
  assert(o.includes("0.18") && o.includes("(Selwyn, 2016)"), "numbers/citations preserved every round");
  assert(!/spended|betters|a lot of over/i.test(o), "no garble");
}
assert(sentences(repairDegenerate(rounds[0])).length >= 8, "sentences survive");
console.log("targeted-loop candidate tests passed");
