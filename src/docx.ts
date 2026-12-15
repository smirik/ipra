// Minimal DOCX → plain text: paragraphs, tabs, line breaks, table cells joined with " | ".
import { unzipSync, strFromU8 } from "fflate";

function decodeEntities(s: string): string {
  return s
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&quot;/g, '"')
    .replace(/&apos;/g, "'")
    .replace(/&#(\d+);/g, (_, n) => String.fromCodePoint(Number(n)))
    .replace(/&#x([0-9a-fA-F]+);/g, (_, n) => String.fromCodePoint(parseInt(n, 16)))
    .replace(/&amp;/g, "&");
}

function paragraphText(p: string): string {
  let out = "";
  const re = /<w:t(?:\s[^>]*)?>([\s\S]*?)<\/w:t>|<w:tab\/>|<w:br\/>|<w:cr\/>/g;
  let m: RegExpExecArray | null;
  while ((m = re.exec(p))) {
    if (m[1] !== undefined) out += decodeEntities(m[1]);
    else if (m[0].startsWith("<w:tab")) out += "\t";
    else out += "\n";
  }
  return out;
}

export function documentXmlToText(xml: string): string {
  const body = xml.replace(/<w:tbl>[\s\S]*?<\/w:tbl>/g, (tbl) => {
    const rows = tbl.match(/<w:tr[\s>][\s\S]*?<\/w:tr>/g) || [];
    return rows
      .map((row) => {
        const cells = row.match(/<w:tc>[\s\S]*?<\/w:tc>/g) || [];
        const line = cells
          .map((c) => (c.match(/<w:p[\s>][\s\S]*?<\/w:p>/g) || []).map(paragraphText).join(" ").trim())
          .join(" | ");
        return `<w:p><w:r><w:t>${line.replace(/&/g, "&amp;").replace(/</g, "&lt;")}</w:t></w:r></w:p>`;
      })
      .join("");
  });
  const paras = body.match(/<w:p[\s>][\s\S]*?<\/w:p>|<w:p\/>/g) || [];
  return paras
    .map(paragraphText)
    .join("\n")
    .replace(/\n{3,}/g, "\n\n")
    .trim();
}

const MAX_XML_BYTES = 8 * 1024 * 1024; // a 100-page plan is well under 2 MB of XML

export function docxToText(bytes: Uint8Array): string {
  let tooBig = false;
  const files = unzipSync(bytes, {
    filter: (f) => {
      if (f.name !== "word/document.xml") return false;
      if (f.originalSize > MAX_XML_BYTES) { tooBig = true; return false; }
      return true;
    },
  });
  if (tooBig) throw new Error("документ слишком большой");
  const doc = files["word/document.xml"];
  if (!doc) throw new Error("В файле DOCX нет word/document.xml");
  if (doc.length > MAX_XML_BYTES) throw new Error("документ слишком большой");
  return documentXmlToText(strFromU8(doc));
}
