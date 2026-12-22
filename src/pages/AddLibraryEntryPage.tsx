import { useState } from 'react';
import { useForm } from 'react-hook-form';
import { zodResolver } from '@hookform/resolvers/zod';
import { z } from 'zod';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Link, useNavigate } from 'react-router-dom';
import { BookSearch } from '../components/books/BookSearch';
import { BookDetails } from '../components/books/BookDetails';
import { CollectionAppearanceFields } from '../components/collections/CollectionAppearanceFields';
import { Spinner } from '../components/ui/LoadingIndicator';
import {
  addLibraryBook,
  addLibraryCollection,
} from '../services/libraryService';
import { getBookDescription } from '../services/booksApi';
import { cacheCreatedEntry } from '../features/library/quoteCache';
import { useAuth } from '../features/auth/AuthProvider';
import { useActiveView } from '../features/auth/useActiveView';
import { collectionNameSchema, message } from '../lib/validation';
import {
  entryPath,
  type BookSearchResult,
  type CollectionAppearance,
  type FullLibraryEntry,
} from '../types';

const schema = z.object({ name: collectionNameSchema });
export function AddLibraryEntryPage() {
  const { session } = useAuth();
  const active = useActiveView();
  const client = useQueryClient(),
    navigate = useNavigate();
  const [mode, setMode] = useState<'book' | 'collection'>('book');
  const [book, setBook] = useState<BookSearchResult | null>(null);
  const [appearance, setAppearance] = useState<CollectionAppearance>({});
  const {
    register,
    handleSubmit,
    formState: { errors },
  } = useForm<{ name: string }>({
    resolver: zodResolver(schema),
    defaultValues: { name: '' },
  });
  const needsDescription = book?.source === 'open_library';
  const description = useQuery({
    queryKey: ['book-description', 'open_library', book?.source_id],
    queryFn: ({ signal }) => getBookDescription(book!.source_id, signal),
    enabled: !!needsDescription,
    staleTime: 60 * 60 * 1000,
    retry: false,
  });
  const selected =
    book && needsDescription && description.isSuccess
      ? { ...book, description: description.data }
      : book;
  const mutation = useMutation({
    mutationFn: (input: { name: string } | BookSearchResult) =>
      'source_id' in input
        ? addLibraryBook(input)
        : addLibraryCollection({ name: input.name, ...appearance }),
    onSuccess: async (entry: FullLibraryEntry) => {
      if (!active.current) return;
      await cacheCreatedEntry(
        client,
        session!.user.id,
        entry,
        () => active.current,
      );
      if (!active.current) return;
      navigate(entryPath(entry));
    },
  });
  const waiting =
    mutation.isPending || (!!needsDescription && description.isPending);
  return (
    <>
      <Link className="back-link" to="/library">
        ← Your library
      </Link>
      <div className="page-heading">
        <div>
          <h1>
            Add book or collection<span className="gold">.</span>
          </h1>
          <p className="muted">
            Give future words a home. You can add the words later.
          </p>
        </div>
      </div>
      <section className="paper-panel">
        <div
          className="item-type-switch"
          role="group"
          aria-label="What would you like to add?"
        >
          {(['book', 'collection'] as const).map((kind) => (
            <button
              key={kind}
              type="button"
              aria-pressed={mode === kind}
              disabled={mutation.isPending}
              onClick={() => {
                setMode(kind);
                mutation.reset();
              }}
            >
              {kind === 'book' ? 'Book' : 'Collection'}
            </button>
          ))}
        </div>
        {mode === 'book' ? (
          selected ? (
            <>
              <BookDetails book={selected} />
              {needsDescription && description.isError && (
                <p role="status">
                  The description couldn’t be loaded. You can still add this
                  book.
                </p>
              )}
              <div className="actions">
                <button
                  type="button"
                  disabled={waiting}
                  onClick={() => mutation.mutate(selected)}
                >
                  {waiting && <Spinner />}
                  {mutation.isPending
                    ? 'Adding book…'
                    : waiting
                      ? 'Loading book…'
                      : 'Add book'}
                </button>
                <button
                  type="button"
                  className="secondary"
                  disabled={mutation.isPending}
                  onClick={() => {
                    setBook(null);
                    mutation.reset();
                  }}
                >
                  Choose a different book
                </button>
              </div>
            </>
          ) : (
            <BookSearch onSelect={setBook} />
          )
        ) : (
          <form
            autoComplete="off"
            onSubmit={handleSubmit((input) => mutation.mutate(input))}
          >
            <label htmlFor="add-collection-name">Collection name</label>
            <input
              id="add-collection-name"
              autoComplete="off"
              maxLength={120}
              {...register('name')}
              aria-invalid={!!errors.name}
              aria-describedby="add-collection-error"
            />
            <p className="field-error" id="add-collection-error">
              {errors.name?.message}
            </p>
            <details className="collection-customise">
              <summary>Customise collection</summary>
              <CollectionAppearanceFields
                value={appearance}
                onChange={setAppearance}
                disabled={mutation.isPending}
              />
            </details>
            <button type="submit" disabled={mutation.isPending}>
              {mutation.isPending && <Spinner />}
              {mutation.isPending ? 'Adding collection…' : 'Add collection'}
            </button>
          </form>
        )}
        {mutation.isError && (
          <p role="alert" className="field-error">
            {message(mutation.error)}
          </p>
        )}
      </section>
    </>
  );
}
