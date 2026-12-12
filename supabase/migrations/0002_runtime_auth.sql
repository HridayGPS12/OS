-- Runtime tables used by the current Next.js server. The earlier learning schema remains
-- available for future modules; these tables use the app's email-verification auth flow.
create table if not exists public.os_users (
  id uuid primary key,
  name text not null check (char_length(name) between 2 and 60),
  email text not null unique,
  password_hash text not null,
  email_verified_at timestamptz,
  role text not null default 'student' check (role in ('student','admin')),
  created_at timestamptz not null default now()
);

create table if not exists public.os_sessions (
  token_hash text primary key,
  user_id uuid not null references public.os_users(id) on delete cascade,
  expires_at bigint not null,
  created_at timestamptz not null default now()
);
create index if not exists os_sessions_user_idx on public.os_sessions(user_id);

create table if not exists public.os_email_verification_tokens (
  id uuid primary key,
  user_id uuid not null references public.os_users(id) on delete cascade,
  token_hash text not null unique,
  expires_at bigint not null,
  used_at timestamptz,
  created_at timestamptz not null default now()
);
create index if not exists os_verification_user_created_idx on public.os_email_verification_tokens(user_id, created_at desc);

create table if not exists public.os_auth_rate_limits (
  identifier_hash text not null,
  action text not null,
  attempts integer not null check (attempts >= 0),
  window_started bigint not null,
  primary key (identifier_hash, action)
);

create table if not exists public.os_tasks (
  id uuid primary key,
  user_id uuid not null references public.os_users(id) on delete cascade,
  title text not null check (char_length(title) between 1 and 180),
  subject text not null default 'General',
  due_date date,
  priority text not null default 'Medium' check (priority in ('Low','Medium','High')),
  completed boolean not null default false,
  created_at timestamptz not null default now()
);
create index if not exists os_tasks_owner_due_idx on public.os_tasks(user_id, completed, due_date);

create table if not exists public.os_ai_usage (
  id uuid primary key,
  user_id uuid not null references public.os_users(id) on delete cascade,
  feature text not null,
  input_tokens integer not null default 0 check (input_tokens >= 0),
  output_tokens integer not null default 0 check (output_tokens >= 0),
  provider text not null check (provider in ('gemini','openrouter')),
  model text not null,
  status text not null default 'pending' check (status in ('pending','complete','failed')),
  created_at timestamptz not null default now()
);
create index if not exists os_ai_usage_user_created_idx on public.os_ai_usage(user_id, created_at desc);
create index if not exists os_ai_usage_provider_created_idx on public.os_ai_usage(provider, created_at desc);

create table if not exists public.os_library_items (
  id uuid primary key,
  user_id uuid not null references public.os_users(id) on delete cascade,
  title text not null,
  kind text not null,
  content text not null,
  created_at timestamptz not null default now()
);
create index if not exists os_library_owner_created_idx on public.os_library_items(user_id, created_at desc);

create table if not exists public.os_user_ai_limits (
  user_id uuid primary key references public.os_users(id) on delete cascade,
  daily_limit integer check (daily_limit is null or daily_limit between 0 and 1000),
  monthly_limit integer check (monthly_limit is null or monthly_limit between 0 and 100000),
  updated_at timestamptz not null default now()
);

-- Revoke broad default API access. Students use only the owner-scoped policies below;
-- account/session/verification and quota writes stay on the server's private DB connection.
alter table public.os_users enable row level security;
alter table public.os_sessions enable row level security;
alter table public.os_email_verification_tokens enable row level security;
alter table public.os_auth_rate_limits enable row level security;
alter table public.os_tasks enable row level security;
alter table public.os_ai_usage enable row level security;
alter table public.os_library_items enable row level security;
alter table public.os_user_ai_limits enable row level security;

revoke all on public.os_users, public.os_sessions, public.os_email_verification_tokens,
  public.os_auth_rate_limits, public.os_tasks, public.os_ai_usage, public.os_library_items,
  public.os_user_ai_limits from anon, authenticated;

grant usage on schema public to authenticated;
grant select, insert, update, delete on public.os_tasks, public.os_library_items to authenticated;
grant select on public.os_ai_usage, public.os_user_ai_limits to authenticated;

create policy os_tasks_owner on public.os_tasks
  for all to authenticated
  using ((select auth.uid()) = user_id)
  with check ((select auth.uid()) = user_id);

create policy os_library_owner on public.os_library_items
  for all to authenticated
  using ((select auth.uid()) = user_id)
  with check ((select auth.uid()) = user_id);

create policy os_ai_usage_read_owner on public.os_ai_usage
  for select to authenticated
  using ((select auth.uid()) = user_id);

create policy os_user_ai_limits_read_owner on public.os_user_ai_limits
  for select to authenticated
  using ((select auth.uid()) = user_id);