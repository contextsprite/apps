import { describe, it, expect, vi } from "vitest";
import { EventBus } from "@/event-bus";

interface TestEventMap {
  greet: { name: string };
  count: { value: number };
  empty: Record<string, never>;
}

describe("EventBus", () => {
  it("calls handler on emit", () => {
    const bus = new EventBus<TestEventMap>();
    const handler = vi.fn();
    bus.on("greet", handler);
    bus.emit("greet", { name: "Alice" });
    expect(handler).toHaveBeenCalledWith({ name: "Alice" });
  });

  it("supports multiple handlers for same event", () => {
    const bus = new EventBus<TestEventMap>();
    const h1 = vi.fn();
    const h2 = vi.fn();
    bus.on("greet", h1);
    bus.on("greet", h2);
    bus.emit("greet", { name: "Bob" });
    expect(h1).toHaveBeenCalledOnce();
    expect(h2).toHaveBeenCalledOnce();
  });

  it("unsubscribes via returned function", () => {
    const bus = new EventBus<TestEventMap>();
    const handler = vi.fn();
    const unsub = bus.on("greet", handler);
    unsub();
    bus.emit("greet", { name: "Charlie" });
    expect(handler).not.toHaveBeenCalled();
  });

  it("off removes a handler", () => {
    const bus = new EventBus<TestEventMap>();
    const handler = vi.fn();
    bus.on("greet", handler);
    bus.off("greet", handler);
    bus.emit("greet", { name: "Dave" });
    expect(handler).not.toHaveBeenCalled();
  });

  it("once fires handler only once", () => {
    const bus = new EventBus<TestEventMap>();
    const handler = vi.fn();
    bus.once("greet", handler);
    bus.emit("greet", { name: "Eve" });
    bus.emit("greet", { name: "Eve2" });
    expect(handler).toHaveBeenCalledOnce();
    expect(handler).toHaveBeenCalledWith({ name: "Eve" });
  });

  it("once can be unsubscribed before firing", () => {
    const bus = new EventBus<TestEventMap>();
    const handler = vi.fn();
    const unsub = bus.once("greet", handler);
    unsub();
    bus.emit("greet", { name: "Frank" });
    expect(handler).not.toHaveBeenCalled();
  });

  it("emitAsync awaits handlers", async () => {
    const bus = new EventBus<TestEventMap>();
    const order: number[] = [];
    bus.on("count", async ({ value }) => {
      await new Promise((r) => setTimeout(r, 10));
      order.push(value);
    });
    bus.on("count", async ({ value }) => {
      order.push(value + 100);
    });
    await bus.emitAsync("count", { value: 1 });
    expect(order).toEqual([1, 101]);
  });

  it("emit with no handlers does not throw", () => {
    const bus = new EventBus<TestEventMap>();
    expect(() => bus.emit("greet", { name: "Ghost" })).not.toThrow();
  });

  it("handler errors do not break other handlers", () => {
    const bus = new EventBus<TestEventMap>();
    const consoleError = vi.spyOn(console, "error").mockImplementation(() => {});
    const h1 = vi.fn(() => {
      throw new Error("boom");
    });
    const h2 = vi.fn();
    bus.on("greet", h1);
    bus.on("greet", h2);
    bus.emit("greet", { name: "Error" });
    expect(h2).toHaveBeenCalledOnce();
    expect(consoleError).toHaveBeenCalled();
    consoleError.mockRestore();
  });

  it("async handler errors do not break other handlers", async () => {
    const bus = new EventBus<TestEventMap>();
    const consoleError = vi.spyOn(console, "error").mockImplementation(() => {});
    const h1 = vi.fn(async () => {
      throw new Error("async boom");
    });
    const h2 = vi.fn();
    bus.on("greet", h1);
    bus.on("greet", h2);
    await bus.emitAsync("greet", { name: "AsyncError" });
    expect(h2).toHaveBeenCalledOnce();
    consoleError.mockRestore();
  });

  it("clear removes all handlers", () => {
    const bus = new EventBus<TestEventMap>();
    const h1 = vi.fn();
    const h2 = vi.fn();
    bus.on("greet", h1);
    bus.on("count", h2);
    bus.clear();
    bus.emit("greet", { name: "Cleared" });
    bus.emit("count", { value: 0 });
    expect(h1).not.toHaveBeenCalled();
    expect(h2).not.toHaveBeenCalled();
  });

  it("handles multiple events independently", () => {
    const bus = new EventBus<TestEventMap>();
    const greetHandler = vi.fn();
    const countHandler = vi.fn();
    bus.on("greet", greetHandler);
    bus.on("count", countHandler);
    bus.emit("greet", { name: "Multi" });
    expect(greetHandler).toHaveBeenCalledOnce();
    expect(countHandler).not.toHaveBeenCalled();
  });
});
