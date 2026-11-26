# Security Specification & Invariants

## 1. Data Invariants
1. A `UserProfile` at `/users/{userId}` may only be read, created, or updated by the verified owner (`request.auth.uid == userId`).
2. A `Note` at `/notes/{noteId}` never stores collaborator email PII; `ownerId` and `createdAt` are immutable after creation, and `updatedAt` must equal `request.time`.
3. A `NoteMember` at `/notes/{noteId}/members/{memberId}` cannot exist without an existing parent `/notes/{noteId}` document and may only be created by the note owner or by the invited user possessing a valid matching `/noteInvites/{inviteId}` record.
4. A `NoteInvite` at `/noteInvites/{inviteId}` may only be read by its `ownerId` or the verified `recipientEmail`, and accepting an invite requires an atomic batch write creating the corresponding `/notes/{noteId}/members/{uid}` document via `existsAfter`.
5. `allow list` rules on `/notes` only permit `resource.data.visibility == 'public'` or `resource.data.ownerId == request.auth.uid` — never `unlisted` or other users' `private` notes, and never using `get()`/`exists()`.
6. An `AnimatedVideo` at `/animatedVideos/{videoId}` enforces immutable `ownerId` and `createdAt`, `updatedAt == request.time`, bounded `sizeBytes <= 104857600` and `tags.size() <= 6`, and restricts `list`/`get` to `visibility == 'public'` or `ownerId == request.auth.uid`.
7. A `StoredFile` at `/storedFiles/{fileId}` enforces immutable `ownerId`, `fileName`, `mimeType`, `sizeBytes <= 52428800`, `chunkCount <= 120`, and `createdAt`, allows optional Google Drive sync metadata (`driveFileId`, `driveFolderId`, `driveWebViewLink`, `contentSha256`, `archiveState`), and its subcollection `/storedFiles/{fileId}/chunks/{chunkId}` enforces parent `get()` authorization on `get`/`create`, disables `list` and `update`, and bounds `dataBase64.size() <= 950000`.
8. A `RestoreRequest` at `/restoreRequests/{requestId}` can only be created for an existing note or video by a verified requester (`requesterId == request.auth.uid`, `status == 'pending'`), read/listed strictly by the `ownerId` or `requesterId`, and transitioned strictly once from `'pending'` to `'fulfilled'` by the `ownerId`.

## 2. Dirty Dozen Attack Payloads (All Must Yield PERMISSION_DENIED)
1. **Identity Spoofing on Note Create**: Authenticated user A submits `ownerId: "user_B"` on `/notes/note_1`.
2. **Shadow Field Injection on Note**: Owner submits `{ ..., isFeatured: true }` (extra unallowed key) to `/notes/note_1`.
3. **ID Poisoning**: Attacker writes to `/notes/invalid$id_with_1500_chars...` violating `isValidId()`.
4. **Unverified Email Write**: User with `email_verified: false` attempts to create a note or invite.
5. **Client Timestamp Forgery**: Owner submits `createdAt: "2020-01-01T00:00:00Z"` instead of `request.time`.
6. **Public Listing of Unlisted/Private Notes**: Unauthenticated or non-owner runs `list` query on `/notes` without `visibility == 'public'` filter.
7. **PII Leak via Users Read**: Signed-in user B attempts `get` on `/users/user_A`.
8. **PII Leak via Invites List**: Signed-in user C runs `list` query on `/noteInvites` without filtering for their own `ownerId` or verified `recipientEmail`.
9. **Collaborator Role Escalation**: A `viewer` member attempts to update `/notes/{noteId}/members/{uid}` to `role: 'editor'`.
10. **Collaborator Visibility Tampering**: An `editor` collaborator attempts to change `visibility` or `ownerId` on `/notes/{noteId}`.
11. **Orphaned Member Creation**: Attacker creates `/notes/nonexistent_note/members/attacker_uid` when parent note does not exist.
12. **Non-Atomic Invite Acceptance**: Recipient sets `/noteInvites/{inviteId}` `status: 'accepted'` without creating `/notes/{noteId}/members/{uid}` in the same batch.
13. **Oversized or Spoofed AnimatedVideo**: User attempts to set `ownerId` to another user or inject a shadow field / negative `sizeBytes` on `/animatedVideos/{videoId}`.
14. **Unauthorized StoredFile Chunk Access or Tampering**: Attacker attempts to `list` `/storedFiles/{fileId}/chunks`, read chunks of a `private` file, or overwrite an existing immutable chunk.
15. **Orphaned or Spoofed RestoreRequest**: User A creates a `RestoreRequest` targeting a nonexistent note/video or setting `requesterId` to user B or `status: 'fulfilled'`.
16. **Unauthorized RestoreRequest Fulfillment**: Requester attempts to update `status` to `'fulfilled'` on `/restoreRequests/{requestId}` (only `ownerId` may fulfill).
