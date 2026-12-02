import { inflateRawSync } from "node:zlib";

/**
 * Plain text from a .docx file (Google Docs: File → Download → Microsoft Word). No dependencies: a .docx is a
 * ZIP archive; we read word/document.xml and keep paragraphs, headings, list items and table cells.
 */
export function docxToText(buf: Buffer): string {
  const xml = readZipEntry(buf, "word/document.xml");
  if (!xml) throw new Error("Not a Word document (word/document.xml is missing).");
  return documentXmlToText(xml.toString("utf8"));
}

function readZipEntry(buf: Buffer, name: string): Buffer | null {
  // End of central directory: signature 0x06054b50, searched from the end (comment may follow).
  let eocd = -1;
  for (let i = buf.length - 22; i >= Math.max(0, buf.length - 65_557); i--) {
    if (buf.readUInt32LE(i) === 0x06054b50) { eocd = i; break; }
  }
  if (eocd < 0) throw new Error("Not a .docx file (no ZIP directory found).");
  const entries = buf.readUInt16LE(eocd + 10);
  let p = buf.readUInt32LE(eocd + 16);
  for (let n = 0; n < entries; n++) {
    if (buf.readUInt32LE(p) !== 0x02014b50) break;
    const method = buf.readUInt16LE(p + 10);
    const compSize = buf.readUInt32LE(p + 20);
    const nameLen = buf.readUInt16LE(p + 28);
    const extraLen = buf.readUInt16LE(p + 30);
    const commentLen = buf.readUInt16LE(p + 32);
    const local = buf.readUInt32LE(p + 42);
    const entryName = buf.toString("utf8", p + 46, p + 46 + nameLen);
    if (entryName === name) {
      const lNameLen = buf.readUInt16LE(local + 26);
      const lExtraLen = buf.readUInt16LE(local + 28);
      const start = local + 30 + lNameLen + lExtraLen;
      const data = buf.subarray(start, start + compSize);
      if (method === 0) return Buffer.from(data);
      if (method === 8) return inflateRawSync(data);
      throw new Error(`Unsupported compression in .docx (method ${method}).`);
    }
    p += 46 + nameLen + extraLen + commentLen;
  }
  return null;
}

const ENTITIES: Record<string, string> = { amp: "&", lt: "<", gt: ">", quot: '"', apos: "'" };
function decode(s: string): string {
  return s.replace(/&(#x[0-9a-f]+|#\d+|\w+);/gi, (m, e: string) =>
    e[0] === "#" ? String.fromCodePoint(e[1] === "x" || e[1] === "X" ? parseInt(e.slice(2), 16) : parseInt(e.slice(1), 10)) : ENTITIES[e] ?? m);
}

export function documentXmlToText(xml: string): string {
  const body = xml.replace(/<w:tbl>[\s\S]*?<\/w:tbl>/g, (table) =>
    // one line per table row, cells separated by " | "
    table.replace(/<w:tr[ >][\s\S]*?<\/w:tr>/g, (row) => {
      const cells = [...row.matchAll(/<w:tc>([\s\S]*?)<\/w:tc>/g)].map((c) => paragraphs(c[1]!).join(" ").trim());
      return `<w:p><w:r><w:t>${cells.join(" | ")}</w:t></w:r></w:p>`;
    }));
  return paragraphs(body).join("\n").replace(/\n{3,}/g, "\n\n").trim() + "\n";
}

function paragraphs(xml: string): string[] {
  const out: string[] = [];
  for (const m of xml.matchAll(/<w:p[ >]([\s\S]*?)<\/w:p>|<w:p\/>/g)) {
    const p = m[1] ?? "";
    const text = decode(
      [...p.matchAll(/<w:t(?: [^>]*)?>([\s\S]*?)<\/w:t>|<w:tab\/>|<w:br\/>/g)]
        .map((t) => (t[0].startsWith("<w:tab") ? "\t" : t[0].startsWith("<w:br") ? "\n" : t[1]!))
        .join(""),
    );
    const heading = /<w:pStyle w:val="(?:Heading|Title)(\d?)"/i.exec(p);
    const list = /<w:numPr>/.test(p);
    if (!text.trim()) { out.push(""); continue; }
    out.push(heading ? `${"#".repeat(Math.min(Number(heading[1] || 1), 6))} ${text}` : list ? `- ${text}` : text);
  }
  return out;
}
