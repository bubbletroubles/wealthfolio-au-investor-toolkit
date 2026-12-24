// The Year control on Income and Needs data: a tick box per year (design spec,
// "Taxpayers and filters").
import {
  Button,
  DropdownMenu,
  DropdownMenuCheckboxItem,
  DropdownMenuContent,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
  Icons,
} from '@wealthfolio/ui';
import { fyLabel } from '../../engine';
import { allTicked, isTicked, ticksLabel, toggleYear, type YearTicks } from './year-ticks';

export function YearTicksMenu({
  years,
  ticks,
  onTicks,
  onDone,
  className,
}: {
  /** The years on offer, latest first. */
  years: number[];
  ticks: YearTicks;
  onTicks: (t: YearTicks) => void;
  /** The menu was closed. */
  onDone: () => void;
  /** The Year slot's width. */
  className: string;
}) {
  const label = years.length === 0 ? 'No years yet' : ticksLabel(ticks, years);
  const all = allTicked(ticks, years);
  return (
    <DropdownMenu onOpenChange={(open) => !open && onDone()}>
      <DropdownMenuTrigger
        aria-label={`Financial years: ${label}`}
        disabled={years.length === 0}
        render={
          <Button variant="outline" size="sm" className={`h-8 justify-between ${className}`} />
        }
      >
        {label}
        <Icons.ChevronDown className="size-4 opacity-50" />
      </DropdownMenuTrigger>
      {/* The menu stays open while years are ticked. */}
      <DropdownMenuContent align="start" className="max-h-72 overflow-y-auto">
        <DropdownMenuCheckboxItem
          checked={all}
          closeOnClick={false}
          onCheckedChange={() => onTicks(all ? [] : 'all')}
        >
          All years
        </DropdownMenuCheckboxItem>
        <DropdownMenuSeparator />
        {years.map((y) => (
          <DropdownMenuCheckboxItem
            key={y}
            checked={isTicked(ticks, y)}
            closeOnClick={false}
            onCheckedChange={() => onTicks(toggleYear(ticks, years, y))}
          >
            {fyLabel(y)}
          </DropdownMenuCheckboxItem>
        ))}
      </DropdownMenuContent>
    </DropdownMenu>
  );
}
