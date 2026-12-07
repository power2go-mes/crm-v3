import { describe, expect, it, vi } from 'vitest';
import { boundedLimit, crmTools, maskConfiguredLeadFields, safeSearchTerm } from './tools';
import type { AuthenticatedUserContext } from './auth';

describe('MCP input bounds', () => {
  it('rejects invalid limits and malformed search filters', () => {
    expect(boundedLimit(undefined, 10, 50)).toBe(10);
    expect(boundedLimit(5, 10, 50)).toBe(5);
    expect(() => boundedLimit(-1, 10, 50)).toThrow();
    expect(() => boundedLimit(1.5, 10, 50)).toThrow();
    expect(() => boundedLimit(Number.POSITIVE_INFINITY, 10, 50)).toThrow();
    expect(safeSearchTerm('  Ayesha Malik  ')).toBe('Ayesha Malik');
    expect(() => safeSearchTerm('Ayesha),id.eq.secret')).toThrow();
    expect(() => safeSearchTerm('%')).toThrow();
  });
});

describe('MCP dashboard authorization', () => {
  const tool = crmTools.find(t => t.name === 'crm_get_dashboard_summary')!;
  it('denies without permission before calling the aggregate RPC', async () => {
    const rpc = vi.fn();
    const ctx = { permissions: [], supabase: { rpc } } as unknown as AuthenticatedUserContext;
    await expect(tool.handler({}, ctx)).rejects.toThrow(/Access Denied/);
    expect(rpc).not.toHaveBeenCalled();
  });
  it('reports an RPC failure instead of returning zero metrics', async () => {
    const ctx = { permissions: ['dashboard.view'], supabase: { rpc: vi.fn().mockResolvedValue({ data: null, error: { message: 'down' } }) } } as unknown as AuthenticatedUserContext;
    await expect(tool.handler({}, ctx)).rejects.toThrow(/unavailable/);
  });
});

describe('MCP opportunity edits', () => {
  const tool = crmTools.find(t => t.name === 'crm_update_opportunity')!;
  const opportunityId = '11111111-1111-4111-8111-111111111111';
  it('denies writes without the update permission', async () => {
    const from = vi.fn();
    await expect(tool.handler({ opportunityId, stage: 'qualification' }, { permissions: [], supabase: { from } } as unknown as AuthenticatedUserContext)).rejects.toThrow(/Access Denied/);
    expect(from).not.toHaveBeenCalled();
  });
  it('rejects invalid edits before writing', async () => {
    const update = vi.fn();
    const from = vi.fn(() => ({ select: () => ({ eq: () => ({ single: async () => ({ data: { id: opportunityId }, error: null }) }) }), update }));
    const ctx = { permissions: ['opportunities.update'], supabase: { from } } as unknown as AuthenticatedUserContext;
    await expect(tool.handler({ opportunityId, stage: 'made_up_stage' }, ctx)).rejects.toThrow(/Invalid opportunity stage/);
    await expect(tool.handler({ opportunityId, amount: -1 }, ctx)).rejects.toThrow(/nonnegative/);
    expect(update).not.toHaveBeenCalled();
  });
});

describe('MCP employee lookup', () => {
  const tool = crmTools.find(t => t.name === 'crm_list_users')!;
  it('requires users.view and fails closed if hierarchy lookup fails', async () => {
    const rpc = vi.fn().mockResolvedValue({ data: null, error: { message: 'denied' } });
    const ctx = { userId: 'self', permissions: [], supabase: { rpc } } as unknown as AuthenticatedUserContext;
    await expect(tool.handler({}, ctx)).rejects.toThrow(/Access Denied/);
    expect(rpc).not.toHaveBeenCalled();
    ctx.permissions = ['users.view'];
    await expect(tool.handler({}, ctx)).rejects.toThrow(/hierarchy scope/);
  });
});

describe('MCP account creation', () => {
  const tool = crmTools.find(t => t.name === 'crm_create_account')!;
  it('assigns the account to the authenticated caller and rejects a client-supplied owner', async () => {
    const insert = vi.fn().mockReturnValue({ select: () => ({ single: async () => ({ data: { id: 'new-account' }, error: null }) }) });
    const ctx = { userId: 'authenticated-user', permissions: ['accounts.create'], supabase: { from: () => ({ insert }) } } as unknown as AuthenticatedUserContext;
    await expect(tool.handler({ name: 'Atlas Energy', account_owner_id: 'spoofed-owner' }, ctx)).rejects.toThrow(/Unsupported account field/);
    const result = await tool.handler({ name: '  Atlas Energy  ' }, ctx);
    expect(result).toEqual({ id: 'new-account', name: 'Atlas Energy' });
    expect(insert).toHaveBeenCalledWith({ name: 'Atlas Energy', account_owner_id: 'authenticated-user' });
  });
});

describe('MCP Lead field masking', () => {
  it('removes denied configured fields before responding', async () => {
    const definitions = [{ id: 'email-field', key: 'email' }, { id: 'name-field', key: 'first_name' }];
    const ctx = { supabase: {
      from: () => ({ select: () => ({ eq: async () => ({ data: definitions, error: null }) }) }),
      rpc: async (_name: string, args: { fid: string }) => ({ data: args.fid === 'name-field', error: null }),
    } } as unknown as AuthenticatedUserContext;
    const result = await maskConfiguredLeadFields([{ id: 'lead-1', email: 'private@example.com', first_name: 'Ayesha' }], ctx);
    expect(result).toEqual([{ id: 'lead-1', first_name: 'Ayesha' }]);
  });
  it('fails closed if permission metadata cannot be read', async () => {
    const ctx = { supabase: { from: () => ({ select: () => ({ eq: async () => ({ data: null, error: { message: 'denied' } }) }) }) } } as unknown as AuthenticatedUserContext;
    await expect(maskConfiguredLeadFields([{ email: 'private@example.com' }], ctx)).rejects.toThrow(/visibility could not be verified/);
  });
});

describe('MCP Lead deletion', () => {
  it('archives a confirmed Lead using the recovery-aware database operation', async () => {
    const rpc = vi.fn().mockResolvedValue({ data: 1, error: null });
    const deleteRow = vi.fn();
    const ctx = {
      userId: 'mcp-archive-test-user',
      permissions: ['leads.delete'],
      supabase: {
        from: () => ({ select: () => ({ eq: () => ({ single: async () => ({ data: { id: 'lead-1' }, error: null }) }) }), delete: deleteRow }),
        rpc,
      },
    } as unknown as AuthenticatedUserContext;
    const prepare = crmTools.find(t => t.name === 'crm_prepare_delete_record')!;
    const execute = crmTools.find(t => t.name === 'crm_execute_delete_record')!;
    const pending = await prepare.handler({ entityType: 'lead', recordId: 'lead-1' }, ctx);
    expect(pending.warning).toMatch(/can be restored/);
    const result = await execute.handler({ entityType: 'lead', recordId: 'lead-1', confirmationToken: pending.confirmationToken }, ctx);
    expect(result.success).toBe(true);
    expect(rpc).toHaveBeenCalledWith('lead_archive_selected', { p_ids: ['lead-1'] });
    expect(deleteRow).not.toHaveBeenCalled();
  });
});
