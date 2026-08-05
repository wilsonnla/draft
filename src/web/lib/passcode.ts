const STORAGE_KEY = 'draft-war-room-passcode';

/**
 * Resolves the party passcode from the URL, falling back to whatever we
 * stored last time.
 *
 * Putting `?key=...` in the shared link means nobody has to type anything —
 * you paste one URL into the group chat and it just works. We stash it so a
 * refresh, or navigating between /board and /phone, doesn't prompt again.
 */
export function getPasscode(): string | null {
  const fromUrl = new URLSearchParams(window.location.search).get('key');
  if (fromUrl) {
    window.localStorage.setItem(STORAGE_KEY, fromUrl);
    return fromUrl;
  }
  return window.localStorage.getItem(STORAGE_KEY);
}

export function setPasscode(passcode: string): void {
  window.localStorage.setItem(STORAGE_KEY, passcode);
}

export function clearPasscode(): void {
  window.localStorage.removeItem(STORAGE_KEY);
}

/** Authenticated fetch helper for the JSON API. */
export async function apiFetch<T>(
  path: string,
  options: RequestInit = {},
): Promise<T> {
  const passcode = getPasscode() ?? '';
  const response = await fetch(path, {
    ...options,
    headers: {
      'Content-Type': 'application/json',
      'x-party-key': passcode,
      ...options.headers,
    },
  });

  if (!response.ok) {
    const body = (await response.json().catch(() => ({}))) as { error?: string };
    throw new Error(body.error ?? `Request failed: ${response.status}`);
  }
  return (await response.json()) as T;
}
