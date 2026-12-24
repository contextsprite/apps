// Stands in for the Automerge binding and the Automerge library in the bound
// build (vite.bound.config.ts), so that build carries no merge library.
export class AutomergeSync {
  constructor() {
    throw new Error("This build of the editor has no Automerge. Use SpriteEditor.mountBound.");
  }
}
export function diffText(): never {
  throw new Error("This build of the editor has no Automerge.");
}
export default {};
