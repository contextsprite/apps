import type { SchemaRegistry } from "../schema";
import { paragraphPlugin } from "./paragraph";
import { headingPlugin } from "./heading";
import { listPlugin } from "./list";
import { codeBlockPlugin } from "./code";
import { horizontalRulePlugin } from "./horizontal-rule";
import { checklistPlugin } from "./checklist";
import { imagePlugin } from "./image";
import { tablePlugin } from "./table";
import { blockquotePlugin } from "./blockquote";

export { paragraphPlugin } from "./paragraph";
export { headingPlugin } from "./heading";
export { listPlugin } from "./list";
export { codeBlockPlugin, CODE_LANGUAGES } from "./code";
export { horizontalRulePlugin } from "./horizontal-rule";
export { checklistPlugin } from "./checklist";
export { imagePlugin } from "./image";
export { tablePlugin } from "./table";
export { blockquotePlugin } from "./blockquote";
export { renderAttributedString, setUrlResolver, resolveUrl, getBlockDir, setBlockRefRenderCallback } from "./render-utils";
export type { ParagraphMetadata } from "./paragraph";
export type { HeadingMetadata, TaskStatus } from "./heading";
export type { ListMetadata } from "./list";
export type { CodeBlockMetadata } from "./code";
export type { HorizontalRuleMetadata } from "./horizontal-rule";
export type { ChecklistMetadata } from "./checklist";
export type { ImageMetadata } from "./image";
export type { TableMetadata } from "./table";
export type { BlockquoteMetadata } from "./blockquote";

/** Register the default set of block type plugins */
export function registerDefaultPlugins(registry: SchemaRegistry): void {
  registry.register(paragraphPlugin);
  registry.register(headingPlugin);
  registry.register(listPlugin);
  registry.register(codeBlockPlugin);
  registry.register(horizontalRulePlugin);
  registry.register(checklistPlugin);
  registry.register(imagePlugin);
  registry.register(tablePlugin);
  registry.register(blockquotePlugin);

  // Aliases for renamed block types (backwards compatibility)
  registry.registerAlias("task-list", "checklist");
}
