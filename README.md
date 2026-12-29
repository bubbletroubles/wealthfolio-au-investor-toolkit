# Australian Investor Toolkit for Wealthfolio

**Know your cost bases, capital gains and franking credits without keeping a spreadsheet.** This free add-on for [Wealthfolio](https://wealthfolio.app) works from the transactions you already have, for Australians who own shares, ETFs and managed funds. It shows how your investments have performed, and at tax time totals each financial year (1 July - 30 June) by myTax label.

[**Download the latest version**](https://github.com/bubbletroubles/wealthfolio-au-investor-toolkit/releases/latest) · [Install it in 3 steps](#install-it-in-3-steps) · [Something not right? Tell me](https://github.com/bubbletroubles/wealthfolio-au-investor-toolkit/issues/new/choose)

![The Performance report: total return over the past year, with capital gain, dividends and tax credits](docs/images/performance.png)

*The Performance report: capital gain, dividends and franking credits for each holding, charted as return or portfolio value. Every picture here uses made-up data.*

> **Not tax or financial advice.** This is a calculation aid that gives general information only. Every figure is marked Confirmed, Estimated or Needs review. If you use it for your tax return, check every figure against your statements, and with a registered tax agent, before you lodge.

## What you get

### Every parcel and its cost base

Built from your transactions, including splits, dividend reinvestment and transfers between accounts. For holdings you moved in without their purchase history, add opening parcels.

![The parcels list, with units, cost base and status for each](docs/images/parcels.png)

### Capital gains, worked out for you

Sales are matched first in, first out, or by the method you choose: last in, first out, maximise gain, minimise gain, minimise CGT, or your own pick of parcels. A holding can have its own method. The 50% discount and carried-forward losses are covered. Lock the years you've lodged and you're told if anything changes them.

It's also ready for the **new CGT rules from 1 July 2027** A sale after that date is split into the gain up to 30 June 2027 and the gain after it (see [what isn't covered yet](#what-it-doesnt-cover-yet)).

![Capital gains for a financial year, one row per sale](docs/images/capital-gains.png)

### Dividends and franking credits

With the 45-day holding period rule and the small shareholder exemption. Foreign currency purchases and sales are converted to Australian dollars, showing the rate used.

![Dividend payments with franked amounts and credits](docs/images/dividends.png)

### ETF and managed fund tax statements

Type in your annual tax statement (AMMA). The forms follow the iShares, Betashares and Vanguard layouts, with a general one for other funds. Your entries are checked against the payments you received, and the statement's cost base change can be applied for you.

![Annual tax statements for two ETFs, each with a button to draft its cost base change](docs/images/tax-statements.png)

### Your tax return figures, by myTax label

A summary for each person and year, by label or by holding, plus CSV files for your tax agent. There are also reports for taxable income, sold securities and unrealised CGT.

![The yearly summary, listing amounts by myTax label](docs/images/yearly-summary.png)

### It tells you what's missing

No guessing what to do next. **Needs data** lists what the add-on still needs from you, and selecting **Needs review** on a figure shows why.

![The Needs data list](docs/images/needs-data.png)

## Install it in 3 steps

You need Wealthfolio 3.13 or later (desktop app or self-hosted).

**1. Download** `au-investor-toolkit-wealthfolio-<version>.zip` from the [latest release](https://github.com/bubbletroubles/wealthfolio-au-investor-toolkit/releases/latest). Don't unzip it.

**2. In Wealthfolio**, open **Settings → Add-ons**, choose **Install from file** and pick the zip.

![Wealthfolio's Add-ons settings, with the Install from file button](docs/images/install-from-file.png)

**3. Approve** the permissions. **AU Investor** then appears in the sidebar, or in its **Add-ons** menu, where you can pin it. Open it, then read and accept the notice.

<details>
<summary>What each permission is for</summary>

- **Accounts:** to match your accounts to the person whose tax return they belong to
- **Activities:** to read your transactions, and to add the cost base change from an annual tax statement after you confirm it
- **Settings:** to read your timezone, so dates fall on the right day
- **Files:** to save a backup of what you've entered, and CSV reports
- **Quotes:** to read price history for the reports and for 30 June 2027 values, and exchange rate history
- **Exchange rates:** to convert purchases, sales and prices in a foreign currency to Australian dollars
- **Events:** to recalculate when your portfolio changes

![The permissions Wealthfolio asks you to approve](docs/images/permissions.png)

</details>

## Your first 10 minutes

The add-on first asks whose tax return each account belongs to. If they're all yours, one click does it. Then:

1. **Say what each holding is.** In **Settings → Holdings**, choose company share, ETF or AMIT trust, or managed fund. Payments stay Needs review until you do.
2. **Sharing Wealthfolio with someone?** Add a taxpayer for each person in **Settings → Taxpayers**, and assign their accounts in **Accounts**. You can leave an account out altogether.
3. **Carrying forward a capital loss** from your last return? Enter it in **Settings → Carried-forward capital losses**.
4. **Check Needs data** (top right) and work through what's there.
5. **Export a backup** in **Settings → Backup and restore**.

After that, open **Reports**.

**Each July or August**, enter the tax statement for each ETF or managed fund under **Income → Tax statements**.

**Once you've lodged**, check that year's sales show the method and parcels you reported (record past methods in **Settings → Matching**, or choose the parcels for a sale), then lock them in **Settings → Locking past sales**.

## Your data stays yours

- **Where it's kept:** everything you enter is saved in Wealthfolio's own database. It is included in Wealthfolio's backups, and in its device sync if you turn that on. The add-on doesn't connect to the internet itself.
- **Your transactions:** the add-on never edits or deletes them. The only thing it adds is the cost base change from an annual tax statement, after you confirm it. It's added as a draft for you to approve on Wealthfolio's Activities page, or posted immediately if you choose that in **Settings → Adding to Wealthfolio**.
- **Uninstalling deletes what you entered in the add-on.** Export a backup first (**Settings → Backup and restore**), and restore it after reinstalling. The backup contains your financial details, so keep it somewhere private.

## Updating

Download the zip from the [latest release](https://github.com/bubbletroubles/wealthfolio-au-investor-toolkit/releases/latest) and install it the same way (**Settings → Add-ons → Install from file**). It replaces the old version and keeps what you entered. Don't uninstall first: that deletes your saved details.

## What it doesn’t cover yet

**The CGT rules from 1 July 2027:** inflation figures (CPI) are added in each update once they're published, so a sale that needs indexing is Estimated until the add-on has the CPI for its quarter (a sale in the September 2027 quarter needs none). Update the add-on before you lodge. 18H and 18A are Estimated for 2027-28 until the ATO publishes that year's return. Planned: the 30% minimum tax on capital gains, and the new capital gain categories on ETF and managed fund statements (until then their capital gains from 2027-28 stay Needs review).

Also not covered:

- foreign and temporary tax residents, and anyone who became or stopped being an Australian tax resident while holding the investments: different capital gains rules apply, so don't rely on the figures
- returns for SMSFs, companies, trusts and super funds (only individuals are calculated)
- splitting joint accounts between their owners
- the special tax rates for children under 18
- converting dividends and interest paid in a foreign currency
- gains and losses on foreign cash itself, including a rate change between a trade and its payment
- cost base changes from funds that aren't AMITs (tax-deferred amounts and returns of capital): add these in Wealthfolio yourself, as a return of capital
- the 45-day rule for ETF and managed fund franking credits once your franking credits for the year are over $5,000 (you say which credits you can claim)

## Help, ideas and a small favour

**Something not look right, or missing a feature you'd like?** [Raise an issue](https://github.com/bubbletroubles/wealthfolio-au-investor-toolkit/issues/new/choose). I'd love to hear from you. Please leave out your financial details, including in screenshots.

**Find it useful? Please ⭐ the repo** (top of this page). It helps other investors find it, and it improves the free code review this project relies on.

To build or change the add-on, see [docs/development.md](docs/development.md).

## Licence

MIT. Provided as is, without warranty of any kind.
