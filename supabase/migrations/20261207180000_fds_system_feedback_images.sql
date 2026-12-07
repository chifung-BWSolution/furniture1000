create table public.fds_system_feedback_images (
  feedback_id uuid not null references public.fds_system_feedback(id) on delete cascade,
  sort_order smallint not null check (sort_order between 0 and 5),
  object_path text not null unique,
  primary key (feedback_id, sort_order)
);

alter table public.fds_system_feedback_images enable row level security;
revoke all on public.fds_system_feedback_images from public, anon, authenticated;
grant select on public.fds_system_feedback_images to authenticated;

create policy fds_feedback_images_read on public.fds_system_feedback_images for select to authenticated
using ((select public.bwf_has_role(array['admin'])));

insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('fds-system-feedback', 'fds-system-feedback', false, 8388608,
  array['image/jpeg', 'image/png', 'image/webp', 'image/gif']);

create function fds_feedback_private.can_upload()
returns boolean language sql stable security definer set search_path = '' as $$
  select auth.uid() is not null and exists (
    select 1 from public.platform_user_profiles p
    where p.active is true
      and (p.auth_user_id = auth.uid() or lower(p.email) = lower(coalesce(auth.jwt()->>'email', '')))
  );
$$;

revoke all on function fds_feedback_private.can_upload() from public, anon, authenticated;
grant execute on function fds_feedback_private.can_upload() to authenticated;

create policy fds_feedback_storage_insert on storage.objects for insert to authenticated
with check (
  bucket_id = 'fds-system-feedback'
  and (select fds_feedback_private.can_upload())
  and name ~ (
    '^(?:__thumbs/v1/)?' || (select auth.uid())::text ||
    '/[0-9a-f-]{36}/[0-5][.](?:jpg|png|webp|gif)(?:[.]webp)?$'
  )
);

create policy fds_feedback_storage_read on storage.objects for select to authenticated
using (bucket_id = 'fds-system-feedback' and (select public.bwf_has_role(array['admin'])));

create function fds_feedback_private.submit(
  p_request_id uuid, p_body text, p_urgency smallint, p_page_label text, p_image_paths text[]
)
returns uuid language plpgsql security definer set search_path = '' as $$
declare
  actor uuid := auth.uid();
  receipt uuid;
  saved_paths text[];
begin
  receipt := fds_feedback_private.submit(p_request_id, p_body, p_urgency, p_page_label, null::smallint);

  if p_image_paths is null or cardinality(p_image_paths) not between 1 and 6 or exists (
    select 1 from unnest(p_image_paths) with ordinality as image(path, position)
    where path is null
      or path !~ ('^' || actor::text || '/' || p_request_id::text || '/' || (position - 1) || '[.](jpg|png|webp|gif)$')
      or not exists (
        select 1 from storage.objects where bucket_id = 'fds-system-feedback' and name = image.path
      )
  ) then
    raise exception 'feedback_image_rejected' using errcode = '22023';
  end if;

  perform 1 from public.fds_system_feedback where id = receipt for update;

  select array_agg(object_path order by sort_order) into saved_paths
  from public.fds_system_feedback_images where feedback_id = receipt;

  if saved_paths is null then
    insert into public.fds_system_feedback_images (feedback_id, sort_order, object_path)
    select receipt, position - 1, path from unnest(p_image_paths) with ordinality as image(path, position);
  elsif saved_paths is distinct from p_image_paths then
    raise exception 'feedback_request_conflict' using errcode = '23505';
  end if;

  return receipt;
end;
$$;

create function public.fds_submit_system_feedback(
  p_request_id uuid, p_body text, p_urgency smallint, p_page_label text, p_image_paths text[]
)
returns uuid language sql security invoker set search_path = '' as $$
  select fds_feedback_private.submit(p_request_id, p_body, p_urgency, p_page_label, p_image_paths);
$$;

revoke all on function fds_feedback_private.submit(uuid, text, smallint, text, text[]),
  public.fds_submit_system_feedback(uuid, text, smallint, text, text[]) from public, anon, authenticated;
grant execute on function fds_feedback_private.submit(uuid, text, smallint, text, text[]),
  public.fds_submit_system_feedback(uuid, text, smallint, text, text[]) to authenticated;
