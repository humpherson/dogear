import { useEffect } from 'react';
import { preloadablePage } from '../../app/preloadablePage';

const dialog = preloadablePage(() => import('./ImageTextDialog'));
export const ImageTextDialog = dialog.Page;

// Code only: importing the dialog does not mount it or start an OCR worker.
export function preloadImageTextDialog() {
  void dialog.load().catch(() => {
    // A failed speculative import must not interrupt editing or prevent retry.
  });
}

export function usePreloadImageTextDialog() {
  useEffect(() => {
    const connection = (
      navigator as Navigator & { connection?: { saveData?: boolean } }
    ).connection;
    if (connection?.saveData) return;
    if (window.requestIdleCallback) {
      const id = window.requestIdleCallback(preloadImageTextDialog, {
        timeout: 1500,
      });
      return () => window.cancelIdleCallback(id);
    }
    const timer = window.setTimeout(preloadImageTextDialog, 750);
    return () => window.clearTimeout(timer);
  }, []);
}
