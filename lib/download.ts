import { Document, Packer, Paragraph, TextRun } from "docx";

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
