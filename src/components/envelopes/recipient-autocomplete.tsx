"use client";

import { useCallback, useEffect, useState } from "react";

import type { SignerKind } from "@/lib/types/domain";

export type ContactSuggestion = {
  name: string;
  email: string;
  company: string | null;
  /** A private person, or someone who represents an organization. */
  kind: SignerKind;
  organizationName: string | null;
  organizationRole: string | null;
  ownerName: string | null;
  editable: boolean;
};

type SuggestResponse = {
  contacts?: Array<ContactSuggestion & { id?: string }>;
};

const DEBOUNCE_MS = 200;
const MIN_QUERY_LENGTH = 2;

export function useContactSuggestions(
  query: string,
  options?: { enabled?: boolean },
): { suggestions: ContactSuggestion[]; loading: boolean; clear: () => void } {
  const enabled = options?.enabled ?? true;
  const trimmed = query.trim();
  const active = enabled && trimmed.length >= MIN_QUERY_LENGTH;
  const [result, setResult] = useState<{
    query: string;
    suggestions: ContactSuggestion[];
  }>({ query: "", suggestions: [] });

  useEffect(() => {
    if (!active) return;
    const controller = new AbortController();
    const timer = setTimeout(async () => {
      try {
        const response = await fetch(
          `/api/address-book?suggest=1&q=${encodeURIComponent(trimmed)}`,
          { signal: controller.signal },
        );
        if (!response.ok) throw new Error("suggest failed");
        const body = (await response.json()) as SuggestResponse;
        setResult({
          query: trimmed,
          suggestions: (body.contacts ?? []).map((contact) => ({
            name: contact.name,
            email: contact.email,
            company: contact.company ?? null,
            kind:
              contact.kind === "representative" ? "representative" : "person",
            organizationName: contact.organizationName ?? null,
            organizationRole: contact.organizationRole ?? null,
            ownerName: contact.ownerName ?? null,
            editable: contact.editable,
          })),
        });
      } catch {
        if (controller.signal.aborted) return;
        setResult({ query: trimmed, suggestions: [] });
      }
    }, DEBOUNCE_MS);
    return () => {
      clearTimeout(timer);
      controller.abort();
    };
  }, [active, trimmed]);

  const clear = useCallback(
    () => setResult({ query: "", suggestions: [] }),
    [],
  );

  const current = active && result.query === trimmed;
  return {
    suggestions: current ? result.suggestions : [],
    loading: active && !current,
    clear,
  };
}

export function RecipientSuggestions({
  suggestions,
  onSelect,
  onDismiss,
  id,
}: {
  suggestions: ContactSuggestion[];
  onSelect: (suggestion: ContactSuggestion) => void;
  /** Called on Escape; wire to the hook's clear(). */
  onDismiss?: () => void;
  id?: string;
}) {
  if (suggestions.length === 0) return null;
  return (
    <div
      id={id}
      aria-live="polite"
      aria-label="Contact suggestions"
      role="group"
      onKeyDown={(event) => {
        if (event.key === "Escape") onDismiss?.();
      }}
      className="absolute inset-x-0 top-full z-20 mt-1 grid gap-0.5 overflow-hidden rounded-xl border border-(--border-strong) bg-white p-1 shadow-lg"
    >
      {suggestions.map((suggestion) => (
        <button
          key={suggestion.email}
          type="button"
          // Keep focus in the input so blur doesn't unmount the list before click.
          onMouseDown={(event) => event.preventDefault()}
          onClick={() => onSelect(suggestion)}
          className="grid min-h-11 gap-0.5 rounded-lg px-3 py-2 text-left text-sm text-(--fg) transition hover:bg-(--accent-soft) focus-visible:bg-(--accent-soft) focus-visible:outline-none"
        >
          <span className="font-semibold">
            {suggestion.name}
            {suggestion.organizationName || suggestion.company ? (
              <span className="font-normal text-(--fg-muted)">
                {" "}
                · {suggestion.organizationName ?? suggestion.company}
              </span>
            ) : null}
          </span>
          <span className="text-xs text-(--fg-muted)">
            {suggestion.email}
            {!suggestion.editable && suggestion.ownerName
              ? ` · Shared by ${suggestion.ownerName}`
              : !suggestion.editable
                ? " · Shared"
                : ""}
          </span>
        </button>
      ))}
    </div>
  );
}
