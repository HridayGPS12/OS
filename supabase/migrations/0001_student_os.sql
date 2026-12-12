-- Production schema reference for Supabase. The local Next.js app currently uses SQLite.
create extension if not exists pgcrypto;
create extension if not exists vector;

create table if not exists public.profiles (
  id uuid primary key references auth.users(id) on delete cascade,
  display_name text not null default '', email text,
  role text not null default 'student' check (role in ('student','admin')),
  education_level text, board text, grade text, language text default 'en',
  created_at timestamptz not null default now(), updated_at timestamptz not null default now()
);

create or replace function public.create_student_profile()
returns trigger language plpgsql security definer set search_path = '' as $$
begin
  insert into public.profiles(id, display_name, email)
  values(new.id, coalesce(new.raw_user_meta_data ->> 'name',''), new.email)
  on conflict (id) do nothing;
  return new;
end; $$;
drop trigger if exists on_auth_user_created_student_profile on auth.users;
create trigger on_auth_user_created_student_profile after insert on auth.users
for each row execute procedure public.create_student_profile();

create table if not exists public.subjects (
  id uuid primary key default gen_random_uuid(), user_id uuid not null references auth.users(id) on delete cascade,
  name text not null, color text, created_at timestamptz not null default now(), unique(user_id,name), unique(id,user_id)
);
create table if not exists public.chapters (
  id uuid primary key default gen_random_uuid(), user_id uuid not null references auth.users(id) on delete cascade,
  subject_id uuid not null, name text not null, sort_order int not null default 0, created_at timestamptz not null default now(),
  unique(id,user_id), foreign key(subject_id,user_id) references public.subjects(id,user_id) on delete cascade
);
create table if not exists public.topics (
  id uuid primary key default gen_random_uuid(), user_id uuid not null references auth.users(id) on delete cascade,
  chapter_id uuid not null, name text not null, status text not null default 'not_started' check(status in ('not_started','learning','completed','needs_revision')),
  mastery numeric(5,2), updated_at timestamptz not null default now(),
  foreign key(chapter_id,user_id) references public.chapters(id,user_id) on delete cascade
);
create table if not exists public.exams (
  id uuid primary key default gen_random_uuid(), user_id uuid not null references auth.users(id) on delete cascade,
  subject_id uuid references public.subjects(id) on delete set null, title text not null, exam_date date not null,
  exam_type text, board text, created_at timestamptz not null default now()
);
create table if not exists public.tasks (
  id uuid primary key default gen_random_uuid(), user_id uuid not null references auth.users(id) on delete cascade,
  subject_id uuid references public.subjects(id) on delete set null, title text not null, description text,
  due_at timestamptz, priority text not null default 'medium' check(priority in ('low','medium','high')),
  status text not null default 'open' check(status in ('open','completed','rescheduled')),
  recurrence jsonb, reminder_at timestamptz, created_at timestamptz not null default now(), updated_at timestamptz not null default now()
);
create table if not exists public.study_schedules (
  id uuid primary key default gen_random_uuid(), user_id uuid not null references auth.users(id) on delete cascade,
  subject_id uuid references public.subjects(id) on delete set null, topic_id uuid references public.topics(id) on delete set null,
  title text not null, starts_at timestamptz not null, ends_at timestamptz not null,
  status text not null default 'planned' check(status in ('planned','completed','missed','rescheduled')),
  kind text not null default 'study', created_at timestamptz not null default now(), check(ends_at > starts_at)
);
create table if not exists public.study_sessions (
  id uuid primary key default gen_random_uuid(), user_id uuid not null references auth.users(id) on delete cascade,
  subject_id uuid references public.subjects(id) on delete set null, topic_id uuid references public.topics(id) on delete set null,
  started_at timestamptz not null, ended_at timestamptz, duration_seconds int not null default 0 check(duration_seconds >= 0),
  session_type text not null default 'focus', created_at timestamptz not null default now()
);

create table if not exists public.documents (
  id uuid primary key default gen_random_uuid(), user_id uuid not null references auth.users(id) on delete cascade,
  subject_id uuid references public.subjects(id) on delete set null, name text not null, mime_type text not null,
  size_bytes bigint not null check(size_bytes between 1 and 52428800), storage_path text not null,
  processing_status text not null default 'queued' check(processing_status in ('queued','processing','ready','failed')),
  page_count int, sha256 text, created_at timestamptz not null default now(), unique(id,user_id)
);
create table if not exists public.document_chunks (
  id uuid primary key default gen_random_uuid(), user_id uuid not null references auth.users(id) on delete cascade,
  document_id uuid not null, page_number int, chunk_index int not null, content text not null,
  embedding vector(768), created_at timestamptz not null default now(),
  foreign key(document_id,user_id) references public.documents(id,user_id) on delete cascade
);
create index if not exists document_chunks_embedding_idx on public.document_chunks using hnsw (embedding vector_cosine_ops);
create index if not exists document_chunks_doc_idx on public.document_chunks(user_id,document_id,page_number);

create table if not exists public.conversations (
  id uuid primary key default gen_random_uuid(), user_id uuid not null references auth.users(id) on delete cascade,
  title text not null default 'Study conversation', kind text not null default 'tutor', created_at timestamptz not null default now()
);
create table if not exists public.messages (
  id uuid primary key default gen_random_uuid(), user_id uuid not null references auth.users(id) on delete cascade,
  conversation_id uuid not null references public.conversations(id) on delete cascade,
  role text not null check(role in ('user','assistant')), content text not null, sources jsonb not null default '[]', created_at timestamptz not null default now()
);
create table if not exists public.generated_summaries (
  id uuid primary key default gen_random_uuid(), user_id uuid not null references auth.users(id) on delete cascade,
  document_id uuid references public.documents(id) on delete set null, title text not null, content text not null,
  language text, created_at timestamptz not null default now()
);
create table if not exists public.quizzes (
  id uuid primary key default gen_random_uuid(), user_id uuid not null references auth.users(id) on delete cascade,
  subject_id uuid references public.subjects(id) on delete set null, chapter_id uuid references public.chapters(id) on delete set null,
  title text not null, settings jsonb not null default '{}', created_at timestamptz not null default now()
);
create table if not exists public.questions (
  id uuid primary key default gen_random_uuid(), user_id uuid not null references auth.users(id) on delete cascade,
  quiz_id uuid not null references public.quizzes(id) on delete cascade, kind text not null, prompt text not null,
  choices jsonb, answer_key jsonb, explanation text, rubric jsonb, points numeric(6,2) not null default 1,
  sort_order int not null default 0
);
create table if not exists public.quiz_attempts (
  id uuid primary key default gen_random_uuid(), user_id uuid not null references auth.users(id) on delete cascade,
  quiz_id uuid not null references public.quizzes(id) on delete cascade, started_at timestamptz not null default now(),
  submitted_at timestamptz, score numeric(7,2), max_score numeric(7,2), accuracy numeric(5,2), ai_evaluation jsonb
);
create table if not exists public.attempt_answers (
  id uuid primary key default gen_random_uuid(), user_id uuid not null references auth.users(id) on delete cascade,
  attempt_id uuid not null references public.quiz_attempts(id) on delete cascade,
  question_id uuid not null references public.questions(id) on delete cascade,
  answer jsonb, awarded_points numeric(6,2), feedback text, unique(attempt_id,question_id)
);
create table if not exists public.flashcards (
  id uuid primary key default gen_random_uuid(), user_id uuid not null references auth.users(id) on delete cascade,
  subject_id uuid references public.subjects(id) on delete set null, chapter_id uuid references public.chapters(id) on delete set null,
  question text not null, answer text not null, interval_days int not null default 0,
  ease_factor numeric(4,2) not null default 2.5, due_at timestamptz not null default now(), last_reviewed_at timestamptz,
  created_at timestamptz not null default now()
);
create table if not exists public.revision_schedules (
  id uuid primary key default gen_random_uuid(), user_id uuid not null references auth.users(id) on delete cascade,
  topic_id uuid not null references public.topics(id) on delete cascade, due_at timestamptz not null,
  reason text, status text not null default 'scheduled' check(status in ('scheduled','complete','dismissed')),
  created_at timestamptz not null default now()
);
create table if not exists public.performance_records (
  id uuid primary key default gen_random_uuid(), user_id uuid not null references auth.users(id) on delete cascade,
  subject_id uuid references public.subjects(id) on delete set null, topic_id uuid references public.topics(id) on delete set null,
  source text not null, score numeric(7,2), max_score numeric(7,2), duration_seconds int, recorded_at timestamptz not null default now(), metadata jsonb not null default '{}'
);
create table if not exists public.notifications (
  id uuid primary key default gen_random_uuid(), user_id uuid not null references auth.users(id) on delete cascade,
  title text not null, body text not null, kind text not null, read_at timestamptz, created_at timestamptz not null default now()
);

create table if not exists public.ai_usage (
  id uuid primary key default gen_random_uuid(), user_id uuid not null references auth.users(id) on delete cascade,
  feature text not null, provider text not null, model text not null, input_tokens int not null default 0,
  output_tokens int not null default 0, estimated_cost_usd numeric(12,6) not null default 0,
  status text not null default 'complete', created_at timestamptz not null default now()
);
create table if not exists public.ai_credit_ledger (
  id uuid primary key default gen_random_uuid(), user_id uuid not null references auth.users(id) on delete cascade,
  amount int not null, reason text not null, usage_id uuid references public.ai_usage(id) on delete set null,
  created_at timestamptz not null default now()
);
-- Per-student overrides are managed only by the trusted server/admin API.
create table if not exists public.user_ai_limits (
  user_id uuid primary key references auth.users(id) on delete cascade,
  daily_limit int check(daily_limit is null or daily_limit between 0 and 1000),
  monthly_limit int check(monthly_limit is null or monthly_limit between 0 and 100000),
  updated_at timestamptz not null default now()
);
alter table public.user_ai_limits enable row level security;
-- This table is readable/writable by a trusted server using the service role only.
create table if not exists public.system_settings (
  key text primary key, value jsonb not null, updated_at timestamptz not null default now()
);

create table if not exists public.study_groups (
  id uuid primary key default gen_random_uuid(), user_id uuid not null references auth.users(id) on delete cascade,
  name text not null, description text, visibility text not null default 'private' check(visibility in ('private','public')),
  created_at timestamptz not null default now()
);
create table if not exists public.group_members (
  group_id uuid not null references public.study_groups(id) on delete cascade,
  user_id uuid not null references auth.users(id) on delete cascade,
  role text not null default 'member' check(role in ('owner','moderator','member')),
  joined_at timestamptz not null default now(), primary key(group_id,user_id)
);
create or replace function public.is_group_member(p_group uuid, p_user uuid)
returns boolean language sql stable security definer set search_path = public as $$
  select exists(select 1 from public.group_members where group_id=p_group and user_id=p_user)
$$;
create or replace function public.add_group_owner_membership()
returns trigger language plpgsql security definer set search_path = public as $$
begin
  insert into public.group_members(group_id,user_id,role) values(new.id,new.user_id,'owner') on conflict do nothing;
  return new;
end; $$;
drop trigger if exists add_study_group_owner_membership on public.study_groups;
create trigger add_study_group_owner_membership after insert on public.study_groups
for each row execute procedure public.add_group_owner_membership();
create table if not exists public.shared_materials (
  id uuid primary key default gen_random_uuid(), user_id uuid not null references auth.users(id) on delete cascade,
  group_id uuid not null references public.study_groups(id) on delete cascade,
  title text not null, kind text not null, storage_path text, content text, created_at timestamptz not null default now()
);
create table if not exists public.group_posts (
  id uuid primary key default gen_random_uuid(), user_id uuid not null references auth.users(id) on delete cascade,
  group_id uuid not null references public.study_groups(id) on delete cascade,
  content text not null, parent_id uuid references public.group_posts(id) on delete cascade, created_at timestamptz not null default now()
);
create table if not exists public.reports (
  id uuid primary key default gen_random_uuid(), user_id uuid not null references auth.users(id) on delete cascade,
  target_kind text not null, target_id uuid not null, reason text not null,
  status text not null default 'open' check(status in ('open','reviewing','resolved','dismissed')), created_at timestamptz not null default now()
);
create table if not exists public.moderation_actions (
  id uuid primary key default gen_random_uuid(), moderator_id uuid not null references auth.users(id) on delete cascade,
  report_id uuid references public.reports(id) on delete set null, action text not null, notes text, created_at timestamptz not null default now()
);

create index if not exists tasks_owner_due_idx on public.tasks(user_id,due_at);
create index if not exists schedules_owner_time_idx on public.study_schedules(user_id,starts_at);
create index if not exists usage_owner_date_idx on public.ai_usage(user_id,created_at desc);
create index if not exists flashcards_due_idx on public.flashcards(user_id,due_at);
create index if not exists notifications_unread_idx on public.notifications(user_id,created_at desc) where read_at is null;
create index if not exists messages_conversation_idx on public.messages(user_id,conversation_id,created_at);
create index if not exists attempts_owner_idx on public.quiz_attempts(user_id,submitted_at desc);
create index if not exists group_posts_group_idx on public.group_posts(group_id,created_at);

-- Apply owner-only policies to student records. Cross-tenant queries return no rows.
do $$
declare t text;
begin
  foreach t in array array[
    'subjects','chapters','topics','exams','tasks','study_schedules','study_sessions',
    'documents','document_chunks','conversations','messages','generated_summaries','quizzes',
    'questions','quiz_attempts','attempt_answers','flashcards','revision_schedules',
    'performance_records','notifications','ai_usage','ai_credit_ledger','reports'
  ] loop
    execute format('alter table public.%I enable row level security', t);
    execute format('create policy %I on public.%I for all using (user_id = auth.uid()) with check (user_id = auth.uid())', t || '_owner', t);
  end loop;
end $$;

alter table public.profiles enable row level security;
create policy profiles_read_self on public.profiles for select using (id=auth.uid());
create policy profiles_insert_self on public.profiles for insert with check (id=auth.uid() and role='student');
create policy profiles_update_self on public.profiles for update using (id=auth.uid()) with check (id=auth.uid() and role='student');

alter table public.system_settings enable row level security;
-- No authenticated-user policy by design. Use trusted server-side service_role access only.

alter table public.study_groups enable row level security;
create policy groups_read_public_or_member on public.study_groups for select using (
  visibility='public' or user_id=auth.uid() or public.is_group_member(id,auth.uid())
);
create policy groups_insert_owner on public.study_groups for insert with check(user_id=auth.uid());
create policy groups_update_owner on public.study_groups for update using(user_id=auth.uid()) with check(user_id=auth.uid());
create policy groups_delete_owner on public.study_groups for delete using(user_id=auth.uid());

alter table public.group_members enable row level security;
create policy members_read_group on public.group_members for select using (
  user_id=auth.uid() or public.is_group_member(group_members.group_id,auth.uid())
);
create policy members_join_self on public.group_members for insert with check (
  user_id=auth.uid() and exists(select 1 from public.study_groups g where g.id=group_members.group_id and g.visibility='public')
);
create policy members_leave_self on public.group_members for delete using(user_id=auth.uid());

alter table public.shared_materials enable row level security;
create policy shared_read_members on public.shared_materials for select using (
  user_id=auth.uid() or public.is_group_member(group_id,auth.uid())
);
create policy shared_write_owner_member on public.shared_materials for insert with check (
  user_id=auth.uid() and public.is_group_member(group_id,auth.uid())
);
create policy shared_delete_owner on public.shared_materials for delete using(user_id=auth.uid());

alter table public.group_posts enable row level security;
create policy posts_read_members on public.group_posts for select using (
  public.is_group_member(group_id,auth.uid())
);
create policy posts_create_members on public.group_posts for insert with check (
  user_id=auth.uid() and public.is_group_member(group_id,auth.uid())
);
create policy posts_delete_author on public.group_posts for delete using(user_id=auth.uid());

alter table public.moderation_actions enable row level security;
-- Moderation actions are intentionally unavailable to student clients; administrators use the service role.
