import { act, render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { beforeEach, expect, it, vi } from 'vitest';
import { QuoteForm } from '../components/quotes/QuoteForm';

const loading = vi.hoisted(() => ({
  ready: false,
  promise: Promise.resolve(),
  resolve: () => {},
  preload: vi.fn(),
  schedule: vi.fn(),
}));
vi.mock('../components/quotes/imageTextDialogLoader', () => ({
  preloadImageTextDialog: loading.preload,
  usePreloadImageTextDialog: loading.schedule,
  ImageTextDialog: ({ onClose }: { onClose: () => void }) => {
    if (!loading.ready) throw loading.promise;
    return (
      <div role="dialog" aria-label="Extract text from image">
        <button type="button" onClick={onClose}>
          Close photo
        </button>
      </div>
    );
  },
}));
beforeEach(() => {
  loading.ready = false;
  loading.preload.mockClear();
  loading.promise = new Promise<void>((resolve) => {
    loading.resolve = () => {
      loading.ready = true;
      resolve();
    };
  });
});

it('shows a labelled spinner while loading and cancellation prevents a late opening', async () => {
  render(<QuoteForm pending={false} onSubmit={vi.fn()} />);
  const trigger = screen.getByRole('button', {
    name: 'Extract text from image',
  });
  await userEvent.click(trigger);
  const status = screen.getByRole('status');
  expect(status).toHaveTextContent('Loading photo tools…');
  expect(status.querySelector('.spinner')).toHaveAttribute(
    'aria-hidden',
    'true',
  );
  await userEvent.click(screen.getByRole('button', { name: 'Cancel' }));
  await act(async () => loading.resolve());
  expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
  expect(screen.queryByRole('status')).not.toBeInTheDocument();
  expect(trigger).toBeEnabled();
  await userEvent.click(trigger);
  expect(screen.getByRole('dialog')).toBeInTheDocument();
});

it('opens when a pending import completes and preloads on hover, focus and touch', async () => {
  render(<QuoteForm pending={false} onSubmit={vi.fn()} />);
  const trigger = screen.getByRole('button', {
    name: 'Extract text from image',
  });
  await userEvent.hover(trigger);
  expect(loading.preload).toHaveBeenCalled();
  loading.preload.mockClear();
  act(() => trigger.focus());
  expect(loading.preload).toHaveBeenCalledTimes(1);
  loading.preload.mockClear();
  act(() => trigger.dispatchEvent(new Event('touchstart', { bubbles: true })));
  expect(loading.preload).toHaveBeenCalledTimes(1);
  await userEvent.click(trigger);
  expect(screen.getByRole('status')).toHaveTextContent('Loading photo tools…');
  await act(async () => loading.resolve());
  expect(screen.getByRole('dialog')).toBeInTheDocument();
  expect(screen.queryByRole('status')).not.toBeInTheDocument();
});
