export interface Block { type: "h1"|"h2"|"h3"|"p"|"li"|"table"; text: string; rows?: string[][]; }
export interface FormatInfo { ext: string; headings: number; tables: number; lists: number; paragraphs: number; pages?: number; fonts: string[]; blocks: Block[]; }

export function blocksFromHtml(html: string): Block[] {
  const doc = new DOMParser().parseFromString(html, "text/html");
  const blocks: Block[] = [];
  doc.body.querySelectorAll("h1,h2,h3,h4,p,li,table").forEach(el => {
    const tag = el.tagName.toLowerCase();
    if (tag === "table") {
      const rows = [...el.querySelectorAll("tr")].map(tr => [...tr.querySelectorAll("td,th")].map(td => td.textContent?.trim() ?? ""));
      if (rows.length) blocks.push({ type: "table", text: rows.map(r=>r.join(" | ")).join("\n"), rows });
    } else if (tag === "li") { const t = el.textContent?.trim(); if (t) blocks.push({type:"li",text:t}); }
    else if (el.closest("li,table")) return;
    else { const t = el.textContent?.trim(); if (t) blocks.push({ type: tag==="h1"?"h1":tag==="h2"?"h2":tag.startsWith("h")?"h3":"p", text: t }); }
  });
  return blocks;
}
export function blocksFromText(text: string): Block[] {
  return text.split(/\n\s*\n/).map(s=>s.trim()).filter(Boolean).map(p=>{
    const lines=p.split("\n").map(l=>l.trim()).filter(Boolean);
    if (lines.length===1 && lines[0].length<90 && (/^#{1,3}\s/.test(lines[0]) || /^[A-Z][A-Za-z ]{2,60}$/.test(lines[0]))) return {type:"h2" as const,text:lines[0].replace(/^#+\s*/,"")};
    if (lines.every(l=>/^[-*•]\s/.test(l))) return lines.map(l=>({type:"li" as const,text:l.replace(/^[-*•]\s*/,"")}));
    if (lines.some(l=>l.includes("|"))) return {type:"table" as const,text:p,rows:lines.map(l=>l.split("|").map(c=>c.trim()))};
    return {type:"p" as const,text:p.replace(/\n/g," ")};
  }).flat();
}
export function summarize(ext:string, blocks:Block[], pages?:number, fonts:string[]=[]): FormatInfo {
  return { ext, blocks, pages, fonts:[...new Set(fonts)].slice(0,6),
    headings:blocks.filter(b=>b.type.startsWith("h")).length,
    tables:blocks.filter(b=>b.type==="table").length,
    lists:blocks.filter(b=>b.type==="li").length,
    paragraphs:blocks.filter(b=>b.type==="p").length };
}
/** Map fixed text back onto original block structure (headings/tables/lists kept in place). */
export function applyToBlocks(blocks: Block[], fixed: string): Block[] {
  const fixedBlocks = blocksFromText(fixed);
  const fixedParas = fixedBlocks.filter(b=>b.type==="p"||b.type==="li");
  let i=0;
  return blocks.map(b=>{
    if (b.type.startsWith("h")||b.type==="table") return b;
    const f=fixedParas[i++]; return f?{...b,text:f.text}:b;
  });
}
/** Minimal valid PDF writer (headings larger/bold, tables as rows). */
export function makePdf(blocks: Block[], title="Fixed Document"): Blob {
  const esc=(s:string)=>s.replace(/\\/g,"\\\\").replace(/\(/g,"\\(").replace(/\)/g,"\\)").replace(/[^\x20-\x7E]/g,"");
  const pages: string[][]=[[]]; let y=760;
  const line=(txt:string,size:number,bold:boolean)=>{ if(y<50){pages.push([]);y=760;} pages[pages.length-1].push(`BT /${bold?"F2":"F1"} ${size} Tf 50 ${y} Td (${esc(txt)}) Tj ET`); y-=size+7; };
  const wrap=(t:string,n:number)=>{const w=t.split(/\s+/);const out:string[]=[];let c="";for(const x of w){if((c+" "+x).length>n){out.push(c);c=x}else c=c?c+" "+x:x}if(c)out.push(c);return out};
  for(const b of blocks){
    if(b.type==="table"&&b.rows){ for(const r of b.rows) line(r.join("  |  ").slice(0,110),10,false); y-=6; }
    else if(b.type.startsWith("h")){ y-=8; wrap(b.text,55).forEach(l=>line(l,b.type==="h1"?18:14,true)); y-=4; }
    else wrap((b.type==="li"?"- ":"")+b.text,95).forEach(l=>line(l,11,false));
    y-=4;
  }
  let pdf="%PDF-1.4\n"; const off:number[]=[];
  const objs:string[]=[];
  objs.push("<< /Type /Catalog /Pages 2 0 R >>");
  const kids=pages.map((_,i)=>`${3+i*2} 0 R`).join(" ");
  objs.push(`<< /Type /Pages /Kids [${kids}] /Count ${pages.length} >>`);
  pages.forEach((content,i)=>{
    objs.push(`<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] /Contents ${4+i*2} 0 R /Resources << /Font << /F1 << /Type /Font /Subtype /Type1 /BaseFont /Helvetica >> /F2 << /Type /Font /Subtype /Type1 /BaseFont /Helvetica-Bold >> >> >> >>`);
    const stream=content.join("\n"); objs.push(`<< /Length ${stream.length} >>\nstream\n${stream}\nendstream`);
  });
  objs.forEach((o,i)=>{off[i]=pdf.length;pdf+=`${i+1} 0 obj\n${o}\nendobj\n`;});
  const xref=pdf.length; pdf+=`xref\n0 ${objs.length+1}\n0000000000 65535 f \n`+off.map(o=>String(o).padStart(10,"0")+" 00000 n \n").join("")+`trailer << /Size ${objs.length+1} /Root 1 0 R /Info << /Title (${esc(title)}) >> >>\nstartxref\n${xref}\n%%EOF`;
  return new Blob([pdf],{type:"application/pdf"});
}

export const DOWNLOAD_FORMATS=["docx","pdf","txt","md","html","rtf","odt","csv","json"] as const;
export function blocksToHtml(blocks:Block[],title="Fixed Document"):string{
 const e=(t:string)=>t.replace(/&/g,"&amp;").replace(/</g,"&lt;");
 const body=blocks.map(b=>b.type==="table"&&b.rows?`<table border="1">${b.rows.map(r=>`<tr>${r.map(c=>`<td>${e(c)}</td>`).join("")}</tr>`).join("")}</table>`
  :b.type.startsWith("h")?`<${b.type}>${e(b.text)}</${b.type}>`:b.type==="li"?`<ul><li>${e(b.text)}</li></ul>`:`<p>${e(b.text)}</p>`).join("\n");
 return `<!DOCTYPE html><html><head><meta charset="utf-8"><title>${e(title)}</title></head><body>${body}</body></html>`;
}
export function blocksToRtf(blocks:Block[]):string{
 const e=(t:string)=>t.replace(/\\/g,"\\\\").replace(/[{}]/g,"");
 return "{\\rtf1\\ansi "+blocks.map(b=>`${b.type.startsWith("h")?"\\b\\fs32 ":""}${e(b.type==="li"?"- "+b.text:b.text)}${b.type.startsWith("h")?"\\b0\\fs24":""}\\par`).join("\n")+"}";
}
export function blocksToMd(blocks:Block[]):string{
 return blocks.map(b=>b.type==="h1"?`# ${b.text}`:b.type==="h2"?`## ${b.text}`:b.type==="h3"?`### ${b.text}`:b.type==="li"?`- ${b.text}`:b.type==="table"&&b.rows?b.rows.map(r=>`| ${r.join(" | ")} |`).join("\n"):b.text).join("\n\n");
}
