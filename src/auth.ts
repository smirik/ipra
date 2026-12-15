// Password auth with an HMAC-signed session cookie. Passwords come from the PASSWORDS secret:
// comma-separated entries, each "label:password" or just "password" (label "user").

export type PasswordEntry = { label: string; password: string };

export function parsePasswords(raw: string | undefined): PasswordEntry[] {
  if (!raw) return [];
  return raw
    .split(",")
    .map((s) => s.trim())
    .filter(Boolean)
    .map((s) => {
      const i = s.indexOf(":");
      return i > 0 ? { label: s.slice(0, i).trim(), password: s.slice(i + 1) } : { label: "user", password: s };
    })
    .filter((e) => e.password.length > 0);
}

const enc = new TextEncoder();

async function sha256(s: string): Promise<Uint8Array> {
  return new Uint8Array(await crypto.subtle.digest("SHA-256", enc.encode(s)));
}

function equalBytes(a: Uint8Array, b: Uint8Array): boolean {
  if (a.length !== b.length) return false;
  let d = 0;
  for (let i = 0; i < a.length; i++) d |= a[i] ^ b[i];
  return d === 0;
}

// Compares against every entry (hashes are equal length) so timing does not leak which one matched.
export async function matchPassword(entries: PasswordEntry[], given: string): Promise<string | null> {
  const g = await sha256(given);
  let found: string | null = null;
  for (const e of entries) {
    if (equalBytes(await sha256(e.password), g) && found === null) found = e.label;
  }
  return found;
}

function b64url(bytes: Uint8Array): string {
  let s = "";
  for (const b of bytes) s += String.fromCharCode(b);
  return btoa(s).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}

async function hmac(secret: string, data: string): Promise<string> {
  const key = await crypto.subtle.importKey("raw", enc.encode(secret), { name: "HMAC", hash: "SHA-256" }, false, ["sign"]);
  return b64url(new Uint8Array(await crypto.subtle.sign("HMAC", key, enc.encode(data))));
}

export const SESSION_COOKIE = "ipra_session";
export const SESSION_TTL_SEC = 60 * 60 * 24 * 7;

export async function makeSession(secret: string, label: string, nowSec: number): Promise<string> {
  const payload = `${encodeURIComponent(label).replace(/\./g, "%2E")}.${nowSec + SESSION_TTL_SEC}`;
  return `${payload}.${await hmac(secret, payload)}`;
}

export async function verifySession(secret: string, token: string | null, nowSec: number): Promise<string | null> {
  if (!token) return null;
  const parts = token.split(".");
  if (parts.length !== 3) return null;
  const [label, exp, sig] = parts;
  const expected = await hmac(secret, `${label}.${exp}`);
  if (!equalBytes(enc.encode(expected), enc.encode(sig))) return null;
  if (!(Number(exp) > nowSec)) return null;
  return decodeURIComponent(label);
}

export function readCookie(header: string | null, name: string): string | null {
  if (!header) return null;
  for (const part of header.split(";")) {
    const [k, ...v] = part.trim().split("=");
    if (k === name) return v.join("=");
  }
  return null;
}

export function sessionCookie(value: string, maxAge: number): string {
  return `${SESSION_COOKIE}=${value}; Path=/; HttpOnly; Secure; SameSite=Strict; Max-Age=${maxAge}`;
}
