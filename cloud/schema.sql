-- Applied as harbor_shared_catalog to the separate Harbor project bcfyarjruesiayceangf.
-- A separate Harbor project uses Supabase Auth; no payload storage bucket.
begin;
create table public.harbor_items (
 id uuid primary key default gen_random_uuid(),
 user_id uuid not null references auth.users(id) on delete cascade,
 name text not null default 'Saved link' check (length(name) between 1 and 512),
 source text not null check (length(source) between 1 and 16000),
 kind text not null check(kind in ('magnet','http','torrent')),
 metadata_state text not null default 'pending' check(metadata_state in ('pending','ready','error')),
 files jsonb not null default '[]' check(jsonb_typeof(files)='array' and jsonb_array_length(files)<=10000),
 total_bytes bigint check(total_bytes between 0 and 9007199254740991),
 torrent_metadata text check(octet_length(torrent_metadata)<=5592408), -- base64 .torrent metadata only, not file payload
 created_at timestamptz not null default now(),
 updated_at timestamptz not null default now(),
 unique(user_id,id)
);
create index harbor_items_owner_created on public.harbor_items(user_id,created_at desc);
create table public.harbor_devices (
 id uuid primary key default gen_random_uuid(),
 user_id uuid not null references auth.users(id) on delete cascade,
 name text not null check(length(name) between 1 and 80),
 kind text not null check(kind in ('android','mac','browser')),
 last_seen_at timestamptz not null default now(),
 created_at timestamptz not null default now(),
 updated_at timestamptz not null default now(),
 unique(user_id,id)
);
create index harbor_devices_owner_seen on public.harbor_devices(user_id,last_seen_at);
create table public.harbor_copies (
 id uuid primary key default gen_random_uuid(),
 user_id uuid not null references auth.users(id) on delete cascade,
 item_id uuid not null,
 device_id uuid not null,
 state text not null check(state in ('queued','downloading','paused','complete','error')),
 completed_bytes bigint not null default 0 check(completed_bytes between 0 and 9007199254740991),
 total_bytes bigint check(total_bytes between 0 and 9007199254740991),
 speed_bytes bigint not null default 0 check(speed_bytes between 0 and 9007199254740991),
 created_at timestamptz not null default now(),
 updated_at timestamptz not null default now(),
 foreign key(user_id,item_id) references public.harbor_items(user_id,id) on delete cascade,
 foreign key(user_id,device_id) references public.harbor_devices(user_id,id) on delete cascade,
 unique(user_id,item_id,device_id),
 check(total_bytes is null or completed_bytes<=total_bytes),
 check(state<>'complete' or (total_bytes is not null and completed_bytes=total_bytes))
);
create index harbor_copies_item on public.harbor_copies(user_id,item_id);
create index harbor_copies_device on public.harbor_copies(user_id,device_id);
create table public.harbor_commands (
 id uuid primary key default gen_random_uuid(),
 user_id uuid not null references auth.users(id) on delete cascade,
 item_id uuid not null,
 device_id uuid not null,
 action text not null check(action in ('fetch_metadata','download','pause','resume')),
 state text not null default 'pending' check(state in ('pending','accepted','done','error','cancelled')),
 created_at timestamptz not null default now(),
 updated_at timestamptz not null default now(),
 foreign key(user_id,item_id) references public.harbor_items(user_id,id) on delete cascade,
 foreign key(user_id,device_id) references public.harbor_devices(user_id,id) on delete cascade
);
create index harbor_commands_pending on public.harbor_commands(user_id,device_id,state,created_at);
-- No anonymous access. Ownership remains enforced for every operation.
alter table public.harbor_items enable row level security;
alter table public.harbor_devices enable row level security;
alter table public.harbor_copies enable row level security;
alter table public.harbor_commands enable row level security;
revoke all on public.harbor_items,public.harbor_devices,public.harbor_copies,public.harbor_commands from anon;
grant select,insert,update,delete on public.harbor_items,public.harbor_devices,public.harbor_copies,public.harbor_commands to authenticated;
create policy items_owner on public.harbor_items for all to authenticated using((select auth.uid())=user_id) with check((select auth.uid())=user_id);
create policy devices_owner on public.harbor_devices for all to authenticated using((select auth.uid())=user_id) with check((select auth.uid())=user_id);
create policy copies_owner on public.harbor_copies for all to authenticated using((select auth.uid())=user_id) with check((select auth.uid())=user_id);
create policy commands_owner on public.harbor_commands for all to authenticated using((select auth.uid())=user_id) with check((select auth.uid())=user_id);
commit;
