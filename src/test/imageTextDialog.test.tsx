import { StrictMode, useState } from 'react';
import {
  act,
  fireEvent,
  render,
  screen,
  waitFor,
} from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import ImageTextDialog from '../components/quotes/ImageTextDialog';
import * as images from '../services/imageTextService';

vi.mock('react-image-crop', () => ({
  ReactCrop: ({ children }: { children: React.ReactNode }) => (
    <div>{children}</div>
  ),
}));
vi.mock('../services/imageTextService', async (original) => ({
  ...(await original<typeof import('../services/imageTextService')>()),
  decodePhoto: vi.fn(),
  photoBlob: vi.fn(),
  extractImageText: vi.fn(),
  prepareImageText: vi.fn(() => ({
    disposed: false,
    recognize: vi.fn(),
    dispose: vi.fn(),
  })),
  cropPhoto: vi.fn(),
}));
const canvas = () => {
  const image = document.createElement('canvas');
  image.width = 100;
  image.height = 100;
  return image;
};
const photo = () => new File(['image'], 'photo.png', { type: 'image/png' });
beforeEach(() => {
  vi.clearAllMocks();
  Object.defineProperty(HTMLDialogElement.prototype, 'showModal', {
    configurable: true,
    value: function (this: HTMLDialogElement) {
      this.setAttribute('open', '');
    },
  });
  Object.defineProperty(HTMLDialogElement.prototype, 'close', {
    configurable: true,
    value: function (this: HTMLDialogElement) {
      this.removeAttribute('open');
    },
  });
  vi.stubGlobal(
    'URL',
    Object.assign(URL, {
      createObjectURL: vi.fn(() => 'blob:photo'),
      revokeObjectURL: vi.fn(),
    }),
  );
  vi.mocked(images.decodePhoto).mockImplementation(async () => canvas());
  vi.mocked(images.photoBlob).mockResolvedValue(new Blob(['photo']));
  vi.mocked(images.cropPhoto).mockImplementation(() => canvas());
  vi.mocked(images.extractImageText).mockResolvedValue('A passage.');
});
afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

function Harness({
  result = vi.fn(() => true),
}: {
  result?: (text: string, mode?: 'append' | 'replace') => boolean;
}) {
  const [open, setOpen] = useState(true);
  return (
    open && <ImageTextDialog onClose={() => setOpen(false)} onResult={result} />
  );
}
async function choose() {
  await userEvent.upload(screen.getByLabelText('Choose photo'), photo());
  await waitFor(() =>
    expect(screen.getByRole('button', { name: 'Extract text' })).toBeEnabled(),
  );
}

it('keeps the dialog open when Strict Mode replays effects and delivers a stale close event', async () => {
  Object.defineProperty(HTMLDialogElement.prototype, 'close', {
    configurable: true,
    value: function (this: HTMLDialogElement) {
      this.removeAttribute('open');
      // Native dialog.close() queues the event; it does not dispatch inline.
      queueMicrotask(() => this.dispatchEvent(new Event('close')));
    },
  });
  render(
    <StrictMode>
      <Harness />
    </StrictMode>,
  );
  await act(async () => {
    await Promise.resolve();
  });
  expect(
    screen.getByRole('dialog', { name: 'Extract text from image' }),
  ).toBeVisible();
  await choose();
  await userEvent.click(screen.getByRole('button', { name: 'Cancel' }));
  expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
});

it('prepares recognition before photo selection without sending an image', () => {
  render(<Harness />);
  expect(images.prepareImageText).toHaveBeenCalled();
  expect(vi.mocked(images.prepareImageText).mock.lastCall).toEqual([]);
  expect(images.extractImageText).not.toHaveBeenCalled();
});

it('hides selection tiles for a photo and clears its memory before showing them again', async () => {
  const source = canvas();
  vi.mocked(images.decodePhoto).mockResolvedValueOnce(source);
  render(<Harness />);
  await choose();
  expect(screen.queryByLabelText('Choose photo')).not.toBeInTheDocument();
  expect(screen.queryByLabelText('Take photo')).not.toBeInTheDocument();
  const engine = vi.mocked(images.prepareImageText).mock.results.at(-1)!.value;
  await userEvent.click(screen.getByRole('button', { name: 'Clear' }));
  expect(engine.dispose).toHaveBeenCalled();
  expect(source.width).toBe(0);
  expect(URL.revokeObjectURL).toHaveBeenCalledWith('blob:photo');
  expect(screen.getByLabelText('Choose photo')).toHaveFocus();
  expect(screen.getByLabelText('Take photo')).toBeEnabled();
  expect(
    screen.queryByAltText('Photo to extract text from'),
  ).not.toBeInTheDocument();
  expect(screen.getByRole('button', { name: 'Extract text' })).toBeDisabled();
});

it('clearing during recognition cancels the old image and ignores its late text', async () => {
  const result = vi.fn();
  let finish!: (text: string) => void;
  vi.mocked(images.extractImageText).mockImplementationOnce(
    () =>
      new Promise((resolve) => {
        finish = resolve;
      }),
  );
  render(<Harness result={result} />);
  await choose();
  await userEvent.click(screen.getByRole('button', { name: 'Extract text' }));
  await waitFor(() => expect(images.extractImageText).toHaveBeenCalled());
  const signal = vi.mocked(images.extractImageText).mock.lastCall![1];
  await userEvent.click(screen.getByRole('button', { name: 'Clear' }));
  expect(signal.aborted).toBe(true);
  await act(async () => {
    finish('Old image text');
  });
  expect(result).not.toHaveBeenCalled();
  expect(screen.getByLabelText('Choose photo')).toBeEnabled();
});

it('offers explicit insertion choices when the destination has text', async () => {
  const result = vi.fn(() => false);
  render(<Harness result={result} />);
  await choose();
  await userEvent.click(screen.getByRole('button', { name: 'Extract text' }));
  expect(await screen.findByLabelText('Extracted text')).toHaveValue(
    'A passage.',
  );
  expect(result).toHaveBeenCalledWith('A passage.');
  await userEvent.click(screen.getByRole('button', { name: 'Replace' }));
  expect(result).toHaveBeenLastCalledWith('A passage.', 'replace');
});

it('reports an empty result and errors without applying text', async () => {
  const result = vi.fn();
  vi.mocked(images.extractImageText).mockResolvedValueOnce('');
  render(<Harness result={result} />);
  await choose();
  await userEvent.click(screen.getByRole('button', { name: 'Extract text' }));
  expect(await screen.findByText(/No text was found/)).toBeVisible();
  vi.mocked(images.extractImageText).mockRejectedValueOnce(
    new Error('Could not recognise text.'),
  );
  await userEvent.click(screen.getByRole('button', { name: 'Extract text' }));
  expect(await screen.findByText('Could not recognise text.')).toBeVisible();
  expect(result).not.toHaveBeenCalled();
});

it('aborts active recognition on Escape, releases images and ignores a late result', async () => {
  const result = vi.fn();
  let finish!: (text: string) => void;
  vi.mocked(images.extractImageText).mockImplementation(
    () =>
      new Promise((resolve) => {
        finish = resolve;
      }),
  );
  const source = canvas();
  vi.mocked(images.decodePhoto).mockResolvedValueOnce(source);
  render(<Harness result={result} />);
  await choose();
  await userEvent.click(screen.getByRole('button', { name: 'Extract text' }));
  await waitFor(() => expect(images.extractImageText).toHaveBeenCalled());
  const signal = vi.mocked(images.extractImageText).mock.lastCall![1];
  fireEvent(
    screen.getByRole('dialog'),
    new Event('cancel', { bubbles: false, cancelable: true }),
  );
  expect(signal.aborted).toBe(true);
  expect(URL.revokeObjectURL).toHaveBeenCalledWith('blob:photo');
  expect(source.width).toBe(0);
  finish('Late private text');
  await waitFor(() =>
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument(),
  );
  expect(result).not.toHaveBeenCalled();
});

it('disposes of decoded images that finish after the editor exits', async () => {
  let finish!: (image: HTMLCanvasElement) => void;
  vi.mocked(images.decodePhoto).mockImplementationOnce(
    () =>
      new Promise((resolve) => {
        finish = resolve;
      }),
  );
  const view = render(<Harness />);
  await userEvent.upload(screen.getByLabelText('Choose photo'), photo());
  view.unmount();
  const late = canvas();
  finish(late);
  await waitFor(() => expect(late.width).toBe(0));
});
