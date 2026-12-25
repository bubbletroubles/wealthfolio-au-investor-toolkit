# Design spec: Overview and requirements

Part of the [design spec](../design-spec.md).

## Overview

Australian Investor Toolkit is a Wealthfolio add-on for Australian investors. Built so far, it turns the transactions already in Wealthfolio into Australian tax records: CGT parcels and gains, franking credits, trust distribution components, and figures by tax return label for each financial year (1 Jul - 30 Jun).

Planned beyond tax (not built; each to be specified here before it is built):

- franking yield;
- more reports (the order parcels were sold in, a CGT report);
- CGT analysis and what-if scenarios (building on "Parcel management", which is built, with the parcel holdings view);
- calculators;
- super tracking.

The name changed from Australian Tax Tracker to reflect that scope (December 2026, after 0.1.0, the only release under the old name).

**Principles**

- **Wealthfolio core is the only source of transactions.** The add-on reads activities and keeps its own tax annotations alongside. It never edits or deletes activities; the only thing it writes to core is adjustment activities from an AMMA entry, after the user confirms them: as drafts the user approves, or posted immediately if they choose that in Settings.
- **Derived, not stored.** Parcels, gains and income totals are recalculated from activities plus annotations every time. Only user inputs are persisted.
- **Every figure shows where it came from.** Each number is Confirmed (from a statement), Estimated (from a default) or Needs review.
- **A guide, not advice.** Results are estimates to check with source statements and a registered tax agent.

**In scope (v1):** individual taxpayers and industry super funds' member-direct investment options, ASX shares and ETFs, dividends with franking, AMIT trust distributions, CGT with the 50% discount, capital losses, splits, DRP, transfers between accounts, AUD base currency, and the 1 July 2027 CGT changes (two rule sets, 30 June 2027 values).

**Later:** SMSFs, company rates, joint ownership, foreign income in AUD, demergers and rollovers, tax-loss planning.
- **Every fix and edge case has a test** (decided 26 Dec 2026): what a code review finds, and each edge case found along the way, gets a test in the same change (Testing, "Findings and edge cases").

**Non-goals:** lodging with the ATO, financial advice, replacing a tax agent, being a second ledger.

## Functional requirements

For each taxpayer and financial year, the add-on must give an accountant figures they can lodge from, each traceable to a transaction or a source document.

| # | Requirement | Why it matters for the return | Covered by |
| --- | --- | --- | --- |
| 1 | Every parcel's acquisition: contract (trade) date, units, price, brokerage and other incidental costs | Cost base and the 12-month test use the contract date, not settlement | CGT parcels |
| 2 | Cost base **and reduced cost base** per parcel, with every dated adjustment (AMIT shortfall and excess, tax-deferred amounts, returns of capital) | Gains use the cost base; losses use the reduced cost base | Tax engine; AMIT apportionment |
| 3 | A CGT schedule line per disposal: dates, units, proceeds net of costs, cost base or reduced cost base, method (discount, indexation, other), gain or loss | Supports 18H and 18A and any CGT schedule | Reports |
| 4 | Capital losses applied in statutory order, and the carried-forward balance | 18V; loss order changes how much discount applies | Gain calculation |
| 5 | Each dividend's franked and unfranked amounts, franking credit and TFN amount withheld | 11S, 11T, 11U, 11V | Dividend annotations |
| 6 | The 45-day holding period result for each franked dividend, with the small shareholder exemption | Franking credits can be denied | 45-day rule |
| 7 | Every AMMA statement component, attributed to the year of entitlement (record date), with fund-specific conventions handled (discounted gains reported grossed up; 20E including NZ franking credits) | Items 13, 18 and 20; cost base adjustments | Distribution annotations; FY attribution |
| 8 | Each AMMA statement reconciled to the cash actually received | Catches transcription errors before lodgement | AMMA cash reconciliation |
| 9 | Foreign income, foreign income tax offsets and NZ franking credits | 20E, 20M, 20O, 20F | Distribution annotations |
| 10 | Corporate actions: splits, consolidations, DRP allotments, returns of capital, CGT event G3 liquidator declarations, class rulings | They change units or cost base, or create CGT events | CGT parcels; source notes |
| 11 | Investment-related deductions identified (interest on investment borrowings, other dividend deductions) | D7, D8 | Label summary |
| 12 | A source document and a status (confirmed, estimated, needs review) for every figure | Audit trail and accountant review | Annotation data model |
| 13 | Separate figures per taxpayer, with ownership shares for joint holdings | Each person lodges their own return | Settings |
| 14 | From 30 June 2027: each parcel's 30 June 2027 market value, each gain split into deferred and post-2027 parts, and the CPI factors used | The new rules produce two gains per asset | CGT changes from 1 July 2027 |
| 15 | Year exports: label summary, CGT schedule, income schedule, cost base register | Hand-off to the accountant | Reports and exports |

**Rules adopted**

- **FY by distribution period for trust distributions.** A distribution belongs to the financial year in which its distribution period ends: a June-quarter ETF distribution (period ending 30 June 2026) belongs to FY 2025/26 even though its record date and payment fall in July.
- **AMIT adjustments are spread across parcels weighted by the record dates each parcel was held for.** Record dates are required whenever units changed during the year; when they didn't, units held at 30 June give the same split, so none are needed.
- **The AMMA reconciliation** subtracts 20F when the fund's 20E already includes the NZ franking credit, and halves a discounted gain the fund reports grossed up.
- **AMIT excess and shortfall are held separately**, never netted.
- **Every figure cites its source document** (payment advice, AMMA statement, class ruling, liquidator's declaration).
