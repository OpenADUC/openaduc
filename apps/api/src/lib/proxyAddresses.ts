// SPDX-License-Identifier: BUSL-1.1
// proxyAddresses lists every address mail is delivered to for a recipient,
// each with a type prefix: `SMTP:` (uppercase) is the primary and mirrors
// `mail`, `smtp:` is an alias, and X500, SIP, X400, ... are other address
// types. Entra Connect syncs the attribute to Exchange Online as is.
//
// Operators edit only the aliases. The primary changes with a rename, the
// other address types aren't theirs to touch, and `*.onmicrosoft.com`
// addresses belong to the Microsoft 365 tenant.

import { rawArrayValues } from './rawAttributes.js';

/** The primary (`SMTP:`) address, prefix stripped, or null. */
export function primarySmtpAddress(v: unknown): string | null {
  const primary = rawArrayValues(v).find((entry) => entry.startsWith('SMTP:'));
  return primary ? primary.slice(5) : null;
}

/** The aliases an operator sees and edits, prefix stripped. */
export function emailAliases(v: unknown): string[] {
  return editableAliasEntries(rawArrayValues(v)).map((entry) => entry.slice(5));
}

export function isTenantAddress(address: string): boolean {
  return address.toLowerCase().endsWith('.onmicrosoft.com');
}

export type EmailAliasPlan =
  | {
      ok: true;
      // Whole proxyAddresses values to add and to delete. Deletes name the
      // values exactly as stored, so they match whatever case AD holds.
      add: string[];
      remove: string[];
      // Addresses the account doesn't have yet, which must be free in the
      // directory before writing.
      newAddresses: string[];
    }
  | { ok: false; message: string };

/**
 * The writes that make the account's aliases `desired`, leaving the
 * primary and every other entry alone. Addresses compare
 * case-insensitively, as mail routing does.
 *
 * An account with no primary gets `SMTP:<mail>` alongside its first alias,
 * as Exchange would stamp it: aliases without a primary leave Exchange
 * Online to pick one.
 */
export function planEmailAliases(
  proxyAddresses: string[],
  mail: string | null,
  desired: string[],
): EmailAliasPlan {
  const primary = primarySmtpAddress(proxyAddresses);
  const current = editableAliasEntries(proxyAddresses);
  const currentKeys = new Set(current.map((entry) => entry.slice(5).toLowerCase()));

  const wanted = new Map<string, string>();
  for (const raw of desired) {
    const address = raw.trim();
    if (address) wanted.set(address.toLowerCase(), wanted.get(address.toLowerCase()) ?? address);
  }

  const remove = current.filter((entry) => !wanted.has(entry.slice(5).toLowerCase()));
  const newAddresses = [...wanted].filter(([key]) => !currentKeys.has(key)).map(([, a]) => a);

  for (const address of newAddresses) {
    if (isTenantAddress(address)) {
      return { ok: false, message: `${address}: Microsoft 365 manages onmicrosoft.com addresses` };
    }
    if (primary && address.toLowerCase() === primary.toLowerCase()) {
      return { ok: false, message: `${address} is already the primary address` };
    }
  }

  const add = newAddresses.map((address) => `smtp:${address}`);
  if (add.length > 0 && !primary) {
    if (!mail) {
      return { ok: false, message: 'Give the account an email address before adding aliases' };
    }
    if (wanted.has(mail.toLowerCase())) {
      return { ok: false, message: `${mail} is the account’s email address, not an alias` };
    }
    add.unshift(`SMTP:${mail}`);
  }

  return { ok: true, add, remove, newAddresses };
}

function editableAliasEntries(entries: string[]): string[] {
  return entries.filter((entry) => entry.startsWith('smtp:') && !isTenantAddress(entry.slice(5)));
}
