# Gmail MCP Server

A Model Context Protocol (MCP) server for Gmail integration in Claude Desktop with auto authentication support. This server enables AI assistants to manage Gmail through natural language interactions.

> This is the personal fork [dvdjg/model-context-protocols](https://github.com/dvdjg/model-context-protocols), based on the upstream [Monsoft Solutions model-context-protocols repository](https://github.com/monsoft-solutions/model-context-protocols). It preserves the upstream project and original work by [@gongrzhe](https://github.com/gongrzhe) under the included MIT license.

![](https://badge.mcpx.dev?type=server 'MCP Server')
[![smithery badge](https://smithery.ai/badge/@gongrzhe/server-gmail-autoauth-mcp)](https://smithery.ai/server/@gongrzhe/server-gmail-autoauth-mcp)

## Features

- Send emails with subject, content, attachments, and recipients
- Full support for international characters in subject lines and email content
- Read email messages by ID with advanced MIME structure handling
- View email attachments information (filenames, types, sizes)
- Search emails with various criteria (subject, sender, date range)
- List all available Gmail labels (system and user-defined)
- List emails in inbox, sent, or custom labels
- Mark emails as read/unread
- Move emails to different labels/folders
- Delete emails
- Full integration with Gmail API
- Simple OAuth2 authentication flow with auto browser launch
- Support for both Desktop and Web application credentials
- Global credential storage for convenience
- Thread-aware replies and reply-all using Gmail `threadId`, `In-Reply-To`, and `References` headers
- Forwarding with original attachments, optional custom subject, and added attachments
- Send and draft HTML or plain-text messages with local-path or Base64 attachments
- List and download attachments; inspect message threads and reply headers for functional test evidence
- Draft lifecycle tools including list, send, delete, and subject editing
- Search by Gmail category, relative age, labels, and message size; find large messages for review
- Inventory attachment filenames, MIME types, sizes, and message metadata, sorted by attachment size
- Export matching messages as raw `.eml` backups with a JSON manifest
- Preview bulk archive/trash/label/delete operations before execution; permanent deletion requires an extra confirmation phrase
- Apply labels to a whole Gmail thread and bulk mark/star messages selected by a reviewed query
- Manage Gmail filters, forwarding addresses, automatic forwarding, and labels (Gmail's folder model)
- Manage multiple accounts through separate, isolated MCP server instances with distinct OAuth token files

## Installation & Authentication

### Prerequisites

1. Create a Google Cloud Project and obtain credentials:

    a. Create a Google Cloud Project:

    - Go to [Google Cloud Console](https://console.cloud.google.com/)
    - Create a new project or select an existing one
    - Enable the Gmail API for your project

    b. Create OAuth 2.0 Credentials:

    - Go to "APIs & Services" > "Credentials"
    - Click "Create Credentials" > "OAuth client ID"
    - Choose either "Desktop app" or "Web application" as application type
    - Give it a name and click "Create"
    - For Web application, add `http://localhost:3000/oauth2callback` to the authorized redirect URIs
    - Download the JSON file of your client's OAuth keys
    - Rename the key file to `gcp-oauth.keys.json`

### Authentication Setup

You can authenticate in two ways:

1. Global Authentication (Recommended):

```bash
# First time: Place gcp-oauth.keys.json in your home directory's .gmail-mcp folder
mkdir -p ~/.gmail-mcp
mv gcp-oauth.keys.json ~/.gmail-mcp/

# Run authentication from anywhere
npx @monsoft/mcp-gmail auth
```

2. Local Authentication:

```bash
# Place gcp-oauth.keys.json in your current directory
# The file will be automatically copied to global config
npx @monsoft/mcp-gmail auth
```

The authentication process will:

- Look for `gcp-oauth.keys.json` in the current directory or `~/.gmail-mcp/`
- If found in current directory, copy it to `~/.gmail-mcp/`
- Open your default browser for Google authentication
- Save credentials as `~/.gmail-mcp/credentials.json`

> **Note**:
>
> - After successful authentication, credentials are stored globally in `~/.gmail-mcp/` and can be used from any directory
> - Both Desktop app and Web application credentials are supported
> - For Web application credentials, make sure to add `http://localhost:3000/oauth2callback` to your authorized redirect URIs

### Use this fork from source

The functional-testing extensions in this repository can be run directly from the fork without publishing a package to npm. From the repository root, install the workspace dependencies and build the Gmail MCP package:

```bash
npm install
npm run build --workspace=packages/mcp-gmail
```

For OpenCode or another local MCP client, point `command` to `node` and `args` to `<absolute-path-to-repository>/packages/mcp-gmail/dist/index.js`. Set `GMAIL_OAUTH_PATH` and `GMAIL_CREDENTIALS_PATH` to files in the local user's `~/.gmail-mcp/` directory. The OAuth files must be created separately for each account and computer; never commit them.

PowerShell equivalent from the repository root:

```powershell
npm install
npm run build --workspace=packages/mcp-gmail
```

### Configure in Claude Desktop

```json
{
    "mcpServers": {
        "gmail": {
            "command": "npx",
            "args": ["@monsoft/mcp-gmail"]
        }
    }
}
```

### Docker Support

If you prefer using Docker:

1. Authentication:

```bash
docker run -i --rm \
  --mount type=bind,source=/path/to/gcp-oauth.keys.json,target=/gcp-oauth.keys.json \
  -v mcp-gmail:/gmail-server \
  -e GMAIL_OAUTH_PATH=/gcp-oauth.keys.json \
  -e "GMAIL_CREDENTIALS_PATH=/gmail-server/credentials.json" \
  -p 3000:3000 \
  monsoft/mcp-gmail auth
```

2. Usage:

```json
{
    "mcpServers": {
        "gmail": {
            "command": "docker",
            "args": [
                "run",
                "-i",
                "--rm",
                "-v",
                "mcp-gmail:/gmail-server",
                "-e",
                "GMAIL_CREDENTIALS_PATH=/gmail-server/credentials.json",
                "monsoft/mcp-gmail"
            ]
        }
    }
}
```

## Available Tools

The server provides the following tools that can be used through Claude Desktop:

### 1. Send Email (`gmail_send_email`)

Sends a new email immediately.

```json
{
    "to": ["recipient@example.com"],
    "subject": "Meeting Tomorrow",
    "body": "Hi,\n\nJust a reminder about our meeting tomorrow at 10 AM.\n\nBest regards",
    "cc": ["cc@example.com"],
    "bcc": ["bcc@example.com"]
}
```

### 2. Draft Email (`gmail_draft_email`)

Creates a draft email without sending it.

```json
{
    "to": ["recipient@example.com"],
    "subject": "Draft Report",
    "body": "Here's the draft report for your review.",
    "cc": ["manager@example.com"]
}
```

### 3. Read Email (`gmail_read_email`)

Retrieves the content of a specific email by its ID.

```json
{
    "messageId": "182ab45cd67ef"
}
```

### 4. Search Emails (`gmail_list_emails`)

Searches for emails using Gmail search syntax.

```json
{
    "query": "from:sender@example.com after:2024/01/01 has:attachment",
    "maxResults": 10
}
```

### 5. Modify Email (`gmail_modify_email`)

Adds or removes labels from emails (move to different folders, archive, etc.).

```json
{
    "messageId": "182ab45cd67ef",
    "addLabelIds": ["IMPORTANT"],
    "removeLabelIds": ["INBOX"]
}
```

### 6. Delete Email (`gmail_delete_email`)

Permanently deletes an email.

```json
{
    "messageId": "182ab45cd67ef"
}
```

### 7. List Email Labels (`gmail_list_email_labels`)

Retrieves all available Gmail labels.

```json
{}
```

### 8. Advanced Search Emails (`gmail_list_emails_with_advanced_filters`)

Searches for emails using structured filtering options instead of raw Gmail query syntax.

```json
{
    "from": "john@example.com",
    "afterDate": "2024/01/01",
    "beforeDate": "2024/03/31",
    "hasAttachment": true,
    "isRead": false,
    "subject": "report",
    "maxResults": 20
}
```

Key filter parameters:

- `from` - Filter by sender email address
- `to` - Filter by recipient email address
- `subject` - Search for text in the subject line
- `afterDate` and `beforeDate` - Date range filters (format: YYYY/MM/DD)
- `hasAttachment` - Filter emails with attachments
- `isRead` - Filter by read/unread status
- `isStarred` - Filter starred emails
- `inFolder` - Filter by folder location (inbox, sent, trash, etc.)
- `hasWords` - Filter emails containing specific words
- `doesNotHaveWords` - Exclude emails containing specific words
- `minSize` and `maxSize` - Filter by email size (in MB)
- `labels` - Filter by specific Gmail labels
- `maxResults` - Maximum number of results to return

### 9. Mark as Read (`gmail_mark_as_read`)

Marks an email as read.

```json
{
    "messageId": "182ab45cd67ef"
}
```

### 10. Mark as Unread (`gmail_mark_as_unread`)

Marks an email as unread.

```json
{
    "messageId": "182ab45cd67ef"
}
```

### 11. Archive Email (`gmail_archive_email`)

Moves an email out of the inbox (archives it).

```json
{
    "messageId": "182ab45cd67ef"
}
```

### 12. Move to Trash (`gmail_move_to_trash`)

Moves an email to the trash.

```json
{
    "messageId": "182ab45cd67ef"
}
```

### 13. Recover from Trash (`gmail_recover_from_trash`)

Restores an email from the trash.

```json
{
    "messageId": "182ab45cd67ef"
}
```

### 14. Get Vacation Responder (`gmail_get_vacation_responder`)

Gets the current auto-reply (out-of-office) settings.

```json
{}
```

### 15. Set Vacation Responder (`gmail_set_vacation_responder`)

Configures auto-reply (out-of-office) settings.

```json
{
    "enableAutoReply": true,
    "responseSubject": "Out of Office",
    "responseBodyPlainText": "I'm currently out of the office and will return on Monday.",
    "startTime": "2024-07-01T08:00:00Z",
    "endTime": "2024-07-15T17:00:00Z",
    "restrictToContacts": true
}
```

### 16. Get Forwarding (`gmail_get_forwarding`)

Gets the current email forwarding settings.

```json
{}
```

### 17. Update Forwarding (`gmail_update_forwarding`)

Modifies email forwarding settings.

```json
{
    "forwardingEmail": "external@example.com",
    "enabled": true,
    "disposition": "archive"
}
```

### Batch Email Operations

- `gmail_batch_delete` - Delete multiple emails in a single operation
- `gmail_batch_modify` - Apply or remove labels from multiple emails at once
- `gmail_batch_mark_as_read` - Mark multiple emails as read in a single operation
- `gmail_batch_mark_as_unread` - Mark multiple emails as unread in a single operation
- `gmail_batch_archive` - Archive multiple emails in a single operation
- `gmail_batch_move_to_trash` - Move multiple emails to trash in a single operation

## Batch Operations

Gmail MCP Server provides powerful batch operations for managing multiple emails simultaneously:

### 1. Batch Delete Emails (`gmail_batch_delete`)

Delete multiple emails in a single operation.

```json
{
    "messageIds": ["182ab45cd67ef", "182ab45cd68ab"]
}
```

### 2. Batch Modify Emails (`gmail_batch_modify`)

Apply or remove labels from multiple emails at once.

```json
{
    "messageIds": ["182ab45cd67ef", "182ab45cd68ab"],
    "addLabelIds": ["IMPORTANT"],
    "removeLabelIds": ["INBOX"]
}
```

### 3. Batch Mark as Read (`gmail_batch_mark_as_read`)

Mark multiple emails as read in a single operation.

```json
{
    "messageIds": ["182ab45cd67ef", "182ab45cd68ab"]
}
```

### 4. Batch Mark as Unread (`gmail_batch_mark_as_unread`)

Mark multiple emails as unread in a single operation.

```json
{
    "messageIds": ["182ab45cd67ef", "182ab45cd68ab"]
}
```

### 5. Batch Archive Emails (`gmail_batch_archive`)

Archive multiple emails in a single operation.

```json
{
    "messageIds": ["182ab45cd67ef", "182ab45cd68ab"]
}
```

### 6. Batch Move to Trash (`gmail_batch_move_to_trash`)

Move multiple emails to trash in a single operation.

```json
{
    "messageIds": ["182ab45cd67ef", "182ab45cd68ab"]
}
```

## Advanced Search Syntax

The `search_emails` tool supports Gmail's powerful search operators:

| Operator         | Example                   | Description                              |
| ---------------- | ------------------------- | ---------------------------------------- |
| `from:`          | `from:john@example.com`   | Emails from a specific sender            |
| `to:`            | `to:mary@example.com`     | Emails sent to a specific recipient      |
| `subject:`       | `subject:"meeting notes"` | Emails with specific text in the subject |
| `has:attachment` | `has:attachment`          | Emails with attachments                  |
| `after:`         | `after:2024/01/01`        | Emails received after a date             |
| `before:`        | `before:2024/02/01`       | Emails received before a date            |
| `is:`            | `is:unread`               | Emails with a specific state             |
| `label:`         | `label:work`              | Emails with a specific label             |

You can combine multiple operators: `from:john@example.com after:2024/01/01 has:attachment`

## Advanced Features

### Email Content Extraction

The server intelligently extracts email content from complex MIME structures:

- Prioritizes plain text content when available
- Falls back to HTML content if plain text is not available
- Handles multi-part MIME messages with nested parts
- Processes attachments information (filename, type, size)
- Preserves original email headers (From, To, Subject, Date)

### International Character Support

The server fully supports non-ASCII characters in email subjects and content, including:

- Turkish, Chinese, Japanese, Korean, and other non-Latin alphabets
- Special characters and symbols
- Proper encoding ensures correct display in email clients

## Security Notes

- OAuth credentials are stored securely in your local environment (`~/.gmail-mcp/`)
- The server uses offline access to maintain persistent authentication
- Never share or commit your credentials to version control
- Regularly review and revoke unused access in your Google Account settings
- Credentials are stored globally but are only accessible by the current user

## Troubleshooting

1. **OAuth Keys Not Found**

    - Make sure `gcp-oauth.keys.json` is in either your current directory or `~/.gmail-mcp/`
    - Check file permissions

2. **Invalid Credentials Format**

    - Ensure your OAuth keys file contains either `web` or `installed` credentials
    - For web applications, verify the redirect URI is correctly configured

3. **Port Already in Use**
    - If port 3000 is already in use, please free it up before running authentication
    - You can find and stop the process using that port

## Contributing

Contributions are welcome! Please feel free to submit a Pull Request.

## License

MIT License - see the [LICENSE](LICENSE) file for details.

## Support

For support, feature requests, or bug reports, please open an issue on our [GitHub repository](https://github.com/monsoft-solutions/model-context-protocols/issues).

## About Monsoft Solutions

[Monsoft Solutions](https://monsoftsolutions.com) is a software development company that specializes in creating AI-powered solutions and developer tools. We focus on building robust, scalable, and user-friendly applications that help developers and businesses leverage the power of artificial intelligence.

## Additional Gmail Tools: Implementation Status

The following tools were added in this fork for functional testing. The original roadmap entries remain listed below; unfinished entries are explicitly marked as planned.

### Attachment Management

- ✅ `gmail_send_email` and `gmail_draft_email` - Add attachments from a local path or Base64 data
- ✅ `gmail_list_attachments` - List attachment IDs, filenames, MIME types, and sizes
- ✅ `gmail_download_attachment` - Download one attachment to a local path
- ✅ `gmail_download_all_attachments` - Download all message attachments to a directory
- ⏳ `upload_attachment` - Standalone Gmail attachment upload endpoint; sending/drafting with attachments is implemented.

### Thread Management

- ✅ `gmail_get_thread` - Retrieve thread messages and, optionally, decoded bodies
- ✅ `gmail_reply_to_email` - Reply in the existing thread with proper threading headers
- ✅ `gmail_reply_all_email` - Reply to all original recipients while preserving the thread
- ✅ `gmail_forward_email` - Forward a message and optionally retain its attachments
- ✅ `gmail_modify_thread` - Add or remove labels across every message in a thread.

### Draft Management

- ✅ `gmail_update_draft_subject` - Edit an existing draft subject without sending it
- ✅ `gmail_delete_draft` - Remove a draft email
- ✅ `gmail_list_drafts` - Get saved draft IDs and thread IDs
- ✅ `gmail_send_draft` - Send a saved draft
- ⏳ Full `gmail_update_draft` editing of body, recipients, and attachments remains planned; subject editing is implemented.

### Search, backups, and bulk operations

- ✅ `gmail_find_large_emails` - Find large messages using Gmail's `larger:` search operator and show their sizes and headers.
- ✅ `gmail_inventory_attachments` - Inspect attachment metadata across matching messages, sorted largest first. Defaults to 1,000 messages and 100 attachments; both limits can be raised within the tool caps.
- ✅ `gmail_export_messages` - Export matching messages as raw `.eml` files with a `manifest.json`; MIME bodies and attachments remain in each EML.
- ✅ `gmail_preview_bulk_action` - Preview exact message IDs and a sample before bulk actions; set `includeAllMessages: true` to list every selected message. The preview token expires after ten minutes.
- ✅ `gmail_execute_bulk_action` - Archive, trash, add/remove labels, mark read/unread, star/unstar, or permanently delete a reviewed preview batch. Permanent deletion requires `confirm=true` and `permanentDeleteConfirmation="PERMANENTLY_DELETE"`.

For commercial-mail cleanup, use a Gmail query such as `category:promotions older_than:30d` and inspect the preview before applying `trash`. Gmail categories are heuristic; the MCP does not classify messages as commercial or personal. Add sender exclusions or labels to the query to preserve known personal senders. Use Trash first for reversible cleanup; use permanent delete only when the reviewed selection is certain.

### Filters, forwarding, and folders

- ✅ `gmail_list_filters`, `gmail_create_filter`, `gmail_delete_filter` - Inspect and manage Gmail filters. Filter updates use delete-and-create because the Gmail API does not expose a filter update operation.
- ✅ `gmail_list_forwarding_addresses`, `gmail_add_forwarding_address`, `gmail_delete_forwarding_address` - Manage recipient addresses used by automatic forwarding. A new address must be verified by its recipient before automatic forwarding can use it.
- ✅ `gmail_get_forwarding` and `gmail_update_forwarding` - Read/update automatic forwarding and its treatment of the original message.
- Gmail folders are labels; use `gmail_list_email_labels`, `gmail_create_label`, `gmail_update_label`, `gmail_delete_label`, and `gmail_modify_email` for folder-like organization.

### Multiple Gmail accounts

One MCP process can manage multiple Gmail accounts natively. Configure each account with a unique lowercase name, expected email address, OAuth client-keys path, and its own credentials path in the `GMAIL_ACCOUNTS` JSON environment variable. Each account must complete OAuth separately by setting `GMAIL_ACCOUNT` to its configured name when running `auth`. The OAuth flow requests account selection and verifies the resulting Gmail profile against the configured email before saving credentials; server startup also checks stored credentials against that email. The server registers a separate tool group for every account, such as `gmail_david_list_emails` and `gmail_cloudconsultan_list_emails`; there are no unscoped tools in multi-account mode, so each operation explicitly identifies its mailbox. Existing single-account configuration through `GMAIL_OAUTH_PATH` and `GMAIL_CREDENTIALS_PATH` remains supported.

```json
{
  "mcp": {
    "gmail": {
      "type": "local",
      "command": ["node", "<repo>/packages/mcp-gmail/dist/index.js"],
      "enabled": true,
      "environment": {
        "GMAIL_ACCOUNTS": "[{\"name\":\"david\",\"email\":\"david.jugon@gmail.com\",\"oauthPath\":\"<home>/.gmail-mcp/gcp-oauth.keys.json\",\"credentialsPath\":\"<home>/.gmail-mcp/credentials.json\"},{\"name\":\"cloudconsultan\",\"email\":\"cloudconsultan@gmail.com\",\"oauthPath\":\"<home>/.gmail-mcp/gcp-oauth.keys.json\",\"credentialsPath\":\"<home>/.gmail-mcp/cloudconsultan-credentials.json\"}]"
      }
    }
  }
}
```

Authenticate each profile individually from the package directory: set `GMAIL_ACCOUNTS` to the same JSON value and set `GMAIL_ACCOUNT=david` (then `GMAIL_ACCOUNT=cloudconsultan`) before running `npm run auth`. Each successful OAuth flow writes only to that profile's `credentialsPath`.

```json
{
  "mcp": {
    "gmail-personal": {
      "type": "local",
      "command": ["node", "<repo>/packages/mcp-gmail/dist/index.js"],
      "enabled": true,
      "environment": {
        "GMAIL_OAUTH_PATH": "<home>/.gmail-mcp/accounts/personal/gcp-oauth.keys.json",
        "GMAIL_CREDENTIALS_PATH": "<home>/.gmail-mcp/accounts/personal/credentials.json"
      }
    },
    "gmail-work": {
      "type": "local",
      "command": ["node", "<repo>/packages/mcp-gmail/dist/index.js"],
      "enabled": true,
      "environment": {
        "GMAIL_OAUTH_PATH": "<home>/.gmail-mcp/accounts/work/gcp-oauth.keys.json",
        "GMAIL_CREDENTIALS_PATH": "<home>/.gmail-mcp/accounts/work/credentials.json"
      }
    }
  }
}
```

### Label Management

- ✅ `create_label` - Create a new Gmail label
- ✅ `update_label` - Modify an existing label
- ✅ `delete_label` - Remove a custom label

### Settings Management

- ✅ `gmail_get_vacation_responder` - Get auto-reply settings
- ✅ `gmail_set_vacation_responder` - Configure out-of-office responses
- ✅ `gmail_get_forwarding` - Get email forwarding settings
- ✅ `gmail_update_forwarding` - Modify email forwarding settings

### Message Actions

- ✅ `mark_as_read` - Mark messages as read
- ✅ `mark_as_unread` - Mark messages as unread
- ✅ `archive_email` - Move messages to archive
- ✅ `move_to_trash` - Move messages to trash
- ✅ `recover_from_trash` - Restore messages from trash

### Advanced Search

- ✅ `search_with_filters` - Search with complex criteria (date ranges, attachments, etc.)

### Batch Email Operations

- ✅ `batch_delete` - Delete multiple emails in a single operation
- ✅ `batch_modify` - Apply or remove labels from multiple emails at once
- ✅ `batch_mark_as_read` - Mark multiple emails as read in a single operation
- ✅ `batch_mark_as_unread` - Mark multiple emails as unread in a single operation
- ✅ `batch_archive` - Archive multiple emails in a single operation
- ✅ `batch_move_to_trash` - Move multiple emails to trash in a single operation
