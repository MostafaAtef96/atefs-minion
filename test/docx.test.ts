import { deflateRawSync } from "node:zlib";
import { writeFile } from "node:fs/promises";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { docxToText } from "../src/core/docx.js";
import { readNotesFiles } from "../src/core/inputs.js";
import { tempDir } from "./helpers.js";

/** Minimal ZIP writer (enough for a .docx test file). */
function zip(files: Record<string, string>, compress: boolean): Buffer {
  const locals: Buffer[] = [];
  const centrals: Buffer[] = [];
  let offset = 0;
  for (const [name, text] of Object.entries(files)) {
    const raw = Buffer.from(text, "utf8");
    const data = compress ? deflateRawSync(raw) : raw;
    const nameBuf = Buffer.from(name, "utf8");
    const local = Buffer.alloc(30);
    local.writeUInt32LE(0x04034b50, 0); local.writeUInt16LE(20, 4); local.writeUInt16LE(compress ? 8 : 0, 8);
    local.writeUInt32LE(data.length, 18); local.writeUInt32LE(raw.length, 22); local.writeUInt16LE(nameBuf.length, 26);
    const central = Buffer.alloc(46);
    central.writeUInt32LE(0x02014b50, 0); central.writeUInt16LE(20, 4); central.writeUInt16LE(20, 6); central.writeUInt16LE(compress ? 8 : 0, 10);
    central.writeUInt32LE(data.length, 20); central.writeUInt32LE(raw.length, 24); central.writeUInt16LE(nameBuf.length, 28); central.writeUInt32LE(offset, 42);
    locals.push(local, nameBuf, data);
    centrals.push(central, nameBuf);
    offset += 30 + nameBuf.length + data.length;
  }
  const cd = Buffer.concat(centrals);
  const end = Buffer.alloc(22);
  end.writeUInt32LE(0x06054b50, 0); end.writeUInt16LE(Object.keys(files).length, 8); end.writeUInt16LE(Object.keys(files).length, 10);
  end.writeUInt32LE(cd.length, 12); end.writeUInt32LE(offset, 16);
  return Buffer.concat([...locals, cd, end]);
}

const p = (inner: string) => `<w:p>${inner}</w:p>`;
const r = (text: string) => `<w:r><w:t xml:space="preserve">${text}</w:t></w:r>`;
const DOC = `<?xml version="1.0" encoding="UTF-8"?><w:document xmlns:w="x"><w:body>
${p(`<w:pPr><w:pStyle w:val="Heading1"/></w:pPr>${r("Sprint Review – Notes")}`)}
${p(r("Summary: the team agreed on ") + r("two &amp; more actions."))}
${p(`<w:pPr><w:numPr><w:ilvl w:val="0"/></w:numPr></w:pPr>${r("Lena will update the error message")}`)}
<w:p/>
<w:tbl><w:tr><w:tc>${p(r("Owner"))}</w:tc><w:tc>${p(r("Action"))}</w:tc></w:tr><w:tr><w:tc>${p(r("Tom"))}</w:tc><w:tc>${p(r("JSON help"))}</w:tc></w:tr></w:tbl>
${p(r("Größe &lt;ok&gt;") + "<w:tab/>" + r("done"))}
</w:body></w:document>`;

describe("Word (.docx) meeting notes", () => {
  it.each([true, false])("extracts headings, paragraphs, lists and tables (compressed: %s)", (compress) => {
    const text = docxToText(zip({ "[Content_Types].xml": "<Types/>", "word/document.xml": DOC }, compress));
    expect(text).toBe(
      "# Sprint Review – Notes\nSummary: the team agreed on two & more actions.\n- Lena will update the error message\n\nOwner | Action\nTom | JSON help\nGröße <ok>\tdone\n",
    );
  });

  it("explains files that are not Word documents", () => {
    expect(() => docxToText(Buffer.from("plain text, not a zip"))).toThrow(/Not a \.docx/);
    expect(() => docxToText(zip({ "other.xml": "<x/>" }, true))).toThrow(/word\/document\.xml/);
  });

  it("is accepted by the command line next to .md and .txt", async () => {
    const dir = await tempDir();
    const file = path.join(dir, "Sprint Review - Notes by Gemini.docx");
    await writeFile(file, zip({ "word/document.xml": DOC }, true));
    const [notes] = await readNotesFiles([file]);
    expect(notes!.name).toBe("Sprint Review - Notes by Gemini.docx");
    expect(notes!.content).toContain("Lena will update the error message");
    await writeFile(path.join(dir, "x.pdf"), "x");
    await expect(readNotesFiles([path.join(dir, "x.pdf")])).rejects.toThrow(/Microsoft Word \(\.docx\)/);
  });
});
