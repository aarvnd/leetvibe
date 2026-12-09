import { Text } from 'ink';
import { useUpdate } from '../lib/update.js';
import { languageName, resolveEditor } from '../lib/workspace.js';
import { useSyncJobs } from '../sync/jobs.js';
import { useApp } from './context.js';
import { C } from './kit.js';

/** Bottom line: account, language, editor, and what the GitHub sync is doing. */
export function StatusLine({ hint }: { hint?: string }) {
  const { user, config } = useApp();
  const sync = useSyncJobs();
  const update = useUpdate();
  const editor = resolveEditor(config);
  const editorName = editor.command === 'open' ? (editor.args[1] ?? 'open') : editor.command;
  const sep = <Text color={C.faint}> │ </Text>;
  return (
    <Text wrap="truncate-end">
      {' '}
      <Text color={user ? C.ok : C.faint}>●</Text>
      <Text color={user ? undefined : C.muted}> {user ? user.username : 'not signed in'}</Text>
      {user?.isPremium ? <Text color={C.accent}> ★</Text> : null}
      {sep}
      <Text color={C.blue}>{languageName(config.lang)}</Text>
      {sep}
      <Text color={C.muted}>{editorName}</Text>
      {config.github ? (
        <>
          {sep}
          <Text color={C.muted}>
            ⇡ {config.github.repo}
            {config.github.auto ? '' : ' (auto off)'}
          </Text>
          {sync.backfill ? (
            <Text color={C.accent}>
              {' '}
              · backfill {sync.backfill.done}/{sync.backfill.total}
              {sync.backfill.note ? ` · ${sync.backfill.note}` : ''}
            </Text>
          ) : sync.pushes > 0 ? (
            <Text color={C.accent}> · pushing…</Text>
          ) : sync.last?.fresh ? (
            <Text color={sync.last.bad ? C.bad : C.ok}> · {sync.last.bad ? '✗ push failed (/github)' : '✓ pushed'}</Text>
          ) : null}
        </>
      ) : null}
      {update.kind !== 'none' ? (
        <>
          {sep}
          <Text color={C.accent}>
            {update.kind === 'installing'
              ? `↑ updating to ${update.version} · restart to use it`
              : update.kind === 'ready'
                ? `↑ ${update.version} installed · restart to use it`
                : `↑ ${update.version} available · type /update`}
          </Text>
        </>
      ) : null}
      {hint ? (
        <>
          {sep}
          <Text color={C.muted}>{hint}</Text>
        </>
      ) : null}
    </Text>
  );
}
