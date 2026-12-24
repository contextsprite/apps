import type { BlockTypePlugin, BlockMetadata, ConversionTarget } from "./types";
import type { BlockJSON } from "../types";

/**
 * Registry for block type plugins.
 */
export class SchemaRegistry {
  private plugins = new Map<string, BlockTypePlugin>();
  private aliases = new Map<string, string>();

  register(plugin: BlockTypePlugin<BlockMetadata>): void {
    if (this.plugins.has(plugin.type)) {
      throw new Error(`Block type "${plugin.type}" is already registered`);
    }
    this.plugins.set(plugin.type, plugin);
  }

  unregister(type: string): boolean {
    return this.plugins.delete(type);
  }

  /**
   * Register an alias so that old/renamed block types resolve to a current plugin.
   * When blocks are loaded with `oldType`, they will be treated as `newType`.
   */
  registerAlias(oldType: string, newType: string): void {
    this.aliases.set(oldType, newType);
  }

  get(type: string): BlockTypePlugin | undefined {
    return this.plugins.get(type) ?? this.plugins.get(this.aliases.get(type) ?? "");
  }

  has(type: string): boolean {
    return this.plugins.has(type) || this.plugins.has(this.aliases.get(type) ?? "");
  }

  /**
   * Resolve a block type through aliases. Returns the canonical type name.
   */
  resolveType(type: string): string {
    return this.aliases.get(type) ?? type;
  }

  /**
   * Migrate an array of block JSON objects, rewriting any aliased types
   * to their canonical names. Returns true if any blocks were modified.
   */
  migrateBlocks(blocks: BlockJSON[]): boolean {
    let migrated = false;
    for (const block of blocks) {
      const resolved = this.resolveType(block.type);
      if (resolved !== block.type) {
        block.type = resolved;
        migrated = true;
      }
    }
    return migrated;
  }

  getAll(): ReadonlyArray<BlockTypePlugin> {
    return [...this.plugins.values()];
  }

  getTypes(): ReadonlyArray<string> {
    return [...this.plugins.keys()];
  }

  /**
   * Get the conversion targets for a given block type.
   * If the plugin defines `convertibleTo()`, use that.
   * Otherwise, build a default list from all registered text-content plugins.
   */
  getConversionTargets(type: string): ConversionTarget[] {
    const plugin = this.plugins.get(type);
    if (!plugin) return [];

    if (plugin.convertibleTo) {
      return plugin.convertibleTo();
    }

    // Default: all text-content plugins except the current type
    // (skip inconvertible plugins like "title" — they shouldn't appear as targets)
    const targets: ConversionTarget[] = [];
    for (const p of this.plugins.values()) {
      if (p.type === type) continue;
      if (!p.hasTextContent) continue;
      if (p.inconvertible) continue;
      targets.push({
        type: p.type,
        label: p.label,
      });
    }
    return targets;
  }
}
