import { act, render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import type { Session } from '@supabase/supabase-js';
import { afterEach, expect, it, vi } from 'vitest';
import { AuthContext } from '../features/auth/AuthProvider';
import { QuickAddPage } from '../pages/QuickAddPage';
import * as quotes from '../services/quotesService';
import * as library from '../services/libraryService';
import type { CollectionEntry, Quote } from '../types';
import { libraryKey } from '../features/library/libraryQuery';

afterEach(() => vi.restoreAllMocks());
const entry: CollectionEntry = {
  kind: 'collection',
  id: 'tray',
  user_id: 'reader',
  name: 'Renamed tray',
  created_at: '',
  updated_at: '',
  quotes: [{ count: 1 }],
  is_quick_add: true,
};
const record: Quote = {
  id: 'item',
  user_id: 'reader',
  user_book_id: null,
  collection_id: 'tray',
  text: 'Keep this.',
  note: null,
  page_number: null,
  created_at: '',
  updated_at: '',
  credit_mode: 'custom',
};
function view(
  client = new QueryClient({ defaultOptions: { queries: { retry: false } } }),
) {
  return render(
    <QueryClientProvider client={client}>
      <AuthContext.Provider
        value={{
          session: { user: { id: 'reader' } } as Session,
          loading: false,
          recovery: false,
          error: null,
        }}
      >
        <MemoryRouter initialEntries={['/words/quick']}>
          <Routes>
            <Route path="/words/quick" element={<QuickAddPage />} />
            <Route
              path="/collections/tray"
              element={<h1>Saved collection</h1>}
            />
          </Routes>
        </MemoryRouter>
      </AuthContext.Provider>
    </QueryClientProvider>,
  );
}

it('renders the immediate editor without a library read, retains failed input and navigates only on confirmation', async () => {
  const read = vi.spyOn(library, 'getLibrary');
  const save = vi
    .spyOn(quotes, 'saveQuickItem')
    .mockRejectedValueOnce(new Error('Save failed'))
    .mockResolvedValue({ quote_record: record, library_entry: entry });
  view();
  const text = screen.getByLabelText('The words you want to keep');
  await waitFor(() => expect(text).toHaveFocus());
  expect(
    screen.getByRole('button', { name: 'Extract text from image' }),
  ).toBeEnabled();
  expect(read).not.toHaveBeenCalled();
  await userEvent.type(text, 'Keep this.');
  await userEvent.click(screen.getByRole('button', { name: 'Save' }));
  expect(await screen.findByRole('alert')).toHaveTextContent('Save failed');
  expect(text).toHaveValue('Keep this.');
  await userEvent.click(screen.getByRole('button', { name: 'Save' }));
  expect(
    await screen.findByRole('heading', { name: 'Saved collection' }),
  ).toBeVisible();
  expect(save).toHaveBeenLastCalledWith(
    expect.objectContaining({ text: 'Keep this.' }),
    expect.anything(),
  );
});

it('ignores a late save response after the protected editor exits', async () => {
  let finish!: (result: quotes.CollectionSavedQuote) => void;
  const save = vi.spyOn(quotes, 'saveQuickItem').mockImplementation(
    () =>
      new Promise((resolve) => {
        finish = resolve;
      }),
  );
  const client = new QueryClient();
  const page = view(client);
  await userEvent.type(
    screen.getByLabelText('The words you want to keep'),
    'Keep this.',
  );
  await userEvent.click(screen.getByRole('button', { name: 'Save' }));
  await waitFor(() => expect(save).toHaveBeenCalled());
  page.unmount();
  client.clear();
  await act(async () => {
    finish({ quote_record: record, library_entry: entry });
  });
  expect(client.getQueryData(libraryKey('reader'))).toBeUndefined();
  expect(client.getQueryCache().getAll()).toHaveLength(0);
});

it('keeps independent mode drafts and submits definitions with their term and meaning', async () => {
  const save = vi.spyOn(quotes, 'saveQuickItem').mockResolvedValue({
    quote_record: {
      ...record,
      item_type: 'definition',
      term: 'wonder',
      text: 'A feeling of surprise.',
    },
    library_entry: entry,
  });
  view();
  await userEvent.type(
    screen.getByLabelText('The words you want to keep'),
    'Quote draft',
  );
  await userEvent.click(screen.getByRole('button', { name: 'Definition' }));
  await userEvent.type(screen.getByLabelText('Word or phrase'), 'wonder');
  await userEvent.type(
    screen.getByLabelText('Meaning'),
    'A feeling of surprise.',
  );
  await userEvent.click(screen.getByRole('button', { name: 'Quote' }));
  expect(screen.getByLabelText('The words you want to keep')).toHaveValue(
    'Quote draft',
  );
  await userEvent.click(screen.getByRole('button', { name: 'Definition' }));
  expect(screen.getByLabelText('Meaning')).toHaveValue(
    'A feeling of surprise.',
  );
  await userEvent.click(screen.getByRole('button', { name: 'Save' }));
  await waitFor(() =>
    expect(save).toHaveBeenCalledWith(
      expect.objectContaining({
        item_type: 'definition',
        term: 'wonder',
        text: 'A feeling of surprise.',
      }),
      expect.anything(),
    ),
  );
});
