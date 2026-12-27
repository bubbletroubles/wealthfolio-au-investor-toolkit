// The reminder on Performance and Summary to export a backup (design spec, "Backup reminder").
import { Alert, AlertDescription, AlertTitle, Button } from '@wealthfolio/ui';

export function BackupReminder({
  lastBackupAt,
  onOpenSettings,
}: {
  lastBackupAt: string | undefined;
  onOpenSettings: () => void;
}) {
  return (
    <Alert>
      <AlertTitle>
        {lastBackupAt ? 'Time to back up your saved details' : 'Back up your saved details'}
      </AlertTitle>
      <AlertDescription>
        {lastBackupAt
          ? `Last exported ${lastBackupAt.slice(0, 10)}. `
          : 'You haven’t exported a backup yet. '}
        Wealthfolio’s own backups include them, but uninstalling the add-on deletes them.{' '}
        <Button variant="outline" size="sm" onClick={onOpenSettings}>
          Export in Settings
        </Button>
      </AlertDescription>
    </Alert>
  );
}
