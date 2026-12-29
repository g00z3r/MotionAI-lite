import { createHash, randomBytes } from 'node:crypto';
import type { OAuthProvider } from '../../../shared/integrations';
import { oauthProviders } from '../../../shared/integrations';
import { ServiceError } from '../../core/errors';

export interface ProviderToken {
  access: string;
  refresh?: string;
  expires: number;
}

const googleRoot = 'https://www.googleapis.com/auth/';
const microsoftRoot = 'https://graph.microsoft.com/';
const scopes: Record<OAuthProvider, string[]> = {
  'google-calendar': [googleRoot + 'calendar.calendarlist.readonly', googleRoot + 'calendar.events.readonly'],
  gmail: [googleRoot + 'gmail.readonly'],
  'outlook-calendar': [microsoftRoot + 'User.Read', microsoftRoot + 'Calendars.ReadBasic', 'offline_access'],
  'outlook-mail': [microsoftRoot + 'User.Read', microsoftRoot + 'Mail.Read', 'offline_access']
};
export const isGoogle = (provider: OAuthProvider) => provider === 'gmail' || provider === 'google-calendar';
export const isMail = (provider: string) => provider === 'gmail' || provider === 'outlook-mail';
const pending = new Map<string, { provider: OAuthProvider; verifier: string; redirect: string; semesterId: string; storeKey: string; replaceId?: string; expires: number }>();

function settings(provider: OAuthProvider) {
  if (isGoogle(provider)) {
    return {
      clientId: process.env.MOTION_GOOGLE_CLIENT_ID,
      secret: process.env.MOTION_GOOGLE_CLIENT_SECRET,
      auth: 'https://accounts.google.com/o/oauth2/v2/auth',
      token: 'https://oauth2.googleapis.com/token',
      hostname: '127.0.0.1'
    };
  }
  return {
    clientId: process.env.MOTION_MICROSOFT_CLIENT_ID,
    secret: undefined,
    auth: 'https://login.microsoftonline.com/common/oauth2/v2.0/authorize',
    token: 'https://login.microsoftonline.com/common/oauth2/v2.0/token',
    hostname: 'localhost'
  };
}

export function configuredProviders() {
  return oauthProviders.filter(provider => !!settings(provider).clientId);
}

export function authorize(provider: OAuthProvider, input: { semesterId: string; storeKey: string; replaceId?: string }) {
  const config = settings(provider);
  if (!config.clientId) throw new ServiceError('PROVIDER_SETUP', 'Set up this provider’s desktop OAuth application before connecting.');
  const verifier = randomBytes(48).toString('base64url');
  const state = randomBytes(24).toString('base64url');
  const now = Date.now();
  for (const [key, record] of pending) if (record.expires <= now) pending.delete(key);
  if (pending.size >= 24) pending.delete(pending.keys().next().value!);
  const redirect = `http://${config.hostname}:${Number(process.env.PORT || 3001)}/api/integrations/oauth/callback`;
  pending.set(state, { provider, verifier, redirect, ...input, expires: now + 10 * 60_000 });
  const url = new URL(config.auth);
  url.search = new URLSearchParams({
    client_id: config.clientId, response_type: 'code', redirect_uri: redirect, state,
    code_challenge: createHash('sha256').update(verifier).digest('base64url'), code_challenge_method: 'S256',
    scope: scopes[provider].join(' '), ...(isGoogle(provider) ? { access_type: 'offline', prompt: 'consent select_account' } : { prompt: 'select_account' })
  }).toString();
  return url.href;
}

async function exchange(provider: OAuthProvider, parameters: Record<string, string>): Promise<ProviderToken> {
  const config = settings(provider);
  if (!config.clientId) throw new ServiceError('PROVIDER_SETUP', 'Provider setup is missing.');
  const response = await fetch(config.token, {
    method: 'POST', redirect: 'error', signal: AbortSignal.timeout(12_000),
    body: new URLSearchParams({ client_id: config.clientId, ...parameters, ...(config.secret ? { client_secret: config.secret } : {}) })
  });
  if (!response.ok) throw new ServiceError('RECONNECT', 'Reconnect with the provider to continue.');
  const data = await response.json() as { access_token?: string; refresh_token?: string; expires_in?: number; scope?: string };
  if (typeof data.access_token !== 'string' || !Number.isFinite(data.expires_in)) {
    throw new ServiceError('RECONNECT', 'The provider did not return a usable authorization.');
  }
  if (data.scope) {
    const granted = new Set(data.scope.toLowerCase().split(/\s+/).map(value => value.replace(microsoftRoot.toLowerCase(), '')));
    if (scopes[provider].some(value => value !== 'offline_access' && !granted.has(value.toLowerCase().replace(microsoftRoot.toLowerCase(), '')))) {
      throw new ServiceError('RECONNECT', 'Approve the requested read access on the provider’s sign-in page.');
    }
  }
  return { access: data.access_token, refresh: data.refresh_token, expires: Date.now() + Number(data.expires_in) * 1000 };
}

export async function consumeAuthorization(storeKey: string, host: string | undefined, state: unknown, code: unknown) {
  if (typeof state !== 'string' || typeof code !== 'string' || code.length > 4096) throw new ServiceError('RECONNECT', 'Authorization was not completed.');
  const record = pending.get(state);
  if (!record || record.expires < Date.now() || record.storeKey !== storeKey || new URL(record.redirect).host !== host) {
    throw new ServiceError('RECONNECT', 'Start a fresh connection from Motion.');
  }
  pending.delete(state);
  const token = await exchange(record.provider, { grant_type: 'authorization_code', code, code_verifier: record.verifier, redirect_uri: record.redirect });
  return { provider: record.provider, semesterId: record.semesterId, replaceId: record.replaceId, token };
}

export async function refreshAuthorization(provider: OAuthProvider, token: ProviderToken) {
  if (token.expires > Date.now() + 120_000) return token;
  if (!token.refresh) throw new ServiceError('RECONNECT', 'This connection needs your sign-in.');
  const refreshed = await exchange(provider, { grant_type: 'refresh_token', refresh_token: token.refresh });
  return { ...refreshed, refresh: refreshed.refresh ?? token.refresh };
}
