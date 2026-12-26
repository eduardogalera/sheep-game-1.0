-- Question editor, judging, challenges, game master controls and past games.

alter table public.rooms
  add column version integer not null default 1,
  add column results jsonb,
  add column summary jsonb,
  add column finished_at timestamptz;

alter table public.players
  add column removed_at timestamptz,
  add column claim_token text unique;

create index players_user on public.players (user_id);

create table public.votes (
  room      text not null references public.rooms(code) on delete cascade,
  challenge uuid not null,
  player_id uuid not null references public.players(id) on delete cascade,
  yes       boolean not null,
  primary key (challenge, player_id)
);
create index votes_room on public.votes (room);
alter table public.votes enable row level security;
revoke all on public.votes from public, anon, authenticated;
grant select, insert, update, delete on public.votes to service_role;

create or replace function public.join_room(p_code text, p_user uuid, p_name text, p_name_key text, p_max integer)
returns void language plpgsql set search_path = public as $$
declare v_phase text; v_removed timestamptz;
begin
  -- Locking the room makes people join one at a time, so the limit and names always hold.
  select phase into v_phase from rooms where code = p_code for update;
  if not found then raise exception 'game:room_not_found'; end if;
  select removed_at into v_removed from players where room = p_code and user_id = p_user;
  if found then
    if v_removed is not null then raise exception 'game:removed'; end if;
    return;
  end if;
  if v_phase not in ('lobby', 'open') then raise exception 'game:too_late'; end if;
  if exists (select 1 from players where room = p_code and name_key = p_name_key) then raise exception 'game:name_taken'; end if;
  if (select count(*) from players where room = p_code and removed_at is null) >= p_max then raise exception 'game:room_full'; end if;
  insert into players (room, user_id, name, name_key) values (p_code, p_user, p_name, p_name_key);
end $$;

-- The checks shared by everything only the game master may do. Locks the room.
create function public.gm_lock(p_code text, p_user uuid)
returns public.rooms language plpgsql set search_path = public as $$
declare v_room rooms%rowtype;
begin
  select * into v_room from rooms where code = p_code for update;
  if not found then raise exception 'game:room_not_found'; end if;
  if not exists (select 1 from players where room = p_code and user_id = p_user and is_gm) then
    raise exception 'game:not_game_master';
  end if;
  return v_room;
end $$;

create function public.edit_questions(p_code text, p_user uuid, p_version integer, p_rounds jsonb)
returns integer language plpgsql set search_path = public as $$
declare v_room rooms%rowtype;
begin
  v_room := gm_lock(p_code, p_user);
  if v_room.phase <> 'lobby' then raise exception 'game:questions_locked'; end if;
  -- The same save sent again, because the first reply got lost.
  if v_room.rounds = p_rounds then return v_room.version; end if;
  if v_room.version <> p_version then raise exception 'game:edited_elsewhere'; end if;
  update rooms set rounds = p_rounds, version = version + 1, updated_at = now() where code = p_code;
  return p_version + 1;
end $$;

drop function public.open_room(text, uuid);
create function public.open_room(p_code text, p_user uuid, p_version integer, p_rounds jsonb)
returns void language plpgsql set search_path = public as $$
declare v_room rooms%rowtype;
begin
  v_room := gm_lock(p_code, p_user);
  if v_room.phase = 'open' then return; end if;
  if v_room.phase <> 'lobby' then raise exception 'game:too_late'; end if;
  if v_room.version <> p_version then raise exception 'game:edited_elsewhere'; end if;
  update rooms set phase = 'open', rounds = p_rounds, version = version + 1, updated_at = now() where code = p_code;
end $$;

-- Back to editing, only while nobody has answered anything.
create function public.unopen_room(p_code text, p_user uuid)
returns void language plpgsql set search_path = public as $$
declare v_room rooms%rowtype;
begin
  v_room := gm_lock(p_code, p_user);
  if v_room.phase = 'lobby' then return; end if;
  if v_room.phase <> 'open'
    or exists (select 1 from players where room = p_code and submitted_at is not null)
    or exists (select 1 from answers a join players p on p.id = a.player_id where p.room = p_code)
  then raise exception 'game:questions_locked'; end if;
  update rooms set phase = 'lobby', version = version + 1, updated_at = now() where code = p_code;
end $$;

create or replace function public.save_answer(p_code text, p_user uuid, p_question text, p_value text, p_power boolean, p_rev bigint, p_max_power integer)
returns void language plpgsql set search_path = public as $$
declare v_phase text; v_player players%rowtype;
begin
  select phase into v_phase from rooms where code = p_code for share;
  if not found then raise exception 'game:room_not_found'; end if;
  -- Locking the player makes one person's saves run in turn, so the Power-Up limit always holds.
  select * into v_player from players where room = p_code and user_id = p_user for update;
  if not found then raise exception 'game:not_in_room'; end if;
  if v_player.removed_at is not null then raise exception 'game:removed'; end if;
  if v_player.submitted_at is not null then raise exception 'game:already_submitted'; end if;
  if v_phase <> 'open' then raise exception 'game:not_open'; end if;
  -- A slow, older save must not replace a newer one.
  if exists (select 1 from answers where player_id = v_player.id and question_id = p_question and rev >= p_rev) then return; end if;
  if p_power and (select count(*) from answers where player_id = v_player.id and power and question_id <> p_question) >= p_max_power then
    raise exception 'game:no_power_ups_left';
  end if;
  insert into answers (player_id, question_id, value, power, rev)
  values (v_player.id, p_question, p_value, p_power, p_rev)
  on conflict (player_id, question_id) do update
    set value = excluded.value, power = excluded.power, rev = excluded.rev, updated_at = now();
end $$;

-- Remove a player, let them back in, or let them change their answers again.
create function public.manage_player(p_code text, p_user uuid, p_player uuid, p_what text, p_max integer)
returns void language plpgsql set search_path = public as $$
declare v_room rooms%rowtype; v_player players%rowtype;
begin
  v_room := gm_lock(p_code, p_user);
  select * into v_player from players where id = p_player and room = p_code for update;
  if not found then raise exception 'game:bad_request'; end if;
  if v_room.phase = 'finished' then raise exception 'game:too_late'; end if;
  if p_what = 'remove' then
    if v_player.is_gm then raise exception 'game:bad_request'; end if;
    update players set removed_at = coalesce(removed_at, now()) where id = p_player;
  elsif p_what = 'restore' then
    if v_player.removed_at is null then return; end if;
    if (select count(*) from players where room = p_code and removed_at is null) >= p_max then raise exception 'game:room_full'; end if;
    update players set removed_at = null where id = p_player;
  elsif p_what = 'unsubmit' then
    if v_room.phase <> 'open' then raise exception 'game:too_late'; end if;
    update players set submitted_at = null where id = p_player;
  else
    raise exception 'game:bad_request';
  end if;
end $$;

-- A link that moves a player to another phone. It works once.
create function public.make_claim(p_code text, p_user uuid, p_player uuid, p_token text)
returns void language plpgsql set search_path = public as $$
begin
  perform gm_lock(p_code, p_user);
  update players set claim_token = p_token where id = p_player and room = p_code and removed_at is null;
  if not found then raise exception 'game:bad_request'; end if;
end $$;

create function public.claim_player(p_code text, p_user uuid, p_token text)
returns void language plpgsql set search_path = public as $$
declare v_id uuid;
begin
  perform 1 from rooms where code = p_code for update;
  select id into v_id from players where room = p_code and claim_token = p_token and removed_at is null;
  if not found then
    -- Opening the link again on the same phone is fine.
    if exists (select 1 from players where room = p_code and user_id = p_user and removed_at is null) then return; end if;
    raise exception 'game:link_used';
  end if;
  if exists (select 1 from players where room = p_code and user_id = p_user and id <> v_id) then raise exception 'game:already_playing'; end if;
  update players set user_id = p_user, claim_token = null where id = v_id;
end $$;

-- Saves the results only if nobody changed them in the meantime.
create function public.commit_results(p_code text, p_version integer, p_phase text, p_results jsonb, p_summary jsonb)
returns boolean language plpgsql set search_path = public as $$
begin
  update rooms set phase = p_phase, results = p_results, summary = p_summary, version = version + 1, updated_at = now(),
    finished_at = case when p_phase = 'finished' then now() end
  where code = p_code and version = p_version;
  return found;
end $$;

create function public.cast_vote(p_code text, p_user uuid, p_challenge uuid, p_yes boolean)
returns void language plpgsql set search_path = public as $$
begin
  insert into votes (room, challenge, player_id, yes)
  select p_code, p_challenge, id, p_yes from players where room = p_code and user_id = p_user and removed_at is null
  on conflict (challenge, player_id) do update set yes = excluded.yes;
  if not found then raise exception 'game:not_in_room'; end if;
end $$;

create function public.list_games(p_user uuid)
returns jsonb language sql stable set search_path = public as $$
  select coalesce(jsonb_agg(g order by g.at desc), '[]') from (
    select r.code, r.phase, r.summary, r.created_at as at, p.name as me
    from players p join rooms r on r.code = p.room
    where p.user_id = p_user and p.removed_at is null
    order by r.created_at desc limit 50
  ) g
$$;

-- For the server only. The server decides what each phone may see from this.
-- Other people's answers are left out until the results have begun.
create or replace function public.room_snapshot(p_code text, p_user uuid)
returns jsonb language sql stable set search_path = public as $$
  select jsonb_build_object(
    'code', r.code, 'phase', r.phase, 'lang', r.lang, 'rounds', r.rounds, 'version', r.version, 'results', r.results, 'summary', r.summary,
    'players', (
      select coalesce(jsonb_agg(jsonb_build_object(
        'id', p.id, 'name', p.name, 'isGm', p.is_gm, 'submitted', p.submitted_at is not null, 'me', p.user_id = p_user,
        'removed', p.removed_at is not null
      ) order by p.joined_at, p.id), '[]')
      from players p where p.room = r.code),
    'answers', (
      select coalesce(jsonb_object_agg(a.question_id, jsonb_build_object('value', a.value, 'power', a.power, 'rev', a.rev)), '{}')
      from answers a join players p on p.id = a.player_id
      where p.room = r.code and p.user_id = p_user),
    'started', exists (select 1 from answers a join players p on p.id = a.player_id where p.room = r.code)
      or exists (select 1 from players p where p.room = r.code and p.submitted_at is not null),
    'everyone', case when r.phase in ('results', 'finished') then (
      select coalesce(jsonb_agg(jsonb_build_object('player', a.player_id, 'question', a.question_id, 'value', a.value, 'power', a.power)), '[]')
      from answers a join players p on p.id = a.player_id where p.room = r.code) end,
    'votes', case when r.phase = 'results' then (
      select coalesce(jsonb_agg(jsonb_build_object('challenge', v.challenge, 'player', v.player_id, 'yes', v.yes)), '[]')
      from votes v where v.room = r.code) end
  )
  from rooms r where r.code = p_code
$$;

revoke all on function
  public.gm_lock(text, uuid),
  public.edit_questions(text, uuid, integer, jsonb),
  public.open_room(text, uuid, integer, jsonb),
  public.unopen_room(text, uuid),
  public.manage_player(text, uuid, uuid, text, integer),
  public.make_claim(text, uuid, uuid, text),
  public.claim_player(text, uuid, text),
  public.commit_results(text, integer, text, jsonb, jsonb),
  public.cast_vote(text, uuid, uuid, boolean),
  public.list_games(uuid)
from public, anon, authenticated;
grant execute on function
  public.gm_lock(text, uuid),
  public.edit_questions(text, uuid, integer, jsonb),
  public.open_room(text, uuid, integer, jsonb),
  public.unopen_room(text, uuid),
  public.manage_player(text, uuid, uuid, text, integer),
  public.make_claim(text, uuid, uuid, text),
  public.claim_player(text, uuid, text),
  public.commit_results(text, integer, text, jsonb, jsonb),
  public.cast_vote(text, uuid, uuid, boolean),
  public.list_games(uuid)
to service_role;
