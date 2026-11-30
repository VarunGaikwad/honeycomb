import { constants, promises as fs } from 'node:fs';
import path from 'node:path';
import type { ToolContext, ToolResult } from '../types/index.ts';
import { isProtectedWrite, isWithin } from '../extension/permission-modes/paths.ts';

const MAX_BYTES = 2 * 1024 * 1024;
const MAX_DIMENSION = 4096;
const pngHeader = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);

export function imageMime(input: unknown): 'image/png' | 'image/jpeg' | undefined {
  if (typeof input !== 'string') return;
  const extension = path.extname(input).toLowerCase();
  if (extension === '.png') return 'image/png';
  if (extension === '.jpg' || extension === '.jpeg') return 'image/jpeg';
}

function dimensions(bytes: Buffer, mimeType: NonNullable<ReturnType<typeof imageMime>>) {
  if (mimeType === 'image/png') {
    if (bytes.length < 33 || !bytes.subarray(0, 8).equals(pngHeader) || bytes.readUInt32BE(8) !== 13 || bytes.toString('ascii', 12, 16) !== 'IHDR') return;
    return { width: bytes.readUInt32BE(16), height: bytes.readUInt32BE(20) };
  }
  if (bytes.length < 4 || bytes.readUInt16BE(0) !== 0xffd8) return;
  let i = 2;
  while (i < bytes.length && bytes[i++] === 0xff) {
    while (bytes[i] === 0xff) i++;
    const marker = bytes[i++];
    if (marker === 0xda || marker === 0xd9 || i + 2 > bytes.length) return;
    const length = bytes.readUInt16BE(i);
    if (length < 2 || i + length > bytes.length) return;
    if ([0xc0, 0xc1, 0xc2].includes(marker) && length >= 8) {
      return { width: bytes.readUInt16BE(i + 5), height: bytes.readUInt16BE(i + 3) };
    }
    i += length;
  }
}

export async function readImage(input: string, resolved: string, ctx: ToolContext): Promise<ToolResult> {
  const mimeType = imageMime(input)!;
  const root = await fs.realpath(ctx.workingDirectory);
  if (!isWithin(root, resolved) || isProtectedWrite(resolved) || path.resolve(root, input) !== resolved || await fs.realpath(resolved) !== resolved) {
    return { success: false, error: 'Image reads require a non-protected path without symlinks inside the workspace' };
  }
  if (ctx.authorizeImage && !ctx.authorizeImage()) return { success: false, error: 'Image attachment was not approved or the selected model cannot accept images' };
  ctx.signal?.throwIfAborted();
  const file = await fs.open(resolved, constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK);
  try {
    const stat = await file.stat();
    if (!stat.isFile() || stat.nlink !== 1 || stat.size > MAX_BYTES) {
      return { success: false, error: 'Image reads require a regular single-link file of at most 2 MiB' };
    }
    const buffer = Buffer.alloc(stat.size + 1);
    let length = 0;
    while (length < buffer.length) {
      ctx.signal?.throwIfAborted();
      const { bytesRead } = await file.read(buffer, length, buffer.length - length, length);
      if (!bytesRead) break;
      length += bytesRead;
    }
    if (length !== stat.size || await fs.realpath(resolved) !== resolved) {
      return { success: false, error: 'Image changed while reading' };
    }
    const bytes = buffer.subarray(0, length);
    const size = dimensions(bytes, mimeType);
    if (!size?.width || !size.height || size.width > MAX_DIMENSION || size.height > MAX_DIMENSION) {
      return { success: false, error: 'Expected a PNG or JPEG with matching headers and dimensions of at most 4096 × 4096' };
    }
    ctx.signal?.throwIfAborted();
    if (ctx.imageApprovalCurrent?.() === false) return { success: false, error: 'Image approval is no longer valid' };
    return { success: true, output: `Read image (${mimeType}, ${size.width} × ${size.height}).`, image: { type: 'image', mimeType, data: bytes.toString('base64') } };
  } finally { await file.close(); }
}
