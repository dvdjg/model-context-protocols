import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { StdioServerTransport } from '@modelcontextprotocol/sdk/server/stdio.js';
import { OutlookAccountClient } from './auth.js';
import { loadAccounts } from './config.js';
import { registerOutlookTools } from './tools.js';
import type { OutlookAccountConfig } from './types.js';

function accountClient(config: OutlookAccountConfig): OutlookAccountClient {
    return new OutlookAccountClient(config);
}

export async function authenticateAccount(accountName: string): Promise<void> {
    const account = loadAccounts().find((item) => item.name === accountName);
    if (!account) throw new Error(`No Outlook account profile named ${accountName}`);
    const email = await accountClient(account).authenticate();
    console.log(`Authenticated Outlook profile ${account.name} as ${email}`);
}

export async function startServer(): Promise<void> {
    const server = new McpServer({ name: 'Microsoft Outlook Mail MCP', version: '0.1.0' });
    for (const account of loadAccounts()) {
        registerOutlookTools(server, accountClient(account));
    }
    await server.connect(new StdioServerTransport());
}
