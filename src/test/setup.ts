import '@testing-library/jest-dom/vitest';
import { cleanup } from '@testing-library/react';
import { afterEach, beforeEach, vi } from 'vitest';
// Unit tests must not inherit a real Google key or change UI based on local config.
// Provider-specific tests explicitly opt in with a fake key.
beforeEach(() => {
  // jsdom has no viewport; real scroll behavior is covered by browser tests.
  vi.stubGlobal('scrollTo', vi.fn());
  vi.stubEnv('VITE_GOOGLE_BOOKS_API_KEY', '');
});
afterEach(() => {
  cleanup();
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
});
