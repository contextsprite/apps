/**
 * Replay UI — slider + transport controls anchored below the editor.
 *
 * Shows a timeline slider and play/pause/step controls that let the user
 * scrub through the CRDT operation log to see how the document was built.
 */

import { iconHtml, X, ChevronsLeft, ChevronsRight, Pause, Play } from "../util/icons";

export interface ReplayUICallbacks {
  onSeek(position: number): void;
  onPlay(): void;
  onPause(): void;
  onStepForward(): void;
  onStepBackward(): void;
  onExit(): void;
  getIsPlaying(): boolean;
  getCurrentPosition(): number;
  getTotalOperations(): number;
}

export class ReplayUI {
  private container: HTMLElement;
  private slider: HTMLInputElement;
  private playBtn: HTMLButtonElement;
  private stepBackBtn: HTMLButtonElement;
  private stepFwdBtn: HTMLButtonElement;
  private exitBtn: HTMLButtonElement;
  private posLabel: HTMLSpanElement;
  private callbacks: ReplayUICallbacks;

  constructor(editorRoot: HTMLElement, callbacks: ReplayUICallbacks) {
    this.callbacks = callbacks;
    this.container = document.createElement("div");
    this.container.className = "blx-replay-bar";

    // ── Transport buttons ──
    this.exitBtn = this.createButton("blx-replay-exit-btn", "Exit", () => {
      this.callbacks.onExit();
    });
    this.exitBtn.title = "Exit replay mode";
    this.exitBtn.innerHTML = iconHtml(X, 14);

    this.stepBackBtn = this.createButton("blx-replay-btn", "Step back", () => {
      this.callbacks.onStepBackward();
      this.update();
    });
    this.stepBackBtn.title = "Step backward";
    this.stepBackBtn.innerHTML = iconHtml(ChevronsLeft, 14);

    this.playBtn = this.createButton("blx-replay-btn blx-replay-play-btn", "Play", () => {
      if (this.callbacks.getIsPlaying()) {
        this.callbacks.onPause();
      } else {
        this.callbacks.onPlay();
      }
      this.update();
    });
    this.playBtn.title = "Play / Pause";

    this.stepFwdBtn = this.createButton("blx-replay-btn", "Step forward", () => {
      this.callbacks.onStepForward();
      this.update();
    });
    this.stepFwdBtn.title = "Step forward";
    this.stepFwdBtn.innerHTML = iconHtml(ChevronsRight, 14);

    // ── Slider ──
    this.slider = document.createElement("input");
    this.slider.type = "range";
    this.slider.className = "blx-replay-slider";
    this.slider.min = "0";
    this.slider.max = "0";
    this.slider.value = "0";
    this.slider.addEventListener("input", () => {
      this.callbacks.onSeek(parseInt(this.slider.value, 10));
      this.updateLabel();
    });

    // ── Position label ──
    this.posLabel = document.createElement("span");
    this.posLabel.className = "blx-replay-pos";

    // ── Title ──
    const title = document.createElement("span");
    title.className = "blx-replay-title";
    title.textContent = "Replay";

    // ── Assemble ──
    const controls = document.createElement("div");
    controls.className = "blx-replay-controls";
    controls.appendChild(this.exitBtn);
    controls.appendChild(title);
    controls.appendChild(this.stepBackBtn);
    controls.appendChild(this.playBtn);
    controls.appendChild(this.stepFwdBtn);

    const sliderWrap = document.createElement("div");
    sliderWrap.className = "blx-replay-slider-wrap";
    sliderWrap.appendChild(this.slider);
    sliderWrap.appendChild(this.posLabel);

    this.container.appendChild(controls);
    this.container.appendChild(sliderWrap);

    editorRoot.appendChild(this.container);
    this.update();
  }

  /** Refresh slider range, position, and play/pause icon */
  update(): void {
    const total = this.callbacks.getTotalOperations();
    const pos = this.callbacks.getCurrentPosition();
    this.slider.max = String(total);
    this.slider.value = String(pos);
    this.updateLabel();
    this.updatePlayIcon();
    this.stepBackBtn.disabled = pos <= 0;
    this.stepFwdBtn.disabled = pos >= total;
  }

  private updateLabel(): void {
    const total = this.callbacks.getTotalOperations();
    const pos = parseInt(this.slider.value, 10);
    this.posLabel.textContent = `${pos} / ${total}`;
  }

  private updatePlayIcon(): void {
    if (this.callbacks.getIsPlaying()) {
      // Pause icon
      this.playBtn.innerHTML = iconHtml(Pause, 14);
    } else {
      // Play icon
      this.playBtn.innerHTML = iconHtml(Play, 14, { fill: "currentColor", stroke: "none" });
    }
  }

  destroy(): void {
    this.container.remove();
  }

  private createButton(
    className: string,
    label: string,
    handler: () => void,
  ): HTMLButtonElement {
    const btn = document.createElement("button");
    btn.className = className;
    btn.setAttribute("aria-label", label);
    btn.addEventListener("click", handler);
    return btn;
  }
}
