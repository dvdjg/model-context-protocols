import { randomBytes } from 'node:crypto';
import type { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { z } from 'zod';
import { OutlookAccountClient } from './auth.js';
import type { OutlookAttachment, OutlookMessage } from './types.js';

type Preview = { ids: string[]; expiresAt: number; query: string; action: 'trash' | 'delete' };
const previewsByServer = new WeakMap<McpServer, Map<string, Preview>>();

function textResponse(text: string) {
    return { content: [{ type: 'text' as const, text }] };
}

function messageSummary(message: OutlookMessage): string {
    const from = message.from?.emailAddress;
    return [
        `ID: ${message.id}`,
        `Date: ${message.receivedDateTime || message.sentDateTime || ''}`,
        `From: ${from?.name ? `${from.name} <${from.address || ''}>` : from?.address || ''}`,
        `Sender: ${message.sender?.emailAddress?.address || ''}`,
        `Subject: ${message.subject || ''}`,
        `Size: ${message.size || 0} bytes`,
        `Has attachments: ${message.hasAttachments ? 'yes' : 'no'}`,
        `Read: ${message.isRead ? 'yes' : 'no'}`,
        `Preview: ${(message.bodyPreview || '').replace(/\s+/g, ' ').slice(0, 240)}`,
    ].join(' | ');
}

export function registerOutlookTools(server: McpServer, account: OutlookAccountClient): void {
    const accountName = account.config.name;
    const accountPrefix = `outlook_${accountName}`;
    const previews = previewsByServer.get(server) || new Map<string, Preview>();
    previewsByServer.set(server, previews);

    server.tool(`${accountPrefix}_get_profile`, {}, async () => {
        const profile = await account.request<{ displayName?: string; mail?: string; userPrincipalName?: string }>('/me?$select=displayName,mail,userPrincipalName');
        return textResponse(`Account profile: ${account.config.name}\nType: ${account.config.kind}\nEmail: ${profile.mail || profile.userPrincipalName || account.config.email}\nName: ${profile.displayName || ''}`);
    });

    server.tool(`${accountPrefix}_list_messages`, {
        folder: z.string().optional().describe('Mail folder ID from outlook_<profile>_list_folders; defaults to Inbox'),
        query: z.string().optional().describe('Microsoft Graph OData filter, such as isRead eq false'),
        search: z.string().optional().describe('Text search across message fields'),
        top: z.number().int().min(1).max(100).optional().describe('Page size, defaults to 25 and max 100'),
        skip: z.number().int().min(0).optional().describe('Number of messages to skip'),
        skipToken: z.string().optional().describe('Opaque continuation token returned by a prior list call'),
        orderBy: z.string().optional().describe('Sort order, such as receivedDateTime desc'),
    }, async ({ folder, query, search, top, skip, skipToken, orderBy }) => {
        const safeFolder = folder?.trim();
        const path = safeFolder ? `/me/mailFolders/${encodeURIComponent(safeFolder)}/messages` : '/me/mailFolders/inbox/messages';
        const params = new URLSearchParams({
            '$top': String(top ?? 25),
            '$select': 'id,conversationId,subject,from,toRecipients,receivedDateTime,sentDateTime,bodyPreview,hasAttachments,isRead,isDraft,webLink,size,categories,importance',
        });
        if (query) params.set('$filter', query);
        if (search) params.set('$search', `"${search.replaceAll('"', '')}"`);
        if (skip) params.set('$skip', String(skip));
        if (skipToken) params.set('$skiptoken', skipToken);
        if (orderBy) params.set('$orderby', orderBy);
        const result = await account.request<{ value: OutlookMessage[]; '@odata.nextLink'?: string }>(`${path}?${params.toString()}`, undefined, {
            headers: search ? { ConsistencyLevel: 'eventual' } : undefined,
        });
        const nextLink = result['@odata.nextLink'];
        const nextToken = nextLink ? new URL(nextLink).searchParams.get('$skiptoken') : null;
        const lines = [
            `Account: ${account.config.email}`,
            `Returned: ${result.value.length}`,
            `Next page: ${nextToken ? `yes; pass skipToken=${nextToken}` : 'no'}`,
            ...result.value.map(messageSummary),
        ];
        return textResponse(lines.join('\n'));
    });

    server.tool(`${accountPrefix}_inventory_attachments`, {
        query: z.string().optional().describe('Additional Microsoft Graph OData filter'),
        maxMessages: z.number().int().min(1).max(1000).optional().default(500),
        maxAttachments: z.number().int().min(1).max(500).optional().default(100),
        folder: z.string().optional().default('inbox'),
    }, async ({ query, maxMessages, maxAttachments, folder }) => {
        const folderPath = `/me/mailFolders/${encodeURIComponent(folder || 'inbox')}/messages`;
        const messages: OutlookMessage[] = [];
        let skipToken: string | undefined;
        let hasMore = false;
        do {
            const pageSize = Math.min(100, maxMessages - messages.length);
            const params = new URLSearchParams({
                '$top': String(pageSize),
                '$select': 'id,subject,from,receivedDateTime,size,hasAttachments,bodyPreview,isRead',
                '$filter': query ? `(${query}) and hasAttachments eq true` : 'hasAttachments eq true',
            });
            if (skipToken) params.set('$skiptoken', skipToken);
            const page = await account.request<{ value: OutlookMessage[]; '@odata.nextLink'?: string }>(`${folderPath}?${params}`);
            messages.push(...page.value);
            const nextLink = page['@odata.nextLink'];
            skipToken = nextLink ? new URL(nextLink).searchParams.get('$skiptoken') || undefined : undefined;
            hasMore = Boolean(nextLink);
        } while (skipToken && messages.length < maxMessages);

        const entries: Array<{
            message: OutlookMessage;
            attachment: OutlookAttachment;
        }> = [];
        for (let index = 0; index < messages.length; index += 6) {
            const batch = messages.slice(index, index + 6);
            const attachmentResponses = await Promise.all(batch.map((message) =>
                account.request<{ value: OutlookAttachment[] }>(`/me/messages/${encodeURIComponent(message.id)}/attachments?$select=id,name,contentType,size,isInline`),
            ));
            for (let offset = 0; offset < batch.length; offset += 1) {
                for (const attachment of attachmentResponses[offset].value) {
                    entries.push({ message: batch[offset], attachment });
                }
            }
        }
        entries.sort((left, right) => (right.attachment.size || 0) - (left.attachment.size || 0));
        const returned = entries.slice(0, maxAttachments);
        const lines = [
            `Attachment inventory for ${account.config.email}`,
            `Messages inspected: ${messages.length}${hasMore ? ' (truncated at maxMessages)' : ''}`,
            `Attachments found: ${entries.length}`,
            `Attachments returned: ${returned.length}${returned.length < entries.length ? ' (truncated at maxAttachments)' : ''}`,
            'Largest attachments first:',
            ...(returned.length ? returned.map(({ message, attachment }) =>
                `- ${attachment.size || 0} bytes | ${attachment.name || ''} | ${attachment.contentType || ''} | ${message.receivedDateTime || ''} | ${message.from?.emailAddress?.address || ''} | ${message.subject || ''} | messageId=${message.id}`,
            ) : ['- No attachments found.']),
        ];
        return textResponse(lines.join('\n'));
    });

    server.tool(`${accountPrefix}_list_folders`, {
        top: z.number().int().min(1).max(100).optional().default(50),
    }, async ({ top }) => {
        const result = await account.request<{ value: Array<{ id: string; displayName: string; totalItemCount?: number; unreadItemCount?: number; childFolderCount?: number }> }>(
            `/me/mailFolders?$top=${top}&$select=id,displayName,totalItemCount,unreadItemCount,childFolderCount`,
        );
        return textResponse(result.value.map((folder) =>
            `${folder.displayName} | id=${folder.id} | total=${folder.totalItemCount || 0} | unread=${folder.unreadItemCount || 0} | childFolders=${folder.childFolderCount || 0}`,
        ).join('\n') || 'No mail folders found.');
    });

    server.tool(`${accountPrefix}_create_folder`, {
        displayName: z.string().min(1).max(255),
        parentFolderId: z.string().optional().describe('Parent folder ID. Defaults to the mailbox root.'),
    }, async ({ displayName, parentFolderId }) => {
        const parentPath = parentFolderId
            ? `/me/mailFolders/${encodeURIComponent(parentFolderId)}/childFolders`
            : '/me/mailFolders';
        const existing = await account.request<{ value: Array<{ id: string; displayName: string }> }>(
            `${parentPath}?$top=100&$select=id,displayName`,
        );
        const matchingFolder = existing.value.find((folder) => folder.displayName.toLowerCase() === displayName.toLowerCase());
        if (matchingFolder) {
            return textResponse(`Folder "${matchingFolder.displayName}" already exists in ${account.config.email}\nFolder ID: ${matchingFolder.id}`);
        }
        const folder = await account.request<{ id: string; displayName: string }>(parentPath, undefined, {
            method: 'POST',
            body: JSON.stringify({ displayName, isHidden: false }),
        });
        return textResponse(`Created folder "${folder.displayName}" in ${account.config.email}\nFolder ID: ${folder.id}`);
    });

    server.tool(`${accountPrefix}_list_rules`, {}, async () => {
        const rules = await account.request<{ value: Array<{
            id: string;
            displayName: string;
            isEnabled: boolean;
            sequence: number;
            conditions?: { senderContains?: string[]; fromAddresses?: Array<{ emailAddress?: { address?: string } }> };
            actions?: { moveToFolder?: string; delete?: boolean; permanentDelete?: boolean };
        }> }>('/me/mailFolders/inbox/messageRules?$select=id,displayName,isEnabled,sequence,conditions,actions&$top=100');
        return textResponse(rules.value.map((rule) =>
            `${rule.displayName} | id=${rule.id} | enabled=${rule.isEnabled} | sequence=${rule.sequence} | senderContains=${(rule.conditions?.senderContains || []).join(',')} | from=${(rule.conditions?.fromAddresses || []).map((item) => item.emailAddress?.address).filter(Boolean).join(',')} | moveToFolder=${rule.actions?.moveToFolder || ''}`,
        ).join('\n') || 'No inbox rules found.');
    });

    server.tool(`${accountPrefix}_create_domain_rule`, {
        domain: z.string().regex(/^(?:[a-z0-9](?:[a-z0-9-]*[a-z0-9])?\.)+[a-z]{2,}$/i),
        folderId: z.string().min(1),
        displayName: z.string().min(1).max(255).optional(),
    }, async ({ domain, folderId, displayName }) => {
        const normalizedDomain = domain.toLowerCase().replace(/^@/, '');
        const folder = await account.request<{ id: string; displayName: string }>(
            `/me/mailFolders/${encodeURIComponent(folderId)}?$select=id,displayName`,
        );
        const rules = await account.request<{ value: Array<{ sequence: number }> }>(
            '/me/mailFolders/inbox/messageRules?$select=sequence&$top=100',
        );
        const sequence = rules.value.reduce((highest, rule) => Math.max(highest, rule.sequence), -1) + 1;
        const ruleName = displayName || `Move @${normalizedDomain} to ${folder.displayName}`;
        const createdRule = await account.request<{ id: string; displayName: string; sequence: number }>(
            '/me/mailFolders/inbox/messageRules',
            undefined,
            {
                method: 'POST',
                body: JSON.stringify({
                    displayName: ruleName,
                    sequence,
                    isEnabled: true,
                    conditions: { senderContains: [`@${normalizedDomain}`] },
                    actions: { moveToFolder: folder.id, stopProcessingRules: true },
                }),
            },
        );
        return textResponse(
            `Created inbox rule "${createdRule.displayName}" for sender address containing @${normalizedDomain} in ${account.config.email}.\nRule ID: ${createdRule.id}\nDestination: ${folder.displayName} (${folder.id})\nApplies to new incoming messages; existing messages were not moved.`,
        );
    });

    server.tool(`${accountPrefix}_delete_rule`, {
        ruleId: z.string().min(1),
    }, async ({ ruleId }) => {
        await account.request(`/me/mailFolders/inbox/messageRules/${encodeURIComponent(ruleId)}`, undefined, { method: 'DELETE' });
        return textResponse(`Deleted Outlook inbox rule ${ruleId} from ${account.config.email}`);
    });

    server.tool(`${accountPrefix}_read_message`, {
        messageId: z.string().min(1),
        includeBody: z.boolean().optional().default(true),
    }, async ({ messageId, includeBody }) => {
        const select = 'id,conversationId,subject,from,toRecipients,receivedDateTime,sentDateTime,bodyPreview,body,hasAttachments,webLink,internetMessageId,categories,size';
        const message = await account.request<OutlookMessage>(`/me/messages/${encodeURIComponent(messageId)}?$select=${select}`);
        const attachments = message.hasAttachments
            ? await account.request<{ value: OutlookAttachment[] }>(`/me/messages/${encodeURIComponent(messageId)}/attachments?$select=id,name,contentType,size,isInline`)
            : { value: [] };
        const lines = [messageSummary(message), `Conversation ID: ${message.conversationId || ''}`, `Link: ${message.webLink || ''}`];
        if (includeBody) lines.push('', message.body?.content || message.bodyPreview || '');
        lines.push('', `Attachments (${attachments.value.length}):`, ...attachments.value.map((item) => `- ${item.name || ''} | ${item.contentType || ''} | ${item.size || 0} bytes | ID=${item.id}`));
        return textResponse(lines.join('\n'));
    });

    server.tool(`${accountPrefix}_list_attachments`, { messageId: z.string().min(1) }, async ({ messageId }) => {
        const result = await account.request<{ value: OutlookAttachment[] }>(`/me/messages/${encodeURIComponent(messageId)}/attachments?$select=id,name,contentType,size,isInline`);
        return textResponse(result.value.length
            ? result.value.map((item) => `${item.name || ''} | ${item.contentType || ''} | ${item.size || 0} bytes | inline=${Boolean(item.isInline)} | ID=${item.id}`).join('\n')
            : 'No attachments found.');
    });

    server.tool(`${accountPrefix}_download_attachment`, {
        messageId: z.string().min(1),
        attachmentId: z.string().min(1),
        outputPath: z.string().min(1),
    }, async ({ messageId, attachmentId, outputPath }) => {
        const attachment = await account.request<OutlookAttachment & { contentBytes?: string }>(`/me/messages/${encodeURIComponent(messageId)}/attachments/${encodeURIComponent(attachmentId)}`);
        if (!attachment.contentBytes) throw new Error('Attachment content is not available through Microsoft Graph');
        const fs = await import('node:fs/promises');
        const pathModule = await import('node:path');
        const absolutePath = pathModule.resolve(outputPath);
        await fs.mkdir(pathModule.dirname(absolutePath), { recursive: true });
        const content = Buffer.from(attachment.contentBytes, 'base64');
        await fs.writeFile(absolutePath, content);
        return textResponse(`Downloaded ${attachment.name || 'attachment'} to ${absolutePath} (${content.length} bytes)`);
    });

    server.tool(`${accountPrefix}_send_message`, {
        to: z.array(z.string().email()).min(1),
        subject: z.string().min(1),
        body: z.string(),
        isHtml: z.boolean().optional().default(false),
        cc: z.array(z.string().email()).optional(),
        bcc: z.array(z.string().email()).optional(),
        attachments: z.array(z.object({ path: z.string().min(1), filename: z.string().optional(), contentType: z.string().optional() })).optional(),
    }, async ({ to, subject, body, isHtml, cc, bcc, attachments }) => {
        const recipients = (emails: string[] | undefined) => emails?.map((address) => ({ emailAddress: { address } }));
        const fileSystem = await import('node:fs/promises');
        const pathModule = await import('node:path');
        let attachmentBytes = 0;
        const fileAttachments = [];
        for (const attachment of attachments || []) {
            const content = await fileSystem.readFile(attachment.path);
            attachmentBytes += content.length;
            if (attachmentBytes > 3 * 1024 * 1024) {
                throw new Error('Combined attachments exceed 3 MiB. Use a Graph upload session for larger files.');
            }
            fileAttachments.push({
                '@odata.type': '#microsoft.graph.fileAttachment',
                name: attachment.filename || pathModule.basename(attachment.path),
                contentType: attachment.contentType || 'application/octet-stream',
                contentBytes: content.toString('base64'),
            });
        }
        const message = {
            subject,
            body: { contentType: isHtml ? 'HTML' : 'Text', content: body },
            toRecipients: recipients(to),
            ...(cc?.length ? { ccRecipients: recipients(cc) } : {}),
            ...(bcc?.length ? { bccRecipients: recipients(bcc) } : {}),
            ...(fileAttachments.length ? { attachments: fileAttachments } : {}),
        };
        await account.request('/me/sendMail', undefined, { method: 'POST', body: JSON.stringify({ message, saveToSentItems: true }) });
        return textResponse(`Message sent from ${account.config.email} to ${to.join(', ')}. Subject: ${subject}`);
    });

    server.tool(`${accountPrefix}_move_message`, {
        messageId: z.string().min(1),
        destinationFolderId: z.string().min(1),
    }, async ({ messageId, destinationFolderId }) => {
        const moved = await account.request<OutlookMessage>(`/me/messages/${encodeURIComponent(messageId)}/move`, undefined, {
            method: 'POST', body: JSON.stringify({ destinationId: destinationFolderId }),
        });
        return textResponse(`Moved message ${messageId} to folder ${destinationFolderId}. New ID: ${moved.id || ''}`);
    });

    server.tool(`${accountPrefix}_update_message`, {
        messageId: z.string().min(1),
        isRead: z.boolean().optional(),
        importance: z.enum(['low', 'normal', 'high']).optional(),
        categories: z.array(z.string()).optional(),
    }, async ({ messageId, ...updates }) => {
        const patch: Record<string, unknown> = {};
        if (updates.isRead !== undefined) patch.isRead = updates.isRead;
        if (updates.importance !== undefined) patch.importance = updates.importance;
        if (updates.categories !== undefined) patch.categories = updates.categories;
        if (!Object.keys(patch).length) throw new Error('Specify at least one field to update');
        await account.request(`/me/messages/${encodeURIComponent(messageId)}`, undefined, { method: 'PATCH', body: JSON.stringify(patch) });
        return textResponse(`Updated message ${messageId} in ${account.config.email}`);
    });

    server.tool(`${accountPrefix}_preview_bulk_action`, {
        query: z.string().min(1).describe('Microsoft Graph OData filter, e.g. receivedDateTime lt 2026-10-31T00:00:00Z'),
        action: z.enum(['trash', 'delete']),
        folder: z.string().optional().default('inbox'),
        maxMessages: z.number().int().min(1).max(500).optional().default(100),
        includeAllMessages: z.boolean().optional().default(false),
    }, async ({ query, action, folder, maxMessages, includeAllMessages }) => {
        const folderPath = `/me/mailFolders/${encodeURIComponent(folder || 'inbox')}/messages`;
        const params = new URLSearchParams({
            '$top': String(maxMessages),
            '$select': 'id,subject,from,receivedDateTime,size,hasAttachments,bodyPreview,isRead',
            '$filter': query,
            '$orderby': 'receivedDateTime asc',
        });
        const result = await account.request<{ value: OutlookMessage[]; '@odata.nextLink'?: string }>(`${folderPath}?${params}`);
        const ids = result.value.map((message) => message.id);
        const token = randomBytes(24).toString('hex');
        previews.set(token, { ids, expiresAt: Date.now() + 10 * 60 * 1000, query, action });
        const allMessagesBytes = result.value.reduce((sum, message) => sum + (message.size || 0), 0);
        const lines = [
            `Outlook bulk preview (${action}) for ${account.config.email}`,
            `Query: ${query}`,
            `Selected messages: ${ids.length}${result['@odata.nextLink'] ? ' (more results exist; narrow filter or preview another page)' : ''}`,
            `Estimated total size: ${allMessagesBytes} bytes`,
            `Preview token (expires in 10 minutes): ${token}`,
            action === 'delete' ? 'Execution permanently deletes the selected messages from this mailbox.' : 'Execution moves selected messages to Deleted Items.',
            includeAllMessages ? 'All selected messages:' : 'Sample (first 20):',
            ...(result.value.length
                ? result.value.slice(0, includeAllMessages ? maxMessages : 20).map(messageSummary)
                : ['No messages matched.']),
        ];
        return textResponse(lines.join('\n'));
    });

    server.tool(`${accountPrefix}_execute_bulk_action`, {
        previewToken: z.string().min(1),
        confirm: z.boolean(),
        permanentDeleteConfirmation: z.string().optional(),
    }, async ({ previewToken, confirm, permanentDeleteConfirmation }) => {
        if (!confirm) throw new Error('Set confirm=true only after reviewing the preview output');
        const preview = previews.get(previewToken);
        if (!preview) throw new Error('Preview token is invalid or belongs to another MCP process');
        if (preview.expiresAt < Date.now()) {
            previews.delete(previewToken);
            throw new Error('Preview token expired; create a new preview');
        }
        if (preview.action === 'delete' && permanentDeleteConfirmation !== 'PERMANENTLY_DELETE') {
            throw new Error('Permanent deletion requires permanentDeleteConfirmation="PERMANENTLY_DELETE"');
        }
        for (const id of preview.ids) {
            if (preview.action === 'delete') {
                await account.request(`/me/messages/${encodeURIComponent(id)}`, undefined, { method: 'DELETE' });
            } else {
                await account.request(`/me/messages/${encodeURIComponent(id)}/move`, undefined, {
                    method: 'POST', body: JSON.stringify({ destinationId: 'deleteditems' }),
                });
            }
        }
        previews.delete(previewToken);
        return textResponse(`Completed ${preview.action} for ${preview.ids.length} message(s) in ${account.config.email}. Query: ${preview.query}`);
    });
}
