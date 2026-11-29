# Australian Tax Tracker for Wealthfolio

A [Wealthfolio](https://wealthfolio.app) add-on that turns the transactions already in Wealthfolio into Australian tax records: CGT parcels and gains, franking credits, ETF and managed fund annual tax statements (AMMA), and myTax label totals for each financial year (1 July - 30 June).

> **Not tax advice.** This is a calculation aid that gives general information only. Every figure is marked Confirmed, Estimated or Needs review. Check every figure against your statements, and get advice from a registered tax agent, before you lodge.

## Install

You need Wealthfolio 3.13 or later (desktop app or self-hosted).

1. Download the latest `au-tax-tracker-wealthfolio-<version>.zip` from [Releases](https://github.com/bubbletroubles/wealthfolio-au-tax-tracker/releases). Don't unzip it.
2. In Wealthfolio, open **Settings → Add-ons** and choose **Install from file**.
3. Pick the zip. Wealthfolio shows the permissions the add-on asks for. Approve them:
   - **Accounts** and **Activities (read)**: to work out your tax figures from your transactions
   - **Activities (create)**: to add the cost base change from an annual tax statement, only when you confirm it
   - **Settings**: to read your timezone, so dates fall on the right day
   - **Files**: to save a backup of your tax details
   - **Events**: to recalculate when your portfolio changes
4. **AU Tax** appears in the sidebar. Open it, read and accept the disclaimer, and you'll see your figures.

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

Download the newer zip from [Releases](https://github.com/bubbletroubles/wealthfolio-au-tax-tracker/releases) and install it the same way (**Settings → Add-ons → Install from file**). It replaces the old version and keeps what you entered. Don't uninstall first: that deletes your saved details.

## What it does

- **Capital gains:** parcels rebuilt from your activities and matched first-in, first-out within each account; splits, dividend reinvestment, transfers between accounts; carried-forward losses; the 50% discount
- **Dividends:** franking credits, with the small shareholder exemption; tax withheld, asked in plain words
- **ETFs and managed funds:** annual tax statement entry with line-by-line checks, items 13, 18 and 20, and the AMIT cost base change
- **Taxpayers:** one tax return per person, with filters by account and holding
- **Label summary** per taxpayer and year: 10L, 10M, 11S, 11T, 11U, 11V, 13U, 13C, 13Q, 13R, 13A, 18H, 18A, 18V, 20E, 20M, 20O

**Not yet:** the CGT rules that start on 1 July 2027 (those sales stay Needs review), the 45-day holding period test, exports, foreign currency conversion, splitting joint accounts, and the special tax rates for minors.

## Contributing

See [docs/development.md](docs/development.md) to build and run the add-on, and [docs/releasing.md](docs/releasing.md) to publish a version. The full design is in [docs/design-spec.md](docs/design-spec.md).

## Licence

MIT. Provided as is, without warranty of any kind.
