/** Extract text + format structure, entirely in the browser. */
import { blocksFromHtml, blocksFromText, summarize, type FormatInfo } from "./format";
export const ACCEPTED = ".pdf,.docx,.odt,.pptx,.xlsx,.txt,.md,.rtf,.csv,.html,.htm,.json";
export async function extractFileText(file: File): Promise<{ text: string; pages?: number; format: FormatInfo }> {
  const name = file.name.toLowerCase();
  if (/\.(txt|md|csv|json)$/.test(name)) { const t=await file.text(); return { text:t, format:summarize(name.split(".").pop()||"txt",blocksFromText(t)) }; }
  if (/\.html?$/.test(name)) {
    const doc = new DOMParser().parseFromString(await file.text(), "text/html");
    const t=doc.body?.innerText ?? ""; return { text:t, format:summarize("html",blocksFromHtml(await file.text())) };
  }
  if (name.endsWith(".rtf")) {
    const raw = await file.text();
    const t=raw.replace(/\\par[d]?/g, "\n").replace(/\{\\[^}]*\}/g, "").replace(/\\[a-z]+-?\d* ?/g, "").replace(/[{}]/g, ""); return { text:t, format:summarize("rtf",blocksFromText(t)) };
  }
  if (name.endsWith(".pdf")) {
    const pdfjsLib = await import("pdfjs-dist");
    pdfjsLib.GlobalWorkerOptions.workerSrc = `https://cdn.jsdelivr.net/npm/pdfjs-dist@${pdfjsLib.version}/build/pdf.worker.min.mjs`;
    const doc = await pdfjsLib.getDocument({ data: await file.arrayBuffer() }).promise;
    let out=""; const fonts:string[]=[];
    for (let p = 1; p <= doc.numPages; p++) {
      const content = await (await doc.getPage(p)).getTextContent();
      for (const item of content.items) { const it=item as {str?:string;hasEOL?:boolean;fontName?:string}; if(it.str!==undefined){ if(it.fontName) fonts.push(it.fontName); out+=it.str+(it.hasEOL?"\n":" "); } }
      out += "\n\n";
    }
    const t=out.replace(/ {2,}/g," ").trim(); return { text:t, pages:doc.numPages, format:summarize("pdf",blocksFromText(t),doc.numPages,fonts) };
  }
  if (name.endsWith(".docx")) {
    const mammoth = (await import("mammoth")).default;
    const buf = await file.arrayBuffer();
    const [r, h] = await Promise.all([mammoth.extractRawText({arrayBuffer:buf}), mammoth.convertToHtml({arrayBuffer:buf})]);
    return { text: r.value, format: summarize("docx", blocksFromHtml(h.value)) };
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
    const t=out.replace(/&amp;/g,"&").replace(/&lt;/g,"<").replace(/&gt;/g,">").replace(/[ \t]{2,}/g," ").trim(); return { text:t, format:summarize(name.split(".").pop()||"",blocksFromText(t)) };
  }
  if (name.endsWith(".doc")) throw new Error("Old .doc format is not supported in browser — save as .docx or PDF and upload again.");
  throw new Error("Unsupported file. Use PDF, DOCX, ODT, PPTX, XLSX, TXT, MD, RTF, CSV or HTML.");
}
