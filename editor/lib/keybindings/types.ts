/** Key descriptor string, e.g. "shift+ArrowDown", "j", "G", "g,g" (sequence) */
export type KeyDescriptor = string;

export interface KeybindingMap {
  normal: Record<KeyDescriptor, string>;
  visualBlock: Record<KeyDescriptor, string>;
}
