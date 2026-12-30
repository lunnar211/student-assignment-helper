// Inline copy check via ts? Test logic by importing compiled? Simple sanity: files exist
import fs from "fs";
for (const f of ["lib/report.ts","lib/extract.ts","app/api/plagiarism/route.ts","app/api/proofread/route.ts","app/api/self-plagiarism/route.ts","app/plagiarism-checker/page.tsx","app/proofreader/page.tsx","app/self-plagiarism-checker/page.tsx"]) {
  if (!fs.existsSync(f)) throw new Error("missing "+f);
}
console.log("report tools present PASS");
