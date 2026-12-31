import { PublicClientApplication, type AccountInfo, type AuthenticationResult } from '@azure/msal-node';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import path from 'node:path';
import open from 'open';
import type { OutlookAccountConfig } from './types.js';

const GRAPH_SCOPES = ['User.Read', 'Mail.ReadWrite', 'Mail.Send', 'MailboxSettings.ReadWrite', 'offline_access'];
const GRAPH_BASE_URL = 'https://graph.microsoft.com/v1.0';

export class OutlookAccountClient {
    private readonly msal: PublicClientApplication;
    private accessToken?: string;
    private expiresAt = 0;

    constructor(readonly config: OutlookAccountConfig) {
        const authority = config.kind === 'personal'
            ? 'https://login.microsoftonline.com/consumers'
            : `https://login.microsoftonline.com/${config.tenantId || 'organizations'}`;
        this.msal = new PublicClientApplication({
            auth: { clientId: config.clientId, authority },
            cache: { cachePlugin: this.createCachePlugin() },
        });
    }

    private createCachePlugin() {
        return {
            beforeCacheAccess: async (context: { tokenCache: { deserialize(value: string): void } }) => {
                try {
                    const serialized = await readFile(this.config.tokenCachePath, 'utf8');
                    context.tokenCache.deserialize(serialized);
                } catch (error) {
                    if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw error;
                }
            },
            afterCacheAccess: async (context: { tokenCache: { serialize(): string }; cacheHasChanged: boolean }) => {
                if (!context.cacheHasChanged) return;
                await mkdir(path.dirname(this.config.tokenCachePath), { recursive: true });
                await writeFile(this.config.tokenCachePath, context.tokenCache.serialize(), { mode: 0o600 });
            },
        };
    }

    async authenticate(): Promise<string> {
        const result = await this.msal.acquireTokenInteractive({
            scopes: GRAPH_SCOPES,
            redirectUri: 'http://localhost',
            prompt: 'select_account',
            loginHint: this.config.email,
            openBrowser: async (url) => {
                await open(url);
            },
        });
        if (!result) throw new Error(`Microsoft did not issue an access token for ${this.config.email}`);
        const me = await this.request<{ mail?: string; userPrincipalName?: string }>('/me?$select=mail,userPrincipalName', result.accessToken);
        const email = (me.mail || me.userPrincipalName || '').toLowerCase();
        if (email !== this.config.email.toLowerCase()) {
            if (result.account) await this.msal.getTokenCache().removeAccount(result.account);
            throw new Error(`Authenticated ${email || 'unknown user'} instead of ${this.config.email}`);
        }
        this.accessToken = result.accessToken;
        this.expiresAt = result.expiresOn?.getTime() || Date.now() + 50 * 60 * 1000;
        return email;
    }

    private async acquireToken(): Promise<string> {
        if (this.accessToken && this.expiresAt > Date.now() + 60_000) return this.accessToken;
        const accounts: AccountInfo[] = await this.msal.getTokenCache().getAllAccounts();
        const account = accounts.find((item) => item.username.toLowerCase() === this.config.email.toLowerCase());
        if (!account) throw new Error(`Account ${this.config.name} is not authenticated; run the Outlook auth command for this profile`);
        let result: AuthenticationResult | null = null;
        try {
            result = await this.msal.acquireTokenSilent({ scopes: GRAPH_SCOPES, account });
        } catch (error) {
            throw new Error(`Could not refresh access for ${this.config.email}; reauthenticate this profile: ${String(error)}`);
        }
        if (!result) throw new Error(`Microsoft did not issue an access token for ${this.config.email}`);
        this.accessToken = result.accessToken;
        this.expiresAt = result.expiresOn?.getTime() || Date.now() + 50 * 60 * 1000;
        return this.accessToken;
    }

    async request<T>(endpoint: string, token?: string, init?: RequestInit): Promise<T> {
        const accessToken = token || await this.acquireToken();
        const response = await fetch(`${GRAPH_BASE_URL}${endpoint}`, {
            ...init,
            headers: {
                Authorization: `Bearer ${accessToken}`,
                Accept: 'application/json',
                ...(init?.body ? { 'Content-Type': 'application/json' } : {}),
                ...init?.headers,
            },
        });
        if (!response.ok) {
            const errorText = await response.text();
            throw new Error(`Microsoft Graph ${response.status} ${response.statusText}: ${errorText.slice(0, 500)}`);
        }
        if (response.status === 204) return undefined as T;
        return await response.json() as T;
    }
}
