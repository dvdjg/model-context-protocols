import { z } from 'zod';
import type { OutlookAccountConfig } from './types.js';

const accountSchema = z.object({
    name: z.string().regex(/^[a-z0-9_-]+$/),
    email: z.string().email(),
    kind: z.enum(['personal', 'work']),
    tenantId: z.string().optional(),
    clientId: z.string().min(1).optional(),
    tokenCachePath: z.string().min(1),
});

export function loadAccounts(): OutlookAccountConfig[] {
    const rawAccounts = process.env.OUTLOOK_ACCOUNTS;
    if (!rawAccounts) throw new Error('OUTLOOK_ACCOUNTS must be a JSON array of Microsoft account profiles');
    let parsed: unknown;
    try {
        parsed = JSON.parse(rawAccounts);
    } catch {
        throw new Error('OUTLOOK_ACCOUNTS is not valid JSON');
    }
    const result = z.array(accountSchema).min(1).safeParse(parsed);
    if (!result.success) throw new Error(`Invalid OUTLOOK_ACCOUNTS: ${result.error.message}`);
    const names = new Set<string>();
    const emails = new Set<string>();
    for (const account of result.data) {
        const email = account.email.toLowerCase();
        if (names.has(account.name)) throw new Error(`Duplicate Outlook account profile name: ${account.name}`);
        if (emails.has(email)) throw new Error(`Outlook account email appears in more than one profile: ${account.email}`);
        names.add(account.name);
        emails.add(email);
    }
    const clientId = process.env.OUTLOOK_CLIENT_ID;
    const accounts = result.data.map((account) => ({ ...account, clientId: account.clientId || clientId }));
    if (accounts.some((account) => !account.clientId)) {
        throw new Error('Set OUTLOOK_CLIENT_ID or clientId on every OUTLOOK_ACCOUNTS profile');
    }
    return accounts as OutlookAccountConfig[];
}
