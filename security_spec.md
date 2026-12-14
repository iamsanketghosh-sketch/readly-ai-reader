# READLY Security Specification (Phase 0: Payload-First Security TDD)

## 1. Data Invariants

1. **Strict Tenant Isolation**: Every collection (`books`, `pages`, `annotations`, `memory`, `messages`, `savedItems`, `activity`) is nested under `/users/{userId}` and strictly accessible only when `request.auth.uid == userId` and `resource.data.userId == request.auth.uid`.
2. **Email Verification Gate**: All authenticated writes require `request.auth.token.email_verified == true`.
3. **Master Gate Relational Integrity**: Subcollections under `/users/{userId}/books/{bookId}` (`pages`, `annotations`, `memory`, `messages`) verify parent book existence via `exists()` on create/update.
4. **Immutable Provenance**: `id`, `userId`, `bookId`, and `createdAt` can never be mutated after creation; timestamps must equal `request.time`.
5. **Volumetric Bounds**: Every string has an explicit `.size()` bound and every list has an explicit `.size() <= MAX` bound plus element type verification to prevent Denial of Wallet attacks.
6. **Strict Key Allowlists**: Every `create` enforces `hasAll` + `hasOnly`, and every `update` uses action-based `affectedKeys().hasOnly(...)` preceded by `isValid[Entity](incoming())`.

## 2. The "Dirty Dozen" Payloads (Must Return PERMISSION_DENIED)

1. **Cross-Tenant Read**: User B attempts `get` on `/users/userA/books/book1`.
2. **Cross-Tenant List**: User B attempts `list` on `/users/userA/books`.
3. **Identity Spoofing on Create**: User A writes `/users/userA/books/book1` with `userId: "userB"`.
4. **Shadow Field Injection (Create)**: User A creates a book with an extra undeclared ghost field `isAdmin: true`.
5. **Shadow Field Injection (Update)**: User A updates a book while injecting `role: "superuser"`.
6. **Unverified Email Write**: Authenticated user with `email_verified: false` attempts to create a book.
7. **ID Poisoning**: User A attempts to create a book at `/users/userA/books/bad..id$with!junk`.
8. **Resource Exhaustion (Oversized String)**: User A submits a book with a 10,000-character `title`.
9. **Client Timestamp Forgery**: User A creates a book with a backdated `createdAt` instead of `request.time`.
10. **Immutable Field Mutation**: User A updates a book and alters `createdAt` or `sourceType`.
11. **Orphaned Subcollection Write**: User A creates `/users/userA/books/nonexistent/pages/page1` when parent book does not exist.
12. **Type/Value Poisoning on Update**: User A updates a book's `status` to `"hacked_status"` or sets `currentPage` to `"not-a-number"`.
