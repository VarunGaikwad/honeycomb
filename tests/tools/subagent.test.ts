import assert from 'node:assert/strict';
import { chmod, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import {
  delegateSubagents,
  ensureSubagentModelSettings,
  listBuiltInAgents,
  loadBuiltInAgent,
  mergeSubagentModelSettings,
  readSubagentModelSettings,
  readSubagentModelSettingsFile,
  resolveSubagentModel,
} from '../../src/tools/subagent.ts';
import { ensureSessionSubagentModelSettings } from '../../src/extension/subagent-settings.ts';

test('discovers and loads Markdown agent profiles', async () => {
  const agents = await listBuiltInAgents();
  assert.ok(agents.includes('architect'));
  assert.ok(agents.includes('tester'));
  const tester = await loadBuiltInAgent('tester');
  const explorer = await loadBuiltInAgent('explorer');
  assert.equal(tester.modelTier, 'strong');
  assert.equal(explorer.modelTier, 'fast');
  for (const agent of agents) {
    assert.ok(['fast', 'balanced', 'strong'].includes((await loadBuiltInAgent(agent)).modelTier));
  }
  assert.ok(tester.tools.includes('bash'));
  assert.match(tester.prompt, /software testing specialist/);
});

test('resolves agent overrides, model tiers, and the current-model fallback', () => {
  const settings = readSubagentModelSettings({
    honeycomb: {
      subagentModels: { strong: 'anthropic/claude-opus-5-5' },
      subagentModelOverrides: { tester: 'minimax/MiniMax-M3' },
    },
  });
  const availableModels = [
    { provider: 'anthropic', id: 'claude-opus-5-5' },
    { provider: 'minimax', id: 'MiniMax-M3' },
  ];
  const currentModel = { provider: 'minimax', id: 'MiniMax-M3' };

  const overridden = resolveSubagentModel({ agentName: 'tester', tier: 'strong', settings, currentModel, availableModels });
  assert.deepEqual(overridden.model, { provider: 'minimax', id: 'MiniMax-M3' });
  assert.equal(overridden.source, 'agent override');
  assert.deepEqual(overridden.warnings, []);

  const tiered = resolveSubagentModel({ agentName: 'implementer', tier: 'strong', settings, currentModel, availableModels });
  assert.deepEqual(tiered.model, { provider: 'anthropic', id: 'claude-opus-5-5' });
  assert.equal(tiered.source, 'tier');

  const inherited = resolveSubagentModel({ agentName: 'explorer', tier: 'fast', currentModel, availableModels });
  assert.deepEqual(inherited.model, currentModel);
  assert.equal(inherited.source, 'current');
  assert.deepEqual(inherited.warnings, []);

  const unavailable = resolveSubagentModel({
    agentName: 'implementer',
    tier: 'fast',
    settings: readSubagentModelSettings({ honeycomb: { subagentModels: { fast: 'openai/gpt-unavailable' } } }),
    currentModel,
    availableModels,
  });
  assert.deepEqual(unavailable.model, currentModel);
  assert.equal(unavailable.source, 'current');
  assert.match(unavailable.warnings.join(' '), /model is unavailable or outside the active model scope/);
  assert.match(unavailable.warnings.join(' '), /Using current model minimax\/MiniMax-M3/);
});

test('creates missing subagent model settings with the active model and preserves existing choices', async () => {
  const directory = await mkdtemp(path.join(os.tmpdir(), 'bi-subagent-settings-'));
  const file = path.join(directory, 'settings.json');
  try {
    const created = await ensureSubagentModelSettings(file, { provider: 'minimax', id: 'MiniMax-M3' });
    assert.equal(created.status, 'created');
    const initial = JSON.parse(await readFile(file, 'utf8'));
    assert.deepEqual(initial.honeycomb.subagentModels, {
      fast: 'minimax/MiniMax-M3',
      balanced: 'minimax/MiniMax-M3',
      strong: 'minimax/MiniMax-M3',
    });

    await writeFile(file, JSON.stringify({
      theme: 'dark',
      honeycomb: {
        subagentModels: { fast: 'anthropic/claude-sonnet-4-5' },
        subagentModelOverrides: { tester: 'anthropic/claude-opus-5-5' },
      },
    }));
    const updated = await ensureSubagentModelSettings(file, { provider: 'minimax', id: 'MiniMax-M3' });
    assert.equal(updated.status, 'updated');
    const preserved = JSON.parse(await readFile(file, 'utf8'));
    assert.equal(preserved.theme, 'dark');
    assert.equal(preserved.honeycomb.subagentModels.fast, 'anthropic/claude-sonnet-4-5');
    assert.equal(preserved.honeycomb.subagentModels.balanced, 'minimax/MiniMax-M3');
    assert.equal(preserved.honeycomb.subagentModels.strong, 'minimax/MiniMax-M3');
    assert.equal(preserved.honeycomb.subagentModelOverrides.tester, 'anthropic/claude-opus-5-5');

    const unchanged = await ensureSubagentModelSettings(file, { provider: 'minimax', id: 'MiniMax-M3' });
    assert.equal(unchanged.status, 'unchanged');

    const fromDisk = await readSubagentModelSettingsFile(file);
    const merged = mergeSubagentModelSettings(fromDisk, {
      tierModels: { fast: 'anthropic/claude-opus-5-5' },
      agentModels: {},
    });
    assert.equal(merged.tierModels.fast, 'anthropic/claude-opus-5-5');
    assert.equal(merged.tierModels.strong, 'minimax/MiniMax-M3');
  } finally {
    await rm(directory, { recursive: true, force: true });
  }
});

test('session startup creates global subagent settings from the active model', async () => {
  const agentDir = await mkdtemp(path.join(os.tmpdir(), 'bi-agent-dir-'));
  const previous = process.env.PI_CODING_AGENT_DIR;
  process.env.PI_CODING_AGENT_DIR = agentDir;
  try {
    const warning = await ensureSessionSubagentModelSettings(
      { getSettings: () => ({}) } as never,
      { model: { provider: 'minimax', id: 'MiniMax-M3' } } as never,
    );
    assert.equal(warning, undefined);
    const settings = JSON.parse(await readFile(path.join(agentDir, 'settings.json'), 'utf8'));
    assert.deepEqual(settings.honeycomb.subagentModels, {
      fast: 'minimax/MiniMax-M3',
      balanced: 'minimax/MiniMax-M3',
      strong: 'minimax/MiniMax-M3',
    });
  } finally {
    if (previous === undefined) delete process.env.PI_CODING_AGENT_DIR;
    else process.env.PI_CODING_AGENT_DIR = previous;
    await rm(agentDir, { recursive: true, force: true });
  }
});

test('leaves invalid subagent settings untouched', async () => {
  const directory = await mkdtemp(path.join(os.tmpdir(), 'bi-subagent-settings-invalid-'));
  const file = path.join(directory, 'settings.json');
  try {
    await writeFile(file, '{ not json');
    const result = await ensureSubagentModelSettings(file, { provider: 'minimax', id: 'MiniMax-M3' });
    assert.equal(result.status, 'invalid');
    assert.match(result.warning ?? '', /Could not update/);
    assert.equal(await readFile(file, 'utf8'), '{ not json');
  } finally {
    await rm(directory, { recursive: true, force: true });
  }
});

test('subagents run isolated Pi commands with the resolved model and preserve parallel result order', { skip: process.platform === 'win32' }, async () => {
  const directory = await mkdtemp(path.join(os.tmpdir(), 'bi-subagent-'));
  try {
    const command = path.join(directory, 'fake-pi');
    await writeFile(command, [
      '#!/bin/sh',
      'provider=',
      'model=',
      'last=',
      'while [ "$#" -gt 0 ]; do',
      '  case "$1" in',
      '    --provider) provider="$2"; shift 2 ;;',
      '    --model) model="$2"; shift 2 ;;',
      '    *) last="$1"; shift ;;',
      '  esac',
      'done',
      'printf "provider=%s model=%s task=%s" "$provider" "$model" "$last"',
      '',
    ].join('\n'));
    await chmod(command, 0o755);
    const output = await delegateSubagents(['first', 'second'], {
      command,
      workingDirectory: directory,
      currentModel: { provider: 'minimax', id: 'MiniMax-M3' },
      availableModels: [{ provider: 'minimax', id: 'MiniMax-M3' }],
      modelSettings: readSubagentModelSettings({
        honeycomb: { subagentModels: { strong: 'minimax/MiniMax-M3' } },
      }),
    });
    assert.match(output, /### Task 1 completed\n\nprovider=minimax model=MiniMax-M3 task=Task: first/);
    assert.match(output, /### Task 2 completed\n\nprovider=minimax model=MiniMax-M3 task=Task: second/);
  } finally {
    await rm(directory, { recursive: true, force: true });
  }
});
