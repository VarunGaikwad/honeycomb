import assert from 'node:assert/strict';
import { test } from 'node:test';
import { mkdtemp, mkdir, rm, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { stripVTControlCharacters } from 'node:util';
import { styleText, type TextStyle } from '@earendil-works/pi-tui';
import { ASCII } from '../../src/tui/text.ts';
import { registerWorkingFeedback } from '../../src/tui/working-feedback.ts';

test('working feedback styles each phase and keeps alternate phrases stable per run', () => {
  const handlers = new Map<string, Function>();
  let message = '';
  type Indicator = { frames: string[]; intervalMs?: number };
  const indicators: (Indicator | undefined)[] = [];
  const ctx = { mode: 'tui', ui: {
    theme: { style: (text: string, style: TextStyle) => styleText(text, style, 'truecolor') },
    setWorkingMessage: (value = '') => { message = value; },
    setWorkingIndicator: (value?: Indicator) => { indicators.push(value); },
  } };
  registerWorkingFeedback({ on: (name: string, cb: Function) => handlers.set(name, cb) } as any,
    { enabled: false, delayMs: 20 });
  const emit = (name: string, event = {}) => handlers.get(name)!(event, ctx);
  const update = (type: string) => emit('message_update', { assistantMessageEvent: { type } });
  const ellipsis = ASCII ? '...' : '…';
  const separator = ASCII ? ' | ' : ' · ';
  const mint = '144;206;186';
  const check = (text: string, rgb?: string, detail?: string) => {
    const tail = detail ? separator + detail : '';
    const plain = text + ellipsis + tail;
    assert.equal(stripVTControlCharacters(message), plain);
    if (rgb && !process.env.NO_COLOR) assert.equal(message, `\x1b[38;2;${rgb}m${text}${ellipsis}\x1b[39m${tail}`);
    else assert.equal(message, plain);
  };
  const startTool = (toolName: string) => emit('tool_execution_start', {
    toolCallId: toolName, toolName, args: { path: 'private-file', command: 'private-command', pattern: 'private-query' },
  });
  const endTool = (toolCallId: string) => emit('tool_execution_end', { toolCallId });

  emit('agent_start');
  check('Materializing', mint, 'Agent is active');
  const working = indicators.at(-1)!;
  const workFrames = working.frames.map(stripVTControlCharacters);
  assert.ok(workFrames.every(frame => frame.startsWith(ASCII ? '*' : '✦')));
  assert.equal(new Set(workFrames).size, workFrames.length);
  for (const [name, phrase, detail] of [
    ['read', 'Pageflipping', 'Reading files'],
    ['glob', 'Trailblazing', 'Searching project'],
    ['notebook_edit', 'Codesculpting', 'Updating files'],
    ['bash', 'Shellshifting', 'Running command'],
    ['git_diff', 'Versionweaving', 'Working with Git'],
    ['other_tool', 'Toolsmithing', 'Using a tool'],
    ['read', 'Pageflipping', 'Reading files'],
  ] as const) {
    startTool(name);
    check(phrase, mint, detail);
    endTool(name);
  }
  assert.equal(indicators.length, 1, 'a tool label should not restart the animation');
  check('Materializing', mint, 'Agent is active');

  update('thinking_start');
  check('Thoughtweaving', '183;162;237', 'Model is reasoning');
  const thinking = indicators.at(-1)!;
  assert.ok(thinking.intervalMs! > working.intervalMs!);
  assert.equal(stripVTControlCharacters(thinking.frames[1]!), ASCII ? '+' : '✧');
  assert.ok(new Set(thinking.frames).size > 1);
  emit('ui_prompt_start');
  check('Waiting for your input');
  assert.deepEqual(indicators.at(-1)?.frames, [ASCII ? '?' : '◇']);
  emit('ui_prompt_end');
  check('Thoughtweaving', '183;162;237', 'Model is reasoning');
  update('thinking_end');
  check('Materializing', mint, 'Agent is active');
  update('text_delta');
  check('Wordsmithing', mint, 'Writing reply');
  assert.deepEqual(indicators.at(-1), working);
  emit('agent_settled');
  assert.equal(message, '');

  emit('agent_start');
  check('Sparkforging', mint, 'Agent is active');
  startTool('read');
  check('Filegazing', mint, 'Reading files');
  endTool('read');
  update('thinking_start');
  check('Synapsing', '183;162;237', 'Model is reasoning');
  emit('session_shutdown');
  assert.equal(message, '');
  assert.equal(indicators.at(-1), undefined);
});

test('working feedback tracks tools, delays tips, and clears on reply or shutdown', t => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const handlers = new Map<string, Function>();
  let label: string | undefined;
  let widget: any;
  const ctx = { mode: 'tui', ui: {
    setWorkingMessage: (value?: string) => { label = value; },
    setWidget: (_key: string, value: unknown) => { widget = value; },
  } };
  registerWorkingFeedback({ on: (name: string, cb: Function) => handlers.set(name, cb) } as any,
    { enabled: true, delayMs: 20 });
  const emit = (name: string, event = {}) => handlers.get(name)!(event, ctx);
  emit('agent_start');
  emit('tool_execution_start', { toolCallId: '1', toolName: 'read' });
  emit('tool_execution_start', { toolCallId: '2', toolName: 'bash' });
  assert.match(label!, /^Taskjuggling.*Running tools$/);
  emit('tool_execution_end', { toolCallId: '2' });
  assert.match(label!, /^Pageflipping.*Reading files$/);
  t.mock.timers.tick(19);
  assert.equal(widget, undefined);
  emit('ui_prompt_start');
  assert.match(label!, /^Waiting for your input/);
  t.mock.timers.tick(20);
  assert.equal(widget, undefined);
  emit('ui_prompt_end');
  assert.match(label!, /^Pageflipping.*Reading files$/);
  t.mock.timers.tick(20);
  const render = widget({}, { fg: (_color: string, text: string) => text }).render;
  assert.match(render(80)[0], /Tip: Use \/tasks/);
  assert.deepEqual(render(12), []);
  emit('tool_execution_end', { toolCallId: '1' });
  emit('message_update', { assistantMessageEvent: { type: 'text_delta' } });
  assert.match(label!, /^Wordsmithing.*Writing reply$/);
  assert.equal(widget, undefined);
  emit('agent_settled', { aborted: true });
  assert.equal(label, undefined);
  emit('agent_start');
  emit('session_shutdown');
  t.mock.timers.tick(20);
  assert.equal(widget, undefined);
});

test('working tips suggest LSP setup only when no supported server is found', async t => {
  const base = await mkdtemp(path.join(os.tmpdir(), 'bi-lsp-tip-'));
  const cwd = path.join(base, 'workspace');
  await mkdir(cwd);
  const previousPath = process.env.PATH;
  const previousHome = process.env.HOME;
  t.after(async () => {
    if (previousPath === undefined) delete process.env.PATH;
    else process.env.PATH = previousPath;
    if (previousHome === undefined) delete process.env.HOME;
    else process.env.HOME = previousHome;
    await rm(base, { recursive: true, force: true });
  });
  process.env.PATH = base;
  process.env.HOME = base;
  const collect = async (configured?: string) => {
    const handlers = new Map<string, Function>();
    registerWorkingFeedback({ on: (name: string, cb: Function) => handlers.set(name, cb),
      getAllTools: () => [{ name: 'lsp' }], getFlag: () => configured } as any, { enabled: true, delayMs: 40 });
    const shown: string[] = [];
    for (let i = 0; i < 4; i++) {
      shown.push(await new Promise<string>(resolve => {
        const ctx = { cwd, mode: 'tui', ui: {
          setWorkingMessage() {},
          setWidget(_key: string, widget: any) {
            if (widget) resolve(widget({}, { fg: (_color: string, text: string) => text }).render(130)[0]);
          },
        } };
        handlers.get('agent_start')!({}, ctx);
        // The widget timer is unref'd; keep this fixture alive until the tip fires.
        const keepAlive = setTimeout(() => resolve(''), 500);
        t.after(() => clearTimeout(keepAlive));
      }));
      handlers.get('agent_settled')!();
    }
    return shown;
  };
  assert.match((await collect())[3]!, /Use \/lsp/);
  const configured = path.join(base, 'custom-server');
  await writeFile(configured, '', { mode: 0o700 });
  assert.doesNotMatch((await collect(configured)).join('\n'), /Use \/lsp/);
  await writeFile(path.join(base, 'typescript-language-server'), '', { mode: 0o700 });
  assert.doesNotMatch((await collect()).join('\n'), /Use \/lsp/);
});
