/** Extract text from an uploaded file, entirely in the browser. */
export const ACCEPTED = ".pdf,.docx,.odt,.pptx,.xlsx,.txt,.md,.rtf,.csv,.html,.htm,.json";
export async function extractFileText(file: File): Promise<{ text: string; pages?: number }> {
  const name = file.name.toLowerCase();
  if (/\.(txt|md|csv|json)$/.test(name)) return { text: await file.text() };
  if (/\.html?$/.test(name)) {
    const doc = new DOMParser().parseFromString(await file.text(), "text/html");
    return { text: doc.body?.innerText ?? "" };
  }
  if (name.endsWith(".rtf")) {
    const raw = await file.text();
    return { text: raw.replace(/\\par[d]?/g, "\n").replace(/\{\\[^}]*\}/g, "").replace(/\\[a-z]+-?\d* ?/g, "").replace(/[{}]/g, "") };
  }
  if (name.endsWith(".pdf")) {
    const pdfjsLib = await import("pdfjs-dist");
    pdfjsLib.GlobalWorkerOptions.workerSrc = `https://cdn.jsdelivr.net/npm/pdfjs-dist@${pdfjsLib.version}/build/pdf.worker.min.mjs`;
    const doc = await pdfjsLib.getDocument({ data: await file.arrayBuffer() }).promise;
    let out = "";
    for (let p = 1; p <= doc.numPages; p++) {
      const content = await (await doc.getPage(p)).getTextContent();
      for (const item of content.items) if ("str" in item) out += item.str + (item.hasEOL ? "\n" : " ");
      out += "\n\n";
    }
    return { text: out.replace(/ {2,}/g, " ").trim(), pages: doc.numPages };
  }
  if (name.endsWith(".docx")) {
    const mammoth = (await import("mammoth")).default;
    const r = await mammoth.extractRawText({ arrayBuffer: await file.arrayBuffer() });
    return { text: r.value };
  }
  if (/\.(odt|pptx|xlsx)$/.test(name)) {
    const JSZip = (await import("jszip")).default;
    const zip = await JSZip.loadAsync(await file.arrayBuffer());
    const parts = Object.keys(zip.files).filter((f) =>
      name.endsWith(".odt") ? f === "content.xml"
      : name.endsWith(".pptx") ? /^ppt\/slides\/slide\d+\.xml$/.test(f)
      : /^xl\/sharedStrings\.xml$/.test(f)).sort();
    let out = "";
    for (const p of parts) {
      const xml = await zip.files[p].async("string");
      out += xml.replace(/<\/(a:p|text:p|si)>/g, "\n").replace(/<[^>]+>/g, " ") + "\n\n";
    }
    return { text: out.replace(/&amp;/g, "&").replace(/&lt;/g, "<").replace(/&gt;/g, ">").replace(/[ \t]{2,}/g, " ").trim() };
  }
  if (name.endsWith(".doc")) throw new Error("Old .doc format is not supported in browser — save as .docx or PDF and upload again.");
  throw new Error("Unsupported file. Use PDF, DOCX, ODT, PPTX, XLSX, TXT, MD, RTF, CSV or HTML.");
}
