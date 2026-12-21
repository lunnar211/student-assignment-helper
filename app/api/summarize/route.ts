import { NextResponse } from "next/server";
import { rateLimit, AI_RATE_LIMIT } from "@/lib/rate-limit";
import { AI_UNAVAILABLE_TEXT, generateTextChunked } from "@/lib/ai";
import { wordCount } from "@/lib/text";

export const maxDuration = 60;

export const MAX_SUMMARIZE_CHARS = 30000;

type Length = "short" | "medium" | "detailed";

const LENGTH_GUIDANCE: Record<Length, string> = {
  short:
    "a short paragraph of 3–5 sentences that keeps only the main point and the most important facts",
  medium:
    "a clear summary about one third of the original length that keeps every key point, in the order they appear",
  detailed:
    "a fuller summary about half of the original length that keeps all key points, important details, names and numbers",
};

export async function POST(req: Request) {
  const limited = rateLimit(req, AI_RATE_LIMIT.limit, AI_RATE_LIMIT.windowMs);
  if (limited) return limited;
  let body: unknown;
  try {
    body = await req.json();
  } catch {
    return NextResponse.json({ error: "Invalid JSON body." }, { status: 400 });
  }

  const { text, length: rawLength = "medium" } = body as {
    text?: unknown;
    length?: unknown;
  };

  if (typeof text !== "string" || text.trim().length < 50) {
    return NextResponse.json(
      { error: "Text is required and must be at least 50 characters long." },
      { status: 400 },
    );
  }
  if (text.length > MAX_SUMMARIZE_CHARS) {
    return NextResponse.json(
      { error: `Text must be at most ${MAX_SUMMARIZE_CHARS.toLocaleString()} characters long.` },
      { status: 400 },
    );
  }
  const length = typeof rawLength === "string" ? rawLength.toLowerCase() : rawLength;
  if (length !== "short" && length !== "medium" && length !== "detailed") {
    return NextResponse.json(
      { error: 'Length must be one of "short", "medium", or "detailed".' },
      { status: 400 },
    );
  }

  const { text: result, provider, failedChunks, chunkCount } = await generateTextChunked(
    (chunk) =>
      `Summarize the following text as ${LENGTH_GUIDANCE[length as Length]}. Keep the facts and numbers exactly as they are — do not invent anything. Use plain, clear English. Output only the summary, no title and no preamble.\n\n${chunk}`,
    text,
    { maxTokens: 3000, concurrency: 2 },
  );

  if (provider === "fallback") {
    return NextResponse.json({ error: AI_UNAVAILABLE_TEXT, provider, failedChunks, chunkCount });
  }
  const warning =
    failedChunks > 0
      ? `Part of your text (${failedChunks} of ${chunkCount} sections) could not be summarized, so that part is shown in your original words. Please check it before submitting.`
      : undefined;
  return NextResponse.json({ result, provider, words: wordCount(result), failedChunks, chunkCount, warning });
}
