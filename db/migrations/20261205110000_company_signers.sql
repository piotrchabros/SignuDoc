-- Company signers: people on the company's side who countersign.
--
-- * company_signers: install-wide and managed by an administrator. An email
--   appears once, whatever its case. At most one is the default, which the
--   web upload flow adds as the last signer of a new draft.
--
-- * signers.company_signer_id: set on a signer row added from a company
--   signer. The company_signers row stays the source of truth for the name
--   and email. Deleting a company signer leaves the signer rows as they are.
--   Only a signer or an approver can come from a company signer.

create table if not exists public.company_signers (
  id text primary key,
  name text not null check (length(btrim(name)) between 1 and 120),
  email text not null check (length(email) between 3 and 320),
  job_title text check (job_title is null or length(job_title) <= 120),
  is_default boolean not null default false,
  created_at bigint not null,
  updated_at bigint not null
);

create unique index if not exists company_signers_email_unique
  on public.company_signers (lower(email));

create unique index if not exists company_signers_one_default
  on public.company_signers ((true)) where is_default;

alter table public.signers
  add column if not exists company_signer_id text
    references public.company_signers(id) on delete set null;

alter table public.signers
  drop constraint if exists signers_company_signer_role;

alter table public.signers
  add constraint signers_company_signer_role
    check (company_signer_id is null or role in ('signer', 'approver'));
