-- ============================================================
-- FLIP LAB STUDIO v2 — Complete Schema, Auth Trigger, Storage & RPCs
-- Safe to run in Supabase SQL Editor (idempotent)
-- ============================================================

-- 1. TABLES
create table if not exists public.profiles (
  id uuid references auth.users on delete cascade primary key,
  handle text unique not null,
  country_code text default 'EU',
  is_admin boolean default false,
  created_at timestamptz default now()
);

create table if not exists public.samples (
  id uuid default gen_random_uuid() primary key,
  day_number serial,
  title text not null,
  original_artist text,
  bpm integer,
  musical_key text,
  audio_url text not null,
  publish_at timestamptz not null,
  submissions_close_at timestamptz not null,
  voting_close_at timestamptz not null,
  created_at timestamptz default now()
);

create table if not exists public.sample_downloads (
  user_id uuid references public.profiles(id) on delete cascade,
  sample_id uuid references public.samples(id) on delete cascade,
  downloaded_at timestamptz default now(),
  primary key (user_id, sample_id)
);

create table if not exists public.submissions (
  id uuid default gen_random_uuid() primary key,
  sample_id uuid references public.samples(id) on delete cascade not null,
  user_id uuid references public.profiles(id) on delete cascade not null,
  audio_url text not null,
  duration_sec integer not null check (duration_sec between 15 and 95),
  is_speedrun boolean default false,
  elo_rating integer default 1200,
  matches_played integer default 0,
  created_at timestamptz default now(),
  unique (sample_id, user_id)
);

create table if not exists public.votes (
  id uuid default gen_random_uuid() primary key,
  sample_id uuid references public.samples(id) on delete cascade not null,
  voter_id uuid references public.profiles(id) on delete cascade not null,
  winner_id uuid references public.submissions(id) on delete cascade not null,
  loser_id uuid references public.submissions(id) on delete cascade not null,
  created_at timestamptz default now(),
  check (winner_id <> loser_id)
);

-- 2. ENABLE RLS
alter table public.profiles enable row level security;
alter table public.samples enable row level security;
alter table public.sample_downloads enable row level security;
alter table public.submissions enable row level security;
alter table public.votes enable row level security;

-- 3. RLS POLICIES (drop first to keep script re-runnable)
drop policy if exists "Public profiles are viewable by everyone" on public.profiles;
create policy "Public profiles are viewable by everyone"
  on public.profiles for select using (true);

drop policy if exists "Users can update own profile" on public.profiles;
create policy "Users can update own profile"
  on public.profiles for update
  using (auth.uid() = id)
  with check (auth.uid() = id and is_admin = (select is_admin from public.profiles where id = auth.uid()));

drop policy if exists "Published samples are viewable by everyone" on public.samples;
create policy "Published samples are viewable by everyone"
  on public.samples for select using (
    publish_at <= now()
    or exists (select 1 from public.profiles where id = auth.uid() and is_admin = true)
  );

drop policy if exists "Admins can manage samples" on public.samples;
create policy "Admins can manage samples"
  on public.samples for all using (
    exists (select 1 from public.profiles where id = auth.uid() and is_admin = true)
  );

drop policy if exists "Users can view own downloads" on public.sample_downloads;
create policy "Users can view own downloads"
  on public.sample_downloads for select using (auth.uid() = user_id);

drop policy if exists "Submissions are viewable by everyone" on public.submissions;
create policy "Submissions are viewable by everyone"
  on public.submissions for select using (true);

drop policy if exists "Users can view own votes" on public.votes;
create policy "Users can view own votes"
  on public.votes for select using (auth.uid() = voter_id);

-- 4. AUTO-CREATE PROFILE ON SIGN UP (Discord / Google OAuth)
create or replace function public.handle_new_user()
returns trigger
language plpgsql
security definer set search_path = public
as $$
declare
  base_handle text;
begin
  base_handle := coalesce(
    new.raw_user_meta_data->>'preferred_username',
    new.raw_user_meta_data->>'user_name',
    split_part(coalesce(new.email, 'producer'), '@', 1)
  );
  base_handle := regexp_replace(lower(base_handle), '[^a-z0-9_]', '', 'g');
  if length(base_handle) < 3 then
    base_handle := 'producer';
  end if;

  insert into public.profiles (id, handle)
  values (new.id, left(base_handle, 16) || '_' || substr(md5(new.id::text), 1, 4))
  on conflict (id) do nothing;

  return new;
end;
$$;

drop trigger if exists on_auth_user_created on auth.users;
create trigger on_auth_user_created
  after insert on auth.users
  for each row execute procedure public.handle_new_user();

-- 5. STORAGE BUCKETS & POLICIES
insert into storage.buckets (id, name, public)
values ('samples', 'samples', true)
on conflict (id) do nothing;

insert into storage.buckets (id, name, public)
values ('flips', 'flips', true)
on conflict (id) do nothing;

drop policy if exists "Public read samples" on storage.objects;
create policy "Public read samples"
  on storage.objects for select using (bucket_id = 'samples');

drop policy if exists "Admins upload samples" on storage.objects;
create policy "Admins upload samples"
  on storage.objects for insert with check (
    bucket_id = 'samples'
    and exists (select 1 from public.profiles where id = auth.uid() and is_admin = true)
  );

drop policy if exists "Public read flips" on storage.objects;
create policy "Public read flips"
  on storage.objects for select using (bucket_id = 'flips');

drop policy if exists "Auth users upload own flips" on storage.objects;
create policy "Auth users upload own flips"
  on storage.objects for insert with check (
    bucket_id = 'flips'
    and auth.uid()::text = (storage.foldername(name))[1]
  );

-- 6. SECURE RPC FUNCTIONS

-- A. Record download timestamp (starts <60m Speedrun clock)
create or replace function public.record_sample_download(p_sample_id uuid)
returns timestamptz
language plpgsql
security definer
as $$
declare
  v_ts timestamptz;
begin
  if auth.uid() is null then
    raise exception 'Authentication required';
  end if;

  insert into public.sample_downloads (user_id, sample_id)
  values (auth.uid(), p_sample_id)
  on conflict (user_id, sample_id) do nothing;

  select downloaded_at into v_ts
  from public.sample_downloads
  where user_id = auth.uid() and sample_id = p_sample_id;

  return v_ts;
end;
$$;

-- B. Submit flip (server-side <60m Speedrun calculation & window check)
create or replace function public.submit_flip(
  p_sample_id uuid,
  p_audio_url text,
  p_duration_sec integer
)
returns public.submissions
language plpgsql
security definer
as $$
declare
  v_dl timestamptz;
  v_close timestamptz;
  v_is_speedrun boolean := false;
  v_sub public.submissions;
begin
  if auth.uid() is null then
    raise exception 'Authentication required';
  end if;

  select submissions_close_at into v_close from public.samples where id = p_sample_id;
  if v_close is null or now() > v_close then
    raise exception 'Submission window is closed for this sample';
  end if;

  select downloaded_at into v_dl
  from public.sample_downloads
  where user_id = auth.uid() and sample_id = p_sample_id;

  if v_dl is not null and extract(epoch from (now() - v_dl)) <= 3600 then
    v_is_speedrun := true;
  end if;

  insert into public.submissions (sample_id, user_id, audio_url, duration_sec, is_speedrun)
  values (p_sample_id, auth.uid(), p_audio_url, p_duration_sec, v_is_speedrun)
  returning * into v_sub;

  return v_sub;
end;
$$;

-- C. Fetch anonymous Blind A/B pair (excludes own submission & repeats)
create or replace function public.get_ab_pair(p_sample_id uuid)
returns table (
  id uuid,
  audio_url text,
  duration_sec integer,
  is_speedrun boolean
)
language plpgsql
security definer
as $$
begin
  return query
  select s.id, s.audio_url, s.duration_sec, s.is_speedrun
  from public.submissions s
  where s.sample_id = p_sample_id
    and (auth.uid() is null or s.user_id <> auth.uid())
  order by s.matches_played asc, random()
  limit 2;
end;
$$;

-- D. Cast Blind A/B vote & update Elo atomically
create or replace function public.cast_ab_vote(
  p_sample_id uuid,
  p_winner_id uuid,
  p_loser_id uuid
)
returns jsonb
language plpgsql
security definer
as $$
declare
  v_w_elo integer;
  v_l_elo integer;
  v_w_user uuid;
  v_l_user uuid;
  v_expected float;
  v_delta integer;
  v_votes_count integer;
  v_k constant float := 32.0;
begin
  if auth.uid() is null then
    raise exception 'Sign in to vote';
  end if;

  select elo_rating, user_id into v_w_elo, v_w_user
  from public.submissions where id = p_winner_id and sample_id = p_sample_id for update;

  select elo_rating, user_id into v_l_elo, v_l_user
  from public.submissions where id = p_loser_id and sample_id = p_sample_id for update;

  if v_w_elo is null or v_l_elo is null then
    raise exception 'Invalid submissions';
  end if;

  if v_w_user = auth.uid() or v_l_user = auth.uid() then
    raise exception 'Cannot vote on your own flip';
  end if;

  v_expected := 1.0 / (1.0 + power(10.0, (v_l_elo - v_w_elo)::float / 400.0));
  v_delta := round(v_k * (1.0 - v_expected));

  insert into public.votes (sample_id, voter_id, winner_id, loser_id)
  values (p_sample_id, auth.uid(), p_winner_id, p_loser_id);

  update public.submissions
  set elo_rating = elo_rating + v_delta, matches_played = matches_played + 1
  where id = p_winner_id;

  update public.submissions
  set elo_rating = elo_rating - v_delta, matches_played = matches_played + 1
  where id = p_loser_id;

  select count(*) into v_votes_count
  from public.votes where sample_id = p_sample_id and voter_id = auth.uid();

  return jsonb_build_object(
    'delta', v_delta,
    'votes_cast', v_votes_count
  );
end;
$$;

-- E. Fetch Leaderboard (gated by >= 3 votes while voting is open)
create or replace function public.get_leaderboard(p_sample_id uuid)
returns table (
  submission_id uuid,
  handle text,
  country_code text,
  elo_rating integer,
  matches_played integer,
  is_speedrun boolean,
  audio_url text,
  is_mine boolean
)
language plpgsql
security definer
as $$
declare
  v_voting_close timestamptz;
  v_votes_cast integer := 0;
begin
  select voting_close_at into v_voting_close from public.samples where id = p_sample_id;

  if auth.uid() is not null then
    select count(*) into v_votes_cast
    from public.votes where sample_id = p_sample_id and voter_id = auth.uid();
  end if;

  if v_voting_close > now() and v_votes_cast < 3 then
    raise exception 'Cast at least 3 votes to unlock live standings';
  end if;

  return query
  select
    s.id as submission_id,
    p.handle,
    p.country_code,
    s.elo_rating,
    s.matches_played,
    s.is_speedrun,
    s.audio_url,
    (s.user_id = auth.uid()) as is_mine
  from public.submissions s
  join public.profiles p on p.id = s.user_id
  where s.sample_id = p_sample_id
  order by s.elo_rating desc, s.created_at asc;
end;
$$;
