export interface CommandEntry {
  description: string;
  handler: (args?: string) => void;
}

export interface ExternalCommandEntry {
  id: string;
  label: string;
  description: string;
  execute: (args?: string) => void;
}

export class CommandRegistry {
  private commands = new Map<string, CommandEntry>();

  register(name: string, entry: CommandEntry): void {
    this.commands.set(name, entry);
  }

  unregister(name: string): void {
    this.commands.delete(name);
  }

  execute(name: string, args?: string): void {
    const entry = this.commands.get(name);
    if (entry) entry.handler(args);
  }

  list(): Array<{ name: string; description: string }> {
    return Array.from(this.commands.entries()).map(([name, entry]) => ({
      name,
      description: entry.description,
    }));
  }

  has(name: string): boolean {
    return this.commands.has(name);
  }

  filter(prefix: string): Array<{ name: string; description: string }> {
    return this.list().filter((cmd) => cmd.name.startsWith(prefix));
  }

  listFull(): ExternalCommandEntry[] {
    return Array.from(this.commands.entries()).map(([name, entry]) => ({
      id: `editor:${name}`,
      label: name.charAt(0).toUpperCase() + name.slice(1),
      description: entry.description,
      execute: (args?: string) => entry.handler(args),
    }));
  }
}
