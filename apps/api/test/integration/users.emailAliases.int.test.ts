// SPDX-License-Identifier: BUSL-1.1
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import {
  configureDirectory,
  readDirectoryUser,
  reseedDirectory,
  setUserAttribute,
  startApi,
  type TestApi,
  type TestClient,
} from './harness.js';

const SAMS = ['alice.anders', 'bob.baker', 'erin.evans'];
const values = (v: unknown): string[] => (Array.isArray(v) ? v : v ? [v] : []).map(String);
const proxies = async (sam: string): Promise<string[]> =>
  values((await readDirectoryUser(sam, ['proxyAddresses']))?.proxyAddresses).sort();

describe('editing a user’s email aliases', () => {
  let api: TestApi;
  let operator: TestClient;
  const ids: Record<string, string> = {};
  const original: Record<string, { mail: string[]; proxyAddresses: string[] }> = {};

  beforeAll(async () => {
    reseedDirectory();
    api = await startApi();
    await configureDirectory(api);
    operator = api.client();
    await operator.signIn(api, 'oa.operator');
    await operator.stepUp();
    for (const sam of SAMS) {
      const search = await operator.get(`/api/users?q=${sam}`);
      ids[sam] = search.json<{ rows: { id: string }[] }>().rows[0]!.id;
      const entry = await readDirectoryUser(sam, ['mail', 'proxyAddresses']);
      original[sam] = { mail: values(entry?.mail), proxyAddresses: values(entry?.proxyAddresses) };
    }
  });

  afterAll(async () => {
    // Other files rely on the fixtures' addresses.
    for (const sam of SAMS) {
      await setUserAttribute(sam, 'proxyAddresses', original[sam]!.proxyAddresses);
      await setUserAttribute(sam, 'mail', original[sam]!.mail);
    }
    await api?.close();
  });

  it('adds and removes aliases, leaving the primary and other address types alone', async () => {
    await setUserAttribute('alice.anders', 'proxyAddresses', [
      'SMTP:alice@openaduc.test',
      'smtp:a.anders@openaduc.test',
      'X500:/o=OpenADUC/cn=alice',
    ]);

    const added = await operator.patch(`/api/users/${ids['alice.anders']}`, {
      patch: { emailAliases: ['a.anders@openaduc.test', 'aa@openaduc.test'] },
    });
    expect(added.statusCode, added.body).toBe(200);
    expect(await proxies('alice.anders')).toEqual(
      [
        'SMTP:alice@openaduc.test',
        'smtp:a.anders@openaduc.test',
        'smtp:aa@openaduc.test',
        'X500:/o=OpenADUC/cn=alice',
      ].sort(),
    );
    const detail = await operator.get(`/api/users/${ids['alice.anders']}`);
    expect(detail.json<{ user: { emailAliases: string[] } }>().user.emailAliases.sort()).toEqual([
      'a.anders@openaduc.test',
      'aa@openaduc.test',
    ]);

    const cleared = await operator.patch(`/api/users/${ids['alice.anders']}`, {
      patch: { emailAliases: null },
    });
    expect(cleared.statusCode, cleared.body).toBe(200);
    expect(await proxies('alice.anders')).toEqual(
      ['SMTP:alice@openaduc.test', 'X500:/o=OpenADUC/cn=alice'].sort(),
    );

    const [event] = await api.app.db
      .selectFrom('audit_events')
      .select(['result', 'before_json', 'after_json', 'metadata_json'])
      .where('action', '=', 'user.update')
      .where('target_id', '=', ids['alice.anders']!)
      .orderBy('id', 'desc')
      .limit(1)
      .execute();
    expect(event).toMatchObject({
      result: 'success',
      before_json: { emailAliases: ['a.anders@openaduc.test', 'aa@openaduc.test'] },
      after_json: { emailAliases: [] },
      metadata_json: { fields: ['emailAliases'] },
    });
  });

  it('refuses an address another account already receives mail at', async () => {
    await setUserAttribute('bob.baker', 'proxyAddresses', [
      'SMTP:bob@openaduc.test',
      'smtp:team@openaduc.test',
    ]);

    const res = await operator.patch(`/api/users/${ids['alice.anders']}`, {
      patch: { emailAliases: ['team@openaduc.test'] },
    });
    expect(res.statusCode).toBe(409);
    expect(res.json<{ error: { message: string } }>().error.message).toContain(
      'team@openaduc.test',
    );
    expect(await proxies('alice.anders')).not.toContain('smtp:team@openaduc.test');
  });

  it('refuses the account’s own primary address as an alias', async () => {
    const res = await operator.patch(`/api/users/${ids['alice.anders']}`, {
      patch: { emailAliases: ['Alice@openaduc.test'] },
    });
    expect(res.statusCode).toBe(422);
  });

  it('stamps the email address as primary on an account with no proxyAddresses', async () => {
    await setUserAttribute('erin.evans', 'proxyAddresses', []);
    await setUserAttribute('erin.evans', 'mail', ['erin@openaduc.test']);

    const res = await operator.patch(`/api/users/${ids['erin.evans']}`, {
      patch: { emailAliases: ['e.evans@openaduc.test'] },
    });
    expect(res.statusCode, res.body).toBe(200);
    expect(await proxies('erin.evans')).toEqual([
      'SMTP:erin@openaduc.test',
      'smtp:e.evans@openaduc.test',
    ]);
  });
});
