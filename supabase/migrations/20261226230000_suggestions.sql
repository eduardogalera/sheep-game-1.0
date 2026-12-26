-- Questions suggested from the home screen, for any game master to pick from.

create table public.suggestions (
  id         uuid primary key,
  created_at timestamptz not null default clock_timestamp(),
  user_id    uuid not null,
  author     text not null,
  question   jsonb not null
);
create index suggestions_user on public.suggestions (user_id);
alter table public.suggestions enable row level security;
revoke all on public.suggestions from public, anon, authenticated;
grant select, insert, update, delete on public.suggestions to service_role;

-- The phone chooses the id, so sending the same suggestion twice keeps one.
create function public.add_suggestion(p_id uuid, p_user uuid, p_author text, p_question jsonb, p_max integer)
returns void language plpgsql set search_path = public as $$
begin
  perform pg_advisory_xact_lock(hashtext(p_user::text)); -- one at a time per person, so the limit holds
  if exists (select 1 from suggestions where id = p_id) then return; end if;
  if (select count(*) from suggestions where user_id = p_user and created_at > now() - interval '1 day') >= p_max then
    raise exception 'game:too_many_suggestions';
  end if;
  insert into suggestions (id, user_id, author, question) values (p_id, p_user, p_author, p_question);
end $$;

create function public.delete_suggestion(p_id uuid, p_user uuid)
returns void language sql set search_path = public as $$
  delete from suggestions where id = p_id and user_id = p_user
$$;

-- Everyone's suggestions, or only one person's. A suggestion counts as used once a game with it has opened.
create function public.list_suggestions(p_user uuid, p_mine boolean)
returns jsonb language sql stable set search_path = public as $$
  with used as (
    select distinct q->>'from' as id
    from rooms r, jsonb_array_elements(r.rounds) d, jsonb_array_elements(d->'questions') q
    where r.phase <> 'lobby' and q ? 'from'
  )
  select coalesce(jsonb_agg(jsonb_build_object('id', s.id, 'author', s.author, 'question', s.question, 'used', s.used) order by s.used, s.created_at desc), '[]')
  from (
    select x.*, x.id::text in (select id from used) as used
    from suggestions x where not p_mine or x.user_id = p_user
    order by used, x.created_at desc limit 300
  ) s
$$;

revoke all on function
  public.add_suggestion(uuid, uuid, text, jsonb, integer),
  public.delete_suggestion(uuid, uuid),
  public.list_suggestions(uuid, boolean)
from public, anon, authenticated;
grant execute on function
  public.add_suggestion(uuid, uuid, text, jsonb, integer),
  public.delete_suggestion(uuid, uuid),
  public.list_suggestions(uuid, boolean)
to service_role;
