-- Signer kind: a signer is a person, or represents an organization.
--
-- * signers.kind / organization_name / organization_role: a representative
--   needs an organization name; the role is optional.
--
-- * address_book_contacts: the same three columns. organization_name starts
--   from the existing company column, which stays so a rollback still works.

alter table public.signers
  add column if not exists kind text not null default 'person';

alter table public.signers
  drop constraint if exists signers_kind_check;

alter table public.signers
  add constraint signers_kind_check
    check (kind in ('person', 'representative'));

alter table public.signers
  add column if not exists organization_name text;

alter table public.signers
  drop constraint if exists signers_organization_name_check;

alter table public.signers
  add constraint signers_organization_name_check
    check (organization_name is null or length(organization_name) <= 160);

alter table public.signers
  add column if not exists organization_role text;

alter table public.signers
  drop constraint if exists signers_organization_role_check;

alter table public.signers
  add constraint signers_organization_role_check
    check (organization_role is null or length(organization_role) <= 120);

alter table public.signers
  drop constraint if exists signers_representative_org;

alter table public.signers
  add constraint signers_representative_org
    check (kind <> 'representative' or length(btrim(coalesce(organization_name, ''))) > 0);

alter table public.address_book_contacts
  add column if not exists kind text not null default 'person';

alter table public.address_book_contacts
  drop constraint if exists address_book_contacts_kind_check;

alter table public.address_book_contacts
  add constraint address_book_contacts_kind_check
    check (kind in ('person', 'representative'));

alter table public.address_book_contacts
  add column if not exists organization_name text;

alter table public.address_book_contacts
  drop constraint if exists address_book_contacts_organization_name_check;

alter table public.address_book_contacts
  add constraint address_book_contacts_organization_name_check
    check (organization_name is null or length(organization_name) <= 160);

alter table public.address_book_contacts
  add column if not exists organization_role text;

alter table public.address_book_contacts
  drop constraint if exists address_book_contacts_organization_role_check;

alter table public.address_book_contacts
  add constraint address_book_contacts_organization_role_check
    check (organization_role is null or length(organization_role) <= 120);

alter table public.address_book_contacts
  drop constraint if exists address_book_contacts_representative_org;

alter table public.address_book_contacts
  add constraint address_book_contacts_representative_org
    check (kind <> 'representative' or length(btrim(coalesce(organization_name, ''))) > 0);

update public.address_book_contacts
  set organization_name = company
  where organization_name is null and company is not null;
