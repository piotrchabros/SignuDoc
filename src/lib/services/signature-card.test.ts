import assert from "node:assert/strict";
import test from "node:test";
import { crc32, deflateSync } from "node:zlib";

import { PDFDocument } from "pdf-lib";

import { HOSTED_BRANDING, type Branding } from "../branding.ts";
import type { AuditEventRecord, EnvelopeRecord } from "../schemas/envelope.ts";
import type { FieldRecord } from "../schemas/field.ts";
import type { SignerRecord } from "../schemas/signer.ts";
import { embedTextFaces } from "./pdf-fonts.ts";
import {
  appendSignatureCardPages,
  buildSignatureCardData,
  layoutSignatureCard,
  renderSignatureCardPdf,
  signatureCardFontText,
  type SignatureCardData,
  type SignatureCardSigner,
} from "./signature-card.ts";
import type { StorageService } from "./storage.ts";

const POLISH_NAME = "Zażółć Gęślą Jaźń";
const ENVELOPE_ID = "3f2b8c1e-7a4d-4e9b-9c51-0d6e2f8a1b47";
const SHA256 =
  "9f86d081884c7d659a2feaa0c55ad015a3bf4f1b2b0b822cd15d6c15b0f00a08";
const NOW = 1_800_000_000;

async function extractPages(pdfBytes: Uint8Array): Promise<string[]> {
  const pdfjs = await import("pdfjs-dist/legacy/build/pdf.mjs");
  const document = await pdfjs.getDocument({
    data: new Uint8Array(pdfBytes),
    useSystemFonts: false,
    verbosity: 0,
  }).promise;
  const pages: string[] = [];

  for (let pageNumber = 1; pageNumber <= document.numPages; pageNumber += 1) {
    const page = await document.getPage(pageNumber);
    const content = await page.getTextContent();

    pages.push(
      content.items.map((item: { str?: string }) => item.str ?? "").join(" "),
    );
  }

  await document.destroy();

  return pages;
}

/** A small RGBA PNG with a diagonal stroke, standing in for a drawn signature. */
function makePng(width = 40, height = 12): Uint8Array {
  const row = width * 4 + 1;
  const raw = Buffer.alloc(row * height);

  for (let y = 0; y < height; y += 1) {
    for (let x = 0; x < width; x += 1) {
      const offset = y * row + 1 + x * 4;

      raw[offset + 3] = Math.abs(x / 3 - y) < 1 ? 255 : 0;
    }
  }

  const chunk = (type: string, data: Buffer) => {
    const length = Buffer.alloc(4);
    const body = Buffer.concat([Buffer.from(type, "ascii"), data]);
    const checksum = Buffer.alloc(4);

    length.writeUInt32BE(data.length);
    checksum.writeUInt32BE(crc32(body));

    return Buffer.concat([length, body, checksum]);
  };
  const header = Buffer.alloc(13);

  header.writeUInt32BE(width, 0);
  header.writeUInt32BE(height, 4);
  header[8] = 8;
  header[9] = 6;

  return new Uint8Array(
    Buffer.concat([
      Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]),
      chunk("IHDR", header),
      chunk("IDAT", deflateSync(raw)),
      chunk("IEND", Buffer.alloc(0)),
    ]),
  );
}

const png = makePng();
const storageService = {
  getObject: async () => ({
    body: png,
    contentLength: png.byteLength,
    contentType: "image/png",
  }),
} as unknown as StorageService;
const saveUnsealed = (pdfDocument: PDFDocument) => pdfDocument.save();

function makeSigner(
  order: number,
  overrides: Partial<SignatureCardSigner> = {},
): SignatureCardSigner {
  return {
    action: "signed",
    actedAt: NOW - 1000 + order,
    authMethods: ["email_link"],
    email: `signer${order}@example.com`,
    ipAddress: "203.0.113.7",
    kind: "person",
    name: `Signer ${order}`,
    order,
    organizationName: null,
    organizationRole: null,
    role: "signer",
    signature: { kind: "typed", text: `Signer ${order}` },
    step: order,
    userAgentSummary: "Chrome 131 · Windows",
    ...overrides,
  };
}

function makeCardData(
  overrides: Partial<SignatureCardData> = {},
): SignatureCardData {
  return {
    brandColor: "#1a73e8",
    completedAt: NOW,
    documentTitle: "Umowa o dzieło – Łódź",
    envelopeId: ENVELOPE_ID,
    language: "pl",
    logo: null,
    originalSha256: SHA256,
    productName: "SignuDoc",
    sender: {
      email: "sender@example.com",
      name: "Piotr Nowak",
      organization: "Kancelaria Nowak",
    },
    sentAt: NOW - 5000,
    signers: [
      makeSigner(1, {
        kind: "representative",
        name: POLISH_NAME,
        organizationName: "Łódzkie Zakłady sp. z o.o.",
        organizationRole: "Prezes zarządu",
        signature: { imageKey: "signature.png", kind: "image" },
      }),
      makeSigner(2),
    ],
    verifyUrl: "https://sign.example.com/verify",
    ...overrides,
  };
}

test("buildSignatureCardData orders by step, maps approvers and auth methods", () => {
  const envelope: EnvelopeRecord = {
    createdAt: NOW - 600,
    id: ENVELOPE_ID,
    pageCount: 1,
    sentAt: NOW - 500,
    signerLanguage: "pl",
    sourcePdfFilename: "umowa.pdf",
    sourcePdfHash: SHA256,
    sourcePdfKey: "source.pdf",
    sourcePdfSizeBytes: 100,
    status: "completed",
    title: "Umowa",
    updatedAt: NOW,
    userId: "user-1",
  };
  const base = { createdAt: NOW - 600, updatedAt: NOW };
  const signers: SignerRecord[] = [
    {
      ...base,
      email: "approver@example.com",
      id: "approver",
      name: "Approver",
      role: "approver",
      signedAt: NOW - 10,
      signingStep: 3,
      signOrder: 3,
      status: "signed",
    },
    {
      ...base,
      email: "second@example.com",
      id: "second",
      kind: "representative",
      name: "Second",
      organizationName: "Acme",
      organizationRole: "CEO",
      signedAt: NOW - 20,
      signingStep: 1,
      signOrder: 2,
      status: "signed",
    },
    {
      ...base,
      email: "first@example.com",
      id: "first",
      name: "First",
      signedAt: NOW - 30,
      signingStep: 1,
      signOrder: 1,
      status: "signed",
    },
    {
      ...base,
      email: "pending@example.com",
      id: "pending",
      name: "Pending",
      signOrder: 4,
      status: "notified",
    },
  ];
  const fieldBase = {
    createdAt: NOW - 600,
    height: 0.05,
    page: 1,
    required: true,
    type: "signature" as const,
    updatedAt: NOW,
    width: 0.3,
    x: 0.1,
  };
  const fields: FieldRecord[] = [
    {
      ...fieldBase,
      id: "f1",
      imageKey: "drawn.png",
      inputMethod: "drawn",
      signerId: "first",
      y: 0.5,
    },
    {
      ...fieldBase,
      id: "f2",
      inputMethod: "typed",
      signerId: "second",
      value: "Second Typed",
      y: 0.5,
    },
  ];
  const event = (
    id: string,
    type: "signed" | "approved",
    signerId: string,
    metadata: Record<string, unknown> = {},
  ): AuditEventRecord => ({
    actorType: "signer",
    createdAt: NOW - 40,
    envelopeId: ENVELOPE_ID,
    event: type,
    id,
    ipAddress: `198.51.100.${id.length}`,
    metadata: { signerId, ...metadata },
    userAgent:
      "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36",
  });
  const auditEvents: AuditEventRecord[] = [
    event("e1", "signed", "first", {
      authMethods: ["access_code", "email_code"],
    }),
    event("e22", "signed", "second", {
      embedded: { clientId: "x" },
      providerSignature: { level: "qualified", provider: "eID Easy" },
    }),
    event("e333", "approved", "approver", { authMethods: ["account"] }),
  ];
  const branding: Branding = {
    ...HOSTED_BRANDING,
    brandColor: "#123456",
    organizationName: "Org",
    productName: "Acme Sign",
  };

  const data = buildSignatureCardData({
    appUrl: "https://sign.example.com/",
    auditEvents,
    branding,
    completedAt: NOW,
    envelope,
    fields,
    logo: { bytes: png, contentType: "image/webp", version: "v" },
    sender: { email: "sender@example.com", name: null },
    signers,
  });

  assert.equal(data.language, "pl");
  assert.equal(data.verifyUrl, "https://sign.example.com/verify");
  assert.equal(data.logo, null);
  assert.deepEqual(data.sender, {
    email: "sender@example.com",
    name: "sender@example.com",
    organization: "Org",
  });
  assert.deepEqual(
    data.signers.map((signer) => [signer.order, signer.name, signer.step]),
    [
      [1, "First", 1],
      [2, "Second", 1],
      [3, "Approver", 3],
    ],
  );

  const [first, second, approver] = data.signers;

  assert.deepEqual(first?.authMethods, [
    "email_link",
    "access_code",
    "email_code",
  ]);
  assert.deepEqual(first?.signature, { imageKey: "drawn.png", kind: "image" });
  assert.equal(first?.ipAddress, "198.51.100.2");
  assert.equal(first?.userAgentSummary, "Chrome 131 · Windows");
  assert.equal(first?.kind, "person");

  assert.deepEqual(second?.authMethods, ["embedded", "provider"]);
  assert.deepEqual(second?.signature, { kind: "typed", text: "Second Typed" });
  assert.deepEqual(second?.providerSignature, {
    level: "qualified",
    providerName: "eID Easy",
  });
  assert.equal(second?.kind, "representative");
  assert.equal(second?.organizationName, "Acme");
  assert.equal(second?.organizationRole, "CEO");

  assert.equal(approver?.role, "approver");
  assert.equal(approver?.action, "approved");
  assert.equal(approver?.signature, null);
  assert.deepEqual(approver?.authMethods, ["email_link", "account"]);
  assert.equal(approver?.actedAt, NOW - 10);
});

test("renderSignatureCardPdf draws a Polish card with diacritics", async () => {
  const bytes = await renderSignatureCardPdf(makeCardData(), {
    seal: saveUnsealed,
    storageService,
  });
  const pdf = await PDFDocument.load(bytes);

  assert.ok(pdf.getPageCount() >= 1);

  const text = (await extractPages(bytes)).join("\n");

  assert.match(text, /Karta podpisów/);
  assert.ok(text.includes(POLISH_NAME), "the Polish name is drawn intact");
  assert.ok(text.includes(ENVELOPE_ID));
  assert.ok(text.includes(SHA256));
  assert.match(text, /Strona 1 z 1/);
  assert.match(text, /Przedstawiciel organizacji/);
  assert.match(text, /Łódzkie Zakłady sp\. z o\.o\./);
  assert.ok(!text.includes("�"), "no character fell back to the replacement");
});

test("renderSignatureCardPdf writes English when the language is English", async () => {
  const bytes = await renderSignatureCardPdf(makeCardData({ language: "en" }), {
    seal: saveUnsealed,
    storageService,
  });
  const text = (await extractPages(bytes)).join("\n");

  assert.match(text, /Signature card/);
  assert.match(text, /Page 1 of 1/);
});

test("appendSignatureCardPages adds the card after the existing pages", async () => {
  const pdf = await PDFDocument.create();

  pdf.addPage([612, 792]);
  pdf.addPage([612, 792]);

  const data = makeCardData();
  const faces = await embedTextFaces(pdf, signatureCardFontText(data), {
    bold: true,
    signature: true,
  });
  const { pagesAdded } = await appendSignatureCardPages(pdf, data, {
    faces,
    storageService,
  });

  assert.equal(pagesAdded, 1);
  assert.equal(pdf.getPageCount(), 3);

  const pages = await extractPages(await pdf.save());

  assert.match(pages[2] ?? "", /Karta podpisów/);
});

test("25 signers paginate with every block whole and numbered pages", async () => {
  const signers = Array.from({ length: 25 }, (_, index) =>
    makeSigner(index + 1),
  );
  const data = makeCardData({ language: "en", signers });
  const measure = (text: string, size: number) => text.length * size * 0.5;
  const layout = layoutSignatureCard(
    data,
    { height: 841.89, width: 595.28 },
    measure,
  );

  assert.ok(layout.length > 1);

  // Every block's frame lies inside the page's content area.
  for (const cardPage of layout) {
    for (const op of cardPage.ops) {
      if (op.kind === "rect") {
        assert.ok(op.y >= 60, "a block runs into the footer");
        assert.ok(op.y + op.height <= 841.89);
      }
    }
  }

  const bytes = await renderSignatureCardPdf(data, {
    seal: saveUnsealed,
    storageService,
  });
  const pages = await extractPages(bytes);
  const total = pages.length;

  assert.ok(total > 1);
  pages.forEach((pageText, index) => {
    assert.ok(
      pageText.includes(`Page ${index + 1} of ${total}`),
      `page ${index + 1} is numbered`,
    );
  });

  const all = pages.join("\n");

  for (const signer of signers) {
    assert.ok(all.includes(signer.email), `${signer.email} is listed`);
  }
});
