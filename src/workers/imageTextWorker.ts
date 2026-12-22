import { createWorker, OEM, type Worker as OcrWorker } from 'tesseract.js';
import englishPackage from '@tesseract.js-data/eng/package.json';
import tesseractPackage from 'tesseract.js/package.json';
import type { OcrReply } from '../services/imageTextService';

const reply = (message: OcrReply) => self.postMessage(message);
let engine: Promise<OcrWorker> | undefined;
type Request =
  { type: 'prepare'; base: string } | { type: 'recognize'; image: Blob };

self.onmessage = async ({ data }: MessageEvent<Request>) => {
  try {
    if (data.type === 'prepare') {
      const { base } = data;
      engine = createWorker('eng', OEM.LSTM_ONLY, {
        workerPath: `${base}worker.min.js`,
        corePath: base,
        langPath: base.replace(/\/$/, ''),
        workerBlobURL: false,
        // Only the public model is persisted. No images or OCR output enter IDB.
        cacheMethod: 'write',
        cachePath: `dogear-eng-best-int-${englishPackage.version}-tesseract-${tesseractPackage.version}`,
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
        errorHandler: () => reply({ type: 'error' }),
      });
      await engine;
      reply({ type: 'ready' });
    } else {
      if (!engine) throw new Error('Text recognition is not prepared.');
      const worker = await engine;
      try {
        const { data: result } = await worker.recognize(data.image);
        reply({ type: 'result', text: result.text.trim() });
      } finally {
        await worker.terminate();
      }
    }
  } catch {
    reply({ type: 'error' });
  }
};
