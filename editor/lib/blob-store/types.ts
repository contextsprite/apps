/**
 * Interface for content-addressed binary blob storage.
 *
 * Implementations store image data (and other large binaries) outside of the
 * CRDT document, keeping only a small hash reference in block metadata.
 */
export interface BlobStore {
  /**
   * Store binary data and return a content-addressed key.
   * Calling `put` with identical data must return the same key
   * (content-addressed / idempotent).
   */
  put(data: ArrayBuffer): Promise<string>;

  /**
   * Retrieve a displayable URL for the given blob key.
   * Returns `null` if the key is not found in the store.
   *
   * Implementations may return an object URL (`URL.createObjectURL`),
   * a data URI, or a remote URL — the caller treats it as opaque.
   */
  getUrl(key: string): Promise<string | null>;

  /** Check whether a blob exists in the store. */
  has(key: string): Promise<boolean>;
}
