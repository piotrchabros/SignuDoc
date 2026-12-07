"use client";

import { CloudDownloadIcon, UploadIcon } from "lucide-react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import {
  startTransition,
  useEffect,
  useRef,
  useState,
  type ChangeEvent,
  type DragEvent,
  type KeyboardEvent,
  type ReactNode,
} from "react";

import {
  SourceFileList,
  type SourceFileItem,
} from "@/components/envelopes/source-file-list";
import { FieldShell, ShellButton } from "@/components/shared/form-shell";
import { PageHeader } from "@/components/shared/page-header";
import { StepIndicator } from "@/components/shared/step-indicator";
import { Button } from "@/components/ui/button";
import { cn } from "@/lib/cn";
import type { UploadCapabilities } from "@/lib/document-integrations";
import { cacheDraftPdfBlob } from "@/lib/draft-pdf-cache";
import {
  driveMimeTypesFor,
  pickDriveFiles,
  requestDriveAccessToken,
  type PickedDriveFile,
} from "@/lib/google-drive-picker";
import {
  renderPdfThumbnail,
  uploadEnvelopeThumbnail,
} from "@/lib/pdf-thumbnail";
import { describePdfPreviewFailure } from "@/lib/pdf-preview-error";
import { assertPdfPreviewRenderable } from "@/lib/pdfjs-client";
import {
  DEFAULT_SIGNER_LANGUAGE,
  parseSignerLanguage,
  SIGNER_LANGUAGE_LABELS,
  SIGNER_LANGUAGES,
  type SignerLanguage,
} from "@/lib/i18n/languages";
import { type CreateEnvelopeResponse } from "@/lib/schemas/envelope";
import type { StagedSourceFile } from "@/lib/schemas/upload";
import type { SourceDocumentFormat } from "@/lib/types/domain";

const envelopeSteps = ["Upload", "Signers", "Place fields", "Review"];
// envelopeTitleSchema's limit.
const MAX_TITLE_LENGTH = 160;
const GENERIC_ERROR_MESSAGE = "Something went wrong. Please try again.";
// What requestDriveAccessToken rejects with when the person closes Google's
// sign-in window: they changed their mind, so nothing is shown.
const DRIVE_POPUP_CLOSED_MESSAGE = "The Google sign-in window was closed.";

// The same as SOURCE_CONTENT_TYPES and extensionFor in
// src/lib/services/source-document.ts, which is server code. A direct
// upload must be labelled with the first type there, and its key must end
// in the extension, or Blob and the app refuse it.
const formatUploadDetails: Record<
  SourceDocumentFormat,
  { contentType: string; extension: string }
> = {
  doc: { contentType: "application/msword", extension: ".doc" },
  docx: {
    contentType:
      "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
    extension: ".docx",
  },
  odt: {
    contentType: "application/vnd.oasis.opendocument.text",
    extension: ".odt",
  },
  pdf: { contentType: "application/pdf", extension: ".pdf" },
  rtf: { contentType: "application/rtf", extension: ".rtf" },
};

const knownTitleSuggestions: Record<string, string> = {
  "nda-clientbravo-2026.pdf": "NDA - Client Bravo",
  "nda-client-bravo-2026.pdf": "NDA - Client Bravo",
  "vendor-agreement-two-signer.pdf": "Vendor agreement - two signer flow",
};

/** A chosen file, with what this page needs to upload it and use it. */
type ShellSourceItem = SourceFileItem & {
  /** Bumped on each retry, so an older upload's answer is ignored. */
  attempt: number;
  driveFileId: string | null;
  file: File | null;
  uploadKey: string | null;
};

type StageResult =
  | {
      error: null;
      staged: Pick<
        StagedSourceFile,
        "filename" | "format" | "sizeBytes" | "uploadKey"
      > & { pageCount: number | null };
    }
  | { error: string; staged: null };

function makeTitleSuggestion(fileName: string) {
  return fileName
    .replace(/\.(pdf|docx?|odt|rtf)$/i, "")
    .replace(/([a-z])([A-Z])/g, "$1 $2")
    .replace(/[_-]+/g, " ")
    .replace(/\s+/g, " ")
    .trim();
}

function getTitleSuggestion(fileName: string): string {
  const normalizedName = fileName.toLowerCase();
  const knownTitleSuggestion = knownTitleSuggestions[normalizedName];

  if (knownTitleSuggestion) {
    return knownTitleSuggestion;
  }

  return makeTitleSuggestion(fileName);
}

// The same rule as formatFromFilename in source-document.ts.
function formatFromFilename(fileName: string): SourceDocumentFormat | null {
  const extension = /\.([a-z0-9]+)$/i.exec(fileName.trim())?.[1]?.toLowerCase();

  switch (extension) {
    case "doc":
    case "docx":
    case "odt":
    case "pdf":
    case "rtf":
      return extension;
    default:
      return null;
  }
}

function acceptsWord(acceptedFormats: SourceDocumentFormat[]) {
  return acceptedFormats.some((format) => format !== "pdf");
}

function formatLimit(bytes: number) {
  return `${Math.round(bytes / (1024 * 1024))} MB`;
}

async function parseResponse<T>(
  response: Response,
): Promise<{ data: T | null; error: string | null }> {
  const payload = (await response.json().catch(() => null)) as
    { error?: string } | T | null;

  if (!response.ok) {
    return {
      data: null,
      error:
        payload && typeof payload === "object" && "error" in payload
          ? (payload.error ?? GENERIC_ERROR_MESSAGE)
          : GENERIC_ERROR_MESSAGE,
    };
  }

  return {
    data: payload as T,
    error: null,
  };
}

async function stageThroughApp(
  request: Promise<Response>,
): Promise<StageResult> {
  const { data, error } = await parseResponse<StagedSourceFile>(await request);

  if (!data || error) {
    return { error: error ?? GENERIC_ERROR_MESSAGE, staged: null };
  }

  return { error: null, staged: data };
}

// On Vercel Blob the file goes straight to storage with a signed URL from
// /api/uploads, and the app checks it (and converts it) when the draft is
// made. The Blob SDK is loaded only when used.
async function stageDirectUpload(input: {
  file: File;
  format: SourceDocumentFormat;
  uploadPrefix: string;
}): Promise<StageResult> {
  const { uploadPresigned } = await import("@vercel/blob/client");
  const { contentType, extension } = formatUploadDetails[input.format];
  const uploadKey = `${input.uploadPrefix}${crypto.randomUUID()}${extension}`;

  await uploadPresigned(uploadKey, input.file, {
    access: "private",
    contentType,
    handleUploadUrl: "/api/uploads",
  });

  return {
    error: null,
    staged: {
      filename: input.file.name,
      format: input.format,
      pageCount: null,
      sizeBytes: input.file.size,
      uploadKey,
    },
  };
}

function stageDeviceFile(
  file: File,
  format: SourceDocumentFormat,
  directUploadPrefix: string | null,
): Promise<StageResult> {
  if (directUploadPrefix) {
    return stageDirectUpload({
      file,
      format,
      uploadPrefix: directUploadPrefix,
    });
  }

  const formData = new FormData();

  formData.append("file", file);

  return stageThroughApp(
    fetch("/api/uploads/files", { body: formData, method: "POST" }),
  );
}

function stageDriveFile(
  fileId: string,
  accessToken: string,
): Promise<StageResult> {
  return stageThroughApp(
    fetch("/api/uploads/google-drive", {
      body: JSON.stringify({ accessToken, fileId }),
      headers: { "content-type": "application/json" },
      method: "POST",
    }),
  );
}

function moveItem<T extends { id: string }>(
  items: T[],
  id: string,
  offset: -1 | 1,
): T[] {
  const index = items.findIndex((item) => item.id === id);
  const target = index + offset;

  if (index < 0 || target < 0 || target >= items.length) {
    return items;
  }

  const next = [...items];
  [next[index], next[target]] = [next[target]!, next[index]!];

  return next;
}

function UploadShellLayout({
  canContinue,
  children,
  errorMessage,
  hint,
  isBusy,
  isDragActive,
  isSubmitting = false,
  onContinue,
  onDropzoneKeyDown,
  onOpenFilePicker,
  onTitleChange,
  title,
  titleError,
}: {
  canContinue: boolean;
  /** The chosen files and the Google Drive button, under the dropzone. */
  children: ReactNode;
  errorMessage: string | null;
  hint: string;
  isBusy: boolean;
  isDragActive: boolean;
  isSubmitting?: boolean;
  onContinue?: () => void;
  onDropzoneKeyDown: (event: KeyboardEvent<HTMLDivElement>) => void;
  onOpenFilePicker: () => void;
  onTitleChange: (event: ChangeEvent<HTMLInputElement>) => void;
  title: string;
  titleError?: string;
}) {
  const dropzoneClasses = isBusy
    ? "border-(--accent) bg-(--accent-softer)"
    : errorMessage
      ? "border-[rgba(180,35,24,0.4)] bg-(--danger-soft)"
      : isDragActive
        ? "border-(--accent) bg-(--accent-softer)"
        : "border-(--border-strong) bg-(--surface) hover:border-(--accent) hover:bg-(--accent-softer)";

  return (
    <div className="space-y-5">
      <PageHeader
        action={
          <Link className="btn-quiet min-h-11 px-4" href="/templates">
            Start from a template
          </Link>
        }
        description="Step 1 of 4 - Upload document"
        title="New envelope"
      />

      <StepIndicator current={1} steps={envelopeSteps} />

      <section
        className="panel p-5 sm:p-8"
        data-animate="enter"
        data-animate-delay="2"
      >
        <div className="space-y-6">
          <FieldShell
            error={titleError}
            label="Envelope title"
            onChange={onTitleChange}
            placeholder="e.g., NDA - Client Bravo"
            readOnly={false}
            value={title}
          />

          <div
            aria-busy={isBusy}
            aria-label="Document upload dropzone"
            className={cn(
              "cursor-pointer rounded-[1.25rem] border-2 border-dashed px-6 py-10 text-center transition sm:px-10 sm:py-12",
              dropzoneClasses,
            )}
            onClick={onOpenFilePicker}
            onKeyDown={onDropzoneKeyDown}
            role="button"
            tabIndex={0}
          >
            <div className="mx-auto flex max-w-xl flex-col items-center gap-4">
              {isBusy ? (
                <>
                  <div
                    aria-label="Upload progress"
                    className="h-2 w-full max-w-sm overflow-hidden rounded-full bg-white"
                    role="progressbar"
                  >
                    <div className="h-full w-2/3 animate-pulse rounded-full bg-(--accent)" />
                  </div>
                  <div className="space-y-1.5">
                    <p className="text-lg font-bold tracking-[-0.02em] text-(--fg)">
                      Creating the draft...
                    </p>
                    <p className="text-sm leading-6 text-(--secondary)">
                      Preparing the document before you continue to signer
                      setup.
                    </p>
                  </div>
                </>
              ) : (
                <>
                  <span className="inline-flex size-12 items-center justify-center rounded-2xl bg-(--accent-soft) text-(--accent)">
                    <UploadIcon
                      aria-hidden="true"
                      className="size-5"
                      strokeWidth={2.2}
                    />
                  </span>
                  <div className="space-y-1.5">
                    <p className="text-lg font-bold tracking-[-0.02em] text-(--fg)">
                      Drag and drop your documents here
                    </p>
                    <p className="text-sm text-(--secondary)">
                      or{" "}
                      <span className="font-bold text-(--accent-ink) underline decoration-[rgb(var(--accent-rgb)/0.35)] underline-offset-4">
                        click to browse
                      </span>
                    </p>
                  </div>
                  <p className="text-[0.8125rem] font-medium text-(--tertiary)">
                    {hint}
                  </p>
                </>
              )}
            </div>
          </div>

          {errorMessage ? (
            <div
              className="rounded-2xl bg-(--danger-soft) px-5 py-4"
              role="alert"
            >
              <p className="text-sm font-semibold text-(--danger)">
                {errorMessage}
              </p>
            </div>
          ) : null}

          {children}

          <div className="flex justify-end">
            <ShellButton
              disabled={!canContinue}
              loading={isSubmitting}
              onClick={onContinue}
            >
              Next -&gt;
            </ShellButton>
          </div>
        </div>
      </section>
    </div>
  );
}

type UploadShellProps = {
  /** What this install accepts and where files go, read on the server. */
  capabilities: UploadCapabilities;
};

export function UploadShell({ capabilities }: UploadShellProps) {
  const {
    acceptedFormats,
    directUploadPrefix,
    googleDrive,
    maxFileBytes,
    maxFiles,
  } = capabilities;
  const router = useRouter();
  // Null until the sender types one: until then the title follows the
  // first file's name.
  const [typedTitle, setTypedTitle] = useState<string | null>(null);
  const [items, setItems] = useState<ShellSourceItem[]>([]);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);
  const [isCreatingDraft, setIsCreatingDraft] = useState(false);
  const [isPickingFromDrive, setIsPickingFromDrive] = useState(false);
  const [isDragActive, setIsDragActive] = useState(false);
  const [signerLanguage, setSignerLanguage] = useState<SignerLanguage>(
    DEFAULT_SIGNER_LANGUAGE,
  );
  const [signatureCard, setSignatureCard] = useState(true);
  const [preview, setPreview] = useState<{
    itemId: string;
    url: string;
  } | null>(null);
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  // The list as last drawn, for code that runs after a wait (the Drive
  // picker) and must not count files from before it.
  const itemsRef = useRef<ShellSourceItem[]>([]);
  // The first page of the first file as a small picture: shown beside it
  // here, then saved as the envelope's dashboard thumbnail. Only for a PDF
  // from this device, which the browser can read.
  const thumbnailRef = useRef<{
    itemId: string;
    picture: Promise<Blob | null>;
  } | null>(null);

  const firstItem = items[0] ?? null;
  const thumbnailFile =
    firstItem?.origin === "device" && firstItem.format === "pdf"
      ? firstItem.file
      : null;
  const thumbnailItemId = thumbnailFile ? firstItem?.id : null;
  const title =
    typedTitle ?? (firstItem ? getTitleSuggestion(firstItem.filename) : "");
  const trimmedTitle = title.trim();
  const wordAccepted = acceptsWord(acceptedFormats);

  useEffect(() => {
    itemsRef.current = items;
  }, [items]);

  useEffect(() => {
    return () => {
      if (preview) {
        URL.revokeObjectURL(preview.url);
      }
    };
  }, [preview]);

  useEffect(() => {
    if (!thumbnailFile || !thumbnailItemId) {
      return;
    }

    if (thumbnailRef.current?.itemId !== thumbnailItemId) {
      thumbnailRef.current = {
        itemId: thumbnailItemId,
        picture: thumbnailFile
          .arrayBuffer()
          .then((buffer) => renderPdfThumbnail(new Uint8Array(buffer)))
          .catch(() => null),
      };
    }

    const { picture } = thumbnailRef.current;
    let current = true;

    void picture.then((blob) => {
      if (blob && current) {
        setPreview({ itemId: thumbnailItemId, url: URL.createObjectURL(blob) });
      }
    });

    return () => {
      current = false;
    };
  }, [thumbnailFile, thumbnailItemId]);

  function updateItem(
    id: string,
    attempt: number,
    patch: Partial<ShellSourceItem>,
  ) {
    // A file removed, or retried, while it was uploading keeps its slot
    // only if it is still the same attempt.
    setItems((current) =>
      current.map((item) =>
        item.id === id && item.attempt === attempt
          ? { ...item, ...patch }
          : item,
      ),
    );
  }

  async function runUpload(item: ShellSourceItem, driveAccessToken?: string) {
    let result: StageResult;

    try {
      if (item.origin === "google-drive" && item.driveFileId && googleDrive) {
        const token =
          driveAccessToken ??
          (await requestDriveAccessToken(googleDrive.clientId));

        result = await stageDriveFile(item.driveFileId, token);
      } else if (item.file && item.format) {
        result = await stageDeviceFile(
          item.file,
          item.format,
          directUploadPrefix,
        );
      } else {
        result = { error: GENERIC_ERROR_MESSAGE, staged: null };
      }
    } catch (error) {
      console.error("Failed to upload a source file.", error);
      result = {
        error:
          item.origin === "google-drive" && error instanceof Error
            ? error.message
            : "This file could not be uploaded. Please try again.",
        staged: null,
      };
    }

    if (result.staged) {
      updateItem(item.id, item.attempt, {
        error: null,
        filename: result.staged.filename,
        format: result.staged.format,
        pageCount: result.staged.pageCount,
        sizeBytes: result.staged.sizeBytes,
        status: "ready",
        uploadKey: result.staged.uploadKey,
      });
    } else {
      updateItem(item.id, item.attempt, {
        error: result.error,
        status: "error",
        uploadKey: null,
      });
    }
  }

  function addItems(newItems: ShellSourceItem[], driveAccessToken?: string) {
    if (newItems.length === 0) {
      return;
    }

    setItems((current) => [...current, ...newItems]);
    // A title cleared by hand follows the files again.
    setTypedTitle((current) => (current?.trim() === "" ? null : current));

    for (const item of newItems) {
      void runUpload(item, driveAccessToken);
    }
  }

  function tooManyFilesMessage() {
    return `An envelope can have up to ${maxFiles} files. Remove one to add another.`;
  }

  function handleDeviceFiles(files: File[]) {
    setIsDragActive(false);

    if (files.length === 0 || isCreatingDraft) {
      return;
    }

    const room = maxFiles - itemsRef.current.length;
    const accepted: ShellSourceItem[] = [];
    const problems: string[] = [];

    for (const file of files) {
      const format = formatFromFilename(file.name);
      const looksRight =
        format !== null &&
        acceptedFormats.includes(format) &&
        (format !== "pdf" ||
          file.type.length === 0 ||
          file.type === "application/pdf");

      if (!looksRight) {
        problems.push(
          wordAccepted
            ? `${file.name} is not a PDF or Word document.`
            : `${file.name} is not a PDF. Only PDF files are supported.`,
        );
        continue;
      }

      if (file.size > maxFileBytes) {
        problems.push(
          `${file.name} exceeds the ${formatLimit(maxFileBytes)} limit.`,
        );
        continue;
      }

      if (accepted.length >= room) {
        problems.push(tooManyFilesMessage());
        break;
      }

      accepted.push({
        attempt: 0,
        driveFileId: null,
        error: null,
        file,
        filename: file.name,
        format,
        id: crypto.randomUUID(),
        origin: "device",
        pageCount: null,
        sizeBytes: file.size,
        status: "uploading",
        uploadKey: null,
      });
    }

    setErrorMessage(problems.length > 0 ? problems.join(" ") : null);
    addItems(accepted);
  }

  function addDriveFiles(picked: PickedDriveFile[], accessToken: string) {
    const room = maxFiles - itemsRef.current.length;
    const accepted: ShellSourceItem[] = [];
    const problems: string[] = [];

    for (const file of picked) {
      if (file.sizeBytes != null && file.sizeBytes > maxFileBytes) {
        problems.push(
          `${file.name} exceeds the ${formatLimit(maxFileBytes)} limit.`,
        );
        continue;
      }

      if (accepted.length >= room) {
        problems.push(tooManyFilesMessage());
        break;
      }

      accepted.push({
        attempt: 0,
        driveFileId: file.id,
        error: null,
        file: null,
        filename: file.name,
        format: null,
        id: crypto.randomUUID(),
        origin: "google-drive",
        pageCount: null,
        sizeBytes: file.sizeBytes,
        status: "uploading",
        uploadKey: null,
      });
    }

    setErrorMessage(problems.length > 0 ? problems.join(" ") : null);
    addItems(accepted, accessToken);
  }

  async function handleImportFromDrive() {
    if (!googleDrive || isPickingFromDrive || isCreatingDraft) {
      return;
    }

    const room = maxFiles - itemsRef.current.length;

    if (room <= 0) {
      setErrorMessage(tooManyFilesMessage());
      return;
    }

    setIsPickingFromDrive(true);

    try {
      const token = await requestDriveAccessToken(googleDrive.clientId);
      const picked = await pickDriveFiles({
        apiKey: googleDrive.apiKey,
        appId: googleDrive.appId,
        maxFiles: room,
        mimeTypes: driveMimeTypesFor(acceptedFormats),
        token,
      });

      addDriveFiles(picked, token);
    } catch (error) {
      if (
        !(error instanceof Error) ||
        error.message !== DRIVE_POPUP_CLOSED_MESSAGE
      ) {
        console.error("Failed to open Google Drive.", error);
        setErrorMessage(
          error instanceof Error
            ? error.message
            : "Google Drive could not be opened. Please try again.",
        );
      }
    } finally {
      setIsPickingFromDrive(false);
    }
  }

  function handleInputChange(event: ChangeEvent<HTMLInputElement>) {
    handleDeviceFiles(Array.from(event.target.files ?? []));
    event.target.value = "";
  }

  function handleRemove(id: string) {
    setItems((current) => current.filter((item) => item.id !== id));
    setErrorMessage(null);
  }

  function handleMove(id: string, offset: -1 | 1) {
    setItems((current) => moveItem(current, id, offset));
  }

  function handleRetry(id: string) {
    const item = itemsRef.current.find((candidate) => candidate.id === id);

    if (!item) {
      return;
    }

    const retried: ShellSourceItem = {
      ...item,
      attempt: item.attempt + 1,
      error: null,
      status: "uploading",
      uploadKey: null,
    };

    setItems((current) =>
      current.map((candidate) => (candidate.id === id ? retried : candidate)),
    );
    void runUpload(retried);
  }

  function handleTitleChange(event: ChangeEvent<HTMLInputElement>) {
    setTypedTitle(event.target.value);
  }

  function openFilePicker() {
    if (isCreatingDraft) {
      return;
    }

    fileInputRef.current?.click();
  }

  function handleDropzoneKeyDown(event: KeyboardEvent<HTMLDivElement>) {
    if (event.key === "Enter" || event.key === " ") {
      event.preventDefault();
      openFilePicker();
    }
  }

  const allReady =
    items.length > 0 && items.every((item) => item.status === "ready");
  const titleValid =
    trimmedTitle.length > 0 && trimmedTitle.length <= MAX_TITLE_LENGTH;

  async function handleContinue() {
    if (isCreatingDraft || !allReady || !titleValid) {
      return;
    }

    setIsCreatingDraft(true);
    setErrorMessage(null);

    // Taken now, with the files. They can still be changed while the draft
    // is being created, and another file's picture must not end up on it.
    const draftItems = items;
    const firstDraftItem = draftItems[0]!;
    const thumbnailForDraft =
      thumbnailRef.current?.itemId === firstDraftItem.id
        ? thumbnailRef.current.picture
        : null;
    // One PDF from this device is stored as it is, so the browser already
    // holds the draft's document. Anything else is made on the server.
    const singleDevicePdf =
      draftItems.length === 1 &&
      firstDraftItem.origin === "device" &&
      firstDraftItem.format === "pdf"
        ? firstDraftItem.file
        : null;

    try {
      if (singleDevicePdf) {
        try {
          await assertPdfPreviewRenderable(singleDevicePdf);
        } catch (error) {
          console.error(
            "Failed to validate the PDF preview before draft creation.",
            error,
          );
          setErrorMessage(describePdfPreviewFailure(error));
          setIsCreatingDraft(false);
          return;
        }
      }

      const response = await fetch("/api/envelopes", {
        body: JSON.stringify({
          files: draftItems.map((item) => ({
            filename: item.filename,
            origin: item.origin,
            uploadKey: item.uploadKey,
          })),
          signatureCard,
          signerLanguage,
          title: trimmedTitle,
        }),
        headers: { "content-type": "application/json" },
        method: "POST",
      });
      const payload = await parseResponse<CreateEnvelopeResponse>(response);

      if (!payload.data || payload.error) {
        setErrorMessage(payload.error ?? GENERIC_ERROR_MESSAGE);
        // The app lets go of the uploaded files when a draft can't be made
        // from them, so each has to be sent again.
        const sentIds = new Set(draftItems.map((item) => item.id));

        setItems((current) =>
          current.map((item) =>
            sentIds.has(item.id) && item.status === "ready"
              ? {
                  ...item,
                  attempt: item.attempt + 1,
                  error: "Upload this file again to continue.",
                  status: "error",
                  uploadKey: null,
                }
              : item,
          ),
        );
        setIsCreatingDraft(false);
        return;
      }

      if (singleDevicePdf) {
        try {
          await cacheDraftPdfBlob(payload.data.envelopeId, singleDevicePdf);
        } catch (error) {
          console.error(
            "Failed to cache the uploaded PDF for local preview.",
            error,
          );
        }
      }

      // Not waited for: the dashboard draws one later if this is lost.
      const createdEnvelopeId = payload.data.envelopeId;

      void thumbnailForDraft?.then((thumbnail) =>
        thumbnail
          ? uploadEnvelopeThumbnail(createdEnvelopeId, thumbnail)
          : false,
      );

      const redirectPath = payload.data.redirectPath;

      startTransition(() => {
        router.push(redirectPath);
      });
    } catch {
      setErrorMessage(GENERIC_ERROR_MESSAGE);
      setIsCreatingDraft(false);
    }
  }

  const canContinue = !isCreatingDraft && allReady && titleValid;
  const accept = wordAccepted
    ? acceptedFormats
        .map((format) => formatUploadDetails[format].extension)
        .join(",")
    : ".pdf,application/pdf";
  const hint = wordAccepted
    ? `PDF or Word - up to ${maxFiles} files, ${formatLimit(maxFileBytes)} each`
    : `PDF only - ${formatLimit(maxFileBytes)} max`;
  const previewUrl =
    preview && firstItem && preview.itemId === firstItem.id
      ? preview.url
      : null;

  return (
    <div
      onDragLeave={() => setIsDragActive(false)}
      onDragOver={(event) => {
        event.preventDefault();
        if (!isCreatingDraft) {
          setIsDragActive(true);
        }
      }}
      onDrop={(event: DragEvent<HTMLDivElement>) => {
        event.preventDefault();

        if (isCreatingDraft) {
          setIsDragActive(false);
          return;
        }

        handleDeviceFiles(Array.from(event.dataTransfer.files ?? []));
      }}
    >
      <input
        accept={accept}
        aria-label="Upload PDF"
        className="sr-only"
        multiple
        onChange={handleInputChange}
        ref={fileInputRef}
        type="file"
      />
      <UploadShellLayout
        canContinue={canContinue}
        errorMessage={errorMessage}
        hint={hint}
        isBusy={isCreatingDraft}
        isDragActive={isDragActive}
        isSubmitting={isCreatingDraft}
        onContinue={handleContinue}
        onDropzoneKeyDown={handleDropzoneKeyDown}
        onOpenFilePicker={openFilePicker}
        onTitleChange={handleTitleChange}
        title={title}
        titleError={
          trimmedTitle.length > MAX_TITLE_LENGTH
            ? `Use ${MAX_TITLE_LENGTH} characters or fewer.`
            : undefined
        }
      >
        <SourceFileList
          disabled={isCreatingDraft}
          items={items}
          onMove={handleMove}
          onRemove={handleRemove}
          onRetry={handleRetry}
          previewUrl={previewUrl}
        />

        {googleDrive ? (
          <div className="flex justify-start">
            <Button
              disabled={isCreatingDraft || isPickingFromDrive}
              onClick={() => void handleImportFromDrive()}
              size="sm"
              type="button"
              variant="outline"
            >
              <CloudDownloadIcon aria-hidden="true" />
              Import from Google Drive
            </Button>
          </div>
        ) : null}

        <div className="well space-y-4 p-4">
          <label className="grid gap-1.5">
            <span className="text-[0.8125rem] font-semibold text-(--secondary)">
              Signers&apos; language
            </span>
            <select
              className="field-input"
              disabled={isCreatingDraft}
              onChange={(event) =>
                setSignerLanguage(parseSignerLanguage(event.target.value))
              }
              value={signerLanguage}
            >
              {SIGNER_LANGUAGES.map((language) => (
                <option key={language} value={language}>
                  {SIGNER_LANGUAGE_LABELS[language].native}
                </option>
              ))}
            </select>
          </label>
          <div className="space-y-1.5">
            <label className="flex items-center gap-2 text-[0.8125rem] font-semibold text-(--secondary)">
              <input
                checked={signatureCard}
                className="size-4 shrink-0 cursor-pointer accent-(--accent)"
                disabled={isCreatingDraft}
                onChange={(event: ChangeEvent<HTMLInputElement>) =>
                  setSignatureCard(event.target.checked)
                }
                type="checkbox"
              />
              Add signature card
            </label>
            <p className="text-sm leading-6 text-(--secondary)">
              A page listing who signed, when and how is added at the end of the
              signed PDF.
            </p>
          </div>
        </div>
      </UploadShellLayout>
    </div>
  );
}
