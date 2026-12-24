import { describe, it, expect } from "vitest";
import { SchemaRegistry } from "@/schema";
import { paragraphPlugin, headingPlugin, listPlugin, checklistPlugin } from "@/plugins";
import type { BlockJSON } from "@/types";

describe("SchemaRegistry", () => {
  it("registers and retrieves a plugin", () => {
    const registry = new SchemaRegistry();
    registry.register(paragraphPlugin);
    expect(registry.has("paragraph")).toBe(true);
    expect(registry.get("paragraph")).toBe(paragraphPlugin);
  });

  it("throws on duplicate registration", () => {
    const registry = new SchemaRegistry();
    registry.register(paragraphPlugin);
    expect(() => registry.register(paragraphPlugin)).toThrow(
      'Block type "paragraph" is already registered',
    );
  });

  it("unregisters a plugin", () => {
    const registry = new SchemaRegistry();
    registry.register(paragraphPlugin);
    expect(registry.unregister("paragraph")).toBe(true);
    expect(registry.has("paragraph")).toBe(false);
  });

  it("unregister returns false for unknown type", () => {
    const registry = new SchemaRegistry();
    expect(registry.unregister("unknown")).toBe(false);
  });

  it("get returns undefined for unknown type", () => {
    const registry = new SchemaRegistry();
    expect(registry.get("unknown")).toBeUndefined();
  });

  it("getAll returns all registered plugins", () => {
    const registry = new SchemaRegistry();
    registry.register(paragraphPlugin);
    registry.register(headingPlugin);
    registry.register(listPlugin);
    expect(registry.getAll()).toHaveLength(3);
  });

  it("getTypes returns all registered type strings", () => {
    const registry = new SchemaRegistry();
    registry.register(paragraphPlugin);
    registry.register(headingPlugin);
    const types = registry.getTypes();
    expect(types).toContain("paragraph");
    expect(types).toContain("heading");
    expect(types).toHaveLength(2);
  });

  it("starts empty", () => {
    const registry = new SchemaRegistry();
    expect(registry.getAll()).toHaveLength(0);
    expect(registry.getTypes()).toHaveLength(0);
  });

  describe("aliases", () => {
    it("resolves aliased type via get()", () => {
      const registry = new SchemaRegistry();
      registry.register(checklistPlugin);
      registry.registerAlias("task-list", "checklist");
      expect(registry.get("task-list")).toBe(checklistPlugin);
    });

    it("resolves aliased type via has()", () => {
      const registry = new SchemaRegistry();
      registry.register(checklistPlugin);
      registry.registerAlias("task-list", "checklist");
      expect(registry.has("task-list")).toBe(true);
    });

    it("resolveType returns canonical name for alias", () => {
      const registry = new SchemaRegistry();
      registry.register(checklistPlugin);
      registry.registerAlias("task-list", "checklist");
      expect(registry.resolveType("task-list")).toBe("checklist");
    });

    it("resolveType returns the same name for non-aliased types", () => {
      const registry = new SchemaRegistry();
      expect(registry.resolveType("paragraph")).toBe("paragraph");
    });

    it("migrateBlocks rewrites aliased types in-place", () => {
      const registry = new SchemaRegistry();
      registry.register(checklistPlugin);
      registry.registerAlias("task-list", "checklist");

      const blocks: BlockJSON[] = [
        { id: "1", type: "task-list", content: { spans: [] }, metadata: { checked: false } },
        { id: "2", type: "paragraph", content: { spans: [] }, metadata: {} },
      ];

      const migrated = registry.migrateBlocks(blocks);
      expect(migrated).toBe(true);
      expect(blocks[0].type).toBe("checklist");
      expect(blocks[1].type).toBe("paragraph");
    });

    it("migrateBlocks returns false when nothing changed", () => {
      const registry = new SchemaRegistry();
      registry.register(paragraphPlugin);

      const blocks: BlockJSON[] = [
        { id: "1", type: "paragraph", content: { spans: [] }, metadata: {} },
      ];

      expect(registry.migrateBlocks(blocks)).toBe(false);
    });
  });
});
