-- DevShowcase: chat-style comments (24h expiry), owner replies, and activity details
-- Apply in the Supabase SQL Editor before deploying the matching frontend changes.

begin;

-- ---------------------------------------------------------------------------
-- showcase_comments: replies + 24 hour visibility window
-- ---------------------------------------------------------------------------
alter table public.showcase_comments
  add column if not exists parent_id bigint references public.showcase_comments(id) on delete cascade,
  add column if not exists is_owner boolean not null default false;

create index if not exists showcase_comments_project_created_idx
  on public.showcase_comments (project_id, created_at desc);
create index if not exists showcase_comments_parent_idx
  on public.showcase_comments (parent_id);

drop policy if exists comments_select on public.showcase_comments;
create policy comments_select
  on public.showcase_comments for select
  to anon, authenticated
  using (created_at > now() - interval '24 hours');

drop policy if exists comments_insert on public.showcase_comments;
create policy comments_insert
  on public.showcase_comments for insert
  to anon, authenticated
  with check (true);

-- Guard: signed-in comments store auth.uid(); owner replies are verified
-- against the project owner, get the project dev name, and use a separate
-- rate limit so replies do not burn the visitor comment budget.
create or replace function public.guard_showcase_comments()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
declare
  v_actor text;
  v_name text;
  v_uid uuid := auth.uid();
  v_parent_project bigint;
  v_parent_created timestamptz;
  v_owner uuid;
  v_dev_name text;
  v_dev_role text;
begin
  new.user_id := v_uid;
  new.is_owner := false;

  if new.parent_id is not null then
    select c.project_id, c.created_at
      into v_parent_project, v_parent_created
    from public.showcase_comments c
    where c.id = new.parent_id;

    if v_parent_project is null then
      raise exception 'comment not found';
    end if;

    if v_parent_created <= now() - interval '24 hours' then
      raise exception 'comment expired';
    end if;

    select p.user_id, p.dev_name, p.dev_role
      into v_owner, v_dev_name, v_dev_role
    from public.showcase_projects p
    where p.id = v_parent_project;

    if v_uid is null or v_owner is null or v_uid <> v_owner then
      raise exception 'only the project owner can reply';
    end if;

    new.project_id := v_parent_project;
    new.commenter_name := left(coalesce(nullif(btrim(v_dev_name), ''), 'Developer'), 80);
    new.commenter_role := left(coalesce(v_dev_role, ''), 80);
    new.is_owner := true;

    perform public.consume_rate_limit('reply:actor', 'user:' || v_uid::text, 120, 600);
    return new;
  end if;

  v_name := lower(regexp_replace(btrim(coalesce(new.commenter_name, '')), '\s+', ' ', 'g'));
  v_actor := case
    when v_uid is not null then 'user:' || v_uid::text
    else 'name:' || md5(v_name)
  end;

  perform public.consume_rate_limit('comment:actor', v_actor, 5, 600);
  perform public.consume_rate_limit(
    'comment:actor:project',
    v_actor || ':' || new.project_id::text,
    3,
    600
  );
  perform public.consume_rate_limit('comment:project', new.project_id::text, 30, 600);

  return new;
end $$;

drop trigger if exists trg_guard_showcase_comments on public.showcase_comments;
create trigger trg_guard_showcase_comments
  before insert on public.showcase_comments
  for each row execute function public.guard_showcase_comments();

revoke all on function public.guard_showcase_comments() from public;

-- ---------------------------------------------------------------------------
-- project_reactions: store the display name of the person who reacted
-- ---------------------------------------------------------------------------
alter table public.project_reactions
  add column if not exists actor_name text;

create or replace function public.toggle_reaction(
  p_id bigint,
  p_type text,
  p_anon_id text default null
)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_uid text := auth.uid()::text;
  v_type text;
  v_col text;
  v_old int;
  v_new int;
  v_exists boolean;
  v_actor_name text;
  v_project public.showcase_projects%rowtype;
begin
  if p_type in ('likes', 'like') then
    v_type := 'like';
    v_col := 'likes';
  elsif p_type = 'fire' then
    v_type := 'fire';
    v_col := 'fire';
  elsif p_type = 'clap' then
    v_type := 'clap';
    v_col := 'clap';
  else
    raise exception 'invalid reaction type';
  end if;

  if v_uid is null then
    if p_anon_id is null or p_anon_id !~ '^anon_[A-Za-z0-9-]{8,64}$' then
      raise exception 'authentication required';
    end if;
    v_uid := p_anon_id;
  end if;

  perform public.consume_rate_limit('reaction:actor:minute', v_uid, 30, 60);
  perform public.consume_rate_limit('reaction:actor:hour', v_uid, 240, 3600);
  perform public.consume_rate_limit(
    'reaction:actor:project',
    v_uid || ':' || p_id::text,
    10,
    60
  );

  if v_uid like 'anon_%' then
    v_actor_name := 'Guest';
  else
    select coalesce(
      nullif(btrim(coalesce(raw_user_meta_data->>'full_name', '')), ''),
      nullif(split_part(coalesce(email, ''), '@', 1), ''),
      'Signed-in user'
    )
      into v_actor_name
    from auth.users
    where id = auth.uid();
    v_actor_name := coalesce(v_actor_name, 'Signed-in user');
  end if;

  select * into v_project
  from public.showcase_projects
  where id = p_id
  for update;

  if not found then
    raise exception 'project not found';
  end if;

  v_old := case v_col
    when 'likes' then coalesce(v_project.likes, 0)
    when 'fire' then coalesce(v_project.fire, 0)
    else coalesce(v_project.clap, 0)
  end;

  select exists (
    select 1
    from public.project_reactions
    where project_id = p_id
      and user_id = v_uid
      and reaction_type = v_type
  ) into v_exists;

  if v_exists then
    delete from public.project_reactions
    where project_id = p_id
      and user_id = v_uid
      and reaction_type = v_type;
    v_new := greatest(0, v_old - 1);
  else
    insert into public.project_reactions (project_id, user_id, reaction_type, actor_name)
    values (p_id, v_uid, v_type, left(coalesce(v_actor_name, 'Guest'), 80));
    v_new := v_old + 1;
  end if;

  execute format('update public.showcase_projects set %I = $1 where id = $2', v_col)
    using v_new, p_id;

  return jsonb_build_object('reacted', not v_exists, 'count', v_new);
end $$;

revoke all on function public.toggle_reaction(bigint, text, text) from public;
grant execute on function public.toggle_reaction(bigint, text, text) to anon, authenticated;

-- ---------------------------------------------------------------------------
-- profile_views: project id, viewer display name, and created_at for activity
-- ---------------------------------------------------------------------------
alter table public.profile_views
  add column if not exists project_id bigint,
  add column if not exists viewer_name text,
  add column if not exists created_at timestamptz not null default now();

create index if not exists profile_views_viewed_created_idx
  on public.profile_views (viewed_user_id, created_at desc);

create or replace function public.record_project_view(p_project_id bigint)
returns void
language plpgsql
security definer
set search_path = public
as $$
declare
  v_owner uuid;
  v_project text;
  v_viewer uuid := auth.uid();
  v_viewer_name text;
  v_msg text;
begin
  select user_id, project_name into v_owner, v_project
  from public.showcase_projects
  where id = p_project_id;

  if v_owner is null then
    return;
  end if;
  if v_viewer is not null and v_viewer = v_owner then
    return;
  end if;

  if v_viewer is not null then
    select coalesce(
      nullif(btrim(coalesce(raw_user_meta_data->>'full_name', '')), ''),
      nullif(split_part(coalesce(email, ''), '@', 1), ''),
      'Signed-in user'
    )
      into v_viewer_name
    from auth.users
    where id = v_viewer;
  end if;
  v_viewer_name := coalesce(v_viewer_name, 'Guest');

  v_msg := 'Someone viewed your project <strong>' ||
    public.html_escape(left(coalesce(v_project, ''), 120)) || '</strong>';

  -- Basic anti-spam: one view notification per project per 10 minutes.
  if exists (
    select 1 from public.notifications
    where user_id = v_owner
      and type = 'view'
      and message = v_msg
      and created_at > now() - interval '10 minutes'
  ) then
    return;
  end if;

  insert into public.profile_views (viewed_user_id, viewer_id, page, project_id, viewer_name, created_at)
  values (v_owner, v_viewer, 'gallery', p_project_id, left(v_viewer_name, 80), now());

  insert into public.notifications (user_id, type, message, is_read)
  values (v_owner, 'view', v_msg, false);
end $$;

revoke all on function public.record_project_view(bigint) from public;
grant execute on function public.record_project_view(bigint) to anon, authenticated;

commit;
