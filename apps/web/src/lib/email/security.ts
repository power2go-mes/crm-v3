import { createCipheriv, createDecipheriv, randomBytes } from 'node:crypto';
import { lookup as dnsLookup } from 'node:dns/promises';
import { BlockList, isIP, type LookupFunction } from 'node:net';

type EncryptedEmailCredential = {
  version: 1;
  iv: string;
  tag: string;
  ciphertext: string;
};

const blockedNetworks = new BlockList();

for (const [subnet, prefix] of [
  ['0.0.0.0', 8], ['10.0.0.0', 8], ['100.64.0.0', 10], ['127.0.0.0', 8],
  ['169.254.0.0', 16], ['172.16.0.0', 12], ['192.0.0.0', 24], ['192.0.2.0', 24],
  ['192.88.99.0', 24], ['192.168.0.0', 16], ['198.18.0.0', 15], ['198.51.100.0', 24],
  ['203.0.113.0', 24], ['224.0.0.0', 4], ['240.0.0.0', 4],
] as const) {
  blockedNetworks.addSubnet(subnet, prefix, 'ipv4');
}

for (const [subnet, prefix] of [
  ['::', 128], ['::1', 128], ['64:ff9b::', 96], ['100::', 64],
  ['2001::', 23], ['2001:db8::', 32], ['2002::', 16], ['fc00::', 7], ['fe80::', 10],
  ['ff00::', 8],
] as const) {
  blockedNetworks.addSubnet(subnet, prefix, 'ipv6');
}

export function isPublicSmtpAddress(address: string): boolean {
  const family = isIP(address);
  if (family === 6 && address.toLowerCase().startsWith('::ffff:')) return false;
  return family !== 0 && !blockedNetworks.check(address, family === 4 ? 'ipv4' : 'ipv6');
}

function getCredentialKey(): Buffer {
  const key = process.env.EMAIL_CREDENTIALS_ENCRYPTION_KEY;
  if (!key) throw new Error('EMAIL_CREDENTIALS_ENCRYPTION_KEY is not configured');

  const decoded = /^[a-f0-9]{64}$/i.test(key) ? Buffer.from(key, 'hex') : Buffer.from(key, 'base64');
  if (decoded.length !== 32) {
    throw new Error('EMAIL_CREDENTIALS_ENCRYPTION_KEY must encode exactly 32 bytes');
  }
  return decoded;
}

export function encryptEmailCredential(
  password: string,
  accountId: string,
  userId: string
): EncryptedEmailCredential {
  const iv = randomBytes(12);
  const cipher = createCipheriv('aes-256-gcm', getCredentialKey(), iv);
  cipher.setAAD(Buffer.from(`${accountId}:${userId}`));
  const ciphertext = Buffer.concat([cipher.update(password, 'utf8'), cipher.final()]);

  return {
    version: 1,
    iv: iv.toString('base64'),
    tag: cipher.getAuthTag().toString('base64'),
    ciphertext: ciphertext.toString('base64'),
  };
}

export function decryptEmailCredential(
  value: unknown,
  accountId: string,
  userId: string
): string {
  if (
    !value ||
    typeof value !== 'object' ||
    !('version' in value) ||
    value.version !== 1 ||
    !('iv' in value) ||
    typeof value.iv !== 'string' ||
    !('tag' in value) ||
    typeof value.tag !== 'string' ||
    !('ciphertext' in value) ||
    typeof value.ciphertext !== 'string'
  ) {
    throw new Error('Stored email credential has an invalid format');
  }

  const decipher = createDecipheriv(
    'aes-256-gcm',
    getCredentialKey(),
    Buffer.from(value.iv, 'base64')
  );
  decipher.setAAD(Buffer.from(`${accountId}:${userId}`));
  decipher.setAuthTag(Buffer.from(value.tag, 'base64'));
  return Buffer.concat([
    decipher.update(Buffer.from(value.ciphertext, 'base64')),
    decipher.final(),
  ]).toString('utf8');
}

export async function getSafeSmtpDestination(
  host: string,
  port: number
): Promise<{ host: string; port: number; lookup: LookupFunction }> {
  const normalizedHost = host.trim().toLowerCase().replace(/\.$/, '');
  if (
    !/^(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z]{2,63}$/.test(normalizedHost) ||
    isIP(normalizedHost)
  ) {
    throw new Error('SMTP host must be a permitted DNS hostname');
  }
  if (![25, 465, 587].includes(port)) {
    throw new Error('SMTP port must be 25, 465, or 587');
  }

  const allowedHosts = new Set([
    'smtp.gmail.com',
    'smtp.office365.com',
    ...(process.env.SMTP_ALLOWED_HOSTS ?? process.env.SMTP_TEST_ALLOWED_HOSTS ?? '')
      .split(',')
      .map((value) => value.trim().toLowerCase().replace(/\.$/, ''))
      .filter(Boolean),
  ]);
  if (!allowedHosts.has(normalizedHost)) {
    throw new Error('SMTP host is not permitted');
  }

  const addresses = await dnsLookup(normalizedHost, { all: true, verbatim: true });
  if (!addresses.length || addresses.some(({ address }) => !isPublicSmtpAddress(address))) {
    throw new Error('SMTP host resolves to a restricted network address');
  }

  const lookup: LookupFunction = (requestedHost, options, callback) => {
    if (requestedHost.toLowerCase().replace(/\.$/, '') !== normalizedHost) {
      const error = Object.assign(new Error('Unexpected SMTP DNS lookup'), { code: 'ENOTFOUND' });
      callback(error, '', 0);
      return;
    }

    const compatibleAddresses = options.family
      ? addresses.filter(({ family }) => family === options.family)
      : addresses;
    if (!compatibleAddresses.length) {
      const error = Object.assign(new Error('No permitted SMTP address for requested family'), {
        code: 'ENOTFOUND',
      });
      callback(error, '', 0);
      return;
    }
    if (options.all) {
      callback(null, compatibleAddresses);
      return;
    }
    const [address] = compatibleAddresses;
    callback(null, address.address, address.family);
  };

  return { host: normalizedHost, port, lookup };
}
