"use client";

import { useEffect, useState, type FormEvent } from "react";

import { ShellButton } from "@/components/shared/form-shell";
import type { CompanySigner } from "@/lib/company-signers";

// Company signers, in Settings. Administrators only. The default one is added
// as the last signer on every new envelope; senders can switch or remove them.

const GENERIC_ERROR_MESSAGE = "Something went wrong. Please try again.";

type CompanySignersResponse = {
  companySigners?: CompanySigner[];
  error?: string;
} | null;

type Draft = {
  email: string;
  isDefault: boolean;
  jobTitle: string;
  name: string;
};

const emptyDraft: Draft = {
  email: "",
  isDefault: false,
  jobTitle: "",
  name: "",
};

type CompanySignersPanelProps = {
  /** The organization's name from the settings, which they sign for. */
  organizationName?: string;
};

export function CompanySignersPanel({
  organizationName,
}: CompanySignersPanelProps) {
  const [signers, setSigners] = useState<CompanySigner[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [pending, setPending] = useState(false);
  const [draft, setDraft] = useState<Draft>(emptyDraft);
  const [editingId, setEditingId] = useState<string | null>(null);
  const [editDraft, setEditDraft] = useState<Draft>(emptyDraft);
  // Until the first list arrives, no change is sent: its answer could land
  // before the list and then be overwritten by it, hiding the change.
  const loading = signers === null && error === null;

  useEffect(() => {
    const controller = new AbortController();

    fetch("/api/admin/company-signers", { signal: controller.signal })
      .then(async (response) => {
        const payload = (await response
          .json()
          .catch(() => null)) as CompanySignersResponse;

        if (!response.ok || !payload?.companySigners) {
          setError(payload?.error ?? GENERIC_ERROR_MESSAGE);
          return;
        }

        setSigners(payload.companySigners);
      })
      .catch((loadError: unknown) => {
        if (!(
          loadError instanceof DOMException && loadError.name === "AbortError"
        )) {
          setError(GENERIC_ERROR_MESSAGE);
        }
      });

    return () => controller.abort();
  }, []);

  /** Sends one change, and shows the list as it stands after it. */
  async function change(
    path: string,
    method: "DELETE" | "PATCH" | "POST",
    body?: unknown,
  ): Promise<boolean> {
    if (pending || loading) {
      return false;
    }

    setPending(true);
    setError(null);

    try {
      const response = await fetch(path, {
        ...(body === undefined
          ? {}
          : {
              body: JSON.stringify(body),
              headers: { "content-type": "application/json" },
            }),
        method,
      });
      const payload = (await response
        .json()
        .catch(() => null)) as CompanySignersResponse;

      if (!response.ok || !payload?.companySigners) {
        setError(payload?.error ?? GENERIC_ERROR_MESSAGE);
        return false;
      }

      setSigners(payload.companySigners);
      return true;
    } catch {
      setError(GENERIC_ERROR_MESSAGE);
      return false;
    } finally {
      setPending(false);
    }
  }

  function toBody(value: Draft) {
    return {
      email: value.email,
      isDefault: value.isDefault,
      jobTitle: value.jobTitle.trim() === "" ? null : value.jobTitle,
      name: value.name,
    };
  }

  async function handleCreate(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();

    if (await change("/api/admin/company-signers", "POST", toBody(draft))) {
      setDraft(emptyDraft);
    }
  }

  async function handleSaveEdit(
    event: FormEvent<HTMLFormElement>,
    signer: CompanySigner,
  ) {
    event.preventDefault();

    if (
      await change(
        `/api/admin/company-signers/${encodeURIComponent(signer.id)}`,
        "PATCH",
        { ...toBody(editDraft), isDefault: undefined },
      )
    ) {
      setEditingId(null);
    }
  }

  function startEdit(signer: CompanySigner) {
    setEditingId(signer.id);
    setEditDraft({
      email: signer.email,
      isDefault: signer.isDefault,
      jobTitle: signer.jobTitle ?? "",
      name: signer.name,
    });
  }

  async function handleDelete(signer: CompanySigner) {
    if (
      !window.confirm(
        `Delete the company signer "${signer.name}"? Envelopes already sent are not affected.`,
      )
    ) {
      return;
    }

    await change(
      `/api/admin/company-signers/${encodeURIComponent(signer.id)}`,
      "DELETE",
    );
  }

  return (
    <div className="space-y-5 border-t border-(--border) pt-8">
      <div className="space-y-2">
        <h3 className="text-lg font-extrabold tracking-[-0.02em] text-(--fg)">
          Company signers
        </h3>
        <p className="max-w-2xl text-sm leading-6 text-(--secondary)">
          The default company signer is added as the last signer on every new
          envelope. Senders can switch to another company signer or remove them.
        </p>
        <p className="max-w-2xl text-sm leading-6 text-(--secondary)">
          Company signers sign as representatives of{" "}
          {organizationName?.trim() ? (
            <strong className="font-bold text-(--fg)">
              {organizationName.trim()}
            </strong>
          ) : (
            "your organization"
          )}
          .
        </p>
      </div>

      {error ? (
        <div className="notice notice-danger" role="alert">
          {error}
        </div>
      ) : null}

      <form
        className="well grid gap-3 p-4 sm:grid-cols-2"
        onSubmit={handleCreate}
      >
        <label className="grid gap-1.5">
          <span className="text-[0.8125rem] font-semibold text-(--secondary)">
            Name
          </span>
          <input
            className="field-input"
            disabled={pending || loading}
            maxLength={120}
            onChange={(event) =>
              setDraft((current) => ({ ...current, name: event.target.value }))
            }
            type="text"
            value={draft.name}
          />
        </label>
        <label className="grid gap-1.5">
          <span className="text-[0.8125rem] font-semibold text-(--secondary)">
            Email
          </span>
          <input
            className="field-input"
            disabled={pending || loading}
            onChange={(event) =>
              setDraft((current) => ({ ...current, email: event.target.value }))
            }
            placeholder="name@example.com"
            type="email"
            value={draft.email}
          />
        </label>
        <label className="grid gap-1.5">
          <span className="text-[0.8125rem] font-semibold text-(--secondary)">
            Role or position
          </span>
          <input
            className="field-input"
            disabled={pending || loading}
            maxLength={120}
            onChange={(event) =>
              setDraft((current) => ({
                ...current,
                jobTitle: event.target.value,
              }))
            }
            type="text"
            value={draft.jobTitle}
          />
        </label>
        <div className="flex items-end justify-between gap-3">
          <label className="flex items-center gap-2 text-sm text-(--fg)">
            <input
              checked={draft.isDefault}
              disabled={pending || loading}
              onChange={(event) =>
                setDraft((current) => ({
                  ...current,
                  isDefault: event.target.checked,
                }))
              }
              type="checkbox"
            />
            Make default
          </label>
          <ShellButton
            disabled={
              pending ||
              loading ||
              draft.name.trim() === "" ||
              draft.email.trim() === ""
            }
            type="submit"
          >
            Add company signer
          </ShellButton>
        </div>
      </form>

      {signers === null && !error ? (
        <p className="text-sm text-(--secondary)">Loading company signers...</p>
      ) : null}

      {signers && signers.length === 0 ? (
        <p className="text-sm text-(--secondary)">No company signers yet.</p>
      ) : null}

      {signers && signers.length > 0 ? (
        <ul aria-label="Company signers" className="space-y-3">
          {signers.map((signer) => (
            <li className="well p-4" key={signer.id}>
              {editingId === signer.id ? (
                <form
                  className="grid gap-3 sm:grid-cols-2"
                  onSubmit={(event) => void handleSaveEdit(event, signer)}
                >
                  <input
                    aria-label="Name"
                    className="field-input"
                    disabled={pending}
                    maxLength={120}
                    onChange={(event) =>
                      setEditDraft((current) => ({
                        ...current,
                        name: event.target.value,
                      }))
                    }
                    type="text"
                    value={editDraft.name}
                  />
                  <input
                    aria-label="Email"
                    className="field-input"
                    disabled={pending}
                    onChange={(event) =>
                      setEditDraft((current) => ({
                        ...current,
                        email: event.target.value,
                      }))
                    }
                    type="email"
                    value={editDraft.email}
                  />
                  <input
                    aria-label="Role or position"
                    className="field-input"
                    disabled={pending}
                    maxLength={120}
                    onChange={(event) =>
                      setEditDraft((current) => ({
                        ...current,
                        jobTitle: event.target.value,
                      }))
                    }
                    placeholder="Role or position"
                    type="text"
                    value={editDraft.jobTitle}
                  />
                  <div className="flex flex-wrap gap-2 sm:justify-end">
                    <button
                      className="btn-quiet"
                      disabled={pending}
                      onClick={() => setEditingId(null)}
                      type="button"
                    >
                      Cancel
                    </button>
                    <button
                      className="btn-quiet"
                      disabled={
                        pending ||
                        editDraft.name.trim() === "" ||
                        editDraft.email.trim() === ""
                      }
                      type="submit"
                    >
                      Save
                    </button>
                  </div>
                </form>
              ) : (
                <div className="flex flex-col gap-2 sm:flex-row sm:items-start sm:justify-between">
                  <div className="min-w-0 space-y-1">
                    <p className="truncate text-[0.9375rem] font-bold text-(--fg)">
                      {signer.name}
                      {signer.isDefault ? (
                        <span className="ml-2 rounded-full bg-white px-2 py-0.5 text-xs font-semibold text-(--secondary)">
                          Default
                        </span>
                      ) : null}
                    </p>
                    <p className="truncate text-sm text-(--secondary)">
                      {signer.email}
                      {signer.jobTitle ? ` · ${signer.jobTitle}` : ""}
                    </p>
                  </div>
                  <div className="flex flex-wrap gap-2">
                    {signer.isDefault ? null : (
                      <button
                        className="btn-quiet"
                        disabled={pending}
                        onClick={() =>
                          void change(
                            `/api/admin/company-signers/${encodeURIComponent(signer.id)}`,
                            "PATCH",
                            { isDefault: true },
                          )
                        }
                        type="button"
                      >
                        Make default
                      </button>
                    )}
                    <button
                      className="btn-quiet"
                      disabled={pending}
                      onClick={() => startEdit(signer)}
                      type="button"
                    >
                      Edit
                    </button>
                    <button
                      className="btn-quiet btn-quiet-danger"
                      disabled={pending}
                      onClick={() => void handleDelete(signer)}
                      type="button"
                    >
                      Delete
                    </button>
                  </div>
                </div>
              )}
            </li>
          ))}
        </ul>
      ) : null}
    </div>
  );
}
