begin;

create table public.scheduler_members (
  user_id uuid primary key references auth.users(id) on delete cascade
);

create table public.scheduler_workspace (
  id smallint primary key check (id = 1),
  revision bigint not null default 0 check (revision >= 0),
  records jsonb not null check (
    coalesce(
      jsonb_typeof(records) = 'object'
      and jsonb_typeof(records -> 'students') = 'array'
      and jsonb_typeof(records -> 'coaches') = 'array'
      and jsonb_typeof(records -> 'schedules') = 'array',
      false
    )
  )
);

insert into public.scheduler_workspace (id, records)
values (1, '{"students":[],"coaches":[],"schedules":[]}');

revoke all on public.scheduler_members, public.scheduler_workspace from public, anon, authenticated;
grant select on public.scheduler_members, public.scheduler_workspace to authenticated;
alter table public.scheduler_members enable row level security;
alter table public.scheduler_workspace enable row level security;

create policy "Members can read their own membership"
on public.scheduler_members for select to authenticated
using (user_id = (select auth.uid()));

create policy "Members can read the shared workspace"
on public.scheduler_workspace for select to authenticated
using (
  exists (
    select 1 from public.scheduler_members
    where user_id = (select auth.uid())
  )
);

create function public.save_scheduler_workspace(expected_revision bigint, next_records jsonb)
returns bigint
language sql
security definer
set search_path = ''
as $$
  update public.scheduler_workspace
  set records = next_records, revision = revision + 1
  where id = 1 and revision = expected_revision
    and exists (
      select 1 from public.scheduler_members
      where user_id = (select auth.uid())
    )
  returning revision;
$$;

revoke all on function public.save_scheduler_workspace(bigint, jsonb) from public, anon, authenticated;
grant execute on function public.save_scheduler_workspace(bigint, jsonb) to authenticated;

commit;
