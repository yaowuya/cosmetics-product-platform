import { ApiError, readResponse, sameOriginApiPath } from '../../shared/contracts.ts';
import { rejectVisitor, verifyVisitor, visitorGeneration } from './visitor-access.ts';

/** Resolve the original same-origin public API family. */
export function publicPath(path: string): string {
  return sameOriginApiPath(path, '/api/public/');
}

/** Use the browser's scoped cookie with a fresh, non-redirected protected read. */
export function publicRequestOptions(signal?: AbortSignal): RequestInit {
  return { method: 'GET', credentials: 'same-origin', cache: 'no-store', redirect: 'error', ...(signal && { signal }) };
}

/** Only read protected content after verification and discard a response from a past visit. */
export async function publicGet<T>(path: string, signal?: AbortSignal): Promise<T | undefined> {
  const endpoint = publicPath(path);
  if (!await verifyVisitor()) throw new ApiError(401, 'visitor_session_required', '请登录查看产品目录');
  if (signal?.aborted) return undefined;
  const generation = visitorGeneration();
  const response = await fetch(endpoint, publicRequestOptions(signal));
  if (generation !== visitorGeneration() || signal?.aborted) return undefined;
  if (response.status === 401) rejectVisitor(generation);
  const value = await readResponse<T>(response);
  if (generation !== visitorGeneration() || signal?.aborted) return undefined;
  return value;
}
