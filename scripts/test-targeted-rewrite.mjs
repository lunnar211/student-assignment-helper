// Regression: targeted second pass was always 0 (deterministic candidate
// identical / synonym-reversing). Variant rounds from the original must
// actually differ and drop similarity/phrase on realistic academic prose.
import assert from "node:assert";
import { strongLocalRewrite, similarity, phraseSimilarity, wordCount } from "../lib/text.ts";

const SAMPLE = `The question of how digital technology influences learning in secondary schools has attracted considerable attention from researchers and teachers over the past two decades. Governments have invested heavily in computers and internet access for classrooms, on the assumption that these tools will raise achievement and prepare students for a labour market in which digital skills are increasingly important (Selwyn, 2016). However, the evidence about whether technology actually improves learning outcomes remains mixed, and some studies suggest that the way technology is used matters far more than the mere presence of devices in the classroom. Supporters argue that digital tools give students access to information and materials that would otherwise be unavailable, particularly in rural schools where textbooks are scarce and classes are large. Interactive software also allows students to learn at their own pace, repeating difficult exercises until they understand them, while teachers can use assessment tools to identify which students are struggling with a particular topic (Luckin et al., 2016).

Critics raise several concerns about the uncritical adoption of technology in schools. When students have access to the internet during a lesson, many check social media instead of concentrating on the task the teacher has set, and teachers report that mobile phones are a constant source of interruption. Technology can also widen existing inequalities, because wealthy families can buy better devices and faster connections, while poor families may share a single phone among several children. A meta-analysis of 126 studies found a small positive effect of about 0.18 standard deviations for structured practice software, but general computer access without a specific instructional programme produced an effect close to 0.02 standard deviations (Cheung and Slavin, 2013). These findings suggest that pedagogy, rather than technology itself, is the main driver of learning, and they caution against general claims that technology is either wholly beneficial or wholly harmful for students.

Teacher training is therefore central to any discussion of technology and learning. Studies consistently show that teachers who receive sustained, practical training are far more likely to use digital tools effectively than teachers who attend a single short workshop (Tondeur et al., 2017). Effective training does not simply teach teachers which buttons to press; it helps them to redesign their lessons so that technology supports clear learning goals. In Nepal, many teachers in community schools have limited experience with computers themselves, and some feel anxious about using technology in front of students. Without patient support, such teachers may avoid the computer room altogether, and the equipment may remain locked away and unused. Policymakers who ignore this human dimension are likely to be disappointed by the results of their investments, however impressive the hardware may appear at the launch ceremony.`;

const r1 = strongLocalRewrite(SAMPLE, 1);
const r2 = strongLocalRewrite(SAMPLE, 2);
assert.notEqual(r1, r2, "variant round must differ from round 1");
assert.notEqual(r2, SAMPLE, "round 2 must rewrite");
const sim1 = similarity(SAMPLE, r1).similarity;
const sim2 = similarity(SAMPLE, r2).similarity;
const ph1 = phraseSimilarity(SAMPLE, r1);
const ph2 = phraseSimilarity(SAMPLE, r2);
console.log(`words=${wordCount(SAMPLE)} r1 sim=${sim1} phrase=${ph1} | r2 sim=${sim2} phrase=${ph2}`);
assert(sim1 < 70, `round1 similarity ${sim1} must be <70 (was ~80)`);
assert(ph1 < 20, `round1 phrase ${ph1} must be <20 (was ~33)`);
assert(sim2 < 70 && ph2 < 20, "round2 must also pass thresholds");
// Preservation: decimals, citations, numbers survive repairDegenerate.
for (const keep of ["0.18", "0.02", "126", "(Selwyn, 2016)", "(Luckin et al., 2016)", "(Cheung and Slavin, 2013)"]) {
  assert(r1.includes(keep), `round1 must preserve ${keep}`);
  assert(r2.includes(keep), `round2 must preserve ${keep}`);
}
// No known garble from synonym reversal / bad mappings.
for (const bad of ["spended", "betters", "a lot of over", "high colleges", "effort trade"]) {
  assert(!r1.toLowerCase().includes(bad), `garble in r1: ${bad}`);
  assert(!r2.toLowerCase().includes(bad), `garble in r2: ${bad}`);
}
console.log("targeted-rewrite regression tests passed");
