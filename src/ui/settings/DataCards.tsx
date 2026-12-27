// Settings: adding to Wealthfolio, backup, and the disclaimer.
import {
  Alert,
  AlertDescription,
  Button,
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from '@wealthfolio/ui';
import { useRef, useState } from 'react';
import type { Acknowledgement } from '../../store/annotations';
import { DisclaimerParagraphs } from '../shared/bits';
import { Field, OptionSelect } from '../shared/forms';
import type { Props } from './shared';
import { InView } from '../shared/RowNotice';
import { inSettingsQueue, useSaveSettings } from '../shared/useSaveSettings';

export const CORE_STATUS_OPTIONS = [
  { value: 'draft', label: 'As drafts: I approve them on Wealthfolio’s Activities page' },
  { value: 'posted', label: 'Straight in: they count as soon as I confirm here' },
] as const;

/** Draft or posted for activities the add-on adds (AMIT cost base changes). */
export function CoreWritesCard({ adapter, settings, onSaved }: Props) {
  const { save, error } = useSaveSettings(adapter, settings, onSaved);
  return (
    <Card>
      <CardHeader>
        <CardTitle className="text-base">Adding to Wealthfolio</CardTitle>
        <CardDescription>
          The add-on only adds activities you confirm, such as the cost base change from an annual
          tax statement. It never edits or deletes your own.
        </CardDescription>
      </CardHeader>
      <CardContent className="space-y-2">
        <div className="max-w-xl">
          <Field label="Add them" htmlFor="au-core-status">
            <OptionSelect
              id="au-core-status"
              value={settings.coreActivityStatus ?? 'draft'}
              onChange={(v) => v && save((s) => ({ ...s, coreActivityStatus: v }))}
              options={CORE_STATUS_OPTIONS}
            />
          </Field>
        </div>
        {error && <p className="text-destructive text-sm">Could not save: {error}</p>}
      </CardContent>
    </Card>
  );
}

/** Settings → Export / Import (design spec, "Integrity"): storage does not survive an uninstall. */
export function BackupCard({
  adapter,
  onSaved,
  onRestoring,
}: Props & {
  /** Whether a restore is replacing the settings the other cards are drawn with. */
  onRestoring?: (running: boolean) => void;
}) {
  const fileInput = useRef<HTMLInputElement>(null);
  const [pending, setPending] = useState<{ name: string; text: string } | null>(null);
  const [restoring, setRestoring] = useState(false);
  const [message, setMessage] = useState<{ kind: 'ok' | 'error'; text: string } | null>(null);

  const exportBackup = async () => {
    setMessage(null);
    try {
      const backup = await adapter.store.exportBackup();
      const saved = await adapter.saveFile(
        JSON.stringify(backup, null, 2),
        `au-investor-toolkit-backup-${backup.exportedAt.slice(0, 10)}.json`,
      );
      if (!saved) return; // cancelled: no backup was made, so keep the reminder
      await adapter.store.saveLastBackup(backup.exportedAt);
      onSaved();
    } catch (e) {
      setMessage({
        kind: 'error',
        text: `Export failed: ${e instanceof Error ? e.message : String(e)}`,
      });
    }
  };

  const restore = async () => {
    if (!pending) return;
    const running = (on: boolean) => {
      setRestoring(on);
      onRestoring?.(on);
    };
    running(true);
    setMessage(null);
    setPending(null);
    try {
      // In the settings queue, so a settings save can't interleave with the restore and undo it.
      const { keys } = await inSettingsQueue(() => adapter.store.importBackup(pending.text));
      setMessage({ kind: 'ok', text: `Restored ${keys} saved items from ${pending.name}.` });
      await Promise.resolve(onSaved()).catch(() => undefined);
    } catch (e) {
      setMessage({ kind: 'error', text: e instanceof Error ? e.message : String(e) });
    }
    running(false);
  };

  return (
    <Card>
      <CardHeader>
        <CardTitle className="text-base">Backup and restore</CardTitle>
        <CardDescription>
          Everything you enter here is saved in Wealthfolio's database, so it is included in
          Wealthfolio's backups and moves with device sync. Uninstalling the add-on deletes it, so
          export a copy first. The file contains your financial details: keep it somewhere private.
        </CardDescription>
      </CardHeader>
      <CardContent className="space-y-3">
        <div className="flex flex-wrap gap-2">
          <Button variant="outline" disabled={restoring} onClick={exportBackup}>
            Export backup
          </Button>
          <Button variant="outline" disabled={restoring} onClick={() => fileInput.current?.click()}>
            Restore from file…
          </Button>
          <input
            ref={fileInput}
            type="file"
            accept="application/json,.json"
            className="hidden"
            onChange={async (e) => {
              const file = e.target.files?.[0];
              e.target.value = '';
              if (file) setPending({ name: file.name, text: await file.text() });
            }}
          />
        </div>
        {pending && (
          <InView on={pending}>
            <Alert variant="warning">
              <AlertDescription className="space-y-2">
                <p>
                  Replace all saved settings and dividend details with the backup in {pending.name}?
                  This cannot be undone.
                </p>
                <div className="flex gap-2">
                  <Button size="sm" onClick={restore}>
                    Replace with backup
                  </Button>
                  <Button size="sm" variant="outline" onClick={() => setPending(null)}>
                    Cancel
                  </Button>
                </div>
              </AlertDescription>
            </Alert>
          </InView>
        )}
        {message && (
          <p className={message.kind === 'ok' ? 'text-sm' : 'text-destructive text-sm'}>
            {message.text}
          </p>
        )}
      </CardContent>
    </Card>
  );
}

export function DisclaimerCard({ ack }: { ack: Acknowledgement | undefined }) {
  return (
    <Card>
      <CardHeader>
        <CardTitle className="text-base">Not tax advice</CardTitle>
        {ack && (
          <CardDescription>
            Accepted {new Date(ack.acceptedAt).toLocaleString('en-AU')}.
          </CardDescription>
        )}
      </CardHeader>
      <CardContent className="text-muted-foreground space-y-2 text-sm">
        <DisclaimerParagraphs />
      </CardContent>
    </Card>
  );
}
