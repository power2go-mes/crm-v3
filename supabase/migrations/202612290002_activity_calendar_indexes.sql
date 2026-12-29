-- Supports calendar feed/sync lookups by owner and time window.
create index if not exists activities_assigned_start_id_idx
  on public.activities(assigned_to_id, start_time, id);

create index if not exists activities_created_start_id_idx
  on public.activities(created_by_id, start_time, id);
