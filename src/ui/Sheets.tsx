// The side sheets that open over the tabs: a payment, opening parcels, a parcel, and a sale's
// parcels. App keeps which is open (useSheets), since any tab can open one.
import { useRef, useState } from 'react';
import {
  type DividendAnnotation,
  type OpeningParcel,
  type ParcelSelection,
  type TaxActivity,
  yearNeedsRecordDates,
  savedUnder,
} from '../engine';
import type { DataAdapter } from '../sdk/adapter';
import { ParcelPickerSheet } from './capital-gains/ParcelPickerSheet';
import { DividendSheet } from './income/DividendSheet';
import { CapitalReturnSheet } from './parcels/CapitalReturnSheet';
import { OpeningParcelSheet } from './parcels/OpeningParcelSheet';
import { ParcelDetailSheet } from './parcels/ParcelDetailSheet';
import type { StatementTarget } from './shared/navigation';
import { localToday, type TaxData } from './shared/useTaxData';

/** Which sheets are open, by the activity or parcel each is for. */
export function useSheets() {
  const [editing, setEditing] = useState<string | null>(null);
  const [openingFor, setOpeningFor] = useState<string | null>(null);
  // `token` tells one opening from the next, so a save still running can't close a later one.
  const [returning, setReturning] = useState<{ activityId: string; token: number } | null>(null);
  const returnCount = useRef(0);
  const setReturnFor = (activityId: string | null) =>
    setReturning(activityId ? { activityId, token: (returnCount.current += 1) } : null);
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
    returning,
    setReturning,
    setReturnFor,
    picking,
    setPicking,
    openPicker,
    viewingParcel,
    setViewingParcel,
  };
}

/**
 * What each open sheet is about. None for one whose activity or parcel a reload no longer has: that
 * sheet isn't drawn, though its id is still kept.
 */
function targets(sheets: ReturnType<typeof useSheets>, data: TaxData) {
  const activity = (id: string | null | undefined) =>
    id ? data.portfolio.activities.find((a) => a.id === id) : undefined;
  // The other part of a dividend saved as one: its details are on the first.
  const payment = data.result.years
    .flatMap((y) => y.income)
    .find((i) => i.parts != null && i.parts.otherId === sheets.editing);
  const saleId = sheets.picking?.saleId;
  const pickingPool = saleId ? data.result.salePools[saleId] : undefined;
  return {
    editingActivity: activity(payment?.activityId ?? sheets.editing),
    openingActivity: activity(sheets.openingFor),
    returnActivity: activity(sheets.returning?.activityId),
    pickingSale: pickingPool && activity(saleId),
    pickingPool,
    viewedParcel: sheets.viewingParcel
      ? data.result.parcels.find((p) => p.id === sheets.viewingParcel)
      : undefined,
  };
}

/** Whether one of them is on screen: Needs data's own sheet waits behind it. */
export function sheetShown(sheets: ReturnType<typeof useSheets>, data: TaxData): boolean {
  const t = targets(sheets, data);
  return Boolean(
    t.editingActivity || t.openingActivity || t.returnActivity || t.pickingSale || t.viewedParcel,
  );
}

export function Sheets(p: {
  sheets: ReturnType<typeof useSheets>;
  adapter: DataAdapter;
  data: TaxData;
  byActivity: Map<string, TaxActivity>;
  fyStart: string;
  onSaved: () => void;
  onOpenStatement: (target: StatementTarget) => void;
  /** Tax statements, for a payment and the financial year it belongs to. */
  onOpenStatements: (payment: TaxActivity, fy: number | undefined) => void;
}) {
  const { adapter, data, byActivity, fyStart } = p;
  const {
    setEditing,
    setOpeningFor,
    returning,
    setReturning,
    setReturnFor,
    picking,
    setPicking,
    setViewingParcel,
  } = p.sheets;
  const {
    editingActivity,
    openingActivity,
    returnActivity,
    pickingSale,
    pickingPool,
    viewedParcel,
  } = targets(p.sheets, data);

  const detailsOf = (activityId: string) =>
    data.annotations.find(
      (a): a is DividendAnnotation => a.kind === 'dividend' && a.activityId === activityId,
    );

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
      {returnActivity && (
        <CapitalReturnSheet
          key={`${returnActivity.id}#${returning!.token}`}
          adapter={adapter}
          activity={returnActivity}
          existing={detailsOf(returnActivity.id)}
          activities={data.result.parcelInput.activities}
          accountName={
            data.portfolio.accounts.find((a) => a.id === returnActivity.accountId)?.name ??
            'Account'
          }
          fyStart={fyStart}
          onClose={(
            (token) => () =>
              setReturning((cur) => (cur?.token === token ? null : cur))
          )(returning!.token)}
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
          takesRecordDate={(id) => data.result.parcelInput.capitalReturns?.has(id) ?? false}
          onEditReturn={(id) => {
            setViewingParcel(null);
            setReturnFor(id);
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
          statementReview={data.result.statementReview}
          ownersOf={data.result.ownersOf}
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
          annotation={detailsOf(editingActivity.id)}
          annotations={data.annotations}
          defaults={data.assetDefaults.find((d) => d.assetId === editingActivity.assetId)}
          statement={data.result.statements.find((st) =>
            st.statement.payments.some((p) => p.activityId === editingActivity.id),
          )}
          statementSavedUnder={(fy) =>
            savedUnder(
              data.result.statements,
              (id) => data.portfolio.accounts.find((a) => a.id === id)?.name ?? 'another account',
              { accountId: editingActivity.accountId, assetId: editingActivity.assetId ?? '', fy },
            )
          }
          datesNeededIn={(fy) =>
            yearNeedsRecordDates(
              data.result,
              { accountId: editingActivity.accountId, assetId: editingActivity.assetId ?? '' },
              fy,
            )
          }
          input={data.input}
          activities={data.result.parcelInput.activities}
          today={localToday(data.portfolio.timeZone)}
          fyStart={fyStart}
          onOpenStatements={() => {
            setEditing(null);
            p.onOpenStatements(
              editingActivity,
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
