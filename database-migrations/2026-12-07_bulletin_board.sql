-- Bulletin Board: pinning, regular posts, multiple event dates, weekly repeats.
-- Additive only. Existing columns are untouched, so installed app versions and
-- the iOS widgets (which read events.event_date) keep working.

-- Announcements table also holds regular "posts" (kind = 'post').
alter table public.announcements
  add column if not exists pinned boolean not null default false,
  add column if not exists kind text not null default 'announcement';

do $$
begin
  if not exists (select 1 from pg_constraint where conname = 'announcements_kind_check') then
    alter table public.announcements
      add constraint announcements_kind_check check (kind in ('announcement', 'post'));
  end if;
end $$;

-- Events: pin, extra dates (event_date stays the first date), weekly repeat.
-- repeat_rule example: {"type":"weekly","weekdays":[3,0],"until":"2027-06-30"}
-- (weekdays: 0 = Sunday ... 6 = Saturday; "until" optional, null = no end)
alter table public.events
  add column if not exists pinned boolean not null default false,
  add column if not exists extra_dates timestamptz[] not null default '{}',
  add column if not exists repeat_rule jsonb;
