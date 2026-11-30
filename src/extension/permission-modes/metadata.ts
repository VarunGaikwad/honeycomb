import path from 'node:path';
import { isProtectedWrite, isWithin, resolvePermissionPath } from './paths.ts';
import { decidePermission, type PermissionRules } from './policy.ts';

/** Resolve a name for local display only, without obtaining broader access than an ordinary read. */
export function permittedMetadataPath(cwd: string, mode: string, name: string, rules: PermissionRules, tool: 'read' | 'ls' = 'read') {
  try {
    if (!name || name.includes('\0') || name.length > 4096) return;
    const lexical = path.resolve(cwd, name), root = resolvePermissionPath(cwd, '.');
    const resolved = resolvePermissionPath(cwd, name);
    if (!isWithin(root, resolved) || !isWithin(path.resolve(cwd), lexical) ||
        isProtectedWrite(lexical) || isProtectedWrite(resolved)) return;
    const relative = path.relative(root, resolved);
    if (path.join(root, path.relative(cwd, lexical)) !== resolved) return;
    if (decidePermission(mode, tool, { path: name }, cwd, rules).action !== 'allow') return;
    return { absolute: resolved, relative: relative.split(path.sep).join('/') };
  } catch { /* Refuse names that cannot be classified safely. */ }
}
