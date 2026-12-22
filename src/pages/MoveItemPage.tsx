import { useState } from 'react';
import { Link, useNavigate, useParams } from 'react-router-dom';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { ArrowRight, Pencil } from 'lucide-react';
import { PageHeading } from '../components/ui/PageHeading';
import { LoadingIndicator, Spinner } from '../components/ui/LoadingIndicator';
import { BookPicker } from '../components/books/BookPicker';
import { Cover } from '../components/books/BookDetails';
import { CollectionCover } from '../components/collections/CollectionDetails';
import { QuoteForm } from '../components/quotes/QuoteForm';
import { useAuth } from '../features/auth/AuthProvider';
import { useActiveView } from '../features/auth/useActiveView';
import { cacheMovedQuote } from '../features/library/quoteCache';
import {
  getBook,
  getCollection,
  getLibraryItem,
} from '../services/libraryService';
import { getBookDescription } from '../services/booksApi';
import {
  moveLibraryItem,
  type MoveItemTarget,
} from '../services/quotesService';
import {
  definitionSchema,
  quoteSchema,
  message,
  type EditorFields,
  type SavedItemInput,
} from '../lib/validation';
import {
  entryPath,
  entryTitle,
  isCollection,
  quoteParent,
  type BookSearchResult,
  type CollectionDraft,
  type CollectionEntry,
  type FullLibraryEntry,
  type Quote,
  type SelectedBook,
} from '../types';

type Selection =
  | { kind: 'book'; book: SelectedBook; id?: string }
  | { kind: 'collection'; collection: CollectionEntry | CollectionDraft };

export function MoveItemPage() {
  const { itemId = '' } = useParams();
  const { session } = useAuth();
  const userId = session!.user.id;
  const item = useQuery({
    queryKey: ['library-item', userId, itemId],
    queryFn: ({ signal }) => getLibraryItem(itemId, userId, signal),
    retry: false,
    gcTime: 0,
  });
  const parent = item.data ? quoteParent(item.data) : null;
  const source = useQuery<FullLibraryEntry | null>({
    queryKey: ['move-source', userId, parent?.kind, parent?.id],
    queryFn: ({ signal }) =>
      parent!.kind === 'book'
        ? getBook(parent!.id, signal)
        : getCollection(parent!.id, signal),
    enabled: !!parent,
  });
  if (item.isError || source.isError)
    return (
      <section>
        <h1>These words couldn’t be opened.</h1>
        <p role="alert">{message(item.error || source.error)}</p>
        <button
          onClick={() => {
            void item.refetch();
            if (parent) void source.refetch();
          }}
        >
          Try again
        </button>
        <p>
          <Link to="/library">Your library</Link>
        </p>
      </section>
    );
  if (
    item.isPending ||
    (!item.isFetchedAfterMount && item.isFetching) ||
    (!!item.data && source.isPending)
  )
    return <LoadingIndicator>Opening these words…</LoadingIndicator>;
  if (!item.data || !source.data)
    return (
      <section>
        <h1>These words aren’t available.</h1>
        <p>
          <Link to="/library">Your library</Link>
        </p>
      </section>
    );
  return (
    <MoveEditor
      key={`${userId}:${itemId}`}
      item={item.data}
      source={source.data}
    />
  );
}

function MoveEditor({
  item,
  source,
}: {
  item: Quote;
  source: FullLibraryEntry;
}) {
  const { session } = useAuth();
  const userId = session!.user.id;
  const active = useActiveView();
  const client = useQueryClient(),
    navigate = useNavigate();
  const definition = item.item_type === 'definition';
  const parent = quoteParent(item);
  const backTo = entryPath(source),
    sourceTitle = entryTitle(source);
  const [editing, setEditing] = useState(false);
  const [selection, setSelection] = useState<Selection | null>(null);
  const [error, setError] = useState('');
  const [draft, setDraft] = useState<EditorFields>(() => ({
    item_type: definition ? 'definition' : 'quote',
    ...(definition
      ? { term: item.term, lookup_attribution: item.lookup_attribution }
      : {}),
    text: item.text,
    note: item.note || '',
    page_number: item.page_number || '',
    credit_author: definition
      ? ''
      : item.credit_mode === 'book' && !isCollection(source)
        ? source.books.authors.join(', ') || 'Unknown author'
        : item.credit_author || '',
    credit_source:
      !definition && item.credit_mode === 'book' && !isCollection(source)
        ? source.books.title
        : item.credit_source || '',
  }));
  const newBook =
    selection?.kind === 'book' && !selection.id ? selection.book : null;
  const description = useQuery({
    queryKey: ['book-description', 'open_library', newBook?.source_id],
    queryFn: ({ signal }) => getBookDescription(newBook!.source_id, signal),
    enabled: newBook?.source === 'open_library',
    staleTime: 60 * 60 * 1000,
    retry: false,
  });
  const moving = useMutation({
    mutationFn: ({
      target,
      input,
    }: {
      target: MoveItemTarget;
      input: SavedItemInput;
    }) => moveLibraryItem(item.id, target, input),
    onSuccess: async (result) => {
      if (!active.current) return;
      await cacheMovedQuote(client, userId, result, () => active.current);
      if (!active.current) return;
      client.setQueryData(
        ['library-item', userId, item.id],
        result.quote_record,
      );
      void client.invalidateQueries({ queryKey: ['move-source', userId] });
      navigate(entryPath(result.destination_entry));
    },
  });
  const waitingForDescription =
    newBook?.source === 'open_library' && description.isPending;
  const selectBook = (book: SelectedBook, id?: string) => {
    if (
      (id && parent.kind === 'book' && id === parent.id) ||
      (!isCollection(source) &&
        source.books.source === book.source &&
        source.books.source_id === book.source_id)
    ) {
      setError(
        'These words are already in that book. Choose a different destination.',
      );
      return;
    }
    setError('');
    setSelection({ kind: 'book', book, id });
  };
  const save = (input: EditorFields | SavedItemInput) => {
    setError('');
    if (!selection) {
      setError('Choose a destination.');
      return;
    }
    const parsed = (definition ? definitionSchema : quoteSchema).safeParse(
      input,
    );
    if (!parsed.success) {
      setEditing(true);
      setError(message(parsed.error));
      return;
    }
    const target: MoveItemTarget =
      selection.kind === 'book'
        ? selection.id
          ? { kind: 'book', id: selection.id }
          : {
              kind: 'book',
              book: {
                ...selection.book,
                ...(newBook?.source === 'open_library' && description.isSuccess
                  ? { description: description.data }
                  : {}),
              } as BookSearchResult,
            }
        : 'id' in selection.collection
          ? { kind: 'collection', id: selection.collection.id }
          : { kind: 'collection', ...selection.collection };
    moving.mutate({ target, input: parsed.data });
  };
  const preview = Array.from(draft.text);
  return (
    <>
      <PageHeading
        title={`Move this ${definition ? 'definition' : 'quote'}`}
        backTo={backTo}
        backLabel={`Back to ${sourceTitle}`}
      />
      <fieldset
        className="move-workspace"
        aria-label="Move words"
        disabled={moving.isPending}
      >
        <section
          className="paper-panel move-item-panel"
          aria-label="Words to move"
        >
          <p className="move-source muted">From {sourceTitle}</p>
          {editing ? (
            <>
              <QuoteForm
                formId="move-item-editor"
                itemType={definition ? 'definition' : 'quote'}
                showCredits
                collection={!!item.collection_id}
                initial={draft}
                showActions={false}
                defaultDetailsOpen={false}
                showPrivacyHint={false}
                focusOnMount
                scrollOnMount={false}
                pending={moving.isPending}
                onDraftChange={setDraft}
                onSubmit={save}
              />
              <button
                className="secondary"
                type="button"
                onClick={() => setEditing(false)}
              >
                Done editing
              </button>
            </>
          ) : (
            <>
              {definition && <h2 className="definition-term">{draft.term}</h2>}
              <p
                className={
                  definition
                    ? 'definition-meaning move-preview'
                    : 'move-preview move-quote'
                }
              >
                {preview.length > 160
                  ? `${preview.slice(0, 157).join('').trimEnd()}...`
                  : draft.text}
              </p>
              {(draft.credit_author || draft.credit_source) && (
                <p className="quote-credit">
                  {[draft.credit_author, draft.credit_source]
                    .filter(Boolean)
                    .join(' · ')}
                </p>
              )}
              <button
                type="button"
                className="text-button"
                onClick={() => setEditing(true)}
              >
                <Pencil size={16} aria-hidden="true" /> Edit{' '}
                {definition ? 'definition' : 'quote'}
              </button>
            </>
          )}
        </section>
        <section
          className="move-destination"
          aria-labelledby="move-destination-heading"
        >
          <h2 id="move-destination-heading">Choose a new home</h2>
          {selection ? (
            <div
              className="paper-panel move-selected"
              aria-label="Selected destination"
            >
              <ArrowRight size={22} aria-hidden="true" />
              {selection.kind === 'book' ? (
                <Cover book={selection.book} />
              ) : (
                <CollectionCover {...selection.collection} />
              )}
              <div>
                <p className="muted">Move to</p>
                <h3>
                  {selection.kind === 'book'
                    ? selection.book.title
                    : selection.collection.name}
                </h3>
                {selection.kind === 'book' && (
                  <p>{selection.book.authors.join(', ')}</p>
                )}
                {selection.kind === 'book' &&
                  selection.book.source === 'google_books' && (
                    <p>
                      <a
                        href={`https://books.google.com/books?id=${encodeURIComponent(selection.book.source_id)}`}
                        target="_blank"
                        rel="noreferrer"
                      >
                        View on Google Books
                      </a>
                      <a
                        className="google-attribution"
                        href="https://books.google.com/"
                        target="_blank"
                        rel="noreferrer"
                      >
                        <img
                          src={`${import.meta.env.BASE_URL}powered-by-google.png`}
                          alt="Powered by Google"
                          width="62"
                          height="30"
                        />
                      </a>
                    </p>
                  )}
              </div>
              <button
                className="text-button"
                type="button"
                onClick={() => {
                  setSelection(null);
                  setError('');
                  moving.reset();
                }}
              >
                Choose another
              </button>
              {waitingForDescription && (
                <LoadingIndicator>Loading book details…</LoadingIndicator>
              )}
              {newBook?.source === 'open_library' && description.isError && (
                <p role="status">
                  The description couldn’t be loaded. You can still move to this
                  book.
                </p>
              )}
            </div>
          ) : (
            <BookPicker
              moving
              excludeParent={parent}
              onSelect={selectBook}
              onSelectCollection={(collection) => {
                setError('');
                setSelection({ kind: 'collection', collection });
              }}
            />
          )}
        </section>
      </fieldset>
      <div className="move-actions">
        <div className="move-action-status" aria-live="polite">
          {error || moving.isError ? (
            <p role="alert" className="field-error">
              {error || message(moving.error)}
            </p>
          ) : (
            <p className="muted">
              {selection
                ? `Move to ${selection.kind === 'book' ? selection.book.title : selection.collection.name}`
                : 'Choose a destination to continue.'}
            </p>
          )}
        </div>
        <div className="actions">
          <button
            type="button"
            className="secondary"
            disabled={moving.isPending}
            onClick={() => navigate(backTo)}
          >
            Cancel
          </button>
          <button
            type={editing ? 'submit' : 'button'}
            form={editing ? 'move-item-editor' : undefined}
            disabled={!selection || moving.isPending || !!waitingForDescription}
            onClick={() => {
              if (!editing) save(draft);
            }}
          >
            {moving.isPending && <Spinner />}
            {moving.isPending ? 'Moving…' : 'Save and move'}
          </button>
        </div>
      </div>
    </>
  );
}
