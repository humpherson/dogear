import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { expect, it, vi } from 'vitest';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { QuoteForm } from '../components/quotes/QuoteForm';

vi.mock('../components/quotes/ImageTextDialog', () => ({
  default: ({
    onResult,
    onClose,
  }: {
    onResult: (text: string, mode?: 'append' | 'replace') => boolean;
    onClose: () => void;
  }) => (
    <div role="dialog">
      <button type="button" onClick={() => onResult('Extracted passage.')}>
        Finish OCR
      </button>
      <button
        type="button"
        onClick={() => onResult('Extracted passage.', 'append')}
      >
        Append
      </button>
      <button
        type="button"
        onClick={() => onResult('Extracted passage.', 'replace')}
      >
        Replace
      </button>
      <button type="button" onClick={onClose}>
        Discard
      </button>
    </div>
  ),
}));

it('inserts OCR into an empty field, updates the draft and saves the reviewed text', async () => {
  const submit = vi.fn(),
    draft = vi.fn();
  render(<QuoteForm pending={false} onSubmit={submit} onDraftChange={draft} />);
  await userEvent.click(
    screen.getByRole('button', { name: 'Extract text from image' }),
  );
  expect(
    screen.getByRole('button', { name: 'Keep this quote' }),
  ).toBeDisabled();
  await userEvent.click(
    await screen.findByRole('button', { name: 'Finish OCR' }),
  );
  const field = screen.getByLabelText('The words you want to keep');
  expect(field).toHaveValue('Extracted passage.');
  await waitFor(() => expect(field).toHaveFocus());
  expect(draft).toHaveBeenLastCalledWith(
    expect.objectContaining({ text: 'Extracted passage.' }),
  );
  await userEvent.type(field, ' Reviewed.');
  await userEvent.click(
    screen.getByRole('button', { name: 'Keep this quote' }),
  );
  await waitFor(() =>
    expect(submit).toHaveBeenCalledWith(
      expect.objectContaining({ text: 'Extracted passage. Reviewed.' }),
    ),
  );
});

it('checks current text after OCR and requires an explicit insertion choice', async () => {
  render(<QuoteForm pending={false} onSubmit={vi.fn()} />);
  await userEvent.click(
    screen.getByRole('button', { name: 'Extract text from image' }),
  );
  await userEvent.type(
    screen.getByLabelText('The words you want to keep'),
    'Typed during recognition.',
  );
  await userEvent.click(
    await screen.findByRole('button', { name: 'Finish OCR' }),
  );
  expect(screen.getByLabelText('The words you want to keep')).toHaveValue(
    'Typed during recognition.',
  );
  expect(screen.getByRole('dialog')).toBeInTheDocument();
  await userEvent.click(screen.getByRole('button', { name: 'Append' }));
  expect(screen.getByLabelText('The words you want to keep')).toHaveValue(
    'Typed during recognition.\n\nExtracted passage.',
  );
});

it('preserves existing text on discard and validates rather than truncating long appended text', async () => {
  render(
    <QuoteForm
      pending={false}
      onSubmit={vi.fn()}
      initial={{ text: 'A'.repeat(9990), page_number: '', note: '' }}
    />,
  );
  await userEvent.click(
    screen.getByRole('button', { name: 'Extract text from image' }),
  );
  await userEvent.click(await screen.findByRole('button', { name: 'Discard' }));
  expect(screen.getByLabelText('The words you want to keep')).toHaveValue(
    'A'.repeat(9990),
  );
  await userEvent.click(
    screen.getByRole('button', { name: 'Extract text from image' }),
  );
  await userEvent.click(await screen.findByRole('button', { name: 'Append' }));
  expect(
    (screen.getByLabelText('The words you want to keep') as HTMLTextAreaElement)
      .value.length,
  ).toBeGreaterThan(10000);
  expect(
    await screen.findByText('Keep quotations under 10,001 characters.'),
  ).toBeVisible();
});

it('replaces an existing definition meaning and clears dictionary attribution', async () => {
  const submit = vi.fn(),
    draft = vi.fn();
  render(
    <QueryClientProvider client={new QueryClient()}>
      <QuoteForm
        itemType="definition"
        pending={false}
        onSubmit={submit}
        onDraftChange={draft}
        initial={{
          item_type: 'definition',
          term: 'passage',
          text: 'Old meaning',
          page_number: '',
          note: '',
          lookup_attribution: {
            provider: 'free-dictionary-api',
            source_urls: ['https://example.com'],
          },
        }}
      />
    </QueryClientProvider>,
  );
  await userEvent.click(
    screen.getByRole('button', { name: 'Extract text from image' }),
  );
  await userEvent.click(await screen.findByRole('button', { name: 'Replace' }));
  expect(screen.getByLabelText('Meaning')).toHaveValue('Extracted passage.');
  expect(screen.getByLabelText('Word or phrase')).toHaveValue('passage');
  expect(draft).toHaveBeenLastCalledWith(
    expect.objectContaining({ lookup_attribution: null }),
  );
  await userEvent.click(screen.getByRole('button', { name: 'Save changes' }));
  await waitFor(() =>
    expect(submit).toHaveBeenCalledWith(
      expect.objectContaining({
        text: 'Extracted passage.',
        lookup_attribution: null,
      }),
    ),
  );
});
