# @monsoft/mcp-gmail

## 0.6.0

### Minor Changes

- Add large-email discovery, raw EML export with a manifest, and paginated search across a bounded message count.
- Add preview-and-confirm bulk archive/trash/label/read/star/delete actions; permanent deletion requires a separate confirmation phrase.
- Add thread-wide label updates.
- Add Gmail filter listing/creation/deletion and forwarding-address list/add/remove operations.
- Extend advanced search with Gmail categories, relative age, byte-size filters, and optional Spam/Trash inclusion.
- Document isolated multi-account use through separate MCP instances and per-account OAuth credential paths.

## 0.5.0

### Minor Changes

- Add thread-aware reply and reply-all tools that preserve Gmail `threadId`, `In-Reply-To`, and `References` headers.
- Add forward support with optional original attachments, new attachments, and subject override.
- Add HTML and attachment support for sending and drafts, including local file paths and Base64 input.
- Add attachment listing/download, thread inspection, draft listing/sending/deletion, and draft subject editing.

## 0.4.0

### Minor Changes

- b2996b7: Implement new tools to interact with Gmail

## 0.3.0

### Minor Changes

- c11a54b: Gmail MCP Tools Refactoring and Additional Tools

## 0.2.0

### Minor Changes

- 333a83d: Completly refactor MCP Gmail package
