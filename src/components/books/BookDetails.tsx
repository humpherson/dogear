import { useState, type ReactNode } from 'react';
import { EntryDetails } from '../library/EntryDetails';
import { BookOpen } from 'lucide-react';
import type { BookSearchResult, BookSummary } from '../../types';
export function Cover({
  book,
  large = false,
  priority = false,
}: {
  book: Pick<BookSearchResult, 'title' | 'cover_url'>;
  priority?: boolean;
  large?: boolean;
}) {
  const [failed, setFailed] = useState(false);
  return book.cover_url && !failed ? (
    <img
      className={large ? 'cover large' : 'cover'}
      src={book.cover_url}
      loading={priority ? 'eager' : 'lazy'}
      decoding="async"
      width={large ? 180 : 46}
      height={large ? 270 : 68}
      alt={`Cover of ${book.title}`}
      onError={() => setFailed(true)}
      referrerPolicy="no-referrer"
    />
  ) : (
    <div
      className={large ? 'cover placeholder large' : 'cover placeholder'}
      aria-label="No cover available"
    >
      <BookOpen aria-hidden="true" />
      <span>{book.title}</span>
    </div>
  );
}
export function BookDetails({
  book,
  showOpenLibraryLink = true,
  saved = false,
  actions,
}: {
  book: BookSearchResult | BookSummary;
  showOpenLibraryLink?: boolean;
  saved?: boolean;
  actions?: ReactNode;
}) {
  const characters = Array.from(book.description || '');
  const description =
    characters.length > 320
      ? `${characters.slice(0, 317).join('').trimEnd()}...`
      : book.description;
  return (
    <EntryDetails
      primary={saved}
      label={saved ? 'Book' : 'Selected book'}
      title={book.title}
      cover={<Cover key={book.source_id} book={book} large priority />}
      actions={actions}
      metadata={
        <>
          {description && !saved && (
            <p className="description">{description}</p>
          )}
          {book.source === 'google_books' && (
            <p>
              <a
                href={`https://books.google.com/books?id=${encodeURIComponent(book.source_id)}`}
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
          {showOpenLibraryLink &&
            !saved &&
            book.source === 'open_library' &&
            /^OL\d+W$/.test(book.source_id) && (
              <p>
                <a
                  href={`https://openlibrary.org/works/${book.source_id}`}
                  target="_blank"
                  rel="noreferrer"
                >
                  View on Open Library
                </a>
              </p>
            )}
        </>
      }
    >
      <p>{book.authors.join(', ') || 'Unknown author'}</p>
      {book.published_date && (
        <p>
          {book.source === 'open_library' ? 'First published' : 'Published'}{' '}
          {book.published_date}
        </p>
      )}
    </EntryDetails>
  );
}
