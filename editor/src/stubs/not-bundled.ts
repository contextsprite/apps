// Diagram and drawing blocks need large optional libraries (mermaid, react,
// excalidraw) that this prototype does not bundle. The plugins import them
// lazily and already handle a failed import, so this stub simply fails.
throw new Error("optional library is not bundled in this build");
export default {} as any;
