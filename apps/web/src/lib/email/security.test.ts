import { afterEach, describe, expect, it } from 'vitest';
import { decryptEmailCredential, encryptEmailCredential, isPublicSmtpAddress } from './security';

describe('email credential security', () => {
  const originalKey = process.env.EMAIL_CREDENTIALS_ENCRYPTION_KEY;

  afterEach(() => {
    if (originalKey === undefined) delete process.env.EMAIL_CREDENTIALS_ENCRYPTION_KEY;
    else process.env.EMAIL_CREDENTIALS_ENCRYPTION_KEY = originalKey;
  });

  it('encrypts credentials and binds them to their account and owner', () => {
    process.env.EMAIL_CREDENTIALS_ENCRYPTION_KEY = 'a'.repeat(64);
    const encrypted = encryptEmailCredential('smtp-password', 'account-id', 'user-id');

    expect(encrypted.ciphertext).not.toContain('smtp-password');
    expect(decryptEmailCredential(encrypted, 'account-id', 'user-id')).toBe('smtp-password');
    expect(() => decryptEmailCredential(encrypted, 'different-account', 'user-id')).toThrow();
  });

  it('rejects private and special-use SMTP destination addresses', () => {
    expect(isPublicSmtpAddress('127.0.0.1')).toBe(false);
    expect(isPublicSmtpAddress('169.254.169.254')).toBe(false);
    expect(isPublicSmtpAddress('10.0.0.5')).toBe(false);
    expect(isPublicSmtpAddress('::1')).toBe(false);
    expect(isPublicSmtpAddress('8.8.8.8')).toBe(true);
    expect(isPublicSmtpAddress('2606:4700:4700::1111')).toBe(true);
  });
});
