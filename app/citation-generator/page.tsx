import type { Metadata } from "next";
import CitationGeneratorClient from "./client";

export const metadata: Metadata = {
  title: "Free Citation Generator — APA, MLA & Chicago | Assignment Helper",
  description:
    "Build a correct reference in APA 7th, MLA 9th or Chicago 17th style in seconds. Website, book or journal article — free, no login, nothing stored.",
  keywords: [
    "citation generator",
    "apa citation generator",
    "mla citation generator",
    "chicago citation",
    "free citation generator",
    "assignment helper",
  ],
};

export default function CitationGeneratorPage() {
  return <CitationGeneratorClient />;
}
