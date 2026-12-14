begin;

-- The field-boundary migration intentionally revoked broad SELECT grants, but
-- write grants must remain explicit for authenticated RLS-protected clients.
grant insert, update on public.accounts, public.contacts, public.campaigns to authenticated;

commit;
