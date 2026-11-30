// SPDX-License-Identifier: BUSL-1.1
import { z } from 'zod';
import { listFreshnessSchema } from './freshness.js';
import { recycleBinStatusSchema } from './deletedUser.js';

// `z.coerce.boolean()` calls JS `Boolean(v)` which returns true for any
// non-empty string — so `?enabled=false` would coerce to `true` and silently
// flip a filter into the opposite of what the operator selected. This helper
// parses common truthy/falsy strings explicitly and rejects garbage.
const queryBoolean = z.union([z.boolean(), z.string()]).transform((v, ctx) => {
  if (typeof v === 'boolean') return v;
  const lower = v.trim().toLowerCase();
  if (lower === 'true' || lower === '1') return true;
  if (lower === 'false' || lower === '0') return false;
  ctx.addIssue({ code: z.ZodIssueCode.custom, message: 'expected a boolean' });
  return z.NEVER;
});

export const userSummarySchema = z.object({
  id: z.string(),
  samAccountName: z.string(),
  userPrincipalName: z.string().nullable(),
  displayName: z.string().nullable(),
  email: z.string().nullable(),
  department: z.string().nullable(),
  title: z.string().nullable(),
  enabled: z.boolean(),
  locked: z.boolean(),
  passwordNeverExpires: z.boolean(),
  passwordExpiresAt: z.string().nullable(),
  // Must change password at next logon (pwdLastSet = 0).
  passwordMustChange: z.boolean(),
  accountExpiresAt: z.string().nullable(),
  lastLogonAt: z.string().nullable(),
  // AD's `whenChanged` — the most recent attribute modification on the
  // account. Useful as a "last touched" hint, including a rough proxy for
  // when a disabled account was disabled (with the caveat that any later
  // change resets it).
  modifiedAtSource: z.string().nullable(),
  // True when an Entra-cached photo exists for this user (cache row
  // present, absent flag false). Lets the SPA decide whether to render
  // <img> at all — without this, every avatar in a 50-row table would
  // fire a 404 photo request when no photos are cached. Always present;
  // false when no Entra integration is configured for the directory.
  hasPhoto: z.boolean(),
});
export type UserSummary = z.infer<typeof userSummarySchema>;

export const userDetailSchema = userSummarySchema.extend({
  givenName: z.string().nullable(),
  surname: z.string().nullable(),
  phone: z.string().nullable(),
  mobile: z.string().nullable(),
  managerDn: z.string().nullable(),
  // Manager DN resolved against user_cache_records. `id` is null when the
  // referenced manager is not in the cache; render the DN, no link. The
  // entire field is null when the user has no manager set in AD.
  manager: z
    .object({
      id: z.string().nullable(),
      distinguishedName: z.string(),
      displayName: z.string().nullable(),
    })
    .nullable(),
  distinguishedName: z.string(),
  passwordLastSetAt: z.string().nullable(),
  // AD `badPasswordTime` — timestamp of the last failed sign-in attempt.
  // Surfaced on the detail view; not cached, so it's only available when
  // the live refresh runs.
  lastBadPasswordAt: z.string().nullable(),
  // True when AD's `adminCount` is 1 — i.e. SDProp has stamped this
  // account because it's currently or was previously a member of a
  // protected group (Domain Admins, Enterprise Admins, etc.). AD does NOT
  // clear adminCount when the user is removed from the group, so this is
  // a "handle with care" signal rather than ground truth — the UI tooltip
  // calls that out.
  isPrivileged: z.boolean(),
  // FILETIME of `lockoutTime` converted to ISO. Non-null when AD has an
  // active lockout stamp on the account. Note: AD does not always clear
  // lockoutTime when the lockout duration auto-expires, so a non-null value
  // here can co-exist with `locked=false` (we treat the successful bind as
  // the authoritative liveness signal).
  lockedAt: z.string().nullable(),
  // Computed = lockedAt + the lockout duration that applies: the user's
  // fine-grained password policy (PSO) if one does, else the domain's. Null
  // when the account is not locked, when that policy keeps lockouts until
  // someone unlocks the account (`lockedUntilUnlocked`), or when it couldn't
  // be read (a PSO usually can't be without Domain Admin rights).
  autoUnlockAt: z.string().nullable(),
  // Locked, and the policy that applies has no lockout duration (0, or AD's
  // "never"), so the lockout lasts until someone unlocks the account.
  lockedUntilUnlocked: z.boolean(),
  // AD `badPwdCount`: failed sign-ins since the last good one. Each DC keeps
  // its own count (it isn't replicated), so this is the answering DC's.
  badPasswordCount: z.number().int().nullable(),
  // Additional typed AD attributes promoted into the Identity grid. All
  // sourced from rawAttributes at the route layer; we don't cache them as
  // separate columns because the detail view always live-refreshes first.
  employeeID: z.string().nullable(),
  employeeNumber: z.string().nullable(),
  ipPhone: z.string().nullable(),
  homePhone: z.string().nullable(),
  // homePostalAddress is technically a multi-valued LDAP type, but in
  // practice every AD setup we've seen stores a single multi-line string
  // (newline-separated). Treat as scalar; the UI uses a textarea for it.
  homePostalAddress: z.string().nullable(),
  // The work address's street lines, which ADUC's Address tab edits as
  // "Street"; one multi-line string, like homePostalAddress.
  streetAddress: z.string().nullable(),
  description: z.string().nullable(),
  company: z.string().nullable(),
  // AD address attributes use single-letter names: c=country code,
  // co=country name, l=locality/city, st=state/province.
  c: z.string().nullable(),
  co: z.string().nullable(),
  l: z.string().nullable(),
  st: z.string().nullable(),
  postalCode: z.string().nullable(),
  // Attributes the property pages show by name. Typed fields, so readers
  // without view:raw_attributes still get them.
  cn: z.string().nullable(),
  physicalDeliveryOfficeName: z.string().nullable(),
  postOfficeBox: z.string().nullable(),
  profilePath: z.string().nullable(),
  scriptPath: z.string().nullable(),
  homeDirectory: z.string().nullable(),
  pager: z.string().nullable(),
  facsimileTelephoneNumber: z.string().nullable(),
  info: z.string().nullable(),
  // The `SMTP:` (primary) entry of proxyAddresses, prefix stripped; null
  // when the account has no proxyAddresses.
  primarySmtpAddress: z.string().nullable(),
  // Multi-valued AD attributes; empty array if absent on the entry.
  otherMailbox: z.array(z.string()),
  otherHomePhone: z.array(z.string()),
  otherMobile: z.array(z.string()),
  // The `smtp:` (alias) entries of proxyAddresses, prefix stripped, less
  // the tenant's *.onmicrosoft.com addresses. Edited through the patch.
  emailAliases: z.array(z.string()),
  // directReports DNs resolved against user_cache_records. Entries with a
  // null id (and null enabled) are users not currently in the cache —
  // render the DN, no link.
  directReports: z.array(
    z.object({
      id: z.string().nullable(),
      distinguishedName: z.string(),
      displayName: z.string().nullable(),
      enabled: z.boolean().nullable(),
    }),
  ),
  groupMemberships: z.array(
    z.object({
      id: z.string(),
      name: z.string(),
      distinguishedName: z.string(),
      direct: z.boolean(),
    }),
  ),
  freshness: z.object({
    cachedAt: z.string().nullable(),
    liveRefreshedAt: z.string().nullable(),
    isStale: z.boolean(),
  }),
  // Microsoft Entra (Graph) enrichment, populated only when an Entra
  // integration is configured for the directory. Null when the
  // integration is disabled or the runner hasn't yet pulled this user.
  // Photo presence lives on `hasPhoto` at the top level (inherited from
  // userSummarySchema) so search-list avatars can use it too.
  entra: z
    .object({
      lastSignInAt: z.string().nullable(),
      lastNonInteractiveSignInAt: z.string().nullable(),
      // Reflects the most recent signInActivity fetch outcome. 'p1_required'
      // tells the UI to show "requires Entra ID P1" copy instead of a
      // generic missing field.
      lastStatus: z.enum(['success', 'p1_required', 'forbidden', 'not_found']).nullable(),
      /**
       * MFA registration details from
       * /reports/authenticationMethods/userRegistrationDetails. All
       * fields are nullable because the report runner may not have
       * visited this user yet (or the tenant denied the report
       * endpoint).
       */
      mfa: z
        .object({
          isRegistered: z.boolean().nullable(),
          isCapable: z.boolean().nullable(),
          isPasswordlessCapable: z.boolean().nullable(),
          /** e.g. ['mobilePhone', 'microsoftAuthenticatorPush', 'fido2']. */
          methods: z.array(z.string()),
          /** Default MFA method; null when the user has none registered. */
          defaultMethod: z.string().nullable(),
          /** ISO timestamp of the last successful MFA report fetch. */
          fetchedAt: z.string().nullable(),
          /** 'success' | 'forbidden' | 'not_found' | 'p1_required'. */
          status: z.enum(['success', 'p1_required', 'forbidden', 'not_found']).nullable(),
        })
        .nullable(),
      /** The integration's Temporary Access Pass feature is on, so Issue TAP is offered. */
      temporaryAccessPass: z.boolean(),
      /** The integration's licenses feature is on, so the page shows the user's licenses. */
      licenses: z.boolean(),
    })
    .nullable(),
  // Every populated LDAP attribute on the user entry, with binary blobs
  // (objectGUID, photos, etc.) and secrets stripped at the provider layer.
  // Each value is a string or string[] in practice, but the schema is loose
  // because AD doesn't constrain the set we'll see across customer
  // directories. Null for callers without view:raw_attributes.
  rawAttributes: z.record(z.string(), z.unknown()).nullable(),
});
export type UserDetail = z.infer<typeof userDetailSchema>;

export const userSearchQuerySchema = z.object({
  q: z.string().max(256).optional(),
  enabled: queryBoolean.optional(),
  locked: queryBoolean.optional(),
  // Filter to accounts where DONT_EXPIRE_PASSWORD is set (true) or unset (false).
  passwordNeverExpires: queryBoolean.optional(),
  // Filter to accounts whose password expires within N days from now. The
  // route resolves the rotation horizon from the AD domain `maxPwdAge` at
  // request time.
  passwordExpiringInDays: z.coerce.number().int().min(0).max(3650).optional(),
  // Filter to accounts whose lastLogonAt is older than N days (or never).
  staleSinceDays: z.coerce.number().int().min(0).max(3650).optional(),
  // "Show me everyone with a problem right now": locked OR disabled OR
  // pwd-expired OR pwd-expiring within `issuesWithinDays`. Used by the
  // dashboard "Accounts needing attention" card. Default 14d.
  issues: queryBoolean.optional(),
  issuesWithinDays: z.coerce.number().int().min(0).max(365).optional(),
  // Filter to accounts whose distinguishedName lives under this OU. When
  // includeSubOus=true (default) any descendant OU matches.
  ou: z.string().max(512).optional(),
  includeSubOus: queryBoolean.optional(),
  // Filter to direct members of this group (objectGUID). Multiple instances
  // of the param mean "AND" — must be in every listed group.
  inGroupId: z
    .union([z.guid(), z.array(z.guid())])
    .optional()
    .transform((v) => (v === undefined ? undefined : Array.isArray(v) ? v : [v])),
  // Case-insensitive department match. Exact equality, not substring — the
  // typical use is "show me Engineering" and substring matches make the OR
  // surprising.
  department: z.string().max(256).optional(),
  // Filter by manager (objectGUID of the manager user). The cache stores
  // manager_dn but the route resolves the GUID → DN before querying.
  managerId: z.guid().optional(),
  page: z.coerce.number().int().min(1).default(1),
  // Cap raised to 50_000 so the web client can load the full dataset in
  // one request and filter/sort entirely in the browser. Mirrors the
  // CSV export cap on the same endpoint.
  pageSize: z.coerce.number().int().min(1).max(50_000).default(50),
  sort: z
    .enum([
      'displayName',
      'samAccountName',
      'userPrincipalName',
      'email',
      'department',
      'title',
      'lastLogonAt',
      'passwordExpiresAt',
      'accountExpiresAt',
      'modifiedAtSource',
      // `status` orders by a derived priority: disabled → locked →
      // pwd-expired → account expired → must change → pwd-expiring →
      // active, as the SPA ranks them. The route translates it into a CASE
      // expression; ASC = most-attention-needed first.
      'status',
    ])
    .default('displayName'),
  sortDir: z.enum(['asc', 'desc']).default('asc'),
});
export type UserSearchQuery = z.infer<typeof userSearchQuerySchema>;

export const userSearchResponseSchema = z.object({
  rows: z.array(userSummarySchema),
  total: z.number().int(),
  page: z.number().int(),
  pageSize: z.number().int(),
  freshness: listFreshnessSchema,
});
export type UserSearchResponse = z.infer<typeof userSearchResponseSchema>;

// All write request bodies dropped their `password` field once the server
// started caching the step-up bind password in process memory keyed by
// elevated_session_id (see apps/api/src/services/credentialCache.ts). The
// step-up flow gates every write; the cached password is what binds to AD
// per request. Clients only need to send the change details now.

export const unlockUserRequestSchema = z.object({}).strict();
export type UnlockUserRequest = z.infer<typeof unlockUserRequestSchema>;

export const confirmPasswordSchema = z.object({}).strict();

// The API's floor for a new password, whatever the domain's policy allows.
export const RESET_PASSWORD_MIN_LENGTH = 8;

export const resetPasswordRequestSchema = z.object({
  newPassword: z.string().min(RESET_PASSWORD_MIN_LENGTH).max(1024),
  forceChangeAtNextLogin: z.boolean().default(true),
  // Also clear a lockout, in the same directory modify as the password.
  unlock: z.boolean().default(false),
});
export type ResetPasswordRequest = z.infer<typeof resetPasswordRequestSchema>;

// When the account stops working (AD `accountExpires`), or null for never.
// A date already past expires the account at once, as ADUC allows.
export const accountExpiryRequestSchema = z
  .object({
    expiresAt: z.iso
      .datetime({ offset: true })
      // FILETIME counts from 1601.
      .refine((v) => Date.parse(v) > Date.UTC(1601, 0, 1), { message: 'must be after 1601' })
      .nullable(),
  })
  .strict();
export type AccountExpiryRequest = z.infer<typeof accountExpiryRequestSchema>;

export const groupMembershipChangeSchema = z.object({
  groupId: z.guid(),
});
export type GroupMembershipChangeRequest = z.infer<typeof groupMembershipChangeSchema>;

// User attribute patch — keys match the camelCase fields on UserDetail.
// Each field is optional; null clears the attribute; a non-empty string
// replaces it. The route validates max length per field.
const editableStringField = z.string().max(256).nullable();
// Multi-valued attributes (otherMailbox, otherHomePhone, otherMobile).
//   null / undefined  → not in patch / delete the attribute
//   []                → also a delete (no values)
//   [a, b, …]         → replace all values
const editableArrayField = z.array(z.string().max(256)).max(50).nullable();
// The account's whole list of email aliases, as UserDetail.emailAliases
// shows it. The server turns it into adds and deletes of `smtp:` entries in
// proxyAddresses; the primary and other address types are left alone.
const emailAliasesField = z
  .array(
    z
      .string()
      .trim()
      .email({ message: 'Not an email address' })
      .max(256)
      .refine((v) => !v.toLowerCase().endsWith('.onmicrosoft.com'), {
        message: 'Microsoft 365 manages onmicrosoft.com addresses',
      }),
  )
  .max(100)
  .nullable();
// `.strict()` here is the writable-attribute allow-list. Reserved attributes
// like `memberOf`, `userAccountControl`, `objectSid`, `objectGUID`, and
// `nTSecurityDescriptor` are deliberately absent and `.strict()` rejects them
// loudly rather than silently dropping them. Membership and UAC flags have
// dedicated endpoints with their own validation.
export const userUpdateRequestSchema = z.object({
  patch: z
    .object({
      displayName: editableStringField.optional(),
      givenName: editableStringField.optional(),
      surname: editableStringField.optional(),
      email: z
        .string()
        .email()
        .nullable()
        .optional()
        .or(z.literal('').transform(() => null)),
      phone: editableStringField.optional(),
      mobile: editableStringField.optional(),
      title: editableStringField.optional(),
      department: editableStringField.optional(),
      employeeID: editableStringField.optional(),
      employeeNumber: editableStringField.optional(),
      ipPhone: editableStringField.optional(),
      homePhone: editableStringField.optional(),
      // homePostalAddress, streetAddress and description are multi-line
      // freeform fields; bump the limit so paragraph-style values don't get
      // rejected.
      homePostalAddress: z.string().max(1024).nullable().optional(),
      streetAddress: z.string().max(1024).nullable().optional(),
      description: z.string().max(1024).nullable().optional(),
      company: editableStringField.optional(),
      c: z.string().max(8).nullable().optional(),
      co: editableStringField.optional(),
      l: editableStringField.optional(),
      st: editableStringField.optional(),
      postalCode: editableStringField.optional(),
      otherMailbox: editableArrayField.optional(),
      otherHomePhone: editableArrayField.optional(),
      otherMobile: editableArrayField.optional(),
      emailAliases: emailAliasesField.optional(),
    })
    .strict()
    .refine((p) => Object.keys(p).length > 0, { message: 'patch must contain at least one field' }),
});
export type UserUpdateRequest = z.infer<typeof userUpdateRequestSchema>;

// ---- Rename ------------------------------------------------------------
//
// A rename touches the identity attributes the general attribute PATCH
// deliberately leaves out: the RDN (cn, which AD mirrors into `name`),
// sAMAccountName, userPrincipalName, and the primary SMTP address. They get
// their own endpoint and capability because they change how the person
// signs in and where mail is delivered, and because cn needs a modifyDN
// rather than a modify.

// AD's rules for a pre-Windows 2000 name: none of
// " / \ [ ] : ; | = , + * ? < > @, not only dots and spaces, and no
// trailing dot. A user's logon name is at most 20 characters; a group's
// may be longer.
const SAM_FORBIDDEN = /["/\\[\]:;|=,+*?<>@]/;
// eslint-disable-next-line no-control-regex -- matching them is the point
export const CONTROL_CHARS = /[\u0000-\u001f\u007f]/;
export function samAccountNameSchemaOf(maxLength: number) {
  return z
    .string()
    .trim()
    .min(1)
    .max(maxLength)
    .refine((v) => !SAM_FORBIDDEN.test(v), {
      message: 'cannot contain " / \\ [ ] : ; | = , + * ? < > @',
    })
    .refine((v) => !CONTROL_CHARS.test(v), { message: 'cannot contain control characters' })
    .refine((v) => !/^[. ]+$/.test(v), { message: 'cannot be only dots and spaces' })
    .refine((v) => !v.endsWith('.'), { message: 'cannot end with a dot' });
}
export const samAccountNameSchema = samAccountNameSchemaOf(20);

export const userPrincipalNameSchema = z
  .string()
  .trim()
  .max(256)
  .regex(/^[^\s@]+@[^\s@]+$/, { message: 'must look like name@suffix' });

export const userRenameRequestSchema = z
  .object({
    givenName: z.string().trim().max(64).nullable().optional(),
    surname: z.string().trim().max(64).nullable().optional(),
    displayName: z.string().trim().min(1).max(256).optional(),
    // The RDN value. AD caps cn at 64 characters.
    cn: z.string().trim().min(1).max(64).optional(),
    samAccountName: samAccountNameSchema.optional(),
    userPrincipalName: userPrincipalNameSchema.optional(),
    email: z.string().trim().email().max(256).nullable().optional(),
    // Only consulted when `email` changes on an account that already has
    // proxyAddresses: the new address becomes the primary SMTP and the old
    // primary is demoted to an alias (true) or dropped (false). Accounts
    // without proxyAddresses only get `mail` updated.
    keepOldEmailAsAlias: z.boolean().default(true),
  })
  .strict()
  .refine((r) => Object.keys(r).some((k) => k !== 'keepOldEmailAsAlias'), {
    message: 'rename must change at least one field',
  });
export type UserRenameRequest = z.input<typeof userRenameRequestSchema>;

// ---- Delete ------------------------------------------------------------
//
// Only disabled accounts can be deleted, and never AD's own accounts. The
// server re-checks both against the live entry immediately before the
// delete, so a stale list in the browser can't delete someone who was
// re-enabled in the meantime.

export const userDeleteRequestSchema = z
  .object({
    // Must match the account's current sAMAccountName (case-insensitive).
    // Makes every delete name its target explicitly, so a wrong id in the
    // URL fails instead of deleting the wrong person.
    confirmSamAccountName: z.string().min(1).max(256),
    // Required to delete an account that contains other objects (e.g.
    // Exchange ActiveSync devices): those go with it in a tree delete.
    allowTreeDelete: z.boolean().optional(),
  })
  .strict();
export type UserDeleteRequest = z.infer<typeof userDeleteRequestSchema>;

export const userDeleteBlockReasonSchema = z.enum([
  // Still enabled — disable first.
  'enabled',
  // isCriticalSystemObject=TRUE (Guest, krbtgt, DefaultAccount, ...).
  'critical_system_object',
  // Well-known RID below 1000 — the accounts AD creates for itself.
  'builtin_account',
  // Not in the cache (deleted elsewhere, or the id is wrong).
  'not_found',
]);
export type UserDeleteBlockReason = z.infer<typeof userDeleteBlockReasonSchema>;

export const userDeletePreflightRequestSchema = z
  .object({ ids: z.array(z.guid()).min(1).max(1000) })
  .strict();
export type UserDeletePreflightRequest = z.infer<typeof userDeletePreflightRequestSchema>;

export const userDeletePreflightResponseSchema = z.object({
  // Null when the operator's bind can't read the Optional Features
  // container; the UI then says restore may not be possible.
  recycleBin: recycleBinStatusSchema.nullable(),
  users: z.array(
    z.object({
      id: z.string(),
      samAccountName: z.string().nullable(),
      displayName: z.string().nullable(),
      distinguishedName: z.string().nullable(),
      enabled: z.boolean().nullable(),
      // adminCount=1. Deletable, but the dialog flags it.
      privileged: z.boolean(),
      // Objects inside the account, deleted with it. Null = couldn't tell.
      childObjects: z.number().int().nullable(),
      blockedReason: userDeleteBlockReasonSchema.nullable(),
    }),
  ),
});
export type UserDeletePreflightResponse = z.infer<typeof userDeletePreflightResponseSchema>;

// ---- Match a pasted list ------------------------------------------------
//
// Each entry (an email, logon name, UPN or display name) is matched against
// the cached users. Duplicate entries come back once.
export const MAX_USER_MATCH_ENTRIES = 1000;

export const userMatchRequestSchema = z
  .object({
    entries: z.array(z.string().max(512)).min(1).max(MAX_USER_MATCH_ENTRIES),
  })
  .strict();
export type UserMatchRequest = z.infer<typeof userMatchRequestSchema>;

export const userMatchCandidateSchema = z.object({
  id: z.string(),
  samAccountName: z.string(),
  userPrincipalName: z.string().nullable(),
  displayName: z.string().nullable(),
  email: z.string().nullable(),
  department: z.string().nullable(),
  title: z.string().nullable(),
  enabled: z.boolean(),
  distinguishedName: z.string(),
});
export type UserMatchCandidate = z.infer<typeof userMatchCandidateSchema>;

export const userMatchResultSchema = z.discriminatedUnion('status', [
  z.object({ entry: z.string(), status: z.literal('matched'), user: userMatchCandidateSchema }),
  z.object({
    entry: z.string(),
    status: z.literal('ambiguous'),
    candidates: z.array(userMatchCandidateSchema),
  }),
  z.object({ entry: z.string(), status: z.literal('unmatched') }),
]);
export type UserMatchResult = z.infer<typeof userMatchResultSchema>;

export const userMatchResponseSchema = z.object({ results: z.array(userMatchResultSchema) });
export type UserMatchResponse = z.infer<typeof userMatchResponseSchema>;

// ---- Directory policy --------------------------------------------------
//
// Domain-wide security policy read from the AD root object. Surfaced in
// Settings and used to compute auto-unlock timestamps in the user detail.
// All values are nullable: AD may not publish them to a non-privileged
// reader, in which case we still want to return the rest of the directory
// info rather than failing.
export const directoryPolicySchema = z.object({
  // `lockoutDuration` in minutes. 0 = manual unlock only. Null = unknown.
  lockoutDurationMinutes: z.number().int().nullable(),
  // `lockoutThreshold` — bad-password attempts before AD locks the account.
  // 0 = lockout disabled. Null = unknown.
  lockoutThreshold: z.number().int().nullable(),
  // `lockoutObservationWindow` in minutes — the rolling window over which
  // bad-password counts accumulate before resetting.
  lockoutObservationMinutes: z.number().int().nullable(),
  // `maxPwdAge` in days. 0 = passwords never expire by domain policy. Null
  // = unknown. This is the authoritative source the API uses to compute
  // each user's `passwordExpiresAt`. Fine-grained password policies (PSOs)
  // can override this per user/group; PSO resolution is not implemented
  // yet, so PSO-covered users will reflect the domain default here.
  maxPwdAgeDays: z.number().int().nullable(),
  // `minPwdLength` — minimum password length enforced by the domain.
  minPwdLength: z.number().int().nullable(),
  // `pwdHistoryLength` — how many past passwords AD remembers.
  pwdHistoryLength: z.number().int().nullable(),
  // Whether passwords must meet AD's complexity rules (`pwdProperties`).
  complexityRequired: z.boolean().nullable(),
  // ISO timestamp of when this policy was last fetched from AD.
  fetchedAt: z.string(),
});
export type DirectoryPolicy = z.infer<typeof directoryPolicySchema>;
