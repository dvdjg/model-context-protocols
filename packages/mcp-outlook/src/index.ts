#!/usr/bin/env node
import { authenticateAccount, startServer } from './server.js';

async function main(): Promise<void> {
    const args = process.argv.slice(2);
    if (args[0] === 'auth') {
        const accountName = args[1] || process.env.OUTLOOK_ACCOUNT;
        if (!accountName) throw new Error('Set OUTLOOK_ACCOUNT or pass a profile name after auth');
        await authenticateAccount(accountName);
        return;
    }
    await startServer();
}

main().catch((error: unknown) => {
    console.error(`Outlook MCP failed: ${error instanceof Error ? error.message : String(error)}`);
    process.exit(1);
});
