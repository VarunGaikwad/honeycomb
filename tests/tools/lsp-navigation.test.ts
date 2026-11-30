import assert from 'node:assert/strict';
import { mkdtemp, realpath, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { pathToFileURL } from 'node:url';
import { createLspTool, documentSymbols, validLspArgs } from '../../src/tools/lsp.ts';

const span = { start: { line: 0, character: 0 }, end: { line: 0, character: 2 } };

test('navigation actions use zero-based coordinates only for implementation queries', () => {
  const args = { path: 'source.ts', language_id: 'typescript' };
  assert.equal(validLspArgs({ ...args, action: 'implementation', line: 0, character: 2 }), true);
  assert.equal(validLspArgs({ ...args, action: 'implementation' }), false);
  assert.equal(validLspArgs({ ...args, action: 'document_symbols' }), true);
  assert.equal(validLspArgs({ ...args, action: 'document_symbols', line: 0, character: 2 }), false);
});

test('document symbols are bounded, hierarchical, and cannot refer to another document', () => {
  const uri = 'file:///workspace/local.ts';
  const result = documentSymbols([
    { name: 'excluded', location: { uri: 'file:///workspace/private.ts', range: span } },
    { name: 'class', kind: 5, range: span, children: [{ name: 'method', kind: 6, range: span }] },
    { name: 'legacy', kind: 12, location: { uri, range: span }, containerName: 'ignored' },
    { name: 'x'.repeat(300), range: span },
    ...Array.from({ length: 90 }, () => ({ name: 'other', range: span })),
  ], uri);
  assert.deepEqual(result.slice(0, 3), [
    { name: 'class', kind: 5, depth: 0, range: span },
    { name: 'method', kind: 6, depth: 1, range: span },
    { name: 'legacy', kind: 12, depth: 0, range: span },
  ]);
  assert.equal(result[3].name.length, 160);
  assert.equal(result.length, 40);
});

test('navigation executes the correct LSP requests and filters inaccessible implementation targets', async t => {
  const dir = await mkdtemp(join(tmpdir(), 'honeycomb-lsp-navigation-'));
  t.after(() => rm(dir, { recursive: true, force: true }));
  const cwd = await realpath(dir), server = await realpath(process.execPath);
  const source = join(cwd, 'source.ts'), hidden = join(cwd, 'private.ts');
  const uri = pathToFileURL(source).href;
  await writeFile(source, 'ab\n');
  await writeFile(hidden, 'ab\n');
  const calls: string[] = [];
  const tool = createLspTool(async (executable, root, _signal, query) => {
    assert.equal(executable, server);
    assert.equal(root, cwd);
    return query({
      notify() {}, onNotification() {},
      async request(method, params) {
        if (method === 'initialize') return { capabilities: { positionEncoding: 'utf-16' } };
        calls.push(method);
        if (method === 'textDocument/documentSymbol') {
          assert.deepEqual(params, { textDocument: { uri } });
          return [{ name: 'source', range: span }];
        }
        assert.deepEqual(params, { textDocument: { uri }, position: { line: 0, character: 0 } });
        return [{ targetUri: uri, targetSelectionRange: span }, { uri: pathToFileURL(hidden).href, range: span }];
      },
    });
  });
  const context = { workingDirectory: cwd, sessionId: 's', authorizeLsp: async () => server, canReadLspLocation: (file: string) => file === source };
  const args = { path: 'source.ts', language_id: 'typescript' };
  const symbols = await tool.execute({ ...args, action: 'document_symbols' }, context);
  const implementation = await tool.execute({ ...args, action: 'implementation', line: 0, character: 0 }, context);
  assert.deepEqual(calls, ['textDocument/documentSymbol', 'textDocument/implementation']);
  assert.equal(JSON.parse(symbols.output!)[0].name, 'source');
  assert.deepEqual(JSON.parse(implementation.output!), [{ path: 'source.ts', range: span }]);
});
