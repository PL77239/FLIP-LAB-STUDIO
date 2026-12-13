-- Global Producer Ranking (Cumulative Elo: 1200 + sum(elo_rating - 1200))
-- Anti-spoiler: counts only completed battles (voting_close_at <= now())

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

grant execute on function public.get_global_ranking(text) to anon, authenticated;
