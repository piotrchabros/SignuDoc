-- Staged uploads: files the app stored on a user's behalf before a draft is
-- made from them (uploads through the app, Google Drive imports).
--
-- * staged_uploads: one row per stored file, keyed by its storage key. The
--   row goes when the draft is made from the file. Blob deletes its own
--   pending files after a day; the daily cleanup deletes these after a day.
--   An account that is deleted takes its rows with it.

create table if not exists public.staged_uploads (
  storage_key text primary key,
  user_id text not null references public."user"(id) on delete cascade,
  created_at bigint not null
);

create index if not exists staged_uploads_created_idx
  on public.staged_uploads (created_at);
