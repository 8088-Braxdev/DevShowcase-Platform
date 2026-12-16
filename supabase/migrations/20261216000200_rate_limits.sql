-- DevShowcase security hardening phase 2: rate limits for reactions and comments
-- Apply in the Supabase SQL Editor before deploying the matching frontend changes.

begin;

-- ---------------------------------------------------------------------------
-- Rate limit buckets (private table, used only by SECURITY DEFINER functions)
-- ---------------------------------------------------------------------------
create table if not exists public.rate_limit_buckets (
  scope text not null,
  actor_key text not null,
  bucket_start timestamptz not null,
  hits integer not null default 0,
  primary key (scope, actor_key, bucket_start)
);

alter table public.rate_limit_buckets enable row level security;
revoke all on table public.rate_limit_buckets from public, anon, authenticated;

create or replace function public.consume_rate_limit(
  p_scope text,
  p_actor text,
  p_limit integer,
  p_window_seconds integer
)
returns void
language plpgsql
security definer
set search_path = public
as $$
declare
  v_bucket timestamptz;
  v_hits integer;
begin
  if p_actor is null or btrim(p_actor) = '' then
    raise exception 'rate limit key missing';
  end if;

  v_bucket := to_timestamp(
    floor(extract(epoch from clock_timestamp()) / p_window_seconds) * p_window_seconds
  );

  insert into public.rate_limit_buckets (scope, actor_key, bucket_start, hits)
  values (p_scope, left(p_actor, 200), v_bucket, 1)
  on conflict (scope, actor_key, bucket_start)
  do update set hits = public.rate_limit_buckets.hits + 1
  returning hits into v_hits;

  if v_hits > p_limit then
    raise exception 'rate limit exceeded: too many requests';
  end if;

  -- Small chance to remove buckets older than two days so the table stays small.
  if random() < 0.01 then
    delete from public.rate_limit_buckets
    where bucket_start < now() - interval '2 days';
  end if;
end $$;

revoke all on function public.consume_rate_limit(text, text, integer, integer)
  from public, anon, authenticated;

-- ---------------------------------------------------------------------------
-- Reactions: limit per actor, per hour, and per actor + project.
-- The per-project cap also stops notification spam from toggling one project.
-- ---------------------------------------------------------------------------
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
    insert into public.project_reactions (project_id, user_id, reaction_type)
    values (p_id, v_uid, v_type);
    v_new := v_old + 1;
  end if;

  execute format('update public.showcase_projects set %I = $1 where id = $2', v_col)
    using v_new, p_id;

  return jsonb_build_object('reacted', not v_exists, 'count', v_new);
end $$;

revoke all on function public.toggle_reaction(bigint, text, text) from public;
grant execute on function public.toggle_reaction(bigint, text, text) to anon, authenticated;

-- ---------------------------------------------------------------------------
-- Comments: limit per commenter, per commenter + project, and per project.
-- The trigger also stores auth.uid() so signed-in comments cannot spoof user_id.
-- ---------------------------------------------------------------------------
create or replace function public.guard_showcase_comments()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
declare
  v_actor text;
  v_name text;
begin
  new.user_id := auth.uid();

  v_name := lower(regexp_replace(btrim(coalesce(new.commenter_name, '')), '\s+', ' ', 'g'));
  v_actor := case
    when new.user_id is not null then 'user:' || new.user_id::text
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

commit;
