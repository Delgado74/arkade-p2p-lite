import { generateSecretKey, getPublicKey, type Event } from 'nostr-tools';
import {
  ARBITER_LIST_D,
  ARBITER_LIST_KIND,
  ARBITER_LIST_TAG,
  DEMO_ARBITERS,
  EMBEDDED_ARBITER_LIST,
} from '../src/constants/arbiters';
import {
  buildArbiterListEvent,
  chooseArbiterList,
  embeddedArbiterList,
  loadCachedArbiterList,
  parseArbiterListEvent,
  pickLatestArbiterList,
  resolveArbiterList,
  saveArbiterList,
  type ArbiterMember,
} from '../src/lib/arbiters/list';
import { createTestDatabase } from './sqlite';

const NOW = 1_800_000_000;

function keys() {
  const secret = generateSecretKey();
  return { secret, pubkey: getPublicKey(secret) };
}

const maintainer = keys();
const outsider = keys();

const ANOTHER_MEMBER: ArbiterMember = {
  pubkey: 'aa'.repeat(32),
  arkadePubkey: 'ab'.repeat(32),
  name: 'Nuevo',
};

function members(): ArbiterMember[] {
  return DEMO_ARBITERS.map(member => ({ ...member }));
}

function build(overrides: {
  version?: number;
  updatedAt?: number;
  members?: ArbiterMember[];
  createdAt?: number;
} = {}): Event {
  return buildArbiterListEvent(
    {
      version: overrides.version ?? 2,
      updatedAt: overrides.updatedAt,
      members: overrides.members ?? members(),
    },
    maintainer.secret,
    overrides.createdAt ?? NOW
  );
}

const opts = { maintainerPubkey: maintainer.pubkey, now: NOW };

describe('arbiter list', () => {
  it('builds a signed, addressable event with three unique members', () => {
    const event = build();
    expect(event.kind).toBe(ARBITER_LIST_KIND);
    expect(event.tags).toEqual([
      ['d', ARBITER_LIST_D],
      ['t', ARBITER_LIST_TAG],
      ['n', 'mutinynet'],
    ]);
    const content = JSON.parse(event.content);
    expect(content.version).toBe(2);
    expect(content.members).toHaveLength(3);
    expect(content.members[0]).toMatchObject({
      pubkey: DEMO_ARBITERS[0].pubkey,
      arkadePubkey: DEMO_ARBITERS[0].arkadePubkey,
      name: DEMO_ARBITERS[0].name,
    });
  });

  it('parses its own event when the maintainer matches', () => {
    const parsed = parseArbiterListEvent(build(), opts);
    expect(parsed?.version).toBe(2);
    expect(parsed?.updatedAt).toBe(NOW);
    expect(parsed?.members).toHaveLength(3);
  });

  it('rejects a signer other than the maintainer', () => {
    const event = buildArbiterListEvent(
      { version: 2, members: members() },
      outsider.secret,
      NOW
    );
    expect(parseArbiterListEvent(event, opts)).toBeNull();
  });

  it('rejects a wrong d tag, kind, or network', () => {
    const base = build();
    const swap = (name: string, value: string): Event => ({
      ...base,
      tags: base.tags.map(tag => (tag[0] === name ? [name, value] : tag)),
    });
    expect(parseArbiterListEvent(swap('d', 'other'), opts)).toBeNull();
    expect(parseArbiterListEvent({ ...base, kind: 1 }, opts)).toBeNull();
    expect(parseArbiterListEvent(swap('n', 'bitcoin'), opts)).toBeNull();
  });

  it('rejects a tampered id or content', () => {
    const base = build();
    const tampered: Event = { ...base, id: 'ff'.repeat(32) };
    expect(parseArbiterListEvent(tampered, opts)).toBeNull();
    const content = JSON.parse(base.content);
    const replaced: Event = {
      ...base,
      content: JSON.stringify({ ...content, version: 99 }),
    };
    expect(parseArbiterListEvent(replaced, opts)).toBeNull();
  });

  it('rejects a list with two, four, or duplicated members', () => {
    expect(() => build({ members: members().slice(0, 2) })).toThrow();
    expect(() =>
      build({ members: [...members(), ANOTHER_MEMBER] })
    ).toThrow();
    const duplicated = [...members()];
    duplicated[1] = { ...duplicated[1], pubkey: duplicated[0].pubkey };
    expect(() => build({ members: duplicated })).toThrow();
    const repeatedKey = [...members()];
    repeatedKey[1] = {
      ...repeatedKey[1],
      arkadePubkey: repeatedKey[0].arkadePubkey,
    };
    expect(() => build({ members: repeatedKey })).toThrow();
  });

  it('rejects a future updatedAt and an empty name', () => {
    expect(() => build({ updatedAt: NOW + 3600 })).toThrow();
    const blank = [...members()];
    blank[0] = { ...blank[0], name: '   ' };
    expect(() => build({ members: blank })).toThrow();
  });

  it('picks the highest valid version and ignores invalid events', () => {
    const older = build({ version: 2, createdAt: NOW });
    const newer = build({ version: 3, createdAt: NOW });
    const forged = buildArbiterListEvent(
      { version: 9, members: members() },
      outsider.secret,
      NOW
    );
    const picked = pickLatestArbiterList([older, forged, newer], opts);
    expect(picked?.version).toBe(3);
  });

  it('prefers a newer fetched list and refuses rollbacks', () => {
    const cached = exactly({
      version: 3,
      updatedAt: NOW,
      members: members(),
    });
    const higher = exactly({
      version: 4,
      updatedAt: NOW,
      members: members(),
    });
    const same = exactly({ version: 3, updatedAt: NOW, members: members() });
    const lower = exactly({ version: 2, updatedAt: NOW, members: members() });
    expect(chooseArbiterList(higher, cached)?.source).toBe('network');
    expect(chooseArbiterList(same, cached)?.source).toBe('cache');
    expect(chooseArbiterList(lower, cached)?.source).toBe('cache');
    expect(chooseArbiterList(higher, null)?.source).toBe('network');
    expect(chooseArbiterList(null, cached)?.source).toBe('cache');
  });

  it('ships an embedded fallback that matches the demo panel', () => {
    const embedded = embeddedArbiterList();
    expect(embedded.version).toBe(EMBEDDED_ARBITER_LIST.version);
    expect(embedded.members.map(member => member.arkadePubkey).sort()).toEqual(
      [...DEMO_ARBITERS.map(member => member.arkadePubkey)].sort()
    );
  });

  it('caches the last good list and replaces it on refresh', async () => {
    const { db } = await createTestDatabase();
    const list = parseArbiterListEvent(build({ version: 2 }), opts);
    if (!list) throw new Error('expected a valid list');
    await saveArbiterList(db, list, maintainer.pubkey);
    expect(await loadCachedArbiterList(db)).toMatchObject({
      version: 2,
      members: list.members,
    });

    const newer = parseArbiterListEvent(build({ version: 5 }), opts);
    if (!newer) throw new Error('expected a valid list');
    await saveArbiterList(db, newer, maintainer.pubkey);
    expect((await loadCachedArbiterList(db))?.version).toBe(5);
  });

  it('resolves from network, cache, or embedded without throwing', async () => {
    const { db } = await createTestDatabase();

    const remote = await resolveArbiterList(
      db,
      async () => [build({ version: 2 })],
      opts
    );
    expect(remote.source).toBe('network');
    expect(remote.list.version).toBe(2);

    const cached = await resolveArbiterList(
      db,
      async () => {
        throw new Error('offline');
      },
      opts
    );
    expect(cached.source).toBe('cache');
    expect(cached.list.version).toBe(2);

    const empty = await createTestDatabase();
    const fallback = await resolveArbiterList(
      empty.db,
      async () => [],
      opts
    );
    expect(fallback.source).toBe('embedded');
    expect(fallback.list.version).toBe(EMBEDDED_ARBITER_LIST.version);
  });
});

/** Copia estructural para que TypeScript acepte tuplas de solo lectura. */
function exactly(list: {
  version: number;
  updatedAt: number;
  members: readonly ArbiterMember[];
}): { version: number; updatedAt: number; members: [ArbiterMember, ArbiterMember, ArbiterMember] } {
  return {
    version: list.version,
    updatedAt: list.updatedAt,
    members: [list.members[0], list.members[1], list.members[2]],
  };
}
