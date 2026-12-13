-- ============================================================
-- FLIP LAB STUDIO — Supabase Schema, RLS & Secure RPCs
-- Paste this into Supabase -> SQL Editor -> Run
-- ============================================================

-- 1. PROFILES
create table if not exists public.profiles (
  id uuid references auth.users on delete cascade primary key,
  handle text unique not null,
  country_code text default 'EU',
  is_admin boolean default false,
  created_at timestamptz default now()
);

alter table public.profiles enable row level security;

create policy "Public profiles are viewable by everyone"
  on public.profiles for select using (true);

create policy "Users can update own profile"
  on public.profiles for update using (auth.uid() = id);

-- 2. SAMPLES (Weekly admin queue)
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

alter table public.samples enable row level security;

create policy "Published samples are viewable by everyone"
  on public.samples for select using (publish_at <= now());

create policy "Admins can manage samples"
  on public.samples for all using (
    exists (select 1 from public.profiles where id = auth.uid() and is_admin = true)
  );

-- 3. SAMPLE DOWNLOADS (Server-side Speedrun <60m tracking)
create table if not exists public.sample_downloads (
  user_id uuid references public.profiles(id) on delete cascade,
  sample_id uuid references public.samples(id) on delete cascade,
  downloaded_at timestamptz default now(),
  primary key (user_id, sample_id)
);

alter table public.sample_downloads enable row level security;

create policy "Users can view own downloads"
  on public.sample_downloads for select using (auth.uid() = user_id);

-- 4. SUBMISSIONS (Daily Flips)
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

alter table public.submissions enable row level security;

create policy "Submissions are viewable by everyone"
  on public.submissions for select using (true);

-- 5. VOTES (Blind A/B Battles)
create table if not exists public.votes (
  id uuid default gen_random_uuid() primary key,
  sample_id uuid references public.samples(id) on delete cascade not null,
  voter_id uuid references public.profiles(id) on delete cascade not null,
  winner_id uuid references public.submissions(id) on delete cascade not null,
  loser_id uuid references public.submissions(id) on delete cascade not null,
  created_at timestamptz default now(),
  check (winner_id <> loser_id)
);

alter table public.votes enable row level security;

create policy "Users can view own votes"
  on public.votes for select using (auth.uid() = voter_id);

-- ============================================================
-- SECURE SERVER-SIDE RPC FUNCTIONS (Anti-Cheat)
-- ============================================================

-- A. Register sample download (locks first timestamp for <60m Speedrun)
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

-- B. Submit a flip (auto-calculates is_speedrun on server)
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
  v_is_speedrun boolean := false;
  v_sub public.submissions;
begin
  if auth.uid() is null then
    raise exception 'Authentication required';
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

-- C. Cast Blind A/B Vote & Update Elo atomically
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
  v_expected float;
  v_delta integer;
  v_k constant float := 32.0;
begin
  if auth.uid() is null then
    raise exception 'Authentication required';
  end if;

  select elo_rating into v_w_elo from public.submissions where id = p_winner_id and sample_id = p_sample_id for update;
  select elo_rating into v_l_elo from public.submissions where id = p_loser_id and sample_id = p_sample_id for update;

  if v_w_elo is null or v_l_elo is null then
    raise exception 'Invalid submissions';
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

  return jsonb_build_object(
    'delta', v_delta,
    'winner_elo', v_w_elo + v_delta,
    'loser_elo', v_l_elo - v_delta
  );
end;
$$;
