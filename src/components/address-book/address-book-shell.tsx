"use client";

import { SearchIcon } from "lucide-react";
import { useEffect, useRef, useState, type FormEvent } from "react";

import { FieldShell, ShellButton } from "@/components/shared/form-shell";
import { PageHeader } from "@/components/shared/page-header";
import { StatusPanel } from "@/components/shared/status-panel";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import type { AddressBookContact } from "@/lib/address-book";
import { type SignerKind, signerKinds } from "@/lib/types/domain";

// Contacts: the people a sender saves to pick as signers later. Their own
// they can change; a teammate's they only see, marked with who shared it.
// See src/lib/address-book.ts.

type AddressBookShellProps = {
  contacts?: readonly AddressBookContact[];
  /** Whether the sender is on a team, so may see teammates' contacts. */
  hasTeammates?: boolean;
  initialState?: "error";
};

type Scope = "all" | "mine";

type ContactForm = {
  email: string;
  kind: SignerKind;
  name: string;
  organizationName: string;
  organizationRole: string;
  phone: string;
};

type Editing =
  { mode: "create" } | { contact: AddressBookContact; mode: "edit" };

type ContactsResponse = {
  contact?: AddressBookContact;
  contacts?: AddressBookContact[];
  error?: string;
} | null;

const GENERIC_ERROR_MESSAGE = "Something went wrong. Please try again.";
const SEARCH_DELAY_MS = 250;

const pageDescription =
  "People you send to often. Pick them as signers without typing their details again.";

const scopeLabels: Record<Scope, string> = {
  all: "All contacts",
  mine: "My contacts",
};

const kindLabels: Record<SignerKind, string> = {
  person: "Private person",
  representative: "Organization representative",
};

const emptyForm: ContactForm = {
  email: "",
  kind: "person",
  name: "",
  organizationName: "",
  organizationRole: "",
  phone: "",
};

export function AddressBookShell({
  contacts: initialContacts = [],
  hasTeammates = false,
  initialState,
}: AddressBookShellProps) {
  const [contacts, setContacts] =
    useState<readonly AddressBookContact[]>(initialContacts);
  const [query, setQuery] = useState("");
  const [scope, setScope] = useState<Scope>("all");
  const [listError, setListError] = useState<string | null>(null);
  const [isSearching, setIsSearching] = useState(false);
  const [editing, setEditing] = useState<Editing | null>(null);
  const [form, setForm] = useState<ContactForm>(emptyForm);
  const [formError, setFormError] = useState<string | null>(null);
  const [isSaving, setIsSaving] = useState(false);
  const [pendingDelete, setPendingDelete] = useState<AddressBookContact | null>(
    null,
  );
  const [deleteError, setDeleteError] = useState<string | null>(null);
  const [isDeleting, setIsDeleting] = useState(false);
  // The list from the server already answers the first search: an empty
  // one, of every contact.
  const loadedInitially = useRef(false);
  const latestRequest = useRef<AbortController | null>(null);

  async function loadContacts(nextQuery: string, nextScope: Scope) {
    latestRequest.current?.abort();
    const controller = new AbortController();
    latestRequest.current = controller;
    const parameters = new URLSearchParams({ scope: nextScope });

    if (nextQuery.trim()) {
      parameters.set("q", nextQuery.trim());
    }

    setIsSearching(true);

    try {
      const response = await fetch(`/api/address-book?${parameters}`, {
        signal: controller.signal,
      });
      const payload = (await response
        .json()
        .catch(() => null)) as ContactsResponse;

      if (!response.ok || !payload?.contacts) {
        setListError(payload?.error ?? GENERIC_ERROR_MESSAGE);
        return;
      }

      setListError(null);
      setContacts(payload.contacts);
    } catch (error) {
      if (!(error instanceof DOMException && error.name === "AbortError")) {
        setListError(GENERIC_ERROR_MESSAGE);
      }
    } finally {
      if (latestRequest.current === controller) {
        latestRequest.current = null;
        setIsSearching(false);
      }
    }
  }

  useEffect(() => {
    if (!loadedInitially.current) {
      loadedInitially.current = true;
      return;
    }

    const timeout = window.setTimeout(() => {
      void loadContacts(query, scope);
    }, SEARCH_DELAY_MS);

    return () => window.clearTimeout(timeout);
  }, [query, scope]);

  useEffect(() => () => latestRequest.current?.abort(), []);

  function openCreate() {
    setForm(emptyForm);
    setFormError(null);
    setEditing({ mode: "create" });
  }

  function openEdit(contact: AddressBookContact) {
    setForm({
      email: contact.email,
      kind: contact.kind,
      name: contact.name,
      organizationName: contact.organizationName ?? "",
      organizationRole: contact.organizationRole ?? "",
      phone: contact.phone ?? "",
    });
    setFormError(null);
    setEditing({ contact, mode: "edit" });
  }

  async function handleSave(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();

    if (!editing || isSaving) {
      return;
    }

    setFormError(null);
    setIsSaving(true);

    try {
      const response = await fetch(
        editing.mode === "edit"
          ? `/api/address-book/${encodeURIComponent(editing.contact.id)}`
          : "/api/address-book",
        {
          body: JSON.stringify({
            email: form.email,
            kind: form.kind,
            name: form.name,
            organizationName:
              form.kind === "representative" ? form.organizationName : null,
            organizationRole:
              form.kind === "representative" ? form.organizationRole : null,
            phone: form.phone,
          }),
          headers: { "content-type": "application/json" },
          method: editing.mode === "edit" ? "PATCH" : "POST",
        },
      );
      const payload = (await response
        .json()
        .catch(() => null)) as ContactsResponse;

      if (!response.ok || !payload?.contact) {
        setFormError(payload?.error ?? "Unable to save this contact.");
        return;
      }

      setEditing(null);
      await loadContacts(query, scope);
    } catch {
      setFormError("Unable to save this contact.");
    } finally {
      setIsSaving(false);
    }
  }

  async function handleConfirmDelete() {
    if (!pendingDelete || isDeleting) {
      return;
    }

    setDeleteError(null);
    setIsDeleting(true);

    try {
      const response = await fetch(
        `/api/address-book/${encodeURIComponent(pendingDelete.id)}`,
        { method: "DELETE" },
      );

      // Already gone is as good as deleted.
      if (!response.ok && response.status !== 404) {
        const payload = (await response
          .json()
          .catch(() => null)) as ContactsResponse;

        setDeleteError(payload?.error ?? "Unable to delete this contact.");
        return;
      }

      setPendingDelete(null);
      await loadContacts(query, scope);
    } catch {
      setDeleteError("Unable to delete this contact.");
    } finally {
      setIsDeleting(false);
    }
  }

  const addButton = <ShellButton onClick={openCreate}>Add contact</ShellButton>;

  if (initialState === "error") {
    return (
      <div className="space-y-5">
        <PageHeader description={pageDescription} title="Contacts" />
        <StatusPanel
          action={{ href: "/address-book", label: "Retry" }}
          description="We couldn't load your contacts. Try again in a moment."
          title="Couldn't load contacts"
          tone="error"
        />
      </div>
    );
  }

  const isFiltered = query.trim() !== "" || scope !== "all";

  return (
    <div className="space-y-5">
      <PageHeader
        action={addButton}
        description={pageDescription}
        title="Contacts"
      />

      <section
        className="panel space-y-4 p-5 sm:p-7"
        data-animate="enter"
        data-animate-delay="1"
      >
        <div className="flex flex-col gap-3 lg:flex-row lg:items-center lg:justify-between">
          {hasTeammates ? (
            <div
              aria-label="Whose contacts"
              className="segmented self-start"
              role="group"
            >
              {(["all", "mine"] as const).map((option) => (
                <button
                  aria-pressed={scope === option}
                  className="segmented-item"
                  key={option}
                  onClick={() => setScope(option)}
                  type="button"
                >
                  {scopeLabels[option]}
                </button>
              ))}
            </div>
          ) : null}
          <label className="flex min-h-[2.625rem] w-full items-center gap-2.5 rounded-xl bg-white px-3.5 text-(--tertiary) transition focus-within:ring-3 focus-within:ring-ring/50 lg:max-w-sm">
            <SearchIcon aria-hidden="true" className="size-4 shrink-0" />
            <input
              aria-label="Search contacts"
              className="min-w-0 flex-1 bg-transparent py-2 text-sm text-(--fg) outline-none placeholder:text-(--placeholder)"
              onChange={(event) => setQuery(event.target.value)}
              placeholder="Search by name, email or organization..."
              type="search"
              value={query}
            />
          </label>
        </div>

        {listError ? (
          <div className="notice notice-danger" role="alert">
            <p>{listError}</p>
          </div>
        ) : null}

        <div aria-busy={isSearching} aria-live="polite">
          {contacts.length === 0 ? (
            isFiltered ? (
              <p className="py-6 text-center text-sm text-(--secondary)">
                No contacts match your search.
              </p>
            ) : (
              <div className="mx-auto flex max-w-lg flex-col items-center gap-4 py-10 text-center">
                <h2 className="text-2xl font-extrabold tracking-[-0.03em] text-(--fg)">
                  No contacts yet
                </h2>
                <p className="text-[0.9375rem] leading-6 text-(--secondary)">
                  Add the people you send to often, or tick Save to contacts
                  when you add signers to a document.
                </p>
                {addButton}
              </div>
            )
          ) : (
            <ul aria-label="Contacts" className="space-y-3">
              {contacts.map((contact) => (
                <li
                  className="well flex flex-col gap-3 p-4 sm:flex-row sm:items-center sm:justify-between"
                  key={contact.id}
                >
                  <div className="min-w-0 space-y-1">
                    <p className="truncate text-[0.9375rem] font-bold text-(--fg)">
                      {contact.name}
                    </p>
                    <p className="truncate text-sm text-(--secondary)">
                      {contact.email}
                    </p>
                    {contact.kind === "representative" ||
                    contact.organizationName ||
                    contact.phone ? (
                      <p className="truncate text-sm text-(--secondary)">
                        {[
                          contact.kind === "representative"
                            ? kindLabels.representative
                            : null,
                          contact.organizationName,
                          contact.organizationRole,
                          contact.phone,
                        ]
                          .filter(Boolean)
                          .join(" · ")}
                      </p>
                    ) : null}
                    {!contact.editable ? (
                      <p className="text-xs font-semibold text-(--tertiary)">
                        Shared by {contact.ownerName ?? "a teammate"}
                      </p>
                    ) : null}
                  </div>
                  {contact.editable ? (
                    <div className="flex shrink-0 flex-wrap gap-2">
                      <button
                        aria-label={`Edit ${contact.name}`}
                        className="btn-quiet"
                        onClick={() => openEdit(contact)}
                        type="button"
                      >
                        Edit
                      </button>
                      <button
                        aria-label={`Delete ${contact.name}`}
                        className="btn-quiet btn-quiet-danger"
                        onClick={() => {
                          setDeleteError(null);
                          setPendingDelete(contact);
                        }}
                        type="button"
                      >
                        Delete
                      </button>
                    </div>
                  ) : null}
                </li>
              ))}
            </ul>
          )}
        </div>
      </section>

      {editing ? (
        <Dialog
          open
          onOpenChange={(open) => {
            if (!open && !isSaving) {
              setEditing(null);
            }
          }}
        >
          <DialogContent className="max-w-md sm:p-8" showCloseButton={false}>
            <form className="space-y-4" noValidate onSubmit={handleSave}>
              <DialogHeader className="space-y-3">
                <DialogTitle>
                  {editing.mode === "edit" ? "Edit contact" : "Add contact"}
                </DialogTitle>
                <DialogDescription className="text-sm leading-6 text-(--secondary)">
                  {hasTeammates
                    ? "Your teammates see your contacts too, but only you can change them."
                    : "Only you see your contacts."}
                </DialogDescription>
              </DialogHeader>

              <FieldShell
                autoComplete="off"
                disabled={isSaving}
                label="Name"
                maxLength={120}
                name="contact-name"
                onChange={(event) =>
                  setForm((current) => ({
                    ...current,
                    name: event.target.value,
                  }))
                }
                readOnly={false}
                value={form.name}
              />
              <FieldShell
                autoComplete="off"
                disabled={isSaving}
                label="Email"
                maxLength={320}
                name="contact-email"
                onChange={(event) =>
                  setForm((current) => ({
                    ...current,
                    email: event.target.value,
                  }))
                }
                readOnly={false}
                type="email"
                value={form.email}
              />
              <div
                aria-label="Kind of contact"
                className="segmented self-start"
                role="group"
              >
                {signerKinds.map((option) => (
                  <button
                    aria-pressed={form.kind === option}
                    className="segmented-item"
                    disabled={isSaving}
                    key={option}
                    onClick={() =>
                      setForm((current) => ({ ...current, kind: option }))
                    }
                    type="button"
                  >
                    {kindLabels[option]}
                  </button>
                ))}
              </div>
              {form.kind === "representative" ? (
                <>
                  <FieldShell
                    autoComplete="off"
                    disabled={isSaving}
                    label="Organization name"
                    maxLength={120}
                    name="contact-organization-name"
                    onChange={(event) =>
                      setForm((current) => ({
                        ...current,
                        organizationName: event.target.value,
                      }))
                    }
                    readOnly={false}
                    value={form.organizationName}
                  />
                  <FieldShell
                    autoComplete="off"
                    disabled={isSaving}
                    label="Role or position (optional)"
                    maxLength={120}
                    name="contact-organization-role"
                    onChange={(event) =>
                      setForm((current) => ({
                        ...current,
                        organizationRole: event.target.value,
                      }))
                    }
                    readOnly={false}
                    value={form.organizationRole}
                  />
                </>
              ) : null}
              <FieldShell
                autoComplete="off"
                disabled={isSaving}
                label="Phone (optional)"
                maxLength={40}
                name="contact-phone"
                onChange={(event) =>
                  setForm((current) => ({
                    ...current,
                    phone: event.target.value,
                  }))
                }
                readOnly={false}
                value={form.phone}
              />

              {formError ? (
                <div className="notice notice-danger" role="alert">
                  <p>{formError}</p>
                </div>
              ) : null}

              <div className="flex flex-col-reverse gap-3 pt-2 sm:flex-row sm:justify-end">
                <ShellButton
                  disabled={isSaving}
                  onClick={() => setEditing(null)}
                  variant="secondary"
                >
                  Cancel
                </ShellButton>
                <ShellButton
                  disabled={
                    !form.name.trim() ||
                    !form.email.trim() ||
                    (form.kind === "representative" &&
                      !form.organizationName.trim())
                  }
                  loading={isSaving}
                  type="submit"
                >
                  {isSaving ? "Saving..." : "Save contact"}
                </ShellButton>
              </div>
            </form>
          </DialogContent>
        </Dialog>
      ) : null}

      {pendingDelete ? (
        <Dialog
          open
          onOpenChange={(open) => {
            if (!open && !isDeleting) {
              setPendingDelete(null);
            }
          }}
        >
          <DialogContent className="max-w-md sm:p-8" showCloseButton={false}>
            <div className="space-y-4">
              <DialogHeader className="space-y-3">
                <DialogTitle>Delete this contact?</DialogTitle>
                <DialogDescription asChild>
                  <div className="space-y-2 text-sm leading-6 text-(--secondary)">
                    <p>
                      {pendingDelete.name} ({pendingDelete.email}) will be
                      removed from your contacts.
                    </p>
                    <p>Documents you already sent to them are not affected.</p>
                  </div>
                </DialogDescription>
              </DialogHeader>

              {deleteError ? (
                <div className="notice notice-danger" role="alert">
                  <p>{deleteError}</p>
                </div>
              ) : null}

              <div className="flex flex-col-reverse gap-3 pt-2 sm:flex-row sm:justify-end">
                <ShellButton
                  disabled={isDeleting}
                  onClick={() => setPendingDelete(null)}
                  variant="secondary"
                >
                  Cancel
                </ShellButton>
                <ShellButton
                  loading={isDeleting}
                  onClick={handleConfirmDelete}
                  variant="danger"
                >
                  {isDeleting ? "Deleting..." : "Delete contact"}
                </ShellButton>
              </div>
            </div>
          </DialogContent>
        </Dialog>
      ) : null}
    </div>
  );
}
