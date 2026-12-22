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
async function rpc(client, name, args) {
  const { data, error } = await client.rpc(name, args);
  assert.ifError(error);
  return data;
}
async function account() {
  const email = `move-${randomUUID()}@example.test`,
    password = 'Move-item-test-123';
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
  return client;
}
function book(title) {
  const source_id = `OL${Date.now()}${sources.length}W`;
  sources.push(source_id);
  return {
    source: 'open_library',
    source_id,
    title,
    authors: ['Original writer'],
    published_date: '1998',
    description: 'A stored description.',
    cover_url: null,
    isbn_10: null,
    isbn_13: null,
  };
}
async function read(client, id) {
  const { data, error } = await client
    .from('quotes')
    .select('*')
    .eq('id', id)
    .single();
  assert.ifError(error);
  return data;
}
try {
  const a = await account(),
    b = await account();
  const saved = (
    await rpc(a, 'save_quick_item', {
      item: {
        text: 'Captured words',
        note: 'Private note',
        page_number: 'p. 2',
      },
    })
  )[0];
  const id = saved.quote_record.id,
    original = saved.quote_record;
  const other = await rpc(b, 'add_library_collection', {
    collection_name: 'Other owner',
  });
  const destination = await rpc(a, 'add_library_collection', {
    collection_name: 'Organised',
  });
  const move = (target, item, client = a) =>
    client.rpc('move_library_item', {
      item_id: id,
      target,
      ...(item ? { item } : {}),
    });
  check(
    !!(await move({ kind: 'collection', id: destination.id }, null, anon))
      .error,
    'anonymous move denied',
  );
  check(
    !!(
      await move(
        { kind: 'collection', id: other.id },
        { text: 'Cross-user edit' },
      )
    ).error,
    'foreign destination and edits denied',
  );
  check(
    !!(
      await move(
        { kind: 'collection', name: 'Foreign item' },
        { text: 'Cross-user edit' },
        b,
      )
    ).error,
    'foreign item cannot create a destination',
  );
  check(
    (await rpc(b, 'get_library_entries', {})).length === 1,
    'foreign mutation created no collection',
  );
  check(
    !!(
      await move(
        { kind: 'collection', id: saved.library_entry.id },
        { text: 'Unwanted edit' },
      )
    ).error,
    'same-parent move rejected',
  );
  check(
    !!(
      await move(
        { kind: 'collection', name: 'Bad appearance', icon: 'invalid' },
        { text: 'Unwanted edit' },
      )
    ).error,
    'invalid appearance rolls back after destination creation',
  );
  check(
    !(await rpc(a, 'get_library_entries', {})).some(
      (e) => e.name === 'Bad appearance',
    ),
    'failed move leaves no new collection',
  );
  check(
    (await read(a, id)).text === original.text &&
      (await read(a, id)).collection_id === original.collection_id,
    'failed moves leave content and parent unchanged',
  );
  const newBook = book('New home');
  check(
    !!(await move({ kind: 'book', book: newBook }, { text: '' })).error,
    'invalid edit rejects new-book move',
  );
  check(
    !(await rpc(a, 'get_library_entries', {})).some(
      (e) => e.books?.source_id === newBook.source_id,
    ),
    'failed book move creates no library entry',
  );
  const moved = await rpc(a, 'move_library_item', {
    item_id: id,
    target: { kind: 'book', book: newBook },
    item: {
      text: 'Reviewed words',
      note: 'Edited note',
      page_number: 'p. 3',
      credit_author: 'A speaker',
      credit_source: 'A conversation',
    },
  });
  check(
    moved.quote_record.id === id &&
      moved.quote_record.created_at === original.created_at &&
      moved.quote_record.text === 'Reviewed words',
    'combined move/edit preserves identity and creation date',
  );
  check(
    moved.quote_record.note === 'Edited note' &&
      moved.quote_record.page_number === 'p. 3',
    'combined move saves optional details',
  );
  check(
    moved.destination_entry.books.source_id === newBook.source_id &&
      moved.source_entry.item_counts.total === 0,
    'new book created atomically and empty source retained',
  );
  check(
    moved.quote_record.credit_author === 'A speaker' &&
      moved.quote_record.credit_source === 'A conversation',
    'destination author does not replace explicit credits',
  );
  const returned = await rpc(a, 'move_library_item', {
    item_id: id,
    target: { kind: 'collection', name: 'A new collection', icon: 'music' },
  });
  check(
    returned.destination_entry.icon === 'music' &&
      returned.quote_record.text === 'Reviewed words',
    'move-only RPC retains content and creates styled collection',
  );
  check(
    returned.quote_record.credit_source === 'A conversation' &&
      returned.source_entry !== null,
    'original custom credits and empty book retained',
  );
  const bookQuote = (
    await rpc(a, 'save_quote_with_book_result', {
      book: book('Original source'),
      quote: { text: 'Book words' },
    })
  )[0];
  const snapshot = await rpc(a, 'move_library_item', {
    item_id: bookQuote.quote_record.id,
    target: { kind: 'collection', id: destination.id },
    item: { text: 'Reviewed book words' },
  });
  check(
    snapshot.quote_record.credit_author === 'Original writer' &&
      snapshot.quote_record.credit_source === 'Original source' &&
      snapshot.quote_record.credit_year === '1998',
    'book attribution is snapshotted before editing',
  );
  const definition = (
    await rpc(a, 'save_quick_item', {
      item: {
        item_type: 'definition',
        term: 'serendipity',
        text: 'A happy accident.',
        lookup_attribution: {
          provider: 'free-dictionary-api',
          source_urls: ['https://example.test/dictionary'],
        },
      },
    })
  )[0];
  check(
    !!(
      await a.rpc('move_library_item', {
        item_id: definition.quote_record.id,
        target: { kind: 'collection', id: destination.id },
        item: { item_type: 'quote', text: 'Changed type' },
      })
    ).error,
    'saved type cannot change during move',
  );
  const defined = await rpc(a, 'move_library_item', {
    item_id: definition.quote_record.id,
    target: { kind: 'book', id: moved.destination_entry.id },
    item: {
      item_type: 'definition',
      term: 'discovery',
      text: 'An unexpected finding.',
      lookup_attribution: null,
      credit_author: 'Must not survive',
    },
  });
  check(
    defined.quote_record.term === 'discovery' &&
      defined.quote_record.lookup_attribution === null &&
      defined.quote_record.credit_author === null,
    'definition edits clear provenance and never inherit authors',
  );
  const racer = await rpc(a, 'add_library_collection', {
    collection_name: 'Concurrent home',
  });
  const races = await Promise.all([
    move(
      { kind: 'collection', id: destination.id },
      { text: 'First concurrent edit' },
    ),
    move(
      { kind: 'collection', id: racer.id },
      { text: 'Second concurrent edit' },
    ),
  ]);
  races.forEach((r) => assert.ifError(r.error));
  const final = await read(a, id);
  check(
    [destination.id, racer.id].includes(final.collection_id) &&
      ['First concurrent edit', 'Second concurrent edit'].includes(final.text),
    'concurrent moves serialize without duplication',
  );
  const rows = await a.from('quotes').select('id').eq('id', id);
  check(rows.data.length === 1, 'move preserves one saved item');
  check(
    !!(
      await a.rpc('move_library_item', {
        item_id: randomUUID(),
        target: { kind: 'collection', name: 'Missing source' },
        item: { text: 'Missing' },
      })
    ).error,
    'missing source cannot create a destination',
  );
  const mixedTarget = await move({
    kind: 'book',
    id: moved.destination_entry.id,
    book: newBook,
  });
  check(!!mixedTarget.error, 'ambiguous destinations are rejected');
  console.log(`${checks} atomic move checks passed.`);
} finally {
  for (const id of users) await admin.auth.admin.deleteUser(id);
  for (const id of sources)
    await admin.from('books').delete().eq('source_id', id);
}
