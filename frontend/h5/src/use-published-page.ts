import { onActivated, onBeforeUnmount, onDeactivated, onMounted, ref } from 'vue';
import { ApiError, message, type Body, type PublicPage } from '../../shared/contracts.ts';
import { publicGet } from './public-api.ts';

export const MAX_OPENING_RETRIES = 5;
export const OPENING_RETRY_DELAY_MS = 1000;

// Leaving a cached tab also releases an outstanding retry delay.
function waitForRetry(signal: AbortSignal) {
  return new Promise<void>(resolve => {
    const timer = setTimeout(finish, OPENING_RETRY_DELAY_MS);
    function finish() {
      clearTimeout(timer);
      signal.removeEventListener('abort', finish);
      resolve();
    }
    signal.addEventListener('abort', finish, { once: true });
  });
}

async function readOnOpen<T>(path: string, signal: AbortSignal) {
  for (let attempt = 0; ; attempt++) {
    try {
      return await publicGet<T>(path, signal, attempt === 0 ? 'default' : 'reload');
    } catch (cause) {
      const missing = cause instanceof ApiError && (cause.status === 404 || cause.status === 410);
      if (signal.aborted || missing || attempt >= MAX_OPENING_RETRIES) throw cause;
      await waitForRetry(signal);
      if (signal.aborted) throw cause;
    }
  }
}

/** Scope first-load requests to the page, allowing a list to supply its own shorter-lived signal. */
export function useOpeningGet() {
  const lifetime = new AbortController();
  onBeforeUnmount(() => lifetime.abort());
  return function get<T>(path: string, signal = lifetime.signal) {
    return readOnOpen<T>(path, signal);
  };
}

/** Retry foreground page loads and keep rendered content during a tab's background refresh. */
export function usePublishedPage(page: 'home' | 'contact') {
  const body = ref<Body>({});
  const loading = ref(true);
  const error = ref('');
  let pending: AbortController | undefined;

  async function load(quiet = false) {
    if (pending) return;
    const request = new AbortController();
    pending = request;
    if (!quiet) {
      loading.value = true;
      error.value = '';
    }
    try {
      const get = quiet ? publicGet : readOnOpen;
      const next = (await get<PublicPage>(`/api/public/pages/${page}`, request.signal))?.body ?? {};
      if (request.signal.aborted) return;
      // Keep the same poster source array when the server returns the same publication.
      if (JSON.stringify(next) !== JSON.stringify(body.value)) body.value = next;
    } catch (cause) {
      if (!request.signal.aborted && !quiet) error.value = message(cause);
    } finally {
      if (pending === request) {
        loading.value = false;
        pending = undefined;
      }
    }
  }

  function cancel() {
    pending?.abort();
    pending = undefined;
  }

  onMounted(() => void load());
  onActivated(() => void load(!loading.value && !error.value));
  onDeactivated(cancel);
  onBeforeUnmount(cancel);
  return { body, loading, error, retry: () => load() };
}
