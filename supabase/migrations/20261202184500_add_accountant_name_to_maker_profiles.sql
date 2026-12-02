alter table public.maker_profiles
  add column if not exists accountant_name text;

comment on column public.maker_profiles.accountant_name is
  'Personal display name for the accountant assigned to this Maker-Pencairan account; separate from the internal kitchen account label.';
