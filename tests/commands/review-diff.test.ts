import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { registerSecurityReviewCommand } from '../../src/commands/security-review.ts';
import { validatedReviewReport } from '../../src/commands/review-report.ts';

const report = { summary: 'One improvement', findings: [{ severity: 'low', file: 'sample.txt', line: 1, message: 'Add a boundary test.' }], limitations: 'Local diff only.' };

test('review report validation rejects unknown fields, invalid ranges and invalid JSON', () => {
  assert.deepEqual(JSON.parse(validatedReviewReport(JSON.stringify(report))!), report);
  assert.equal(validatedReviewReport('```json\n{}\n```'), undefined);
  assert.equal(validatedReviewReport(JSON.stringify({ ...report, raw: true })), undefined);
  assert.equal(validatedReviewReport(JSON.stringify({ ...report, findings: [{ ...report.findings[0], line: 0 }] })), undefined);
  assert.equal(validatedReviewReport(JSON.stringify({ ...report, summary: 'x'.repeat(800) })), undefined);
});

test('/review-diff requires explicit approval, sends only a tool-free diff, and displays validated JSON', async t => {
  const cwd = await mkdtemp(join(tmpdir(), 'bi-review-diff-'));
  t.after(() => rm(cwd, { recursive: true, force: true }));
  execFileSync('git', ['init', '-q'], { cwd });
  await writeFile(join(cwd, 'sample.txt'), 'new text\n');
  execFileSync('git', ['add', '--', 'sample.txt'], { cwd });
  const commands = new Map<string, Function>();
  let allow = false, prompts = 0, requests = 0, trusted = false, response = JSON.stringify(report);
  const rendered: string[] = [];
  const model = { provider: 'test', id: 'local' };
  registerSecurityReviewCommand({ on() {}, registerCommand: (name: string, command: { handler: Function }) => commands.set(name, command.handler),
    sendUserMessage: () => assert.fail('not an agent turn'), appendEntry: () => assert.fail('no transcript mutation') } as never,
    { mode: 'default', prompter: { confirm: async () => { prompts++; return allow; } } } as never, { specialists: true });
  const ctx = { cwd, model, hasUI: true, mode: 'tui', isIdle: () => true, hasPendingMessages: () => false,
    isProjectTrusted: () => trusted, sessionManager: { getSessionId: () => 'session', getLeafId: () => 'leaf' },
    modelRegistry: { streamSimple: (_: unknown, input: any, options: any) => {
      requests++;
      assert.deepEqual(input.tools, []);
      assert.equal(input.messages.length, 1);
      assert.match(input.messages[0].content, /\+new text/);
      assert.match(input.systemPrompt, /test coverage/);
      assert.equal(options.maxRetries, 0);
      return { async *[Symbol.asyncIterator]() { yield { type: 'text_delta', delta: response }; }, result: async () => ({ stopReason: 'stop' }) };
    } },
    ui: { notify() {}, custom: async (factory: Function) => {
      let close!: () => void;
      const finished = new Promise<void>(resolve => { close = resolve; });
      const panel = factory({ requestRender() {}, terminal: { rows: 40 } }, { fg: (_: string, s: string) => s },
        { matches: (a: string, b: string) => a === b }, close);
      await new Promise(resolve => setImmediate(resolve));
      rendered.push(panel.render(180).join('\n'));
      panel.handleInput('tui.select.cancel');
      await finished;
    } },
  };
  const run = () => commands.get('review-diff')!('tests staged --json', ctx);
  await run();
  assert.equal(prompts, 0);
  trusted = true;
  await run();
  assert.equal(prompts, 1);
  assert.equal(requests, 0);
  allow = true;
  await run();
  assert.equal(requests, 1);
  assert.match(rendered[0]!, /Schema-validated JSON/);
  assert.match(rendered[0]!, /"summary": "One improvement"/);
  response = 'unvalidated response';
  await run();
  assert.match(rendered[1]!, /did not return a valid JSON report/);
  assert.doesNotMatch(rendered[1]!, /unvalidated response/);
});
