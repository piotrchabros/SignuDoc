import { PDFDocument, type PDFImage, type PDFPage, rgb } from "pdf-lib";

import type { BrandLogo } from "../brand-logo.ts";
import { DEFAULT_BRAND_COLOR, normalizeBrandColor } from "../brand-color.ts";
import type { Branding } from "../branding.ts";
import { formatSignerDateTime } from "../i18n/format.ts";
import {
  parseSignerLanguage,
  SIGNER_LANGUAGE_LABELS,
  type SignerLanguage,
} from "../i18n/languages.ts";
import { signerMessages } from "../i18n/signer-messages/index.ts";
import type { AuditEventRecord, EnvelopeRecord } from "../schemas/envelope.ts";
import type { FieldRecord } from "../schemas/field.ts";
import type { SignerRecord } from "../schemas/signer.ts";
import { signingStepOf } from "../signing-steps.ts";
import { summarizeUserAgent } from "../user-agent-summary.ts";
import type { PdfSealer } from "./pdf-finalize.ts";
import {
  embedTextFaces,
  type PdfTextFaces,
  type TextFace,
} from "./pdf-fonts.ts";
import { embedRasterImage, getEmbeddedPng } from "./pdf-images.ts";
import type { StorageService } from "./storage.ts";

// The signature card ("Karta podpisów"): pages at the end of the signed PDF,
// or a PDF of its own for provider signatures, that list who signed or
// approved the document, when, from where and how they were identified,
// with each person's signature. Written in the signers' language; times are
// in UTC.
//
// Layout is a pure function from the card's data to drawing operations, so
// pagination can be tested without a PDF. Each person's block is kept whole
// on one page.

export type SignatureCardAuthMethod =
  | "email_link"
  | "access_code"
  | "email_code"
  | "sms"
  | "account"
  | "embedded"
  | "provider";

export type SignatureCardSigner = {
  order: number;
  step: number;
  role: "signer" | "approver";
  action: "signed" | "approved";
  name: string;
  email: string;
  kind: "person" | "representative";
  organizationName: string | null;
  organizationRole: string | null;
  actedAt: number;
  ipAddress: string | null;
  userAgentSummary: string | null;
  authMethods: SignatureCardAuthMethod[];
  signature:
    | { kind: "image"; imageKey: string }
    | { kind: "typed"; text: string }
    | null;
  providerSignature?: {
    level: "advanced" | "qualified";
    providerName: string;
  } | null;
};

export type SignatureCardData = {
  language: SignerLanguage;
  documentTitle: string;
  envelopeId: string;
  originalSha256: string;
  sender: { name: string; email: string; organization: string | null };
  sentAt: number;
  completedAt: number;
  signers: SignatureCardSigner[];
  productName: string;
  verifyUrl: string | null;
  brandColor: string | null;
  logo: { bytes: Uint8Array; contentType: "image/png" | "image/jpeg" } | null;
};

const AUTH_METHODS_FROM_METADATA: ReadonlySet<SignatureCardAuthMethod> =
  new Set(["access_code", "email_code", "account", "sms"]);

function readStringArray(value: unknown): string[] {
  return Array.isArray(value)
    ? value.filter((item): item is string => typeof item === "string")
    : [];
}

function readProviderSignature(
  event: AuditEventRecord | undefined,
  fallbackProvider: string | null,
): SignatureCardSigner["providerSignature"] {
  const value = event?.metadata?.providerSignature;

  if (!value || typeof value !== "object") {
    return null;
  }

  const signature = value as Record<string, unknown>;

  if (signature.level !== "advanced" && signature.level !== "qualified") {
    return null;
  }

  return {
    level: signature.level,
    providerName:
      typeof signature.provider === "string" && signature.provider.trim()
        ? signature.provider.trim()
        : (fallbackProvider ?? ""),
  };
}

function findSignature(
  signer: SignerRecord,
  fields: readonly FieldRecord[],
): SignatureCardSigner["signature"] {
  const signatureFields = fields
    .filter(
      (field) => field.signerId === signer.id && field.type === "signature",
    )
    .sort((a, b) => a.page - b.page || a.y - b.y || a.x - b.x);

  for (const field of signatureFields) {
    if (field.inputMethod === "drawn" && field.imageKey) {
      return { imageKey: field.imageKey, kind: "image" };
    }

    const text = field.value?.trim();

    if (text) {
      return { kind: "typed", text };
    }
  }

  return null;
}

/**
 * The card's contents for a completed envelope: everyone who signed or
 * approved, in signing order, with what the audit trail recorded for them.
 */
export function buildSignatureCardData(input: {
  envelope: EnvelopeRecord;
  signers: SignerRecord[];
  fields: FieldRecord[];
  auditEvents: AuditEventRecord[];
  sender: { name: string | null; email: string };
  branding: Branding;
  logo: BrandLogo | null;
  completedAt: number;
  appUrl: string | null;
}): SignatureCardData {
  const { envelope } = input;
  const signed = input.signers
    .filter((signer) => signer.status === "signed")
    .map((signer, index) => ({ index, signer }))
    .sort(
      (a, b) =>
        signingStepOf(a.signer) - signingStepOf(b.signer) ||
        (a.signer.signOrder ?? 0) - (b.signer.signOrder ?? 0) ||
        a.index - b.index,
    )
    .map(({ signer }) => signer);

  const signers = signed.map((signer, index): SignatureCardSigner => {
    const approver = signer.role === "approver";
    const event = input.auditEvents.findLast(
      (candidate) =>
        candidate.metadata?.signerId === signer.id &&
        candidate.event === (approver ? "approved" : "signed"),
    );
    const providerSignature = approver
      ? null
      : readProviderSignature(event, envelope.signatureProvider ?? null);
    const authMethods: SignatureCardAuthMethod[] = [
      event?.metadata?.embedded ? "embedded" : "email_link",
    ];

    for (const method of readStringArray(event?.metadata?.authMethods)) {
      const known = method as SignatureCardAuthMethod;

      if (
        AUTH_METHODS_FROM_METADATA.has(known) &&
        !authMethods.includes(known)
      ) {
        authMethods.push(known);
      }
    }

    if (providerSignature) {
      authMethods.push("provider");
    }

    const representative =
      signer.kind === "representative" && Boolean(signer.organizationName);

    return {
      action: approver ? "approved" : "signed",
      actedAt: signer.signedAt ?? event?.createdAt ?? input.completedAt,
      authMethods,
      email: signer.email,
      ipAddress: event?.ipAddress ?? null,
      kind: representative ? "representative" : "person",
      name: signer.name,
      order: index + 1,
      organizationName: representative
        ? (signer.organizationName ?? null)
        : null,
      organizationRole: representative
        ? (signer.organizationRole ?? null)
        : null,
      providerSignature,
      role: approver ? "approver" : "signer",
      signature: approver ? null : findSignature(signer, input.fields),
      step: signingStepOf(signer),
      userAgentSummary: summarizeUserAgent(event?.userAgent ?? null),
    };
  });

  const logo =
    input.logo &&
    (input.logo.contentType === "image/png" ||
      input.logo.contentType === "image/jpeg")
      ? { bytes: input.logo.bytes, contentType: input.logo.contentType }
      : null;
  const appUrl = input.appUrl?.trim().replace(/\/+$/, "");

  return {
    brandColor: input.branding.brandColor,
    completedAt: input.completedAt,
    documentTitle: envelope.title,
    envelopeId: envelope.id,
    language: parseSignerLanguage(envelope.signerLanguage),
    logo,
    originalSha256: envelope.sourcePdfHash,
    productName: input.branding.productName,
    sender: {
      email: input.sender.email,
      name: input.sender.name?.trim() || input.sender.email,
      organization: input.branding.organizationName,
    },
    sentAt: envelope.sentAt ?? envelope.createdAt,
    signers,
    verifyUrl: appUrl ? `${appUrl}/verify` : null,
  };
}

// ---------------------------------------------------------------------------
// Layout

export type CardFont = "regular" | "bold" | "signature";
export type CardColor =
  "text" | "muted" | "brand" | "border" | "panel" | "white";

/** Coordinates are PDF points from the bottom left; text `y` is the baseline. */
export type CardOp =
  | {
      kind: "text";
      text: string;
      x: number;
      y: number;
      size: number;
      font: CardFont;
      color: CardColor;
      /** Shrink the text to this width, and centre it in it. */
      fit?: { width: number };
    }
  | {
      kind: "rect";
      x: number;
      y: number;
      width: number;
      height: number;
      fill?: CardColor;
      border?: CardColor;
      borderWidth?: number;
    }
  | {
      kind: "line";
      x1: number;
      y1: number;
      x2: number;
      y2: number;
      color: CardColor;
      thickness: number;
    }
  | {
      kind: "image";
      source: { type: "logo" } | { type: "signature"; imageKey: string };
      x: number;
      y: number;
      width: number;
      height: number;
      align: "left" | "center";
    };

export type CardPageLayout = { ops: CardOp[] };

type Measure = (text: string, size: number, bold: boolean) => number;

const A4 = { height: 841.89, width: 595.28 } as const;
const MARGIN_X = 48;
const HEADER_TOP = 40;
const CONTENT_BOTTOM = 76;
const LINE = 1.28;
const SIGNATURE_BOX = { height: 72, width: 168 } as const;
const BLOCK_PADDING = 14;
const BLOCK_GAP = 12;
const ROW_GAP = 3;

/** Splits text into lines no wider than `width`, breaking long words. */
function wrap(
  text: string,
  size: number,
  bold: boolean,
  width: number,
  measure: Measure,
): string[] {
  const lines: string[] = [];
  let current = "";

  for (const word of text.split(/\s+/).filter(Boolean)) {
    const candidate = current ? `${current} ${word}` : word;

    if (measure(candidate, size, bold) <= width) {
      current = candidate;
      continue;
    }

    if (current) {
      lines.push(current);
      current = "";
    }

    if (measure(word, size, bold) <= width) {
      current = word;
      continue;
    }

    // A word wider than the line, such as a hash or a long address.
    for (const character of word) {
      if (current && measure(current + character, size, bold) > width) {
        lines.push(current);
        current = "";
      }

      current += character;
    }
  }

  if (current || lines.length === 0) {
    lines.push(current);
  }

  return lines;
}

type Row = { label: string; value: string };

type RowLayout = { height: number; label: string[]; value: string[] };

const ROW_LABEL_SIZE = 8;
const ROW_VALUE_SIZE = 9;

function layoutRows(
  rows: readonly Row[],
  labelWidth: number,
  valueWidth: number,
  measure: Measure,
): RowLayout[] {
  return rows.map((row) => {
    const label = wrap(
      row.label,
      ROW_LABEL_SIZE,
      false,
      labelWidth - 8,
      measure,
    );
    const value = wrap(row.value, ROW_VALUE_SIZE, false, valueWidth, measure);
    const height =
      Math.max(
        label.length * ROW_LABEL_SIZE * LINE,
        value.length * ROW_VALUE_SIZE * LINE,
      ) + ROW_GAP;

    return { height, label, value };
  });
}

function drawRows(
  ops: CardOp[],
  rows: readonly RowLayout[],
  x: number,
  top: number,
  labelWidth: number,
): number {
  let cursor = top;

  for (const row of rows) {
    row.label.forEach((line, index) => {
      ops.push({
        color: "muted",
        font: "regular",
        kind: "text",
        size: ROW_LABEL_SIZE,
        text: line,
        x,
        y: cursor - ROW_VALUE_SIZE - index * ROW_LABEL_SIZE * LINE,
      });
    });
    row.value.forEach((line, index) => {
      ops.push({
        color: "text",
        font: "regular",
        kind: "text",
        size: ROW_VALUE_SIZE,
        text: line,
        x: x + labelWidth,
        y: cursor - ROW_VALUE_SIZE - index * ROW_VALUE_SIZE * LINE,
      });
    });
    cursor -= row.height;
  }

  return top - cursor;
}

function rowsHeight(rows: readonly RowLayout[]): number {
  return rows.reduce((total, row) => total + row.height, 0);
}

function authLabel(
  method: SignatureCardAuthMethod,
  t: ReturnType<typeof signerMessages<"card">>,
): string {
  switch (method) {
    case "email_link":
      return t.authEmailLink;
    case "access_code":
      return t.authAccessCode;
    case "email_code":
      return t.authEmailCode;
    case "sms":
      return t.authSms;
    case "account":
      return t.authAccount;
    case "embedded":
      return t.authEmbedded;
    case "provider":
      return t.authProvider;
  }
}

function signerRows(
  signer: SignatureCardSigner,
  language: SignerLanguage,
): Row[] {
  const t = signerMessages("card", language);
  const rows: Row[] = [
    {
      label: t.action,
      value: t.actionInStep(
        signer.action === "approved" ? t.actionApproved : t.actionSigned,
        signer.step,
      ),
    },
    { label: t.actedAt, value: formatSignerDateTime(signer.actedAt, language) },
    { label: t.ipAddress, value: signer.ipAddress ?? t.notRecorded },
    { label: t.device, value: signer.userAgentSummary ?? t.notRecorded },
    {
      label: t.authentication,
      value: signer.authMethods
        .map((method) => authLabel(method, t))
        .join(", "),
    },
  ];

  if (signer.providerSignature) {
    const level =
      signer.providerSignature.level === "qualified"
        ? t.qualifiedSignature
        : t.advancedSignature;

    rows.push({
      label: t.signatureType,
      value: signer.providerSignature.providerName
        ? t.viaProvider(level, signer.providerSignature.providerName)
        : level,
    });
  }

  return rows;
}

/** "Private person", or "Organization representative · Acme · CEO". */
function kindLine(
  signer: SignatureCardSigner,
  language: SignerLanguage,
): string {
  const t = signerMessages("card", language);

  if (signer.kind !== "representative" || !signer.organizationName) {
    return t.kindPerson;
  }

  return [
    t.kindRepresentative,
    signer.organizationName,
    signer.organizationRole,
  ]
    .filter(Boolean)
    .join(" · ");
}

/** What goes in the signature box when there is no image or typed name. */
function signatureNote(signer: SignatureCardSigner, language: SignerLanguage) {
  const t = signerMessages("card", language);

  if (signer.providerSignature) return t.signatureInPdf;
  if (signer.action === "approved") return t.approvedWithoutSignature;

  return t.noSignature;
}

/**
 * Lays the card out on pages of the given size. Pure: everything it draws
 * is in the returned operations, measured with `measure`.
 */
export function layoutSignatureCard(
  data: SignatureCardData,
  page: { width: number; height: number },
  measure: Measure,
): CardPageLayout[] {
  const t = signerMessages("card", data.language);
  const left = MARGIN_X;
  const right = page.width - MARGIN_X;
  const contentWidth = right - left;
  const pages: CardPageLayout[] = [];
  let ops: CardOp[] = [];
  let cursor = 0;

  const startPage = () => {
    ops = [];
    pages.push({ ops });

    const top = page.height - HEADER_TOP;

    if (data.logo) {
      ops.push({
        align: "left",
        height: 24,
        kind: "image",
        source: { type: "logo" },
        width: 150,
        x: left,
        y: top - 24,
      });
    } else {
      ops.push({
        color: "brand",
        font: "bold",
        kind: "text",
        size: 13,
        text: data.productName,
        x: left,
        y: top - 17,
      });
    }

    const reference = `${t.envelopeId}: ${data.envelopeId}`;

    ops.push({
      color: "muted",
      font: "regular",
      kind: "text",
      size: 7.5,
      text: reference,
      x: right - measure(reference, 7.5, false),
      y: top - 15,
    });
    ops.push({
      color: "brand",
      kind: "line",
      thickness: 1.5,
      x1: left,
      x2: right,
      y1: top - 34,
      y2: top - 34,
    });
    cursor = top - 34 - 24;
  };

  startPage();

  // Title and introduction.
  ops.push({
    color: "text",
    font: "bold",
    kind: "text",
    size: 22,
    text: t.title,
    x: left,
    y: cursor - 22,
  });
  cursor -= 22 + 12;

  for (const line of wrap(
    `${t.intro} ${t.timesInUtc}`,
    9.5,
    false,
    contentWidth,
    measure,
  )) {
    ops.push({
      color: "muted",
      font: "regular",
      kind: "text",
      size: 9.5,
      text: line,
      x: left,
      y: cursor - 9.5,
    });
    cursor -= 9.5 * LINE;
  }

  cursor -= 16;

  // The document panel.
  const panelPadding = 14;
  const panelLabelWidth = 150;
  const senderParts = [data.sender.name];

  if (data.sender.email !== data.sender.name) {
    senderParts.push(data.sender.email);
  }

  if (data.sender.organization) {
    senderParts.push(data.sender.organization);
  }

  const documentRows = layoutRows(
    [
      { label: t.documentTitle, value: data.documentTitle },
      { label: t.envelopeId, value: data.envelopeId },
      { label: t.originalSha256, value: data.originalSha256 },
      { label: t.sender, value: senderParts.join(" · ") },
      {
        label: t.sentAt,
        value: formatSignerDateTime(data.sentAt, data.language),
      },
      {
        label: t.completedAt,
        value: formatSignerDateTime(data.completedAt, data.language),
      },
      {
        label: t.language,
        value: SIGNER_LANGUAGE_LABELS[data.language].native,
      },
    ],
    panelLabelWidth,
    contentWidth - panelPadding * 2 - panelLabelWidth,
    measure,
  );
  const panelHeading = 10.5;
  const panelHeight =
    panelPadding +
    panelHeading * LINE +
    6 +
    rowsHeight(documentRows) +
    panelPadding -
    ROW_GAP;

  ops.push({
    border: "border",
    borderWidth: 0.75,
    fill: "panel",
    height: panelHeight,
    kind: "rect",
    width: contentWidth,
    x: left,
    y: cursor - panelHeight,
  });
  ops.push({
    color: "text",
    font: "bold",
    kind: "text",
    size: panelHeading,
    text: t.documentSection,
    x: left + panelPadding,
    y: cursor - panelPadding - panelHeading,
  });
  drawRows(
    ops,
    documentRows,
    left + panelPadding,
    cursor - panelPadding - panelHeading * LINE - 6,
    panelLabelWidth,
  );
  cursor -= panelHeight + 24;

  // One block per person.
  const signatureX = right - BLOCK_PADDING - SIGNATURE_BOX.width;
  const textX = left + BLOCK_PADDING + 6;
  const textWidth = signatureX - 18 - textX;
  const rowLabelWidth = 112;
  const badge = 18;
  const nameX = textX + badge + 8;
  const blocks = data.signers.map((signer) => {
    const nameLines = wrap(
      signer.name,
      11.5,
      true,
      textX + textWidth - nameX,
      measure,
    );
    const emailLines = wrap(
      signer.email,
      9,
      false,
      textX + textWidth - nameX,
      measure,
    );
    const kindLines = wrap(
      kindLine(signer, data.language),
      9,
      false,
      textX + textWidth - nameX,
      measure,
    );
    const rows = layoutRows(
      signerRows(signer, data.language),
      rowLabelWidth,
      textWidth - rowLabelWidth,
      measure,
    );
    const identityHeight = Math.max(
      badge,
      nameLines.length * 11.5 * LINE +
        (emailLines.length + kindLines.length) * 9 * LINE,
    );
    const leftHeight = identityHeight + 8 + rowsHeight(rows) - ROW_GAP;
    const rightHeight = 8 * LINE + 4 + SIGNATURE_BOX.height;
    const height = BLOCK_PADDING * 2 + Math.max(leftHeight, rightHeight);

    return {
      emailLines,
      height,
      identityHeight,
      kindLines,
      nameLines,
      rows,
      signer,
    };
  });

  const sectionHeading = 13;
  const sectionHeight = sectionHeading * LINE + 10;

  if (blocks[0] && cursor - sectionHeight - blocks[0].height < CONTENT_BOTTOM) {
    startPage();
  }

  ops.push({
    color: "text",
    font: "bold",
    kind: "text",
    size: sectionHeading,
    text: t.signersSection(data.signers.length),
    x: left,
    y: cursor - sectionHeading,
  });
  cursor -= sectionHeight;

  for (const block of blocks) {
    if (cursor - block.height < CONTENT_BOTTOM) {
      startPage();
    }

    const top = cursor;
    const bottom = top - block.height;
    const inner = top - BLOCK_PADDING;

    ops.push({
      border: "border",
      borderWidth: 0.75,
      height: block.height,
      kind: "rect",
      width: contentWidth,
      x: left,
      y: bottom,
    });
    ops.push({
      fill: "brand",
      height: block.height,
      kind: "rect",
      width: 3,
      x: left,
      y: bottom,
    });

    // Number, name and email.
    const number = String(block.signer.order);

    ops.push({
      fill: "brand",
      height: badge,
      kind: "rect",
      width: badge,
      x: textX,
      y: inner - badge,
    });
    ops.push({
      color: "white",
      font: "bold",
      kind: "text",
      size: 9,
      text: number,
      x: textX + (badge - measure(number, 9, true)) / 2,
      y: inner - badge + 5.8,
    });

    let lineY = inner;

    for (const line of block.nameLines) {
      ops.push({
        color: "text",
        font: "bold",
        kind: "text",
        size: 11.5,
        text: line,
        x: nameX,
        y: lineY - 11.5,
      });
      lineY -= 11.5 * LINE;
    }

    for (const line of block.emailLines) {
      ops.push({
        color: "muted",
        font: "regular",
        kind: "text",
        size: 9,
        text: line,
        x: nameX,
        y: lineY - 9,
      });
      lineY -= 9 * LINE;
    }

    for (const line of block.kindLines) {
      ops.push({
        color: "text",
        font: "regular",
        kind: "text",
        size: 9,
        text: line,
        x: nameX,
        y: lineY - 9,
      });
      lineY -= 9 * LINE;
    }

    drawRows(
      ops,
      block.rows,
      textX,
      inner - block.identityHeight - 8,
      rowLabelWidth,
    );

    // The signature, boxed.
    ops.push({
      color: "muted",
      font: "regular",
      kind: "text",
      size: 8,
      text: t.signature,
      x: signatureX,
      y: inner - 8,
    });

    const boxTop = inner - 8 * LINE - 4;
    const boxBottom = boxTop - SIGNATURE_BOX.height;

    ops.push({
      border: "border",
      borderWidth: 0.75,
      fill: "white",
      height: SIGNATURE_BOX.height,
      kind: "rect",
      width: SIGNATURE_BOX.width,
      x: signatureX,
      y: boxBottom,
    });

    const signature = block.signer.signature;

    if (signature?.kind === "image") {
      ops.push({
        align: "center",
        height: SIGNATURE_BOX.height - 12,
        kind: "image",
        source: { imageKey: signature.imageKey, type: "signature" },
        width: SIGNATURE_BOX.width - 12,
        x: signatureX + 6,
        y: boxBottom + 6,
      });
    } else if (signature?.kind === "typed") {
      ops.push({
        color: "text",
        fit: { width: SIGNATURE_BOX.width - 16 },
        font: "signature",
        kind: "text",
        size: 26,
        text: signature.text,
        x: signatureX + 8,
        y: boxBottom + SIGNATURE_BOX.height / 2 - 8,
      });
    } else {
      const note = wrap(
        signatureNote(block.signer, data.language),
        8,
        false,
        SIGNATURE_BOX.width - 16,
        measure,
      );
      let noteY =
        boxBottom +
        SIGNATURE_BOX.height / 2 +
        ((note.length - 1) * 8 * LINE) / 2 -
        3;

      for (const line of note) {
        ops.push({
          color: "muted",
          font: "regular",
          kind: "text",
          size: 8,
          text: line,
          x: signatureX + (SIGNATURE_BOX.width - measure(line, 8, false)) / 2,
          y: noteY,
        });
        noteY -= 8 * LINE;
      }
    }

    cursor = bottom - BLOCK_GAP;
  }

  // Footers, now that the page count is known.
  pages.forEach((cardPage, index) => {
    const pageLabel = t.page(index + 1, pages.length);

    cardPage.ops.push(
      {
        color: "border",
        kind: "line",
        thickness: 0.75,
        x1: left,
        x2: right,
        y1: 56,
        y2: 56,
      },
      {
        color: "muted",
        font: "regular",
        kind: "text",
        size: 7.5,
        text: t.sealedBy(data.productName),
        x: left,
        y: 43,
      },
      {
        color: "text",
        font: "regular",
        kind: "text",
        size: 8,
        text: pageLabel,
        x: right - measure(pageLabel, 8, false),
        y: 43,
      },
    );

    if (data.verifyUrl) {
      cardPage.ops.push({
        color: "muted",
        font: "regular",
        kind: "text",
        size: 7.5,
        text: t.verifyAt(data.verifyUrl),
        x: left,
        y: 33,
      });
    }
  });

  return pages;
}

/**
 * Every string the card can draw, for embedTextFaces. Built by laying the
 * card out with a rough measure, so it cannot drift from what is drawn;
 * digits are added for page numbers, which depend on the real measure.
 */
export function signatureCardFontText(data: SignatureCardData): string[] {
  // The product name is drawn in place of a logo that cannot be embedded.
  const texts = new Set<string>(["0123456789", data.productName]);
  const rough: Measure = (text, size) => text.length * size * 0.5;

  for (const cardPage of layoutSignatureCard(data, A4, rough)) {
    for (const op of cardPage.ops) {
      if (op.kind === "text") {
        texts.add(op.text);
      }
    }
  }

  return [...texts];
}

// ---------------------------------------------------------------------------
// Drawing

function hexToRgb(hex: string) {
  const value = Number.parseInt(hex.slice(1), 16);

  return rgb(
    ((value >> 16) & 255) / 255,
    ((value >> 8) & 255) / 255,
    (value & 255) / 255,
  );
}

function cardPalette(brandColor: string | null) {
  return {
    border: rgb(0.84, 0.86, 0.89),
    brand: hexToRgb(normalizeBrandColor(brandColor) ?? DEFAULT_BRAND_COLOR),
    muted: rgb(0.4, 0.43, 0.48),
    panel: rgb(0.965, 0.969, 0.976),
    text: rgb(0.11, 0.12, 0.15),
    white: rgb(1, 1, 1),
  } satisfies Record<CardColor, ReturnType<typeof rgb>>;
}

/** The size of the card's pages: the document's own when it is upright, else A4. */
function cardPageSize(pdf: PDFDocument): { width: number; height: number } {
  const first = pdf.getPageCount() > 0 ? pdf.getPage(0) : null;

  if (first && first.getHeight() >= first.getWidth()) {
    return { height: first.getHeight(), width: first.getWidth() };
  }

  return A4;
}

function drawImageInBox(
  page: PDFPage,
  image: PDFImage,
  op: Extract<CardOp, { kind: "image" }>,
) {
  const scaled = image.scaleToFit(op.width, op.height);
  const x = op.align === "center" ? op.x + (op.width - scaled.width) / 2 : op.x;

  page.drawImage(image, {
    height: scaled.height,
    width: scaled.width,
    x,
    y: op.y + (op.height - scaled.height) / 2,
  });
}

/**
 * Appends the card's pages to `pdf`. `faces` must have been embedded with
 * signatureCardFontText(data), with the bold face, and with the signature
 * face when any signature is typed.
 */
export async function appendSignatureCardPages(
  pdf: PDFDocument,
  data: SignatureCardData,
  deps: {
    faces: PdfTextFaces;
    storageService: StorageService;
    imageCache?: Map<string, PDFImage>;
  },
): Promise<{ pagesAdded: number }> {
  const imageCache = deps.imageCache ?? new Map<string, PDFImage>();
  let logo: PDFImage | null = null;

  if (data.logo) {
    try {
      logo = await embedRasterImage(pdf, data.logo);
    } catch (error) {
      console.error(
        "The logo could not be drawn on the signature card:",
        error,
      );
    }
  }

  const cardData = logo ? data : { ...data, logo: null };
  const faceFor = (font: CardFont): TextFace => deps.faces[font];
  const size = cardPageSize(pdf);
  const layout = layoutSignatureCard(cardData, size, (text, textSize, bold) =>
    faceFor(bold ? "bold" : "regular").widthOfTextAtSize(text, textSize),
  );
  const palette = cardPalette(data.brandColor);

  for (const cardPage of layout) {
    const page = pdf.addPage([size.width, size.height]);

    for (const op of cardPage.ops) {
      switch (op.kind) {
        case "rect":
          page.drawRectangle({
            borderColor: op.border ? palette[op.border] : undefined,
            borderWidth: op.border ? (op.borderWidth ?? 0.75) : 0,
            color: op.fill ? palette[op.fill] : undefined,
            height: op.height,
            width: op.width,
            x: op.x,
            y: op.y,
          });
          break;
        case "line":
          page.drawLine({
            color: palette[op.color],
            end: { x: op.x2, y: op.y2 },
            start: { x: op.x1, y: op.y1 },
            thickness: op.thickness,
          });
          break;
        case "image": {
          const image =
            op.source.type === "logo"
              ? logo
              : await getEmbeddedPng(
                  op.source.imageKey,
                  imageCache,
                  pdf,
                  deps.storageService,
                );

          if (image) {
            drawImageInBox(page, image, op);
          }
          break;
        }
        case "text": {
          const face = faceFor(op.font);
          let textSize = op.size;
          let x = op.x;

          if (op.fit) {
            while (
              textSize > 8 &&
              face.widthOfTextAtSize(op.text, textSize) > op.fit.width
            ) {
              textSize -= 1;
            }

            x += Math.max(
              0,
              (op.fit.width - face.widthOfTextAtSize(op.text, textSize)) / 2,
            );
          }

          face.drawText(page, op.text, {
            color: palette[op.color],
            size: textSize,
            x,
            y: op.y,
          });
          break;
        }
      }
    }
  }

  return { pagesAdded: layout.length };
}

/** The card as a PDF of its own, sealed: for provider-signed envelopes. */
export async function renderSignatureCardPdf(
  data: SignatureCardData,
  deps: { seal: PdfSealer; storageService: StorageService },
): Promise<Uint8Array> {
  const pdf = await PDFDocument.create();
  const faces = await embedTextFaces(pdf, signatureCardFontText(data), {
    bold: true,
    signature: data.signers.some(
      (signer) => signer.signature?.kind === "typed",
    ),
  });

  await appendSignatureCardPages(pdf, data, {
    faces,
    storageService: deps.storageService,
  });
  pdf.setTitle(
    `${signerMessages("card", data.language).title}: ${data.documentTitle}`,
  );
  pdf.setLanguage(data.language);
  pdf.setProducer("SignuDoc");

  return deps.seal(pdf, "certificate");
}
