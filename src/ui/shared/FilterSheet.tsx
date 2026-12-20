// Account and Holding on a phone (design spec, "Narrow screens"): a Filters button that opens
// them in a sheet from the bottom, as Wealthfolio's Holdings page does.
import {
  Badge,
  Button,
  Icons,
  ScrollArea,
  Sheet,
  SheetClose,
  SheetContent,
  SheetFooter,
  SheetHeader,
  SheetTitle,
  SheetTrigger,
} from '@wealthfolio/ui';

interface Group {
  title: string;
  options: { value: string; label: string }[];
  /** None chosen is all of them. */
  chosen: string[];
  onChosen: (values: string[]) => void;
}

export function FilterSheet({ groups }: { groups: Group[] }) {
  const count = groups.reduce((n, g) => n + g.chosen.length, 0);
  return (
    <Sheet>
      <SheetTrigger render={<Button variant="outline" size="sm" />}>
        <Icons.ListFilter className="size-4" />
        Filters
        {count > 0 && <Badge variant="secondary">{count}</Badge>}
      </SheetTrigger>
      <SheetContent side="bottom" className="flex h-[85vh] flex-col rounded-t-xl pb-3">
        <SheetHeader className="text-start">
          <SheetTitle>Filters</SheetTitle>
        </SheetHeader>
        <ScrollArea className="flex-1 py-4">
          <div className="space-y-6">
            {groups.map((g) => (
              <div key={g.title} role="group" aria-label={g.title} className="space-y-3">
                <h4 className="text-muted-foreground text-xs font-medium tracking-wider uppercase">
                  {g.title}
                </h4>
                <div className="divide-y overflow-hidden rounded-lg border">
                  <Choice
                    label={`All ${g.title.toLowerCase()}s`}
                    on={g.chosen.length === 0}
                    onSelect={() => g.onChosen([])}
                  />
                  {g.options.map((o) => {
                    const on = g.chosen.includes(o.value);
                    return (
                      <Choice
                        key={o.value}
                        label={o.label}
                        on={on}
                        onSelect={() =>
                          g.onChosen(
                            on ? g.chosen.filter((v) => v !== o.value) : [...g.chosen, o.value],
                          )
                        }
                      />
                    );
                  })}
                </div>
              </div>
            ))}
          </div>
        </ScrollArea>
        <SheetFooter className="mt-auto">
          <SheetClose render={<Button className="w-full" />}>Done</SheetClose>
        </SheetFooter>
      </SheetContent>
    </Sheet>
  );
}

function Choice({ label, on, onSelect }: { label: string; on: boolean; onSelect: () => void }) {
  return (
    <button
      type="button"
      role="checkbox"
      aria-checked={on}
      className={`flex w-full items-center justify-between p-3 text-start text-sm transition-colors ${on ? 'bg-accent/50 font-medium' : 'hover:bg-muted/50'}`}
      onClick={onSelect}
    >
      {label}
      {on && <Icons.Check className="text-primary h-4 w-4" />}
    </button>
  );
}
