import { useEffect, useRef } from 'react';

// Protected routes remount on identity change. Late mutations from the old
// view must not repopulate cleared private caches or navigate the new account.
export function useActiveView() {
  const active = useRef(false);
  useEffect(() => {
    active.current = true;
    return () => {
      active.current = false;
    };
  }, []);
  return active;
}
