import type { PercentCrop } from 'react-image-crop';

export const wholeImage: PercentCrop = {
  unit: '%',
  x: 0,
  y: 0,
  width: 100,
  height: 100,
};

export function validatePhoto(file: File) {
  if (file.size > 20 * 1024 * 1024)
    throw new Error('Choose a photo smaller than 20 MiB.');
  // Some mobile file pickers omit the MIME type. Decoding still validates it.
  if (
    !/^image\/(jpeg|png|webp)$/.test(file.type) &&
    !(file.type === '' && /\.(jpe?g|png|webp)$/i.test(file.name))
  )
    throw new Error(
      'Choose a JPEG, PNG or WebP photo. For HEIC photos, export a JPEG first.',
    );
}

export async function decodePhoto(file: File): Promise<HTMLCanvasElement> {
  validatePhoto(file);
  let bitmap: ImageBitmap;
  try {
    bitmap = await createImageBitmap(file, { imageOrientation: 'from-image' });
  } catch {
    throw new Error(
      'This photo could not be opened. Try a JPEG, PNG or WebP photo.',
    );
  }
  try {
    if (
      !bitmap.width ||
      !bitmap.height ||
      bitmap.width * bitmap.height > 32_000_000
    )
      throw new Error('Choose a photo of at most 32 megapixels.');
    const canvas = document.createElement('canvas');
    canvas.width = bitmap.width;
    canvas.height = bitmap.height;
    const context = canvas.getContext('2d');
    if (!context)
      throw new Error(
        'Your browser could not open the photo. Try another browser.',
      );
    context.drawImage(bitmap, 0, 0);
    return canvas;
  } finally {
    bitmap.close();
  }
}

export function cropPhoto(source: HTMLCanvasElement, crop: PercentCrop) {
  const x = (Math.max(0, Math.min(100, crop.x)) * source.width) / 100;
  const y = (Math.max(0, Math.min(100, crop.y)) * source.height) / 100;
  const width = Math.min(source.width - x, (crop.width * source.width) / 100);
  const height = Math.min(
    source.height - y,
    (crop.height * source.height) / 100,
  );
  if (width < 1 || height < 1)
    throw new Error('Select a larger passage or use the whole image.');
  const scale = Math.min(1, 3000 / Math.max(width, height));
  const canvas = document.createElement('canvas');
  canvas.width = Math.max(1, Math.round(width * scale));
  canvas.height = Math.max(1, Math.round(height * scale));
  const context = canvas.getContext('2d');
  if (!context) throw new Error('Your browser could not prepare the passage.');
  context.fillStyle = '#ffffff';
  context.fillRect(0, 0, canvas.width, canvas.height);
  context.drawImage(
    source,
    x,
    y,
    width,
    height,
    0,
    0,
    canvas.width,
    canvas.height,
  );
  return canvas;
}

export function photoBlob(canvas: HTMLCanvasElement): Promise<Blob> {
  return new Promise((resolve, reject) =>
    canvas.toBlob((blob) => {
      if (blob) resolve(blob);
      else reject(new Error('Your browser could not prepare the photo.'));
    }, 'image/png'),
  );
}

export type OcrProgress = { label: string; percent?: number };
export type OcrReply =
  | { type: 'ready' }
  | { type: 'progress'; progress: OcrProgress }
  | { type: 'result'; text: string }
  | { type: 'error' };

export type PreparedImageText = {
  readonly disposed: boolean;
  recognize: (
    image: Blob,
    signal: AbortSignal,
    onProgress: (progress: OcrProgress) => void,
  ) => Promise<string>;
  dispose: () => void;
};

// One owned worker tree per open photo dialog. Preparation receives no image.
// A recognition attempt consumes/disposes it so private image memory is freed.
export function prepareImageText(): PreparedImageText {
  const worker = new Worker(
    new URL('../workers/imageTextWorker.ts', import.meta.url),
    { type: 'module' },
  );
  let disposed = false,
    ready = false;
  let failure: Error | undefined;
  let resolveJob: ((text: string) => void) | undefined;
  let rejectJob: ((error: unknown) => void) | undefined;
  let progress: ((value: OcrProgress) => void) | undefined;
  let removeAbort = () => {};
  const timeoutError = () =>
    new Error('Extraction took too long. Try cropping a smaller passage.');
  let timeout = window.setTimeout(
    () => finish(undefined, timeoutError()),
    120_000,
  );
  function finish(text?: string, error?: unknown) {
    if (disposed) return;
    disposed = true;
    failure = error instanceof Error ? error : undefined;
    window.clearTimeout(timeout);
    removeAbort();
    worker.onmessage = null;
    worker.onerror = null;
    worker.terminate();
    if (error) rejectJob?.(error);
    else resolveJob?.(text || '');
    resolveJob = undefined;
    rejectJob = undefined;
    progress = undefined;
  }
  worker.onmessage = ({ data }: MessageEvent<OcrReply>) => {
    if (data.type === 'ready') {
      ready = true;
      if (resolveJob) progress?.({ label: 'Reading your passage…' });
    } else if (data.type === 'progress') progress?.(data.progress);
    else if (data.type === 'result') finish(data.text);
    else
      finish(
        undefined,
        new Error(
          'Text extraction failed. Try another photo or type the words yourself.',
        ),
      );
  };
  worker.onerror = (event) => {
    event.preventDefault();
    finish(
      undefined,
      new Error(
        'Text recognition could not load. Check your connection and try again.',
      ),
    );
  };
  const base = new URL(
    `${import.meta.env.BASE_URL}ocr/`,
    window.location.origin,
  ).href;
  try {
    worker.postMessage({ type: 'prepare', base });
  } catch (error) {
    finish(undefined, error);
  }
  return {
    get disposed() {
      return disposed;
    },
    recognize(image, signal, onProgress) {
      signal.throwIfAborted();
      if (disposed)
        return Promise.reject(
          failure || new Error('Text recognition was cancelled.'),
        );
      if (resolveJob)
        return Promise.reject(
          new Error('Text recognition is already running.'),
        );
      return new Promise((resolve, reject) => {
        resolveJob = resolve;
        rejectJob = reject;
        progress = onProgress;
        window.clearTimeout(timeout);
        timeout = window.setTimeout(
          () => finish(undefined, timeoutError()),
          120_000,
        );
        const abort = () => finish(undefined, signal.reason);
        signal.addEventListener('abort', abort, { once: true });
        removeAbort = () => signal.removeEventListener('abort', abort);
        onProgress({
          label: ready
            ? 'Reading your passage…'
            : 'Loading English text recognition…',
        });
        try {
          worker.postMessage({ type: 'recognize', image });
        } catch (error) {
          finish(undefined, error);
        }
      });
    },
    dispose: () =>
      finish(
        undefined,
        new DOMException('Text recognition cancelled.', 'AbortError'),
      ),
  };
}

export function extractImageText(
  image: Blob,
  signal: AbortSignal,
  onProgress: (progress: OcrProgress) => void,
  prepared?: PreparedImageText,
): Promise<string> {
  signal.throwIfAborted();
  const session =
    prepared && !prepared.disposed ? prepared : prepareImageText();
  return session.recognize(image, signal, onProgress);
}
