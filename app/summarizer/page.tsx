import type { Metadata } from "next";
import SummarizerClient from "./client";

export const metadata: Metadata = {
  title: "Free AI Summarizer — Shorten Long Text in Seconds | Assignment Helper",
  description:
    "Paste a long article, chapter or essay and get a clear summary in seconds. Short, medium or detailed — free, no login, up to 30,000 characters.",
  keywords: [
    "summarizer",
    "text summarizer",
    "free summarizer",
    "summarize text",
    "assignment helper",
  ],
};

export default function SummarizerPage() {
  return <SummarizerClient />;
}
