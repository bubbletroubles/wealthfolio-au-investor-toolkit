import {
  Alert,
  AlertDescription,
  AlertTitle,
  Badge,
  Button,
  Card,
  CardContent,
  CardHeader,
  CardTitle,
  Page,
  PageContent,
  PageHeader,
  Skeleton,
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
  Tabs,
  TabsContent,
  TabsList,
  TabsTrigger,
} from '@wealthfolio/ui';
import { useMemo, useState } from 'react';
import { fyLabel, fyOf, worstStatus, type Parcel, type TaxYearResult } from '../engine';
import type { DataAdapter } from '../sdk/adapter';
import type { ShapeReport } from '../sdk/shapes';
import { DisclaimerBanner, formatUnits, Money, StatusChip } from './bits';
import { useTaxData } from './useTaxData';

export function App({ adapter }: { adapter: DataAdapter }) {
  const { data, error, isLoading, refetch } = useTaxData(adapter);
  const [selectedFy, setSelectedFy] = useState<number | null>(null);

  const years = useMemo(() => [...new Set(data?.result.years.map((y) => y.fy) ?? [])].sort((a, b) => b - a), [data]);
  const fyStart = data?.portfolio.fyStart ?? '07-01';
  // Default to the latest completed year that has data (design spec, "UI and screens").
  const currentFy = fyOf(new Date().toISOString().slice(0, 10), fyStart);
  const fy = selectedFy ?? years.find((y) => y < currentFy) ?? years[0] ?? null;
  const yearResults = data?.result.years.filter((y) => y.fy === fy) ?? [];

  return (
    <Page>
      <PageHeader
        heading="AU Tax"
        text="Australian tax figures from your Wealthfolio transactions"
        actions={
          years.length > 0 && (
            <select
              aria-label="Financial year"
              className="border-input bg-background h-9 rounded-md border px-3 text-sm"
              value={fy ?? ''}
              onChange={(e) => setSelectedFy(Number(e.target.value))}
            >
              {years.map((y) => (
                <option key={y} value={y}>
                  {fyLabel(y)}
                </option>
              ))}
            </select>
          )
        }
      />
      <PageContent>
        <div className="space-y-4">
          <DisclaimerBanner />
          {error ? (
            <Alert variant="destructive">
              <AlertTitle>Could not load your transactions</AlertTitle>
              <AlertDescription>
                {error instanceof Error ? error.message : String(error)}{' '}
                <Button variant="outline" size="sm" onClick={() => refetch()}>
                  Retry
                </Button>
              </AlertDescription>
            </Alert>
          ) : isLoading || !data ? (
            <Skeleton className="h-64 w-full" />
          ) : (
            <Tabs defaultValue="summary">
              <TabsList>
                <TabsTrigger value="summary">Summary</TabsTrigger>
                <TabsTrigger value="cgt">Capital gains</TabsTrigger>
                <TabsTrigger value="income">Income</TabsTrigger>
                <TabsTrigger value="parcels">Parcels</TabsTrigger>
                <TabsTrigger value="inbox">
                  Needs data{' '}
                  {data.result.issues.length > 0 && <Badge variant="warning-subtle">{data.result.issues.length}</Badge>}
                </TabsTrigger>
                <TabsTrigger value="diagnostics">Diagnostics</TabsTrigger>
              </TabsList>
              <TabsContent value="summary">
                {yearResults.length === 0 ? <Empty /> : yearResults.map((y) => <Summary key={y.taxpayer.id} year={y} />)}
              </TabsContent>
              <TabsContent value="cgt">
                {yearResults.length === 0 ? <Empty /> : yearResults.map((y) => <CapitalGains key={y.taxpayer.id} year={y} />)}
              </TabsContent>
              <TabsContent value="income">
                {yearResults.length === 0 ? <Empty /> : yearResults.map((y) => <Income key={y.taxpayer.id} year={y} />)}
              </TabsContent>
              <TabsContent value="parcels">
                <Parcels parcels={data.result.parcels.filter((p) => p.units > 1e-9)} />
              </TabsContent>
              <TabsContent value="inbox">
                <Inbox issues={data.result.issues} />
              </TabsContent>
              <TabsContent value="diagnostics">
                <Diagnostics shapes={data.portfolio.shapes} timeZone={data.portfolio.timeZone} fyStart={fyStart} />
              </TabsContent>
            </Tabs>
          )}
        </div>
      </PageContent>
    </Page>
  );
}

function Empty() {
  return <p className="text-muted-foreground p-6 text-sm">No tax events in this financial year.</p>;
}

function Summary({ year }: { year: TaxYearResult }) {
  return (
    <Card>
      <CardHeader>
        <CardTitle className="flex items-center gap-2">
          {year.taxpayer.name} · {fyLabel(year.fy)}
          <Badge variant={year.status === 'confirmed' ? 'success-subtle' : 'warning'}>
            {year.status === 'confirmed' ? 'Ready' : 'Draft'}
          </Badge>
        </CardTitle>
      </CardHeader>
      <CardContent>
        <Table>
          <TableHeader>
            <TableRow>
              <TableHead>Label</TableHead>
              <TableHead>Description</TableHead>
              <TableHead className="text-right">Amount</TableHead>
              <TableHead>Status</TableHead>
            </TableRow>
          </TableHeader>
          <TableBody>
            {year.labels.map((l) => (
              <TableRow key={l.label}>
                <TableCell className="font-medium">{l.label}</TableCell>
                <TableCell>{l.description}</TableCell>
                <TableCell className="text-right">
                  <Money value={l.amountAud} />
                </TableCell>
                <TableCell>
                  <StatusChip status={l.status} />
                </TableCell>
              </TableRow>
            ))}
          </TableBody>
        </Table>
        <p className="text-muted-foreground mt-3 text-xs">
          Trust and ETF distribution components (items 13, 18 and 20 from AMMA statements) are not included yet.
        </p>
      </CardContent>
    </Card>
  );
}

function CapitalGains({ year }: { year: TaxYearResult }) {
  if (year.disposals.length === 0) return <Empty />;
  return (
    <Card>
      <CardHeader>
        <CardTitle>
          CGT events · net capital gain <Money value={year.cgt.netCapitalGain} />
        </CardTitle>
      </CardHeader>
      <CardContent>
        <Table>
          <TableHeader>
            <TableRow>
              <TableHead>Asset</TableHead>
              <TableHead>Acquired</TableHead>
              <TableHead>Disposed</TableHead>
              <TableHead className="text-right">Units</TableHead>
              <TableHead className="text-right">Cost base</TableHead>
              <TableHead className="text-right">Proceeds</TableHead>
              <TableHead className="text-right">Gain / loss</TableHead>
              <TableHead>Discount</TableHead>
              <TableHead>Status</TableHead>
            </TableRow>
          </TableHeader>
          <TableBody>
            {year.disposals.map((d) => (
              <TableRow key={`${d.activityId}-${d.parcelId}`}>
                <TableCell>{d.symbol}</TableCell>
                <TableCell>{d.acquired}</TableCell>
                <TableCell>{d.disposed}</TableCell>
                <TableCell className="text-right">{formatUnits(d.units)}</TableCell>
                <TableCell className="text-right">
                  <Money value={d.costBase} />
                </TableCell>
                <TableCell className="text-right">
                  <Money value={d.proceeds} />
                </TableCell>
                <TableCell className="text-right">
                  <Money value={d.gainOrLoss} />
                </TableCell>
                <TableCell>{d.discountEligible ? `Yes (${d.heldDays} days)` : 'No'}</TableCell>
                <TableCell>
                  <StatusChip status={d.status} />
                </TableCell>
              </TableRow>
            ))}
          </TableBody>
        </Table>
      </CardContent>
    </Card>
  );
}

function Income({ year }: { year: TaxYearResult }) {
  if (year.income.length === 0) return <Empty />;
  return (
    <Card>
      <CardContent className="pt-6">
        <Table>
          <TableHeader>
            <TableRow>
              <TableHead>Paid</TableHead>
              <TableHead>Asset</TableHead>
              <TableHead>Record date</TableHead>
              <TableHead className="text-right">Cash</TableHead>
              <TableHead className="text-right">Franked</TableHead>
              <TableHead className="text-right">Unfranked</TableHead>
              <TableHead className="text-right">Credit</TableHead>
              <TableHead>Status</TableHead>
            </TableRow>
          </TableHeader>
          <TableBody>
            {year.income.map((i) => (
              <TableRow key={i.activityId}>
                <TableCell>{i.paymentDate}</TableCell>
                <TableCell>{i.symbol}</TableCell>
                <TableCell>{i.recordDate ?? '—'}</TableCell>
                <TableCell className="text-right">
                  <Money value={i.cashAud} />
                </TableCell>
                <TableCell className="text-right">
                  <Money value={i.frankedAud} />
                </TableCell>
                <TableCell className="text-right">
                  <Money value={i.unfrankedAud} />
                </TableCell>
                <TableCell className="text-right" title={i.creditNote ?? undefined}>
                  <Money value={i.frankingCreditAud} />
                </TableCell>
                <TableCell>
                  <StatusChip status={worstStatus(i.amountsStatus, i.fyStatus, i.creditStatus)} />
                </TableCell>
              </TableRow>
            ))}
          </TableBody>
        </Table>
      </CardContent>
    </Card>
  );
}

function Parcels({ parcels }: { parcels: Parcel[] }) {
  if (parcels.length === 0) return <p className="text-muted-foreground p-6 text-sm">No open parcels.</p>;
  return (
    <Card>
      <CardContent className="pt-6">
        <Table>
          <TableHeader>
            <TableRow>
              <TableHead>Asset</TableHead>
              <TableHead>Acquired</TableHead>
              <TableHead className="text-right">Units</TableHead>
              <TableHead className="text-right">Cost base</TableHead>
              <TableHead className="text-right">Adjustments</TableHead>
              <TableHead>Status</TableHead>
            </TableRow>
          </TableHeader>
          <TableBody>
            {parcels.map((p) => (
              <TableRow key={p.id}>
                <TableCell>{p.symbol}</TableCell>
                <TableCell>{p.acquired}</TableCell>
                <TableCell className="text-right">{formatUnits(p.units)}</TableCell>
                <TableCell className="text-right">
                  <Money value={p.costBase} />
                </TableCell>
                <TableCell className="text-right">{p.adjustments.length}</TableCell>
                <TableCell>
                  <StatusChip status={worstStatus(p.status, ...p.adjustments.map((a) => a.status))} />
                </TableCell>
              </TableRow>
            ))}
          </TableBody>
        </Table>
      </CardContent>
    </Card>
  );
}

function Inbox({ issues }: { issues: { code: string; message: string; activityId?: string }[] }) {
  if (issues.length === 0) return <p className="text-muted-foreground p-6 text-sm">Nothing needs attention.</p>;
  const groups = new Map<string, typeof issues>();
  for (const i of issues) groups.set(i.code, [...(groups.get(i.code) ?? []), i]);
  return (
    <div className="space-y-3">
      {[...groups].map(([code, list]) => (
        <Card key={code}>
          <CardHeader>
            <CardTitle className="text-base">
              {list[0]!.message} <Badge variant="secondary">{list.length}</Badge>
            </CardTitle>
          </CardHeader>
          <CardContent className="text-muted-foreground text-xs">
            Activities: {list.map((i) => i.activityId ?? '—').join(', ')}
          </CardContent>
        </Card>
      ))}
    </div>
  );
}

function Diagnostics({ shapes, timeZone, fyStart }: { shapes: ShapeReport; timeZone: string; fyStart: string }) {
  const section = (title: string, map: Record<string, number>) => (
    <Card key={title}>
      <CardHeader>
        <CardTitle className="text-base">{title}</CardTitle>
      </CardHeader>
      <CardContent>
        <Table>
          <TableBody>
            {Object.entries(map)
              .sort((a, b) => b[1] - a[1])
              .map(([k, v]) => (
                <TableRow key={k}>
                  <TableCell className="font-mono text-xs">{k}</TableCell>
                  <TableCell className="text-right">{v}</TableCell>
                </TableRow>
              ))}
          </TableBody>
        </Table>
      </CardContent>
    </Card>
  );
  return (
    <div className="space-y-3">
      <p className="text-muted-foreground text-sm">
        Phase 0 check of the data Wealthfolio returns: counts only, no amounts. {shapes.total} activities · timezone{' '}
        {timeZone} · tax year starts {fyStart}.
      </p>
      <div className="grid gap-3 md:grid-cols-2">
        {section('Status', shapes.byStatus)}
        {section('Type / subtype', shapes.byTypeSubtype)}
        {section('Date encodings', shapes.dateEncodings)}
        {section('Currencies', shapes.currencies)}
        {section('Fields filled', shapes.fieldFill)}
        {section('Metadata keys', shapes.metadataKeys)}
      </div>
    </div>
  );
}
