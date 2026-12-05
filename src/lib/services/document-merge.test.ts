import assert from "node:assert/strict";
import test from "node:test";

import { PDFDocument, PDFName, PDFNumber } from "pdf-lib";

import { MAX_PDF_PAGES } from "../types/domain.ts";
import { DocumentImportError } from "./document-import.ts";
import { mergePdfDocuments } from "./document-merge.ts";
import { getDisplayedPageGeometry } from "./pdf-page-geometry.ts";

async function createPdf(sizes: readonly [number, number][]) {
  const document = await PDFDocument.create();

  for (const size of sizes) {
    document.addPage(size);
  }

  return document.save();
}

async function pageSizes(bytes: Uint8Array) {
  const document = await PDFDocument.load(bytes);

  return document.getPages().map((page) => {
    const { height, width } = page.getSize();

    return [width, height];
  });
}

async function displayedGeometries(bytes: Uint8Array) {
  const document = await PDFDocument.load(bytes);

  return document.getPages().map((page) => getDisplayedPageGeometry(page));
}

test("mergePdfDocuments refuses an empty list", async () => {
  await assert.rejects(mergePdfDocuments([]));
});

test("mergePdfDocuments returns a single PDF byte for byte", async () => {
  const bytes = await createPdf([[300, 400]]);

  const merged = await mergePdfDocuments([bytes]);

  assert.equal(merged, bytes);
});

test("mergePdfDocuments keeps the files and their pages in order", async () => {
  const first = await createPdf([
    [100, 200],
    [110, 210],
  ]);
  const second = await createPdf([[300, 400]]);
  const third = await createPdf([
    [500, 600],
    [510, 610],
  ]);

  const merged = await mergePdfDocuments([first, second, third]);

  assert.deepEqual(await pageSizes(merged), [
    [100, 200],
    [110, 210],
    [300, 400],
    [500, 600],
    [510, 610],
  ]);
});

test("mergePdfDocuments refuses more pages than an envelope may have", async () => {
  const half = Math.floor(MAX_PDF_PAGES / 2) + 1;
  const sizes = Array.from(
    { length: half },
    () => [100, 100] as [number, number],
  );
  const part = await createPdf(sizes);

  await assert.rejects(
    mergePdfDocuments([part, part]),
    (error: unknown) =>
      error instanceof DocumentImportError && error.code === "too_many_pages",
  );
});

test("mergePdfDocuments keeps a CropBox and Rotate inherited from the page tree", async () => {
  const document = await PDFDocument.create();
  const context = document.context;

  document.addPage([600, 800]);
  document.addPage([600, 800]);

  // The boxes and the rotation are set once on the page tree and not on the
  // pages, which inherit them.
  const pageTree = document.catalog.Pages();

  pageTree.set(PDFName.of("MediaBox"), context.obj([0, 0, 600, 800]));
  pageTree.set(PDFName.of("CropBox"), context.obj([50, 100, 450, 700]));
  pageTree.set(PDFName.of("Rotate"), PDFNumber.of(90));

  for (const page of document.getPages()) {
    page.node.delete(PDFName.of("MediaBox"));
    page.node.delete(PDFName.of("CropBox"));
    page.node.delete(PDFName.of("Rotate"));
  }

  const inherited = await document.save();
  const plain = await createPdf([[200, 300]]);

  const sourceGeometries = [
    ...(await displayedGeometries(plain)),
    ...(await displayedGeometries(inherited)),
  ];

  assert.deepEqual(sourceGeometries[1], {
    heightPt: 400,
    toUserSpace: [0, 1, -1, 0, 450, 100],
    widthPt: 600,
  });

  const merged = await mergePdfDocuments([plain, inherited]);

  assert.deepEqual(await displayedGeometries(merged), sourceGeometries);
});
