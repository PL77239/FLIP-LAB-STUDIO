-- ============================================================
-- FLIP LAB STUDIO v3 — Playable battle loop
-- Run this in Supabase -> SQL Editor after schema_v2.sql
-- Idempotent: safe to re-run
-- ============================================================

-- 1. VOTE INTEGRITY
alter table public.votes
  add column if not exists pair_lo uuid,
  add column if not exists pair_hi uuid;

update public.votes
set
  pair_lo = least(winner_id, loser_id),
  pair_hi = greatest(winner_id, loser_id)
where pair_lo is null or pair_hi is null;

create unique index if not exists votes_unique_pair_per_voter
  on public.votes (sample_id, voter_id, pair_lo, pair_hi);

create index if not exists votes_sample_voter_idx
  on public.votes (sample_id, voter_id);

create index if not exists submissions_sample_matches_idx
  on public.submissions (sample_id, matches_played);

-- 2. BLIND SUBMISSIONS
-- Direct table reads stay limited to the owner, plus everyone after voting closes.
-- Anonymous A/B audio is served only through get_ab_pair.
drop policy if exists "Submissions are viewable by everyone" on public.submissions;
drop policy if exists "Own submissions or closed battles are viewable" on public.submissions;
create policy "Own submissions or closed battles are viewable"
  on public.submissions for select using (
    auth.uid() = user_id
    or exists (
      select 1 from public.samples sm
      where sm.id = submissions.sample_id
        and sm.voting_close_at <= now()
    )
    or exists (
      select 1 from public.profiles p
      where p.id = auth.uid() and p.is_admin = true
    )
  );

-- 3. CYCLE HELPERS
create or replace function public.get_open_sample()
returns public.samples
language sql
stable
security definer
set search_path = public
as $$
  select *
  from public.samples
  where publish_at <= now()
    and voting_close_at > now()
  order by publish_at desc
  limit 1;
$$;

create or replace function public.get_submission_count(p_sample_id uuid)
returns integer
language plpgsql
stable
security definer
set search_path = public
as $$
declare
  v_count integer;
begin
  select count(*) into v_count
  from public.submissions
  where sample_id = p_sample_id;
  return coalesce(v_count, 0);
end;
$$;

-- 4. RECORD DOWNLOAD (starts <60m Speedrun clock, only while submissions are open)
create or replace function public.record_sample_download(p_sample_id uuid)
returns timestamptz
language plpgsql
security definer
set search_path = public
as $$
declare
  v_ts timestamptz;
  v_close timestamptz;
begin
  if auth.uid() is null then
    raise exception 'Sign in to start the Speedrun clock';
  end if;

  select submissions_close_at into v_close
  from public.samples
  where id = p_sample_id and publish_at <= now();

  if v_close is null then
    raise exception 'Sample is not available';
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

-- 5. SUBMIT FLIP
create or replace function public.submit_flip(
  p_sample_id uuid,
  p_audio_url text,
  p_duration_sec integer
)
returns public.submissions
language plpgsql
security definer
set search_path = public
as $$
declare
  v_dl timestamptz;
  v_close timestamptz;
  v_publish timestamptz;
  v_is_speedrun boolean := false;
  v_sub public.submissions;
begin
  if auth.uid() is null then
    raise exception 'Sign in to submit a flip';
  end if;

  if p_duration_sec is null or p_duration_sec < 15 or p_duration_sec > 95 then
    raise exception 'Flip length must be between 15 and 95 seconds';
  end if;

  if p_audio_url is null or length(trim(p_audio_url)) < 12 then
    raise exception 'Missing audio URL';
  end if;

  select submissions_close_at, publish_at
    into v_close, v_publish
  from public.samples
  where id = p_sample_id;

  if v_publish is null or now() < v_publish then
    raise exception 'This sample is not published yet';
  end if;

  if v_close is null or now() > v_close then
    raise exception 'Submission window is closed for this sample';
  end if;

  if exists (
    select 1 from public.submissions
    where sample_id = p_sample_id and user_id = auth.uid()
  ) then
    raise exception 'You already submitted a flip for this sample';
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

-- 6. BLIND A/B PAIR
-- Prefers under-heard flips, skips own work, and skips pairs this voter already judged.
create or replace function public.get_ab_pair(p_sample_id uuid)
returns table (
  id uuid,
  audio_url text,
  duration_sec integer
)
language plpgsql
security definer
set search_path = public
as $$
declare
  v_vote_close timestamptz;
  v_submit_close timestamptz;
begin
  select submissions_close_at, voting_close_at
    into v_submit_close, v_vote_close
  from public.samples
  where id = p_sample_id;

  if v_vote_close is null then
    raise exception 'Sample not found';
  end if;

  if now() < v_submit_close then
    raise exception 'Voting opens after submissions close';
  end if;

  if now() > v_vote_close then
    raise exception 'Voting is closed for this battle';
  end if;

  return query
  with eligible as (
    select s.id, s.audio_url, s.duration_sec, s.matches_played
    from public.submissions s
    where s.sample_id = p_sample_id
      and (auth.uid() is null or s.user_id <> auth.uid())
  ),
  unused_pairs as (
    select
      a.id as a_id,
      b.id as b_id,
      a.matches_played + b.matches_played as heat
    from eligible a
    join eligible b on a.id < b.id
    where auth.uid() is null
       or not exists (
         select 1
         from public.votes v
         where v.sample_id = p_sample_id
           and v.voter_id = auth.uid()
           and v.pair_lo = least(a.id, b.id)
           and v.pair_hi = greatest(a.id, b.id)
       )
    order by heat asc, random()
    limit 1
  ),
  fallback_pair as (
    select
      a.id as a_id,
      b.id as b_id
    from eligible a
    join eligible b on a.id < b.id
    order by (a.matches_played + b.matches_played) asc, random()
    limit 1
  ),
  chosen as (
    select a_id, b_id from unused_pairs
    union all
    select f.a_id, f.b_id
    from fallback_pair f
    where not exists (select 1 from unused_pairs)
  )
  select e.id, e.audio_url, e.duration_sec
  from chosen c
  join eligible e on e.id in (c.a_id, c.b_id);
end;
$$;

-- 7. CAST VOTE
create or replace function public.cast_ab_vote(
  p_sample_id uuid,
  p_winner_id uuid,
  p_loser_id uuid
)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_w_elo integer;
  v_l_elo integer;
  v_w_user uuid;
  v_l_user uuid;
  v_submit_close timestamptz;
  v_vote_close timestamptz;
  v_expected float;
  v_delta integer;
  v_votes_count integer;
  v_pair_lo uuid;
  v_pair_hi uuid;
  v_k constant float := 32.0;
  v_vote_cap constant integer := 20;
begin
  if auth.uid() is null then
    raise exception 'Sign in to vote';
  end if;

  if p_winner_id = p_loser_id then
    raise exception 'Pick two different flips';
  end if;

  select submissions_close_at, voting_close_at
    into v_submit_close, v_vote_close
  from public.samples
  where id = p_sample_id;

  if v_vote_close is null then
    raise exception 'Sample not found';
  end if;
  if now() < v_submit_close then
    raise exception 'Voting opens after submissions close';
  end if;
  if now() > v_vote_close then
    raise exception 'Voting is closed for this battle';
  end if;

  select elo_rating, user_id into v_w_elo, v_w_user
  from public.submissions
  where id = p_winner_id and sample_id = p_sample_id
  for update;

  select elo_rating, user_id into v_l_elo, v_l_user
  from public.submissions
  where id = p_loser_id and sample_id = p_sample_id
  for update;

  if v_w_elo is null or v_l_elo is null then
    raise exception 'Invalid submissions';
  end if;

  if v_w_user = auth.uid() or v_l_user = auth.uid() then
    raise exception 'Cannot vote on your own flip';
  end if;

  select count(*) into v_votes_count
  from public.votes
  where sample_id = p_sample_id and voter_id = auth.uid();

  if v_votes_count >= v_vote_cap then
    raise exception 'Vote limit reached for this battle';
  end if;

  v_pair_lo := least(p_winner_id, p_loser_id);
  v_pair_hi := greatest(p_winner_id, p_loser_id);

  if exists (
    select 1 from public.votes
    where sample_id = p_sample_id
      and voter_id = auth.uid()
      and pair_lo = v_pair_lo
      and pair_hi = v_pair_hi
  ) then
    raise exception 'You already voted on this pair';
  end if;

  v_expected := 1.0 / (1.0 + power(10.0, (v_l_elo - v_w_elo)::float / 400.0));
  v_delta := round(v_k * (1.0 - v_expected));

  insert into public.votes (sample_id, voter_id, winner_id, loser_id, pair_lo, pair_hi)
  values (p_sample_id, auth.uid(), p_winner_id, p_loser_id, v_pair_lo, v_pair_hi);

  update public.submissions
  set elo_rating = elo_rating + v_delta, matches_played = matches_played + 1
  where id = p_winner_id;

  update public.submissions
  set elo_rating = elo_rating - v_delta, matches_played = matches_played + 1
  where id = p_loser_id;

  select count(*) into v_votes_count
  from public.votes
  where sample_id = p_sample_id and voter_id = auth.uid();

  return jsonb_build_object(
    'delta', v_delta,
    'votes_cast', v_votes_count,
    'vote_cap', v_vote_cap
  );
end;
$$;

-- 8. LEADERBOARD (3 votes unlock live standings)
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
set search_path = public
as $$
declare
  v_voting_close timestamptz;
  v_votes_cast integer := 0;
begin
  select voting_close_at into v_voting_close
  from public.samples
  where id = p_sample_id;

  if v_voting_close is null then
    raise exception 'Sample not found';
  end if;

  if auth.uid() is not null then
    select count(*) into v_votes_cast
    from public.votes
    where sample_id = p_sample_id and voter_id = auth.uid();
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
  order by s.elo_rating desc, s.matches_played desc, s.created_at asc;
end;
$$;

-- 9. GLOBAL RANKING
create or replace function public.get_global_ranking(p_period text default '30d')
returns table (
  user_id uuid,
  handle text,
  country_code text,
  rating integer,
  flips_count bigint,
  speedruns_count bigint,
  best_flip_url text,
  is_me boolean
)
language sql
security definer
set search_path = public
as $$
  with completed as (
    select
      sub.user_id,
      sub.elo_rating,
      sub.is_speedrun,
      sub.audio_url,
      sub.created_at
    from public.submissions sub
    join public.samples sm on sm.id = sub.sample_id
    where sm.voting_close_at <= now()
      and (
        p_period <> '30d'
        or sm.voting_close_at >= now() - interval '30 days'
      )
  ),
  agg as (
    select
      c.user_id,
      (1200 + coalesce(sum(c.elo_rating - 1200), 0))::integer as rating,
      count(*)::bigint as flips_count,
      count(*) filter (where c.is_speedrun)::bigint as speedruns_count,
      (array_agg(c.audio_url order by c.elo_rating desc, c.created_at desc))[1] as best_flip_url
    from completed c
    group by c.user_id
  )
  select
    p.id as user_id,
    p.handle,
    coalesce(p.country_code, 'EU') as country_code,
    a.rating,
    a.flips_count,
    a.speedruns_count,
    a.best_flip_url,
    (p.id = auth.uid()) as is_me
  from agg a
  join public.profiles p on p.id = a.user_id
  order by a.rating desc, a.flips_count desc, a.speedruns_count desc
  limit 100;
$$;

-- 10. GRANTS
grant execute on function public.get_open_sample() to anon, authenticated;
grant execute on function public.get_submission_count(uuid) to anon, authenticated;
grant execute on function public.record_sample_download(uuid) to authenticated;
grant execute on function public.submit_flip(uuid, text, integer) to authenticated;
grant execute on function public.get_ab_pair(uuid) to anon, authenticated;
grant execute on function public.cast_ab_vote(uuid, uuid, uuid) to authenticated;
grant execute on function public.get_leaderboard(uuid) to anon, authenticated;
grant execute on function public.get_global_ranking(text) to anon, authenticated;
