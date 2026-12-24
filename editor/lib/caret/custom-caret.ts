const ACTIVE_RESET_MS = 600;

export class CustomCaret {
  private _el: HTMLDivElement;
  private _container: HTMLElement;
  private _x: number | null = null;
  private _y: number | null = null;
  private _enabled = true;
  private _caretEnabled = true;
  private _focused = false;
  private _activeTimer: ReturnType<typeof setTimeout> | null = null;
  private _clipElement: HTMLElement | null = null;
  private _clipRectCache: DOMRect | null = null;
  private _updateRaf: number | null = null;
  private _bound_onSelectionChange: () => void;
  private _bound_onKeyDown: (e: KeyboardEvent) => void;
  private _bound_onScroll: () => void;
  private _bound_onResize: () => void;
  private _bound_onFocusIn!: (e: FocusEvent) => void;
  private _bound_onFocusOut!: (e: FocusEvent) => void;
  private _resizeObserver: ResizeObserver;

  constructor(container: HTMLElement) {
    this._container = container;

    this._el = document.createElement("div");
    this._el.className = "blx-caret blx-caret--hidden";
    this._el.style.height = "1.15em";
    container.appendChild(this._el);

    this._bound_onSelectionChange = this._onSelectionChange.bind(this);
    this._bound_onKeyDown = this._onKeyDown.bind(this);
    this._bound_onScroll = this._onScroll.bind(this);
    this._bound_onResize = this._onResize.bind(this);

    document.addEventListener("selectionchange", this._bound_onSelectionChange);
    document.addEventListener("keydown", this._bound_onKeyDown, true);
    document.addEventListener("scroll", this._bound_onScroll, true);
    window.addEventListener("resize", this._bound_onResize);

    this._resizeObserver = new ResizeObserver(this._bound_onResize);
    this._resizeObserver.observe(container);

    this._bound_onFocusIn = this._onFocusIn.bind(this);
    this._bound_onFocusOut = this._onFocusOut.bind(this);
    container.addEventListener("focusin", this._bound_onFocusIn);
    container.addEventListener("focusout", this._bound_onFocusOut);
  }

  /** No-op, kept for API compatibility with editor.ts split/merge calls. */
  suppressAnimation(): void {}

  recalculate(): void {
    this._invalidateClipRect();
    this._update();
  }

  hide(): void {
    this._el.classList.add("blx-caret--hidden");
  }

  setEnabled(enabled: boolean): void {
    this._enabled = enabled;
    if (!enabled) {
      this.hide();
    } else {
      this._update();
    }
  }

  setCaretEnabled(enabled: boolean): void {
    this._caretEnabled = enabled;
    if (!enabled) {
      this.hide();
    } else {
      // Always try to update — _update() safely exits if no valid selection.
      // This ensures the caret reappears after dialogs that stole focus.
      this._update();
    }
  }

  /** @deprecated Use setClipElement instead */
  setClipInset(_inset: { top?: number; bottom?: number }): void {}

  /** Set an element whose visible bounds clip the caret (e.g. the scroll host). */
  setClipElement(el: HTMLElement | null): void {
    this._clipElement = el;
    this._invalidateClipRect();
  }

  destroy(): void {
    document.removeEventListener("selectionchange", this._bound_onSelectionChange);
    document.removeEventListener("keydown", this._bound_onKeyDown, true);
    document.removeEventListener("scroll", this._bound_onScroll, true);
    window.removeEventListener("resize", this._bound_onResize);
    this._container.removeEventListener("focusin", this._bound_onFocusIn);
    this._container.removeEventListener("focusout", this._bound_onFocusOut);
    this._resizeObserver.disconnect();
    if (this._activeTimer !== null) {
      clearTimeout(this._activeTimer);
      this._activeTimer = null;
    }
    if (this._updateRaf !== null) {
      cancelAnimationFrame(this._updateRaf);
      this._updateRaf = null;
    }
    this._el.remove();
  }

  private _onFocusIn(_e: FocusEvent): void {
    this._focused = true;
    if (this._caretEnabled) {
      this._scheduleUpdate();
    }
  }

  private _onFocusOut(e: FocusEvent): void {
    const related = e.relatedTarget as Node | null;
    if (!related || !this._container.contains(related)) {
      this._focused = false;
      this.hide();
    }
  }

  private _onSelectionChange(): void {
    this._scheduleUpdate();
  }

  private _onKeyDown(_e: KeyboardEvent): void {
    this._el.classList.add("blx-caret--active");
    if (this._activeTimer !== null) clearTimeout(this._activeTimer);
    this._activeTimer = setTimeout(() => {
      this._el.classList.remove("blx-caret--active");
      this._activeTimer = null;
    }, ACTIVE_RESET_MS);
  }

  private _onScroll(): void {
    this._invalidateClipRect();
    this._scheduleUpdate();
  }

  private _onResize(): void {
    this._invalidateClipRect();
    this._scheduleUpdate();
  }

  private _scheduleUpdate(): void {
    if (this._updateRaf !== null) return;
    this._updateRaf = requestAnimationFrame(() => {
      this._updateRaf = null;
      this._update();
    });
  }

  private _invalidateClipRect(): void {
    this._clipRectCache = null;
  }

  private _update(): void {
    if (!this._enabled || !this._caretEnabled) return;

    const sel = window.getSelection();
    if (!sel || sel.rangeCount === 0) {
      this.hide();
      return;
    }

    if (!sel.isCollapsed) {
      this.hide();
      return;
    }

    const range = sel.getRangeAt(0);
    if (!this._container.contains(range.startContainer)) {
      this.hide();
      return;
    }

    // Only show caret inside contenteditable regions
    const anchorNode = range.startContainer instanceof Element
      ? range.startContainer
      : range.startContainer.parentElement;
    if (!anchorNode?.closest("[contenteditable='true']")) {
      this.hide();
      return;
    }

    if (typeof range.getBoundingClientRect !== "function") {
      this.hide();
      return;
    }
    const rect = range.getBoundingClientRect();

    let newX: number;
    let newY: number;
    let newH: number;

    if (rect.height === 0) {
      const node = range.startContainer instanceof Element
        ? range.startContainer
        : range.startContainer.parentElement;
      const editable = node?.closest("[contenteditable]") as HTMLElement | null;
      if (!editable) { this.hide(); return; }
      const elRect = editable.getBoundingClientRect();
      if (elRect.height === 0) { this.hide(); return; }
      const style = getComputedStyle(editable);
      const lh = parseFloat(style.lineHeight);
      newH = isNaN(lh) ? parseFloat(style.fontSize) * 1.2 : lh;
      const paddingLeft = parseFloat(style.paddingLeft) || 0;
      const paddingTop = parseFloat(style.paddingTop) || 0;

      // For pre-formatted elements (code/mermaid), getBoundingClientRect()
      // returns all zeros at \n boundaries. Compute position from the text:
      // count \n chars before cursor to get line number, then use line-height.
      const ws = style.whiteSpace;
      if (ws === "pre" || ws === "pre-wrap") {
        let lineNumber: number;
        if (range.startContainer.nodeType === Node.TEXT_NODE) {
          const text = range.startContainer.textContent ?? "";
          const textBefore = text.slice(0, range.startOffset);
          lineNumber = (textBefore.match(/\n/g) || []).length;
        } else {
          const fullText = editable.textContent ?? "";
          lineNumber = (fullText.match(/\n/g) || []).length;
        }
        newX = elRect.left + paddingLeft;
        newY = elRect.top + paddingTop + lineNumber * newH;
      } else {
        newX = elRect.left + paddingLeft;
        newY = elRect.top + paddingTop;
      }
    } else {
      newX = rect.left;
      newY = rect.top;
      newH = rect.height;
    }

    this._placeTo(newX, newY, newH);
  }

  /** Instant-place the caret at the given viewport coordinates. */
  private _placeTo(x: number, y: number, h: number): void {
    this._x = x;
    this._y = y;

    this._el.style.left = `${x}px`;
    this._el.style.top = `${y}px`;
    this._el.style.height = `${h}px`;

    // Clip the caret to the scroll host bounds so it doesn't peek behind chrome.
    // clip-path inset() values are relative to the element's own box.
    // When fully clipped, the caret is visually invisible — no need to toggle hidden.
    const clipRect = this._clipRectCache ??
      ((this._clipElement ?? this._container).getBoundingClientRect());
    this._clipRectCache = clipRect;
    const clipTop = Math.max(0, clipRect.top - y);
    const clipBottom = Math.max(0, (y + h) - clipRect.bottom);
    if (clipTop > 0 || clipBottom > 0) {
      this._el.style.clipPath = `inset(${clipTop}px 0 ${clipBottom}px 0)`;
    } else {
      this._el.style.clipPath = "";
    }

    this._el.classList.remove("blx-caret--hidden");
  }
}
