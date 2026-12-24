import { describe, it, expect, vi } from "vitest";
import { classifyAgendaDate, parseAgendaDate, formatAgendaDateISO, agendaStateClass } from "@/date-picker/agenda-utils";

describe("agenda-utils", () => {
  // ── parseAgendaDate ──────────────────────────────────────────────

  describe("parseAgendaDate", () => {
    it("parses valid ISO date", () => {
      const d = parseAgendaDate("2024-03-15");
      expect(d).not.toBeNull();
      expect(d!.getFullYear()).toBe(2024);
      expect(d!.getMonth()).toBe(2); // 0-indexed
      expect(d!.getDate()).toBe(15);
    });

    it("returns null for invalid format", () => {
      expect(parseAgendaDate("2024/03/15")).toBeNull();
      expect(parseAgendaDate("Mar 15")).toBeNull();
      expect(parseAgendaDate("")).toBeNull();
      expect(parseAgendaDate("not-a-date")).toBeNull();
    });

    it("returns null for invalid date values", () => {
      expect(parseAgendaDate("2024-02-30")).toBeNull(); // Feb 30
      expect(parseAgendaDate("2024-13-01")).toBeNull(); // Month 13
    });
  });

  // ── formatAgendaDateISO ──────────────────────────────────────────

  describe("formatAgendaDateISO", () => {
    it("formats date as YYYY-MM-DD", () => {
      const d = new Date(2024, 2, 15); // March 15, 2024
      expect(formatAgendaDateISO(d)).toBe("2024-03-15");
    });

    it("pads single-digit month and day", () => {
      const d = new Date(2024, 0, 5); // Jan 5, 2024
      expect(formatAgendaDateISO(d)).toBe("2024-01-05");
    });
  });

  // ── classifyAgendaDate ───────────────────────────────────────────

  describe("classifyAgendaDate", () => {
    const ref = new Date(2024, 2, 15); // March 15, 2024

    it("classifies overdue dates", () => {
      const result = classifyAgendaDate("2024-03-10", ref);
      expect(result.state).toBe("overdue");
      expect(result.label).toContain("Overdue");
      expect(result.label).toContain("Mar 10");
    });

    it("classifies today", () => {
      const result = classifyAgendaDate("2024-03-15", ref);
      expect(result.state).toBe("today");
      expect(result.label).toBe("Today");
    });

    it("classifies tomorrow", () => {
      const result = classifyAgendaDate("2024-03-16", ref);
      expect(result.state).toBe("tomorrow");
      expect(result.label).toBe("Tomorrow");
    });

    it("classifies upcoming (2-7 days)", () => {
      const result = classifyAgendaDate("2024-03-18", ref); // 3 days away = Monday
      expect(result.state).toBe("upcoming");
      expect(result.label).toBe("Monday");
    });

    it("classifies future (> 7 days)", () => {
      const result = classifyAgendaDate("2024-04-01", ref);
      expect(result.state).toBe("future");
      expect(result.label).toBe("Apr 1");
    });

    it("includes year for different-year dates", () => {
      const result = classifyAgendaDate("2025-01-15", ref);
      expect(result.state).toBe("future");
      expect(result.label).toBe("Jan 15, 2025");
    });

    it("handles invalid agenda date gracefully", () => {
      const result = classifyAgendaDate("not-a-date", ref);
      expect(result.state).toBe("future");
      expect(result.label).toBe("not-a-date");
    });
  });

  // ── agendaStateClass ─────────────────────────────────────────

  describe("agendaStateClass", () => {
    it("returns correct CSS class", () => {
      expect(agendaStateClass("overdue")).toBe("blx-agenda-overdue");
      expect(agendaStateClass("today")).toBe("blx-agenda-today");
      expect(agendaStateClass("tomorrow")).toBe("blx-agenda-tomorrow");
      expect(agendaStateClass("upcoming")).toBe("blx-agenda-upcoming");
      expect(agendaStateClass("future")).toBe("blx-agenda-future");
      expect(agendaStateClass("past")).toBe("blx-agenda-past");
      expect(agendaStateClass("ongoing")).toBe("blx-agenda-ongoing");
    });
  });

  describe("classifyAgendaDate with role", () => {
    const ref = new Date(2024, 2, 15); // March 15, 2024

    it("classifies past event as 'past' instead of 'overdue'", () => {
      const result = classifyAgendaDate("2024-03-10", ref, "event");
      expect(result.state).toBe("past");
      expect(result.label).toContain("Mar 10");
      expect(result.label).not.toContain("Overdue");
    });

    it("classifies past scheduled as 'ongoing' instead of 'overdue'", () => {
      const result = classifyAgendaDate("2024-03-10", ref, "scheduled");
      expect(result.state).toBe("ongoing");
      expect(result.label).toContain("Mar 10");
      expect(result.label).not.toContain("Overdue");
    });

    it("classifies past due as 'overdue' (default behavior)", () => {
      const result = classifyAgendaDate("2024-03-10", ref, "due");
      expect(result.state).toBe("overdue");
      expect(result.label).toContain("Overdue");
    });

    it("uses overdue for past dates when no role specified (backward compat)", () => {
      const result = classifyAgendaDate("2024-03-10", ref);
      expect(result.state).toBe("overdue");
    });

    it("role does not affect future date classification", () => {
      // All roles classify today/tomorrow/upcoming/future the same way
      expect(classifyAgendaDate("2024-03-15", ref, "event").state).toBe("today");
      expect(classifyAgendaDate("2024-03-16", ref, "scheduled").state).toBe("tomorrow");
      expect(classifyAgendaDate("2024-03-18", ref, "due").state).toBe("upcoming");
      expect(classifyAgendaDate("2024-04-01", ref, "event").state).toBe("future");
    });
  });
});

describe("checklist agenda metadata", () => {
  it("serializes agendaDate in checklist metadata", async () => {
    const { checklistPlugin } = await import("@/plugins/checklist");
    const serialized = checklistPlugin.serializeMetadata!({
      checked: false,
      agendaDate: "2024-03-15",
    });
    expect(serialized).toEqual({ checked: false, agendaDate: "2024-03-15" });
  });

  it("omits agendaDate when not set", async () => {
    const { checklistPlugin } = await import("@/plugins/checklist");
    const serialized = checklistPlugin.serializeMetadata!({
      checked: true,
    });
    expect(serialized).toEqual({ checked: true });
  });

  it("deserializes agendaDate from raw metadata", async () => {
    const { checklistPlugin } = await import("@/plugins/checklist");
    const deserialized = checklistPlugin.deserializeMetadata!({
      checked: false,
      agendaDate: "2024-03-15",
    });
    // agendaDate migrated to dueDate (checklists are tasks)
    expect(deserialized).toEqual({ checked: false, dueDate: "2024-03-15" });
  });

  it("keeps agendaDate if new date fields already present", async () => {
    const { checklistPlugin } = await import("@/plugins/checklist");
    const deserialized = checklistPlugin.deserializeMetadata!({
      checked: false,
      agendaDate: "2024-03-15",
      dueDate: "2024-04-01",
    });
    // agendaDate NOT migrated because dueDate already exists
    expect(deserialized).toEqual({ checked: false, dueDate: "2024-04-01", agendaDate: "2024-03-15" });
  });

  it("deserializes new date role fields", async () => {
    const { checklistPlugin } = await import("@/plugins/checklist");
    const deserialized = checklistPlugin.deserializeMetadata!({
      checked: true,
      dueDate: "2024-06-01",
      scheduledDate: "2024-05-28",
      recurrence: { interval: 1, unit: "week" },
    });
    expect(deserialized).toEqual({
      checked: true,
      dueDate: "2024-06-01",
      scheduledDate: "2024-05-28",
      recurrence: { interval: 1, unit: "week" },
    });
  });

  it("ignores non-string agendaDate values", async () => {
    const { checklistPlugin } = await import("@/plugins/checklist");
    const deserialized = checklistPlugin.deserializeMetadata!({
      checked: false,
      agendaDate: 12345,
    });
    expect(deserialized).toEqual({ checked: false });
  });
});

describe("heading agenda metadata", () => {
  it("serializes agendaDate in heading metadata", async () => {
    const { headingPlugin } = await import("@/plugins/heading");
    const serialized = headingPlugin.serializeMetadata!({
      level: 2,
      taskStatus: "todo",
      agendaDate: "2024-06-01",
    });
    expect(serialized).toEqual({ level: 2, taskStatus: "todo", agendaDate: "2024-06-01" });
  });

  it("omits agendaDate when not set", async () => {
    const { headingPlugin } = await import("@/plugins/heading");
    const serialized = headingPlugin.serializeMetadata!({
      level: 1,
      taskStatus: "in-progress",
    });
    expect(serialized).toEqual({ level: 1, taskStatus: "in-progress" });
  });

  it("deserializes agendaDate from raw metadata", async () => {
    const { headingPlugin } = await import("@/plugins/heading");
    const deserialized = headingPlugin.deserializeMetadata!({
      level: 3,
      taskStatus: "done",
      agendaDate: "2024-12-25",
    });
    // agendaDate migrated to dueDate (headings are tasks)
    expect(deserialized).toEqual({ level: 3, taskStatus: "done", dueDate: "2024-12-25" });
  });

  it("keeps agendaDate if new date fields already present", async () => {
    const { headingPlugin } = await import("@/plugins/heading");
    const deserialized = headingPlugin.deserializeMetadata!({
      level: 2,
      taskStatus: "todo",
      agendaDate: "2024-12-25",
      scheduledDate: "2024-12-20",
    });
    // agendaDate NOT migrated because scheduledDate already exists
    expect(deserialized).toEqual({
      level: 2,
      taskStatus: "todo",
      agendaDate: "2024-12-25",
      scheduledDate: "2024-12-20",
    });
  });

  it("deserializes new date role fields", async () => {
    const { headingPlugin } = await import("@/plugins/heading");
    const deserialized = headingPlugin.deserializeMetadata!({
      level: 1,
      dueDate: "2024-06-01",
      eventDate: "2024-06-15",
      recurrence: { interval: 2, unit: "month", fromCompletion: true },
    });
    expect(deserialized).toEqual({
      level: 1,
      dueDate: "2024-06-01",
      eventDate: "2024-06-15",
      recurrence: { interval: 2, unit: "month", fromCompletion: true },
    });
  });

  it("preserves agendaDate across heading-to-heading conversion", async () => {
    const { headingPlugin } = await import("@/plugins/heading");
    const result = headingPlugin.metadataFromConversion!("heading", {
      level: 1,
      taskStatus: "todo",
      agendaDate: "2024-03-15",
    });
    expect(result.agendaDate).toBe("2024-03-15");
  });

  it("preserves agendaDate from checklist-to-heading conversion", async () => {
    const { headingPlugin } = await import("@/plugins/heading");
    const result = headingPlugin.metadataFromConversion!("checklist", {
      checked: false,
      agendaDate: "2024-03-15",
    });
    expect(result.agendaDate).toBe("2024-03-15");
  });
});

describe("checklist agenda conversion preservation", () => {
  it("preserves agendaDate from heading-to-checklist conversion", async () => {
    const { checklistPlugin } = await import("@/plugins/checklist");
    const result = checklistPlugin.metadataFromConversion!("heading", {
      level: 2,
      taskStatus: "todo",
      agendaDate: "2024-03-15",
    });
    expect(result.agendaDate).toBe("2024-03-15");
  });
});

describe("paragraph agenda metadata", () => {
  it("serializes agendaDate in paragraph metadata", async () => {
    const { paragraphPlugin } = await import("@/plugins/paragraph");
    const serialized = paragraphPlugin.serializeMetadata!({
      agendaDate: "2024-03-15",
    });
    expect(serialized).toEqual({ agendaDate: "2024-03-15" });
  });

  it("omits agendaDate when not set", async () => {
    const { paragraphPlugin } = await import("@/plugins/paragraph");
    const serialized = paragraphPlugin.serializeMetadata!({});
    expect(serialized).toEqual({});
  });

  it("deserializes agendaDate from raw metadata", async () => {
    const { paragraphPlugin } = await import("@/plugins/paragraph");
    const deserialized = paragraphPlugin.deserializeMetadata!({
      agendaDate: "2024-03-15",
    });
    // agendaDate migrated to eventDate (paragraphs are non-tasks)
    expect(deserialized).toEqual({ eventDate: "2024-03-15" });
  });

  it("keeps agendaDate if new date fields already present", async () => {
    const { paragraphPlugin } = await import("@/plugins/paragraph");
    const deserialized = paragraphPlugin.deserializeMetadata!({
      agendaDate: "2024-03-15",
      eventDate: "2024-04-01",
    });
    // agendaDate NOT migrated because eventDate already exists
    expect(deserialized).toEqual({ eventDate: "2024-04-01", agendaDate: "2024-03-15" });
  });

  it("deserializes new date role fields", async () => {
    const { paragraphPlugin } = await import("@/plugins/paragraph");
    const deserialized = paragraphPlugin.deserializeMetadata!({
      dueDate: "2024-06-01",
      scheduledDate: "2024-05-28",
      eventDate: "2024-06-15",
      recurrence: { interval: 1, unit: "day", anchor: "2024-06-01" },
    });
    expect(deserialized).toEqual({
      dueDate: "2024-06-01",
      scheduledDate: "2024-05-28",
      eventDate: "2024-06-15",
      recurrence: { interval: 1, unit: "day", anchor: "2024-06-01" },
    });
  });

  it("ignores non-string agendaDate values", async () => {
    const { paragraphPlugin } = await import("@/plugins/paragraph");
    const deserialized = paragraphPlugin.deserializeMetadata!({
      agendaDate: 12345,
    });
    expect(deserialized).toEqual({});
  });

  it("preserves agendaDate from conversions", async () => {
    const { paragraphPlugin } = await import("@/plugins/paragraph");
    const result = paragraphPlugin.metadataFromConversion!("checklist", {
      checked: false,
      agendaDate: "2024-03-15",
    });
    expect(result.agendaDate).toBe("2024-03-15");
  });
});

describe("list agenda metadata", () => {
  it("serializes agendaDate in list metadata", async () => {
    const { listPlugin } = await import("@/plugins/list");
    const serialized = listPlugin.serializeMetadata!({
      ordered: false,
      agendaDate: "2024-06-01",
    });
    expect(serialized).toEqual({ ordered: false, agendaDate: "2024-06-01" });
  });

  it("serializes new date role fields", async () => {
    const { listPlugin } = await import("@/plugins/list");
    const serialized = listPlugin.serializeMetadata!({
      ordered: false,
      eventDate: "2024-06-01",
      recurrence: { interval: 1, unit: "week" },
    });
    expect(serialized).toEqual({ ordered: false, eventDate: "2024-06-01", recurrence: { interval: 1, unit: "week" } });
  });

  it("omits agendaDate when not set", async () => {
    const { listPlugin } = await import("@/plugins/list");
    const serialized = listPlugin.serializeMetadata!({
      ordered: true,
    });
    expect(serialized).toEqual({ ordered: true });
  });

  it("deserializes agendaDate from raw metadata (migrates to eventDate)", async () => {
    const { listPlugin } = await import("@/plugins/list");
    const deserialized = listPlugin.deserializeMetadata!({
      ordered: true,
      agendaDate: "2024-06-01",
    });
    // agendaDate migrated to eventDate (lists are non-tasks)
    expect(deserialized).toEqual({ ordered: true, eventDate: "2024-06-01" });
  });

  it("keeps agendaDate if new date fields already present", async () => {
    const { listPlugin } = await import("@/plugins/list");
    const deserialized = listPlugin.deserializeMetadata!({
      ordered: false,
      agendaDate: "2024-06-01",
      eventDate: "2024-07-01",
    });
    expect(deserialized).toEqual({ ordered: false, eventDate: "2024-07-01", agendaDate: "2024-06-01" });
  });

  it("deserializes new date role fields", async () => {
    const { listPlugin } = await import("@/plugins/list");
    const deserialized = listPlugin.deserializeMetadata!({
      ordered: true,
      dueDate: "2024-06-01",
      scheduledDate: "2024-05-28",
      recurrence: { interval: 2, unit: "day" },
    });
    expect(deserialized).toEqual({
      ordered: true,
      dueDate: "2024-06-01",
      scheduledDate: "2024-05-28",
      recurrence: { interval: 2, unit: "day" },
    });
  });

  it("ignores non-string agendaDate values", async () => {
    const { listPlugin } = await import("@/plugins/list");
    const deserialized = listPlugin.deserializeMetadata!({
      ordered: false,
      agendaDate: 42,
    });
    expect(deserialized).toEqual({ ordered: false });
  });

  it("preserves agendaDate from conversions", async () => {
    const { listPlugin } = await import("@/plugins/list");
    const result = listPlugin.metadataFromConversion!("heading", {
      level: 2,
      agendaDate: "2024-03-15",
    });
    expect(result.agendaDate).toBe("2024-03-15");
  });

  it("preserves new date role fields from conversions", async () => {
    const { listPlugin } = await import("@/plugins/list");
    const result = listPlugin.metadataFromConversion!("heading", {
      level: 2,
      dueDate: "2024-06-01",
      scheduledDate: "2024-05-28",
      recurrence: { interval: 1, unit: "month" },
    });
    expect(result.dueDate).toBe("2024-06-01");
    expect(result.scheduledDate).toBe("2024-05-28");
    expect(result.recurrence).toEqual({ interval: 1, unit: "month" });
  });
});

describe("code agenda metadata", () => {
  it("serializes agendaDate in code metadata", async () => {
    const { codeBlockPlugin } = await import("@/plugins/code");
    const serialized = codeBlockPlugin.serializeMetadata!({
      language: "typescript",
      agendaDate: "2024-12-25",
    });
    expect(serialized).toEqual({ language: "typescript", agendaDate: "2024-12-25" });
  });

  it("omits agendaDate when not set", async () => {
    const { codeBlockPlugin } = await import("@/plugins/code");
    const serialized = codeBlockPlugin.serializeMetadata!({
      language: "plain",
    });
    expect(serialized).toEqual({ language: "plain" });
  });

  it("deserializes agendaDate from raw metadata", async () => {
    const { codeBlockPlugin } = await import("@/plugins/code");
    const deserialized = codeBlockPlugin.deserializeMetadata!({
      language: "rust",
      agendaDate: "2024-12-25",
    });
    expect(deserialized).toEqual({ language: "rust", agendaDate: "2024-12-25" });
  });

  it("ignores non-string agendaDate values", async () => {
    const { codeBlockPlugin } = await import("@/plugins/code");
    const deserialized = codeBlockPlugin.deserializeMetadata!({
      language: "plain",
      agendaDate: true,
    });
    expect(deserialized).toEqual({ language: "plain" });
  });

  it("preserves agendaDate from conversions", async () => {
    const { codeBlockPlugin } = await import("@/plugins/code");
    const result = codeBlockPlugin.metadataFromConversion!("checklist", {
      checked: false,
      agendaDate: "2024-03-15",
    });
    expect(result.agendaDate).toBe("2024-03-15");
  });
});

describe("changeBlockType preserves agenda date", () => {
  async function createEditorWithAgenda() {
    const { Editor } = await import("@/editor");
    const { EventBus } = await import("@/event-bus");
    const { AttributedString } = await import("@/attributed-string");
    type EditorEventMap = import("@/event-bus").EditorEventMap;

    const root = document.createElement("div");
    document.body.appendChild(root);
    const bus = new EventBus<EditorEventMap>();
    const editor = new Editor(root, {
      eventBus: bus,
      initialBlocks: [
        {
          id: "b1",
          type: "checklist",
          content: AttributedString.fromPlain("Buy groceries"),
          metadata: { checked: false, agendaDate: "2024-03-15" },
        },
      ],
    });
    return { editor, bus, root };
  }

  it("preserves agendaDate when explicit metadata is passed", async () => {
    const { editor, root } = await createEditorWithAgenda();

    editor.changeBlockType("b1", "heading", { level: 2 });

    const block = editor.getBlocks().find((b: any) => b.id === "b1");
    expect(block!.metadata.agendaDate).toBe("2024-03-15");
    expect(block!.metadata.level).toBe(2);

    editor.destroy();
    root.remove();
  });

  it("preserves agendaDate when no explicit metadata (via metadataFromConversion)", async () => {
    const { editor, root } = await createEditorWithAgenda();

    editor.changeBlockType("b1", "heading");

    const block = editor.getBlocks().find((b: any) => b.id === "b1");
    expect(block!.metadata.agendaDate).toBe("2024-03-15");

    editor.destroy();
    root.remove();
  });

  it("preserves agendaDate through multiple type conversions", async () => {
    const { editor, root } = await createEditorWithAgenda();

    editor.changeBlockType("b1", "heading", { level: 2 });
    editor.changeBlockType("b1", "paragraph");
    editor.changeBlockType("b1", "list", { ordered: true });

    const block = editor.getBlocks().find((b: any) => b.id === "b1");
    expect(block!.metadata.agendaDate).toBe("2024-03-15");

    editor.destroy();
    root.remove();
  });

  it("does not overwrite agendaDate if explicit metadata includes it", async () => {
    const { editor, root } = await createEditorWithAgenda();

    editor.changeBlockType("b1", "heading", { level: 1, agendaDate: "2024-06-01" });

    const block = editor.getBlocks().find((b: any) => b.id === "b1");
    expect(block!.metadata.agendaDate).toBe("2024-06-01");

    editor.destroy();
    root.remove();
  });
});

describe("editor agenda API", () => {
  async function createEditorWithBus() {
    const { Editor } = await import("@/editor");
    const { EventBus } = await import("@/event-bus");
    const { AttributedString } = await import("@/attributed-string");
    type EditorEventMap = import("@/event-bus").EditorEventMap;

    const root = document.createElement("div");
    document.body.appendChild(root);
    const bus = new EventBus<EditorEventMap>();
    const editor = new Editor(root, {
      eventBus: bus,
      initialBlocks: [
        {
          id: "task-1",
          type: "checklist",
          content: AttributedString.fromPlain("Buy groceries"),
          metadata: { checked: false },
        },
        {
          id: "heading-1",
          type: "heading",
          content: AttributedString.fromPlain("Project Alpha"),
          metadata: { level: 1, taskStatus: "todo" },
        },
      ],
    });
    return { editor, bus, root };
  }

  it("setBlockDateRole sets date with role and emits event", async () => {
    const { editor, bus, root } = await createEditorWithBus();
    const handler = vi.fn();
    bus.on("block:agendaChanged", handler);

    editor.setBlockDateRole("task-1", "due", "2024-03-15");

    expect(handler).toHaveBeenCalledWith({
      blockId: "task-1",
      role: "due",
      date: "2024-03-15",
      previous: null,
    });

    const block = editor.getBlocks().find((b: any) => b.id === "task-1");
    expect(block!.metadata.dueDate).toBe("2024-03-15");

    editor.destroy();
    root.remove();
  });

  it("setBlockDateRole with scheduled role", async () => {
    const { editor, bus, root } = await createEditorWithBus();
    const handler = vi.fn();
    bus.on("block:agendaChanged", handler);

    editor.setBlockDateRole("heading-1", "scheduled", "2024-05-01");

    expect(handler).toHaveBeenCalledWith({
      blockId: "heading-1",
      role: "scheduled",
      date: "2024-05-01",
      previous: null,
    });

    const block = editor.getBlocks().find((b: any) => b.id === "heading-1");
    expect(block!.metadata.scheduledDate).toBe("2024-05-01");

    editor.destroy();
    root.remove();
  });

  it("setBlockDateRole with event role", async () => {
    const { editor, bus, root } = await createEditorWithBus();

    editor.setBlockDateRole("task-1", "event", "2024-06-15");

    const block = editor.getBlocks().find((b: any) => b.id === "task-1");
    expect(block!.metadata.eventDate).toBe("2024-06-15");

    editor.destroy();
    root.remove();
  });

  it("setBlockAgendaDate (deprecated) delegates to setBlockDateRole with due", async () => {
    const { editor, bus, root } = await createEditorWithBus();
    const handler = vi.fn();
    bus.on("block:agendaChanged", handler);

    editor.setBlockAgendaDate("task-1", "2024-03-15");

    expect(handler).toHaveBeenCalledWith({
      blockId: "task-1",
      role: "due",
      date: "2024-03-15",
      previous: null,
    });

    const block = editor.getBlocks().find((b: any) => b.id === "task-1");
    expect(block!.metadata.dueDate).toBe("2024-03-15");

    editor.destroy();
    root.remove();
  });

  it("setBlockDateRole updates existing date", async () => {
    const { editor, bus, root } = await createEditorWithBus();
    editor.setBlockDateRole("task-1", "due", "2024-03-15");

    const handler = vi.fn();
    bus.on("block:agendaChanged", handler);

    editor.setBlockDateRole("task-1", "due", "2024-04-01");

    expect(handler).toHaveBeenCalledWith({
      blockId: "task-1",
      role: "due",
      date: "2024-04-01",
      previous: "2024-03-15",
    });

    editor.destroy();
    root.remove();
  });

  it("removeBlockAgendaDate clears due date", async () => {
    const { editor, bus, root } = await createEditorWithBus();
    editor.setBlockDateRole("task-1", "due", "2024-03-15");

    const handler = vi.fn();
    bus.on("block:agendaChanged", handler);

    editor.removeBlockAgendaDate("task-1");

    expect(handler).toHaveBeenCalledWith({
      blockId: "task-1",
      role: "due",
      date: null,
      previous: "2024-03-15",
    });

    const block = editor.getBlocks().find((b: any) => b.id === "task-1");
    expect(block!.metadata.dueDate).toBeUndefined();

    editor.destroy();
    root.remove();
  });

  it("setBlockDateRole is a no-op when value unchanged", async () => {
    const { editor, bus, root } = await createEditorWithBus();
    editor.setBlockDateRole("task-1", "due", "2024-03-15");

    const handler = vi.fn();
    bus.on("block:agendaChanged", handler);

    editor.setBlockDateRole("task-1", "due", "2024-03-15"); // Same value
    expect(handler).not.toHaveBeenCalled();

    editor.destroy();
    root.remove();
  });

  it("setBlockRecurrence sets and clears recurrence metadata", async () => {
    const { editor, root } = await createEditorWithBus();

    editor.setBlockRecurrence("task-1", { interval: 1, unit: "week" });
    let block = editor.getBlocks().find((b: any) => b.id === "task-1");
    expect(block!.metadata.recurrence).toEqual({ interval: 1, unit: "week" });

    editor.setBlockRecurrence("task-1", null);
    block = editor.getBlocks().find((b: any) => b.id === "task-1");
    expect(block!.metadata.recurrence).toBeUndefined();

    editor.destroy();
    root.remove();
  });

  it("date survives fromJSON/toJSON round-trip", async () => {
    const { Editor } = await import("@/editor");
    const { editor, root } = await createEditorWithBus();
    editor.setBlockDateRole("task-1", "due", "2024-03-15");

    const json = editor.toJSON();
    editor.destroy();
    root.remove();

    // Recreate from JSON — deserialize migrates to dueDate
    const root2 = document.createElement("div");
    document.body.appendChild(root2);
    const ed2 = Editor.fromJSON(root2, json);

    const block = ed2.getBlocks().find((b: any) => b.id === "task-1");
    expect(block!.metadata.dueDate).toBe("2024-03-15");

    ed2.destroy();
    root2.remove();
  });
});
