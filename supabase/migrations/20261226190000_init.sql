-- Phones never touch these tables. Only the server function (service_role) can, and it
-- sends each phone just what that player may see.

create table public.rooms (
  code       text primary key,
  phase      text not null default 'lobby' check (phase in ('lobby', 'open', 'results', 'finished')),
  lang       text not null check (lang in ('pt', 'en')),
  rounds     jsonb not null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create table public.players (
  id           uuid primary key default gen_random_uuid(),
  room         text not null references public.rooms(code) on delete cascade,
  user_id      uuid not null,
  name         text not null,
  name_key     text not null,
  is_gm        boolean not null default false,
  joined_at    timestamptz not null default clock_timestamp(),
  submitted_at timestamptz,
  unique (room, user_id),
  unique (room, name_key)
);

-- One row per player and question, so people answering at once never collide.
create table public.answers (
  player_id   uuid not null references public.players(id) on delete cascade,
  question_id text not null,
  value       text not null,
  power       boolean not null,
  rev         bigint not null,
  updated_at  timestamptz not null default now(),
  primary key (player_id, question_id)
);

create table public.reports (
  id         bigint generated always as identity primary key,
  created_at timestamptz not null default now(),
  room       text,
  user_id    uuid not null,
  message    text not null,
  details    jsonb not null
);

alter table public.rooms enable row level security;
alter table public.players enable row level security;
alter table public.answers enable row level security;
alter table public.reports enable row level security;
revoke all on public.rooms, public.players, public.answers, public.reports from public, anon, authenticated;
grant select, insert, update, delete on public.rooms, public.players, public.answers, public.reports to service_role;

-- Errors meant for players start with "game:"; anything else is a bug.

create function public.create_room(p_code text, p_user uuid, p_name text, p_name_key text, p_lang text, p_rounds jsonb)
returns void language plpgsql set search_path = public as $$
begin
  insert into rooms (code, lang, rounds) values (p_code, p_lang, p_rounds);
  insert into players (room, user_id, name, name_key, is_gm) values (p_code, p_user, p_name, p_name_key, true);
end $$;

create function public.join_room(p_code text, p_user uuid, p_name text, p_name_key text, p_max integer)
returns void language plpgsql set search_path = public as $$
declare v_phase text;
begin
  -- Locking the room makes people join one at a time, so the limit and names always hold.
  select phase into v_phase from rooms where code = p_code for update;
  if not found then raise exception 'game:room_not_found'; end if;
  if exists (select 1 from players where room = p_code and user_id = p_user) then return; end if;
  if v_phase not in ('lobby', 'open') then raise exception 'game:too_late'; end if;
  if exists (select 1 from players where room = p_code and name_key = p_name_key) then raise exception 'game:name_taken'; end if;
  if (select count(*) from players where room = p_code) >= p_max then raise exception 'game:room_full'; end if;
  insert into players (room, user_id, name, name_key) values (p_code, p_user, p_name, p_name_key);
end $$;

create function public.open_room(p_code text, p_user uuid)
returns void language plpgsql set search_path = public as $$
declare v_phase text;
begin
  select phase into v_phase from rooms where code = p_code for update;
  if not found then raise exception 'game:room_not_found'; end if;
  if not exists (select 1 from players where room = p_code and user_id = p_user and is_gm) then
    raise exception 'game:not_game_master';
  end if;
  if v_phase = 'open' then return; end if;
  if v_phase <> 'lobby' then raise exception 'game:too_late'; end if;
  update rooms set phase = 'open', updated_at = now() where code = p_code;
end $$;

create function public.save_answer(p_code text, p_user uuid, p_question text, p_value text, p_power boolean, p_rev bigint, p_max_power integer)
returns void language plpgsql set search_path = public as $$
declare v_phase text; v_player players%rowtype;
begin
  select phase into v_phase from rooms where code = p_code for share;
  if not found then raise exception 'game:room_not_found'; end if;
  -- Locking the player makes one person's saves run in turn, so the Power-Up limit always holds.
  select * into v_player from players where room = p_code and user_id = p_user for update;
  if not found then raise exception 'game:not_in_room'; end if;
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

create function public.submit_answers(p_code text, p_user uuid)
returns void language plpgsql set search_path = public as $$
declare v_phase text; v_player players%rowtype;
begin
  select phase into v_phase from rooms where code = p_code for share;
  if not found then raise exception 'game:room_not_found'; end if;
  select * into v_player from players where room = p_code and user_id = p_user for update;
  if not found then raise exception 'game:not_in_room'; end if;
  if v_player.submitted_at is not null then return; end if;
  if v_phase <> 'open' then raise exception 'game:not_open'; end if;
  update players set submitted_at = now() where id = v_player.id;
end $$;

-- Everything the server needs to draw one player's screen. Only that player's own
-- answers are included, so other people's answers can't leak from here.
create function public.room_snapshot(p_code text, p_user uuid)
returns jsonb language sql stable set search_path = public as $$
  select jsonb_build_object(
    'code', r.code, 'phase', r.phase, 'lang', r.lang, 'rounds', r.rounds,
    'players', (
      select coalesce(jsonb_agg(jsonb_build_object(
        'id', p.id, 'name', p.name, 'isGm', p.is_gm, 'submitted', p.submitted_at is not null, 'me', p.user_id = p_user
      ) order by p.joined_at, p.id), '[]')
      from players p where p.room = r.code),
    'answers', (
      select coalesce(jsonb_object_agg(a.question_id, jsonb_build_object('value', a.value, 'power', a.power, 'rev', a.rev)), '{}')
      from answers a join players p on p.id = a.player_id
      where p.room = r.code and p.user_id = p_user)
  )
  from rooms r where r.code = p_code
$$;

revoke all on function
  public.create_room(text, uuid, text, text, text, jsonb),
  public.join_room(text, uuid, text, text, integer),
  public.open_room(text, uuid),
  public.save_answer(text, uuid, text, text, boolean, bigint, integer),
  public.submit_answers(text, uuid),
  public.room_snapshot(text, uuid)
from public, anon, authenticated;
grant execute on function
  public.create_room(text, uuid, text, text, text, jsonb),
  public.join_room(text, uuid, text, text, integer),
  public.open_room(text, uuid),
  public.save_answer(text, uuid, text, text, boolean, bigint, integer),
  public.submit_answers(text, uuid),
  public.room_snapshot(text, uuid)
to service_role;
