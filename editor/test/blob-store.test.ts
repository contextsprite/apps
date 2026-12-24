import { describe, it, expect, beforeEach, afterEach } from "vitest";
import {
  setBlobStore,
  getBlobStore,
  isBlobRef,
  makeBlobRef,
  blobRefHash,
  resolveBlobSrc,
  storeFileAsBlob,
  sha256Hex,
} from "../lib/blob-store";
import type { BlobStore } from "../lib/blob-store";

// ── sha256Hex ──────────────────────────────────────────────────────

describe("sha256Hex", () => {
  it("returns a 64-char hex string", async () => {
    const data = new TextEncoder().encode("hello world").buffer as ArrayBuffer;
    const hash = await sha256Hex(data);
    expect(hash).toHaveLength(64);
    expect(hash).toMatch(/^[0-9a-f]{64}$/);
  });

  it("returns consistent hash for same input", async () => {
    const data = new TextEncoder().encode("hello").buffer as ArrayBuffer;
    const a = await sha256Hex(data);
    const b = await sha256Hex(data);
    expect(a).toBe(b);
  });

  it("returns different hashes for different inputs", async () => {
    const a = await sha256Hex(new TextEncoder().encode("a").buffer as ArrayBuffer);
    const b = await sha256Hex(new TextEncoder().encode("b").buffer as ArrayBuffer);
    expect(a).not.toBe(b);
  });
});

// ── Blob reference helpers ─────────────────────────────────────────

describe("blob reference helpers", () => {
  it("isBlobRef identifies blob references", () => {
    expect(isBlobRef("blxblob:abc123")).toBe(true);
    expect(isBlobRef("blxblob:")).toBe(true);
    expect(isBlobRef("https://example.com/img.png")).toBe(false);
    expect(isBlobRef("data:image/png;base64,abc")).toBe(false);
    expect(isBlobRef("")).toBe(false);
  });

  it("makeBlobRef creates a proper reference", () => {
    expect(makeBlobRef("abc123")).toBe("blxblob:abc123");
  });

  it("blobRefHash extracts hash from reference", () => {
    expect(blobRefHash("blxblob:abc123")).toBe("abc123");
    expect(blobRefHash("blxblob:")).toBe("");
  });

  it("makeBlobRef and blobRefHash are inverse operations", () => {
    const hash = "deadbeef1234";
    expect(blobRefHash(makeBlobRef(hash))).toBe(hash);
  });
});

// ── Module-level store ─────────────────────────────────────────────

describe("setBlobStore / getBlobStore", () => {
  afterEach(() => {
    setBlobStore(null);
  });

  it("starts with no blob store", () => {
    expect(getBlobStore()).toBeNull();
  });

  it("can set and retrieve a blob store", () => {
    const store: BlobStore = {
      put: async () => "blxblob:test",
      getUrl: async () => "http://example.com",
      has: async () => true,
    };
    setBlobStore(store);
    expect(getBlobStore()).toBe(store);
  });

  it("can clear the blob store", () => {
    const store: BlobStore = {
      put: async () => "blxblob:test",
      getUrl: async () => "http://example.com",
      has: async () => true,
    };
    setBlobStore(store);
    setBlobStore(null);
    expect(getBlobStore()).toBeNull();
  });
});

// ── resolveBlobSrc ─────────────────────────────────────────────────

describe("resolveBlobSrc", () => {
  afterEach(() => {
    setBlobStore(null);
  });

  it("returns plain URLs as-is", async () => {
    const url = "https://example.com/cat.jpg";
    expect(await resolveBlobSrc(url)).toBe(url);
  });

  it("returns data URIs as-is", async () => {
    const dataUri = "data:image/png;base64,abc123";
    expect(await resolveBlobSrc(dataUri)).toBe(dataUri);
  });

  it("returns null for blob refs when no store is set", async () => {
    expect(await resolveBlobSrc("blxblob:abc123")).toBeNull();
  });

  it("resolves blob refs through the store", async () => {
    const store: BlobStore = {
      put: async () => "blxblob:abc",
      getUrl: async (key) => key === "blxblob:abc" ? "blob:http://localhost/1234" : null,
      has: async () => true,
    };
    setBlobStore(store);
    expect(await resolveBlobSrc("blxblob:abc")).toBe("blob:http://localhost/1234");
  });

  it("returns null when store does not have the blob", async () => {
    const store: BlobStore = {
      put: async () => "blxblob:abc",
      getUrl: async () => null,
      has: async () => false,
    };
    setBlobStore(store);
    expect(await resolveBlobSrc("blxblob:unknown")).toBeNull();
  });
});

// ── storeFileAsBlob ────────────────────────────────────────────────

describe("storeFileAsBlob", () => {
  afterEach(() => {
    setBlobStore(null);
  });

  it("uses blob store when available", async () => {
    const store: BlobStore = {
      put: async () => "blxblob:deadbeef",
      getUrl: async () => null,
      has: async () => false,
    };
    setBlobStore(store);

    const file = new File(["hello"], "test.png", { type: "image/png" });
    const result = await storeFileAsBlob(file);
    expect(result).toBe("blxblob:deadbeef");
  });

  it("falls back to data URI when no store", async () => {
    const file = new File(["hello"], "test.png", { type: "image/png" });
    const result = await storeFileAsBlob(file);
    expect(result).toMatch(/^data:image\/png;base64,/);
  });
});

// ── Integration: custom BlobStore implementation ───────────────────

describe("custom BlobStore implementation", () => {
  afterEach(() => {
    setBlobStore(null);
  });

  it("works with an in-memory blob store", async () => {
    // This demonstrates that any implementation works — not just IndexedDB
    const storage = new Map<string, ArrayBuffer>();

    const memoryStore: BlobStore = {
      async put(data: ArrayBuffer) {
        const hash = await sha256Hex(data);
        const key = makeBlobRef(hash);
        storage.set(key, data);
        return key;
      },
      async getUrl(key: string) {
        const data = storage.get(key);
        if (!data) return null;
        const blob = new Blob([data]);
        return URL.createObjectURL(blob);
      },
      async has(key: string) {
        return storage.has(key);
      },
    };

    setBlobStore(memoryStore);

    // Store some data
    const data = new TextEncoder().encode("fake image data").buffer as ArrayBuffer;
    const key = await memoryStore.put(data);
    expect(isBlobRef(key)).toBe(true);

    // Verify it can be retrieved
    expect(await memoryStore.has(key)).toBe(true);
    const url = await resolveBlobSrc(key);
    expect(url).not.toBeNull();
    expect(url).toMatch(/^blob:/);

    // Content-addressed: same data → same key
    const key2 = await memoryStore.put(data);
    expect(key2).toBe(key);
  });
});
