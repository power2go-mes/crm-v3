import { afterEach, describe, expect, it, vi } from 'vitest';
import { createPendingConfirmation, consumeConfirmationToken, recordAudit } from './guardrails';
import type { AuthenticatedUserContext } from './auth';

afterEach(() => vi.useRealTimers());

describe('destructive confirmation binding', () => {
  const target = { entityType: 'lead', recordId: 'lead-1' };
  it('accepts only the original target once', () => {
    const token = createPendingConfirmation('user-1', 'delete_record', target);
    expect(() => consumeConfirmationToken('user-1', token, 'delete_record', target)).not.toThrow();
    expect(() => consumeConfirmationToken('user-1', token, 'delete_record', target)).toThrow(/Invalid or expired/);
  });
  it('rejects a different user, entity, record, and action without consuming the token', () => {
    const token = createPendingConfirmation('user-1', 'delete_record', target);
    expect(() => consumeConfirmationToken('user-2', token, 'delete_record', target)).toThrow(/another user/);
    expect(() => consumeConfirmationToken('user-1', token, 'delete_record', { entityType: 'account', recordId: 'lead-1' })).toThrow(/does not match/);
    expect(() => consumeConfirmationToken('user-1', token, 'delete_record', { entityType: 'lead', recordId: 'lead-2' })).toThrow(/does not match/);
    expect(() => consumeConfirmationToken('user-1', token, 'update_record', target)).toThrow(/not "update_record"/);
    expect(() => consumeConfirmationToken('user-1', token, 'delete_record', target)).not.toThrow();
  });
  it('expires after five minutes', () => {
    vi.useFakeTimers();
    const token = createPendingConfirmation('user-1', 'delete_record', target);
    vi.advanceTimersByTime(300001);
    expect(() => consumeConfirmationToken('user-1', token, 'delete_record', target)).toThrow(/expired/);
  });
});

describe('audit persistence', () => {
  const entry = { toolName: 'crm_list_leads', arguments: { secret: 'never log this' }, status: 'SUCCESS' as const };
  function context(insert: ReturnType<typeof vi.fn>) {
    return { userId: 'user-1', primaryRole: 'BDO', supabase: { from: () => ({ insert }) } } as unknown as AuthenticatedUserContext;
  }
  it('accepts a successful insert', async () => {
    const insert = vi.fn().mockResolvedValue({ error: null });
    await expect(recordAudit(context(insert), entry)).resolves.toBeUndefined();
    expect(insert.mock.calls[0][0][0].details).toEqual({ user_role: 'BDO' });
  });
  it('surfaces a returned database error', async () => {
    const insert = vi.fn().mockResolvedValue({ error: { code: '42501' } });
    const log = vi.spyOn(console, 'error').mockImplementation(() => {});
    await expect(recordAudit(context(insert), entry)).rejects.toThrow(/audit persistence failed/);
    log.mockRestore();
  });
  it('surfaces a thrown database failure', async () => {
    const insert = vi.fn().mockRejectedValue(new Error('connection lost'));
    await expect(recordAudit(context(insert), entry)).rejects.toThrow(/connection lost/);
  });
});
