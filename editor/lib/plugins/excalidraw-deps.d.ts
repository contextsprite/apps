// Ambient module declarations for optional peer dependencies used by the
// Excalidraw plugin.  These are dynamically imported at runtime and may not
// be installed, so we declare minimal types to satisfy the TypeScript compiler.

declare module "react" {
  const React: any;
  export = React;
  export function createElement(type: any, props?: any, ...children: any[]): any;
}

declare module "react-dom/client" {
  export function createRoot(container: Element | DocumentFragment): {
    render(element: any): void;
    unmount(): void;
  };
}

declare module "@excalidraw/excalidraw" {
  export const Excalidraw: any;
  export function exportToSvg(opts: any): Promise<SVGSVGElement>;
}

declare module "@excalidraw/excalidraw/index.css" {
  const css: string;
  export default css;
}
