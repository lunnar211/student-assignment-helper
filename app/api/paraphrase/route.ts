import { NextResponse } from "next/server";
import { rateLimit, AI_RATE_LIMIT } from "@/lib/rate-limit";
import { AI_UNAVAILABLE_TEXT, generateTextChunked } from "@/lib/ai";
import { wordCount } from "@/lib/text";

export const maxDuration = 60;

export const MAX_PARAPHRASE_CHARS = 30000;

type Tone = "standard" | "formal" | "simple" | "academic" | "shorten" | "expand" | "casual" | "personal" | "fluent" | "creative";

const TONE_GUIDANCE: Record<Tone, string> = {
  standard: "clear natural English",
  formal: "formal academic English",
  simple: "plain easy English a school student understands",
  academic: "a scholarly tone with precise vocabulary",
  shorten:
    "shorter, tighter English — cut filler words and repeat ideas, keep the same meaning and facts, and make the result clearly shorter than the original",
  expand:
    "longer, fuller English — add helpful detail, examples and explanation, keep the same meaning and facts, and make the result clearly longer than the original",
  casual: "casual friendly English with contractions and uneven sentence lengths",
  personal: "personal reflective student voice (I/my), uneven sentence lengths, simple words",
  fluent: "fluent natural English, varied rhythm, contractions, simple everyday words",
  creative: "creative vivid English with varied sentence lengths and fresh starters",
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

  const { text, tone: rawTone = "standard" } = body as { text?: unknown; tone?: unknown };

  if (typeof text !== "string" || text.trim().length < 10) {
    return NextResponse.json(
      { error: "Text is required and must be at least 10 characters long." },
      { status: 400 },
    );
  }
  if (text.length > MAX_PARAPHRASE_CHARS) {
    return NextResponse.json(
      { error: `Text must be at most ${MAX_PARAPHRASE_CHARS.toLocaleString()} characters long.` },
      { status: 400 },
    );
  }
  // The paraphraser page sends capitalised tones ("Standard"); accept any case.
  const tone = typeof rawTone === "string" ? rawTone.toLowerCase() : rawTone;
  if (
    tone !== "standard" &&
    tone !== "formal" &&
    tone !== "simple" &&
    tone !== "academic" &&
    tone !== "shorten" &&
    tone !== "expand" && tone !== "casual" && tone !== "personal" && tone !== "fluent" && tone !== "creative"
  ) {
    return NextResponse.json(
      {
        error:
          'Tone must be one of "standard", "formal", "simple", "academic", "shorten", or "expand".',
      },
      { status: 400 },
    );
  }

  const lengthRule =
    tone === "shorten"
      ? "Make the result clearly shorter than the original. Do not add new facts."
      : tone === "expand"
        ? "Make the result clearly longer than the original by adding helpful detail and examples. Do not invent new facts."
        : "Keep the same meaning, facts and approximately the same length. Do not shorten or summarize it.";

  const { text: result, provider, failedChunks, chunkCount } = await generateTextChunked(
    (chunk) =>
      `Rewrite the following text in ${TONE_GUIDANCE[tone as Tone]}. Rebuild each sentence with different words and a different structure — do not keep sentences as they are. ${lengthRule} Keep approximately the same word count (±10%), do not summarize or cut points. Output only the rewritten text.\n\n${chunk}`,
    text,
    { maxTokens: 1600, concurrency: 2, maxWords: 450 },
  );

  // Total AI failure must reach the page as an error, never as a
  // "result" card containing the unavailable message.
  if (provider === "fallback") {
    return NextResponse.json({ error: AI_UNAVAILABLE_TEXT, provider, failedChunks, chunkCount });
  }
  const warning =
    failedChunks > 0
      ? `Part of your text (${failedChunks} of ${chunkCount} sections) could not be rewritten, so that part is shown in your original words. Please check it before submitting.`
      : undefined;
  return NextResponse.json({ result, provider, words: wordCount(result), failedChunks, chunkCount, warning });
}
