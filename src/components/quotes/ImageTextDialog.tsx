import { useEffect, useId, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { ReactCrop, type PercentCrop } from 'react-image-crop';
import { Camera, ImagePlus } from 'lucide-react';
import 'react-image-crop/dist/ReactCrop.css';
import {
  cropPhoto,
  decodePhoto,
  extractImageText,
  photoBlob,
  prepareImageText,
  type PreparedImageText,
  wholeImage,
  type OcrProgress,
} from '../../services/imageTextService';
import { Spinner } from '../ui/LoadingIndicator';

export default function ImageTextDialog({
  onClose,
  onResult,
}: {
  onClose: () => void;
  onResult: (text: string, mode?: 'append' | 'replace') => boolean;
}) {
  const id = useId();
  const dialog = useRef<HTMLDialogElement>(null);
  const source = useRef<HTMLCanvasElement | null>(null);
  const objectUrl = useRef('');
  const generation = useRef(0);
  const task = useRef<AbortController | null>(null);
  const prepared = useRef<PreparedImageText | null>(null);
  const focusChooser = useRef(false);
  const [url, setUrl] = useState('');
  const [crop, setCrop] = useState<PercentCrop>(wholeImage);
  const [busy, setBusy] = useState(false);
  const [progress, setProgress] = useState<OcrProgress>({
    label: 'Opening photo…',
  });
  const [error, setError] = useState('');
  const [result, setResult] = useState('');

  function warmUp() {
    try {
      prepared.current = prepareImageText();
    } catch {
      prepared.current = null;
    } // A failed warm-up must not block selection.
  }

  useEffect(() => {
    const element = dialog.current!;
    const previousFocus = document.activeElement as HTMLElement | null;
    const overflow = document.body.style.overflow;
    element.showModal();
    document.body.style.overflow = 'hidden';
    warmUp();
    return () => {
      // This counter invalidates async work; it is deliberately read at cleanup.
      // eslint-disable-next-line react-hooks/exhaustive-deps
      generation.current++;
      task.current?.abort();
      prepared.current?.dispose();
      element.close();
      document.body.style.overflow = overflow;
      previousFocus?.focus();
      if (objectUrl.current) URL.revokeObjectURL(objectUrl.current);
      if (source.current) source.current.width = source.current.height = 0;
    };
  }, []);

  useEffect(() => {
    if (!url && focusChooser.current) {
      focusChooser.current = false;
      dialog.current
        ?.querySelector<HTMLInputElement>('input[type="file"]')
        ?.focus();
    }
  }, [url]);

  function clearPhoto() {
    generation.current++;
    task.current?.abort();
    prepared.current?.dispose();
    prepared.current = null;
    if (objectUrl.current) URL.revokeObjectURL(objectUrl.current);
    objectUrl.current = '';
    if (source.current) source.current.width = source.current.height = 0;
    source.current = null;
    focusChooser.current = true;
    setUrl('');
    setCrop({ ...wholeImage });
    setResult('');
    setError('');
    setBusy(false);
    warmUp();
  }

  async function showPhoto(canvas: HTMLCanvasElement, token: number) {
    try {
      if (token !== generation.current) return;
      const blob = await photoBlob(canvas);
      if (token !== generation.current) return;
      const nextUrl = URL.createObjectURL(blob);
      if (objectUrl.current) URL.revokeObjectURL(objectUrl.current);
      if (source.current) source.current.width = source.current.height = 0;
      source.current = canvas;
      objectUrl.current = nextUrl;
      setUrl(nextUrl);
      setCrop({ ...wholeImage });
    } finally {
      if (source.current !== canvas) canvas.width = canvas.height = 0;
    }
  }

  async function choose(file?: File) {
    if (!file) return;
    const token = ++generation.current;
    task.current?.abort();
    setError('');
    setResult('');
    setProgress({ label: 'Opening photo…' });
    setBusy(true);
    try {
      const canvas = await decodePhoto(file);
      await showPhoto(canvas, token);
    } catch (cause) {
      if (token === generation.current)
        setError(
          cause instanceof Error
            ? cause.message
            : 'This photo could not be opened. Try another photo.',
        );
    } finally {
      if (token === generation.current) setBusy(false);
    }
  }

  async function extract() {
    if (!source.current) return;
    const token = ++generation.current;
    const controller = new AbortController();
    task.current = controller;
    setBusy(true);
    setError('');
    setProgress({ label: 'Preparing your passage…' });
    let canvas: HTMLCanvasElement | undefined;
    try {
      canvas = cropPhoto(source.current, crop);
      const blob = await photoBlob(canvas);
      controller.signal.throwIfAborted();
      const text = await extractImageText(
        blob,
        controller.signal,
        (value) => {
          if (token === generation.current) setProgress(value);
        },
        prepared.current || undefined,
      );
      if (token !== generation.current) return;
      if (!text)
        setError('No text was found. Adjust the crop or try a clearer photo.');
      else if (!onResult(text)) setResult(text);
    } catch (cause) {
      if (token === generation.current && !controller.signal.aborted)
        setError(
          cause instanceof Error
            ? cause.message
            : 'Text extraction failed. Try a clearer photo or type the words yourself.',
        );
    } finally {
      if (canvas) canvas.width = canvas.height = 0;
      if (token === generation.current) setBusy(false);
    }
  }

  return createPortal(
    <dialog
      ref={dialog}
      className="image-text-dialog"
      aria-labelledby={`${id}-title`}
      aria-describedby={`${id}-help`}
      onCancel={(event) => {
        event.preventDefault();
        onClose();
      }}
      onClose={(event) => {
        // Strict Mode replays setup/cleanup in development. A close event from
        // cleanup may arrive after showModal() has already reopened the dialog.
        if (!event.currentTarget.open) onClose();
      }}
    >
      <header className="image-text-heading">
        <h2 id={`${id}-title`}>Extract text from image</h2>
        <p id={`${id}-help`} className="hint">
          {result
            ? 'Your field already has text. Choose how to insert this passage.'
            : 'Select the passage you want to keep.'}
        </p>
      </header>
      <div
        className={`image-text-body ${!url && !result ? 'image-text-empty' : ''}`}
      >
        {!result && !url && (
          <div className="image-text-tools">
            <label className="image-text-file secondary">
              <ImagePlus size={40} aria-hidden="true" />
              Choose photo
              <input
                type="file"
                accept="image/jpeg,image/png,image/webp"
                disabled={busy}
                onChange={(event) => {
                  void choose(event.target.files?.[0]);
                  event.target.value = '';
                }}
              />
            </label>
            <label className="image-text-file secondary">
              <Camera size={40} aria-hidden="true" />
              Take photo
              <input
                type="file"
                accept="image/*"
                capture="environment"
                disabled={busy}
                onChange={(event) => {
                  void choose(event.target.files?.[0]);
                  event.target.value = '';
                }}
              />
            </label>
          </div>
        )}
        {result ? (
          <>
            <label htmlFor={`${id}-result`}>Extracted text</label>
            <textarea id={`${id}-result`} value={result} readOnly rows={8} />
          </>
        ) : url ? (
          <div className="image-text-preview">
            <div className="image-text-crop">
              <ReactCrop
                crop={crop}
                onChange={(_, percent) => setCrop(percent)}
                disabled={busy}
                keepSelection
                minWidth={24}
                minHeight={24}
                ariaLabels={{
                  cropArea: 'Selected passage. Use arrow keys to move.',
                  nwDragHandle: 'Resize top left',
                  nDragHandle: 'Resize top',
                  neDragHandle: 'Resize top right',
                  eDragHandle: 'Resize right',
                  seDragHandle: 'Resize bottom right',
                  sDragHandle: 'Resize bottom',
                  swDragHandle: 'Resize bottom left',
                  wDragHandle: 'Resize left',
                }}
              >
                <img
                  src={url}
                  alt="Photo to extract text from"
                  draggable={false}
                />
              </ReactCrop>
            </div>
          </div>
        ) : null}
        <div role="status" aria-live="polite" className="image-text-status">
          {busy && (
            <p>
              <Spinner /> {progress.label}{' '}
              {progress.percent !== undefined && `${progress.percent}%`}
            </p>
          )}
          {error && <p className="field-error">{error}</p>}
        </div>
      </div>
      <footer className="image-text-footer">
        {url && !result && (
          <>
            <button type="button" className="secondary" onClick={clearPhoto}>
              Clear
            </button>
            <span className="image-text-divider" aria-hidden="true" />
          </>
        )}
        <button type="button" className="secondary" onClick={onClose}>
          {result ? 'Discard' : 'Cancel'}
        </button>
        {result ? (
          <>
            <button
              type="button"
              className="secondary"
              onClick={() => onResult(result, 'append')}
            >
              Append
            </button>
            <button type="button" onClick={() => onResult(result, 'replace')}>
              Replace
            </button>
          </>
        ) : (
          <button
            type="button"
            disabled={!url || busy}
            onClick={() => void extract()}
          >
            Extract text
          </button>
        )}
      </footer>
    </dialog>,
    document.body,
  );
}
