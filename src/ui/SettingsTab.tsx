import type { Account } from '@wealthfolio/addon-sdk';
import {
  Alert,
  AlertDescription,
  Button,
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
  Input,
  Label,
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from '@wealthfolio/ui';
import { useEffect, useMemo, useRef, useState } from 'react';
import {
  addTaxpayer,
  assignAccount,
  currentMatchingDefault,
  EXCLUDED_TAXPAYER_ID,
  fyLabel,
  MATCHING_METHODS,
  METHOD_HELP,
  METHOD_LABEL,
  METHOD_TEXT,
  removeTaxpayer,
  setCarriedLoss,
  setMatchingDefault,
  updateTaxpayer,
  withAccounts,
  type AssetDefaults,
  type AssetStructure,
  type EntityType,
  type MatchingMethod,
  type Settings,
  type TaxActivity,
  type Taxpayer,
} from '../engine';
import type { DataAdapter } from '../sdk/adapter';
import type { Acknowledgement } from '../store/annotations';
import { DisclaimerParagraphs, Money, StatusChip } from './bits';
import { Field, NativeSelect, parseAmount } from './forms';
import { ISSUER_OPTIONS, REGISTRY_OPTIONS, STRUCTURE_OPTIONS } from './options';

const RESIDENCY_OPTIONS = [
  { value: 'resident', label: 'Australian resident' },
  { value: 'foreign_resident', label: 'Foreign resident' },
] as const;

const ENTITY_OPTIONS = [
  { value: 'individual', label: 'Individual' },
  { value: 'super_member_direct', label: 'Super fund member direct (not yet supported)' },
  { value: 'smsf', label: 'SMSF (not yet supported)' },
  { value: 'company', label: 'Company (not yet supported)' },
  { value: 'trust', label: 'Trust (not yet supported)' },
] as const satisfies readonly { value: EntityType; label: string }[];

interface Props {
  adapter: DataAdapter;
  settings: Settings;
  /** Taxpayer chosen in the top bar; losses and declarations are theirs. */
  taxpayerId: string;
  onSelectTaxpayer: (id: string) => void;
  accounts: Account[];
  activities: TaxActivity[];
  assetDefaults: AssetDefaults[];
  years: number[];
  ack: Acknowledgement | undefined;
  /** Today in the profile's time zone: a change of default matching method applies from it. */
  today: string;
  onSaved: () => void;
}

export function SettingsTab(props: Props) {
  return (
    <div className="space-y-4">
      <TaxpayersCard {...props} />
      <AccountsCard {...props} />
      <HoldingsCard {...props} />
      <LossesCard {...props} />
      <MatchingCard {...props} />
      <CoreWritesCard {...props} />
      <BackupCard {...props} />
      <DisclaimerCard ack={props.ack} />
    </div>
  );
}

/** Settings saves run one at a time, so two quick changes can't overwrite each other. */
let settingsQueue: Promise<unknown> = Promise.resolve();

/**
 * Save a change to settings. The change is applied to the latest saved settings,
 * not to the copy this screen was drawn with, which may be a save behind.
 */
export function useSaveSettings(adapter: DataAdapter, settings: Settings, onSaved: () => void) {
  const [error, setError] = useState<string | null>(null);
  /** Resolves true when saved, false (with the error shown) when not. */
  const save = (update: (latest: Settings) => Settings): Promise<boolean> => {
    setError(null);
    const run = settingsQueue.then(async () => {
      const saved = await adapter.store.loadSettings();
      const latest = saved ? withAccounts(saved, settings.accounts.map((a) => a.accountId)) : settings;
      await adapter.store.saveSettings(update(latest));
    });
    settingsQueue = run.catch(() => undefined);
    return run.then(
      () => {
        onSaved();
        return true;
      },
      (e: unknown) => {
        setError(e instanceof Error ? e.message : String(e));
        return false;
      },
    );
  };
  return { save, error };
}

/** Taxpayers: one tax return each (design spec, "Taxpayers and filters"). */
function TaxpayersCard({ adapter, settings, onSelectTaxpayer, today, onSaved }: Props) {
  const { save, error } = useSaveSettings(adapter, settings, onSaved);
  return (
    <Card>
      <CardHeader>
        <CardTitle className="text-base">Taxpayers</CardTitle>
        <CardDescription>
          Each taxpayer gets their own tax return. Add one for each person whose accounts are in this Wealthfolio profile, for
          example a child, then assign their accounts below. Choose whose return you’re viewing at the top of the page.
        </CardDescription>
      </CardHeader>
      <CardContent className="space-y-3">
        <Table>
          <TableHeader>
            <TableRow>
              <TableHead>Name</TableHead>
              <TableHead>Entity type</TableHead>
              <TableHead>Residency for tax</TableHead>
              <TableHead />
            </TableRow>
          </TableHeader>
          <TableBody>
            {settings.taxpayers.map((t) => (
              <TaxpayerRow
                key={t.id}
                taxpayer={t}
                canRemove={settings.taxpayers.length > 1}
                onChange={(patch) => save((s) => updateTaxpayer(s, t.id, patch, today))}
                onRemove={() => save((s) => removeTaxpayer(s, t.id, today))}
              />
            ))}
          </TableBody>
        </Table>
        <Button
          variant="outline"
          size="sm"
          onClick={async () => {
            let id = '';
            const saved = await save((s) => {
              const added = addTaxpayer(s, `Taxpayer ${s.taxpayers.length + 1}`);
              id = added.id;
              return added.settings;
            });
            if (saved && id) onSelectTaxpayer(id);
          }}
        >
          Add taxpayer
        </Button>
        <p className="text-muted-foreground text-xs">
          Only individual returns are calculated so far. A child under 18 is taxed at special rates on most investment income;
          the add-on shows their labels but doesn’t apply those rates.
        </p>
        {error && <p className="text-destructive text-sm">Could not save: {error}</p>}
      </CardContent>
    </Card>
  );
}

function TaxpayerRow({
  taxpayer,
  canRemove,
  onChange,
  onRemove,
}: {
  taxpayer: Taxpayer;
  canRemove: boolean;
  onChange: (patch: Partial<Omit<Taxpayer, 'id'>>) => void;
  onRemove: () => void;
}) {
  const [name, setName] = useState(taxpayer.name);
  const [editing, setEditing] = useState(false);
  // A restore (or another device) can change the saved name: show it, unless a newer
  // edit is in progress here.
  useEffect(() => {
    if (!editing) setName(taxpayer.name);
  }, [taxpayer.name, editing]);
  return (
    <TableRow>
      <TableCell>
        <Input
          aria-label="Taxpayer name"
          value={name}
          onChange={(e) => {
            setEditing(true);
            setName(e.target.value);
          }}
          onBlur={() => {
            setEditing(false);
            if (name.trim() && name.trim() !== taxpayer.name) onChange({ name: name.trim() });
          }}
        />
      </TableCell>
      <TableCell>
        <NativeSelect aria-label="Entity type" value={taxpayer.entity} onChange={(v) => v && onChange({ entity: v })} options={ENTITY_OPTIONS} />
      </TableCell>
      <TableCell>
        <NativeSelect
          aria-label="Residency for tax"
          value={taxpayer.residency ?? 'resident'}
          onChange={(v) => v && onChange({ residency: v })}
          options={RESIDENCY_OPTIONS}
        />
      </TableCell>
      <TableCell className="w-24 text-right">
        {canRemove && (
          <Button variant="ghost" size="sm" onClick={onRemove}>
            Remove
          </Button>
        )}
      </TableCell>
    </TableRow>
  );
}

/** Which taxpayer's return each Wealthfolio account belongs to, or none. */
function AccountsCard({ adapter, settings, accounts, today, onSaved }: Props) {
  const { save, error } = useSaveSettings(adapter, settings, onSaved);
  if (accounts.length === 0) return null;
  const options = [
    ...settings.taxpayers.map((t) => ({ value: t.id, label: t.name })),
    { value: EXCLUDED_TAXPAYER_ID, label: 'Not included in any tax return' },
  ];
  return (
    <Card>
      <CardHeader>
        <CardTitle className="text-base">Accounts</CardTitle>
        <CardDescription>
          Whose tax return each account belongs to. An account that isn’t included is left out of every figure. Joint accounts
          aren’t split yet: assign a joint account to one person for now.
        </CardDescription>
      </CardHeader>
      <CardContent>
        <Table>
          <TableBody>
            {accounts.map((a) => (
              <TableRow key={a.id}>
                <TableCell className="font-medium">{a.name}</TableCell>
                <TableCell className="w-72">
                  <NativeSelect
                    aria-label={`Taxpayer for ${a.name}`}
                    value={settings.accounts.find((x) => x.accountId === a.id)?.taxpayerId ?? settings.taxpayers[0]?.id ?? ''}
                    onChange={(v) => v && save((s) => assignAccount(s, a.id, v, today))}
                    options={options}
                  />
                </TableCell>
              </TableRow>
            ))}
          </TableBody>
        </Table>
        {error && <p className="text-destructive text-sm">Could not save: {error}</p>}
      </CardContent>
    </Card>
  );
}

/** Per-holding defaults (design spec, AssetDefaults): holding type, franking, tax field meaning. */
function HoldingsCard({ adapter, activities, assetDefaults, onSaved }: Props) {
  const [error, setError] = useState<string | null>(null);
  const assets = useMemo(() => {
    const map = new Map<string, { symbol: string; dividends: number }>();
    for (const a of activities) {
      if (!a.assetId) continue;
      const row = map.get(a.assetId) ?? { symbol: a.symbol ?? a.assetId, dividends: 0 };
      if (a.type === 'DIVIDEND') row.dividends += 1;
      map.set(a.assetId, row);
    }
    return [...map].sort((a, b) => a[1].symbol.localeCompare(b[1].symbol));
  }, [activities]);
  const byId = new Map(assetDefaults.map((d) => [d.assetId, d]));

  const saveDefaults = async (assetId: string, patch: Partial<AssetDefaults>) => {
    setError(null);
    try {
      if (await adapter.store.updateAssetDefaults(assetId, patch)) onSaved();
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    }
  };

  return (
    <Card>
      <CardHeader>
        <CardTitle className="text-base">Holdings</CardTitle>
        <CardDescription>
          Defaults for every payment from a holding. Details entered on a single dividend override them. Payments that use a
          default franking % are <StatusChip status="estimated" /> until you enter the payment advice.
        </CardDescription>
      </CardHeader>
      <CardContent>
        {assets.length === 0 ? (
          <p className="text-muted-foreground text-sm">No holdings in Wealthfolio yet.</p>
        ) : (
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead>Holding</TableHead>
                <TableHead>Type</TableHead>
                <TableHead>Share registry</TableHead>
                <TableHead>Statement issued by</TableHead>
                <TableHead>Usual franking %</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {assets.map(([assetId, info]) => {
                const d = byId.get(assetId);
                const company = d?.structure === 'ordinary_share';
                const trust = d?.structure === 'etf_amit' || d?.structure === 'managed_fund';
                return (
                  <TableRow key={assetId}>
                    <TableCell>
                      <div className="font-medium">{info.symbol}</div>
                      <div className="text-muted-foreground text-xs">{info.dividends} payments</div>
                    </TableCell>
                    <TableCell className="min-w-48">
                      <NativeSelect
                        aria-label={`${info.symbol} type`}
                        value={d?.structure ?? ''}
                        onChange={(v) => (v ? saveDefaults(assetId, { structure: v as AssetStructure }) : undefined)}
                        options={STRUCTURE_OPTIONS}
                        placeholder="Not set"
                      />
                    </TableCell>
                    <TableCell className="min-w-40">
                      {d ? (
                        <NativeSelect
                          aria-label={`${info.symbol} share registry`}
                          value={d.registry ?? ''}
                          onChange={(v) => saveDefaults(assetId, { registry: v || undefined })}
                          options={REGISTRY_OPTIONS}
                          placeholder="Not set"
                        />
                      ) : (
                        <span className="text-muted-foreground text-xs">Set the type first</span>
                      )}
                    </TableCell>
                    <TableCell className="min-w-40">
                      {trust ? (
                        <NativeSelect
                          aria-label={`${info.symbol} statement issuer`}
                          value={d.issuer ?? ''}
                          onChange={(v) => saveDefaults(assetId, { issuer: v || undefined })}
                          options={ISSUER_OPTIONS}
                          placeholder="Not set"
                        />
                      ) : (
                        <span className="text-muted-foreground text-xs">—</span>
                      )}
                    </TableCell>
                    <TableCell className="w-28">
                      {company ? (
                        <FrankingInput
                          key={`${assetId}-${d?.frankingPct ?? ''}`}
                          label={`${info.symbol} franking percentage`}
                          value={d?.frankingPct}
                          onSave={(pct) => saveDefaults(assetId, { frankingPct: pct })}
                        />
                      ) : (
                        <span className="text-muted-foreground text-xs">{trust ? 'From the annual statement' : '—'}</span>
                      )}
                    </TableCell>
                  </TableRow>
                );
              })}
            </TableBody>
          </Table>
        )}
        {error && <p className="text-destructive mt-2 text-sm">Could not save: {error}</p>}
      </CardContent>
    </Card>
  );
}

function FrankingInput({ label, value, onSave }: { label: string; value: number | undefined; onSave: (pct: number | undefined) => void }) {
  const [text, setText] = useState(value == null ? '' : String(Math.round(value * 10000) / 100));
  const commit = () => {
    const n = parseAmount(text);
    const pct = n == null ? undefined : Math.min(100, Math.max(0, n)) / 100;
    if (pct !== value) onSave(pct);
  };
  return <Input aria-label={label} inputMode="decimal" autoComplete="off" placeholder="—" value={text} onChange={(e) => setText(e.target.value)} onBlur={commit} />;
}

function fyChoices(years: number[]): number[] {
  const now = new Date();
  const thisFy = now.getMonth() >= 6 ? now.getFullYear() + 1 : now.getFullYear();
  const min = Math.min(thisFy - 6, ...years);
  const out: number[] = [];
  for (let fy = thisFy; fy >= min; fy--) out.push(fy);
  return out;
}

/**
 * The person a per-taxpayer card is about. Settings covers the whole profile;
 * only carried losses belong to one taxpayer, so that card chooses the person
 * itself (starting from the one chosen elsewhere).
 */
function useCardTaxpayer(settings: Settings, initial: string) {
  const [id, setId] = useState(initial);
  const taxpayerId = settings.taxpayers.some((t) => t.id === id) ? id : (settings.taxpayers[0]?.id ?? initial);
  const picker =
    settings.taxpayers.length > 1 ? (
      <div className="w-44">
        <NativeSelect
          aria-label="Taxpayer"
          value={taxpayerId}
          onChange={(v) => v && setId(v)}
          options={settings.taxpayers.map((t) => ({ value: t.id, label: t.name }))}
        />
      </div>
    ) : null;
  return { taxpayerId, picker };
}

/** Carried-forward net capital losses from lodged returns (ITAA 1997 s 102-15; design spec, onboarding step 4). */
function LossesCard({ adapter, settings, taxpayerId: initialTaxpayer, years, onSaved }: Props) {
  const { save, error } = useSaveSettings(adapter, settings, onSaved);
  const { taxpayerId, picker } = useCardTaxpayer(settings, initialTaxpayer);
  const losses = settings.carriedLosses.filter((c) => c.taxpayerId === taxpayerId);
  const choices = fyChoices(years).map((fy) => ({ value: String(fy), label: fyLabel(fy) }));
  const [fy, setFy] = useState('');
  const [amount, setAmount] = useState('');
  const [savingLoss, setSavingLoss] = useState(false);
  const parsed = parseAmount(amount);

  return (
    <Card>
      <CardHeader>
        <div className="flex flex-wrap items-center justify-between gap-2">
          <CardTitle className="text-base">Carried-forward capital losses</CardTitle>
          {picker}
        </div>
        <CardDescription>
          The net capital losses carried forward <em>into</em> a year, from your last lodged return. A balance entered for a year
          replaces the add-on's own roll-forward from earlier years.
        </CardDescription>
      </CardHeader>
      <CardContent className="space-y-3">
        {losses.length > 0 && (
          <Table>
            <TableBody>
              {losses.map((l) => (
                <TableRow key={l.fy}>
                  <TableCell>Into {fyLabel(l.fy)}</TableCell>
                  <TableCell className="text-right">
                    <Money value={l.amountAud} />
                  </TableCell>
                  <TableCell className="w-24 text-right">
                    <Button variant="ghost" size="sm" onClick={() => save((s) => setCarriedLoss(s, taxpayerId, l.fy, null))}>
                      Remove
                    </Button>
                  </TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
        )}
        <div className="flex flex-wrap items-end gap-2">
          <div className="w-44">
            <Field label="Year" htmlFor="au-loss-fy">
              <NativeSelect id="au-loss-fy" value={fy} onChange={setFy} options={choices} placeholder="Choose…" />
            </Field>
          </div>
          <div className="w-40">
            <Field label="Amount" htmlFor="au-loss-amount">
              <Input
                id="au-loss-amount"
                inputMode="decimal"
                autoComplete="off"
                disabled={savingLoss}
                value={amount}
                onChange={(e) => setAmount(e.target.value)}
              />
            </Field>
          </div>
          <Button
            disabled={savingLoss || !fy || parsed == null || parsed < 0}
            onClick={async () => {
              setSavingLoss(true);
              // Keep the amount if the save failed, so it can be retried.
              const ok = await save((s) => {
                if (!s.taxpayers.some((t) => t.id === taxpayerId)) throw new Error('This taxpayer no longer exists. Choose a taxpayer and try again.');
                return setCarriedLoss(s, taxpayerId, Number(fy), parsed!);
              });
              setSavingLoss(false);
              if (ok) setAmount('');
            }}
          >
            Save
          </Button>
        </div>
        {error && <p className="text-destructive text-sm">Could not save: {error}</p>}
      </CardContent>
    </Card>
  );
}

const METHOD_OPTIONS = MATCHING_METHODS.map((m) => ({ value: m, label: METHOD_TEXT[METHOD_LABEL[m]] }));

/**
 * The default way sales pick parcels when none are chosen for the sale (design spec,
 * "Parcel management"; ATO Guide to capital gains tax, "Identifying shares or units sold").
 * A change applies from today, so sales already reported keep their parcels.
 */
function MatchingCard({ adapter, settings, taxpayerId: initialTaxpayer, today, onSaved }: Props) {
  const { save, error } = useSaveSettings(adapter, settings, onSaved);
  const { taxpayerId, picker } = useCardTaxpayer(settings, initialTaxpayer);
  const current = currentMatchingDefault(settings, taxpayerId, today);
  const history = (settings.matchingDefaults ?? []).filter((m) => m.taxpayerId === taxpayerId);
  return (
    <Card>
      <CardHeader>
        <div className="flex flex-wrap items-center justify-between gap-2">
          <CardTitle className="text-base">Portfolio default: which parcels a sale uses</CardTitle>
          {picker}
        </div>
        <CardDescription>
          For sales left on the portfolio default (Capital gains → Parcels sold lets you choose for one sale). Parcels are always taken from
          the account the sale was made in. A change applies to sales from today, so sales already reported keep their parcels.
        </CardDescription>
      </CardHeader>
      <CardContent className="space-y-3">
        <div className="max-w-xl">
          <Field label="From today" htmlFor="au-matching-method" help={METHOD_HELP[current?.method ?? 'fifo']}>
            <NativeSelect
              id="au-matching-method"
              value={current?.method ?? 'fifo'}
              onChange={(v) =>
                v &&
                save((s) => {
                  if (!s.taxpayers.some((t) => t.id === taxpayerId)) throw new Error('This taxpayer no longer exists. Choose a taxpayer and try again.');
                  return setMatchingDefault(s, taxpayerId, v as MatchingMethod, today);
                })
              }
              options={METHOD_OPTIONS}
            />
          </Field>
        </div>
        {history.length > 0 && (
          <Table>
            <TableBody>
              <TableRow>
                <TableCell>Before {history[0]!.from}</TableCell>
                <TableCell>{METHOD_TEXT.FIFO}</TableCell>
              </TableRow>
              {history.map((m) => (
                <TableRow key={m.from}>
                  <TableCell>From {m.from}</TableCell>
                  <TableCell>{METHOD_TEXT[METHOD_LABEL[m.method]]}</TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
        )}
        {error && <p className="text-destructive text-sm">Could not save: {error}</p>}
      </CardContent>
    </Card>
  );
}

/** Settings → Export / Import (design spec, "Integrity"): storage does not survive an uninstall. */
const CORE_STATUS_OPTIONS = [
  { value: 'draft', label: 'As drafts: I approve them on Wealthfolio’s Activities page' },
  { value: 'posted', label: 'Straight in: they count as soon as I confirm here' },
] as const;

/** Draft or posted for activities the add-on adds (AMIT cost base changes). */
function CoreWritesCard({ adapter, settings, onSaved }: Props) {
  const { save, error } = useSaveSettings(adapter, settings, onSaved);
  return (
    <Card>
      <CardHeader>
        <CardTitle className="text-base">Adding to Wealthfolio</CardTitle>
        <CardDescription>
          The add-on only adds activities you confirm, such as the cost base change from an annual tax statement. It never edits
          or deletes your own.
        </CardDescription>
      </CardHeader>
      <CardContent className="space-y-2">
        <div className="max-w-xl">
          <Field label="Add them" htmlFor="au-core-status">
            <NativeSelect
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

function BackupCard({ adapter, onSaved }: Props) {
  const fileInput = useRef<HTMLInputElement>(null);
  const [pending, setPending] = useState<{ name: string; text: string } | null>(null);
  const [message, setMessage] = useState<{ kind: 'ok' | 'error'; text: string } | null>(null);

  const exportBackup = async () => {
    setMessage(null);
    try {
      const backup = await adapter.store.exportBackup();
      const saved = await adapter.saveFile(JSON.stringify(backup, null, 2), `au-investor-toolkit-backup-${backup.exportedAt.slice(0, 10)}.json`);
      if (!saved) return; // cancelled: no backup was made, so keep the reminder
      await adapter.store.saveLastBackup(backup.exportedAt);
      onSaved();
    } catch (e) {
      setMessage({ kind: 'error', text: `Export failed: ${e instanceof Error ? e.message : String(e)}` });
    }
  };

  const restore = async () => {
    if (!pending) return;
    try {
      // In the settings queue, so a settings save can't interleave with the restore and undo it.
      const run = settingsQueue.then(() => adapter.store.importBackup(pending.text));
      settingsQueue = run.catch(() => undefined);
      const { keys } = await run;
      setMessage({ kind: 'ok', text: `Restored ${keys} saved items from ${pending.name}.` });
      onSaved();
    } catch (e) {
      setMessage({ kind: 'error', text: e instanceof Error ? e.message : String(e) });
    }
    setPending(null);
  };

  return (
    <Card>
      <CardHeader>
        <CardTitle className="text-base">Backup and restore</CardTitle>
        <CardDescription>
          Everything you enter here is saved in Wealthfolio's database, so it is included in Wealthfolio's backups and moves with
          device sync. Uninstalling the add-on deletes it, so export a copy first. The file contains your tax details: keep it
          somewhere private.
        </CardDescription>
      </CardHeader>
      <CardContent className="space-y-3">
        <div className="flex flex-wrap gap-2">
          <Button variant="outline" onClick={exportBackup}>
            Export backup
          </Button>
          <Button variant="outline" onClick={() => fileInput.current?.click()}>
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
          <Alert variant="warning">
            <AlertDescription className="space-y-2">
              <p>Replace all saved settings and dividend details with the backup in {pending.name}? This cannot be undone.</p>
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
        )}
        {message && <p className={message.kind === 'ok' ? 'text-sm' : 'text-destructive text-sm'}>{message.text}</p>}
      </CardContent>
    </Card>
  );
}

function DisclaimerCard({ ack }: { ack: Acknowledgement | undefined }) {
  return (
    <Card>
      <CardHeader>
        <CardTitle className="text-base">Not tax advice</CardTitle>
        {ack && <CardDescription>Accepted {new Date(ack.acceptedAt).toLocaleString('en-AU')}.</CardDescription>}
      </CardHeader>
      <CardContent className="text-muted-foreground space-y-2 text-sm">
        <DisclaimerParagraphs />
      </CardContent>
    </Card>
  );
}
