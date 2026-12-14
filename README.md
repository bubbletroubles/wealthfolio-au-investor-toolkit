# Australian Investor Toolkit for Wealthfolio

A [Wealthfolio](https://wealthfolio.app) add-on: a toolkit for Australian investors in shares, ETFs and managed funds, built on the transactions already in Wealthfolio. It keeps your CGT parcels and cost bases, works out capital gains, dividends and franking credits, checks ETF and managed fund annual tax statements (AMMA), and totals the myTax labels for each financial year (1 July - 30 June).

> **Not tax advice.** This is a calculation aid that gives general information only. Every figure is marked Confirmed, Estimated or Needs review. Check every figure against your statements, and get advice from a registered tax agent, before you lodge.

## Install

You need Wealthfolio 3.13 or later (desktop app or self-hosted).

1. Download the latest `au-investor-toolkit-wealthfolio-<version>.zip` from [Releases](https://github.com/bubbletroubles/wealthfolio-au-investor-toolkit/releases). Don't unzip it.
2. In Wealthfolio, open **Settings → Add-ons** and choose **Install from file**.
3. Pick the zip. Wealthfolio shows the permissions the add-on asks for. Approve them:
   - **Accounts** and **Activities (read)**: to work out your tax figures from your transactions
   - **Activities (create)**: to add the cost base change from an annual tax statement, only when you confirm it
   - **Settings**: to read your timezone, so dates fall on the right day
   - **Files**: to save a backup of what you've entered, and CSV reports
   - **Quotes**: to read price history for the reports and 30 June 2027 values (which the CGT rules from 1 July 2027 use), and exchange rate history
   - **Exchange rates**: to convert purchases, sales and prices in a foreign currency to Australian dollars
   - **Events**: to recalculate when your portfolio changes
4. **AU Investor** appears in the sidebar. Open it, read and accept the disclaimer, and you'll see your figures.

## First steps

The add-on starts with every account included, under one taxpayer. Then:

1. **Settings → Holdings:** set each holding's type (company share, or ETF / managed fund). Payments stay Needs review until this is done.
2. **Settings → Taxpayers and Accounts:** if more than one person's accounts are in this Wealthfolio profile (a child, a partner), add a taxpayer for each and assign their accounts. You can also leave an account out of every figure.
3. **Tax statements:** for each ETF or managed fund, enter its annual tax statement (AMMA) when it arrives in July or August.
4. **Settings → Carried-forward capital losses:** enter any loss carried into a year from your last lodged return.
5. **Settings → Backup:** export a backup.

## Your data

Everything you enter is saved in Wealthfolio's own database. It syncs with Wealthfolio's device sync and is included in Wealthfolio backups. The add-on never edits or deletes your activities; the only thing it adds is a cost base change from an annual tax statement, after you confirm it.

**Uninstalling the add-on deletes what you entered in it.** Export a backup first (Settings → Backup); you can restore it after reinstalling.

## Update

Download the newer zip from [Releases](https://github.com/bubbletroubles/wealthfolio-au-investor-toolkit/releases) and install it the same way (**Settings → Add-ons → Install from file**). It replaces the old version and keeps what you entered. Don't uninstall first: that deletes your saved details.

## What it does

- **Capital gains:** parcels rebuilt from your activities and matched first-in, first-out within each account; splits, dividend reinvestment, transfers between accounts; carried-forward losses; the 50% discount
- **Dividends:** franking credits, with the small shareholder exemption and the 45-day holding period rule (it needs the ex-dividend date from the payment advice); tax withheld, asked in plain words
- **Foreign currency trades:** purchases and sales converted to Australian dollars at the rate on the trade, or Wealthfolio's rate for that day, with the rate and its source shown; holdings priced in a foreign currency valued in Australian dollars in the reports
- **Transfers in with no history:** opening parcels with their purchase date and cost base
- **ETFs and managed funds:** annual tax statement entry with line-by-line checks, items 13, 18 and 20, and the AMIT cost base change, spread across your parcels by the units held at each record date
- **Taxpayers:** one tax return per person, with filters by account and holding
- **Label summary** per taxpayer and year: 10L, 10M, 11S, 11T, 11U, 11V, 13U, 13C, 13Q, 13R, 13A, 18H, 18A, 18V, 20E, 20M, 20O
- **AU Reports**, its own page in Wealthfolio's sidebar for reports only (you enter details in AU Investor), with CSV files for your tax agent: label summary, CGT schedule, income schedule and cost base register, marked DRAFT while any figure isn't Confirmed
- **Portfolio reports**, on screen and as CSV: performance (capital gain, dividends and franking credits per holding, with a chart of the return or value over time, from the past month to since first purchase), taxable income, sold securities and unrealised CGT
- **30 June 2027 values:** from 1 July 2027, record each holding's 30 June 2027 closing price (filled in from Wealthfolio's prices), ready for the new CGT rules

**Not yet:** applying the CGT rules that start on 1 July 2027 (those sales stay Needs review), the 45-day rule for ETF and managed fund franking credits over $5,000 (these stay Needs review), dividends and interest in a foreign currency, gains and losses on foreign cash itself (including a rate change between a trade and its payment), splitting joint accounts, and the special tax rates for minors.

## Contributing

See [docs/development.md](docs/development.md) to build and run the add-on, and [docs/releasing.md](docs/releasing.md) to publish a version. The full design is in [docs/design-spec.md](docs/design-spec.md).

## Licence

MIT. Provided as is, without warranty of any kind.
