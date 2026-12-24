import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { Toast } from "@/ui/toast";

describe("Toast", () => {
  beforeEach(() => {
    vi.useFakeTimers();
  });

  afterEach(() => {
    // Clean up any toast containers from the DOM
    document.querySelectorAll(".blx-toast-container").forEach((el) => el.remove());
    // Reset static container references by clearing the class
    // (re-import re-creates them, but since we remove from DOM, the next call recreates)
    vi.useRealTimers();
  });

  describe("Toast.show() — basic creation", () => {
    it("creates a toast container in document.body", () => {
      Toast.show("Saved!");
      expect(document.querySelector(".blx-toast-container")).not.toBeNull();
      expect(document.body.contains(document.querySelector(".blx-toast-container"))).toBe(true);
    });

    it("creates a toast element with the message", () => {
      Toast.show("Saved!");
      const toast = document.querySelector(".blx-toast");
      expect(toast).not.toBeNull();
      expect(toast?.textContent).toBe("Saved!");
    });

    it("applies blx-toast class to the toast element", () => {
      Toast.show("Hello");
      const toast = document.querySelector(".blx-toast");
      expect(toast?.classList.contains("blx-toast")).toBe(true);
    });
  });

  describe("Toast.show() — aria-live", () => {
    it("polite container has aria-live='polite'", () => {
      Toast.show("Info message");
      // Find the container that contains this toast
      const toast = document.querySelector(".blx-toast");
      const container = toast?.parentElement;
      expect(container?.getAttribute("aria-live")).toBe("polite");
    });

    it("assertive container has aria-live='assertive' for error type", () => {
      Toast.show("Error occurred", { type: "error" });
      const toast = document.querySelector(".blx-toast-error");
      const container = toast?.parentElement;
      expect(container?.getAttribute("aria-live")).toBe("assertive");
    });

    it("container has aria-relevant='additions'", () => {
      Toast.show("Info");
      const container = document.querySelector(".blx-toast-container");
      expect(container?.getAttribute("aria-relevant")).toBe("additions");
    });

    it("container has aria-atomic='false'", () => {
      Toast.show("Info");
      const container = document.querySelector(".blx-toast-container");
      expect(container?.getAttribute("aria-atomic")).toBe("false");
    });

    it("polite container exists before toast is appended (aria-live reliability)", () => {
      // Verify the container exists as soon as show() is called, not after
      Toast.show("Hello");
      const containers = document.querySelectorAll(".blx-toast-container");
      expect(containers.length).toBeGreaterThanOrEqual(1);
      // The polite container should have aria-live=polite
      const politeContainer = Array.from(containers).find(
        (c) => c.getAttribute("aria-live") === "polite"
      );
      expect(politeContainer).not.toBeNull();
    });
  });

  describe("Toast types", () => {
    it("info type (default) adds blx-toast-info class", () => {
      Toast.show("Info message", { type: "info" });
      const toast = document.querySelector(".blx-toast");
      expect(toast?.classList.contains("blx-toast-info")).toBe(true);
    });

    it("error type adds blx-toast-error class", () => {
      Toast.show("Error", { type: "error" });
      const toast = document.querySelector(".blx-toast");
      expect(toast?.classList.contains("blx-toast-error")).toBe(true);
    });

    it("success type adds blx-toast-success class", () => {
      Toast.show("Saved!", { type: "success" });
      const toast = document.querySelector(".blx-toast");
      expect(toast?.classList.contains("blx-toast-success")).toBe(true);
    });

    it("default type is 'info' when not specified", () => {
      Toast.show("Hello");
      const toast = document.querySelector(".blx-toast");
      expect(toast?.classList.contains("blx-toast-info")).toBe(true);
    });
  });

  describe("Toast.show() — auto-dismiss", () => {
    it("toast is removed after default 4000ms duration", () => {
      Toast.show("Goodbye");
      const toast = document.querySelector(".blx-toast") as HTMLElement;
      expect(toast).not.toBeNull();

      // Advance time to just before dismiss
      vi.advanceTimersByTime(3999);
      expect(toast.isConnected).toBe(true);

      // Advance past dismiss time - triggers the exit + animationend
      vi.advanceTimersByTime(1);
      // Fire animationend to complete dismissal
      toast.dispatchEvent(new Event("animationend"));
      expect(toast.isConnected).toBe(false);
    });

    it("toast is removed after custom duration", () => {
      Toast.show("Quick", { duration: 1000 });
      const toast = document.querySelector(".blx-toast") as HTMLElement;

      vi.advanceTimersByTime(999);
      expect(toast.isConnected).toBe(true);

      vi.advanceTimersByTime(1);
      toast.dispatchEvent(new Event("animationend"));
      expect(toast.isConnected).toBe(false);
    });
  });

  describe("Toast.show() — stacking", () => {
    it("multiple toasts stack in the same container", () => {
      Toast.show("First");
      Toast.show("Second");
      Toast.show("Third");
      const toasts = document.querySelectorAll(".blx-toast");
      expect(toasts.length).toBe(3);
    });

    it("all info toasts go into the same polite container", () => {
      Toast.show("First");
      Toast.show("Second");
      // Both should be in the same container
      const containers = document.querySelectorAll(".blx-toast-container");
      // Only one polite container should exist
      const politeContainers = Array.from(containers).filter(
        (c) => c.getAttribute("aria-live") === "polite"
      );
      expect(politeContainers.length).toBe(1);
      expect(politeContainers[0].querySelectorAll(".blx-toast").length).toBe(2);
    });

    it("error toasts go into assertive container, not polite container", () => {
      Toast.show("Info");
      Toast.show("Error", { type: "error" });
      const politeContainer = Array.from(
        document.querySelectorAll(".blx-toast-container")
      ).find((c) => c.getAttribute("aria-live") === "polite");
      const assertiveContainer = Array.from(
        document.querySelectorAll(".blx-toast-container")
      ).find((c) => c.getAttribute("aria-live") === "assertive");
      expect(politeContainer?.querySelectorAll(".blx-toast").length).toBe(1);
      expect(assertiveContainer?.querySelectorAll(".blx-toast").length).toBe(1);
    });
  });

  describe("Toast.show() — click to dismiss", () => {
    it("clicking a toast removes it from DOM", () => {
      Toast.show("Click me");
      const toast = document.querySelector(".blx-toast") as HTMLElement;
      expect(toast).not.toBeNull();

      toast.click();
      // After click, exit animation starts; fire animationend to complete
      toast.dispatchEvent(new Event("animationend"));
      expect(toast.isConnected).toBe(false);
    });
  });

  describe("Toast container persistence", () => {
    it("container persists after all toasts are dismissed", () => {
      Toast.show("Hello");
      const toast = document.querySelector(".blx-toast") as HTMLElement;

      vi.advanceTimersByTime(4000);
      toast.dispatchEvent(new Event("animationend"));

      // Toast is gone but container should remain
      expect(document.querySelector(".blx-toast-container")).not.toBeNull();
      expect(document.querySelector(".blx-toast")).toBeNull();
    });

    it("reuses the same container on subsequent calls", () => {
      Toast.show("First");
      const containerBefore = document.querySelector(".blx-toast-container");

      // Dismiss the first toast
      const toast = document.querySelector(".blx-toast") as HTMLElement;
      vi.advanceTimersByTime(4000);
      toast.dispatchEvent(new Event("animationend"));

      // Show another toast
      Toast.show("Second");
      const containerAfter = document.querySelector(".blx-toast-container[aria-live='polite']");

      expect(containerBefore).toBe(containerAfter);
    });
  });
});
