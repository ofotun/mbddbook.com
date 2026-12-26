/** Token hashing and random secrets. Never log raw tokens. */

export function randomToken(bytes = 32) {
  const arr = new Uint8Array(bytes);
  crypto.getRandomValues(arr);
  return base64UrlEncodeBytes(arr);
}

export async function sha256Hex(value) {
  const data = new TextEncoder().encode(String(value));
  const digest = await crypto.subtle.digest("SHA-256", data);
  return hexEncode(new Uint8Array(digest));
}

export async function hashToken(rawToken, pepper) {
  if (!pepper) throw new Error("TOKEN_PEPPER is required");
  return sha256Hex(String(pepper) + ":" + String(rawToken));
}

export async function hashEmail(email, pepper) {
  if (!pepper) throw new Error("TOKEN_PEPPER is required");
  return sha256Hex(String(pepper) + ":email:" + normaliseEmail(email));
}

export function normaliseEmail(email) {
  return String(email || "")
    .trim()
    .toLowerCase();
}

export function isValidEmail(email) {
  return /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(normaliseEmail(email));
}

export function nowSeconds() {
  return Math.floor(Date.now() / 1000);
}

function hexEncode(bytes) {
  let out = "";
  for (let i = 0; i < bytes.length; i++) {
    out += bytes[i].toString(16).padStart(2, "0");
  }
  return out;
}

function base64UrlEncodeBytes(bytes) {
  let binary = "";
  for (let i = 0; i < bytes.length; i++) {
    binary += String.fromCharCode(bytes[i]);
  }
  return btoa(binary).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/g, "");
}
