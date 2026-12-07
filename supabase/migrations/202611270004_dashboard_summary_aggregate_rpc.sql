-- Migration: Server-side secure aggregation RPC for dashboard summary
-- Preserves RLS, user hierarchy, and avoids client-side PostgREST row truncation

CREATE OR REPLACE FUNCTION public.get_dashboard_summary_stats()
RETURNS JSONB
LANGUAGE plpgsql
SECURITY INVOKER
SET search_path = pg_catalog, public
AS $$
DECLARE
    v_total_leads BIGINT;
    v_active_opps BIGINT;
    v_total_pipeline NUMERIC;
    v_closed_won_revenue NUMERIC;
    v_pending_tasks BIGINT;
BEGIN
    IF auth.uid() IS NULL OR NOT public.has_effective_permission(auth.uid(), 'dashboard.view') THEN
        RAISE EXCEPTION 'Dashboard denied' USING ERRCODE = '42501';
    END IF;
    -- All queries run with SECURITY INVOKER under caller's RLS context
    SELECT COUNT(*) INTO v_total_leads FROM public.leads;

    SELECT 
        COUNT(*),
        COALESCE(SUM(amount), 0)
    INTO 
        v_active_opps,
        v_total_pipeline
    FROM public.opportunities
    WHERE regexp_replace(lower(trim(coalesce(stage, ''))), '[[:space:]_]+', '', 'g')
      NOT IN ('closedlost', 'lost', 'closedwon', 'won');

    SELECT 
        COALESCE(SUM(amount), 0)
    INTO 
        v_closed_won_revenue
    FROM public.opportunities
    WHERE regexp_replace(lower(trim(coalesce(stage, ''))), '[[:space:]_]+', '', 'g')
      IN ('closedwon', 'won');

    SELECT COUNT(*) INTO v_pending_tasks 
    FROM public.activities 
    WHERE activity_type = 'task' 
      AND assigned_to_id = auth.uid() 
      AND status NOT IN ('completed', 'cancelled');

    RETURN jsonb_build_object(
        'totalLeadsInScope', v_total_leads,
        'activeOpportunities', v_active_opps,
        'totalPipelineValue', v_total_pipeline,
        'closedWonRevenue', v_closed_won_revenue,
        'pendingTasks', v_pending_tasks
    );
END;
$$;

REVOKE ALL ON FUNCTION public.get_dashboard_summary_stats() FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.get_dashboard_summary_stats() TO authenticated;
