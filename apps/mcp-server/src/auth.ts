import { createClient, SupabaseClient } from '@supabase/supabase-js';
import dotenv from 'dotenv';
import jwt from 'jsonwebtoken';
import { createCipheriv, createDecipheriv, createHash, randomBytes } from 'node:crypto';

dotenv.config({ path: '.env.local' });
dotenv.config({ path: '../../apps/web/.env.local' });
dotenv.config();

function getSupabaseConfig(): { url: string; key: string } {
  const url = process.env.NEXT_PUBLIC_SUPABASE_URL?.trim();
  const key = process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY?.trim();
  if (!url || !key) throw new Error('MCP requires the configured Supabase URL and publishable key');
  return { url, key };
}

export function getMcpJwtSecret(): string {
  const secret = process.env.MCP_JWT_SECRET?.trim();
  if (!secret) throw new Error('MCP_JWT_SECRET is required for MCP session tokens');
  return secret;
}

function brokerEncryptionKey(): Buffer {
  return createHash('sha256').update('finlonexa-mcp-broker-v1\0').update(getMcpJwtSecret()).digest();
}

function encryptDelegatedToken(token: string): string {
  const iv = randomBytes(12);
  const cipher = createCipheriv('aes-256-gcm', brokerEncryptionKey(), iv);
  const ciphertext = Buffer.concat([cipher.update(token, 'utf8'), cipher.final()]);
  return [iv, cipher.getAuthTag(), ciphertext].map(part => part.toString('base64url')).join('.');
}

function decryptDelegatedToken(value: string): string {
  const parts = value.split('.');
  if (parts.length !== 3) throw new Error('Invalid broker session');
  const [iv, tag, ciphertext] = parts.map(part => Buffer.from(part, 'base64url'));
  if (iv.length !== 12 || tag.length !== 16) throw new Error('Invalid broker session');
  const decipher = createDecipheriv('aes-256-gcm', brokerEncryptionKey(), iv);
  decipher.setAuthTag(tag);
  return Buffer.concat([decipher.update(ciphertext), decipher.final()]).toString('utf8');
}

export interface AuthenticatedUserContext {
  userId: string;
  email: string;
  fullName: string;
  roles: string[];
  primaryRole: string;
  managerId: string | null;
  permissions: string[];
  supabase: SupabaseClient; // Authenticated delegated client bound to user JWT
}

/**
 * Validates the caller's bearer token.
 * Token can either be:
 * 1) A direct Supabase Auth user access_token (JWT), OR
 * 2) An MCP broker audience-bound access token containing the delegated user session.
 * 
 * NEVER permits anonymous or unauthenticated access.
 */
export async function authenticateMcpRequest(authHeader?: string, brokerDepth = 0): Promise<AuthenticatedUserContext> {
  if (!authHeader || !authHeader.startsWith('Bearer ')) {
    throw new Error('Authentication required. Missing or malformed Authorization header. Please log in with FINLONEXA CRM.');
  }

  const token = authHeader.substring(7).trim();
  if (!token) {
    throw new Error('Authentication required. Empty bearer token.');
  }

  // Delegated client bound to user's Bearer token
  const { url, key } = getSupabaseConfig();
  const delegatedClient = createClient(url, key, {
    auth: {
      persistSession: false,
      autoRefreshToken: false,
    },
    global: {
      headers: {
        Authorization: `Bearer ${token}`,
      },
    },
  });

  // Verify the user identity with Supabase Auth
  const { data: { user }, error: authError } = await delegatedClient.auth.getUser(token);

  if (authError || !user) {
    try {
      if (brokerDepth > 0) throw new Error('Nested broker tokens are not allowed');
      const decoded = jwt.verify(token, getMcpJwtSecret(), {
        audience: 'finlonexa-crm-mcp', issuer: 'https://finlonexa-crm.internal/auth',
      }) as jwt.JwtPayload;
      if (decoded && typeof decoded.sub === 'string' && typeof decoded.delegated_session === 'string') {
        const delegated = await authenticateMcpRequest(`Bearer ${decryptDelegatedToken(decoded.delegated_session)}`, brokerDepth + 1);
        if (delegated.userId !== decoded.sub) throw new Error('Broker token user does not match the CRM session');
        return delegated;
      }
    } catch {
      // Ignored
    }

    throw new Error(`Invalid or expired authentication session: ${authError?.message || 'Verification failed'}`);
  }

  // Fetch user profile from user_profiles (columns: id, email, first_name, last_name, is_active)
  const [profileResult, rolesResult] = await Promise.all([
    delegatedClient
      .from('user_profiles')
      .select('id, email, first_name, last_name, is_active')
      .eq('id', user.id)
      .single(),
    delegatedClient
      .from('user_roles')
      .select('role_id')
      .eq('user_id', user.id),
  ]);
  const { data: profile, error: profileError } = profileResult;

  if (profileError || !profile) throw new Error('CRM user profile could not be verified');
  if (profile.is_active === false) {
    throw new Error('User account is inactive. Access denied to FINLONEXA MCP server.');
  }

  // Fetch assigned roles from user_roles (columns: user_id, role_id)
  const { data: userRoles, error: rolesError } = rolesResult;

  if (rolesError) throw new Error('CRM role assignments could not be verified');
  const assignedRoles = (userRoles || []).map((r: any) => r.role_id).filter(Boolean);

  if (!assignedRoles.length) throw new Error('No CRM role is assigned');

  // Fetch dynamic permissions from role_permissions (columns: role_id, permission_id, is_granted)
  const { data: permissionsData, error: permissionsError } = await delegatedClient
    .from('role_permissions')
    .select('permission_id, is_granted')
    .in('role_id', assignedRoles)
    .eq('is_granted', true);

  if (permissionsError) throw new Error('CRM permissions could not be verified');
  const effectivePermissions = new Set((permissionsData || []).map((p: any) => p.permission_id));

  const fullName = profile ? `${profile.first_name || ''} ${profile.last_name || ''}`.trim() : (user.email || 'CRM User');

  return {
    userId: user.id,
    email: user.email || '',
    fullName: fullName || user.email || 'CRM User',
    roles: assignedRoles,
    primaryRole: assignedRoles[0],
    managerId: null,
    permissions: Array.from(effectivePermissions),
    supabase: delegatedClient,
  };
}

/**
 * Mint audience-bound MCP token for OAuth 2.1 broker
 */
export function mintMcpSessionToken(userId: string, email: string, supabaseToken: string): string {
  const decoded = jwt.decode(supabaseToken);
  if (!decoded || typeof decoded === 'string' || typeof decoded.exp !== 'number') {
    throw new Error('Cannot mint an MCP token without a valid user token expiry');
  }
  const remainingSeconds = decoded.exp - Math.floor(Date.now() / 1000);
  if (remainingSeconds <= 0) throw new Error('The CRM user session has expired');
  return jwt.sign(
    {
      sub: userId,
      email,
      delegated_session: encryptDelegatedToken(supabaseToken),
    },
    getMcpJwtSecret(),
    {
      audience: 'finlonexa-crm-mcp',
      issuer: 'https://finlonexa-crm.internal/auth',
      expiresIn: Math.min(remainingSeconds, 3600),
    }
  );
}

export function mintMcpRefreshToken(userId: string, refreshToken: string): string {
  return jwt.sign({ sub: userId, refresh_session: encryptDelegatedToken(refreshToken), token_type: 'refresh' }, getMcpJwtSecret(), {
    audience: 'finlonexa-crm-mcp', issuer: 'https://finlonexa-crm.internal/auth', expiresIn: '30d',
  });
}

export async function refreshMcpSession(refreshToken: string) {
  const claims = jwt.verify(refreshToken, getMcpJwtSecret(), { audience: 'finlonexa-crm-mcp', issuer: 'https://finlonexa-crm.internal/auth' }) as jwt.JwtPayload;
  if (claims.token_type !== 'refresh' || typeof claims.sub !== 'string' || typeof claims.refresh_session !== 'string') throw new Error('Invalid MCP refresh token');
  const { url, key } = getSupabaseConfig();
  const client = createClient(url, key, { auth: { persistSession: false, autoRefreshToken: false } });
  const { data, error } = await client.auth.refreshSession({ refresh_token: decryptDelegatedToken(claims.refresh_session) });
  if (error || !data.session?.access_token || !data.session.refresh_token) throw new Error('Refresh token is invalid or expired');
  const user = await authenticateMcpRequest(`Bearer ${data.session.access_token}`);
  if (user.userId !== claims.sub) throw new Error('Refresh token user mismatch');
  return { accessToken: mintMcpSessionToken(user.userId, user.email, data.session.access_token), refreshToken: mintMcpRefreshToken(user.userId, data.session.refresh_token), user };
}

export function getMcpSessionTokenExpiry(token: string): Date {
  const claims = jwt.decode(token);
  if (!claims || typeof claims === 'string' || typeof claims.exp !== 'number') {
    throw new Error('MCP token expiry is unavailable');
  }
  return new Date(claims.exp * 1000);
}
