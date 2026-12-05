"use client";

import {
  ArrowDownIcon,
  ArrowUpIcon,
  FileTextIcon,
  LoaderCircleIcon,
  RotateCwIcon,
  XIcon,
} from "lucide-react";

import { Button } from "@/components/ui/button";
import { cn } from "@/lib/cn";
import type {
  SourceDocumentFormat,
  SourceFileOrigin,
} from "@/lib/types/domain";

/** One file chosen for the envelope, as the list shows it. */
export type SourceFileItem = {
  /** Only for this page: the same file can be chosen twice. */
  id: string;
  error: string | null;
  filename: string;
  /** Null for a Drive file the app has not looked at yet. */
  format: SourceDocumentFormat | null;
  origin: SourceFileOrigin;
  /** Known once the app has checked the file. Not on Blob installs. */
  pageCount: number | null;
  sizeBytes: number | null;
  status: "error" | "ready" | "uploading";
};

export function formatFileSize(sizeInBytes: number) {
  const sizeInMegabytes = sizeInBytes / (1024 * 1024);

  if (sizeInMegabytes >= 1) {
    return `${sizeInMegabytes.toFixed(1)} MB`;
  }

  return `${Math.max(1, Math.round(sizeInBytes / 1024))} KB`;
}

function describeProgress(item: SourceFileItem): string {
  if (item.origin === "google-drive") {
    return "Importing from Google Drive...";
  }

  return item.format && item.format !== "pdf"
    ? "Uploading and converting to PDF..."
    : "Uploading...";
}

function describeReady(item: SourceFileItem): string {
  const parts = [
    item.pageCount != null
      ? `${item.pageCount} ${item.pageCount === 1 ? "page" : "pages"}`
      : null,
    item.sizeBytes != null ? formatFileSize(item.sizeBytes) : null,
    item.origin === "google-drive" ? "From Google Drive" : null,
  ].filter((part): part is string => part != null);

  return parts.length > 0 ? parts.join(" - ") : "Ready";
}

export function SourceFileList({
  disabled = false,
  items,
  onMove,
  onRemove,
  onRetry,
  previewUrl,
}: {
  disabled?: boolean;
  items: SourceFileItem[];
  onMove: (id: string, offset: -1 | 1) => void;
  onRemove: (id: string) => void;
  onRetry: (id: string) => void;
  /** A picture of the first page, shown beside the first file. */
  previewUrl: string | null;
}) {
  if (items.length === 0) {
    return null;
  }

  return (
    <section className="space-y-2.5">
      {items.length > 1 ? (
        <p className="text-[0.8125rem] font-medium text-(--tertiary)">
          The files are joined into one document, in this order.
        </p>
      ) : null}
      <ol className="space-y-2.5">
        {items.map((item, index) => (
          <li
            className={cn(
              "well flex items-center gap-4 p-3.5 pr-4",
              item.status === "error" && "bg-(--danger-soft)",
            )}
            key={item.id}
          >
            <span className="flex h-[4.5rem] w-14 shrink-0 items-center justify-center">
              {index === 0 && previewUrl ? (
                // A blob: URL drawn in this browser from the chosen file.
                // eslint-disable-next-line @next/next/no-img-element
                <img
                  alt=""
                  className="max-h-full max-w-full rounded-[0.375rem] bg-white shadow-[0_1px_2px_rgba(28,29,43,0.08),0_4px_10px_rgba(28,29,43,0.10)] ring-1 ring-[rgba(28,29,43,0.06)]"
                  src={previewUrl}
                />
              ) : (
                <span className="inline-flex size-11 items-center justify-center rounded-xl bg-white text-(--accent)">
                  {item.status === "uploading" ? (
                    <LoaderCircleIcon
                      aria-hidden="true"
                      className="size-5 animate-spin"
                    />
                  ) : (
                    <FileTextIcon aria-hidden="true" className="size-5" />
                  )}
                </span>
              )}
            </span>
            <div className="min-w-0 flex-1 space-y-0.5">
              <p className="truncate text-sm font-bold text-(--fg)">
                {item.filename}
              </p>
              <p
                aria-live="polite"
                className={cn(
                  "text-[0.8125rem]",
                  item.status === "error"
                    ? "font-semibold text-(--danger)"
                    : "text-(--tertiary)",
                )}
              >
                {item.status === "uploading"
                  ? describeProgress(item)
                  : item.status === "error"
                    ? (item.error ?? "This file could not be added.")
                    : describeReady(item)}
              </p>
            </div>
            <div className="flex shrink-0 items-center gap-1">
              {item.status === "error" ? (
                <Button
                  disabled={disabled}
                  onClick={() => onRetry(item.id)}
                  size="sm"
                  type="button"
                  variant="outline"
                >
                  <RotateCwIcon aria-hidden="true" />
                  Retry
                </Button>
              ) : null}
              {items.length > 1 ? (
                <>
                  <Button
                    aria-label={`Move ${item.filename} up`}
                    disabled={disabled || index === 0}
                    onClick={() => onMove(item.id, -1)}
                    size="icon-sm"
                    type="button"
                    variant="ghost"
                  >
                    <ArrowUpIcon aria-hidden="true" />
                  </Button>
                  <Button
                    aria-label={`Move ${item.filename} down`}
                    disabled={disabled || index === items.length - 1}
                    onClick={() => onMove(item.id, 1)}
                    size="icon-sm"
                    type="button"
                    variant="ghost"
                  >
                    <ArrowDownIcon aria-hidden="true" />
                  </Button>
                </>
              ) : null}
              <Button
                aria-label={`Remove ${item.filename}`}
                disabled={disabled}
                onClick={() => onRemove(item.id)}
                size="icon-sm"
                type="button"
                variant="ghost"
              >
                <XIcon aria-hidden="true" />
              </Button>
            </div>
          </li>
        ))}
      </ol>
    </section>
  );
}
