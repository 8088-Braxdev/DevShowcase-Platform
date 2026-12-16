-- DevShowcase security hardening
-- Apply this migration BEFORE merging/deploying the matching frontend changes.
-- It resets RLS policies on the app tables listed below to the known-safe set.

begin;

-- ---------------------------------------------------------------------------
-- Helpers
-- ---------------------------------------------------------------------------
create or replace function public.html_escape(p_text text)
returns text
language sql
immutable
set search_path = pg_catalog
as $$
  select replace(
    replace(
      replace(
        replace(
          replace(coalesce(p_text, ''), '&', '&amp;'),
          '<', '&lt;'
        ),
        '>', '&gt;'
      ),
      '"', '&quot;'
    ),
    chr(39), '&#39;'
  );
$$;

-- ---------------------------------------------------------------------------
-- Drop old policies on app tables (unknown policies cannot be trusted)
-- ---------------------------------------------------------------------------
do $$
declare
  r record;
begin
  for r in
    select tablename, policyname
    from pg_policies
    where schemaname = 'public'
      and tablename in (
        'showcase_projects',
        'project_reactions',
        'showcase_comments',
        'notifications',
        'profile_views'
      )
  loop
    execute format('drop policy if exists %I on public.%I', r.policyname, r.tablename);
  end loop;
end $$;

-- ---------------------------------------------------------------------------
-- showcase_projects: RLS, column grants, write guard
-- ---------------------------------------------------------------------------
alter table public.showcase_projects enable row level security;

create policy projects_select
  on public.showcase_projects for select
  to anon, authenticated
  using (true);

create policy projects_insert
  on public.showcase_projects for insert
  to authenticated
  with check (auth.uid() = user_id);

create policy projects_update
  on public.showcase_projects for update
  to authenticated
  using (auth.uid() = user_id)
  with check (auth.uid() = user_id);

create policy projects_delete
  on public.showcase_projects for delete
  to authenticated
  using (auth.uid() = user_id);

-- Public can read everything except exact coordinates.
-- Revoke ALL first, then grant explicit columns (table-level SELECT/UPDATE
-- privileges would otherwise override column-level revokes).
revoke all on public.showcase_projects from anon, authenticated;

grant select (
  id, created_at, uuid, dev_name, dev_role, dev_whatsapp,
  project_name, description, category, live_link, image_url, tech_stack,
  wa_message, likes, fire, clap, country, country_code, user_id, updated_at,
  dev_avatar_url, dev_bio, dev_github, dev_website,
  legacy_likes, legacy_fire, legacy_clap
) on public.showcase_projects to anon, authenticated;

grant insert, delete on public.showcase_projects to authenticated;

grant update (
  project_name, description, category, live_link, image_url, tech_stack,
  wa_message, dev_name, dev_role, dev_whatsapp, dev_avatar_url, dev_bio,
  dev_github, dev_website, country, country_code
) on public.showcase_projects to authenticated;

create or replace function public.guard_showcase_projects()
returns trigger
language plpgsql
set search_path = public
as $$
begin
  if tg_op = 'INSERT' then
    if current_user in ('anon', 'authenticated') then
      new.user_id := auth.uid();
      new.likes := 0;
      new.fire := 0;
      new.clap := 0;
    end if;
  elsif tg_op = 'UPDATE' then
    if current_user in ('anon', 'authenticated') then
      new.id := old.id;
      new.user_id := old.user_id;
      new.likes := old.likes;
      new.fire := old.fire;
      new.clap := old.clap;
      new.created_at := old.created_at;
      new.uuid := old.uuid;
      new.latitude := old.latitude;
      new.longitude := old.longitude;
      new.legacy_likes := old.legacy_likes;
      new.legacy_fire := old.legacy_fire;
      new.legacy_clap := old.legacy_clap;
    end if;
  end if;
  return new;
end $$;

drop trigger if exists trg_guard_showcase_projects on public.showcase_projects;
create trigger trg_guard_showcase_projects
  before insert or update on public.showcase_projects
  for each row execute function public.guard_showcase_projects();

-- Input constraints (NOT VALID: enforce on new writes without failing on old rows)
do $$
begin
  if not exists (select 1 from pg_constraint where conname = 'showcase_projects_name_len' and conrelid = 'public.showcase_projects'::regclass) then
    alter table public.showcase_projects add constraint showcase_projects_name_len
      check (char_length(project_name) between 1 and 120) not valid;
  end if;
  if not exists (select 1 from pg_constraint where conname = 'showcase_projects_desc_len' and conrelid = 'public.showcase_projects'::regclass) then
    alter table public.showcase_projects add constraint showcase_projects_desc_len
      check (char_length(coalesce(description, '')) <= 2000) not valid;
  end if;
  if not exists (select 1 from pg_constraint where conname = 'showcase_projects_category_len' and conrelid = 'public.showcase_projects'::regclass) then
    alter table public.showcase_projects add constraint showcase_projects_category_len
      check (char_length(coalesce(category, '')) <= 40) not valid;
  end if;
  if not exists (select 1 from pg_constraint where conname = 'showcase_projects_tech_len' and conrelid = 'public.showcase_projects'::regclass) then
    alter table public.showcase_projects add constraint showcase_projects_tech_len
      check (char_length(coalesce(tech_stack, '')) <= 300) not valid;
  end if;
  if not exists (select 1 from pg_constraint where conname = 'showcase_projects_text_len' and conrelid = 'public.showcase_projects'::regclass) then
    alter table public.showcase_projects add constraint showcase_projects_text_len
      check (
        char_length(coalesce(dev_name, '')) <= 120
        and char_length(coalesce(dev_role, '')) <= 80
        and char_length(coalesce(dev_whatsapp, '')) <= 30
        and char_length(coalesce(dev_bio, '')) <= 300
        and char_length(coalesce(wa_message, '')) <= 500
        and char_length(coalesce(country, '')) <= 80
        and char_length(coalesce(country_code, '')) <= 8
      ) not valid;
  end if;
  if not exists (select 1 from pg_constraint where conname = 'showcase_projects_url_len' and conrelid = 'public.showcase_projects'::regclass) then
    alter table public.showcase_projects add constraint showcase_projects_url_len
      check (
        char_length(coalesce(live_link, '')) <= 2048
        and char_length(coalesce(image_url, '')) <= 2048
        and char_length(coalesce(dev_avatar_url, '')) <= 2048
        and char_length(coalesce(dev_github, '')) <= 2048
        and char_length(coalesce(dev_website, '')) <= 2048
      ) not valid;
  end if;
  if not exists (select 1 from pg_constraint where conname = 'showcase_projects_url_scheme' and conrelid = 'public.showcase_projects'::regclass) then
    alter table public.showcase_projects add constraint showcase_projects_url_scheme
      check (
        (coalesce(live_link, '') = '' or live_link ~* '^https?://')
        and (coalesce(image_url, '') = '' or image_url ~* '^https?://')
      ) not valid;
  end if;
end $$;

-- ---------------------------------------------------------------------------
-- project_reactions: public read, writes only through toggle_reaction()
-- ---------------------------------------------------------------------------
alter table public.project_reactions enable row level security;

create policy reactions_select
  on public.project_reactions for select
  to anon, authenticated
  using (true);

revoke all on public.project_reactions from anon, authenticated;
grant select on public.project_reactions to anon, authenticated;

update public.project_reactions
  set reaction_type = 'like'
  where reaction_type = 'likes';

delete from public.project_reactions a
using public.project_reactions b
where a.ctid < b.ctid
  and a.project_id = b.project_id
  and a.user_id = b.user_id
  and a.reaction_type = b.reaction_type;

create unique index if not exists project_reactions_unique_user_type
  on public.project_reactions (project_id, user_id, reaction_type);

-- Drop every old overload that accepted a client-supplied p_delta.
do $$
declare
  r record;
begin
  for r in
    select oid::regprocedure as sig
    from pg_proc
    where pronamespace = 'public'::regnamespace
      and proname = 'react_to_project'
  loop
    execute 'drop function ' || r.sig;
  end loop;
end $$;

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
-- showcase_comments: public read + insert, no client update/delete
-- ---------------------------------------------------------------------------
alter table public.showcase_comments enable row level security;

create policy comments_select
  on public.showcase_comments for select
  to anon, authenticated
  using (true);

create policy comments_insert
  on public.showcase_comments for insert
  to anon, authenticated
  with check (true);

revoke all on public.showcase_comments from anon, authenticated;
grant select, insert on public.showcase_comments to anon, authenticated;

do $$
begin
  if not exists (select 1 from pg_constraint where conname = 'showcase_comments_name_len' and conrelid = 'public.showcase_comments'::regclass) then
    alter table public.showcase_comments add constraint showcase_comments_name_len
      check (char_length(commenter_name) between 1 and 80) not valid;
  end if;
  if not exists (select 1 from pg_constraint where conname = 'showcase_comments_role_len' and conrelid = 'public.showcase_comments'::regclass) then
    alter table public.showcase_comments add constraint showcase_comments_role_len
      check (char_length(coalesce(commenter_role, '')) <= 80) not valid;
  end if;
  if not exists (select 1 from pg_constraint where conname = 'showcase_comments_text_len' and conrelid = 'public.showcase_comments'::regclass) then
    alter table public.showcase_comments add constraint showcase_comments_text_len
      check (char_length(comment_text) between 1 and 1000) not valid;
  end if;
end $$;

-- ---------------------------------------------------------------------------
-- notifications: owner read/update/delete only; server-side inserts only
-- ---------------------------------------------------------------------------
alter table public.notifications enable row level security;

create policy notifications_select_own
  on public.notifications for select
  to authenticated
  using (auth.uid() = user_id);

create policy notifications_update_own
  on public.notifications for update
  to authenticated
  using (auth.uid() = user_id)
  with check (auth.uid() = user_id);

create policy notifications_delete_own
  on public.notifications for delete
  to authenticated
  using (auth.uid() = user_id);

revoke all on public.notifications from anon, authenticated;
grant select, delete on public.notifications to authenticated;
grant update (is_read) on public.notifications to authenticated;

-- Notification triggers (SECURITY DEFINER: clients cannot INSERT notifications)
create or replace function public.notify_project_reaction()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
declare
  v_owner uuid;
  v_project text;
  v_label text;
  v_msg text;
begin
  select user_id, project_name into v_owner, v_project
  from public.showcase_projects
  where id = new.project_id;

  if v_owner is null or v_owner::text = new.user_id then
    return new;
  end if;

  v_label := case new.reaction_type
    when 'like' then 'liked'
    when 'fire' then 'reacted 🔥 to'
    else 'clapped for'
  end;

  v_msg := 'Someone ' || v_label || ' <strong>' ||
    public.html_escape(left(coalesce(v_project, ''), 120)) || '</strong>';

  insert into public.notifications (user_id, type, message, is_read)
  values (v_owner, 'reaction', v_msg, false);

  return new;
end $$;

drop trigger if exists trg_notify_project_reaction on public.project_reactions;
create trigger trg_notify_project_reaction
  after insert on public.project_reactions
  for each row execute function public.notify_project_reaction();

create or replace function public.notify_project_comment()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
declare
  v_owner uuid;
  v_project text;
  v_msg text;
begin
  select user_id, project_name into v_owner, v_project
  from public.showcase_projects
  where id = new.project_id;

  if v_owner is null then
    return new;
  end if;

  v_msg := '<strong>' || public.html_escape(left(coalesce(new.commenter_name, 'Someone'), 80)) ||
    '</strong> commented on your project <strong>' ||
    public.html_escape(left(coalesce(v_project, ''), 120)) || '</strong>: "' ||
    public.html_escape(left(coalesce(new.comment_text, ''), 60)) ||
    case when char_length(coalesce(new.comment_text, '')) > 60 then '...' else '' end ||
    '"';

  insert into public.notifications (user_id, type, message, is_read)
  values (v_owner, 'comment', v_msg, false);

  return new;
end $$;

drop trigger if exists trg_notify_project_comment on public.showcase_comments;
create trigger trg_notify_project_comment
  after insert on public.showcase_comments
  for each row execute function public.notify_project_comment();

-- ---------------------------------------------------------------------------
-- profile_views: owner read only; views recorded through record_project_view()
-- ---------------------------------------------------------------------------
alter table public.profile_views enable row level security;

create policy profile_views_select_own
  on public.profile_views for select
  to authenticated
  using (auth.uid() = viewed_user_id);

revoke all on public.profile_views from anon, authenticated;
grant select on public.profile_views to authenticated;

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

  insert into public.profile_views (viewed_user_id, viewer_id, page)
  values (v_owner, v_viewer, 'gallery');

  insert into public.notifications (user_id, type, message, is_read)
  values (v_owner, 'view', v_msg, false);
end $$;

revoke all on function public.record_project_view(bigint) from public;
grant execute on function public.record_project_view(bigint) to anon, authenticated;

-- Trigger functions are not callable directly.
revoke all on function public.notify_project_reaction() from public;
revoke all on function public.notify_project_comment() from public;

-- ---------------------------------------------------------------------------
-- Storage: image buckets + policies (new uploads go in <user_id>/ folders)
-- ---------------------------------------------------------------------------
update storage.buckets
set public = true,
    file_size_limit = 2097152,
    allowed_mime_types = array['image/jpeg', 'image/png', 'image/webp']
where id in ('avatars', 'project-images');

do $$
declare
  r record;
begin
  for r in
    select policyname
    from pg_policies
    where schemaname = 'storage'
      and tablename = 'objects'
      and (
        coalesce(qual, '') ilike '%avatars%'
        or coalesce(qual, '') ilike '%project-images%'
        or coalesce(with_check, '') ilike '%avatars%'
        or coalesce(with_check, '') ilike '%project-images%'
      )
  loop
    execute format('drop policy if exists %I on storage.objects', r.policyname);
  end loop;
end $$;

create policy ds_storage_read
  on storage.objects for select
  to anon, authenticated
  using (bucket_id in ('avatars', 'project-images'));

create policy ds_storage_insert
  on storage.objects for insert
  to authenticated
  with check (
    bucket_id in ('avatars', 'project-images')
    and (storage.foldername(name))[1] = auth.uid()::text
  );

create policy ds_storage_update
  on storage.objects for update
  to authenticated
  using (
    bucket_id in ('avatars', 'project-images')
    and (storage.foldername(name))[1] = auth.uid()::text
  )
  with check (
    bucket_id in ('avatars', 'project-images')
    and (storage.foldername(name))[1] = auth.uid()::text
  );

create policy ds_storage_delete
  on storage.objects for delete
  to authenticated
  using (
    bucket_id in ('avatars', 'project-images')
    and (storage.foldername(name))[1] = auth.uid()::text
  );

commit;
