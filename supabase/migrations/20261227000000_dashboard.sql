-- Totals for the owner's dashboard. No names, questions or answers leave through here.

alter table public.players add column last_seen_at timestamptz;

-- Phones check in every few seconds; writing it down once a minute is enough.
create function public.touch_player(p_code text, p_user uuid)
returns void language sql set search_path = public as $$
  update players set last_seen_at = now()
  where room = p_code and user_id = p_user and (last_seen_at is null or last_seen_at < now() - interval '1 minute')
$$;

create function public.dashboard_stats(p_tz text)
returns jsonb language plpgsql stable set search_path = public as $$
declare v_tz text := coalesce((select name from pg_timezone_names where name = p_tz limit 1), 'UTC');
begin
  return (
    with activity as (
      select user_id, joined_at as at from players
      union all select user_id, last_seen_at from players where last_seen_at is not null
      union all select user_id, submitted_at from players where submitted_at is not null
      union all select p.user_id, a.updated_at from answers a join players p on p.id = a.player_id
      union all select user_id, created_at from suggestions
    ),
    weeks as (
      select generate_series(date_trunc('week', now() at time zone v_tz) - interval '11 weeks', date_trunc('week', now() at time zone v_tz), interval '1 week') as start
    ),
    per_week as (
      select date_trunc('week', at at time zone v_tz) as start, count(distinct user_id) as people from activity group by 1
    ),
    games as (
      select r.code, r.phase, r.created_at,
        (select count(*) from players p where p.room = r.code and p.removed_at is null) as players
      from rooms r where r.phase <> 'lobby'
    )
    select jsonb_build_object(
      'online', (select count(distinct user_id) from players where last_seen_at > now() - interval '3 minutes'),
      'people', (select count(distinct user_id) from activity),
      'people7', (select count(distinct user_id) from activity where at > now() - interval '7 days'),
      'people30', (select count(distinct user_id) from activity where at > now() - interval '30 days'),
      'games', (select count(*) from games),
      'finished', (select count(*) from games where phase = 'finished'),
      'suggestions', (select count(*) from suggestions),
      'weeks', (select jsonb_agg(jsonb_build_object('start', to_char(w.start, 'YYYY-MM-DD'), 'people', coalesce(p.people, 0)) order by w.start)
        from weeks w left join per_week p using (start)),
      'recent', (select coalesce(jsonb_agg(jsonb_build_object('at', g.created_at, 'phase', g.phase, 'players', g.players) order by g.created_at desc), '[]')
        from (select * from games order by created_at desc limit 10) g)
    )
  );
end $$;

revoke all on function public.touch_player(text, uuid), public.dashboard_stats(text) from public, anon, authenticated;
grant execute on function public.touch_player(text, uuid), public.dashboard_stats(text) to service_role;
