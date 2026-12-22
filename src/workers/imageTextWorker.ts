import { createWorker, OEM } from 'tesseract.js';
import type { OcrReply } from '../services/imageTextService';

const reply = (message: OcrReply) => self.postMessage(message);

self.onmessage = async ({
  data,
}: MessageEvent<{ image: Blob; base: string }>) => {
  const { image, base } = data;
  try {
    reply({
      type: 'progress',
      progress: { label: 'Loading English text recognition…' },
    });
    const worker = await createWorker('eng', OEM.LSTM_ONLY, {
      workerPath: `${base}worker.min.js`,
      corePath: base,
      langPath: base.replace(/\/$/, ''),
      workerBlobURL: false,
      cacheMethod: 'none',
      logger: ({ status, progress }) => {
        if (status === 'recognizing text')
          reply({
            type: 'progress',
            progress: {
              label: 'Reading your passage…',
              percent: Math.round(progress * 100),
            },
          });
      },
      // Initialization errors can precede createWorker resolving. Report them
      // immediately so the owner can terminate this entire worker tree.
      errorHandler: () => reply({ type: 'error' }),
    });
    try {
      const { data: result } = await worker.recognize(image);
      reply({ type: 'result', text: result.text.trim() });
    } finally {
      await worker.terminate();
    }
  } catch {
    reply({ type: 'error' });
  }
};
