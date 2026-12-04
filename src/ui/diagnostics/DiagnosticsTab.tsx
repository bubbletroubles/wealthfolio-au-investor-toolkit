// Diagnostics: what the add-on reads from Wealthfolio.
import {
  Card,
  CardContent,
  CardHeader,
  CardTitle,
  Table,
  TableBody,
  TableCell,
  TableRow,
} from '@wealthfolio/ui';
import type { ShapeReport } from '../../sdk/shapes';

export function Diagnostics({
  shapes,
  timeZone,
  fyStart,
}: {
  shapes: ShapeReport;
  timeZone: string;
  fyStart: string;
}) {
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
        Phase 0 check of the data Wealthfolio returns: counts only, no amounts. {shapes.total}{' '}
        activities · timezone {timeZone} · tax year starts {fyStart}.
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
