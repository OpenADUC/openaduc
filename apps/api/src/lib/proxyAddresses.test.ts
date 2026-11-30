// SPDX-License-Identifier: BUSL-1.1
import { describe, expect, it } from 'vitest';
import { emailAliases, planEmailAliases, primarySmtpAddress } from './proxyAddresses.js';

const current = [
  'SMTP:dave@corp.example',
  'smtp:d.diaz@corp.example',
  'smtp:dave@tenant.onmicrosoft.com',
  'X500:/o=corp/ou=x/cn=dave',
  'SIP:dave@corp.example',
];

describe('reading proxyAddresses', () => {
  it('shows only the aliases an operator can edit', () => {
    expect(primarySmtpAddress(current)).toBe('dave@corp.example');
    expect(emailAliases(current)).toEqual(['d.diaz@corp.example']);
  });
});

describe('planning an alias edit', () => {
  it('adds a new alias without touching any other entry', () => {
    const plan = planEmailAliases(current, 'dave@corp.example', [
      'd.diaz@corp.example',
      'dd@corp.example',
    ]);
    expect(plan).toEqual({
      ok: true,
      add: ['smtp:dd@corp.example'],
      remove: [],
      newAddresses: ['dd@corp.example'],
    });
  });

  it('removes an alias by the value as stored', () => {
    const plan = planEmailAliases(current, null, []);
    expect(plan).toEqual({
      ok: true,
      add: [],
      remove: ['smtp:d.diaz@corp.example'],
      newAddresses: [],
    });
  });

  it('treats a change of case as no change', () => {
    const plan = planEmailAliases(current, null, ['D.Diaz@Corp.Example']);
    expect(plan).toMatchObject({ ok: true, add: [], remove: [] });
  });

  it('adds an address listed twice once', () => {
    const plan = planEmailAliases(current, null, [
      'd.diaz@corp.example',
      'new@corp.example',
      'NEW@corp.example',
    ]);
    expect(plan).toMatchObject({ ok: true, add: ['smtp:new@corp.example'] });
  });

  it('refuses the primary address as an alias', () => {
    const plan = planEmailAliases(current, null, ['DAVE@corp.example']);
    expect(plan).toEqual({
      ok: false,
      message: 'DAVE@corp.example is already the primary address',
    });
  });

  it('refuses a tenant address', () => {
    const plan = planEmailAliases(current, null, ['x@other.onmicrosoft.com']);
    expect(plan).toMatchObject({ ok: false });
  });

  it('stamps the email address as primary on an account with no proxyAddresses', () => {
    const plan = planEmailAliases([], 'erin@corp.example', ['e.evans@corp.example']);
    expect(plan).toEqual({
      ok: true,
      add: ['SMTP:erin@corp.example', 'smtp:e.evans@corp.example'],
      remove: [],
      newAddresses: ['e.evans@corp.example'],
    });
  });

  it('refuses aliases on an account with no primary and no email address', () => {
    expect(planEmailAliases([], null, ['e@corp.example'])).toMatchObject({ ok: false });
  });

  it('refuses the email address as an alias when it would become the primary', () => {
    expect(planEmailAliases([], 'erin@corp.example', ['Erin@corp.example'])).toMatchObject({
      ok: false,
    });
  });
});
