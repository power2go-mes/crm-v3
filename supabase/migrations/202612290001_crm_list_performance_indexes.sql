-- Targeted composite indexes for the primary CRM list filters and sort orders.
-- Each index matches an existing UI query pattern; all are safe to re-run.

create index if not exists accounts_owner_created_idx
  on public.accounts(account_owner_id, created_at desc, id);

create index if not exists accounts_updated_id_idx
  on public.accounts(updated_at desc, id);

create index if not exists campaigns_status_start_id_idx
  on public.campaigns(status, start_date desc, id);

create index if not exists campaigns_owner_start_id_idx
  on public.campaigns(campaign_owner_id, start_date desc, id);

create index if not exists opportunities_owner_close_id_idx
  on public.opportunities(owner_id, close_date desc, id);

create index if not exists opportunities_account_close_id_idx
  on public.opportunities(account_id, close_date, id);

create index if not exists contacts_account_created_id_idx
  on public.contacts(account_id, created_at desc, id);

create index if not exists contacts_owner_created_id_idx
  on public.contacts(contact_owner_id, created_at desc, id);
