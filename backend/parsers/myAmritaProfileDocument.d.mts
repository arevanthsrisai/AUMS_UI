export function readProfileIdentity(options?: { visibleOnly?: boolean; includePrivateContact?: boolean; doc?: Document }): { table: HTMLTableElement; profile: Record<string, string> } | undefined;
