-- Owners may remove notifications they have already seen.
drop policy if exists notifications_owner_delete on public.notifications;
create policy notifications_owner_delete on public.notifications
  for delete to authenticated
  using (user_id = auth.uid());
