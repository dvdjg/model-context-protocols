# Microsoft Outlook MCP

MCP for Outlook mailboxes using Microsoft Graph and MSAL. One MCP process can register multiple named accounts; personal Microsoft accounts use the `consumers` authority, while work/school Microsoft 365 profiles use a tenant ID or the `organizations` authority. Every account receives its own namespaced tool set and token-cache file.

## Implemented mail tools

- `outlook_<profile>_get_profile` - Verify the connected mailbox identity.
- `outlook_<profile>_list_messages` - List mailbox messages with optional folder, Graph OData filter, search, sort and pagination.
- `outlook_<profile>_list_folders` / `create_folder` - Inspect folders and create a named folder, avoiding duplicate names.
- `outlook_<profile>_list_rules` / `create_domain_rule` / `delete_rule` - Manage Inbox rules that move incoming messages from a sender domain into a folder.
- `outlook_<profile>_read_message` - Read headers, body and attachment metadata.
- `outlook_<profile>_list_attachments` / `download_attachment` - Inspect and save file attachments locally.
- `outlook_<profile>_send_message` - Send text or HTML email with optional recipients and small local attachments.
- `outlook_<profile>_move_message` - Move a message to a specified folder ID.
- `outlook_<profile>_update_message` - Update read status, importance or categories.
- `outlook_<profile>_preview_bulk_action` / `execute_bulk_action` - Review a filtered set, then move it to Deleted Items or permanently delete it with an additional confirmation phrase.

Bulk preview is bounded to 500 messages per batch and expires after ten minutes. It reports truncation when Graph reports additional results. A created domain rule applies to new incoming messages only; existing messages are not moved by rule creation. The server asks for delegated `User.Read`, `Mail.ReadWrite`, `Mail.Send`, `MailboxSettings.ReadWrite` and `offline_access` scopes. It does not use application permissions or tenant-wide mailbox access.

## Microsoft app registration prerequisite

Before authorizing accounts, configure an Entra ID app registration that permits public client/desktop sign-in and supports both personal Microsoft accounts and work/school accounts. Add the loopback redirect `http://localhost` under the Mobile and desktop application platform. Set its application (client) ID as `OUTLOOK_CLIENT_ID`. The work tenant may require an administrator to approve delegated Graph permissions according to that tenant's policy.

## Account profiles

Set `OUTLOOK_ACCOUNTS` to a JSON array. Keep a distinct token cache path for every account.

```json
[
  {
    "name": "personal",
    "email": "person@outlook.com",
    "kind": "personal",
    "clientId": "<application-client-id>",
    "tokenCachePath": "<home>/.outlook-mcp/accounts/personal/token-cache.json"
  },
  {
    "name": "work",
    "email": "person@company.example",
    "kind": "work",
    "tenantId": "<tenant-id-or-organizations>",
    "clientId": "<application-client-id>",
    "tokenCachePath": "<home>/.outlook-mcp/accounts/work/token-cache.json"
  }
]
```

`tenantId` can be omitted to use the `organizations` authority, which supports work/school accounts across tenants. Personal profiles always use the `consumers` authority. Authentication prompts for account selection, supplies the configured sign-in hint, checks the returned Graph mailbox address, and saves the MSAL cache with owner-only file permissions.

Authenticate each profile from this package directory:

```bash
OUTLOOK_CLIENT_ID=<application-client-id> OUTLOOK_ACCOUNTS='<json-array>' node dist/index.js auth personal
OUTLOOK_CLIENT_ID=<application-client-id> OUTLOOK_ACCOUNTS='<json-array>' node dist/index.js auth work
```

Windows PowerShell:

```powershell
$env:OUTLOOK_CLIENT_ID = '<application-client-id>'
$env:OUTLOOK_ACCOUNTS = '<json-array>'
node dist/index.js auth personal
node dist/index.js auth work
```

After authorization, the normal stdio server loads every account profile and exposes account-specific tools. Add further personal or work/school accounts by adding profiles and authorizing each one; existing caches remain separate.

## Build

```bash
npm install
npm run build --workspace=packages/mcp-outlook
```
