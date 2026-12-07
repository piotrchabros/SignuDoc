import type { PDFDocument, PDFImage } from "pdf-lib";

import type { StorageService } from "./storage.ts";

/**
 * A stored PNG (a drawn signature), embedded once per document: the same
 * key drawn again reuses the image already embedded.
 */
export async function getEmbeddedPng(
  imageKey: string,
  imageCache: Map<string, PDFImage>,
  pdfDocument: PDFDocument,
  storageService: StorageService,
): Promise<PDFImage> {
  const cachedImage = imageCache.get(imageKey);

  if (cachedImage) {
    return cachedImage;
  }

  const imageObject = await storageService.getObject(imageKey);
  const embeddedImage = await pdfDocument.embedPng(imageObject.body);

  imageCache.set(imageKey, embeddedImage);

  return embeddedImage;
}

/** Embeds a PNG or JPEG held in memory, such as the install's logo. */
export function embedRasterImage(
  pdfDocument: PDFDocument,
  image: { bytes: Uint8Array; contentType: "image/png" | "image/jpeg" },
): Promise<PDFImage> {
  return image.contentType === "image/png"
    ? pdfDocument.embedPng(image.bytes)
    : pdfDocument.embedJpg(image.bytes);
}
