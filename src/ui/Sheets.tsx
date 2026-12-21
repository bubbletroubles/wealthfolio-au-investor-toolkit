// The side sheets that open over the tabs: a payment, opening parcels, a parcel, and a sale's
// parcels. App keeps which is open (useSheets), since any tab can open one.
import { useRef, useState } from 'react';
import {
  type DividendAnnotation,
  type OpeningParcel,
  type ParcelSelection,
  type TaxActivity,
  yearNeedsRecordDates,
} from '../engine';
import type { DataAdapter } from '../sdk/adapter';
import { ParcelPickerSheet } from './capital-gains/ParcelPickerSheet';
import { DividendSheet } from './income/DividendSheet';
import { OpeningParcelSheet } from './parcels/OpeningParcelSheet';
import { ParcelDetailSheet } from './parcels/ParcelDetailSheet';
import type { StatementTarget } from './shared/navigation';
import { localToday, type TaxData } from './shared/useTaxData';

/** Which sheets are open, by the activity or parcel each is for. */
export function useSheets() {
  const [editing, setEditing] = useState<string | null>(null);
  const [openingFor, setOpeningFor] = useState<string | null>(null);
  // Which sale's parcel picker is open; `token` tells one opening from the next, even of the same sale.
  const [picking, setPicking] = useState<{ saleId: string; token: number } | null>(null);
  const pickerCount = useRef(0);
  const openPicker = (saleId: string) => setPicking({ saleId, token: (pickerCount.current += 1) });
  const [viewingParcel, setViewingParcel] = useState<string | null>(null);
  return {
    editing,
    setEditing,
    openingFor,
    setOpeningFor,
    picking,
    setPicking,
    openPicker,
    viewingParcel,
    setViewingParcel,
    /** One of them is open: Needs data's own sheet waits behind it. */
    anyOpen: [editing, openingFor, picking, viewingParcel].some((x) => x != null),
  };
}

export function Sheets(p: {
  sheets: ReturnType<typeof useSheets>;
  adapter: DataAdapter;
  data: TaxData;
  byActivity: Map<string, TaxActivity>;
  fyStart: string;
  onSaved: () => void;
  onOpenStatement: (target: StatementTarget) => void;
  /** Tax statements, for the financial year a payment belongs to. */
  onOpenStatements: (fy: number | undefined) => void;
}) {
  const { adapter, data, byActivity, fyStart } = p;
  const {
    editing,
    setEditing,
    openingFor,
    setOpeningFor,
    picking,
    setPicking,
    viewingParcel,
    setViewingParcel,
  } = p.sheets;
  const pickingFor = picking?.saleId ?? null;
  const editingActivity = editing
    ? data.portfolio.activities.find((a) => a.id === editing)
    : undefined;
  const openingActivity = openingFor
    ? data.portfolio.activities.find((a) => a.id === openingFor)
    : undefined;
  const pickingSale = pickingFor
    ? data.portfolio.activities.find((a) => a.id === pickingFor)
    : undefined;
  const pickingPool = pickingFor ? data.result.salePools[pickingFor] : undefined;
  const viewedParcel = viewingParcel
    ? data.result.parcels.find((p) => p.id === viewingParcel)
    : undefined;

  return (
    <>
      {openingActivity && (
        <OpeningParcelSheet
          key={openingActivity.id}
          adapter={adapter}
          activity={openingActivity}
          existing={data.annotations.filter(
            (a): a is OpeningParcel =>
              a.kind === 'opening_parcel' && a.activityId === openingActivity.id,
          )}
          fyStart={fyStart}
          onClose={() => setOpeningFor(null)}
          onSaved={p.onSaved}
        />
      )}
      {viewedParcel && (
        <ParcelDetailSheet
          key={viewedParcel.id}
          parcel={viewedParcel}
          issues={data.result.issues}
          activities={byActivity}
          accounts={data.portfolio.accounts}
          today={localToday(data.portfolio.timeZone)}
          rulesFor={data.result.post2027?.rulesFor}
          statementFor={(id) => {
            const st = data.result.statements.find((s) => s.amitPosted.ids?.includes(id));
            return st
              ? {
                  accountId: st.statement.accountId,
                  assetId: st.statement.assetId,
                  fy: st.statement.fy,
                }
              : undefined;
          }}
          onEditOpening={(id) => {
            setViewingParcel(null);
            setOpeningFor(id);
          }}
          onOpenActivity={(id) => void adapter.openActivity(id)}
          onOpenStatement={(target) => {
            setViewingParcel(null);
            p.onOpenStatement(target);
          }}
          onClose={() => setViewingParcel(null)}
        />
      )}
      {pickingSale && pickingPool && (
        <ParcelPickerSheet
          key={`${pickingSale.id}#${picking!.token}`}
          adapter={adapter}
          sale={pickingSale}
          pool={pickingPool}
          existing={data.annotations.find(
            (a): a is ParcelSelection =>
              a.kind === 'parcel_selection' && a.activityId === pickingSale.id,
          )}
          parcelInput={data.result.parcelInput}
          post2027={data.result.post2027}
          accountName={
            data.portfolio.accounts.find((a) => a.id === pickingSale.accountId)?.name ?? 'Account'
          }
          fyStart={fyStart}
          onClose={(
            (token) => () =>
              setPicking((cur) => (cur?.token === token ? null : cur))
          )(picking!.token)}
          onSaved={p.onSaved}
        />
      )}
      {editingActivity && (
        <DividendSheet
          key={editingActivity.id}
          adapter={adapter}
          activity={editingActivity}
          annotation={data.annotations.find(
            (a): a is DividendAnnotation =>
              a.kind === 'dividend' && a.activityId === editingActivity.id,
          )}
          defaults={data.assetDefaults.find((d) => d.assetId === editingActivity.assetId)}
          statement={data.result.statements.find((st) =>
            st.statement.payments.some((p) => p.activityId === editingActivity.id),
          )}
          datesNeededIn={(fy) =>
            yearNeedsRecordDates(
              data.result,
              { accountId: editingActivity.accountId, assetId: editingActivity.assetId ?? '' },
              fy,
            )
          }
          activities={data.result.parcelInput.activities}
          resident={
            (
              data.settings.taxpayers.find(
                (t) =>
                  t.id ===
                  data.settings.accounts.find((a) => a.accountId === editingActivity.accountId)
                    ?.taxpayerId,
              ) ?? data.settings.taxpayers[0]
            )?.residency !== 'foreign_resident'
          }
          today={localToday(data.portfolio.timeZone)}
          fyStart={fyStart}
          onOpenStatements={() => {
            setEditing(null);
            p.onOpenStatements(
              data.result.years
                .flatMap((y) => y.income)
                .find((i) => i.activityId === editingActivity.id)?.fy,
            );
          }}
          onClose={() => setEditing(null)}
          onSaved={p.onSaved}
        />
      )}
    </>
  );
}
