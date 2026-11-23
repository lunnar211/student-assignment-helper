import { Document, Packer, Paragraph, TextRun } from "docx";

/**
 * Copy text to the clipboard, with a textarea fallback for browsers where
 * the Clipboard API is unavailable (same approach as ResultCard's Copy).
 * Returns true when the text was copied.
 */
export async function copyText(text: string): Promise<boolean> {
  try {
    await navigator.clipboard.writeText(text);
    return true;
  } catch {
    try {
      const ta = document.createElement("textarea");
      ta.value = text;
      document.body.appendChild(ta);
      ta.select();
      document.execCommand("copy");
      document.body.removeChild(ta);
      return true;
    } catch {
      return false;
    }
  }
}

/** Download plain text as a .txt file. */
export function downloadText(filename: string, text: string): void {
  const blob = new Blob([text], { type: "text/plain;charset=utf-8" });
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = filename;
  a.click();
  URL.revokeObjectURL(url);
}

/**
 * Download plain text as a .docx file (one paragraph per line).
 * Shared by the individual tool pages so their Download .docx button matches
 * the All-in-One page, which builds its .docx the same way.
 */
export async function downloadDocx(filename: string, text: string): Promise<void> {
  const doc = new Document({
    sections: [
      {
        children: text.split("\n").map(
          (p) =>
            new Paragraph({
              children: [new TextRun(p)],
              spacing: { after: 160 },
            }),
        ),
      },
    ],
  });
  const blob = await Packer.toBlob(doc);
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = filename;
  a.click();
  URL.revokeObjectURL(url);
}
