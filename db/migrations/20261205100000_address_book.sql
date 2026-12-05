-- Address book: people a user saves to pick as signers later.
--
-- * address_book_contacts: owned by the user who saved them, one row per
--   email for each owner, whatever its case. Only the owner edits or deletes
--   a contact; people who share a team with the owner can see it (see
--   src/lib/address-book.ts). An account that is deleted takes its contacts
--   with it.

create table if not exists public.address_book_contacts (
  id text primary key,
  user_id text not null references public."user"(id) on delete cascade,
  name text not null check (length(btrim(name)) between 1 and 120),
  email text not null check (length(email) between 3 and 320),
  company text check (company is null or length(company) <= 120),
  phone text check (phone is null or length(phone) <= 40),
  created_at bigint not null,
  updated_at bigint not null
);

create unique index if not exists address_book_contacts_owner_email_unique
  on public.address_book_contacts (user_id, lower(email));

create index if not exists address_book_contacts_owner_name_idx
  on public.address_book_contacts (user_id, lower(name));
