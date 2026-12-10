import { z } from "zod";

import {
  MAX_SOURCE_FILES_PER_ENVELOPE,
  sourceDocumentFormats,
  sourceFileOrigins,
} from "../types/domain.ts";
import { SIGNER_LANGUAGES } from "../types/domain.ts";
import { envelopeTitleSchema } from "./common.ts";

/**
 * One file the app has checked and put in the sender's pending folder,
 * ready to become part of a draft. filename and format are those of the
 * file as the sender chose it, before any conversion to PDF.
 */
export const stagedSourceFileSchema = z.object({
  uploadKey: z.string(),
  filename: z.string(),
  format: z.enum(sourceDocumentFormats),
  origin: z.enum(sourceFileOrigins),
  pageCount: z.number().int().positive(),
  sizeBytes: z.number().int().nonnegative(),
});

export type StagedSourceFile = z.infer<typeof stagedSourceFileSchema>;

/** A draft made from files already in the sender's pending folder, in order. */
export const createEnvelopeFromFilesSchema = z.object({
  title: envelopeTitleSchema,
  files: z
    .array(
      z.object({
        uploadKey: z.string().min(1).max(512),
        filename: z.string().trim().min(1).max(255),
        origin: z.enum(sourceFileOrigins).optional(),
      }),
    )
    .min(1)
    .max(MAX_SOURCE_FILES_PER_ENVELOPE),
  signerLanguage: z.enum(SIGNER_LANGUAGES).optional(),
  signatureCard: z.boolean().optional(),
});
