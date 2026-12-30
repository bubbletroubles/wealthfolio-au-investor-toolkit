import { Button } from '@wealthfolio/ui';

/** The foot of the statement page: what stops it being saved, and Delete, Cancel and Save. */
export function StatementActions({
  figuresInvalid,
  datesOk,
  error,
  source,
  onDelete,
  onCancel,
  onSave,
  saving,
  canSave,
}: {
  figuresInvalid: boolean;
  datesOk: boolean;
  error: string | null;
  source?: string | false | null;
  /** Given when there is a saved statement to delete. */
  onDelete?: () => void;
  onCancel: () => void;
  onSave: () => void;
  saving: boolean;
  canSave: boolean;
}) {
  return (
    <>
      {figuresInvalid && (
        <p className="text-destructive text-sm">
          Amounts must be numbers of zero or more, or several joined with +. Fix the figures marked
          in red to save.
        </p>
      )}
      {!datesOk && (
        <p className="text-destructive text-sm">Fix the payment dates marked in red to save.</p>
      )}
      {error && <p className="text-destructive text-sm">Could not save: {error}</p>}
      {source && <p className="text-muted-foreground text-xs">{source}</p>}
      <div className="flex flex-wrap justify-between gap-2">
        {onDelete ? (
          <Button variant="ghost" onClick={onDelete} disabled={saving}>
            Delete statement
          </Button>
        ) : (
          <span />
        )}
        <div className="flex gap-2">
          <Button variant="outline" onClick={onCancel}>
            Cancel
          </Button>
          <Button onClick={onSave} disabled={saving || !canSave}>
            Save
          </Button>
        </div>
      </div>
    </>
  );
}
