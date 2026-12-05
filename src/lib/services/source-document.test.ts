import assert from "node:assert/strict";
import { test } from "node:test";

import { PDFDocument } from "pdf-lib";

import type { GotenbergConfig } from "../document-integrations.ts";
import { MAX_UPLOAD_SIZE_BYTES } from "../types/domain.ts";
import { DocumentImportError } from "./document-import.ts";
import { GotenbergError } from "./gotenberg.ts";
import {
  extensionFor,
  formatFromFilename,
  preparePdfSource,
  sniffSourceFormat,
} from "./source-document.ts";

const GOTENBERG: GotenbergConfig = {
  password: null,
  timeoutMs: 1_000,
  url: "http://gotenberg.test",
  username: null,
};

async function pdfWithPages(count: number): Promise<Uint8Array> {
  const document = await PDFDocument.create();

  for (let page = 0; page < count; page += 1) {
    document.addPage([612, 792]);
  }

  return document.save();
}

// A ZIP of stored (uncompressed) entries, with a central directory. The
// sniffer doesn't check CRCs, so they are left at zero.
function zip(entries: Record<string, string>): Uint8Array {
  const encoder = new TextEncoder();
  const locals: Uint8Array[] = [];
  const centrals: Uint8Array[] = [];
  let offset = 0;

  for (const [name, content] of Object.entries(entries)) {
    const nameBytes = encoder.encode(name);
    const data = encoder.encode(content);
    const local = new Uint8Array(30 + nameBytes.length + data.length);
    const localView = new DataView(local.buffer);

    localView.setUint32(0, 0x04034b50, true);
    localView.setUint32(18, data.length, true);
    localView.setUint32(22, data.length, true);
    localView.setUint16(26, nameBytes.length, true);
    local.set(nameBytes, 30);
    local.set(data, 30 + nameBytes.length);

    const central = new Uint8Array(46 + nameBytes.length);
    const centralView = new DataView(central.buffer);

    centralView.setUint32(0, 0x02014b50, true);
    centralView.setUint32(20, data.length, true);
    centralView.setUint32(24, data.length, true);
    centralView.setUint16(28, nameBytes.length, true);
    centralView.setUint32(42, offset, true);
    central.set(nameBytes, 46);

    locals.push(local);
    centrals.push(central);
    offset += local.length;
  }

  const centralSize = centrals.reduce((sum, part) => sum + part.length, 0);
  const end = new Uint8Array(22);
  const endView = new DataView(end.buffer);

  endView.setUint32(0, 0x06054b50, true);
  endView.setUint16(8, centrals.length, true);
  endView.setUint16(10, centrals.length, true);
  endView.setUint32(12, centralSize, true);
  endView.setUint32(16, offset, true);

  return Buffer.concat([...locals, ...centrals, end]);
}

const DOCX = zip({
  "[Content_Types].xml": "<Types/>",
  "word/document.xml": "<w:document/>",
});
const DOCM = zip({
  "[Content_Types].xml": "<Types/>",
  "word/vbaProject.bin": "macros",
});
const ODT = zip({
  mimetype: "application/vnd.oasis.opendocument.text",
  "content.xml": "<office:document-content/>",
});
const ODS = zip({ mimetype: "application/vnd.oasis.opendocument.spreadsheet" });
const DOC = new Uint8Array([
  0xd0, 0xcf, 0x11, 0xe0, 0xa1, 0xb1, 0x1a, 0xe1, 0, 0, 0, 0,
]);
const RTF = new TextEncoder().encode("{\\rtf1\\ansi Hello}");

function isCode(code: DocumentImportError["code"]) {
  return (error: unknown) =>
    error instanceof DocumentImportError && error.code === code;
}

test("file names map to formats, macro-enabled Word does not", () => {
  assert.equal(formatFromFilename("Contract.PDF"), "pdf");
  assert.equal(formatFromFilename("a.b.docx"), "docx");
  assert.equal(formatFromFilename("memo.doc"), "doc");
  assert.equal(formatFromFilename("memo.odt"), "odt");
  assert.equal(formatFromFilename("memo.rtf"), "rtf");
  assert.equal(formatFromFilename("macros.docm"), null);
  assert.equal(formatFromFilename("template.dotm"), null);
  assert.equal(formatFromFilename("noextension"), null);
  assert.equal(extensionFor("docx"), ".docx");
});

test("the first bytes must match the extension", async () => {
  const pdf = await pdfWithPages(1);

  assert.equal(sniffSourceFormat(pdf, "a.pdf"), "pdf");
  assert.equal(sniffSourceFormat(DOCX, "a.docx"), "docx");
  assert.equal(sniffSourceFormat(ODT, "a.odt"), "odt");
  assert.equal(sniffSourceFormat(DOC, "a.doc"), "doc");
  assert.equal(sniffSourceFormat(RTF, "a.rtf"), "rtf");

  assert.equal(sniffSourceFormat(pdf, "a.docx"), null);
  assert.equal(sniffSourceFormat(DOCX, "a.pdf"), null);
  assert.equal(sniffSourceFormat(DOCX, "a.odt"), null);
  assert.equal(sniffSourceFormat(ODT, "a.docx"), null);
  assert.equal(sniffSourceFormat(ODS, "a.odt"), null);
  assert.equal(sniffSourceFormat(DOCM, "a.docx"), null);
  assert.equal(sniffSourceFormat(DOCX, "a.docm"), null);
  assert.equal(sniffSourceFormat(zip({ "a.txt": "x" }), "a.docx"), null);
  assert.equal(sniffSourceFormat(DOC, "a.docx"), null);
  assert.equal(
    sniffSourceFormat(new Uint8Array([0x50, 0x4b, 3, 4]), "a.docx"),
    null,
  );
  assert.equal(sniffSourceFormat(new Uint8Array(), "a.pdf"), null);
});

test("a PDF is used as it is, without Gotenberg", async () => {
  const pdf = await pdfWithPages(2);

  const prepared = await preparePdfSource(
    { body: pdf, contentType: "application/pdf", filename: "Offer.pdf" },
    { gotenberg: null },
  );

  assert.equal(prepared.body, pdf);
  assert.equal(prepared.converted, false);
  assert.equal(prepared.filename, "Offer.pdf");
  assert.equal(prepared.format, "pdf");
  assert.equal(prepared.originalFilename, "Offer.pdf");
  assert.equal(prepared.pageCount, 2);
  assert.equal(prepared.sizeBytes, pdf.length);
  assert.match(prepared.originalSha256, /^[0-9a-f]{64}$/);
});

test("Word without Gotenberg is refused with its own message", async () => {
  await assert.rejects(
    preparePdfSource({ body: DOCX, filename: "NDA.docx" }, { gotenberg: null }),
    isCode("conversion_unavailable"),
  );
});

test("a Word document is converted and the result validated", async () => {
  const pdf = await pdfWithPages(3);
  const calls: { filename: string; url: string }[] = [];

  const prepared = await preparePdfSource(
    {
      body: DOCX,
      contentType:
        "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
      filename: "NDA v2.docx",
    },
    {
      async convert(file, config) {
        calls.push({ filename: file.filename, url: config.url });
        return pdf;
      },
      gotenberg: GOTENBERG,
    },
  );

  assert.deepEqual(calls, [
    { filename: "NDA v2.docx", url: "http://gotenberg.test" },
  ]);
  assert.equal(prepared.body, pdf);
  assert.equal(prepared.converted, true);
  assert.equal(prepared.filename, "NDA v2.pdf");
  assert.equal(prepared.format, "docx");
  assert.equal(prepared.originalFilename, "NDA v2.docx");
  assert.equal(prepared.pageCount, 3);
});

test("converted output that isn't a valid PDF is refused", async () => {
  await assert.rejects(
    preparePdfSource(
      { body: RTF, filename: "memo.rtf" },
      {
        async convert() {
          return new TextEncoder().encode("%PDF-1.7 broken");
        },
        gotenberg: GOTENBERG,
      },
    ),
    isCode("unreadable_pdf"),
  );
});

test("Gotenberg failures map to import errors", async () => {
  const expectations: [GotenbergError["kind"], DocumentImportError["code"]][] =
    [
      ["rejected", "conversion_failed"],
      ["timeout", "conversion_failed"],
      ["unavailable", "conversion_failed"],
      ["too_large", "too_large"],
    ];

  for (const [kind, code] of expectations) {
    await assert.rejects(
      preparePdfSource(
        { body: DOC, filename: "old.doc" },
        {
          async convert() {
            throw new GotenbergError(kind, "stub");
          },
          gotenberg: GOTENBERG,
        },
      ),
      isCode(code),
      kind,
    );
  }
});

test("mismatched, unknown and oversized files are refused before converting", async () => {
  const deps = {
    async convert(): Promise<Uint8Array> {
      throw new Error("must not convert");
    },
    gotenberg: GOTENBERG,
  };

  await assert.rejects(
    preparePdfSource({ body: DOCM, filename: "macros.docm" }, deps),
    isCode("unsupported_type"),
  );
  await assert.rejects(
    preparePdfSource({ body: DOCM, filename: "renamed.docx" }, deps),
    isCode("unsupported_type"),
  );
  await assert.rejects(
    preparePdfSource({ body: DOCX, filename: "fake.pdf" }, deps),
    isCode("invalid_type"),
  );
  await assert.rejects(
    preparePdfSource(
      { body: DOCX, contentType: "text/html", filename: "NDA.docx" },
      deps,
    ),
    isCode("unsupported_type"),
  );
  await assert.rejects(
    preparePdfSource(
      { body: new Uint8Array(MAX_UPLOAD_SIZE_BYTES + 1), filename: "big.docx" },
      deps,
    ),
    isCode("too_large"),
  );
  await assert.rejects(
    preparePdfSource({ body: RTF, filename: "notes.txt" }, { gotenberg: null }),
    isCode("invalid_type"),
  );
});
