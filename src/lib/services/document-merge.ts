import { PDFDocument } from "pdf-lib";

import { MAX_PDF_PAGES } from "../types/domain.ts";
import { DocumentImportError } from "./document-import.ts";

// Joins the PDFs a sender picked into the one document an envelope signs,
// their pages in the order given.
//
// One file is returned as it came, byte for byte, so a single upload keeps
// everything it had. Two or more are copied page by page into a new
// document. pdf-lib's copyPages sets the MediaBox, CropBox, Rotate and
// Resources a page inherits from its page tree on the copy itself, so each
// page is shown as it was. What lives at the document level, such as form
// fields, outlines and named destinations, is not carried over.
export async function mergePdfDocuments(
  parts: readonly Uint8Array[],
): Promise<Uint8Array> {
  if (parts.length === 0) {
    throw new Error("There are no PDFs to merge.");
  }

  if (parts.length === 1) {
    return parts[0];
  }

  const sources = await Promise.all(
    parts.map((part) => PDFDocument.load(part, { updateMetadata: false })),
  );
  const pageCount = sources.reduce(
    (total, source) => total + source.getPageCount(),
    0,
  );

  // Checked before any page is copied, so an oversized set costs no work.
  if (pageCount > MAX_PDF_PAGES) {
    throw new DocumentImportError("too_many_pages");
  }

  const merged = await PDFDocument.create();

  for (const source of sources) {
    const pages = await merged.copyPages(source, source.getPageIndices());

    for (const page of pages) {
      merged.addPage(page);
    }
  }

  return merged.save();
}
