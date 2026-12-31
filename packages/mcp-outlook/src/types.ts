export type OutlookAccountKind = 'personal' | 'work';

export type OutlookAccountConfig = {
    name: string;
    email: string;
    kind: OutlookAccountKind;
    tenantId?: string;
    clientId: string;
    tokenCachePath: string;
};

export type OutlookMessage = {
    id: string;
    conversationId?: string;
    subject?: string;
    from?: { emailAddress?: { name?: string; address?: string } };
    sender?: { emailAddress?: { name?: string; address?: string } };
    toRecipients?: Array<{ emailAddress?: { name?: string; address?: string } }>;
    receivedDateTime?: string;
    sentDateTime?: string;
    bodyPreview?: string;
    body?: { contentType?: string; content?: string };
    hasAttachments?: boolean;
    importance?: string;
    isRead?: boolean;
    isDraft?: boolean;
    isStarred?: boolean;
    webLink?: string;
    parentFolderId?: string;
    internetMessageId?: string;
    categories?: string[];
    size?: number;
};

export type OutlookAttachment = {
    id: string;
    name?: string;
    contentType?: string;
    size?: number;
    isInline?: boolean;
};
