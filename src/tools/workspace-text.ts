import { closeSync, constants, fstatSync, lstatSync, openSync, readSync, realpathSync, type Stats } from 'node:fs';
import path from 'node:path';
import { isProtectedWrite, isWithin } from '../extension/permission-modes/paths.ts';

/** Inspect each path component from a canonical workspace, without following aliases. */
export function unlinkedWorkspacePath(root: string, file: string, directory = false) {
  if (!isWithin(root, file) || isProtectedWrite(file) || realpathSync(root) !== root || !lstatSync(root).isDirectory()) {
    throw new Error('Expected a non-protected workspace path');
  }
  let current = root;
  let stat = lstatSync(root);
  for (const part of path.relative(root, file).split(path.sep).filter(Boolean)) {
    current = path.join(current, part);
    stat = lstatSync(current);
    if (current !== file && !stat.isDirectory()) throw new Error('Expected an unlinked workspace directory');
  }
  if (directory ? !stat.isDirectory() : !stat.isFile() || stat.nlink !== 1) {
    throw new Error(`Expected an unlinked workspace ${directory ? 'directory' : 'file'}`);
  }
  return stat;
}

export function readWorkspaceText(root: string, file: string, maxBytes: number, permitted: () => boolean): string {
  const sameFile = (a: Stats, b: Stats) =>
    a.dev === b.dev && a.ino === b.ino && a.size === b.size && a.mtimeMs === b.mtimeMs && a.ctimeMs === b.ctimeMs;
  if (!permitted()) throw new Error('Workspace read is not permitted');
  const before = unlinkedWorkspacePath(root, file);
  if (before.size > maxBytes) throw new Error(`Workspace text exceeds ${maxBytes} bytes`);
  const fd = openSync(file, constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK);
  try {
    const opened = fstatSync(fd);
    if (!opened.isFile() || opened.nlink !== 1 || !sameFile(before, opened) ||
        !sameFile(opened, unlinkedWorkspacePath(root, file)) || !permitted()) {
      throw new Error('Workspace file or permission changed');
    }
    const buffer = Buffer.alloc(opened.size + 1);
    let length = 0;
    while (length < buffer.length) {
      const count = readSync(fd, buffer, length, buffer.length - length, length);
      if (!count) break;
      length += count;
    }
    if (length !== opened.size || !sameFile(opened, fstatSync(fd)) ||
        !sameFile(opened, unlinkedWorkspacePath(root, file)) || !permitted()) {
      throw new Error('Workspace file or permission changed');
    }
    const bytes = buffer.subarray(0, length);
    const text = new TextDecoder('utf-8', { fatal: true, ignoreBOM: true }).decode(bytes);
    if (/[\0-\x08\x0b\x0c\x0e-\x1f]/.test(text)) throw new Error('Expected UTF-8 text');
    return text;
  } finally { closeSync(fd); }
}
