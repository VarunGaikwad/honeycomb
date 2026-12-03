import assert from 'node:assert/strict';
import test from 'node:test';
import { previewToolCall } from '../../src/extension/permission-modes/preview.ts';

const rows = (input: Record<string, unknown>) => previewToolCall('grep', input).preview.map(line => line.text);

test('grep approval summarizes the search and return format without raw JSON', () => {
  const input = { query: 'needle', '-i': true, output_mode: 'files_with_matches' };
  assert.equal(previewToolCall('grep', input).title, 'Search file contents?');
  assert.deepEqual(rows(input), [
    'Find text: needle (ignore case)',
    'Search in: current folder (.)',
    'Return to agent: matching file names only',
  ]);
  assert.deepEqual(rows({ query: 'needle' }), [
    'Find text: needle (case-sensitive)',
    'Search in: current folder (.)',
    'Return to agent: matching lines',
  ]);
  assert.deepEqual(rows({ query: 'needle', path: 'example.txt', output_mode: 'count' }), [
    'Find text: needle (case-sensitive)',
    'Search in: example.txt',
    'Return to agent: matching line counts per file',
  ]);
});

test('grep approval shows regex, path, filters, and context when supplied', () => {
  assert.deepEqual(rows({ pattern: '^\\w+$', path: 'src', glob: '*.ts', type: 'ts', context: 2 }), [
    'Regular expression: ^\\w+$ (case-sensitive)',
    'Search in: src',
    'Return to agent: matching lines',
    'File filter: *.ts',
    'File type: ts',
    'Surrounding lines on each side: 2',
  ]);
});

test('grep approval escapes control characters and visibly clips long arguments', () => {
  assert.deepEqual(rows({ query: 'first\n\x1b[2J', path: 'dir\u202e', glob: '*.ts\t', type: 't\rs' }), [
    'Find text: first\\n\\u001b[2J (case-sensitive)',
    'Search in: dir\\u202e',
    'Return to agent: matching lines',
    'Filename filter: *.ts\\t',
    'File type: t\\rs',
  ]);
  const text = rows({ query: 'a'.repeat(511) + '🐝' + 'tail', '-i': true })[0]!;
  assert.match(text, /^Find text: a+ \[preview truncated\] \(ignore case\)$/);
  assert.ok(text.length < 600);
});
