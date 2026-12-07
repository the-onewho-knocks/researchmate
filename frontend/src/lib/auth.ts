const KEY = "strawberry.auth";

function encode(value: string): string {
  const bytes = new TextEncoder().encode(value);
  let binary = "";
  for (const byte of bytes) binary += String.fromCharCode(byte);
  return btoa(binary);
}

function read(): string | null {
  try {
    return sessionStorage.getItem(KEY);
  } catch {
    return null;
  }
}

/** `Authorization` header for the stored credentials, or null when logged out. */
export function getAuthHeader(): string | null {
  const token = read();
  return token ? `Basic ${token}` : null;
}

export function saveCredentials(username: string, password: string): void {
  try {
    sessionStorage.setItem(KEY, encode(`${username}:${password}`));
  } catch {
    /* storage can be unavailable; the user will be asked to sign in again */
  }
}

export function clearCredentials(): void {
  try {
    sessionStorage.removeItem(KEY);
  } catch {
    /* nothing to clear */
  }
}

export function hasCredentials(): boolean {
  return read() !== null;
}
