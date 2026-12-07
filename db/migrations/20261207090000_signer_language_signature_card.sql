-- Signer language and signature card.
--
-- * envelopes.signer_language / templates.signer_language: the language of
--   what signers see (the signing page, emails, the signature card).
--
-- * envelopes.signature_card: whether a signature card is added to the signed
--   PDF. Envelopes that exist now get false, so ones already out for signature
--   do not change; new ones default to true. With a provider signature the
--   card is a separate PDF (signature_card_key, signature_card_sha256).
--
-- * recipient_download_tokens.file_type: adds 'signature-card'.

alter table public.envelopes
  add column if not exists signer_language text not null default 'en';

alter table public.envelopes
  drop constraint if exists envelopes_signer_language_check;

alter table public.envelopes
  add constraint envelopes_signer_language_check
    check (signer_language in ('en', 'pl'));

alter table public.envelopes
  add column if not exists signature_card boolean not null default false;

alter table public.envelopes
  alter column signature_card set default true;

alter table public.envelopes
  add column if not exists signature_card_key text;

alter table public.envelopes
  add column if not exists signature_card_sha256 text;

alter table public.envelopes
  drop constraint if exists envelopes_signature_card_sha256_check;

alter table public.envelopes
  add constraint envelopes_signature_card_sha256_check
    check (signature_card_sha256 is null or signature_card_sha256 ~ '^[a-f0-9]{64}$');

create index if not exists envelopes_signature_card_sha256_idx
  on public.envelopes (signature_card_sha256)
  where signature_card_sha256 is not null;

alter table public.templates
  add column if not exists signer_language text not null default 'en';

alter table public.templates
  drop constraint if exists templates_signer_language_check;

alter table public.templates
  add constraint templates_signer_language_check
    check (signer_language in ('en', 'pl'));

alter table public.templates
  add column if not exists signature_card boolean not null default true;

do $$
declare
  existing record;
begin
  for existing in
    select conname
    from pg_constraint
    where conrelid = 'public.recipient_download_tokens'::regclass
      and contype = 'c'
      and pg_get_constraintdef(oid) ilike '%file_type%'
  loop
    execute format(
      'alter table public.recipient_download_tokens drop constraint %I',
      existing.conname
    );
  end loop;
end $$;

alter table public.recipient_download_tokens
  add constraint recipient_download_tokens_file_type
    check (file_type in ('signed', 'evidence', 'signature-card'));
