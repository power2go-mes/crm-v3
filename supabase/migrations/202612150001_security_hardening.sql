BEGIN;

-- These SECURITY DEFINER RPCs must never treat an anonymous caller as authorized.
CREATE OR REPLACE FUNCTION public.restore_recycle_bin_item(p_recycle_id UUID)
RETURNS BOOLEAN
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
    v_item RECORD;
BEGIN
    IF auth.uid() IS NULL THEN
        RAISE EXCEPTION 'Authentication required' USING errcode = '42501';
    END IF;
    IF NOT public.has_effective_permission(auth.uid(), 'recycle_bin.restore') THEN
        RAISE EXCEPTION 'Permission denied' USING errcode = '42501';
    END IF;

    SELECT * INTO v_item FROM public.crm_recycle_bin WHERE id = p_recycle_id;
    IF NOT FOUND THEN
        RAISE EXCEPTION 'Item not found in Recycle Bin' USING errcode = 'P0002';
    END IF;

    IF v_item.model_name = 'departments' THEN
        UPDATE public.departments SET deleted_at = NULL WHERE id = (v_item.record_id)::uuid;
    ELSIF v_item.model_name = 'leads' THEN
        INSERT INTO public.leads (id, title, first_name, last_name, company_name, email, phone, status, lead_source, lead_owner_id, created_by_id)
        VALUES (
            (v_item.record_id)::uuid,
            COALESCE(v_item.data->>'title', 'Mr'),
            COALESCE(v_item.data->>'first_name', 'Restored'),
            COALESCE(v_item.data->>'last_name', 'Lead'),
            v_item.data->>'company_name',
            v_item.data->>'email',
            v_item.data->>'phone',
            COALESCE(v_item.data->>'status', 'new'),
            v_item.data->>'lead_source',
            COALESCE((v_item.data->>'lead_owner_id')::uuid, v_item.deleted_by_id),
            COALESCE((v_item.data->>'created_by_id')::uuid, v_item.deleted_by_id)
        )
        ON CONFLICT (id) DO UPDATE SET updated_at = NOW();
    ELSIF v_item.model_name = 'accounts' THEN
        INSERT INTO public.accounts (id, name, industry, website, contact_number)
        VALUES (
            (v_item.record_id)::uuid,
            COALESCE(v_item.data->>'name', v_item.record_name),
            v_item.data->>'industry',
            v_item.data->>'website',
            v_item.data->>'contact_number'
        )
        ON CONFLICT (id) DO UPDATE SET updated_at = NOW();
    ELSIF v_item.model_name = 'contacts' THEN
        INSERT INTO public.contacts (id, first_name, last_name, email, phone)
        VALUES (
            (v_item.record_id)::uuid,
            COALESCE(v_item.data->>'first_name', 'Restored'),
            COALESCE(v_item.data->>'last_name', 'Contact'),
            v_item.data->>'email',
            v_item.data->>'phone'
        )
        ON CONFLICT (id) DO UPDATE SET updated_at = NOW();
    ELSIF v_item.model_name = 'opportunities' THEN
        INSERT INTO public.opportunities (id, name, stage, amount)
        VALUES (
            (v_item.record_id)::uuid,
            COALESCE(v_item.data->>'name', v_item.record_name),
            COALESCE(v_item.data->>'stage', 'Prospecting'),
            COALESCE((v_item.data->>'amount')::numeric, 0)
        )
        ON CONFLICT (id) DO UPDATE SET updated_at = NOW();
    ELSIF v_item.model_name = 'activities' THEN
        INSERT INTO public.activities (id, title, activity_type, status, priority)
        VALUES (
            (v_item.record_id)::uuid,
            COALESCE(v_item.data->>'title', v_item.record_name),
            COALESCE(v_item.data->>'activity_type', 'task'),
            COALESCE(v_item.data->>'status', 'pending'),
            COALESCE(v_item.data->>'priority', 'medium')
        )
        ON CONFLICT (id) DO UPDATE SET updated_at = NOW();
    ELSIF v_item.model_name = 'campaigns' THEN
        INSERT INTO public.campaigns (id, name, status, type, budget, start_date, end_date)
        VALUES (
            (v_item.record_id)::uuid,
            COALESCE(v_item.data->>'name', v_item.record_name),
            COALESCE(v_item.data->>'status', 'Planning'),
            COALESCE(v_item.data->>'type', 'Email'),
            COALESCE((v_item.data->>'budget')::numeric, 0),
            (v_item.data->>'start_date')::date,
            (v_item.data->>'end_date')::date
        )
        ON CONFLICT (id) DO UPDATE SET updated_at = NOW();
    END IF;

    DELETE FROM public.crm_recycle_bin WHERE id = p_recycle_id;
    RETURN TRUE;
END;
$$;

REVOKE ALL ON FUNCTION public.restore_recycle_bin_item(UUID) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.restore_recycle_bin_item(UUID) TO authenticated;

CREATE OR REPLACE FUNCTION public.add_opportunity_team_member(
    p_opportunity_id UUID,
    p_user_id UUID,
    p_team_role TEXT,
    p_access_level TEXT,
    p_split_percentage NUMERIC DEFAULT 0.00
)
RETURNS UUID
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
    v_opp RECORD;
    v_member_id UUID;
    v_current_user UUID := auth.uid();
BEGIN
    IF v_current_user IS NULL THEN
        RAISE EXCEPTION 'Authentication required' USING errcode = '42501';
    END IF;
    IF NOT public.has_effective_permission(v_current_user, 'opportunities.manage_team') THEN
        RAISE EXCEPTION 'Permission denied to manage opportunity team' USING errcode = '42501';
    END IF;

    SELECT * INTO v_opp FROM public.opportunities WHERE id = p_opportunity_id;
    IF NOT FOUND THEN
        RAISE EXCEPTION 'Opportunity not found' USING errcode = 'P0002';
    END IF;
    IF NOT EXISTS (
        SELECT 1
        FROM public.get_accessible_user_ids(v_current_user)
        WHERE accessible_user_id = v_opp.owner_id
    ) THEN
        RAISE EXCEPTION 'Access denied: can only manage teams for opportunities within your hierarchy'
            USING errcode = '42501';
    END IF;
    IF NOT EXISTS (
        SELECT 1 FROM public.user_profiles WHERE id = p_user_id AND is_active = TRUE
    ) THEN
        RAISE EXCEPTION 'Cannot add inactive user to opportunity team' USING errcode = 'P0003';
    END IF;

    INSERT INTO public.opportunity_team_members (
        opportunity_id, user_id, team_role, access_level, split_percentage
    ) VALUES (
        p_opportunity_id, p_user_id, COALESCE(p_team_role, 'Sales Rep'),
        COALESCE(p_access_level, 'read'), COALESCE(p_split_percentage, 0.00)
    )
    ON CONFLICT (opportunity_id, user_id)
    DO UPDATE SET
        team_role = EXCLUDED.team_role,
        access_level = EXCLUDED.access_level,
        split_percentage = EXCLUDED.split_percentage
    RETURNING id INTO v_member_id;

    IF p_user_id IS DISTINCT FROM v_current_user THEN
        INSERT INTO public.crm_notifications (user_id, title, message, url, category)
        VALUES (
            p_user_id,
            'Deal Team: ' || v_opp.name,
            'You were added as ' || p_team_role || ' on deal "' || v_opp.name ||
                '" with ' || p_split_percentage || '% split.',
            '/opportunities/' || p_opportunity_id,
            'deal'
        );
    END IF;

    RETURN v_member_id;
END;
$$;

REVOKE ALL ON FUNCTION public.add_opportunity_team_member(UUID, UUID, TEXT, TEXT, NUMERIC)
    FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.add_opportunity_team_member(UUID, UUID, TEXT, TEXT, NUMERIC)
    TO authenticated;

-- Direct workflow RPC calls are not trusted. Database triggers invoke this
-- SECURITY DEFINER function as its owner; server-side jobs may use service_role.
REVOKE ALL ON FUNCTION public.process_crm_workflow_event(TEXT, TEXT, UUID, JSONB)
    FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.process_crm_workflow_event(TEXT, TEXT, UUID, JSONB)
    TO service_role;

-- Keep existing SMTP credentials out of browser-readable account rows.
ALTER TABLE public.crm_email_accounts
    ADD COLUMN IF NOT EXISTS smtp_host TEXT,
    ADD COLUMN IF NOT EXISTS smtp_port INTEGER NOT NULL DEFAULT 587;

UPDATE public.crm_email_accounts
SET smtp_host = COALESCE(
        NULLIF(encrypted_tokens->>'smtp_host', ''),
        CASE provider
            WHEN 'microsoft' THEN 'smtp.office365.com'
            ELSE 'smtp.gmail.com'
        END
    ),
    smtp_port = CASE
        WHEN encrypted_tokens->>'smtp_port' IN ('25', '465', '587')
            THEN (encrypted_tokens->>'smtp_port')::INTEGER
        ELSE COALESCE(smtp_port, 587)
    END,
    auth_status = 'unconfigured',
    status_message = 'Re-enter mailbox credentials to store them securely.',
    encrypted_tokens = NULL;

ALTER TABLE public.crm_email_accounts
    ALTER COLUMN smtp_host SET DEFAULT 'smtp.gmail.com',
    ALTER COLUMN smtp_host SET NOT NULL,
    ADD CONSTRAINT crm_email_accounts_smtp_port_check CHECK (smtp_port IN (25, 465, 587));

CREATE TABLE IF NOT EXISTS public.crm_email_account_secrets (
    account_id UUID PRIMARY KEY REFERENCES public.crm_email_accounts(id) ON DELETE CASCADE,
    user_id UUID NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
    encrypted_credentials JSONB NOT NULL,
    created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

ALTER TABLE public.crm_email_account_secrets ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON TABLE public.crm_email_account_secrets FROM PUBLIC, anon, authenticated;
GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE public.crm_email_account_secrets TO service_role;

REVOKE ALL ON TABLE public.crm_email_accounts FROM PUBLIC, anon, authenticated;
GRANT SELECT (
    id, user_id, provider, email_address, display_name, is_active, is_default,
    auth_status, status_message, smtp_host, smtp_port, created_at, updated_at
) ON public.crm_email_accounts TO authenticated;
GRANT INSERT (
    user_id, provider, email_address, display_name, is_active, is_default,
    auth_status, status_message, smtp_host, smtp_port
) ON public.crm_email_accounts TO authenticated;
GRANT UPDATE (
    provider, email_address, display_name, is_active, is_default,
    auth_status, status_message, smtp_host, smtp_port, updated_at
) ON public.crm_email_accounts TO authenticated;
GRANT DELETE ON TABLE public.crm_email_accounts TO authenticated;

-- Do not allow activity creators to assign work outside their authorized scope.
DROP POLICY IF EXISTS activities_insert ON public.activities;
CREATE POLICY activities_insert ON public.activities FOR INSERT TO authenticated
WITH CHECK (
    (
        (activity_type = 'task' AND public.has_effective_permission(auth.uid(), 'tasks.create'))
        OR (activity_type = 'log_call' AND public.has_effective_permission(auth.uid(), 'calls.create'))
        OR (activity_type IN ('meeting', 'event') AND public.has_effective_permission(auth.uid(), 'meetings.create'))
    )
    AND (created_by_id IS NULL OR created_by_id = auth.uid())
    AND (
        assigned_to_id IS NULL
        OR assigned_to_id IN (
            SELECT accessible_user_id FROM public.get_accessible_user_ids(auth.uid())
        )
    )
);

DROP POLICY IF EXISTS activities_update ON public.activities;
CREATE POLICY activities_update ON public.activities FOR UPDATE TO authenticated
USING (
    (
        (activity_type = 'task' AND public.has_effective_permission(auth.uid(), 'tasks.update'))
        OR (activity_type = 'log_call' AND public.has_effective_permission(auth.uid(), 'calls.update'))
        OR (activity_type IN ('meeting', 'event') AND public.has_effective_permission(auth.uid(), 'meetings.update'))
    )
    AND (
        assigned_to_id IS NULL
        OR assigned_to_id IN (
            SELECT accessible_user_id FROM public.get_accessible_user_ids(auth.uid())
        )
        OR created_by_id = auth.uid()
    )
)
WITH CHECK (
    (
        (activity_type = 'task' AND public.has_effective_permission(auth.uid(), 'tasks.update'))
        OR (activity_type = 'log_call' AND public.has_effective_permission(auth.uid(), 'calls.update'))
        OR (activity_type IN ('meeting', 'event') AND public.has_effective_permission(auth.uid(), 'meetings.update'))
    )
    AND (
        assigned_to_id IS NULL
        OR assigned_to_id IN (
            SELECT accessible_user_id FROM public.get_accessible_user_ids(auth.uid())
        )
    )
);

COMMIT;
