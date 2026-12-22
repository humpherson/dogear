import { afterEach, expect, it, vi } from 'vitest';
import {
  cropPhoto,
  decodePhoto,
  extractImageText,
  validatePhoto,
  wholeImage,
  type OcrReply,
} from '../services/imageTextService';

afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

it('rejects unsupported and oversized photos before decoding', () => {
  expect(() =>
    validatePhoto(new File(['x'], 'page.heic', { type: 'image/heic' })),
  ).toThrow(/JPEG/);
  const file = new File(['x'], 'page.jpg', { type: 'image/jpeg' });
  Object.defineProperty(file, 'size', { value: 21 * 1024 * 1024 });
  expect(() => validatePhoto(file)).toThrow(/20 MiB/);
  expect(() => validatePhoto(new File(['x'], 'page.png'))).not.toThrow();
});

it('rejects excessive decoded dimensions and closes the bitmap', async () => {
  const close = vi.fn();
  vi.stubGlobal(
    'createImageBitmap',
    vi.fn().mockResolvedValue({ width: 8000, height: 8000, close }),
  );
  await expect(
    decodePhoto(new File(['x'], 'page.jpg', { type: 'image/jpeg' })),
  ).rejects.toThrow(/32 megapixels/);
  expect(close).toHaveBeenCalledOnce();
});

it('maps a percentage crop to source pixels and downscales without upscaling', () => {
  const drawImage = vi.fn();
  vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue({
    drawImage,
    fillRect: vi.fn(),
  } as unknown as CanvasRenderingContext2D);
  const source = document.createElement('canvas');
  source.width = 8000;
  source.height = 4000;
  const result = cropPhoto(source, {
    unit: '%',
    x: 25,
    y: 25,
    width: 50,
    height: 50,
  });
  expect([result.width, result.height]).toEqual([3000, 1500]);
  expect(drawImage).toHaveBeenLastCalledWith(
    source,
    2000,
    1000,
    4000,
    2000,
    0,
    0,
    3000,
    1500,
  );
  source.width = 200;
  source.height = 100;
  expect(cropPhoto(source, wholeImage).width).toBe(200);
  expect(() => cropPhoto(source, { ...wholeImage, width: 0 })).toThrow(
    /larger passage/,
  );
});

class MockWorker {
  static instance: MockWorker;
  constructor() {
    MockWorker.instance = this;
  }
  terminate = vi.fn();
  postMessage = vi.fn();
  onmessage?: (message: { data: OcrReply }) => void;
  onerror?: (event: { preventDefault: () => void }) => void;
}

it('cancels the owned worker during initialization and ignores late results', async () => {
  vi.stubGlobal('Worker', MockWorker);
  const controller = new AbortController();
  const promise = extractImageText(new Blob(), controller.signal, vi.fn());
  controller.abort();
  await expect(promise).rejects.toMatchObject({ name: 'AbortError' });
  expect(MockWorker.instance.terminate).toHaveBeenCalledOnce();
});

it('reports progress and disposes of workers on success and failure', async () => {
  vi.stubGlobal('Worker', MockWorker);
  const progress = vi.fn();
  const promise = extractImageText(
    new Blob(),
    new AbortController().signal,
    progress,
  );
  const worker = MockWorker.instance;
  worker.onmessage?.({
    data: { type: 'progress', progress: { label: 'Reading', percent: 40 } },
  });
  worker.onmessage?.({ data: { type: 'result', text: 'A passage.' } });
  await expect(promise).resolves.toBe('A passage.');
  expect(progress).toHaveBeenCalledWith({ label: 'Reading', percent: 40 });
  expect(worker.terminate).toHaveBeenCalledOnce();
  const failure = extractImageText(
    new Blob(),
    new AbortController().signal,
    progress,
  );
  MockWorker.instance.onmessage?.({ data: { type: 'error' } });
  await expect(failure).rejects.toThrow(/Text extraction failed/);
  expect(MockWorker.instance.terminate).toHaveBeenCalledOnce();
});

it('bounds stalled extraction and disposes of its worker', async () => {
  vi.useFakeTimers();
  try {
    vi.stubGlobal('Worker', MockWorker);
    const promise = extractImageText(
      new Blob(),
      new AbortController().signal,
      vi.fn(),
    );
    const rejection = expect(promise).rejects.toThrow(/too long/);
    await vi.advanceTimersByTimeAsync(120_000);
    await rejection;
    expect(MockWorker.instance.terminate).toHaveBeenCalledOnce();
  } finally {
    vi.useRealTimers();
  }
});
