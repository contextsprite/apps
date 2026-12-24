import { describe, it, expect, vi } from "vitest";
import { CommandRegistry } from "@/commands/command-registry";

describe("CommandRegistry", () => {
  it("registers and executes a command", () => {
    const registry = new CommandRegistry();
    const handler = vi.fn();
    registry.register("save", { description: "Save file", handler });

    registry.execute("save");

    expect(handler).toHaveBeenCalledOnce();
  });

  it("passes args to the handler", () => {
    const registry = new CommandRegistry();
    const handler = vi.fn();
    registry.register("open", { description: "Open file", handler });

    registry.execute("open", "myfile.txt");

    expect(handler).toHaveBeenCalledWith("myfile.txt");
  });

  it("lists all registered commands", () => {
    const registry = new CommandRegistry();
    registry.register("w", { description: "Save", handler: () => {} });
    registry.register("q", { description: "Close", handler: () => {} });

    const list = registry.list();

    expect(list).toEqual([
      { name: "w", description: "Save" },
      { name: "q", description: "Close" },
    ]);
  });

  it("unregisters a command", () => {
    const registry = new CommandRegistry();
    const handler = vi.fn();
    registry.register("test", { description: "Test", handler });

    expect(registry.has("test")).toBe(true);
    registry.unregister("test");
    expect(registry.has("test")).toBe(false);

    // Executing after unregister should be a no-op
    registry.execute("test");
    expect(handler).not.toHaveBeenCalled();
  });

  it("filters commands by prefix", () => {
    const registry = new CommandRegistry();
    registry.register("write", { description: "Write file", handler: () => {} });
    registry.register("wq", { description: "Write and quit", handler: () => {} });
    registry.register("quit", { description: "Quit", handler: () => {} });

    const filtered = registry.filter("w");

    expect(filtered).toEqual([
      { name: "write", description: "Write file" },
      { name: "wq", description: "Write and quit" },
    ]);
  });

  it("does nothing when executing an unknown command", () => {
    const registry = new CommandRegistry();

    // Should not throw
    expect(() => registry.execute("nonexistent")).not.toThrow();
  });

  it("has() returns false for unregistered commands", () => {
    const registry = new CommandRegistry();

    expect(registry.has("missing")).toBe(false);
  });

  it("filter returns empty array when no commands match", () => {
    const registry = new CommandRegistry();
    registry.register("save", { description: "Save", handler: () => {} });

    expect(registry.filter("xyz")).toEqual([]);
  });

  it("allows overriding an existing command", () => {
    const registry = new CommandRegistry();
    const first = vi.fn();
    const second = vi.fn();
    registry.register("w", { description: "Save v1", handler: first });
    registry.register("w", { description: "Save v2", handler: second });

    registry.execute("w");

    expect(first).not.toHaveBeenCalled();
    expect(second).toHaveBeenCalledOnce();
    expect(registry.list()).toEqual([
      { name: "w", description: "Save v2" },
    ]);
  });
});
