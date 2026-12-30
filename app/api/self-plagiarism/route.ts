import { NextResponse } from "next/server";
import { rateLimit, LOCAL_RATE_LIMIT } from "@/lib/rate-limit";
import { selfPlagiarismReport } from "@/lib/report";
export const maxDuration = 30;
export async function POST(req: Request) {
  const limited = rateLimit(req, LOCAL_RATE_LIMIT.limit, LOCAL_RATE_LIMIT.windowMs);
  if (limited) return limited;
  const b = await req.json().catch(() => null) as { text?: string; source?: string } | null;
  if (!b?.text || b.text.trim().length < 30) return NextResponse.json({ error: "Text must be at least 30 characters." }, { status: 400 });
  if (b.text.length > 30000 || (b.source?.length ?? 0) > 30000) return NextResponse.json({ error: "Each text max 30,000 characters." }, { status: 400 });
  return NextResponse.json(selfPlagiarismReport(b.text, b.source ?? ""));
}
