-- DevShowcase: comment moderation
-- Signed-in users can delete their own comments, and project owners can delete
-- any comment on their projects. RLS enforces this on the database side.
-- Replies are removed automatically by the parent_id ON DELETE CASCADE.

begin;

alter table public.showcase_comments enable row level security;

drop policy if exists comments_delete on public.showcase_comments;
create policy comments_delete
  on public.showcase_comments for delete
  to authenticated
  using (
    user_id = auth.uid()
    or exists (
      select 1
      from public.showcase_projects p
      where p.id = showcase_comments.project_id
        and p.user_id = auth.uid()
    )
  );

grant delete on public.showcase_comments to authenticated;

commit;
