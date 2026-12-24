export type { BlobStore } from "./types";

import type { BlobStore } from "./types";

// ── Module-level blob store (follows the setUrlResolver pattern) ────

let _blobStore: BlobStore | null = null;

/** Register a blob store for the editor to use for image storage. */
export function setBlobStore(store: BlobStore | null): void {
  _blobStore = store;
}

/** Get the currently registered blob store (if any). */
export function getBlobStore(): BlobStore | null {
  return _blobStore;
}

// ── Blob reference helpers ──────────────────────────────────────────

/** Prefix used for blob-store references in metadata.src. */
const BLOB_REF_PREFIX = "blxblob:";

/** Check whether a `src` value is a blob-store reference. */
export function isBlobRef(src: unknown): boolean {
  return typeof src === "string" && src.startsWith(BLOB_REF_PREFIX);
}

/** Build a blob reference string from a SHA-256 hex digest. */
export function makeBlobRef(sha256Hex: string): string {
  return `${BLOB_REF_PREFIX}${sha256Hex}`;
}

/** Extract the hash portion from a blob reference string. */
export function blobRefHash(ref: string): string {
  return ref.slice(BLOB_REF_PREFIX.length);
}

/**
 * Resolve a `src` string to a displayable URL.
 *
 * - Regular URLs / data URIs are returned as-is.
 * - Blob references (`blxblob:…`) are resolved through the registered
 *   blob store. Returns `null` if the store is missing or the key is
 *   not found.
 */
export async function resolveBlobSrc(
  src: unknown,
): Promise<string | null> {
  const srcStr = String(src);
  if (!isBlobRef(srcStr)) return srcStr;
  if (!_blobStore) return null;
  return _blobStore.getUrl(srcStr);
}

/**
 * Store a file's contents in the blob store (if one is registered) and
 * return the blob reference key. Falls back to a base64 data URI when
 * no blob store is available.
 */
export async function storeFileAsBlob(file: File): Promise<string> {
  if (_blobStore) {
    const buffer = await readFileAsArrayBuffer(file);
    return _blobStore.put(buffer);
  }
  // Fallback: convert to data URI (legacy behaviour)
  return new Promise<string>((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(reader.result as string);
    reader.onerror = () => reject(reader.error);
    reader.readAsDataURL(file);
  });
}

/** Read a File as an ArrayBuffer (works in jsdom where File.arrayBuffer may be missing). */
function readFileAsArrayBuffer(file: File): Promise<ArrayBuffer> {
  if (typeof file.arrayBuffer === "function") {
    return file.arrayBuffer();
  }
  return new Promise<ArrayBuffer>((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(reader.result as ArrayBuffer);
    reader.onerror = () => reject(reader.error);
    reader.readAsArrayBuffer(file);
  });
}

// ── SHA-256 hashing utility ─────────────────────────────────────────

/**
 * Compute the SHA-256 hex digest of an ArrayBuffer.
 * Uses the Web Crypto API (available in browsers and Node 18+).
 */
export async function sha256Hex(data: ArrayBuffer): Promise<string> {
  const hashBuffer = await crypto.subtle.digest("SHA-256", data);
  const bytes = new Uint8Array(hashBuffer);
  let hex = "";
  for (let i = 0; i < bytes.length; i++) {
    hex += bytes[i].toString(16).padStart(2, "0");
  }
  return hex;
}
