import type { ExtensionCommandContext } from '@earendil-works/pi-coding-agent';
import { matchesKey } from '@earendil-works/pi-tui';
import type { ManagedJob } from '../types/execution.ts';
import { fit, literal } from './text.ts';

export interface JobsView {
  current: () => boolean;
  list: () => ManagedJob[] | undefined;
  output: (id: string) => string | undefined;
}

const MAX_JOB_PREVIEW = 8000;

export function jobLabel(job: ManagedJob): string {
  const { id, exited } = job;
  const status = !exited ? 'Running' : exited.signal ? `Stopped (${exited.signal})` :
    exited.code === null ? 'Finished' : `Exited (${exited.code})`;
  return `${status} — ${id}`;
}

export function showTasksPanel(ctx: ExtensionCommandContext, tasks: string[], jobs?: JobsView, openJobs = false) {
  return ctx.ui.custom<void>((tui, theme, keys, done) => {
    let tab = openJobs ? 'jobs' : 'tasks';
    let entries = openJobs ? jobs?.list() : undefined;
    let selected = 0, offset = 0, page = 1;
    let detail: { id: string; rows: string[] } | undefined;
    const refreshOutput = (id: string) => {
      const output = jobs?.output(id);
      const rows = output === undefined ? ['Job output is no longer available.'] : output ?
        literal(output.slice(0, MAX_JOB_PREVIEW).replace(/\r\n/g, '\n'), true).split('\n') : ['No captured output.'];
      if (output && output.length > MAX_JOB_PREVIEW) rows.push(`… Preview limited to ${MAX_JOB_PREVIEW} characters.`);
      detail = { id, rows };
    };
    return {
      render(width) {
        page = Math.max(1, tui.terminal.rows - 5);
        const title = theme.fg('accent', `Session tasks${jobs ? ` — ${tab === 'tasks' ? 'Goals & todos' : 'Jobs'}` : ''}`);
        const render = (rows: string[], hint: string) => [title, ...rows, hint].map(line => fit(line, width));
        if (tab === 'jobs' && !jobs?.current()) return render(['Session or permission mode changed.'], 'Esc: close');
        if (tab === 'jobs' && !detail && entries?.length) {
          offset = Math.max(0, Math.min(offset, selected));
          if (selected >= offset + page) offset = selected - page + 1;
          return render(entries.slice(offset, offset + page).map((job, i) =>
            `${offset + i === selected ? '> ' : '  '}${literal(jobLabel(job))}`), 'Tab: todos · ↑/↓: select · Enter: output · r: refresh · Esc: close');
        }
        const rows = tab === 'tasks' ? tasks : detail?.rows ?? [entries ? 'No jobs with permitted status in this session.' : 'Jobs unavailable in the current mode or rules.'];
        offset = Math.max(0, Math.min(offset, rows.length - page));
        const hint = detail ? '↑/↓/PgUp/PgDn: scroll · r: refresh · Esc: back' :
          `${jobs ? (tab === 'tasks' ? 'Tab: jobs · ' : 'Tab: todos · r: refresh · ') : ''}↑/↓/PgUp/PgDn: scroll · Esc: close`;
        return render([...(detail ? [`Output — ${literal(detail.id)}`] : []), ...rows.slice(offset, offset + page)], hint);
      },
      handleInput(data) {
        if (keys.matches(data, 'tui.select.cancel')) {
          if (!detail || !jobs?.current()) return done(undefined);
          detail = undefined;
          offset = selected;
        } else if (jobs && keys.matches(data, 'tui.input.tab')) {
          tab = tab === 'tasks' ? 'jobs' : 'tasks';
          if (tab === 'jobs') entries = jobs.list();
          detail = undefined;
          selected = offset = 0;
        } else if (tab === 'jobs' && jobs?.current() && matchesKey(data, 'r')) {
          if (detail) refreshOutput(detail.id);
          else {
            const id = entries?.[selected]?.id;
            entries = jobs.list();
            selected = Math.max(0, entries?.findIndex(job => job.id === id) ?? -1);
          }
        } else if (tab === 'jobs' && !detail && entries?.[selected] && keys.matches(data, 'tui.select.confirm')) {
          refreshOutput(entries[selected].id);
          offset = 0;
        } else {
          const delta = keys.matches(data, 'tui.select.up') ? -1 : keys.matches(data, 'tui.select.down') ? 1 :
            keys.matches(data, 'tui.select.pageUp') ? -page : keys.matches(data, 'tui.select.pageDown') ? page : 0;
          if (!delta) return;
          if (tab === 'jobs' && !detail && entries?.length) selected = Math.max(0, Math.min(selected + delta, entries.length - 1));
          else offset += delta;
        }
        tui.requestRender();
      },
      invalidate() {},
    };
  });
}
