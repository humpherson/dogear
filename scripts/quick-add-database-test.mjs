import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { createClient } from '@supabase/supabase-js';
const local = JSON.parse(
  execFileSync('npx', ['supabase', 'status', '-o', 'json'], {
    encoding: 'utf8',
  }),
);
assert.match(local.API_URL, /^http:\/\/(localhost|127\.0\.0\.1):/);
const options = { auth: { persistSession: false } };
const admin = createClient(local.API_URL, local.SERVICE_ROLE_KEY, options);
const anon = createClient(local.API_URL, local.ANON_KEY, options);
const users = [],
  sources = [];
let checks = 0;
function check(value, label) {
  assert.ok(value, label);
  checks++;
  console.log(`PASS ${label}`);
}
async function rpc(client, name, args = {}) {
  const result = await client.rpc(name, args);
  assert.ifError(result.error);
  return result.data;
}
async function account() {
  const email = `quick-${randomUUID()}@example.test`,
    password = 'Quick-add-test-123';
  const { data, error } = await admin.auth.admin.createUser({
    email,
    password,
    email_confirm: true,
  });
  assert.ifError(error);
  users.push(data.user.id);
  const client = createClient(local.API_URL, local.ANON_KEY, options);
  assert.ifError(
    (await client.auth.signInWithPassword({ email, password })).error,
  );
  return { client, id: data.user.id };
}
try {
  const a = await account(),
    b = await account();
  check(
    (await rpc(a.client, 'get_library_entries')).length === 0,
    'Quick add does not provision an empty destination before use',
  );
  check(
    !!(await a.client.rpc('save_quick_item', { item: { text: '' } })).error,
    'invalid quick save fails',
  );
  check(
    (await rpc(a.client, 'get_library_entries')).length === 0,
    'invalid quick save creates no parent',
  );
  const unsorted = await rpc(a.client, 'add_library_collection', {
    collection_name: 'Unsorted',
    appearance: { icon: 'star' },
  });
  check(
    unsorted.item_counts.total === 0 && !unsorted.is_quick_add,
    'explicit collection creation needs no saved item',
  );
  const saves = await Promise.all(
    Array.from({ length: 4 }, (_, i) =>
      rpc(a.client, 'save_quick_item', { item: { text: `Quick line ${i}` } }),
    ),
  );
  check(
    saves.every((rows) => rows[0].library_entry.id === unsorted.id),
    'concurrent first quick saves reuse one existing Unsorted',
  );
  const entry = await rpc(a.client, 'get_library_entry', {
    entry_kind: 'collection',
    entry_id: unsorted.id,
  });
  check(
    entry.is_quick_add &&
      entry.icon === 'star' &&
      entry.item_counts.quote === 4,
    'adopting Unsorted preserves its appearance and all confirmed items',
  );
  await rpc(a.client, 'rename_collection', {
    collection_id: unsorted.id,
    collection_name: 'My capture tray',
  });
  const definition = (
    await rpc(a.client, 'save_quick_item', {
      item: {
        item_type: 'definition',
        term: 'serendipity',
        text: 'A happy discovery.',
        lookup_attribution: {
          provider: 'free-dictionary-api',
          source_urls: ['https://example.test/meaning'],
        },
      },
    })
  )[0];
  check(
    definition.library_entry.id === unsorted.id &&
      definition.library_entry.name === 'My capture tray',
    'quick destination survives renaming',
  );
  check(
    definition.quote_record.item_type === 'definition' &&
      definition.quote_record.credit_author === null,
    'quick definitions preserve type and never invent an author',
  );
  const other = (
    await rpc(b.client, 'save_quick_item', {
      item: { text: 'Other account private words' },
    })
  )[0];
  check(
    other.library_entry.id !== unsorted.id &&
      other.library_entry.name === 'Unsorted',
    'each user has an independent Quick add destination',
  );
  check(
    (await rpc(b.client, 'get_library_entries')).length === 1,
    'library reads exclude other users',
  );
  for (const [name, args] of [
    ['save_quick_item', { item: { text: 'Denied' } }],
    ['add_library_collection', { collection_name: 'Denied' }],
    ['add_library_book', { book: {} }],
    [
      'delete_library_entry',
      { entry_kind: 'collection', entry_id: unsorted.id },
    ],
  ])
    check(!!(await anon.rpc(name, args)).error, `anonymous ${name} denied`);
  check(
    !!(
      await b.client.rpc('delete_library_entry', {
        entry_kind: 'collection',
        entry_id: unsorted.id,
      })
    ).error,
    'cross-user collection deletion denied',
  );
  check(
    !!(
      await b.client.rpc('rename_collection', {
        collection_id: unsorted.id,
        collection_name: 'Stolen',
      })
    ).error,
    'cross-user destination rename denied',
  );
  check(
    (await rpc(b.client, 'get_library_entry', {
      entry_kind: 'collection',
      entry_id: unsorted.id,
    })) === null,
    'cross-user destination reads denied',
  );
  check(
    !!(await a.client.rpc('ensure_catalog_book', { book: {} })).error,
    'private catalogue helper cannot be called by browser roles',
  );
  check(
    !!(
      await a.client.rpc('add_library_collection', {
        collection_name: 'Bad',
        appearance: { is_quick_add: true },
      })
    ).error,
    'appearance cannot set internal destination flags',
  );
  const raw = await a.client
    .from('collections')
    .update({ is_quick_add: false })
    .eq('id', unsorted.id)
    .select();
  check(
    !!raw.error || !raw.data.length,
    'raw destination flag mutation denied',
  );
  const source = `OL${Date.now()}995W`;
  sources.push(source);
  const metadata = {
    source: 'open_library',
    source_id: source,
    title: 'An empty book',
    authors: ['Original Author'],
  };
  const book = await rpc(a.client, 'add_library_book', { book: metadata });
  check(book.item_counts.total === 0, 'book creation needs no quotation');
  const repeated = await rpc(a.client, 'add_library_book', {
    book: { ...metadata, title: 'Overwrite attempt' },
  });
  check(
    repeated.id === book.id && repeated.books.title === metadata.title,
    'repeated book add reuses entry without changing catalogue metadata',
  );
  check(
    !!(
      await a.client.rpc('add_library_book', {
        book: { ...metadata, cover_url: 'javascript:alert(1)' },
      })
    ).error,
    'standalone book addition validates known catalogue records too',
  );
  const bBook = await rpc(b.client, 'add_library_book', { book: metadata });
  check(
    bBook.book_id === book.book_id && bBook.id !== book.id,
    'shared catalogue keeps independent owned library entries',
  );
  check(
    !!(
      await b.client.rpc('delete_library_entry', {
        entry_kind: 'book',
        entry_id: book.id,
      })
    ).error,
    'cross-user book deletion denied',
  );
  const moved = await rpc(a.client, 'move_quote', {
    quote_id: definition.quote_record.id,
    target_kind: 'book',
    target_id: book.id,
  });
  check(
    moved.quote_record.id === definition.quote_record.id &&
      moved.quote_record.lookup_attribution.provider === 'free-dictionary-api',
    'moving into an initially empty book preserves definition identity and provenance',
  );
  await rpc(a.client, 'delete_library_item', {
    item_id: definition.quote_record.id,
  });
  check(
    (
      await rpc(a.client, 'get_library_entry', {
        entry_kind: 'book',
        entry_id: book.id,
      })
    ).item_counts.total === 0,
    'last item deletion retains an empty book',
  );
  const seed = (
    await rpc(a.client, 'save_quote_with_book', {
      book: metadata,
      quote: { text: 'Legacy line' },
    })
  )[0];
  await rpc(a.client, 'delete_quote', { quote_id: seed.quote_id });
  check(
    (
      await rpc(a.client, 'get_library_entry', {
        entry_kind: 'book',
        entry_id: book.id,
      })
    ).id === book.id,
    'legacy deletion retains the same empty book identity',
  );
  const emptyTarget = await rpc(a.client, 'add_library_collection', {
    collection_name: 'Destination',
  });
  const one = (
    await rpc(a.client, 'save_collection_quote', {
      collection_id: emptyTarget.id,
      quote: { text: 'Move me' },
    })
  )[0];
  const lastMove = await rpc(a.client, 'move_quote', {
    quote_id: one.quote_record.id,
    target_kind: 'book',
    target_id: book.id,
  });
  check(
    lastMove.source_entry.id === emptyTarget.id &&
      lastMove.source_entry.item_counts.total === 0,
    'last-item move retains the empty source',
  );
  const removedBook = await rpc(a.client, 'delete_library_entry', {
    entry_kind: 'book',
    entry_id: book.id,
  });
  check(
    removedBook.deleted_count === 1 &&
      !(
        await a.client.from('quotes').select('id').eq('id', one.quote_record.id)
      ).data.length,
    'explicit book deletion removes its saved words atomically',
  );
  check(
    (
      await rpc(b.client, 'get_library_entry', {
        entry_kind: 'book',
        entry_id: bBook.id,
      })
    ).books.title === metadata.title,
    'deleting a book preserves catalogue and other users’ entries',
  );
  const removed = await rpc(a.client, 'delete_library_entry', {
    entry_kind: 'collection',
    entry_id: unsorted.id,
  });
  check(
    removed.deleted_count === 4,
    'explicit destination deletion removes its remaining items',
  );
  const fresh = (
    await rpc(a.client, 'save_quick_item', { item: { text: 'Start again' } })
  )[0];
  check(
    fresh.library_entry.id !== unsorted.id &&
      fresh.library_entry.name === 'Unsorted',
    'next quick save recreates a deleted destination',
  );
  const race = await Promise.all([
    a.client.rpc('save_quick_item', {
      item: { text: 'Concurrent quick line' },
    }),
    a.client.rpc('delete_library_entry', {
      entry_kind: 'collection',
      entry_id: fresh.library_entry.id,
    }),
  ]);
  race.forEach((result) => assert.ifError(result.error));
  const remaining = await rpc(a.client, 'get_library_entries');
  check(
    remaining.filter((item) => item.is_quick_add).length <= 1,
    'save/delete serialization preserves destination uniqueness',
  );
  check(
    (
      await b.client
        .from('quotes')
        .select('id')
        .eq('collection_id', other.library_entry.id)
    ).data.length === 1,
    'all mutations leave the other account’s words intact',
  );
  console.log(`${checks} Quick add/database checks passed.`);
} finally {
  for (const id of users) await admin.auth.admin.deleteUser(id);
  for (const id of sources)
    await admin.from('books').delete().eq('source_id', id);
}
