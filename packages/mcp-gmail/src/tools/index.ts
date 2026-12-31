import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { OAuth2Client } from 'google-auth-library';
import { z } from 'zod';
import { SearchOperationsTool } from './search-operations.js';
import { LabelOperationsTool } from './label-operations.js';
import { MessageManagementTool } from './message-management.js';
import { BatchOperationsTool } from './batch-operations.js';
import { SettingsManagementTool } from './settings-management.js';
import { FunctionalEmailTool, type BulkAction } from './functional-operations.js';

/**
 * Register Gmail tools with the MCP server
 *
 * @param server - The MCP server instance
 * @param oauth2Client - The authenticated OAuth2 client
 */
export function registerTools(server: McpServer, oauth2Client: OAuth2Client, accountName?: string): void {
    const toolServer = accountName
        ? new Proxy(server, {
              get(target, property, receiver) {
                  const value = Reflect.get(target, property, receiver) as unknown;
                  if (property === 'tool' && typeof value === 'function') {
                      return (name: string, ...args: unknown[]) => {
                          const accountToolName = `gmail_${accountName}_${name.replace(/^gmail_/, '')}`;
                          return Reflect.apply(value, target, [accountToolName, ...args]);
                      };
                  }
                  return typeof value === 'function' ? value.bind(target) : value;
              },
          })
        : server;
    server = toolServer;
    const functionalEmail = new FunctionalEmailTool(oauth2Client);
    const searchOperations = new SearchOperationsTool(oauth2Client);
    const labelOperations = new LabelOperationsTool(oauth2Client);
    const messageManagement = new MessageManagementTool(oauth2Client);
    const batchOperations = new BatchOperationsTool(oauth2Client);
    const settingsManagement = new SettingsManagementTool(oauth2Client);

    // Email Operations with thread-aware replies, forwarding and attachments
    const attachmentSchema = z.object({
        path: z.string().optional().describe('Local file path to attach'),
        base64: z.string().optional().describe('Base64-encoded attachment content'),
        contentBase64: z.string().optional().describe('Alias of base64 for attachment content'),
        filename: z.string().optional().describe('Attachment filename (optional when path is provided)'),
        mimeType: z.string().optional().describe('Attachment MIME type (optional; inferred from filename)'),
    });

    // Send Email
    server.tool(
        'gmail_send_email',
        {
            to: z.array(z.string()).describe('List of recipient email addresses'),
            subject: z.string().describe('Email subject'),
            body: z.string().describe('Email body content (plain text unless isHtml is true)'),
            cc: z.array(z.string()).optional().describe('List of CC recipients'),
            bcc: z.array(z.string()).optional().describe('List of BCC recipients'),
            htmlBody: z.string().optional().describe('Optional HTML body; sent with a plain-text alternative'),
            isHtml: z.boolean().optional().describe('Treat body as HTML instead of plain text'),
            attachments: z.array(attachmentSchema).optional().describe('Files to attach; each item needs path or base64'),
        },
        async (params) => {
            return await functionalEmail.sendEmail(params);
        },
    );

    // Draft Email
    server.tool(
        'gmail_draft_email',
        {
            to: z.array(z.string()).describe('List of recipient email addresses'),
            subject: z.string().describe('Email subject'),
            body: z.string().describe('Email body content (plain text unless isHtml is true)'),
            cc: z.array(z.string()).optional().describe('List of CC recipients'),
            bcc: z.array(z.string()).optional().describe('List of BCC recipients'),
            htmlBody: z.string().optional().describe('Optional HTML body'),
            isHtml: z.boolean().optional().describe('Treat body as HTML instead of plain text'),
            attachments: z.array(attachmentSchema).optional().describe('Files to attach; each item needs path or base64'),
        },
        async (params) => {
            return await functionalEmail.createDraft(params);
        },
    );

    // Read Email
    server.tool(
        'gmail_read_email',
        {
            messageId: z.string().describe('ID of the email message to retrieve'),
        },
        async (params) => {
            return await functionalEmail.readEmail(params.messageId);
        },
    );

    server.tool(
        'gmail_reply_to_email',
        {
            messageId: z.string().describe('ID of the message to reply to'),
            body: z.string().describe('Reply body content'),
            replyAll: z.boolean().optional().describe('Reply to all original recipients (To and Cc)'),
            subject: z.string().optional().describe('Optional custom subject; otherwise a Re: subject is created'),
            htmlBody: z.string().optional().describe('Optional HTML reply body'),
            to: z.array(z.string()).optional().describe('Optional To override; default is original Reply-To or From'),
            cc: z.array(z.string()).optional().describe('Optional additional CC recipients'),
            bcc: z.array(z.string()).optional().describe('Optional BCC recipients'),
            quoteOriginal: z.boolean().optional().describe('Include quoted original message in the reply'),
            attachments: z.array(attachmentSchema).optional().describe('Files to attach'),
        },
        async (params) => functionalEmail.replyToEmail(params),
    );

    server.tool(
        'gmail_reply_all_email',
        {
            messageId: z.string().describe('ID of the message to reply to'),
            body: z.string().describe('Reply body content'),
            subject: z.string().optional().describe('Optional custom subject; otherwise a Re: subject is created'),
            htmlBody: z.string().optional().describe('Optional HTML reply body'),
            to: z.array(z.string()).optional().describe('Optional To override'),
            cc: z.array(z.string()).optional().describe('Optional additional CC recipients'),
            bcc: z.array(z.string()).optional().describe('Optional BCC recipients'),
            quoteOriginal: z.boolean().optional().describe('Include quoted original message in the reply'),
            attachments: z.array(attachmentSchema).optional().describe('Files to attach'),
        },
        async (params) => functionalEmail.replyToEmail({ ...params, replyAll: true }),
    );

    server.tool(
        'gmail_forward_email',
        {
            messageId: z.string().describe('ID of the message to forward'),
            to: z.array(z.string()).describe('Forward recipients'),
            cc: z.array(z.string()).optional().describe('Optional CC recipients'),
            bcc: z.array(z.string()).optional().describe('Optional BCC recipients'),
            body: z.string().optional().describe('Optional text added before the forwarded message'),
            htmlBody: z.string().optional().describe('Optional HTML body for the forward'),
            subject: z.string().optional().describe('Optional custom subject; otherwise an Fwd: subject is created'),
            includeOriginalAttachments: z.boolean().optional().describe('Copy original attachments; defaults to true'),
            quoteOriginal: z.boolean().optional().describe('Include original headers and body; defaults to true'),
            attachments: z.array(attachmentSchema).optional().describe('Additional files to attach'),
        },
        async (params) => functionalEmail.forwardEmail(params),
    );

    server.tool('gmail_get_profile', {}, async () => {
        const profile = await functionalEmail.getProfile();
        return {
            content: [{
                type: 'text' as const,
                text: `Email: ${profile.emailAddress || ''}\nMessages total: ${profile.messagesTotal || 0}\nThreads total: ${profile.threadsTotal || 0}`,
            }],
        };
    });

    server.tool(
        'gmail_get_thread',
        {
            threadId: z.string().describe('Gmail thread ID'),
            includeBody: z.boolean().optional().describe('Include decoded message text/HTML in the result'),
        },
        async (params) => functionalEmail.getThread(params),
    );

    server.tool(
        'gmail_modify_thread',
        {
            threadId: z.string().describe('Gmail thread ID'),
            addLabelIds: z.array(z.string()).optional().describe('Label IDs to add to every message in the thread'),
            removeLabelIds: z.array(z.string()).optional().describe('Label IDs to remove from every message in the thread'),
        },
        async (params) => functionalEmail.modifyThread(params),
    );

    server.tool(
        'gmail_list_attachments',
        { messageId: z.string().describe('ID of the email message') },
        async (params) => functionalEmail.listAttachments(params.messageId),
    );

    server.tool(
        'gmail_download_attachment',
        {
            messageId: z.string().describe('ID of the email message'),
            attachmentId: z.string().describe('Attachment ID from gmail_list_attachments or gmail_read_email'),
            outputPath: z.string().optional().describe('File path to save the attachment; defaults to ~/.gmail-mcp/downloads/<messageId>/<filename>'),
            filename: z.string().optional().describe('Optional filename override when saving'),
        },
        async (params) => functionalEmail.downloadAttachment(params),
    );

    server.tool(
        'gmail_download_all_attachments',
        {
            messageId: z.string().describe('ID of the email message'),
            outputDir: z.string().optional().describe('Directory to save attachments; defaults to ~/.gmail-mcp/downloads/<messageId>'),
        },
        async (params) => functionalEmail.downloadAllAttachments(params),
    );

    server.tool(
        'gmail_list_drafts',
        { maxResults: z.number().optional().describe('Maximum number of drafts to list') },
        async (params) => functionalEmail.listDrafts(params.maxResults),
    );

    server.tool(
        'gmail_send_draft',
        { draftId: z.string().describe('ID of the draft to send') },
        async (params) => functionalEmail.sendDraft(params.draftId),
    );

    server.tool(
        'gmail_delete_draft',
        { draftId: z.string().describe('ID of the draft to delete') },
        async (params) => functionalEmail.deleteDraft(params.draftId),
    );

    server.tool(
        'gmail_update_draft_subject',
        {
            draftId: z.string().describe('ID of the draft whose subject should be edited'),
            subject: z.string().describe('New subject for the draft'),
        },
        async (params) => functionalEmail.updateDraftSubject(params.draftId, params.subject),
    );

    // Search Operations

    // Search Emails
    server.tool(
        'gmail_list_emails',
        {
            query: z.string().describe("Gmail search query (e.g., 'from:example@gmail.com')"),
            maxResults: z.number().optional().describe('Maximum number of results to return'),
        },
        async (params) => {
            return await searchOperations.searchEmails(params.query, params.maxResults);
        },
    );

    // Advanced Search Emails with Filters
    server.tool(
        'gmail_list_emails_with_advanced_filters',
        {
            from: z.string().optional().describe('Filter emails from a specific sender'),
            to: z.string().optional().describe('Filter emails sent to a specific recipient'),
            subject: z.string().optional().describe('Filter by text in the subject line'),
            afterDate: z.string().optional().describe('Filter emails after this date (format: YYYY/MM/DD)'),
            beforeDate: z.string().optional().describe('Filter emails before this date (format: YYYY/MM/DD)'),
            olderThan: z.string().optional().describe('Relative age filter such as 30d, 6m, or 1y'),
            newerThan: z.string().optional().describe('Relative age filter such as 7d or 2m'),
            category: z.enum(['primary', 'social', 'promotions', 'updates', 'forums']).optional().describe('Gmail inbox category'),
            hasAttachment: z.boolean().optional().describe('Filter emails with attachments'),
            isRead: z.boolean().optional().describe('Filter by read/unread status'),
            isStarred: z.boolean().optional().describe('Filter starred emails'),
            inFolder: z.string().optional().describe('Filter emails in a specific folder (e.g., inbox, sent, trash)'),
            hasWords: z.string().optional().describe('Filter emails containing specific words'),
            doesNotHaveWords: z.string().optional().describe('Filter out emails with specific words'),
            minSize: z.number().optional().describe('Filter emails larger than this size (in MB)'),
            maxSize: z.number().optional().describe('Filter emails smaller than this size (in MB)'),
            largerBytes: z.number().optional().describe('Filter emails larger than this many bytes'),
            smallerBytes: z.number().optional().describe('Filter emails smaller than this many bytes'),
            labels: z.array(z.string()).optional().describe('Filter by specific labels'),
            includeSpamTrash: z.boolean().optional().describe('Include Spam and Trash; defaults to false'),
            maxResults: z.number().optional().describe('Maximum number of results to return'),
        },
        async (params) => {
            return await searchOperations.searchWithFilters(params);
        },
    );

    server.tool(
        'gmail_find_large_emails',
        {
            minimumSizeMB: z.number().optional().describe('Minimum message size in MB; defaults to 10'),
            query: z.string().optional().describe('Additional Gmail query terms, such as has:attachment older_than:1y'),
            maxResults: z.number().optional().describe('Maximum messages to inspect; defaults to 25 and is capped at 100'),
            includeSpamTrash: z.boolean().optional().describe('Include Spam and Trash'),
        },
        async (params) => functionalEmail.findLargeEmails(params),
    );

    server.tool(
        'gmail_inventory_attachments',
        {
            query: z.string().optional().describe('Additional Gmail search terms, such as older_than:1y or category:promotions'),
            maxMessages: z.number().optional().describe('Maximum matching messages to inspect; defaults to 1000 and is capped at 5000'),
            maxAttachments: z.number().optional().describe('Maximum attachments to return, sorted largest first; defaults to 100 and is capped at 1000'),
            includeSpamTrash: z.boolean().optional().describe('Include Spam and Trash; defaults to false'),
        },
        async (params) => functionalEmail.inventoryAttachments(params),
    );

    server.tool(
        'gmail_export_messages',
        {
            query: z.string().describe('Gmail search query defining the messages to back up'),
            outputDir: z.string().optional().describe('Local folder for raw .eml files and manifest.json'),
            maxMessages: z.number().optional().describe('Maximum messages to export; defaults to 100 and is capped at 5000'),
            includeSpamTrash: z.boolean().optional().describe('Include Spam and Trash in the export'),
        },
        async (params) => functionalEmail.exportMessages(params),
    );

    server.tool(
        'gmail_preview_bulk_action',
        {
            query: z.string().describe('Gmail search query; preview the exact matches before applying an action'),
            action: z
                .enum(['trash', 'archive', 'delete', 'add_label', 'remove_label', 'mark_read', 'mark_unread', 'star', 'unstar'])
                .describe('Action to preview'),
            maxMessages: z.number().optional().describe('Maximum messages included; defaults to 500 and is capped at 5000'),
            includeSpamTrash: z.boolean().optional().describe('Include Spam and Trash in the search'),
            labelId: z.string().optional().describe('Required for add_label and remove_label actions'),
            includeAllMessages: z.boolean().optional().describe('Return details for every selected message instead of only the first 20; may produce a large response'),
        },
        async (params) => functionalEmail.previewBulkAction(params),
    );

    server.tool(
        'gmail_execute_bulk_action',
        {
            previewToken: z.string().describe('One-time token returned by gmail_preview_bulk_action'),
            confirm: z.boolean().describe('Must be true after reviewing the preview'),
            permanentDeleteConfirmation: z.string().optional().describe('Must equal PERMANENTLY_DELETE when the preview action is delete'),
        },
        async (params) => functionalEmail.executeBulkAction(params),
    );

    // Label Operations

    // Modify Email Labels
    server.tool(
        'gmail_modify_email',
        {
            messageId: z.string().describe('ID of the email message to modify'),
            labelIds: z.array(z.string()).optional().describe('List of label IDs to apply'),
            addLabelIds: z.array(z.string()).optional().describe('List of label IDs to add to the message'),
            removeLabelIds: z.array(z.string()).optional().describe('List of label IDs to remove from the message'),
        },
        async (params) => {
            return await labelOperations.modifyEmail(
                params.messageId,
                params.labelIds,
                params.addLabelIds,
                params.removeLabelIds,
            );
        },
    );

    // List Email Labels
    server.tool('gmail_list_email_labels', {}, async () => {
        return await labelOperations.listEmailLabels();
    });

    // Create Label
    server.tool(
        'gmail_create_label',
        {
            name: z.string().describe('Name of the label to create'),
            messageListVisibility: z
                .enum(['show', 'hide'])
                .optional()
                .describe('Visibility in message list view (show/hide)'),
            labelListVisibility: z
                .enum(['labelShow', 'labelShowIfUnread', 'labelHide'])
                .optional()
                .describe('Visibility in label list (show/hide/showIfUnread)'),
            backgroundColor: z.string().optional().describe('Background color of the label (hex code)'),
            textColor: z.string().optional().describe('Text color of the label (hex code)'),
        },
        async (params) => {
            return await labelOperations.createLabel(
                params.name,
                params.messageListVisibility,
                params.labelListVisibility,
                params.backgroundColor,
                params.textColor,
            );
        },
    );

    // Update Label
    server.tool(
        'gmail_update_label',
        {
            labelId: z.string().describe('ID of the label to update'),
            name: z.string().optional().describe('New name for the label'),
            messageListVisibility: z
                .enum(['show', 'hide'])
                .optional()
                .describe('Visibility in message list view (show/hide)'),
            labelListVisibility: z
                .enum(['labelShow', 'labelShowIfUnread', 'labelHide'])
                .optional()
                .describe('Visibility in label list (show/hide/showIfUnread)'),
            backgroundColor: z.string().optional().describe('Background color of the label (hex code)'),
            textColor: z.string().optional().describe('Text color of the label (hex code)'),
        },
        async (params) => {
            return await labelOperations.updateLabel(
                params.labelId,
                params.name,
                params.messageListVisibility,
                params.labelListVisibility,
                params.backgroundColor,
                params.textColor,
            );
        },
    );

    // Delete Label
    server.tool(
        'gmail_delete_label',
        {
            labelId: z.string().describe('ID of the label to delete'),
        },
        async (params) => {
            return await labelOperations.deleteLabel(params.labelId);
        },
    );

    // Message Management Operations

    // Delete Email
    server.tool(
        'gmail_delete_email',
        {
            messageId: z.string().describe('Message ID; this permanently deletes the message (use gmail_move_to_trash for reversible removal)'),
        },
        async (params) => {
            return await messageManagement.deleteEmail(params.messageId);
        },
    );

    // New Tools

    // Mark as Read
    server.tool(
        'gmail_mark_as_read',
        {
            messageId: z.string().describe('ID of the email message to mark as read'),
        },
        async (params) => {
            return await messageManagement.markAsRead(params.messageId);
        },
    );

    // Mark as Unread
    server.tool(
        'gmail_mark_as_unread',
        {
            messageId: z.string().describe('ID of the email message to mark as unread'),
        },
        async (params) => {
            return await messageManagement.markAsUnread(params.messageId);
        },
    );

    // Archive Email
    server.tool(
        'gmail_archive_email',
        {
            messageId: z.string().describe('ID of the email message to archive'),
        },
        async (params) => {
            return await messageManagement.archiveEmail(params.messageId);
        },
    );

    // Move to Trash
    server.tool(
        'gmail_move_to_trash',
        {
            messageId: z.string().describe('ID of the email message to move to trash'),
        },
        async (params) => {
            return await messageManagement.moveToTrash(params.messageId);
        },
    );

    // Recover from Trash
    server.tool(
        'gmail_recover_from_trash',
        {
            messageId: z.string().describe('ID of the email message to recover from trash'),
        },
        async (params) => {
            return await messageManagement.recoverFromTrash(params.messageId);
        },
    );

    // Batch Operations

    // Batch Delete Emails
    server.tool(
        'gmail_batch_delete',
        {
            messageIds: z.array(z.string()).describe('Message IDs to permanently delete; use gmail_preview_bulk_action for reviewed query-based cleanup'),
        },
        async (params) => {
            return await batchOperations.batchDelete(params.messageIds);
        },
    );

    // Batch Modify Emails
    server.tool(
        'gmail_batch_modify',
        {
            messageIds: z.array(z.string()).describe('Array of email message IDs to modify'),
            addLabelIds: z.array(z.string()).optional().describe('List of label IDs to add to the messages'),
            removeLabelIds: z.array(z.string()).optional().describe('List of label IDs to remove from the messages'),
        },
        async (params) => {
            return await batchOperations.batchModify(params.messageIds, params.addLabelIds, params.removeLabelIds);
        },
    );

    // Batch Mark as Read
    server.tool(
        'gmail_batch_mark_as_read',
        {
            messageIds: z.array(z.string()).describe('Array of email message IDs to mark as read'),
        },
        async (params) => {
            return await batchOperations.batchMarkAsRead(params.messageIds);
        },
    );

    // Batch Mark as Unread
    server.tool(
        'gmail_batch_mark_as_unread',
        {
            messageIds: z.array(z.string()).describe('Array of email message IDs to mark as unread'),
        },
        async (params) => {
            return await batchOperations.batchMarkAsUnread(params.messageIds);
        },
    );

    // Batch Archive Emails
    server.tool(
        'gmail_batch_archive',
        {
            messageIds: z.array(z.string()).describe('Array of email message IDs to archive'),
        },
        async (params) => {
            return await batchOperations.batchArchive(params.messageIds);
        },
    );

    // Batch Move to Trash
    server.tool(
        'gmail_batch_move_to_trash',
        {
            messageIds: z.array(z.string()).describe('Array of email message IDs to move to trash'),
        },
        async (params) => {
            return await batchOperations.batchMoveToTrash(params.messageIds);
        },
    );

    // Settings Management

    // Get Vacation Responder
    server.tool('gmail_get_vacation_responder', {}, async () => {
        return await settingsManagement.getVacationResponder();
    });

    // Set Vacation Responder
    server.tool(
        'gmail_set_vacation_responder',
        {
            enableAutoReply: z.boolean().describe('Whether the vacation responder is enabled'),
            responseSubject: z.string().optional().describe('Subject line of the vacation responder'),
            responseBodyPlainText: z.string().describe('Body of the vacation responder'),
            responseBodyHtml: z.string().optional().describe('HTML body of the vacation responder'),
            startTime: z.string().optional().describe('Start time of the vacation (in RFC 3339 format)'),
            endTime: z.string().optional().describe('End time of the vacation (in RFC 3339 format)'),
            restrictToContacts: z.boolean().optional().describe('Whether to restrict the responder to contacts only'),
            restrictToDomain: z
                .boolean()
                .optional()
                .describe('Whether to restrict the responder to domain contacts only'),
        },
        async (params) => {
            return await settingsManagement.setVacationResponder(params);
        },
    );

    // Get Forwarding
    server.tool('gmail_get_forwarding', {}, async () => {
        return await settingsManagement.getForwarding();
    });

    // Update Forwarding
    server.tool(
        'gmail_update_forwarding',
        {
            forwardingEmail: z.string().optional().describe('Email address to forward to'),
            enabled: z.boolean().optional().describe('Whether the forwarding is enabled'),
            disposition: z
                .enum(['leaveInInbox', 'archive', 'trash', 'markRead'])
                .optional()
                .describe('What to do with the original email'),
        },
        async (params) => {
            return await settingsManagement.updateForwarding(params);
        },
    );

    server.tool('gmail_list_forwarding_addresses', {}, async () => {
        return await settingsManagement.listForwardingAddresses();
    });

    server.tool(
        'gmail_add_forwarding_address',
        { forwardingEmail: z.string().email().describe('Address to add; Gmail sends a verification email') },
        async (params) => settingsManagement.addForwardingAddress(params.forwardingEmail),
    );

    server.tool(
        'gmail_delete_forwarding_address',
        { forwardingEmail: z.string().email().describe('Verified forwarding address to remove') },
        async (params) => settingsManagement.deleteForwardingAddress(params.forwardingEmail),
    );

    server.tool('gmail_list_filters', {}, async () => settingsManagement.listFilters());

    server.tool(
        'gmail_create_filter',
        {
            criteria: z.object({
                from: z.string().optional(),
                to: z.string().optional(),
                subject: z.string().optional(),
                query: z.string().optional(),
                negatedQuery: z.string().optional(),
                hasTheWord: z.string().optional(),
                doesNotHaveTheWord: z.string().optional(),
                hasAttachment: z.boolean().optional(),
                excludeChats: z.boolean().optional(),
                size: z.number().optional().describe('Size in bytes'),
                sizeComparison: z.enum(['larger', 'smaller']).optional(),
            }).describe('Criteria that matching messages must satisfy'),
            action: z.object({
                addLabelIds: z.array(z.string()).optional(),
                removeLabelIds: z.array(z.string()).optional(),
                forward: z.string().email().optional().describe('Verified forwarding address'),
            }).describe('Actions Gmail applies when a message matches'),
        },
        async (params) => settingsManagement.createFilter(params.criteria, params.action),
    );

    server.tool(
        'gmail_delete_filter',
        { filterId: z.string().describe('Filter ID from gmail_list_filters') },
        async (params) => settingsManagement.deleteFilter(params.filterId),
    );
}
