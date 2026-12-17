import { readResponse, sameOriginApiPath } from '../../shared/contracts.ts';

/** Resolve the original same-origin public API family. */
export function publicPath(path: string): string {
  return sameOriginApiPath(path, '/api/public/');
}

/** Request the latest published JSON without an admin or legacy visitor cookie. */
export function publicRequestOptions(signal?: AbortSignal): RequestInit {
  return { method: 'GET', credentials: 'omit', cache: 'no-store', redirect: 'error', ...(signal && { signal }) };
}

/** Fetch published content directly; ignore work that outlived its page. */
export async function publicGet<T>(path: string, signal?: AbortSignal): Promise<T | undefined> {
  const endpoint = publicPath(path);
  if (signal?.aborted) return undefined;
  const response = await fetch(endpoint, publicRequestOptions(signal));
  if (signal?.aborted) return undefined;
  const value = await readResponse<T>(response);
  return signal?.aborted ? undefined : value;
}
