import { randomBytes } from 'node:crypto';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import MailComposer from 'nodemailer/lib/mail-composer/index.js';
import { BaseGmailTool } from './base-gmail-tool.js';
import { extractAttachments, extractEmailContent } from '../utils/gmail.js';
import { encodeEmailHeader, validateEmail } from '../utils/email.js';
import { GmailMessagePart } from '../types/gmail-message-part.js';

export type AttachmentInput = {
    path?: string;
    base64?: string;
    contentBase64?: string;
    filename?: string;
    mimeType?: string;
};

type OutgoingAttachment = {
    filename: string;
    content: Buffer;
    contentType: string;
};

type OutgoingMessageOptions = {
    to: string[];
    cc?: string[];
    bcc?: string[];
    subject: string;
    text?: string;
    html?: string | null;
    attachments?: AttachmentInput[];
    inReplyTo?: string;
    references?: string;
};

type MessageHeaders = Record<string, string>;

export type BulkAction =
    | 'trash'
    | 'archive'
    | 'delete'
    | 'add_label'
    | 'remove_label'
    | 'mark_read'
    | 'mark_unread'
    | 'star'
    | 'unstar';

type BulkActionPreview = {
    action: BulkAction;
    query: string;
    messageIds: string[];
    labelId?: string;
    expiresAt: number;
    truncated: boolean;
    resultSizeEstimate: number;
};

const MAX_TOTAL_ATTACHMENT_BYTES = 25 * 1024 * 1024;

const MIME_BY_EXTENSION: Record<string, string> = {
    '.pdf': 'application/pdf',
    '.txt': 'text/plain',
    '.csv': 'text/csv',
    '.html': 'text/html',
    '.htm': 'text/html',
    '.json': 'application/json',
    '.xml': 'application/xml',
    '.zip': 'application/zip',
    '.png': 'image/png',
    '.jpg': 'image/jpeg',
    '.jpeg': 'image/jpeg',
    '.gif': 'image/gif',
    '.webp': 'image/webp',
    '.svg': 'image/svg+xml',
    '.doc': 'application/msword',
    '.docx': 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
    '.xls': 'application/vnd.ms-excel',
    '.xlsx': 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
    '.ppt': 'application/vnd.ms-powerpoint',
    '.pptx': 'application/vnd.openxmlformats-officedocument.presentationml.presentation',
};

function toBase64Url(value: Buffer | string): string {
    const buffer = typeof value === 'string' ? Buffer.from(value, 'utf8') : Buffer.from(value);
    return buffer
        .toString('base64')
        .replace(/\+/g, '-')
        .replace(/\//g, '_')
        .replace(/=+$/, '');
}

function fromBase64Url(value: string): Buffer {
    return Buffer.from(value.replace(/-/g, '+').replace(/_/g, '/'), 'base64');
}

function getHeaders(message: { payload?: GmailMessagePart | null }): MessageHeaders {
    const output: MessageHeaders = {};
    for (const header of message.payload?.headers || []) {
        if (header.name) output[header.name.toLowerCase()] = header.value || '';
    }
    return output;
}

function uniqueAddresses(values: string[]): string[] {
    const seen = new Set<string>();
    const output: string[] = [];
    for (const value of values) {
        if (!value) continue;
        const key = value.toLowerCase();
        if (!seen.has(key)) {
            seen.add(key);
            output.push(value);
        }
    }
    return output;
}

function cleanAddress(value: string): string {
    const text = value.trim();
    const match = text.match(/<([^>]+)>/);
    const address = (match ? match[1] : text).trim();
    if (!validateEmail(address)) throw new Error(`Invalid email address: ${value}`);
    return address;
}

function cleanAddresses(values?: string[]): string[] {
    if (!values?.length) return [];
    return uniqueAddresses(values.map(cleanAddress));
}

function parseAddresses(value?: string): string[] {
    if (!value) return [];
    return uniqueAddresses(
        value
            .split(',')
            .map((part) => part.trim())
            .filter(Boolean)
            .map((part) => {
                const match = part.match(/<([^>]+)>/);
                return (match ? match[1] : part).trim();
            })
            .filter((address) => validateEmail(address)),
    );
}

function mimeTypeForFilename(filename: string): string {
    return MIME_BY_EXTENSION[path.extname(filename).toLowerCase()] || 'application/octet-stream';
}

function htmlToText(html: string): string {
    return html
        .replace(/<style[^>]*>[\s\S]*?<\/style>/gi, ' ')
        .replace(/<script[^>]*>[\s\S]*?<\/script>/gi, ' ')
        .replace(/<br\s*\/?>/gi, '\n')
        .replace(/<\/p>/gi, '\n')
        .replace(/<[^>]+>/g, ' ')
        .replace(/&nbsp;/g, ' ')
        .replace(/&amp;/g, '&')
        .replace(/&lt;/g, '<')
        .replace(/&gt;/g, '>')
        .replace(/[ \t]+/g, ' ')
        .replace(/\n[ \t]+/g, '\n')
        .replace(/\n{3,}/g, '\n\n')
        .trim();
}

function safeFileName(filename: string, fallback = 'attachment.bin'): string {
    const base = path.basename(filename);
    const cleaned = base.replace(/[<>:"/\\|?*\x00-\x1f]/g, '_').trim();
    return cleaned || fallback;
}

function createMessageId(email: string): string {
    const domain = email.split('@')[1] || 'localhost';
    return `<${Date.now()}.${randomBytes(8).toString('hex')}@${domain}>`;
}

/**
 * Gmail operations used by functional tests. It keeps replies in their Gmail
 * thread, supports MIME attachments and exposes message/thread metadata needed
 * to verify Email-to-Case threading.
 */
export class FunctionalEmailTool extends BaseGmailTool {
    private profileEmail?: string;
    private readonly bulkActionPreviews = new Map<string, BulkActionPreview>();

    async getProfile() {
        const response = await this.gmail.users.getProfile({ userId: 'me' });
        return response.data;
    }

    private async getProfileEmail(): Promise<string> {
        if (!this.profileEmail) {
            const profile = await this.getProfile();
            if (!profile.emailAddress) throw new Error('Gmail profile did not return an email address');
            this.profileEmail = profile.emailAddress;
        }
        return this.profileEmail;
    }

    private async normalizeAttachments(attachments?: AttachmentInput[]): Promise<OutgoingAttachment[]> {
        if (!attachments?.length) return [];
        const normalized: OutgoingAttachment[] = [];
        let totalBytes = 0;
        for (let index = 0; index < attachments.length; index += 1) {
            const attachment = attachments[index];
            let content: Buffer;
            let filename = attachment.filename;
            const base64 = attachment.base64 || attachment.contentBase64;
            if (attachment.path) {
                content = await readFile(attachment.path);
                filename ||= path.basename(attachment.path);
            } else if (base64) {
                content = Buffer.from(base64, 'base64');
                filename ||= `attachment-${index + 1}`;
            } else {
                throw new Error(`Attachment ${index + 1} needs "path" or "base64"`);
            }
            totalBytes += content.length;
            if (totalBytes > MAX_TOTAL_ATTACHMENT_BYTES) {
                throw new Error('Total attachment size exceeds the Gmail limit of 25 MB');
            }
            const finalName = safeFileName(filename || `attachment-${index + 1}.bin`);
            normalized.push({
                filename: finalName,
                content,
                contentType: attachment.mimeType || mimeTypeForFilename(finalName),
            });
        }
        return normalized;
    }

    private async buildRawMessage(options: OutgoingMessageOptions): Promise<Buffer> {
        const from = await this.getProfileEmail();
        const to = cleanAddresses(options.to);
        if (!to.length) throw new Error('At least one valid recipient is required');
        const cc = cleanAddresses(options.cc);
        const bcc = cleanAddresses(options.bcc);
        const attachments = await this.normalizeAttachments(options.attachments);
        const messageOptions: Record<string, unknown> = {
            from,
            to,
            subject: options.subject,
            text: options.text || (options.html ? htmlToText(options.html) : ''),
            messageId: createMessageId(from),
        };
        if (cc.length) messageOptions.cc = cc;
        if (bcc.length) messageOptions.bcc = bcc;
        if (options.html) messageOptions.html = options.html;
        if (attachments.length) messageOptions.attachments = attachments;
        if (options.inReplyTo) messageOptions.inReplyTo = options.inReplyTo;
        if (options.references) messageOptions.references = options.references;
        return await new MailComposer(messageOptions as never).compile().build();
    }

    private async sendRaw(raw: Buffer, threadId?: string | null) {
        const requestBody: { raw: string; threadId?: string } = { raw: toBase64Url(raw) };
        if (threadId) requestBody.threadId = threadId;
        const response = await this.gmail.users.messages.send({ userId: 'me', requestBody });
        return response.data;
    }

    private formatSendResult(
        data: { id?: string | null; threadId?: string | null; labelIds?: string[] | null },
        prefix = 'Email sent successfully',
    ) {
        const lines = [`${prefix} with ID: ${data.id || ''}`];
        if (data.threadId) lines.push(`Thread ID: ${data.threadId}`);
        if (data.labelIds?.length) lines.push(`Labels: ${data.labelIds.join(', ')}`);
        return this.createResponse(lines.join('\n'));
    }

    async sendEmail(params: {
        to: string[];
        subject: string;
        body: string;
        cc?: string[];
        bcc?: string[];
        htmlBody?: string;
        isHtml?: boolean;
        attachments?: AttachmentInput[];
    }) {
        try {
            const raw = await this.buildRawMessage({
                to: params.to,
                cc: params.cc,
                bcc: params.bcc,
                subject: params.subject,
                text: params.body,
                html: params.htmlBody || (params.isHtml ? params.body : null),
                attachments: params.attachments,
            });
            return this.formatSendResult(await this.sendRaw(raw));
        } catch (error) {
            this.handleError(error, 'send email');
        }
    }

    async createDraft(params: {
        to: string[];
        subject: string;
        body: string;
        cc?: string[];
        bcc?: string[];
        htmlBody?: string;
        isHtml?: boolean;
        attachments?: AttachmentInput[];
    }) {
        try {
            const raw = await this.buildRawMessage({
                to: params.to,
                cc: params.cc,
                bcc: params.bcc,
                subject: params.subject,
                text: params.body,
                html: params.htmlBody || (params.isHtml ? params.body : null),
                attachments: params.attachments,
            });
            const response = await this.gmail.users.drafts.create({
                userId: 'me',
                requestBody: { message: { raw: toBase64Url(raw) } },
            });
            const data = response.data;
            const lines = [`Email draft created successfully with ID: ${data.id || ''}`];
            if (data.message?.id) lines.push(`Message ID: ${data.message.id}`);
            if (data.message?.threadId) lines.push(`Thread ID: ${data.message.threadId}`);
            return this.createResponse(lines.join('\n'));
        } catch (error) {
            this.handleError(error, 'create draft');
        }
    }

    async readEmail(messageId: string) {
        try {
            const response = await this.gmail.users.messages.get({ userId: 'me', id: messageId, format: 'full' });
            const message = response.data;
            const headers = getHeaders(message as { payload?: GmailMessagePart | null });
            const { text, html } = extractEmailContent((message.payload as GmailMessagePart) || {});
            const attachments = extractAttachments((message.payload as GmailMessagePart) || {});
            const body = text || html || '';
            const lines = [
                `Message ID: ${message.id || ''}`,
                `Thread ID: ${message.threadId || ''}`,
                `Message-ID header: ${headers['message-id'] || ''}`,
                `In-Reply-To: ${headers['in-reply-to'] || ''}`,
                `References: ${headers.references || ''}`,
                `Subject: ${headers.subject || ''}`,
                `From: ${headers.from || ''}`,
                `Reply-To: ${headers['reply-to'] || ''}`,
                `To: ${headers.to || ''}`,
                `Cc: ${headers.cc || ''}`,
                `Date: ${headers.date || ''}`,
                `Labels: ${(message.labelIds || []).join(', ')}`,
                '',
                `${!text && html ? '[Note: This email is HTML-formatted. Plain text version not available.]\n\n' : ''}${body}`,
            ];
            if (attachments.length) {
                lines.push('', `Attachments (${attachments.length}):`);
                for (const attachment of attachments) {
                    lines.push(`- ${attachment.filename} (${attachment.mimeType}, ${Math.round(attachment.size / 1024)} KB) [attachmentId=${attachment.id}]`);
                }
            }
            return this.createResponse(lines.join('\n'));
        } catch (error) {
            this.handleError(error, 'read email');
        }
    }

    async replyToEmail(params: {
        messageId: string;
        body: string;
        replyAll?: boolean;
        subject?: string;
        htmlBody?: string;
        to?: string[];
        cc?: string[];
        bcc?: string[];
        quoteOriginal?: boolean;
        attachments?: AttachmentInput[];
    }) {
        try {
            const quoteOriginal = params.quoteOriginal === true;
            const response = await this.gmail.users.messages.get({
                userId: 'me',
                id: params.messageId,
                format: quoteOriginal ? 'full' : 'metadata',
                metadataHeaders: ['Message-ID', 'In-Reply-To', 'References', 'Subject', 'From', 'Reply-To', 'To', 'Cc', 'Date'],
            });
            const message = response.data;
            const headers = getHeaders(message as { payload?: GmailMessagePart | null });
            const ownEmail = (await this.getProfileEmail()).toLowerCase();
            const sender = cleanAddress(headers['reply-to'] || headers.from || '');
            const to = params.to?.length ? cleanAddresses(params.to) : [sender];
            let cc = cleanAddresses(params.cc);
            if (params.replyAll && !params.to?.length) {
                const originalRecipients = [...parseAddresses(headers.to), ...parseAddresses(headers.cc)];
                cc = uniqueAddresses([
                    ...cc,
                    ...originalRecipients.filter((address) => {
                        const lower = address.toLowerCase();
                        return lower !== ownEmail && !to.some((item) => item.toLowerCase() === lower);
                    }),
                ]);
            }
            cc = cc.filter((address) => address.toLowerCase() !== ownEmail);
            const subject = params.subject !== undefined
                ? params.subject
                : (/^re:/i.test(headers.subject || '') ? headers.subject || '' : `Re: ${headers.subject || ''}`);
            const originalMessageId = headers['message-id'];
            const references = (headers.references || '').trim().split(/\s+/).filter(Boolean);
            if (originalMessageId && !references.includes(originalMessageId)) references.push(originalMessageId);
            let body = params.body;
            let html = params.htmlBody || null;
            if (quoteOriginal) {
                const original = extractEmailContent((message.payload as GmailMessagePart) || {});
                const quoted = original.text || htmlToText(original.html);
                body += `\n\nEl ${headers.date || ''}, ${headers.from || ''} escribió:\n${quoted
                    .split('\n')
                    .map((line) => `> ${line}`)
                    .join('\n')}`;
                if (html) html += `<br><br>El ${headers.date || ''}, ${headers.from || ''} escribió:<br><blockquote>${quoted.replace(/\n/g, '<br>')}</blockquote>`;
            }
            const raw = await this.buildRawMessage({
                to,
                cc: cc.length ? cc : undefined,
                bcc: params.bcc,
                subject,
                text: body,
                html,
                attachments: params.attachments,
                inReplyTo: originalMessageId,
                references: references.length ? references.join(' ') : undefined,
            });
            const sent = await this.sendRaw(raw, message.threadId);
            const result = this.formatSendResult(sent, params.replyAll ? 'Reply-all sent successfully' : 'Reply sent successfully');
            result.content[0].text += `\nSubject: ${subject}\nTo: ${to.join(', ')}${cc.length ? `\nCc: ${cc.join(', ')}` : ''}`;
            return result;
        } catch (error) {
            this.handleError(error, 'reply to email');
        }
    }

    async forwardEmail(params: {
        messageId: string;
        to: string[];
        cc?: string[];
        bcc?: string[];
        body?: string;
        htmlBody?: string;
        subject?: string;
        includeOriginalAttachments?: boolean;
        quoteOriginal?: boolean;
        attachments?: AttachmentInput[];
    }) {
        try {
            const response = await this.gmail.users.messages.get({ userId: 'me', id: params.messageId, format: 'full' });
            const message = response.data;
            const headers = getHeaders(message as { payload?: GmailMessagePart | null });
            const original = extractEmailContent((message.payload as GmailMessagePart) || {});
            const originalBody = original.text || htmlToText(original.html);
            const originalAttachments = extractAttachments((message.payload as GmailMessagePart) || {});
            const attachments: AttachmentInput[] = [...(params.attachments || [])];
            if (params.includeOriginalAttachments !== false) {
                for (const attachment of originalAttachments) {
                    const content = await this.downloadAttachmentBuffer(params.messageId, attachment.id);
                    attachments.push({
                        base64: content.toString('base64'),
                        filename: attachment.filename,
                        mimeType: attachment.mimeType,
                    });
                }
            }
            const subject = params.subject !== undefined
                ? params.subject
                : (/^(fwd?|fw):/i.test(headers.subject || '') ? headers.subject || '' : `Fwd: ${headers.subject || ''}`);
            const forwarded = [
                '---------- Forwarded message ---------',
                `From: ${headers.from || ''}`,
                `Date: ${headers.date || ''}`,
                `Subject: ${headers.subject || ''}`,
                `To: ${headers.to || ''}`,
                ...(headers.cc ? [`Cc: ${headers.cc}`] : []),
                '',
                originalBody,
            ].join('\n');
            const body = [params.body || '', params.quoteOriginal === false ? '' : forwarded].filter(Boolean).join('\n\n');
            const raw = await this.buildRawMessage({
                to: params.to,
                cc: params.cc,
                bcc: params.bcc,
                subject,
                text: body,
                html: params.htmlBody || null,
                attachments,
            });
            const sent = await this.sendRaw(raw);
            const result = this.formatSendResult(sent, 'Email forwarded successfully');
            result.content[0].text += `\nSubject: ${subject}\nTo: ${cleanAddresses(params.to).join(', ')}`;
            return result;
        } catch (error) {
            this.handleError(error, 'forward email');
        }
    }

    async getThread(params: { threadId: string; includeBody?: boolean }) {
        try {
            const response = await this.gmail.users.threads.get({ userId: 'me', id: params.threadId, format: 'full' });
            const messages = response.data.messages || [];
            const lines = [`Thread ID: ${response.data.id || params.threadId}`, `Messages: ${messages.length}`];
            for (const message of messages) {
                const headers = getHeaders(message as { payload?: GmailMessagePart | null });
                lines.push('', `--- Message ID: ${message.id || ''} ---`);
                lines.push(`Message-ID: ${headers['message-id'] || ''}`);
                lines.push(`In-Reply-To: ${headers['in-reply-to'] || ''}`);
                lines.push(`References: ${headers.references || ''}`);
                lines.push(`Subject: ${headers.subject || ''}`);
                lines.push(`From: ${headers.from || ''}`);
                lines.push(`To: ${headers.to || ''}`);
                lines.push(`Cc: ${headers.cc || ''}`);
                lines.push(`Date: ${headers.date || ''}`);
                const attachments = extractAttachments((message.payload as GmailMessagePart) || {});
                if (attachments.length) lines.push(`Attachments: ${attachments.map((a) => `${a.filename} [${a.id}]`).join(', ')}`);
                if (params.includeBody) {
                    const content = extractEmailContent((message.payload as GmailMessagePart) || {});
                    lines.push('', content.text || content.html || '');
                } else if (message.snippet) {
                    lines.push(`Snippet: ${message.snippet}`);
                }
            }
            return this.createResponse(lines.join('\n'));
        } catch (error) {
            this.handleError(error, 'get thread');
        }
    }

    async modifyThread(params: { threadId: string; addLabelIds?: string[]; removeLabelIds?: string[] }) {
        try {
            if (!params.addLabelIds?.length && !params.removeLabelIds?.length) {
                throw new Error('Provide at least one label ID to add or remove');
            }
            const response = await this.gmail.users.threads.get({ userId: 'me', id: params.threadId, format: 'minimal' });
            const messageIds = (response.data.messages || []).map((message) => message.id).filter((id): id is string => Boolean(id));
            if (!messageIds.length) throw new Error(`Thread ${params.threadId} contains no messages`);
            for (let index = 0; index < messageIds.length; index += 1000) {
                await this.gmail.users.messages.batchModify({
                    userId: 'me',
                    requestBody: {
                        ids: messageIds.slice(index, index + 1000),
                        addLabelIds: params.addLabelIds || [],
                        removeLabelIds: params.removeLabelIds || [],
                    },
                });
            }
            return this.createResponse(
                `Thread ${params.threadId} updated across ${messageIds.length} message(s). Added labels: ${(params.addLabelIds || []).join(', ') || '(none)'}. Removed labels: ${(params.removeLabelIds || []).join(', ') || '(none)'}.`,
            );
        } catch (error) {
            this.handleError(error, 'modify thread labels');
        }
    }

    async listAttachments(messageId: string) {
        try {
            const response = await this.gmail.users.messages.get({ userId: 'me', id: messageId, format: 'full' });
            const attachments = extractAttachments((response.data.payload as GmailMessagePart) || {});
            if (!attachments.length) return this.createResponse(`No attachments found in message ${messageId}`);
            const lines = [`Attachments (${attachments.length}) in message ${messageId}:`];
            for (const attachment of attachments) {
                lines.push(`- ${attachment.filename} | ${attachment.mimeType} | ${attachment.size} bytes | attachmentId=${attachment.id}`);
            }
            return this.createResponse(lines.join('\n'));
        } catch (error) {
            this.handleError(error, 'list attachments');
        }
    }

    private async downloadAttachmentBuffer(messageId: string, attachmentId: string): Promise<Buffer> {
        const response = await this.gmail.users.messages.attachments.get({ userId: 'me', messageId, id: attachmentId });
        return Buffer.from((response.data.data || '').replace(/-/g, '+').replace(/_/g, '/'), 'base64');
    }

    async downloadAttachment(params: { messageId: string; attachmentId: string; outputPath?: string; filename?: string }) {
        try {
            let filename = params.filename || (params.outputPath ? path.basename(params.outputPath) : undefined);
            if (!filename) {
                const response = await this.gmail.users.messages.get({ userId: 'me', id: params.messageId, format: 'full' });
                filename = extractAttachments((response.data.payload as GmailMessagePart) || {})
                    .find((attachment) => attachment.id === params.attachmentId)?.filename;
            }
            const safeName = safeFileName(filename || `attachment-${params.attachmentId}.bin`);
            const buffer = await this.downloadAttachmentBuffer(params.messageId, params.attachmentId);
            const outputPath = params.outputPath
                ? path.resolve(params.outputPath)
                : path.join(os.homedir(), '.gmail-mcp', 'downloads', params.messageId, safeName);
            await mkdir(path.dirname(outputPath), { recursive: true });
            await writeFile(outputPath, buffer);
            return this.createResponse(`Attachment downloaded successfully: ${outputPath}\nFilename: ${safeName}\nSize: ${buffer.length} bytes`);
        } catch (error) {
            this.handleError(error, 'download attachment');
        }
    }

    async downloadAllAttachments(params: { messageId: string; outputDir?: string }) {
        try {
            const response = await this.gmail.users.messages.get({ userId: 'me', id: params.messageId, format: 'full' });
            const attachments = extractAttachments((response.data.payload as GmailMessagePart) || {});
            if (!attachments.length) return this.createResponse(`No attachments found in message ${params.messageId}`);
            const outputDir = path.resolve(params.outputDir || path.join(os.homedir(), '.gmail-mcp', 'downloads', params.messageId));
            await mkdir(outputDir, { recursive: true });
            const lines = [`Downloaded ${attachments.length} attachment(s) to ${outputDir}:`];
            for (const attachment of attachments) {
                const buffer = await this.downloadAttachmentBuffer(params.messageId, attachment.id);
                const outputPath = path.join(outputDir, safeFileName(attachment.filename, `${attachment.id}.bin`));
                await writeFile(outputPath, buffer);
                lines.push(`- ${outputPath} (${buffer.length} bytes)`);
            }
            return this.createResponse(lines.join('\n'));
        } catch (error) {
            this.handleError(error, 'download all attachments');
        }
    }

    async listDrafts(maxResults = 20) {
        try {
            const response = await this.gmail.users.drafts.list({ userId: 'me', maxResults });
            const drafts = response.data.drafts || [];
            if (!drafts.length) return this.createResponse('No drafts found');
            return this.createResponse(drafts.map((draft) => `Draft ID: ${draft.id || ''}${draft.message?.id ? ` | Message ID: ${draft.message.id}` : ''}${draft.message?.threadId ? ` | Thread ID: ${draft.message.threadId}` : ''}`).join('\n'));
        } catch (error) {
            this.handleError(error, 'list drafts');
        }
    }

    async sendDraft(draftId: string) {
        try {
            const response = await this.gmail.users.drafts.send({ userId: 'me', requestBody: { id: draftId } });
            return this.formatSendResult(response.data, 'Draft sent successfully');
        } catch (error) {
            this.handleError(error, 'send draft');
        }
    }

    async deleteDraft(draftId: string) {
        try {
            await this.gmail.users.drafts.delete({ userId: 'me', id: draftId });
            return this.createResponse(`Draft ${draftId} deleted successfully`);
        } catch (error) {
            this.handleError(error, 'delete draft');
        }
    }

    async updateDraftSubject(draftId: string, subject: string) {
        try {
            const response = await this.gmail.users.drafts.get({ userId: 'me', id: draftId, format: 'raw' });
            const raw = response.data.message?.raw;
            if (!raw) throw new Error('Draft raw message is not available');
            let message = Buffer.from(raw.replace(/-/g, '+').replace(/_/g, '/'), 'base64').toString('utf8');
            const subjectLine = `Subject: ${encodeEmailHeader(subject)}`;
            const subjectPattern = /^Subject:[^\r\n]*(?:\r?\n[ \t]+[^\r\n]*)*/m;
            message = subjectPattern.test(message) ? message.replace(subjectPattern, subjectLine) : `${subjectLine}\r\n${message}`;
            const updateResponse = await this.gmail.users.drafts.update({
                userId: 'me',
                id: draftId,
                requestBody: { message: { raw: toBase64Url(Buffer.from(message, 'utf8')) } },
            });
            return this.createResponse(`Draft ${draftId} subject updated to: ${subject}\nMessage ID: ${updateResponse.data.message?.id || draftId}`);
        } catch (error) {
            this.handleError(error, 'update draft subject');
        }
    }

    private async searchMessageIds(query: string, maxMessages: number, includeSpamTrash = false) {
        const messageIds: string[] = [];
        let nextPageToken: string | undefined;
        let resultSizeEstimate = 0;
        do {
            const pageSize = Math.min(500, maxMessages - messageIds.length);
            if (pageSize <= 0) break;
            const response = await this.gmail.users.messages.list({
                userId: 'me',
                q: query,
                maxResults: pageSize,
                pageToken: nextPageToken,
                includeSpamTrash,
            });
            resultSizeEstimate = response.data.resultSizeEstimate || resultSizeEstimate;
            for (const message of response.data.messages || []) {
                if (message.id) messageIds.push(message.id);
            }
            nextPageToken = response.data.nextPageToken || undefined;
        } while (nextPageToken && messageIds.length < maxMessages);
        return {
            messageIds,
            resultSizeEstimate,
            truncated: Boolean(nextPageToken),
        };
    }

    async findLargeEmails(params: { minimumSizeMB?: number; query?: string; maxResults?: number; includeSpamTrash?: boolean }) {
        try {
            const minimumSizeMB = params.minimumSizeMB ?? 10;
            if (!Number.isFinite(minimumSizeMB) || minimumSizeMB <= 0) {
                throw new Error('minimumSizeMB must be a positive number');
            }
            const maxResults = Math.min(Math.max(params.maxResults ?? 25, 1), 100);
            const queryParts = [params.query?.trim(), `larger:${minimumSizeMB}M`].filter(Boolean);
            const query = queryParts.join(' ');
            const search = await this.searchMessageIds(query, maxResults, params.includeSpamTrash);
            const messages = await Promise.all(
                search.messageIds.map(async (id) => {
                    const response = await this.gmail.users.messages.get({
                        userId: 'me',
                        id,
                        format: 'full',
                    });
                    const headers = getHeaders(response.data as { payload?: GmailMessagePart | null });
                    const attachments = extractAttachments((response.data.payload as GmailMessagePart) || {});
                    return {
                        id,
                        threadId: response.data.threadId || '',
                        subject: headers.subject || '',
                        from: headers.from || '',
                        to: headers.to || '',
                        date: headers.date || '',
                        sizeEstimate: response.data.sizeEstimate || 0,
                        attachments,
                    };
                }),
            );
            messages.sort((left, right) => right.sizeEstimate - left.sizeEstimate);
            const lines = [
                `Large emails matching: ${query}`,
                `Result estimate: ${search.resultSizeEstimate}`,
                `Returned: ${messages.length}${search.truncated ? ' (truncated by maxResults)' : ''}`,
            ];
            for (const message of messages) {
                lines.push(
                    `- ${message.id} | ${(message.sizeEstimate / (1024 * 1024)).toFixed(2)} MB | ${message.date} | ${message.from} | ${message.subject}`,
                );
                for (const attachment of message.attachments) {
                    lines.push(`  Attachment: ${attachment.filename} | ${(attachment.size / (1024 * 1024)).toFixed(2)} MB | ${attachment.mimeType}`);
                }
            }
            return this.createResponse(lines.join('\n'));
        } catch (error) {
            this.handleError(error, 'find large emails');
        }
    }

    async inventoryAttachments(params: {
        query?: string;
        maxMessages?: number;
        maxAttachments?: number;
        includeSpamTrash?: boolean;
    }) {
        try {
            const query = [params.query?.trim(), 'has:attachment'].filter(Boolean).join(' ');
            const maxMessages = Math.min(Math.max(params.maxMessages ?? 1000, 1), 5000);
            const maxAttachments = Math.min(Math.max(params.maxAttachments ?? 100, 1), 1000);
            const search = await this.searchMessageIds(query, maxMessages, params.includeSpamTrash);
            const inventory: Array<{
                messageId: string;
                threadId: string;
                subject: string;
                from: string;
                date: string;
                messageSizeBytes: number;
                filename: string;
                mimeType: string;
                attachmentSizeBytes: number;
            }> = [];

            // Leer los mensajes en grupos acotados para no lanzar miles de peticiones concurrentes a Gmail.
            for (let index = 0; index < search.messageIds.length; index += 8) {
                const messageIds = search.messageIds.slice(index, index + 8);
                const responses = await Promise.all(
                    messageIds.map((id) =>
                        this.gmail.users.messages.get({ userId: 'me', id, format: 'full' }),
                    ),
                );
                for (const response of responses) {
                    const message = response.data;
                    const headers = getHeaders(message as { payload?: GmailMessagePart | null });
                    const attachments = extractAttachments((message.payload as GmailMessagePart) || {});
                    for (const attachment of attachments) {
                        inventory.push({
                            messageId: message.id || '',
                            threadId: message.threadId || '',
                            subject: headers.subject || '',
                            from: headers.from || '',
                            date: headers.date || '',
                            messageSizeBytes: message.sizeEstimate || 0,
                            filename: attachment.filename,
                            mimeType: attachment.mimeType,
                            attachmentSizeBytes: attachment.size,
                        });
                    }
                }
            }

            inventory.sort((left, right) => right.attachmentSizeBytes - left.attachmentSizeBytes);
            const returned = inventory.slice(0, maxAttachments);
            const lines = [
                `Attachment inventory for: ${query}`,
                `Messages inspected: ${search.messageIds.length}${search.truncated ? ' (truncated by maxMessages)' : ''}`,
                `Attachments found: ${inventory.length}`,
                `Attachments returned: ${returned.length}${returned.length < inventory.length ? ' (truncated by maxAttachments)' : ''}`,
                'Largest attachments first:',
                ...(returned.length
                    ? returned.map((item) =>
                          `- ${item.attachmentSizeBytes} bytes | ${item.filename} | ${item.mimeType} | ${item.date} | ${item.from} | ${item.subject} | messageId=${item.messageId} | messageSize=${item.messageSizeBytes} bytes`,
                      )
                    : ['- No attachments found.']),
            ];
            return this.createResponse(lines.join('\n'));
        } catch (error) {
            this.handleError(error, 'inventory attachments');
        }
    }

    async exportMessages(params: {
        query: string;
        outputDir?: string;
        maxMessages?: number;
        includeSpamTrash?: boolean;
    }) {
        try {
            const query = params.query.trim();
            if (!query) throw new Error('A Gmail search query is required for export');
            const maxMessages = Math.min(Math.max(params.maxMessages ?? 100, 1), 5000);
            const search = await this.searchMessageIds(query, maxMessages, params.includeSpamTrash);
            const timestamp = new Date().toISOString().replace(/[:.]/g, '-');
            const outputDir = path.resolve(params.outputDir || path.join(os.homedir(), '.gmail-mcp', 'backups', timestamp));
            await mkdir(outputDir, { recursive: true });
            const manifest: Array<Record<string, string | number | string[]>> = [];
            for (const id of search.messageIds) {
                const response = await this.gmail.users.messages.get({ userId: 'me', id, format: 'raw' });
                if (!response.data.raw) continue;
                const raw = fromBase64Url(response.data.raw);
                const headerText = raw.toString('utf8', 0, Math.min(raw.length, 32 * 1024)).split(/\r?\n\r?\n/)[0];
                const subjectHeader = headerText.match(/^Subject:\s*(.+)$/im)?.[1] || 'no-subject';
                const messageDate = response.data.internalDate ? new Date(Number(response.data.internalDate)) : new Date();
                const fileName = safeFileName(
                    `${messageDate.toISOString().replace(/[:.]/g, '-')}_${subjectHeader}_${id}.eml`,
                    `${id}.eml`,
                );
                await writeFile(path.join(outputDir, fileName), raw);
                manifest.push({
                    id,
                    threadId: response.data.threadId || '',
                    file: fileName,
                    sizeBytes: raw.length,
                    internalDate: response.data.internalDate || '',
                    labels: response.data.labelIds || [],
                });
            }
            const manifestPath = path.join(outputDir, 'manifest.json');
            await writeFile(
                manifestPath,
                JSON.stringify({ query, resultSizeEstimate: search.resultSizeEstimate, truncated: search.truncated, messages: manifest }, null, 2),
                'utf8',
            );
            return this.createResponse(
                `Exported ${manifest.length} raw email(s) to ${outputDir}\nManifest: ${manifestPath}\nQuery: ${query}${search.truncated ? '\nWarning: result set was truncated at maxMessages.' : ''}`,
            );
        } catch (error) {
            this.handleError(error, 'export messages');
        }
    }

    async previewBulkAction(params: {
        query: string;
        action: BulkAction;
        maxMessages?: number;
        includeSpamTrash?: boolean;
        labelId?: string;
        includeAllMessages?: boolean;
    }) {
        try {
            const query = params.query.trim();
            if (!query) throw new Error('A Gmail search query is required for a bulk-action preview');
            if ((params.action === 'add_label' || params.action === 'remove_label') && !params.labelId) {
                throw new Error('labelId is required for add_label and remove_label actions');
            }
            const maxMessages = Math.min(Math.max(params.maxMessages ?? 500, 1), 5000);
            const search = await this.searchMessageIds(query, maxMessages, params.includeSpamTrash);
            const token = randomBytes(24).toString('hex');
            this.bulkActionPreviews.set(token, {
                action: params.action,
                query,
                messageIds: search.messageIds,
                labelId: params.labelId,
                expiresAt: Date.now() + 10 * 60 * 1000,
                truncated: search.truncated,
                resultSizeEstimate: search.resultSizeEstimate,
            });
            const displayedIds = params.includeAllMessages ? search.messageIds : search.messageIds.slice(0, 20);
            const details: Array<{ line: string; sizeEstimate: number }> = [];
            for (let index = 0; index < displayedIds.length; index += 8) {
                const batch = displayedIds.slice(index, index + 8);
                const responses = await Promise.all(
                    batch.map((id) =>
                        this.gmail.users.messages.get({
                            userId: 'me',
                            id,
                            format: 'metadata',
                            metadataHeaders: ['Subject', 'From', 'Date'],
                        }),
                    ),
                );
                for (let offset = 0; offset < responses.length; offset += 1) {
                    const response = responses[offset];
                    const id = batch[offset];
                    const headers = getHeaders(response.data as { payload?: GmailMessagePart | null });
                    details.push({
                        line: `- ${id} | ${headers.date || ''} | ${headers.from || ''} | ${headers.subject || ''} | ${((response.data.sizeEstimate || 0) / (1024 * 1024)).toFixed(2)} MB`,
                        sizeEstimate: response.data.sizeEstimate || 0,
                    });
                }
            }
            const estimatedBytes = details.reduce((total, detail) => total + detail.sizeEstimate, 0);
            const lines = [
                `Bulk action preview: ${params.action}`,
                `Query: ${query}`,
                `Estimated matches: ${search.resultSizeEstimate}`,
                `Selected for this preview: ${search.messageIds.length}${search.truncated ? ' (truncated; increase maxMessages or narrow the query)' : ''}`,
                `Estimated selected message size: ${estimatedBytes} bytes${params.includeAllMessages ? '' : ' (displayed sample only)'}`,
                `Preview token (valid 10 minutes): ${token}`,
                params.action === 'delete' ? 'Permanent deletion requires confirm=true and permanentDeleteConfirmation="PERMANENTLY_DELETE".' : 'Execution requires confirm=true.',
                params.includeAllMessages ? 'All selected messages:' : 'Sample messages (first 20):',
                ...(details.length ? details.map((detail) => detail.line) : ['- No messages matched.']),
            ];
            return this.createResponse(lines.join('\n'));
        } catch (error) {
            this.handleError(error, 'preview bulk action');
        }
    }

    async executeBulkAction(params: {
        previewToken: string;
        confirm: boolean;
        permanentDeleteConfirmation?: string;
    }) {
        try {
            if (!params.confirm) throw new Error('Set confirm=true only after reviewing the preview output');
            const preview = this.bulkActionPreviews.get(params.previewToken);
            if (!preview) throw new Error('Preview token is invalid, expired, or was created by another MCP process');
            if (preview.expiresAt < Date.now()) {
                this.bulkActionPreviews.delete(params.previewToken);
                throw new Error('Preview token expired; run gmail_preview_bulk_action again');
            }
            if (preview.action === 'delete' && params.permanentDeleteConfirmation !== 'PERMANENTLY_DELETE') {
                throw new Error('Permanent deletion needs permanentDeleteConfirmation="PERMANENTLY_DELETE"');
            }
            this.bulkActionPreviews.delete(params.previewToken);
            for (let index = 0; index < preview.messageIds.length; index += 1000) {
                const ids = preview.messageIds.slice(index, index + 1000);
                if (preview.action === 'delete') {
                    await this.gmail.users.messages.batchDelete({ userId: 'me', requestBody: { ids } });
                } else {
                    const requestBody: { ids: string[]; addLabelIds?: string[]; removeLabelIds?: string[] } = { ids };
                    if (preview.action === 'trash') {
                        requestBody.addLabelIds = ['TRASH'];
                        requestBody.removeLabelIds = ['INBOX'];
                    } else if (preview.action === 'archive') {
                        requestBody.removeLabelIds = ['INBOX'];
                    } else if (preview.action === 'add_label' && preview.labelId) {
                        requestBody.addLabelIds = [preview.labelId];
                    } else if (preview.action === 'remove_label' && preview.labelId) {
                        requestBody.removeLabelIds = [preview.labelId];
                    } else if (preview.action === 'mark_read') {
                        requestBody.removeLabelIds = ['UNREAD'];
                    } else if (preview.action === 'mark_unread') {
                        requestBody.addLabelIds = ['UNREAD'];
                    } else if (preview.action === 'star') {
                        requestBody.addLabelIds = ['STARRED'];
                    } else if (preview.action === 'unstar') {
                        requestBody.removeLabelIds = ['STARRED'];
                    }
                    await this.gmail.users.messages.batchModify({ userId: 'me', requestBody });
                }
            }
            return this.createResponse(
                `Bulk action completed: ${preview.action}\nAffected messages: ${preview.messageIds.length}\nQuery: ${preview.query}${preview.truncated ? '\nNote: only the selected preview batch was affected; run another preview for remaining matches.' : ''}`,
            );
        } catch (error) {
            this.handleError(error, 'execute bulk action');
        }
    }
}
