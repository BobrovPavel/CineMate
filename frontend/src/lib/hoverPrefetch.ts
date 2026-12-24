/** Delay before a hovered link starts prefetching, so a quick mouse sweep loads nothing. */
export const HOVER_PREFETCH_DELAY_MS = 100;

/**
 * Debounced "the pointer rests on this link" signal. `enter` arms a timer that calls
 * `onReady` once; `leave` cancels it. Framework-free so the timing is easy to test.
 */
export function createHoverPrefetch(onReady: () => void, delay = HOVER_PREFETCH_DELAY_MS) {
  let timer: ReturnType<typeof setTimeout> | null = null;
  const cancel = () => {
    if (timer !== null) {
      clearTimeout(timer);
      timer = null;
    }
  };
  return {
    enter() {
      if (timer !== null) return;
      timer = setTimeout(() => {
        timer = null;
        onReady();
      }, delay);
    },
    leave: cancel,
    cancel,
  };
}
