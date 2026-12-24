import type { Attributes } from "../attributed-string/types";
import { Popover } from "../ui/popover";

/** Context passed to custom toolbar button handlers */
export interface ToolbarActionContext {
  /** ID of the block containing the selection */
  blockId: string;
  /** Start offset of the selection within the block */
  start: number;
  /** End offset of the selection within the block */
  end: number;
  /** Attributes that are active across the entire selection */
  activeAttributes: Attributes;
  /** Convenience: apply or remove a single attribute on the selection */
  applyAttribute: (attribute: string, active: boolean) => void;
}

/** Toolbar button configuration */
export interface ToolbarButton {
  /** Unique key identifying this button */
  key: string;
  /** Accessible label / tooltip text */
  label: string;
  /**
   * Button icon — either a text string or a render function.
   * When a string, displayed as text with a CSS class `blx-inline-toolbar-icon-{key}`.
   * When a function, called with the container element to render custom HTML.
   */
  icon: string | ((container: HTMLElement) => void);
  /**
   * Attribute to toggle (e.g. "bold", "italic").
   * When set, clicking the button toggles this attribute via the standard
   * applyAttributes/removeAttributes transaction flow.
   * Mutually exclusive with `onAction`.
   */
  attribute?: string;
  /**
   * Custom action handler. Called when the button is clicked.
   * Use this for buttons that need non-standard behavior (e.g. link input,
   * color picker). Mutually exclusive with `attribute`.
   */
  onAction?: (context: ToolbarActionContext) => void;
  /**
   * Custom active-state check. When provided, this function determines
   * whether the button appears pressed/active. When omitted, buttons
   * with `attribute` use the standard attribute intersection check.
   */
  isActive?: (context: ToolbarActionContext) => boolean;
}

/** Standard inline formatting buttons */
export const TOOLBAR_BUTTONS: ToolbarButton[] = [
  { key: "bold", label: "Bold", icon: "B", attribute: "bold" },
  { key: "italic", label: "Italic", icon: "I", attribute: "italic" },
  { key: "underline", label: "Underline", icon: "U", attribute: "underline" },
  { key: "strikethrough", label: "Strikethrough", icon: "S", attribute: "strikethrough" },
  { key: "code", label: "Code", icon: "<>", attribute: "code" },
];

/**
 * Floating inline toolbar that appears on text selection.
 *
 * Provides buttons for formatting and is extensible via `addButton()`.
 * Positioned above (or below) the selection bounding rect. Dismissed on
 * selection collapse, click outside, or Escape key.
 */
export class InlineToolbar {
  private popover: Popover;
  private onFormat: (attribute: string, active: boolean) => void;
  private onCustomAction: ((key: string, context: ToolbarActionContext) => void) | null = null;
  private activeAttributes: Set<string> = new Set();

  /** Built-in buttons (left group) */
  private builtinButtons: ToolbarButton[];
  /** Plugin-added buttons (right group, after separator) */
  private pluginButtons: ToolbarButton[] = [];
  /** Current action context (set on show/update, used by click handlers) */
  private actionContext: ToolbarActionContext | null = null;

  constructor(
    onFormat: (attribute: string, active: boolean) => void,
    builtinButtons?: ToolbarButton[],
  ) {
    this.onFormat = onFormat;
    this.builtinButtons = builtinButtons ?? [...TOOLBAR_BUTTONS];

    this.popover = new Popover({
      className: "blx-inline-toolbar",
      displayMode: "flex",
      gap: 6,
      align: "center",
      placement: "above",
      dismissOnClickOutside: false,
      dismissOnEscape: true,
    });
    this.popover.onHide = () => {
      this.actionContext = null;
    };

    this.popover.el.setAttribute("role", "toolbar");
    this.popover.el.setAttribute("aria-label", "Text formatting");
    this.renderButtons();
  }

  get element(): HTMLElement {
    return this.popover.el;
  }

  get visible(): boolean {
    return this.popover.visible;
  }

  /** Set the handler for custom (non-attribute) button actions */
  setCustomActionHandler(handler: (key: string, context: ToolbarActionContext) => void): void {
    this.onCustomAction = handler;
  }

  /**
   * Add a button to the toolbar. Plugin buttons appear after a separator.
   * If a button with the same key already exists, it is replaced.
   */
  addButton(button: ToolbarButton): void {
    this.removeButton(button.key);
    this.pluginButtons.push(button);
    this.renderButtons();
  }

  /** Remove a plugin-added button by key. Returns true if found. */
  removeButton(key: string): boolean {
    const idx = this.pluginButtons.findIndex((b) => b.key === key);
    if (idx !== -1) {
      this.pluginButtons.splice(idx, 1);
      this.renderButtons();
      return true;
    }
    return false;
  }

  /** Get all currently registered buttons (built-in + plugin) */
  getButtons(): ReadonlyArray<ToolbarButton> {
    return [...this.builtinButtons, ...this.pluginButtons];
  }

  /**
   * Show the toolbar positioned relative to the given selection rect.
   * Positions above the selection by default; flips below if near viewport top.
   */
  show(selectionRect: DOMRect, activeAttrs: Attributes, context?: ToolbarActionContext): void {
    this.actionContext = context ?? null;
    this.syncActiveState(activeAttrs);

    this.popover.show(selectionRect);
  }

  /** Reposition the toolbar to follow a new anchor rect (e.g. on scroll) */
  reposition(selectionRect: DOMRect): void {
    this.popover.reposition(selectionRect);
  }

  /** Update the active state of buttons without repositioning */
  updateActiveAttributes(activeAttrs: Attributes, context?: ToolbarActionContext): void {
    if (context) this.actionContext = context;
    this.syncActiveState(activeAttrs);
  }

  hide(): void {
    this.popover.hide();
  }

  destroy(): void {
    this.popover.destroy();
  }

  /** Sync the active set from standard attributes + custom isActive checks */
  private syncActiveState(activeAttrs: Attributes): void {
    this.activeAttributes.clear();
    for (const [key, value] of Object.entries(activeAttrs)) {
      if (value) this.activeAttributes.add(key);
    }

    // Evaluate custom isActive for buttons that provide it
    if (this.actionContext) {
      for (const btn of [...this.builtinButtons, ...this.pluginButtons]) {
        if (btn.isActive) {
          if (btn.isActive(this.actionContext)) {
            this.activeAttributes.add(btn.attribute ?? btn.key);
          } else {
            this.activeAttributes.delete(btn.attribute ?? btn.key);
          }
        }
      }
    }

    this.updateButtonStates();
  }

  private renderButtons(): void {
    this.popover.el.innerHTML = "";

    const renderGroup = (buttons: ToolbarButton[]) => {
      for (const btn of buttons) {
        const button = document.createElement("button");
        button.type = "button";
        button.classList.add("blx-inline-toolbar-btn");
        button.dataset.buttonKey = btn.key;
        if (btn.attribute) button.dataset.attribute = btn.attribute;
        button.setAttribute("aria-label", btn.label);
        button.title = btn.label;

        if (typeof btn.icon === "string") {
          const span = document.createElement("span");
          span.classList.add(`blx-inline-toolbar-icon-${btn.key}`);
          span.textContent = btn.icon;
          button.appendChild(span);
        } else {
          btn.icon(button);
        }

        // Prevent the button tap/click from stealing focus/selection.
        // mousedown (desktop): preventDefault keeps the editor focused.
        // touchstart (mobile): preventDefault keeps the text selection alive,
        //   but also suppresses the subsequent click event — so on touch we
        //   fire the action on touchend instead.
        button.addEventListener("mousedown", (e) => { e.preventDefault(); });
        button.addEventListener("touchstart", (e) => { e.preventDefault(); }, { passive: false });

        // touchend: fire the action here on mobile (click won't fire after
        // touchstart preventDefault). Also preventDefault to suppress the
        // delayed mousedown/click the browser would otherwise synthesize.
        button.addEventListener("touchend", (e) => {
          e.preventDefault();
          this.handleButtonClick(btn);
        });

        // click: fire the action on desktop (mousedown preventDefault does
        // NOT suppress click, unlike touchstart).
        button.addEventListener("click", (e) => {
          e.preventDefault();
          this.handleButtonClick(btn);
        });

        this.popover.el.appendChild(button);
      }
    };

    renderGroup(this.builtinButtons);

    // Add separator + plugin buttons when present
    if (this.pluginButtons.length > 0) {
      const sep = document.createElement("div");
      sep.classList.add("blx-inline-toolbar-sep");
      this.popover.el.appendChild(sep);

      renderGroup(this.pluginButtons);
    }
  }

  private handleButtonClick(btn: ToolbarButton): void {
    if (btn.onAction && this.actionContext) {
      // Custom action — delegate to the plugin's handler
      btn.onAction(this.actionContext);
      return;
    }

    if (btn.onAction && !this.actionContext) {
      // Custom action but no context yet — fire through the editor's handler
      if (this.onCustomAction) {
        // Build a minimal context — the editor handler will fill in the rest
        this.onCustomAction(btn.key, this.actionContext!);
      }
      return;
    }

    // Standard attribute toggle
    const attr = btn.attribute ?? btn.key;
    const isActive = this.activeAttributes.has(attr);
    if (isActive) {
      this.activeAttributes.delete(attr);
    } else {
      this.activeAttributes.add(attr);
    }
    this.updateButtonStates();
    this.onFormat(attr, !isActive);
  }

  private updateButtonStates(): void {
    const buttons = this.popover.el.querySelectorAll<HTMLElement>(".blx-inline-toolbar-btn");
    for (const button of buttons) {
      const attr = button.dataset.attribute ?? button.dataset.buttonKey;
      if (attr) {
        button.classList.toggle("blx-inline-toolbar-btn-active", this.activeAttributes.has(attr));
      }
    }
  }
}
