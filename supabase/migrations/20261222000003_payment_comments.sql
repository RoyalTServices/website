-- Prepared locally only. Existing saved payments receive an empty comment.
alter table public.royalt_payments add column comment text not null default ''
  check (char_length(comment)<=3000);
