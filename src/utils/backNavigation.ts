import { useEffect, useRef } from 'react';

type BackHandlerEntry = {
  id: string;
  handler: () => void;
};

const backHandlerStack: BackHandlerEntry[] = [];

export function ensureInAppBackGuard() {
  if (typeof window === 'undefined') return;
  try {
    if (!window.history.state?.novaGuard) {
      window.history.pushState({ novaGuard: true, ts: Date.now() }, '');
    }
  } catch {
    // Ignore history restrictions in sandboxed environments
  }
}

export function pushBackHandler(id: string, handler: () => void) {
  const existingIdx = backHandlerStack.findIndex((entry) => entry.id === id);
  if (existingIdx !== -1) {
    backHandlerStack.splice(existingIdx, 1);
  }
  backHandlerStack.push({ id, handler });
  ensureInAppBackGuard();
}

export function removeBackHandler(id: string) {
  const idx = backHandlerStack.findIndex((entry) => entry.id === id);
  if (idx !== -1) {
    backHandlerStack.splice(idx, 1);
  }
}

export function consumeTopBackHandler(): boolean {
  const top = backHandlerStack[backHandlerStack.length - 1];
  if (!top) return false;
  top.handler();
  return true;
}

export function hasRegisteredBackHandlers(): boolean {
  return backHandlerStack.length > 0;
}

/**
 * Registers an in-app modal/overlay so pressing hardware/browser Back closes ONLY
 * that overlay instead of exiting the NOVA application.
 */
export function useBackInterceptor(active: boolean, onClose: () => void) {
  const onCloseRef = useRef(onClose);
  onCloseRef.current = onClose;
  const idRef = useRef(`back_${Math.random().toString(36).slice(2, 10)}`);

  useEffect(() => {
    const id = idRef.current;
    if (!active) {
      removeBackHandler(id);
      return;
    }

    pushBackHandler(id, () => {
      onCloseRef.current();
    });

    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        const top = backHandlerStack[backHandlerStack.length - 1];
        if (top && top.id === id) {
          e.preventDefault();
          onCloseRef.current();
        }
      }
    };
    window.addEventListener('keydown', onKeyDown);

    return () => {
      removeBackHandler(id);
      window.removeEventListener('keydown', onKeyDown);
    };
  }, [active]);
}
