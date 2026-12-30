import { NextResponse } from "next/server";
import { rateLimit, AI_RATE_LIMIT } from "@/lib/rate-limit";
import { generateTextChunked } from "@/lib/ai";
export const maxDuration = 60;
export async function POST(req: Request) {
  const limited = rateLimit(req, AI_RATE_LIMIT.limit, AI_RATE_LIMIT.windowMs);
  if (limited) return limited;
  const b = await req.json().catch(() => null) as { text?: string } | null;
  if (!b?.text || b.text.trim().length < 20) return NextResponse.json({ error: "Text must be at least 20 characters." }, { status: 400 });
  if (b.text.length > 30000) return NextResponse.json({ error: "Text max 30,000 characters." }, { status: 400 });
  const r = await generateTextChunked(
    (c) => `Proofread this student text. Fix grammar, spelling, punctuation and awkward phrasing ONLY. Keep meaning, facts, structure and the writer's voice. Do not add new ideas. Output only the corrected text.\n\n${c}`,
    b.text, { temperature: 0.3 });
  if (r.provider === "fallback") return NextResponse.json({ error: "AI proofreader temporarily unavailable. Try Grammar Checker, or retry in a minute.", provider: "fallback" }, { status: 503 });
  return NextResponse.json({ result: r.text, provider: r.provider, failedChunks: r.failedChunks });
}
