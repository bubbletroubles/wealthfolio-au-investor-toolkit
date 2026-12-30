# Design spec: UI and screens

Part of the [design spec](../design-spec.md).

## UI and screens

One sidebar entry, **AU Investor**, at `/addons/au-investor-toolkit/investor` (decided 27 Dec 2026). Up to 1.6.0 the reports had an entry of their own, AU Reports. They are one page because:

- **Wealthfolio favours a single entry.** It pins an add-on's entry to the sidebar by itself only when it is the only one; with two, both start in the Add-ons menu, and a phone's bar has room for one.
- **Checking a figure and fixing it belong together.** A fix opens over the report it was found on.

One toolbar, below the tabs, holds every control that decides what a tab shows, broad to narrow: Taxpayer, Year, Account, Holding (see Taxpayers and filters). The year defaults to the latest completed year.

### Looks and works like Wealthfolio

Decided 20 Dec 2026. The add-on should feel like part of Wealthfolio, not a separate app inside it.

- **Use a `@wealthfolio/ui` component wherever one exists,** and copy the layout of the closest Wealthfolio page: Holdings for tables and phone lists, Activity for filters, the dashboard for charts.
- **Only classes in Wealthfolio's stylesheet do anything** (the add-on ships no CSS). It has the direction-neutral ones (`text-end`, `ms-auto`, `end-3`), not `text-right`, `ml-auto` or `right-3`.
- **Exceptions are listed here, with the reason:**
  - The year tick boxes (`YearTicksMenu.tsx`) use Wealthfolio's dropdown menu, not its filter picker: in the picker nothing ticked means everything, and here it means no years.
  - Column choices in a table last only while its screen is open: Wealthfolio's table saves them in browser storage, which it blocks in add-ons.

### Forms and sheets

Decided 24 Dec 2026, from Wealthfolio's own editors, so fields line up in every theme (they differ in font, corners, borders and fills). Build every form from these parts rather than laying one out again:

- **One choice from a list:** `OptionSelect` (`src/ui/shared/forms.tsx`), which is Wealthfolio's `Select`. Never a browser `<select>`: it doesn't follow the theme.
- **No looks of their own:** a field isn't given a height, corners, border or background. Wealthfolio's `Input`, `Select`, `Textarea` and date field take them from the theme. Its date field ignores some theme settings, so its corners and border can differ slightly from the others; it is left as it is in the rest of Wealthfolio.
- **A label, its box and its help:** `Field`, or `DateField` for a date. Labels are a few words that stay on one line in half a sheet, even in the Terminal theme's wide font; a question or explanation goes in the help below the box. A label that wraps pushes its box below the one beside it.
- **A link inside a sentence** is `TextLink`: Wealthfolio's buttons are at least 44px tall in a window under 1024px, which pushes the lines of a paragraph apart.
- **Fields side by side:** `FieldRow`, two columns at most, one on a phone. An amount and a date can share a row.
- **Side sheets with buttons:** `SideSheetContent`, `SideSheetHeader`, `SideSheetBody` and `SideSheetFooter` (`src/ui/shared/SheetLayout.tsx`). The title, fields and buttons share the sheet's edges, so nothing inside adds side padding of its own. Only the middle scrolls and the buttons stay in sight, except on a screen too short for both (a phone with its keyboard open), where the whole sheet scrolls. Save is last, and the one that deletes is at the other end.
- **Width:** `SideSheetContent` is by default (`form`) as wide as Wealthfolio's activity editor; a sheet with a table can take `xl` or `3xl`. What is seldom needed goes in a fold (a dividend's "More": tax rate, related payments, notes), open from the start when a note is saved, and help is a line or two, so a company dividend fits a laptop window without scrolling.
- **Kept so by:** `pnpm check:rules`, which refuses a browser `<select>` and a side sheet with buttons laid out elsewhere, and `e2e/layout.spec.ts`, which measures the payment sheet's rows, columns and edges in a browser.

### Questions and errors in Settings

Decided 27 Dec 2026: a card used to show its question or error once, at its end. In a long list that was off the screen, so a change looked as if it did nothing.

- **Where the change was made:** the question ("This moves Broker ... Past sales affected"), "Could not save" and a refusal by a lock open directly under the row they are about, as wide as what is seen of the table. For something added with a button, they open under the button. If the row has gone meanwhile, they show there too, so a question can always be answered.
- **The row's box shows the new choice** while the question waits and until the save is on screen, even if another row is changed meanwhile. It goes back when cancelled or refused. Choosing the saved one again is the same as Cancel.
- **One question at a time in a card:** changing another row asks there instead.
- **Always in sight:** the page scrolls just enough to show it, clear of Wealthfolio's bar on a phone. The questions about unlocking and restoring a backup do the same. Never with `scrollIntoView`, which also shifts Wealthfolio's own hidden-overflow boxes and leaves a blank screen: `src/ui/shared/scroll.ts` scrolls the page and nothing outside it.
- Code: `src/ui/shared/RowNotice.tsx` and `src/ui/settings/confirmed-change.tsx`. `e2e/questions.spec.ts` checks it in a browser.

### Columns

Decided 25 Dec 2026.

- **A heading lines up with what is under it:** amounts and counts on the right, with their heading's text ending where they do; everything else on the left. In long tables a heading that sorts is a button that insets its text, so `RecordTable` insets the cells to match, and a help icon goes on the side away from the figures.
- **The same table repeated on a screen has the same column widths each time,** so the columns line up from card to card. Left alone, a browser sizes each table to its own contents. Tax statements, with a table per holding, sets them (`WIDTHS` in `StatementsTab.tsx`); on a narrow screen its tables scroll sideways inside their cards.
- **Toolbar controls share one height,** that of Wealthfolio's filter buttons.
- **Kept so by** `e2e/columns.spec.ts`, which measures them in a browser.

### Navigation

Laid out so it fits a phone without hiding anything, following common practice for tabs: a handful of main sections, one level of tabs, setup kept out of the main sections, and warnings in sight on every screen.

- **Four main tabs,** what is used all year first: Reports, Capital gains, Income, Yearly summary. On a screen too narrow for them the row scrolls sideways, no tab is squeezed, and the one chosen is scrolled into sight.
- **A toggle inside a tab,** underlined so it reads as a level below the main tabs:

| Tab | Views |
| --- | --- |
| Reports | Performance, Taxable income, Sold securities, Unrealised CGT |
| Capital gains | Gains, Parcels |
| Income | Payments, Tax statements |
| Yearly summary | Summary, Tax agent files |

- **No tab says "tax return".** The add-on is a calculation aid and doesn't do or lodge a return, so no name may suggest it does. The files keep their names, which say what the figures are laid out for.
- **At the right of the main tabs:** **Needs data**, with its count, so missing figures are flagged on every screen, and a Settings button (gear). Settings has Settings | Diagnostics. While either is open, no main tab is selected. On a phone Needs data is an icon and its count. The whole row is hidden while the statement editor is open (it replaces the tabs until Save or Cancel) and while a load error shows.
- **No page title,** as Wealthfolio's own pages have none: the tabs come first, then the toggle and filters on one row, then the disclaimer as one line.
- **Opens on Performance, then where it was left** (decided 27 Dec 2026): the view is kept for the session with the filters (`selection.ts`), Needs data and Settings included, and each tab remembers its own last view. Wealthfolio mounts the add-on afresh each time its page is opened, so without this, opening a transaction or a price in Wealthfolio to fix it would lose the user's place. Restarting Wealthfolio, or turning the add-on off, starts on Performance again.
- Code: `src/ui/shared/sections.tsx`. The views keep their own names (`cgt`, `parcels`, `statements` …), so the toolbar rules below are per view.

### Taxpayers and filters

- **One tax return per taxpayer.**
  - Settings → Taxpayers lists the people (or later, entities) whose accounts are in this Wealthfolio profile
    - Settings → Accounts assigns each account to one of them or to "Not included in any tax return" (`taxpayerId: "excluded"`), whose activities are left out of every calculation (integrity checks still see them, so their saved details are not reported as orphaned).
    - Changing an account's taxpayer, changing a taxpayer's type or removing a taxpayer corrects the whole history. When past sales are affected, a question under its row lists how many in each financial year, and it saves once confirmed (`salesReassigned`, `src/ui/settings/confirmed-change.tsx`); with none, as when first setting up, it saves at once. Sales in another account of units transferred there from the changed one count too. The Accounts card says that a real change of ownership is recorded as a sale and a purchase.
    - **Whose accounts are these?** (decided 27 Dec 2026; `src/ui/SetupScreen.tsx`): shown once, after the notice and before any figure, with every account filled in as Settings has it (the first taxpayer unless changed). One click confirms it; "Some are someone else's" adds people. Locking past sales shows too when a taxpayer has a lock, which would otherwise refuse a correction there. The list can't be confirmed while a change is waiting for an answer, or after one failed to save until the user says the list is right (a later save doesn't settle it, as it may be of another change). Only the owners shown are confirmed: if they changed meanwhile, for example on another device, the new list is shown first. Sales can't be locked while a new account with transactions in the period waits for its owner. An add-on used before it asked shows it once too, with the choices already made.
      - `confirmedAccounts` keeps the accounts the user has answered for. It is missing until the first setup is confirmed; changing an account's taxpayer afterwards counts as an answer.
    - **An account added later** counts under the first taxpayer and is asked about in Needs data from its first transaction (`src/engine/new-accounts.ts`). With one taxpayer it is a reminder and marks nothing (`account_new`). With several its figures are Needs review, and every taxpayer sees the item, as it could be theirs (`account_owner_unknown`). So are figures in other accounts that read its transactions: sales (and the preview of a sale's parcels) and parcels of units it transferred, from that day, the Performance report's rows, credits the 45-day test decided for a holding it traded, and a year's credits when the new account's own decide whether the $5,000 small shareholder exemption applies. The first taxpayer's lock doesn't stop it being given to someone else, as it was never confirmed as theirs.
    - A taxpayer with no account is named on the Taxpayers card, as their income would still be in someone else's return.
    - Settings → Holdings lists only holdings in included accounts, and counts only their payments. When that leaves some out, the card says so. Their saved defaults are kept, and come back when one of their accounts is included again.
  - With more than one taxpayer, a taxpayer picker sits beside the year picker; every tab but Needs data follows it, as do carried losses and the related payments answer.
  - **Needs data is for everyone** (decided 27 Dec 2026; see "Needs data"): up to 1.6.0 it followed the taxpayer too, so what one person needed wasn't seen while another was chosen.
- **A Wealthfolio profile per person** needs nothing: each profile is its own database with its own add-on storage.
- **One toolbar, below the tabs,** holds Taxpayer, Year, Account and Holding, in that order. A tab's toggle (Gains | Parcels, Payments | Tax statements) goes first on the same row.
  - **Layout:** a control that does not apply on a tab is dropped from the right end, so nothing to its left moves. Account and Holding show even with one of each, so the layout doesn't change with the data, except on a phone (see Narrow screens). The taxpayer shows only when there is more than one, so a tab's toggle and its filters fit one row.
  - **Year per tab:** one year required on Summary, Tax agent files, Capital gains, Taxable income and Sold securities; none on Performance, which has range buttons instead; a tick box per year on Income (Payments and Tax statements share them; default the chosen year) and Needs data (default All years, and its own); "Held now" on Parcels and Unrealised CGT, as plain text in the same slot since there is nothing to choose.
  - **Ticking years** (decided 20 Dec 2026; `YearTicksMenu.tsx`, `year-ticks.ts`): an "All years" box ticks or unticks every year, and the closed control reads "All years", "FY 2025/26", "3 years" or "No years".
    - All years is kept as such, not as a list, so a year that appears later is included. With nothing ticked the list is empty and says no years are chosen.
    - **Income has it and Capital gains doesn't** (decided 25 Dec 2026). Payments and statements are lists to work through, with no yearly total. The net capital gain belongs to one year: losses carry forward from one to the next and the discount comes after them, so there is no such figure for several.
    - **Income and the other tabs:** Income follows their year until years are ticked there. Ticking exactly one makes it their year too, once the menu is closed; several, or none, leave theirs alone. Choosing a year on another tab puts Income back on it.
    - With several years ticked, Payments has a Year column (on a phone, the year on each row): a trust payment can belong to the year before the one it was paid in.
    - Needs data's ticks never change another tab's year. Reset filters goes back to the defaults, as does a change of taxpayer on Income, as does a tab whose ticked years are all gone from the data. "Go to Tax statements" on a payment opens the payment's year.
    - A Needs data item with no year shows whatever is ticked, and a year that only an item is in can be ticked too.
  - **Controls:** Taxpayer and a single Year are Wealthfolio's `Select`; Account and Holding its `FacetedFilter`, as on its Activity page.
  - **Account and Holding** show on the list tabs (Capital gains, Income, Tax statements, Parcels, Needs data) and on Summary, where they narrow what each label opens to, never its amount.
    - Any number can be picked, and none picked is all of them (decided 20 Dec 2026). Report headings and file names list up to three of each, then "and 2 more".
    - Holding lists what any of the chosen accounts has activity in, holdings since sold included, as Gains and Income still list them. The list is the same on Parcels, so moving there keeps the chosen holdings; ones that have been sold say they have no open parcels.
    - Changing the accounts leaves out holdings none of them has. They come back if an account that has them is picked while the holdings are left alone, so ticking accounts one at a time loses nothing. The choice is also checked wherever it is used (`possibleFilter`), so an impossible one is never applied on another tab.
  - **Reset filters** appears when anything differs from the tab's default and restores it, years included.
  - **Kept for the session** (decided 13 Dec 2026): the taxpayer, year, Account and Holding filters and the Performance period are held outside the screens (`src/ui/shared/selection.ts`), with the view open (see Navigation), because Wealthfolio mounts the app afresh each time its page is opened. Every tab shares them, so a file saved in Tax agent files is for the taxpayer and year just checked. They are not saved: restarting Wealthfolio or turning the add-on off goes back to the defaults. Changing taxpayer clears the Account and Holding filters.
  - **No toolbar:** Settings and Diagnostics. Settings covers the whole profile, and its per-taxpayer card (carried-forward losses) has its own taxpayer picker when there is more than one taxpayer.
- **Long tables** (decided 20 Dec 2026): Capital gains, Income, Parcels, Performance, Taxable income, Sold securities and Unrealised CGT all use Wealthfolio's `DataTable`, as its Holdings page does, through one wrapper (`src/ui/shared/RecordTable.tsx`).
  - **Nothing scrolls sideways, the page or the table** (decided 27 Dec 2026). It is the phone cards' approach, for any width where a table doesn't fit.
    - **Columns that don't fit fold into the row.** An arrow after the name opens them in place, under the row; the total row has its own. The name, the amount the table is about, the status and the row's button never fold. The rest fold from the right, after those marked to go first (`fold` on a column), such as Units and Purchases.
    - **Worked out from the widths the browser gives the columns** (`src/ui/shared/useFoldedColumns.ts`), not from set breakpoints, so it holds for any font, amount, window or sidebar. Columns come back when there is room, including room made by unticking others in the Columns menu or by the Status filter.
    - **A folded column is still one of the table's:** it stays in the Columns menu, and the table stays sorted by it. Folding only hides its cells, so an open panel or the focus isn't lost when the screen is drawn again.
    - **Headings wrap,** so the figures decide how wide a column is, and cells have half the usual side padding.
  - **Headings stay visible while a table scrolls down** (decided 27 Dec 2026), on every screen and width. A long table therefore scrolls in its own box, no taller than the window, with the headings fixed at its top: `RecordTable` for the lists above, and `StickyTable` (`src/ui/shared/StickyTable.tsx`) for a plain table that can grow (Summary, holdings and matching methods in Settings, opening parcels, 30 June 2027 values, Parcels sold). In a side sheet the box is no taller than the part of the sheet that scrolls. `e2e/headings.spec.ts` checks it.
  - **Columns** menu: every figure can be shown or hidden, except the name and the status. In Performance, Taxable income and Sold securities, a breakdown column where every amount is $0 starts hidden, such as Purchases and Sales over a quiet month, so a hidden column never hides an amount by default. A report's main amounts, and every figure in Unrealised CGT, stay. One that gains an amount, say over a longer period, comes into view; the filter, sorting and other columns stay as set.
  - **Status** filter, and headings that sort. The total is the first row and stays there. While the filter is on it adds up the rows shown and says so ("Total of 3 shown"); its status is theirs too.
  - **Row buttons** (Parcels sold on Capital gains, Edit on Income) are outlined, so they read as buttons in a column with no heading. A ticker that opens something is a link: a parcel's sheet on Parcels, a sale's parcels on Capital gains.
  - Neither changes the CSV, which always has every row and column, nor the toolbar's filters, which also decide what the chart and the CSV cover.
  - A trust payment on Income has "-" for its franked, unfranked and credit amounts, with the way to its statement under its name.

### Dates

Decided 21 Dec 2026. Every date is entered in Wealthfolio's own date field, through one component (`src/ui/shared/DateField.tsx`), so its day and month order follow Wealthfolio.

- **Unfinished dates can't be saved.** Wealthfolio's field reports nothing while a date is half typed or half cleared and still holds the date before, so the component reads the parts itself and reports the date as unfinished.
- **A day the month doesn't have** (31 September) can't be saved either. Wealthfolio's field moves it to the month's last day when the box is left, so the box says that it did. (Not checked where the region shows another calendar.)
- **Years outside 1900 to 2100 can't be saved.** They are slips such as 0202.
- These are said under the box once the user leaves it, not while typing, and stay until the date can be right, so the page doesn't move as the box is pressed.

### Why a figure needs review

Decided 19 Dec 2026. Every **Needs review** on every screen is a button. It opens a panel, "Why this needs review", that lists each reason the figure needs review, with a way to where it is fixed. Confirmed and Estimated stay plain labels.

- **Everywhere:** figures in tables and lists, parcel and sale sheets, the Summary's labels, the reports and their totals.
- **In a sentence** (`<StatusChip>`), Needs review opens the panel when a figure is behind it: the Performance chart's note under it covers every bar of "Where it came from" (a bar's own tip can't be pressed, so its status is a plain label), and its notes on holdings left out or with gaps open their missing prices or exchange rates (`performanceSeries` `priceReasons`). A sentence that explains what a status means (the disclaimer, the report descriptions) or what a figure will be once saved (the statement and opening parcel editors) has no figure behind it, so its chip stays a plain label.
- **Always the panel,** even with one reason, so a click always does the same thing and the reason is read before anything opens.
- **Each reason is one of:**

| Reason | Its button |
| --- | --- |
| A Needs data item (`Issue`) | Its fix, as in Needs data: the dividend editor, opening parcels, choosing parcels, the statement editor, Settings, or the question it asks. A sheet opens over the screen it was asked for on, reports included. An item with no fix in the add-on opens Needs data on it. |
| A missing price | The holding's Price History in Wealthfolio (`/holdings/<assetId>?tab=quotes`), where a price is added (Add Quote), and **See all in Data Health** (`/health`), which lists them for every holding |
| A missing exchange rate | Wealthfolio's exchange rates, in its general settings, and **See all in Data Health** |
| Something the add-on can't work out or doesn't do yet (trust gain categories from 1 July 2027, a return of capital over the cost base from then, a 29 February purchase sold the day after the anniversary, foreign income) | None: the panel says what it is, so nothing looks like the user's to fix |

- **Totals and labels** list the reasons of the figures in them, each once per holding, grouped by holding: a missing price, a missing exchange rate and a note with nothing to fix name their holding (`assetId`) when they are about one. With more than 10, the panel shows the first 10 and **Show all** lists the rest in the panel, since some (a missing price) aren't Needs data items.
- **Opening a fix** closes the panel and any sheet it was opened from, so the fix isn't left behind them. In the dividend editor with unsaved changes, the panel says to save the payment first in place of each way to a fix, so nothing typed is lost and a fix never opens for a year worked out from a period end not saved.
- **A franking credit waiting on an answer** (related payments, an ex-dividend date) lists what it waits on, and a foreign currency too, since the credit is in that currency. Its other amount reasons stay with the amounts (11T). The chip's clicks and keys stay on the chip, so in a row that opens on a click (a parcel) pressing it opens only the panel.
- **Phone:** the panel opens as a sheet from the bottom of the screen. In a phone list, where the whole row is a button, the chip is drawn over the row rather than inside it, so pressing it opens the panel, not the row.
- **A 30 June 2027 value** still to record opens Parcels, where the 30 June 2027 card records it; Needs data now offers the same button.
- **Engine** (`review.ts`): a Needs review figure carries `reasons: ReviewReason[]` beside its status (`issue`, `no_price`, `no_rate` or `no_fix`), and `combine` replaces `worstStatus` wherever figures are combined, keeping the reasons of the inputs that need review, each once. Two reasons for one Needs data item are one: items are matched by the key Needs data lists them by (code, activity, saved detail, holding, account, year, taxpayer). The report notes stay as they are.
  - **Never without a reason:** every test runs with `src/engine/review-setup.ts`, which checks what `computeTax` and the report functions return and fails the test on any Needs review figure without a reason. Each status is checked against its own reasons field (`amountsStatus` against `amountsReasons`, `creditStatus`, `trustCreditStatus`, `acquisitionStatus` and `datesStatus` likewise), since a label or report reads that field alone.
  - **A new cause joins the reasons already there:** a parcel, sale, AMIT change or label that gains a cause keeps the reasons it had, and a sale that depends on several statements names each. Inputs (saved details, activities, Needs data items) aren't checked.
  - **Each figure its own reasons:** a payment's `reasons` cover its year, amounts and franking credit, and `amountsReasons` and `creditReasons` each cover one, so a label made of amounts (11T, 11S) or of credits (11U) lists only what is wrong with that figure. A credit names the item it waits on (`creditAwaits`: its ex-dividend date, its related payments answer, or the year's question only when the payment has no answer of its own) and the reasons from the 45-day test, such as a transfer in with no purchase history (`acquisitionReasons`).
  - **A payment's record date** is kept apart (`recordDates`), and only its row and editor add it in (`paymentReview`), so no income label takes it on.
  - **Saved details whose activity changed** carry their `annotation_stale` item as their reason while the calculations use them (`reviewIfStale`); it is never saved.
  - **New Needs data item:** a dividend whose saved franked and unfranked amounts don't add up to the cash plus tax taken out (`dividend_amounts_mismatch`) was Needs review with no item; it now has one, fixed in the dividend editor.
  - **Reports:** Performance and Unrealised CGT take the Needs data items (`issues`), to link a row to the items for its activities or its 30 June 2027 value; without them the reason is the row's note. A missing close is `no_rate` when Wealthfolio's last price is in another currency with no exchange rate, otherwise `no_price`. An old price is used, so neither is raised for it unless the units were split or paid something since (reports.md, "Holdings with no recent price").
- **Code:** Needs data and the panel open fixes the same way.
  - `StatusChip` takes the figure's `reasons`; Needs review with reasons is `ReviewChip` (`src/ui/shared/ReviewPanel.tsx`), and without them, or outside the app shell, a plain label. Performance and Unrealised CGT get the Needs data items from the app shell. Opening parcel sets have their reasons from `openingSetReview`.
  - `src/ui/shared/fixes.ts` says which fix each Needs data item has (`fixesFor`, `groupFix`) and holds the item titles; `FixActions.tsx` draws its buttons (`IssueActions`) and in-place questions (`IssueQuestion`), and `useFixOpener.ts` opens a fix: the dividend editor, opening parcels, choosing parcels, the statement editor, Settings, or Needs data with every filter cleared, on the sheet that has the item, which is marked. The app shell provides them to every screen (`FixProvider`).

### Needs data

Built in 1.2.0 (planned 19 Dec 2026). Add-ons can't add checks to Wealthfolio's Data Health page (its checks are built into core with fixed categories, and the SDK has no health API), so Needs data stays the add-on's own health page, opened from beside the main tabs, and takes Data Health's look so the two read as the same kind of page.

- **Everyone's items** (decided 27 Dec 2026): the count beside the tabs and the list cover every account in someone's tax return, whichever taxpayer the other tabs are on. With several taxpayers each item names whose it is, and there is no taxpayer to choose.
  - **Its own filters:** years, Account (everyone's) and Holding, kept apart from the other tabs' (`src/ui/inbox/useNeedsData.ts`), so one chosen there can't hide an item here. With an account chosen, an item that names none is listed only if it is about that account's taxpayer (a question about their year) or a holding the account has had.
  - **A fix that opens another tab** (Parcels, a lock in Settings, Tax statements from a payment) puts it on the item's taxpayer, so each changed lock has its own button, and clears a filter there that would hide it.
- **Rows:** one per kind of item, warnings first: a severity dot, the title and count, one line, and a category badge (hidden on a phone). The line is the items' own message when they all say the same, else the holdings they are about, since one item's words would be wrong for the others.
- **Severity:** Warning for an item that can make a figure Needs review; Info for one that leaves it Estimated, or that no figure uses (saved details for a deleted activity). Chips above the list narrow it to one severity, and count kinds of item, as Data Health's do.
- **Categories:** Holdings, Dividends and distributions, Annual tax statements, Parcels and sales, Prices and exchange rates, Saved details, Year questions.
- **Sheet:** selecting a row opens its items, each with its fix, from the right on a wide screen and the bottom on a phone.
  - **A fix opened from it** covers it, and closing the fix brings it back on that item, so a list can be worked through without reopening it. The app shell keeps which sheet is open, since the statement editor replaces the page.
  - **It closes** when its last item is fixed, or another view is opened.
- **Updated** says when the figures were last worked out, with a button to read the transactions again.
- **Every item can be resolved** (decided 27 Dec 2026): each kind has a button, a question or its group's button, and a test fails for a kind with none (`every-item-resolves.test.tsx`).
  - **Open in Wealthfolio** goes to the transaction, for what only Wealthfolio can put right: a missing price, holding or split ratio, a transfer with no other side, or more units sold than held.
  - **Saved details for a transaction that is now another kind** can be deleted, as no form edits them.
  - **Not yet:** a dividend in a foreign currency only opens the transaction, as the add-on doesn't convert it.
- **Nothing to list:** "Nothing needs data" only when there are no items at all, without calling the figures right. When the toolbar hides some, it says how many, also under a list it only shortens.
- **No dismissing** (decided 21 Dec 2026), unlike Data Health: a dismissed item would still keep its figures Needs review, so hiding it would mislead.
- **Code:** `src/ui/inbox/` has the list, row and sheet, and `items.ts` the filtering and grouping. `ISSUE_KINDS` in `src/ui/shared/fixes.ts` gives every item code its category and the status it leaves a figure with, and `INBOX_TITLES` its title; the type check fails for a code left out of either.

### What makes up a label

Decided 27 Dec 2026, for checking the Summary against past tax returns. Selecting a label opens it in place. Code: `src/engine/label-breakdown.ts` and `src/ui/summary/LabelRows.tsx`.

- **The amount never changes.** A label is always the whole return's, whatever is filtered (see "Filters narrow lists, never totals"), and the lines under it add up to it to the cent.
- **By holding,** largest first, one line for a holding in several accounts. Interest (10L, 10M) is by account, as it has no holding.
- **Each line is what the label would be with that holding alone,** worked out by the same code (`buildLabels`), so the two can't follow different rules. It has its own status and reasons. A holding at $0 is listed while it needs review, such as a trust with no statement.
- **18H** lists gains only, as the label does: a holding sold at a loss is in 18A's working.
- **18A and 18V can't be split,** since losses and the discount apply to the year's gains together (ITAA 1997 s 102-5(1), s 102-15). They open to their working instead, and each step has the label's status.
- **20O** lists the foreign tax paid. Over $1,000 (s 770-75(2)) it then shows what was not claimed.
- **With Account or Holding picked,** labels they have a part of start open, showing only those lines and their total. A line above the table says the amounts are still the whole return's.

### By holding

Decided 27 Dec 2026. The Summary has a switch: **By label** (above) and **By holding**, which is how a return is filled in. myTax asks for a record for each bank account, dividend and managed fund, then works out the totals (myTax 2026 instructions, in [legislation.md](../legislation.md)). Code: `src/engine/return-entries.ts` and `src/ui/summary/ByHolding.tsx`.

| Section, in myTax's order | One record for each | Labels |
| --- | --- | --- |
| Interest | account | 10L, 10M |
| Dividends | company in an account | 11S, 11T, 11U, 11V |
| Managed fund distributions | fund or ETF in an account | 13U, 13C, 13Q, 13R, 13A, 18A, 18H, 20E, 20M, 20O, and 19K and 20F when there are some |
| Other foreign income | foreign or New Zealand company in an account | 20E, 20M, 20O, 20F |
| Capital gains or losses | the whole return | 18H, 18A, 18V, after each holding's own gains and losses |

- **A fund's 18A and 18H are its own,** as its annual tax statement prints them, else worked out from the gains entered: 18A after the fund's discount, before any of the taxpayer's losses (no discount from FY 2027/28, as in the return's own). So the funds' 18A don't add up to the return's 18A, and the screen says so. Every other label adds up to its total, give or take a cent or two of rounding: a record keeps the amount its own statement or dividends give, and is never moved by a cent to fit the total (By label is, as its lines are shown adding up).
- **Each record comes from its own source only:** a fund's from its statement, a company's from its dividends. A sale that needs review doesn't make a statement's figures less sure.
- **Capital gains are entered as totals.** myTax asks for Total current year capital gains and Net capital gain for the whole return, funds included, not for each holding. Each holding's gains and losses are listed above them for checking, with a return of capital over the cost base on its own line, as nothing was sold.
- **Dividends are the year's total** for a company. myTax may pre-fill each payment by itself; Income lists the payments.
- **20O over $1,000** (s 770-75(2)): what can be claimed is worked out for the whole return, so each record's line says it is the foreign tax paid, not the amount to claim, and the claim is a record of its own, Foreign income tax offset, on screen and in the CSV. Until the taxpayer says what they claim, that record has no amount, only where to answer.
- **A fund with no annual tax statement** is listed with no amounts, only where to add one: a $0 to copy would be wrong.
- **The filters** leave out records, never the return's capital gains totals. The switch, like the filters, is kept between tabs for the session and not saved.
- **CSV:** "Tax return by holding", with a row for every line. Its `note` column says what the screen does about capital gains, for a tax agent who has only the file: a fund's 18A and 18H are not to be added to the whole return's, whose 18H counts only the gains listed for checking, and whose 18A is those after losses and any discount. It never says a given fund's 18H is counted, since a statement can print one whose gains weren't entered, and a fund can have no statement yet.
- **Order of use:** it is worked out from the same data as the labels and saves nothing, so a new, updated or restored add-on needs no step. With nothing entered it shows what is missing (a fund's statement, a dividend that needs review); a change to old transactions shows at once.
- **Not covered:** a joint account's full amounts and number of holders (accounts aren't split yet), credit for tax paid by a trustee (13S), and lowering 20O for foreign tax on discounted capital gains, which the ATO's page asks for.

### Narrow screens

On a screen under 768px wide (Wealthfolio's own phone breakpoint, `useIsMobile`), the first screen shows content, not controls; wide screens are unchanged. Code: `src/ui/shared/narrow.ts` (the one check every phone layout uses), `ListRows.tsx`, and a `compact` toolbar in `filters.tsx`.

- **Lists instead of tables:** Capital gains, Income, Parcels (open parcels and opening parcels) and the four reports show one small card per item, as Wealthfolio's Holdings page does: the holding and the amount (gain, cash, cost base, units) first, then what else to scan (units, dates, account, discount) and the status.
  - A capital gain or payment opens in place to show the other columns and its button (Parcels sold, Edit); a parcel opens the parcel sheet, and an opening parcel set its editor, as selecting them does on a wide screen.
  - A report's card opens to every figure, including those hidden in its table, and the total is the first card.
- **Summary:** two columns, so it fits whatever the font: the label above its description, and the amount above its status. Text wraps.
- **No card frame or heading row:** the Capital gains total is a line above the list.
- **Toolbar:** the year stays in view; Account and Holding sit behind a **Filters** button that counts what is picked and opens a sheet from the bottom (`FilterSheet.tsx`), as on Wealthfolio's Holdings page. Reset filters stays in view whenever anything differs from the tab's default, years included, so a changed toolbar is always visible. The taxpayer picker shows only with more than one taxpayer.
- **Disclaimer:** one line, "Not tax or financial advice · Full notice", once the notice has been accepted (the first-run dialog, the full notice and the export footer are unchanged).
- **Filters narrow lists, never totals.**
  - The Summary labels always cover the whole taxpayer, because carried losses, the CGT discount (s 102-5) and the $5,000 small shareholder threshold (former ITAA 1936 s 160APHT, applied by s 207-145) apply across all holdings.
  - A filtered Capital gains list shows the shown rows' gains less losses, labelled as before losses and the discount.
- **Joint accounts** are not split yet (`ownershipPct` stays 100); the user assigns a joint account to one person. Splitting by percentage is Phase 3.
- **Minors:** a child under 18 is a separate taxpayer. Their labels are correct, but the special rates for minors (ITAA 1936 Div 6AA) are not applied; Settings says so.
- Transfers between accounts: units leave the source account on the earlier of the two dates and arrive on the later, so a sale in the source account in between can't use them.
- Transfers between an included and an excluded account: the included side has no parcels from the other; the existing transfer handling applies.

| Page | Route | Purpose | Key elements |
| --- | --- | --- | --- |
| Dashboard | `/` | Year at a glance | Net capital gain, assessable dividends, franking credits, foreign offsets; Needs data count; Draft or Ready badge |
| Capital gains | `/cgt` | CGT register for the year | Table of sales with parcels used, held days, discount flag, gain, and how the parcels were chosen; **Parcels sold** on each sale chooses the default, a method or the parcels for that sale (see "Parcel management"); unrealised gains tab with discount-eligible dates not built |
| Income | `/income` | Dividends and distributions | Table per payment: record date, FY, cash or DRP, franked, unfranked, credit, withholding, source, status; inline edit of the annotation; 45-day result column. A trust payment shows no amounts, since they are on the annual tax statement: under its name is **Enter statement** or **View statement**, which opens the statement the payment is on, else that holding's statement for the payment's year (**View statement** if one is entered, saying so when this payment isn't ticked on it), or that it isn't issued yet. **Payment details** opens what belongs to the payment alone: its dates, notes and holding type. A company dividend has **Edit** (decided 21 Dec 2026: one place to enter a trust's amounts) |
| Needs data | `/inbox` | Everything blocking a confirmed report | One row per kind of item, opening a sheet of its items (see "Needs data"): dividends without franking, transfers without opening parcels, ETFs without AMMA for the year, stale or orphaned annotations, AMMA statements that do not reconcile, trust distributions without a distribution period end, AMMA adjustment drafts not yet posted. Every label that is Needs review has an item saying why, including year-level reasons: a year with franking credits and no related payments answer (answered in place, with the same checkbox the Summary shows), trust franking credits over $5,000 (45-day rule not checked for trust units), and a statement whose 20F no check confirms (Open goes to the statement) |
| Reports | | Following the portfolio | Performance, Taxable income, Sold securities and Unrealised CGT ([reports.md](reports.md#portfolio-reports)) |
| Tax agent files | | Exports | Five CSV files: tax return label summary, tax return by holding, CGT schedule, income schedule, cost base register (JSON not built) |
| Settings | `/settings` | Configuration and data | Entity type per account, which parcels a sale uses by default (per taxpayer, from the day it is changed), per-asset defaults, carried-forward losses, backup and restore, disclaimer |

**Flows**

1. **First run:** disclaimer acknowledgement → whose accounts are these → Settings: enter prior-year carried-forward losses → Needs data inbox.
2. **Fix a dividend:** inbox item → side panel with the dividend from Wealthfolio (read-only) and the annotation form (franked, unfranked, credit, ex-date) → Save marks it Confirmed.
3. **AMMA import:** Income → Enter AMMA (a form laid out like the statement) → match rows to assets and distributions → preview of income and cost base changes → confirm.
4. **Choose parcels for a sale:** Capital gains → sale row → Parcels sold → a method or the parcels, with the sale's gain shown → Save as Parcel selection (or back to the default).

**States**

- Every figure carries a status chip: Confirmed, Estimated, Needs review.
- A year with any Estimated or Needs review item shows a **Draft** badge and "DRAFT" on its exports.
- **Matching an existing adjustment:** before drafting, the add-on searches core for an existing adjustment that could be the same one (imported history often already contains it): same account and asset, same subtype, same amount to the cent, dated in or soon after the statement's fund year, POSTED or DRAFT.
  - A single candidate is shown for the user to confirm and is linked in `coreActivityIds` instead of drafting a duplicate; several candidates or a near miss keep the AMMA at Needs review until the user picks one or chooses to create a new draft.
  - An adjustment already linked to another AMMA is never reused.
  - **Built:** a matching activity must be an `ADJUSTMENT`, dated from the start of the statement's year to 6 months after its end; statements are matched oldest year first and each activity counts for one statement only.
    - A statement with both an excess and a shortfall fails a check, since the AMIT cost base net amount is one net figure under s 104-107B, and drafts nothing.
    - A failed create refreshes, so a retry never repeats a side already created.
- **Sales dated before the adjustment:** a sale after the statement's year that is dated before the matched adjustment still takes its share of the change (see "As built" under AMIT cost base adjustments), so the adjustment's date in Wealthfolio doesn't need to change.
- **Units moved between accounts:** a sale is also marked for a statement of an account its units were moved from since the start of the statement's year (followed back through every transfer, `Disposal.via`), as a sale in that account would be. While that account's record dates need review, units moved out during the year and not back by its end (by the earlier leg of each transfer) are Needs review even with the change posted, both their sales and their parcels, as it may not have reached them. In each order of use it is worked out afresh: a transfer added or edited later, a statement entered later, a restore and an update all apply to the whole history, and nothing is asked or saved. Units moved before the year, or bought in the other account, are not marked.
- **From FY 2027/28:** trust capital gains are not discounted and are Needs review, since the add-on doesn't read the gain categories (s 115-235) from statements yet.
- **13Q and 20F** follow the company franking rules, and both count toward the $5,000 threshold (Part 3-6 applies to an NZ franking company as if it were an Australian resident, ITAA 1997 s 220-25, so its credits are grossed up and give a tax offset through a trust under s 207-35 and 207-45, subject to the qualified person rules in s 207-145 and 207-150): without a related payments declaration, or above the $5,000 threshold until the taxpayer says what they claim, it is Needs review.
- **Missing or unfinished statements:** while a trust payment has no statement, 18H, 18A and 18V are Needs review too, and so is the loss carried into the next year, since the missing gains could use it up. The same applies while any of the year's statements is in review (for example its figures don't add up).
- **One statement per payment:** a payment covers one statement only; if a restored backup links one payment to two statements, both are Needs review with an item to untick it on the wrong one.
- **Re-saving an AMMA with linked adjustments.** For each subtype the add-on compares the amount the statement now requires with the total of its linked adjustments that are not VOID.
  - **Equal** (including an unchanged re-save): nothing is drafted and the links stay.
  - **Different:** the AMMA goes to Needs review.
    - The user either edits the linked activity in Wealthfolio to the corrected amount, or voids it, after which the add-on drafts a fresh adjustment for the full corrected amount.
    - Core then recalculates the cost base and any excess gain from the corrected original.
    - The holding's CGT results cannot be confirmed until the linked adjustments equal the corrected amount, so the cost base never carries the old and new amounts together.
  - **Why no partial correction:** the add-on never drafts one for the difference, because a later opposite-subtype entry would not undo the original: a reduction that exceeded the cost base has already produced a gain in core, and the per-subtype comparison would keep seeing the original amount.
- A CGT result for a holding with an AMMA adjustment not yet posted in Wealthfolio stays Needs review, and the year cannot be marked confirmed: sales are never reported from an unadjusted cost base.
- Stale annotation (activity changed in Wealthfolio since it was saved): amber row, "Activity changed, check this" with a link to the activity.
- Orphaned annotation (activity deleted): listed in the inbox with Delete or Keep.
- Loading and calculation errors (for example `getHoldings` failing while Wealthfolio recalculates) show a retry banner, never stale numbers.

**When the tax rules are reviewed:**

- update `RULES_REVIEWED` in `src/ui/shared/bits.tsx` (the review date and the financial year the rules cover) in the same change, so the disclaimer's "Tax rules last reviewed" line stays true.
- A new date alone does not bump `DISCLAIMER_VERSION`, because what the user agrees to is unchanged; any change to the disclaimer's other wording does.

**Disclaimer placement:** first-run acknowledgement dialog, one line of plain text under the filters on every tab (a banner while the first run, the statement editor or an error has the tabs' place), footer on every export, full text in Settings.

- **Banner:** reads "Not tax or financial advice. Check every figure against your statements and a registered tax agent before you lodge. · Full notice". "Full notice" opens the notice in a dialog, word for word as in the first-run dialog (same title and text), ending "You accepted this on 29 Nov 2026 (notice v5)." with the date and text version from the acceptance record.
- **The text (version 5) says:**
  - general information only from a free tool;
  - the authors are not registered tax agents (TPB) and hold no AFS licence;
  - not tax or financial product advice;
  - no lodging or sending anything to the ATO;
  - not affiliated with or endorsed by the ATO;
  - personal circumstances not considered and no buy/sell/hold recommendations;
  - figures only as good as the data and the rules as written, with the date the tax rules were last reviewed and the financial year (`RULES_REVIEWED` in `src/ui/shared/bits.tsx`, update it with each rules review);
  - what each status means;
  - the user is legally responsible for their return, should check every figure and get advice from a registered tax agent (registration checkable at tpb.gov.au);
  - provided as is without warranty, liability excluded to the extent the law allows.
- **Acceptance:** once per text version (`DISCLAIMER_VERSION`, 5 since the rename to Australian Investor Toolkit), recorded with its date and shown in Settings; there is no periodic re-prompt, because the banner and export footer keep the reminder in view.

**Look:** built with `@wealthfolio/ui` components and the host theme, so it matches Wealthfolio. Charts use host-provided recharts.
