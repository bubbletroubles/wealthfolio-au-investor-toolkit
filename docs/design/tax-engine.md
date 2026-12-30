# Design spec: Tax engine

Part of the [design spec](../design-spec.md).

## Tax engine

The engine is a set of pure TypeScript functions: `(activities, annotations, settings) → TaxResult`. It has no SDK imports, so every rule is unit tested against ATO worked examples.

### CGT parcels

Every event that adds units creates a parcel; every event that removes units consumes parcels.

| Event | Effect on parcels | Notes |
| --- | --- | --- |
| BUY | New parcel: qty, trade date, cost base = qty × price + brokerage (or `amount` alone when qty × price is unknown; see Phase 0 findings) | Trade date, not settlement date, sets the CGT event date |
| DIVIDEND, subtype DRIP | New parcel at the DRP price; dividend still counted as income | Reinvested amount = cost base |
| SELL | Consumes parcels by matching method; creates a CGT event | Proceeds = amount net of brokerage |
| SPLIT / consolidation | Scales qty on all open parcels; cost base and acquisition date kept | Ratio from activity |
| TRANSFER_OUT → TRANSFER_IN (same owner) | Parcels move between accounts; no CGT event | Paired by linked transfer or symbol + date + qty |
| TRANSFER_IN with no history | Needs an Opening parcel annotation (date, cost base) | Shown in the Needs data inbox |
| ADJUSTMENT, subtype NOTIONAL_DISTRIBUTION (AMIT increase) | Increases cost base of parcels, weighted by record dates held (see AMIT apportionment) | Recorded in core; usually drafted from an AMMA import |
| DIVIDEND or ADJUSTMENT, subtype RETURN_OF_CAPITAL (tax-deferred) | Reduces cost base; any excess over cost base is a capital gain | Recorded in core; not income |

### Matching sales to parcels

- **Source:** shares or units bought at different times can be told apart when the records show which were sold; where they can't, the ATO accepts the taxpayer's selection, such as first in, first out (ATO Guide to capital gains tax, "Identifying shares or units sold").
  - Every method below is only a way of picking identifiable parcels, so the parcels used are recorded per sale, and the CGT schedule's `matching` column says what chose them (`FIFO`, `LIFO`, `MAXIMISE_GAIN`, `MINIMISE_GAIN`, `MINIMISE_CGT` or `SPECIFIC`).
- **Within the account:** parcels never pool across accounts. Shares bought through different brokers sit on different HINs, and a sale through one broker can only deliver that account's shares. This also matches core and broker statements. Neither the Act nor the ATO guidance found says whether a parcel bought through one broker can be chosen for a sale through another, so it isn't offered (checked 27 Dec 2026: TD 33, TR 96/4, the CGT guide and "Keeping records of shares and units").
- **Methods:**
  - first in, first out (oldest first)
  - last in, first out (newest first) (the UI spells these out, never FIFO or LIFO; the CSV keeps the codes, which accountants know)
  - Maximise gain (largest gain per unit before the discount first, such as to use up capital losses; ties, lowest cost base first)
  - Minimise gain (smallest gain per unit before the discount first, so the largest losses lead; ties, highest cost base first)
  - Minimise CGT (see below). Ties otherwise keep the oldest first.
- **Per sale:** each sale is on its default (the holding's own method, else the portfolio default) unless a Parcel selection annotation says otherwise: a method for that sale (`method`), or the parcels themselves (specific identification). Either way `picks` records the parcels chosen when it was saved, the record of the sale, and the sale uses them. It carries the sale's fingerprint.
- **When a saved choice stops fitting:** saved parcels that are no longer all held before the sale, or no longer add up to the units sold, give way to the sale's method (or its default, for parcels chosen by hand), and the sale is Needs review (`bad_parcel_selection`).
  - Saved parcels that still fit but that the saved method would no longer pick (an earlier activity or parcel choice changed) are kept, labelled as parcels chosen (`SPECIFIC`) rather than the method, and the sale is Needs review (`parcel_choice_changed`) until it is saved again.
- **A method needs the units:** a method can be saved for a sale only if the account held at least the units sold before it; otherwise its picks couldn't add up to the sale.
- **Unknown proceeds:** a sale with no price or amount can't rank parcels by gain, so the gain-based methods use oldest first until the proceeds are entered; the sale is Needs review anyway (`proceeds_unknown`), and the sheet says the proceeds are unknown.
- **Portfolio default per taxpayer:** for sales with no selection, one of the five methods. Settings keeps each change with the date it starts on (`matchingDefaults`), which can be any date that isn't locked (decided 21 Dec 2026), so the method used in past years can be recorded, such as when past transactions are added. A change applies from its date until the next; before the first, FIFO. Changes can be edited or removed while unlocked.
- **A holding's own method** (decided 27 Dec 2026; `holdingMatching`, `src/engine/holding-matching.ts`, Settings → Different method for a holding): one holding can use another method, in all of the taxpayer's accounts or in one of them, from a date. Nothing fixes one method for every holding or account: the parcels are the taxpayer's selection for each sale (TD 33 para 4).
  - **Order:** the sale's own choice, then the holding's method in the sale's account, then the holding's method in all accounts, then the portfolio default, then FIFO (`defaultFor`). At each level the latest entry on or before the sale date applies.
  - **Ending one:** an entry "Back to the default" goes back a level from its date, so a method for one account gives way to the holding's method in all accounts, if it has one.
  - A method for all accounts still takes each sale's parcels from that sale's account only.
  - Locks and the confirmation below treat it like the portfolio default.
  - **Confirmed first:** a change of either default that would re-match past sales on the default (`salesRematched`) lists how many in each financial year and is saved only once confirmed, since they may already be on a return. It counts each sale on the default whose method changes and every later sale of that holding in that account, which takes from what the earlier sales left, or in an account units were transferred to after one. The list follows the settings and transactions while it waits; if it differs under the settings as stored when saving, nothing is saved and it is asked again with the sales it reaches now.
- **Where a method came from** (decided 27 Dec 2026): every sale says where its method was set, in the same words on Capital gains, in the Parcels sold sheet and in the `matching_from` column of the CGT schedule and sold securities CSVs (`matchingFrom` on the sale's lines, `methodOriginText`): "This sale", "This holding, this account", "This holding, all accounts", "Portfolio default", or "No default set" (so first in, first out). While the proceeds are unknown it also names the method waiting for them.
- **Changing who an account belongs to, or a taxpayer's type, is a correction** (decided 27 Dec 2026), as when setting up: it applies to the whole history, not from the day it is made. The new taxpayer's methods, and the discount Minimise CGT ranks with (s 115-100), apply to every sale; nothing is kept from before. Until 1.5.0 past sales kept their old methods (`accountMatching`, now ignored if saved), which treated the change as a correction for income and gains but as a change of owner for methods.
  - A holding's method for one account goes with the account; those for all accounts stay with their taxpayer, and are dropped if the taxpayer is removed.
  - Units that really change hands are a CGT event (s 104-10), recorded in Wealthfolio as a sale and a purchase; a transfer between two taxpayers' accounts is Needs review.
  - A change that affects past sales is confirmed first (see "Taxpayers and filters").
- **Not affected:** the 45-day holding period rule always uses last in, first out across the taxpayer's accounts, whatever parcels are chosen for CGT.

### Parcel management

Built (`src/engine/matching.ts`, `src/ui/capital-gains/ParcelPickerSheet.tsx`).

- **Parcels sold:** on Capital gains, every line of a sale has a **Parcels sold** button, and its ticker opens the same sheet (decided 27 Dec 2026: the button read as plain text) (sorting or the Status filter can leave any one on its own; the choice is for the whole sale), and the Parcels column says which method chose them (with where it was set under it, see "Where a method came from").
  - The sheet lists the parcels the account held just before the sale (`salePools`), each with its acquisition date, units, cost base, gain or loss if all sold, and whether the discount applies (or the date it would).
  - Each cost base includes the parcel's share of any AMIT cost base change applied just before the sale (s 104-107B(4)(b)), stopping at nil, and an excess over it is the parcel's E10 gain (s 104-107E), discounted on its own 12-month test and with the taxpayer's discount at its own date (the sale, or the fund year end if earlier), even when the sale is from 1 July 2027. The gain-based methods rank on both, so they rank on the gains the sale realises.
  - The sale's total includes any E10 gain its parcels make just before it (s 104-107E). With the proceeds unknown, no total is shown.
- **The choice:** the default (naming where it was set and the method, such as "This holding, all accounts: Last in, first out"), First in, first out, Last in, first out, Maximise gain, Minimise gain, Minimise CGT, or Choose parcels myself.
  - With a method, the units it takes from each parcel are shown; by hand, the user types them and the total must equal the units sold.
  - While another choice is selected, the sheet says what the sale would use without it, and where that was set.
  - Saving the default deletes the sale's saved choice.
- **Preview:** once the units add up, the sale's CGT lines are rebuilt with that choice (`previewSale`), AMIT shares applied before the sale included, and the total gain or loss is shown with its discount-eligible gains, other gains and losses. The year's netting and discount stay on the Summary. The preview goes through the same review as the saved sale (`ComputeResult.reviewSale`, `sale-review.ts`): the annual tax statements, locks, the rules from 1 July 2027 and new accounts, so it ends with the same status and reasons. A locked sale's reasons are taken from the calculation, since a lock compares all of a holding's sales.
- **Minimise CGT:** ranks parcels by gain per unit after the discount, so losses come first, then the gains that add least to the net capital gain.
  - A discount-eligible gain counts at its discounted amount (s 102-5(1) step 3, s 115-100), so it can rank ahead of a smaller gain without the discount; a company, with no discount (s 115-10), ranks by the gain itself. Ties: highest cost base per unit.
  - Each parcel is ranked on its own: how the year's other gains and losses offset each other (s 102-5(1) steps 1 and 2) can change which choice is best overall.
  - For an individual's or trust's sale from 1 July 2027 no discount is assumed when ranking (super funds keep theirs), and the gain is the one from the purchase cost: the deferred gain's discount and indexation are left out ("CGT changes from 1 July 2027"). So such a sale on Minimise CGT is Estimated, with a note that other parcels may give less CGT.
- **Records:** the picker says that where the records can't show which units were sold, the ATO accepts first in, first out or the taxpayer's own choice, kept on record so the return can be supported (TD 33 paras 3 and 4), and shows the date the choice was saved.
- **Effects:** a different choice changes which parcels remain (later sales, the cost base register, the 30 June 2027 values) and won't match Wealthfolio's own cost basis, which is FIFO; the picker says so. The reconciliation view (not built) should explain the difference rather than flag it.
- **Needs data:** a selection that no longer fits, one whose method would now pick other parcels, or one whose sale changed in Wealthfolio, is listed with **Choose parcels**, which opens the same sheet.
- **Parcel holdings:** the Parcels page lists each open parcel with its account, acquisition date, the first day a sale gets the discount (the day after the first anniversary, s 115-25(1); by the rules of the account's taxpayer (`cgtRulesFor`). For an individual or trust, "Gain to 30 June 2027" when that day, or today, is on or after 1 July 2027, since from then only the deferred gain gets the discount, and "Indexed instead" for a parcel bought from 1 July 2027. A super fund keeps its discount dates; a company shows "None". A pre-CGT parcel shows "Not needed (pre-CGT)", then "Reset at 30 June 2027" from 1 July 2027), units, cost base, cost per unit, the net of its cost base changes (returns of capital and AMIT cost base changes, explained on hover) and its status.
  - A super fund's pre-CGT parcel counts its 12 months from 1 July 2027, so it reads "From 2028-07-02", then "Eligible".
  - The cost base register CSV has the 12-month date in `discount_eligible_from` and the same words in `cgt_discount`.
- **Why a parcel has its status:** selecting a parcel opens a sheet that splits its status into its parts: the purchase (with any transfers it came through to this account, kept on the parcel as `via`) and each cost base change, each with its own status and the Needs data messages raised on its activity. A parcel's status is the least certain of these.
  - Each part links to its activity in Wealthfolio (Activities, filtered to that one activity), and a cost base change matched to an annual tax statement also opens that statement.
  - A transfer in with no history, or an opening parcel, has a button to add or edit the opening parcels.
- The picker's preview splits each gain from 1 July 2027 as the saved sale will. Its Discount column follows the taxpayer: "Yes" where the sale keeps the discount, or what a discount still to come covers in the Parcels page's words (`discountToday`, so "Gain to 30 June 2027, from <date>" for a parcel reaching 12 months from 1 July 2027), "Deferred gain" where only the gain to 30 June 2027 can get it, otherwise "No".
- **Not built:** what-if sales that haven't happened.

### Locking past sales

Built (`src/engine/matching-locks.ts`, Settings → Locking past sales). Decided 21 Dec 2026.

- **The rule:** which parcels a sale uses is chosen per sale: no rule sets one for a year or a holding, so the defaults are only a way of choosing. Where the units can't be told apart, the taxpayer decides which were sold and keeps records to support it; the ATO accepts first in, first out or the taxpayer's own selection (TD 33 paras 3 and 4; Guide to capital gains tax 2026, "Identifying shares or units sold"). Average cost only for shares bought the same day (TD 33 para 5), which the parcels already treat as one purchase. Nothing fixes a method for a year, so a method can change on any date, for as little as one sale.
- **Why lock:** once a return is lodged, its sales should keep the parcels it used unless the return is amended. Each taxpayer has a lock up to a date (any date, usually the end of the last lodged year), kept in `matchingLocks` with when it was made; the newest entry is in force, and an unlock is an entry with `through: null`. The last 20 per taxpayer are kept.
- **What it blocks:** a default method change (added, changed or removed) starting on or before the lock date, and choosing parcels for a sale on or before it (the picker says why and Save is off). Moving an account away from a taxpayer with a lock, changing that taxpayer's type or removing them, is refused until they unlock: the lock is theirs, so the account's lodged sales would otherwise leave it.
- **What it watches:** at locking, each holding's activities in the taxpayer's accounts that take effect up to the lock date are fingerprinted, with the opening parcels saved for them (`holdings`: one FNV-1a hash per holding of each activity's id and fingerprint, and each opening parcel's date, units and cost base). A paired transfer counts from the date the parcels apply it (`effectiveDate`), so a transfer out recorded after the lock date but taking effect before it is watched. Both legs of a pair count when either takes effect in the locked period, each with that date, so moving the other leg (which moves the departure) is noticed too. The lock date must be a real calendar day.
- **What it records of the sales:** the lock also keeps, per holding, a hash of the parcels and units (at full precision) each of the taxpayer's sales up to the lock date uses, and the years it had locked sales in (`sales`, from `lockedSales`). A holding whose locked sales use other parcels later, or gained or lost a locked sale, has its locked sales Needs review (`salesChangedSinceLock`), whatever the cause: a parcel choice or opening parcel saved by an older version, a record date that changes a gain-based ranking, or a backup restore that stopped part way. The transaction fingerprint says which transactions changed; this one says the outcome changed. A year whose locked sales of a holding are all gone gets the item for the year, with no sale line, and its capital gains are Needs review. A lock saved before `sales` was recorded checks the transactions only.
- **Known limits:** a lock records the figures on screen when Lock is pressed. If a parcel choice or restore saved just before has not been recalculated yet, the lock records the earlier parcels, and those sales show as Needs review once the figures update; locking again records the current ones. This is accepted rather than tracking a revision of every saved detail.
- **Saving a parcel choice** checks the lock as stored at the moment of saving, in the settings queue, so a lock made after the picker opened still refuses it.
- **Restoring a backup** writes settings (which hold the locks) last: a restore that stops part way leaves the old settings and lock in force, and the backup's lock is never published over details not yet restored. The lock then flags a locked sale whose parcels or units changed, but not other restored details it doesn't record, such as a different 30 June 2027 value; and a lock saved before `sales` was recorded doesn't notice changed parcel choices at all. A failed restore says so on screen; running it again completes it.
- **Size:** only the lock in force keeps its fingerprints; older entries in the history keep their dates (`through`, `at`) only, so the settings value stays small.
- **Changes are checked when saved:** saves are queued and applied to the settings as stored then, so locking, unlocking or locking to an earlier date is refused if the lock it was asked about has changed meanwhile, and a lock is refused if the matching settings (defaults, taxpayers, accounts) changed since the figures it records were worked out. An activity edited, deleted or added (backfilled) in the locked period changes it: that holding's locked sales are Needs review (`locked_sales_changed`, one Needs data item per holding and year with an affected sale, opening Settings), and the card names the holdings. Locking again takes the activities as they are, which accepts the change. Figures are never frozen: they are still worked out from the activities ("Derived, not stored").
- **Unlocking** (to amend a return) is confirmed first; so is locking to an earlier date, which unlocks the days after it. The confirmation names the taxpayer and is for the taxpayer, lock and date it was asked about: choosing another taxpayer, or the lock changing meanwhile, drops it. Likewise a method change waiting for confirmation is dropped when another taxpayer is chosen.

### Gain calculation

1. Per parcel: if proceeds exceed the cost base, capital gain = proceeds − cost base. If proceeds are below the reduced cost base, capital loss = reduced cost base − proceeds. If proceeds fall between the two, there is neither a gain nor a loss. (The reduced cost base excludes indexation and some cost elements.)
2. For gains accrued before 1 July 2027, discount eligible when held at least 12 months, excluding the purchase and sale days (sold after the first anniversary of the purchase date).
3. Net capital gain for the year: current-year losses first, then prior-year carried-forward losses (s 102-5(1) steps 1 and 2), then the discount (50% individual or trust, 33⅓% SMSF, 0% company) on what is left of the discount gains (step 5). Losses reduce gains in this order (`applyLosses` in `cgt.ts`): deferred gains to 30 June 2027 first, whether discounted or not, since s 102-5 step 1 takes the deferred categories before the others ("CGT changes from 1 July 2027"); then other gains. Within each, gains that get no discount come before discount gains, and larger before smaller.
4. Trust capital gains from AMMA statements are grossed up (discounted amount × 2) and enter the same calculation.
5. Losses left over are carried forward to next year.

### Financial year attribution

- **Trades and company dividends:** FY of the activity date (trade date for BUY/SELL, payment date for dividends).
- **Trust and ETF distributions:** FY of the **distribution period end** from the annotation (`periodEnd`).
  - The period ending 30 June 2026 belongs to FY 2025/26. A beneficiary is assessed on their share of the trust's net income for the income year (ITAA 1936 s 97; AMIT members ITAA 1997 s 276-80), and that year's AMMA statement includes the June-quarter distribution.
  - The record date does not decide the year: funds such as Vanguard set the June-quarter record date in early July and pay mid to late July.
- **Missing period end:** the engine estimates the year, and the payment's details say how:
  - record date from 1 to 10 July: prior FY, Estimated (see "Where the dates come from");
  - other record date: FY of the record date, Estimated;
  - no record date, paid in July: prior FY, Estimated (the whole month, since June-quarter distributions are paid as late as 20 July or later);
  - no record date, paid in any other month: FY of the payment date, Estimated (the period ended the month before, in the same FY).
- **Where the dates come from** (checked 21 Dec 2026):
  - **The law sets the year, not the dates.** An AMIT member is assessed on what the fund's statement attributes to them for the income year (ITAA 1997 s 276-80, s 276-205), and another trust's beneficiary on income they were presently entitled to (ITAA 1936 s 97). Neither mentions a record or payment date. An AMIT must give its statement within 3 months of the year's end (s 276-455(2)), so by 30 September.
  - **Issuers choose the dates**, so the rules above follow their notices. For periods ending 30 June 2026:
    - record date 2 July: Vanguard, Betashares, iShares, abrdn, Milford and others, paid 9 to 23 July; 3 or 6 July: Global X, paid 16 or 17 July. iShares funds whose record dates are 10 to 17 days after other quarters end still use 2 July for June;
    - record date 30 June or 1 July, paid in August or September: BWP Trust (27 August), Charter Hall Long WALE REIT (14 August), Regal Investment Fund (7 September).
  - **A mid-July record date is the new year's:** JPMorgan's JEGA, whose record dates are mid-month, had one of 15 July 2025 and 16 July 2026 for its July distributions, both paid 13 August. An earlier version of these rules took record dates up to 15 July as the June period's, which put the first in the wrong year. 10 July is between the two groups.
  - **Not certain:** JPMorgan's JEPI had a record date of 6 July 2026 for a distribution it calls July's, the same day as Global X's for June. So a year from a record date stays Estimated until the statement or a period end settles it.
- **When Needs data asks for a period end** (decided 21 Dec 2026, `year-in-doubt.ts`): only when no statement would settle the year. The year's annual tax statement gives its payments their FY, so listing them as well asked for the same thing twice. It asks when all of these are true:
  - the payment has no statement, no period end and no record date, and was paid in August or September: listed trusts and some funds pay the June period that late. A record date tells the years apart, and a July payment without one is already put in the year before;
  - the holding isn't plainly new. It is only when its records, payments and cost base changes included, start with a purchase after 10 July, too late for a June-period record date, and no units were transferred in. Anything else is asked about rather than worked out (simplified 21 Dec 2026: following units through transfers, sales and splits went wrong more often than it saved a question);
  - the year before has no statement for that account and holding, and no other payment that asks for one. Otherwise that statement is where the payment is ticked.
  - It also asks about a July payment with neither date, put in the year before, when the holding is plainly new: it was bought too late for the June period, so that year's statement will never come.
- **AMMA components and AMIT adjustments:** the FY on the statement.

### AMIT apportionment across parcels

- **Default:** each fund-year's AMIT excess and shortfall is spread across parcels in proportion to units held, weighted by how many of that year's distribution record dates each parcel was on the register for.
  - A parcel sold during the year therefore takes the share for the record dates it was on the register for, even if no units are held at 30 June.
- **Timing:** the adjustment is made at the end of the fund's income year, or just before a CGT event on the parcel if that is earlier (s 104-107B(4)), so a parcel sold mid-year has its share applied to its cost base before the gain is worked out.
- **No guessing:**
  - **Units steady:** if the units in the account didn't change from the start of the fund year to 15 days after its end (no buy, sale, DRP allotment or transfer; a June-quarter record date can be in early July; splits scale every parcel alike), every record date saw the same units, so spreading by units held at 30 June is exact and Confirmed, with no record dates needed; any entered aren't read.
  - **Units changed:** record dates are required. Until every one of the year's distributions has one, the adjustment and that year's sales of the holding are Needs review (never Estimated), and Needs data lists each payment missing its record date, with Fix opening it.
  - **Asked for from the statement** (decided 20 Dec 2026): the dates are needed as soon as a statement with an excess or a shortfall is entered and units changed, not only once its change is in Wealthfolio (`record-dates.ts`, `unitsChangedInYear`). A statement with neither, or with both (which can't be right), asks for none.
  - **What waits on them:** the payment (`IncomeItem.recordDates`), the statement's cost base change (`StatementResult.costBase`) and that year's sales. Never the payment's income, the statement's figures or any income label, which don't read the dates.
  - **Where they are entered:** beside each payment in the statement editor, all at once, or on the payment. That is every ticked payment, and any other whose own dates, as typed there, put it in the year, since the change is shared by its record date too. A sale waiting on them opens the statement. The ex-date shows there only when units changed just before the record date.
  - **What the statement says about them:** it asks for the dates while any is missing or can't be right, an ex-date it needs included; once all are entered, that they are used to share the change; and when units didn't change, that none are needed.
  - **Required, not blocking:** the statement and the payment can be saved without them, staying Needs review, so nobody is pushed to make a date up. Dates that can't be right do block saving (`distributionDatesProblem`): a record date after the payment, an ex-date after the record date, or either a year or more before the payment (a mistyped year).
  - **Saving from the statement** changes only the dates in the payment's details as stored now (`updateDividend`). If the other date changed since the form opened and the two can't both be right, nothing is stored and the form says so; saving again uses the dates it shows. Details whose payment changed in Wealthfolio keep their old fingerprint, so they stay Needs review until checked on the payment.
  - **Why no fallback:** earlier designs offered units at 30 June as an Estimated fallback, and a Settings choice for it; both are gone, because a parcel sold before 30 June gets nothing that way, so the figure could be wrong rather than rough.
- **As built:** applies to `ADJUSTMENT` activities (`NOTIONAL_DISTRIBUTION`, `RETURN_OF_CAPITAL`) on holdings set up as a trust.
  - **Fund year:** the year of the statement the adjustment was matched to.
    - An adjustment not matched to a statement is taken as the change for the year before when it is dated within six months after that year's end (as drafted or imported adjustments usually are), else for the year it is dated in; either way it is Estimated, with a Needs data item to enter the statement.
  - **Record dates:** from the payments' details (the dividend editor has a record date field for trust payments), for every payment attributed to that year in that account (see "No guessing" when any is missing). Dates read from details whose activity has changed since they were saved make the adjustment Needs review.
  - **Ex-dates:** a parcel is on the register at a record date if it was held at the start of the ex-date: the ex-date entered on the payment (the dividend editor has an optional ex-distribution date for trust payments), else one business day before the record date (ASX T+2 settlement), skipping weekends and ASX trading holidays (New Year's Day, Australia Day, Good Friday, Easter Monday, Anzac Day, the King's Birthday, Christmas Day, Boxing Day). Two distributions sharing an ex-date each count.
  - **When a worked-out ex-date matters:** it can be wrong (a substitute holiday, or an exchange closure no rule knows, such as the National Day of Mourning on 22 September 2022), but only matters when units changed (a trade, transfer or split) in the 7 calendar days before the record date.
    - With none, every candidate day sees the same units and the result is Confirmed.
    - With a change in that window, the worked-out ex-date is an estimate: the adjustment is Estimated, with a Needs data item on that payment to enter the ex-date.
    - Where the ex-date is asked for, the worked-out date is offered with a button to use it, since payment advices often print only the record date. It is never filled in for the user, who is told to check it against the fund's distribution announcement, and it says so when an ASX holiday may fall in between.
  - **Why 7 days:** a judgement, not a rule. The worst calendar cases, a record date on the Tuesday after Easter or near Christmas and Boxing Day with a substitute holiday, put the ex-date 5 calendar days before the record date, and 7 adds a margin for one unforeseen closure; a trade earlier than that is before any possible ex-date.
  - **Weights:** a parcel's weight is the units it held at each record date; the total is the units held in the account at each record date.
    - The totals use the parcels' own figures (an unpaired transfer in counts its opening parcels' units, not the transfer's; a paired one moves parcels, so its own count), so the whole change is always shared out.
    - What is left goes to the parcels still holding weight once the year's last record date has passed (a June-quarter record date can be in July, after the adjustment's own date).
  - **Sales:** a sale takes the sold units' share of each of that year's adjustments into its cost base before the gain is worked out, whatever date the adjustment carries in Wealthfolio, so a sale after the year end but before that date is not flagged.
    - When several years' changes are pending at a sale they are applied in turn, oldest year first.
    - A sale during a statement's year while its AMIT change isn't posted in Wealthfolio is Needs review.
  - **Excess over the cost base (CGT event E10, s 104-107E):** an excess share larger than the cost base at that point is a capital gain, dated at the sale or the end of that fund year if earlier.
    - An excess applied at year end to a parcel still held is likewise a gain at the end of the fund year (s 104-107B(4)), whatever date the adjustment carries in Wealthfolio.
    - Its CGT schedule line names no matching method (no parcels were matched); one made at a sale carries the sale's.
  - **Transfers:** units transferred to the taxpayer's other account keep the weight they earned; units still on their way when the change is applied take their share when they arrive.
    - Units that leave with no matching transfer in take their share with them: it is applied to no parcel, and the adjustment is Needs review with a Needs data item naming the amount (if they left the taxpayer's ownership, the transfer should be a sale).
  - **Spread by units held instead:** a `NOTIONAL_DISTRIBUTION` on a holding not set up as a trust, or a `RETURN_OF_CAPITAL` adjustment on a holding with no type set (it could be an AMIT change), is spread by units held on its date, Estimated, with a Needs data item to set the type. Other returns of capital follow "Returns of capital" below.
- **Effect on the core self-check:** core spreads `NOTIONAL_DISTRIBUTION` and `RETURN_OF_CAPITAL` its own way, so per-parcel figures can differ from core. The check compares totals per holding, which must match; per-parcel differences are expected and not flagged.

### Returns of capital

A cash return of capital (`DIVIDEND` subtype `RETURN_OF_CAPITAL`), or a `RETURN_OF_CAPITAL` adjustment on a company share, is paid to whoever was on the register at its record date (`capital-returns.ts`; ATO class rulings CR 2025/17, CR 2025/92 and CR 2026/20). It is never income.

- **Record date:** saved in the payment's details (a dividend annotation with only its dates), with the payment's fingerprint. Without one it is shared by the units held when it was paid, Estimated, with a Needs data item (`return_record_date_missing`) that takes the date. A parcel's details open the same sheet, so a date can be changed later.
- **Always asked for** (decided 27 Dec 2026), even when units look unchanged: how far back to look can't be known without the date.
- **Ex-date:** worked out from the record date and asked for only when units changed in the 7 days before it, as for AMIT distributions.
- **Units still owned when it is paid:** their cost base is lowered (CGT event G1, s 104-135; E4, s 104-70, for a trust), and any excess over it is a gain. A sale on the payment date is of units still owned.
- **Units bought from the ex-date:** no share.
- **Units sold from the ex-date and before the payment:** the right to be paid is an asset of its own that ends when it is paid (CGT event C2, s 104-25). The sale used the units' whole cost base, so the right has none and their share is all a gain, on the payment date. It is a discount capital gain if the units were bought at least 12 months before the payment (s 115-25(1)). The sale itself is unchanged.
  - **From 1 July 2027:** a right that began after 30 June 2027 is a plain gain by the taxpayer's discount rules. One held on 30 June 2027 (ex-date before 1 July 2027, paid after) is Needs review: its value that day could make it a deferred gain, which isn't worked out.
  - **Pre-CGT units:** a super fund's 12 months count from 1 July 2027, as for a sale. A right held on 30 June 2027 says the gain to then could be disregarded.
  - **Once saved as one dividend with another payment:** the return of capital needs only its own dates; the other payment stays Needs review until it has details of its own.
  - **Changing the date later:** the gain's line on Capital gains opens the same sheet, as there may be no parcel left to open it from.
- **Transfers and splits:** units moved to the taxpayer's other account take their share with them; a split doesn't change a parcel's share. Units held at record dates either side of a split are weighed as they were before it, so all count alike.
  - A split dated between a transfer's two legs, recorded in either account, is applied to the units on their way, when the transfer out found all its units. It is applied only when the transfer in's quantity is what the split gives (to within a unit, for rounding). Each account's own record of splits is read on its own, never added to the other's: a changed quantity must be what one of them gives, and an unchanged one fits only when each of them cancels out. Any other quantity keeps the units as they left, Needs review, with a Needs data item (`transfer_split_mismatch`).

### Franking credits and dividends

The franking credit is the cash franked amount grossed up by the company tax rate t (30%, or 25% for base rate entities):

```latex
\text{franking credit} = \text{franked amount} \times \frac{t}{1 - t}
```

- A statement figure always wins over the calculated one.
- **Confirmed only when it adds up** (decided 25 Dec 2026). Franked plus unfranked must come to the cash plus any tax taken out, and a credit copied from a statement must fit the franked amount; otherwise the payment is Needs review, with an item in Needs data.
  - **A blank amount counts as 0 in that check.** The rest of the payment is still counted as unfranked income, so no total is short, but nobody has said it is unfranked. A franked amount that is the whole payment needs no unfranked 0.
  - **A credit fits** at 30%, or a base rate entity's rate for the time (27.5% to 2019-20, 26% in 2020-21, 25% since; a company's own year can start early or end late, so the dates are taken wider), within 5 cents or 0.1%, whichever is more, as registries round per share (`creditMismatch`; ITAA 1997 s 202-60). What is expected is given at each rate it could be, or only the company's when the user has said it. Payments before 1 July 2002 can have been franked at 34% or 36%, so aren't checked. With both amounts left to the holding's usual franking %, the credit is checked against that. It makes the credit Needs review (11U), not the amounts (11S, 11T).
  - **In the editor,** outlined as on an annual tax statement (see "Amber for blank figures"), box and label: amber for a blank amount while the two are short, red for amounts that don't add up and a credit that doesn't fit. A line beside them says what was expected. None of it blocks Save. With neither amount entered, nothing is outlined.
- Per-asset defaults (franking %, company tax rate) fill in new dividends as Estimated.
- Assessable dividend = unfranked + franked + **eligible** franking credit. A credit denied by the holding period rule (no exemption) or the related payments rule is left out of both assessable income and 11U.
- **Missing values are not zero.** A buy with no price or amount has an unknown cost base, and a sale with no price or amount has unknown proceeds: each raises an item and is Needs review, while an amount entered as 0 is used as 0.
- **Foreign currency income is not converted yet** (purchases and sales are: see "Foreign currency"). Any non-AUD dividend, interest payment, or transfer from or to outside the user's accounts is used as entered, raises a "foreign currency" item and is Needs review, so an unconverted amount never reaches an AUD label as Confirmed. A split or a transfer between the user's own accounts isn't flagged for its currency: a split has only a ratio and a transfer keeps the parcels' cost, so no amount of theirs is used.
- **An amount in the tax field that isn't tax** (`taxFieldMeans: none`, e.g. a fee) is not added to the gross dividend. A franking credit copied from a statement is used even when the franked and unfranked amounts are left to the default %.
- **Amounts typed in the editors** must be blank or a number of zero or more; negative or garbled text blocks Save (and is marked in red in the statement editor) rather than being dropped.
- **The activity's tax field is an amount withheld, not a label.** Users are never asked about "the tax field".
  - On a company dividend with tax taken out, the editor asks in plain words, under **Tax taken out**: "Wealthfolio shows $X taken out of this payment as tax. What was it?" (my TFN wasn't quoted / foreign tax deducted overseas / non-resident withholding / it isn't tax). The answer is stored as `taxFieldMeans`.
  - Unanswered, it is inferred and the payment is Estimated with a "confirm it" item: non-AUD payment → `foreign`; otherwise `tfn` (TAA 1953 Sch 1 s 12-140). The per-asset `taxFieldMeans` default is no longer shown.
  - Trust payments ask nothing: the AMMA's 13R and 13A are the figures.
  - `tfn` on a company dividend: 11V. On a trust distribution: the AMMA's 13R is the figure reported; the tax fields of that fund year's distributions only check it, and a difference is flagged. They are never added on top of the AMMA.
  - `foreign` on a directly held foreign share: the whole dividend, grossed up by the tax (ITAA 1997 s 6-5(4)), goes at 20E and 20M instead of item 11, and the tax at 20O (s 770-10(1); ATO question 20 Parts E, F and H).
    - **Franked part:** only a New Zealand franking company can attach Australian franking (s 220-25). Its dividend goes at 20E and 20M with the rest, and the credit allowed (after the 45-day and related payments rules) at 20F, not 11U (Part G).
    - **Over $1,000 of foreign tax** in the year (statements' 20O plus directly held shares), the offset is capped at a limit worked out from the whole return (s 770-75(2); Part H Step 2).
      - Until the taxpayer answers, 20O is the tax paid, Needs review, with a Needs data item (`foreign_tax_over_limit`).
      - The answer, in Needs data or on the Summary, is "Claim $1,000" (the rest can't be claimed later) or a worked-out limit, saved per taxpayer and year in `Settings.foreignTaxClaim` with the foreign tax it was given for (`taxPaidAud`). 20O is then the answer, never more than the tax paid. It takes the status of the foreign tax it counts: Estimated if that is (a franking default, say), Needs review if that is (a non-AUD payment; see the foreign currency rule), otherwise confirmed.
      - If the year's foreign tax changes after the answer (a corrected payment or statement), the answer no longer applies. It stays saved with the amount it was given for, and applies again if the foreign tax returns to that amount (as saved details do when an activity's fingerprint matches again). While the year is still over $1,000, 20O goes back to Needs review and the item says the answer was for a different amount. Once the foreign tax the add-on knows of is $1,000 or less, it takes no limit to apply (s 770-75(2)(a)): 20O is the tax paid and the old answer is ignored. That is a fallback, not a finding on the return: with foreign tax on other income in the return (next point), the total can still be over $1,000, and the taxpayer works out the limit themselves. Changes elsewhere in the return, which the add-on can't see, are the taxpayer's to recheck.
      - Restore rejects a claim or tax paid below 0, and more than one claim for a taxpayer and year.
      - Only foreign tax the add-on knows of counts towards the $1,000; the item says foreign tax on other income in the return counts too. Non-AUD tax is used as entered (no conversion yet), and the item says so.
    - The label summary, the taxable income report and the income schedule (kind "Foreign dividend (20E, 20M; foreign tax paid counts towards 20O)") agree. The report's column is "Foreign tax paid" per holding (CSV `foreign_tax_paid`); only 20O takes the claim, and over $1,000 the report has a note saying so. Its franking credits include a statement's 20F, which 20E leaves out.
    - TFN withheld recorded on a foreign dividend still goes at 11V, a credit wherever the dividend goes.
    - On a trust distribution the FITO comes from the AMMA only.
  - `non_resident`: a foreign resident withholding credit (13A for trusts). Shown for completeness; v1 taxpayers are residents.
  - `none`: the field holds something else (for example a fee) and is ignored for tax labels.

### Reinvested dividends

Decided 24 Dec 2026. A dividend reinvestment plan (DRP) seldom spends the whole dividend: the shares take most of it, and the rest is carried forward by the registry. Wealthfolio's DRIP entry counts its whole amount as spent on the shares, so the way to keep the leftover is two entries on the same day: the shares (`DIVIDEND`, subtype `DRIP`) and the leftover as a cash `DIVIDEND`. The statement covers both, and the whole dividend is assessable (ITAA 1936 s 44(1)).

- **One payment:** the details are saved once, on either entry, with `pairedWith` naming the other. The amounts are then checked against both together, and the dividend is one row in Income and counts once in every label, report and Needs data item. Parcels still read each activity, so the shares keep their own units and cost base.
- **Never combined unasked:** the payment editor has a tick box when the holding has exactly one other dividend in the account that day and one of the two is reinvested. It starts ticked only for a payment with no saved details, whose other part has none either, and nothing is saved until Save. With more than two that day nothing is offered, as there is no telling which belong together.
- **Saved separately before:** they stay two payments. The items for amounts that don't add up and for missing franking details name the other part and say to combine them.
- **Details on both parts:** combining replaces the other part's details, which the editor says before saving. The new details are stored before the old are removed, so a failed save can't lose both. If the other part's details have changed since they were shown (another device, say), nothing is saved, the holding's type included, until the box is ticked again with the new ones shown. Reopening a combined dividend is not agreement either: details the other part has by then are kept until the box is ticked again.
- **A later change in Wealthfolio:** `pairedWith` carries the other part's fingerprint, so a change to either is Needs review (`annotation_stale`). If the other part is gone, or its day, account, holding, currency or kind no longer fits, the two are counted separately, Needs review. The same goes for details on both parts, or two payments naming the same one (a restored backup): each part counts for one dividend only. A link that can't be used (its payment deleted, moved to another account, or no longer a dividend) takes nothing from another. The part left without details is Needs review until it is saved, and an entry that takes the other part's place has to be ticked again.
- **Tax taken out of both parts:** one answer to "Tax taken out" covers both. If the other part's was saved with a different answer, the editor says so: to keep them separate when both have tax, or to check the answer when only the other part does.
- **When the balance carried forward falls,** the shares cost more than the dividend. That is one DRIP entry with the dividend as its amount and no cash entry; the shares' cost is their number times their price.
- **Company dividends only.** A trust's figures come from its annual tax statement, so its payments are never combined, and a pair saved before the holding's type was changed is ignored.
- **Code:** `src/engine/drp-pairs.ts`; `CombineParts.tsx` in the payment editor.

### Status and source

- No free-text source. A holding has a **share registry** (who sends payment advices: Computershare, MUFG Corporate Markets, Automic, Boardroom, Other) and, for trusts, a **statement issuer** (Vanguard, Betashares, iShares, VanEck, SPDR, Global X, Magellan, Other), both picked from lists in Settings → Holdings.
- A payment's details record **where the figures came from** (`sourceDoc`): payment advice, holding statement, or "no statement yet". The status follows: an estimate is Estimated, a document is Confirmed. An optional document date replaces typed references. The source label is built from these, e.g. "Computershare · Payment advice · 31 Jan 2026".
- An AMMA is saved as Confirmed and downgraded to Needs review by the engine while any check fails.

### AMMA statements

Entered on the **Tax statements** tab: one card per trust holding per account, one row per year, showing payments, cash and whether the statement is entered.

- **The form follows the fund's own statement** (decided 20 Dec 2026; `statement-layouts.ts`). "Issued by" sets the sections, order and wording, so the figures are copied straight down the page. The figures themselves are the same for every fund.
  - **iShares, Betashares and Vanguard** have their own layouts, checked against real 2026 statements. Every other fund gets a **general** one with every box, and the other names funds use for the same line.
  - Betashares' capital gains come from its item 18 table under Part A, which has the totals (discounted gains grossed up), not the 12 lines in Part B.
  - Lines that look as if they belong but have no box get a "Not needed" note, such as "Other non-attributable amounts" and "Return of capital": they are cash that isn't income, which the AMIT cost base net amount is worked out from already.
  - **Changing the fund never loses or hides a figure:** one the new layout has no box for stays under "Other figures entered", and still counts.
  - The fund is saved with the holding, not the statement, and changes no saved figure. Saving a statement writes it only if it was chosen or cleared on that form, so one chosen elsewhere meanwhile is kept.
- **Adding up:** a box takes amounts joined with + ("1.50 + 2.25"), shows the total and saves only that.
- The figures, whatever the layout:
  - Part A's labels, with 20F (Australian franking credits from a New Zealand franking company, from any issuer) and 19K (CFC income) left blank when the statement has no such line
  - then the Part B figures the engine needs (discounted and other-method gains, AMIT gross-up, total foreign income, net exempt income, gross cash, NANE, AMIT excess and shortfall, TFN and non-resident withholding, net cash)
  - then the payments it covers, pre-ticked by estimated year (the July payment belongs to the June period) and excluding payments on another statement.
- Linking a payment gives it the statement's FY, confirmed, so period ends are only needed for payments with no statement.

Checks, each within 5 cents:

- Net cash = gross cash − TFN withheld − non-resident withholding.
How discounted gains are shown is not asked: a gross-up amount means they are printed after the discount (Vanguard), a blank gross-up means they are printed before it. If the user misses a gross-up line, the 18A/18H checks fail.

- 18A = discounted gains after the discount + other method; 18H = discounted gains grossed up + other method.
- AMIT cost base net amount (ITAA 1997 s 104-107B): shortfall − excess = (13U + 13C + 18H + 19K + 20E + NANE) − 13Q − 20O − 20F − gross cash.
  - Net exempt income is not in it: only assessable and non-assessable non-exempt income raise the cost base (s 104-107E(2)).
  - 13C and 20E already include their offsets; 20F, Australian franking credits from a New Zealand franking company, is shown on any statement where the fund received them.
  - Some issuers print 20E with the credit inside (iShares: "Total foreign income"), others without. The total foreign income, the attribution total and this balance each add up only one way, which shows which layout it is (`nz-credit.ts`).
    - A sum that adds up neither way is taken as having a mistyped figure, and the others decide.
    - **Where they disagree** (decided 20 Dec 2026), the layout most of them support. When two disagree, the total foreign income gives way: it is one box, easily 20E typed again, where the others need many boxes to agree. The attribution total comes before the balance.
    - A 20F of a few cents is within the tolerance of both layouts: the nearer one is used, and it is never a disagreement.
    - "Included" is only read when 20E is at least 20F, since 20E can't contain a bigger credit.
  - The credit is never in 20O.
  - Not handled: an NZ supplementary dividend, which reduces the gross-up and offset (s 220-400, 220-405); statement figures are used as printed.
- Net cash = the linked Wealthfolio payments. An annual tax statement names its year but doesn't list its payments, so this is what shows the right ones are ticked, whatever their dates suggested (decided 21 Dec 2026).
  - With payments ticked and no net cash entered, the statement is Needs review (`statement_net_cash_missing`).
  - The editor says how far the ticked payments are from the net cash, and that one may be unticked, not in Wealthfolio yet, or another year's. It never picks the payments that would add up: with one missing, that would be a guess.
- Total foreign income = 20E + 19K (+ 20F when printed apart from 20E).
  - iShares and Betashares print this total, so with an amount at 19K, 20E, 20M, 20O or 20F and the total blank, the statement is Needs review (`statement_foreign_total_missing`; decided 27 Dec 2026). The form says to enter it, and its box is red from then on, as for a figure that fails a check.
  - This follows their latest statements. On an older one with no total line, the total is its Part B foreign income lines added up, as the box's help says. Not Part A's 20E and 20F, where 20E can already include the credit.
  - 19K, 20M or 20O alone counts too, since 20E may be what was missed: the total then doesn't match it. Where there is no foreign income (20O can be foreign tax on a capital gain), the total is 0.
  - Other funds aren't asked: Vanguard's form has no such box, and the rest may not print it. The fund is the one saved with the holding, so choosing it later asks then, for every year's statement.
- Optional: Part B Gross Amount, Attribution column = 13U + 13C + 18H + 19K + 20E + NANE + net exempt income (+ 20F when printed apart from 20E).
- When 20F is entered: 20F is no more than 20E. The credit comes with an NZ dividend, which is in 20E, and is a fraction of it, so this holds however 20E is printed.

**What a passing check confirms.**

- A figure is confirmed by a passing check only if a different value would have made it fail.
- 20F is the case that needs care, because the layout is read from the same sums: with 20F inside 20E, the total foreign income and the attribution total pass whatever 20F is, and only the AMIT balance confirms it
  - with 20F printed apart, the AMIT balance adds it and takes it off again, so only the total foreign income or the attribution total confirms it (Betashares prints only the first). The "20F is no more than 20E" check confirms nothing.
- The total foreign income is never confirmed by a layout read from it alone: that layout is the one that makes it add up. Its pass then clears neither it nor 20E, and it is among the red boxes when the attribution total or the AMIT balance fails. With a 20F of a few cents it adds up in either layout, so there its pass does confirm both.
- Where the other figures support the other layout, only the total foreign income is marked red, and the check says why, such as "Total foreign income looks like it leaves out 20F".

When a check fails, the figures it uses that no passing check confirms are marked in red (if none, all its figures), with the difference; a difference divisible by 9 cents is flagged as likely swapped digits.

- A blank 20F counts as one of those figures only where a left-out NZ franking credit could explain the gap: the AMIT balance's expected figure too high, or the attribution total above the sum, by more than 0 and no more than 20E (the credit comes with an NZ dividend in 20E). Amount fields have browser autofill turned off.

**Checks that could not run.** A check whose figures are blank is skipped, not passed, and listed under "Not checked" with what to enter.

- **What the list names:** only the figures still blank: the gross or net cash
  - the discounted or other method gains behind 18A or 18H
  - the attribution total, if the statement shows one (never asked for when the fund's layout has none)
  - the gross cash, or the AMIT excess or shortfall (0 if neither)
  - and, when 20F is entered but no check confirms it, whatever the check that would confirm it still needs (the AMIT balance's figures when 20E includes 20F, the total foreign income or the attribution total when 20F is printed apart, any of them while that can't be told).
- **Status:** blank is often right, so these are notes, not failures, and they don't make the statement Needs review, with three exceptions: payments ticked with no net cash to check them against (above), foreign income with no total entered where the fund prints one (above), and a 20F that no passing check confirms makes 20E, 20M and 20F Needs review in the year's results, since a wrong 20F changes 20E on the return. (A failing check never counts as confirming 20F.)
- **Heading:** while any check is skipped it reads "The figures that could be checked add up", never "The figures add up".
- **When it shows:** as soon as any figure is entered, in Part A or Part B, even before a check can run, so every amber field has its line. Clicking a line goes to the first field it needs.
- **Saving:** Save needs only one figure, in either part: a statement can be all Part B (a distribution that is entirely a return of capital), and the user decides when it is complete.

**Amber for blank figures.**

- A blank field that a skipped check needs is outlined amber (label too) once the user has moved past it, meaning a field further down the form has a value; fields not reached yet stay plain, so nothing nags while a statement is being typed in. Reopening a saved statement shows them straight away.
- The excess and shortfall are one pair: a value in either, 0 included, satisfies both.
- Amber marks a figure that may be missing, red one that doesn't add up or that the statement can't be without (the total foreign income, above); red wins, and amber never blocks Save.

In the year's results:

- **CFC income (19K)** is shown on the Summary only when it isn't $0, and has its own column in the taxable income report (CSV `cfc_income_19K`), never added to 20E. Every fund's form has its box, since a fund can start to have some.
- **Labels:** 13U, 13C, 13Q, 13R, 13A, 19K, 20E, 20M, 20O and 20F (shown only when non-zero) are summed from the statements. 20E, 20M, 20O and 20F also take directly held foreign shares (see "Franking credits and dividends", `foreign`), and item 20 shows whenever there is a trust or a foreign share.
- **NZ franking credit:** 20E and 20M are always **without** the NZ franking credit, which goes at 20F only (ATO question 20 instructions, Part E: "Don't include any Australian franking credits from a New Zealand franking company … Show these amounts at Part G").
  - A statement whose 20E includes the credit has it taken off 20E and 20M, never below 0 (20M is net of foreign deductions and can be smaller than the credit; then 20M is Needs review, since how much of the credit it carries isn't on the statement).
  - One whose figures can't show either way leaves 20E and 20M Needs review (lines shown only when the taxpayer has trust holdings).
- **Capital gains:** trust capital gains enter the s 102-5 method statement grossed up (discounted gains discountable, other-method not), so the taxpayer's own losses and discount apply to them.
- **Franking credits:** 13Q and 20F count toward the $5,000 small shareholder threshold; the 13Q line takes the franking credit status only when 13Q is not $0.
- **Missing or changed statements:** trust payments in a year with no statement raise one "statement not entered" item per account, holding and year, and keep the trust labels Needs review, once the year has ended. A linked payment edited or deleted in Wealthfolio flags the statement.
- **Statements not issued yet** (decided 20 Dec 2026): a statement covers a whole income year, so it can't exist until the year ends. Up to and including 30 June, a payment with none is Estimated, not Needs review (`IncomeItem.statementNotDue`), and so are the trust labels, gains and reports reading it, since there is nothing to enter. No Needs data item is raised; the Tax statements tab says "Issued after 30 June" with the year, and the reports' notes say why the credits aren't counted. From 1 July it is asked for. Entering one early still works.
- **Cost base change not in Wealthfolio:** while a statement's AMIT excess or shortfall has no matching `RETURN_OF_CAPITAL` / `NOTIONAL_DISTRIBUTION` activity in Wealthfolio (same account and holding, same amount, dated in or after the year), sales of that holding after the year stay Needs review.

**Drafting the cost base change** (permission `activities.create`).

- **When offered:** the Tax statements row and the Needs data item offer "Draft cost base change" while a side is neither posted nor drafted. It is not created on save: the user asks for it.
- **What is created:** after a confirmation listing what will be added, the add-on creates one `ADJUSTMENT` per side: `NOTIONAL_DISTRIBUTION` for the shortfall, `RETURN_OF_CAPITAL` for the excess, for the statement's account and holding, dated the last day of the statement's year, in the currency of its payments, flagged for review when a draft, with a comment naming the statement's year and side, "Added by AU Investor Toolkit" and a reference: "FY 2025/26 AMIT excess. Added by AU Investor Toolkit, ref AUIT-7K3F9Q. Keep this text; notes can go before or after." The new activity's ID is saved with the reference and the statement year.
- **Draft or posted:** DRAFT by default, or POSTED when Settings → Adding to Wealthfolio is "straight in" (`Settings.coreActivityStatus`, for people who don't want a second approval step).
- **Existing drafts:** DRAFT rows are loaded only to spot a draft already made (same matching as posted ones), so the button is not offered twice; the Needs data item then says to approve the draft on Wealthfolio's Activities page, where approving posts it. Drafts never count in any figure.
- **Not yet:** non-AMIT tax-deferred amounts are not drafted.

#### Entries no statement matches

Matching is by exact amount, so a statement corrected after its change was added would leave the old entry counting and offer the new one on top of it (`adjustment-entries.ts`, `amit_adjustment_no_statement`; s 104-107B: one net amount a year).

- **Which entries:** posted or draft `RETURN_OF_CAPITAL` / `NOTIONAL_DISTRIBUTION` adjustments that no statement matches, and either (a) are for a statement's account and holding (one the add-on added: the statement of the year in its comment or saved with its ID, whatever date it now has; one typed in: the year it is dated in, or the six months after. One dated in those months could be either year's: it is the earlier one's while that one's change isn't there yet, else the year it is dated in), or (b) were added by the add-on, in any account. One typed in by hand with no statement still raises only "enter that year's statement".
- **Knowing the add-on's own:** by the saved ID, else the reference in the comment, else the 1.8.0 comment ("Created by Australian Investor Toolkit"). Those found by comment have their ID saved on load, so editing the comment later doesn't lose them. An entry imported again keeps its reference.
- **What happens:** each gets a Needs data item showing it beside what the statement says, with "Open in Wealthfolio" and "It's something else". The statement's cost base, the entry's parcel adjustment (however it is shared, on a holding set as a trust or not) and every sale of the holding from the start of the statement's year are Needs review, a draft left beside a posted change included. Units bought after the year are not left out: a June distribution's ex-date can fall in July. No second change is offered while one is left over. No figure changes and nothing in Wealthfolio is edited.
- **"It's something else":** confirmed first, then remembered with the entry's fingerprint, so it is asked again if the entry changes. A kept one dated July to December stays Estimated, as its year is still a guess. While kept it is never counted as a statement's change, even if the amounts later agree, so the statement's change is offered in full on top of it. A statement showing both an excess and a shortfall still says to correct them.
- **Also covered:** excess corrected to a shortfall or to nothing, two already posted, an unapproved draft, a statement deleted, and one moved to another account.

| # | Situation | What happens |
| --- | --- | --- |
| 1 | New data, new add-on | Nothing: there are no entries |
| 2 | Wealthfolio in use, new add-on | Hand-typed adjustments that don't match a statement just entered are listed; "It's something else" settles the ones that are separate |
| 3, 4 | New account or holding | Follows its account and holding |
| 5 | Entries or payments changed later | An edited or deleted entry is matched afresh; a kept one is asked about again |
| 6 | Updated from 1.7.1 or 1.8.0 | Entries are found by their comment; a corrected statement's old one is now flagged. Saved details are unchanged |
| 7 | Settings changed | Entries in an account in no tax return are left out, as everything in it is |
| 8 | Backup restored | A backup without the records restores; entries are found by comment again, and "something else" answers are asked again |

#### A statement whose payments moved

A statement is saved under an account, so changing a holding's account in Wealthfolio doesn't take it along (`statement-moves.ts`).

- **Flagged** as Needs review, with one `statement_payments_changed` item that says which happened: moved (naming the account), no longer in Wealthfolio, or edited. The statement page says the same and what saving would do.
- **Move statement** is offered when none of its payments are left in its account and either all are, by id, in one other account, or all are gone and exactly one other account's payments for the year add up to its net cash (deleted and entered again). It saves the figures on the form under that account, covering those payments. Save is off meanwhile, as it would drop the links.
- **Refused** when that account already has a statement for the holding and year.
- **Cost base adjustments** still in the old account are listed, and Move waits until they are moved in Wealthfolio (the add-on never edits activities). No new adjustment is offered for the old account.
- **Payment details** (record dates and such) include the account in their fingerprint, so they are Needs review until checked. Ones entered again have new ids, so theirs are entered again.

Order of use:

| Situation | Before | During | After |
| --- | --- | --- | --- |
| Holding moved to another account (old data, updated add-on, or restored backup) | Statement Needs review; the new account's row says where it is saved | Open, check the payments, move | Statement under the new account; payment details to check |
| Deleted and imported again | Same, matched by net cash | Same | Same |
| Only some payments moved | Needs review, says how many | Saving says what it removes | Covers what is left |
| Another taxpayer's account | Same | Warns that the figures move tax return | Counts in that return |

- **Not moved:** payments deleted and entered again aren't looked for elsewhere while its own account has payments for the holding and year on no statement (they are there to tick). No move is offered when a payment it covers is no longer a distribution, is in an account left out of tax (it is there, not deleted), or is now under another holding, which is said as that rather than as another account.
- **Opening the account the payments are now in** shows the saved statement, from every screen (`statementToOpen`), and that account's "statement not entered" item says where it is saved, so it isn't entered twice.
- **An issuer chosen on the form** is saved by a move too.
- **A move that fails part way** removes the new copy while the old one is still whole, so it can be tried again. A statement changed since the form was filled is never moved over, however often Move is pressed. The undoing removes only the copy that move wrote, so one edited elsewhere in the meantime stays; a form opened before the statement was saved asks to be reopened. A statement saved under an account in no tax return is left out with the account, so it isn't looked up for another account.

### 45-day holding period rule

- For each dividend, check that the units were held at risk for at least 45 days in the window from the day after purchase to 45 days after the ex-dividend date. For preference shares the requirement is 90 days and the window ends 90 days after the ex-dividend date. The purchase and sale days are excluded in both cases.
- Shares sold are matched last-in, first-out for this test, across all the taxpayer's substantially identical shares (not just the account the sale came from), as the ATO requires.
- If the taxpayer is an individual and their total franking credits for the year are $5,000 or less, the small shareholder exemption applies and failures are only shown as information (former ITAA 1936 s 160APHT(1): the taxpayer "is an individual" and the total "does not exceed $5000"). Super funds, companies and trusts don't get it.
  - A credit relying on the exemption is only as sure as the year's total: Estimated while a statement or dividend with a credit isn't Confirmed, or a fund has no statement. Its note says which it is, naming the holdings that need checking.
  - A statement in review only for its total foreign income doesn't count as unsure (decided 28 Dec 2026): that total is no part of 13Q. With a 20F it does count, as the total can be what shows where that credit is, and so does a total too high by what a 20F left out could explain (`statementCreditsStatus`).
  - The payment editor shows the status the payment's row will have, worked out by the same calculation from what is typed (`previewPayment`), with a line saying why when the credit is Estimated (Needs review opens its own reasons). The year's related payments question can be answered from there: it says whose it is and that it is saved at once, as Cancel doesn't undo it.
- Needs the ex-dividend date; if Wealthfolio does not hold it, it is a field on the dividend annotation.
- **Related payments rule.** The small shareholder exemption waives only the holding period test, not the related payments rule (former ITAA 1936 Part IIIAA Div 1A, applied by ITAA 1997 s 207-145).
  - **The rule:** a taxpayer who makes, or is under an obligation to make, a related payment for a dividend (for example passing on its value under a derivative or securities lending arrangement) must pass the holding period test over the secondary qualification period (45 days either side of the ex-dividend date, 90 for preference shares) whatever their total credits.
  - **Where the answer comes from:** each franked dividend takes its related-payment status from the dividend annotation, or else from the taxpayer's yearly answer ("No related payments were made in FY …").
    - It is a fact about the year's return, not a setting, so it is asked where the franking credits are: in place on its Needs data item, and on the year's Summary card whenever the year has franking credits (stored with the settings, `relatedPaymentsDeclaration`).
  - **Made:** the holding period test applies with no small shareholder exemption, and a failure excludes the credit from assessable income and 11U.
  - **Unknown** (no annotation and no declaration): the credit stays Needs review.
  - **Not sure:** a payment marked "Not sure" stays Needs review whatever the year's answer, with its own Needs data item to change it on the payment.
- **Source.**
  - ITAA 1997 s 207-145(1)(a) refers to "Division 1A of former Part IIIAA" of ITAA 1936, which is no longer printed in the ITAA 1936 compilations (checked: compilations of 1 April and 1 October 2026).
  - The rules here follow the ATO's statement of them in *You and your shares 2026* ("Holding period rule", "Related payments rule", Examples 6 and 7) and ATO "Franking credit trading" ("Qualified person test"), which are the golden tests.
- **As built:**
  - **Whose units:** the test sees only the dividend taxpayer's own accounts, so units transferred to another taxpayer's account are no longer held.
  - **One pool:** all the taxpayer's units of the holding are one pool for qualification: every unit held at the start of the ex-dividend date (in any account, or on its way between accounts) is tested; a sale from any account takes the most recently acquired units; and the share of units that pass applies to the dividend.
  - **Accounts:** kept only to apply splits and transfers to the right units.
    - When a sale takes another account's newer units, the same number of the seller's units take that account's label, so every account still holds its real count.
    - A sale in the account units arrive in on the same day comes after the arrival, as in the parcels, so it can take them.
    - A transfer in that arrives with a different count from the transfer out scales the units (a split on the way), but only when the out leg found all its units.
  - **Purchase dates:** units transferred in with no purchase history are dated at the transfer, standing in for an earlier purchase, so a result that relies on them is Needs review until opening parcels are entered.
    - That includes a sale taking them, since with the real date it could have taken other units.
    - Once no units at all are left before the ex-date, earlier sales can't change which units are held on it, so they no longer count.
    - Opening parcels that don't add up to their transfer make the result Needs review, as the parcels are.
    - A pass relying on an estimated opening parcel date is Estimated.
  - **Counting days:** each unit's qualifying days are counted from the day after acquisition (the later of that and 45 days before the ex-date with a related payment) to the day before disposal, capped at 45 days after the ex-date.
    - Because counting starts at acquisition, shares held long enough before the ex-date pass whatever happens after: the rule is met once per purchase.
    - Units still held whose 45 days haven't run yet pass, Estimated, until they have.
  - **Result:** the credit on units that fail is left out of 11U (the franked amount stays in 11T; Example 6), and a part pass allows the credit on the passing units only (Example 7). The Income tab's Credit allowed column shows what goes in 11U, with the statement's credit under it when they differ.
  - **Missing data:** a missing ex-dividend date where the test applies is Needs review with a Needs data item; no units held on the ex-date is Needs review; a payment with no holding in Wealthfolio can't be tested and says so.
  - **Not modelled:** preference shares (90 days) and days of materially diminished risk (hedges, options); shares are taken as ordinary shares held at risk. For trust franking credits (13Q, 20F) see the next point.
  - **Trust credits the rule applies to** (over the threshold, or a taxpayer that isn't an individual): for a widely held trust the rule applies to the units in the trust, which the add-on doesn't test, so it asks what the taxpayer claims (`trust-credits.ts`, `trustCreditClaims` in Settings). It is asked in Needs data and on the Summary: all of them, or an amount for each statement's 13Q and 20F.
    - 13Q and 20F take what is claimed. 13C stays as printed: a credit not allowed is still in income, and the same amount can be deducted (s 207-150(1)(g), (3)). 20F is not in the 20E shown, so nothing is deducted for it. The taxable income report says how much; the add-on doesn't place the deduction on the return.
    - The answer is kept with the credits it was given for. If one changes, it is asked again. It doesn't apply in a year the small shareholder exemption does.
- **Threshold boundary.** Settled: exactly $5,000.00 qualifies.
  - Former ITAA 1936 s 160APHT(1)(b) says the total of the franking rebates "does not exceed $5000" (ITAA 1936 compilation of 1 July 2006, which still prints Division 1A).
  - A credit relying on the exemption is only as certain as the credit amounts in that total: while a statement with 13Q or 20F is in review, or a dividend's credit is estimated, the credit is Estimated (a statement in review with no franking credits doesn't count).
- A franking credit is reported as confirmed at 11U only when its related-payment status is "none" and it passes the holding period test or the small shareholder exemption applies, or when the status is "made" and it passes the test. A credit with a missing ex-dividend date, when the exemption does not apply, stays Needs review.

### Industry super Member Direct accounts

- Investments in a Member Direct option are owned by the super fund, which is the taxpayer. Nothing from them goes on the member's myTax return, so these accounts are left out of the label summary.
- Each such account is its own taxpayer of type `super_member_direct`, using complying super fund rules: 15% on income, a 33⅓% CGT discount (10% effective on gains held over 12 months), 0% in retirement phase, franking credits offset against the fund's tax, and no 2027 indexation or minimum tax.
- Purpose: estimate the tax the fund deducts and reconcile it with the fund's transaction statements. *Open:* confirm from the fund's PDS how it applies tax and credits franking within Member Direct.

### Foreign currency

Purchases and sales in a foreign currency are converted to AUD once (`foreign-currency.ts`, `convertTrades`), before anything is calculated, so parcels, capital gains and every report use the same amounts. The activities in Wealthfolio are never changed.

- **Law:** an amount relevant to a capital gain is translated at the exchange rate applicable at the time of the transaction or event (s 960-50(6) item 5), and each amount is translated before the gain is worked out (s 960-50(4)). The time is the trade date (s 109-5(2)). So the price, the amount and the brokerage of a trade are each converted at its trade date's rate.
- **Rate used:** the rate saved on the trade (`fxRate`) when its account is in AUD, since Wealthfolio's `fxRate` converts to the account's currency. Otherwise Wealthfolio's daily rate for the trade date, or the last one up to 7 days before it; never a later one.
- **Currencies:** any that Wealthfolio has a direct AUD rate for, either way round; not through a third currency. With both ways round, the direct rate is used on a day that has both. Pence, cents and similar quote units (GBp, GBX, ZAc, ILA, USX, KWF) count as parts of their currency, in any letter case as in Wealthfolio (except that GBP is pounds), and a rate saved on such a trade is for the whole unit (the pound), as Wealthfolio applies it. AUD matches in any letter case too, for trades, income, prices and accounts.

| Rate | Status |
| --- | --- |
| Saved on the trade, within 5% of Wealthfolio's rate for the day | Confirmed |
| Saved on the trade, more than 5% away (mistyped or upside down) | Needs review (`fx_rate_check`) |
| Saved on the trade, with no Wealthfolio rate to compare | Estimated |
| Wealthfolio's daily rate | Estimated |
| None | Needs review (`non_aud_currency`), amounts as entered |
| Any, for a trade before 1 July 2003 (s 960-50 applies from then: s 960-55(1), s 775-155) | Needs review (`fx_rate_check`) |

- **Record of the rate:** the rate and where it came from are shown on the parcel and the sale, and are in the notes of the CGT schedule and cost base register CSVs. The ATO doesn't prescribe a source, but the rate and its source need to be kept.
- **Reading the rates:** `exchangeRates.getAll` gives the pairs, and each pair's id is also the id of its price history (`quotes.getHistory`). A rate's day is its London day: Yahoo stamps each rate at midnight there, which is 23:00 UTC the day before in British summer time. Of two rates for one day, the one the user entered in Wealthfolio is used, otherwise the later one. `getRatesForDates` is not used: it falls back to the nearest rate of any age, or a later one, without saying so. If the rates can't be read, the add-on still loads and the trades stay as entered.
- **Prices** (`prices.ts`, `convertPrices`): the Performance and Unrealised CGT reports and the chart convert each foreign close at the rate for its own day, or the last one up to 7 days before it. An AUD close is used over a converted one on the same day. A converted value is never better than Estimated, and the report's notes name the rate. A price with no rate isn't used, so the holding is Needs review.
  - The 30 June 2027 values saved in Parcels are filled in from AUD closes only; for another holding the user enters the value.
- **Not converted yet:** dividends, interest and transfers from or to outside the user's accounts in a foreign currency (Needs review, see "Missing values" and income rules above).
- **Not worked out:** gains and losses on foreign currency itself (Division 775): holding and spending foreign cash (s 775-40), and the change in the rate between a trade and its payment, which can adjust the cost base or be its own CGT event (s 775-70, s 775-75).
