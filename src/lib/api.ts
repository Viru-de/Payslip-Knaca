import { auth, signOutFirebase } from './firebase.ts';

// Keep custom portal session tokens strictly in JS memory (never localStorage/sessionStorage).
let memorySessionToken: string | null = null;

export function setMemorySessionToken(token: string | null): void {
  memorySessionToken = token;
}

export function getMemorySessionToken(): string | null {
  return memorySessionToken;
}

export async function clearAllAuthState(): Promise<void> {
  memorySessionToken = null;
  if (auth.currentUser) {
    await signOutFirebase().catch(() => {});
  }
}

async function resolveBearerToken(): Promise<string | null> {
  if (memorySessionToken) return memorySessionToken;
  await auth.authStateReady();
  if (auth.currentUser) {
    return auth.currentUser.getIdToken();
  }
  return null;
}

export async function apiFetch(input: string, init: RequestInit = {}): Promise<Response> {
  const token = await resolveBearerToken();
  const headers = new Headers(init.headers);
  if (token) {
    headers.set('Authorization', `Bearer ${token}`);
  }
  if (typeof init.body === 'string' && !headers.has('Content-Type')) {
    headers.set('Content-Type', 'application/json');
  }
  return fetch(input, { ...init, headers });
}

export async function apiJson<T>(input: string, init: RequestInit = {}): Promise<T> {
  const res = await apiFetch(input, init);
  const contentType = res.headers.get('content-type') || '';
  const data = contentType.includes('application/json') ? await res.json() : null;
  if (!res.ok) {
    const message =
      (data && typeof data === 'object' && 'error' in data && typeof data.error === 'string'
        ? data.error
        : null) || `Request failed (${res.status}).`;
    throw new Error(message);
  }
  return data as T;
}

export async function downloadProtectedFile(url: string, fallbackName: string): Promise<void> {
  const res = await apiFetch(url);
  if (!res.ok) {
    const text = await res.text().catch(() => '');
    try {
      const json = JSON.parse(text) as { error?: string };
      throw new Error(json.error || `Download failed (${res.status}).`);
    } catch {
      throw new Error(`Download failed (${res.status}).`);
    }
  }
  const disposition = res.headers.get('content-disposition') || '';
  const match = disposition.match(/filename="?([^";]+)"?/i);
  const filename = match?.[1] || fallbackName;
  const blob = await res.blob();
  const blobUrl = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = blobUrl;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  a.remove();
  window.setTimeout(() => URL.revokeObjectURL(blobUrl), 5000);
}

export async function fetchProtectedBlobUrl(url: string): Promise<string> {
  const res = await apiFetch(url);
  if (!res.ok) {
    throw new Error(`Unable to load PDF preview (${res.status}).`);
  }
  const blob = await res.blob();
  return URL.createObjectURL(blob);
}
