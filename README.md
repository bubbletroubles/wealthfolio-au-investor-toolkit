# Australian Investor Toolkit for Wealthfolio

A [Wealthfolio](https://wealthfolio.app) add-on for Australian investors in shares, ETFs and managed funds. It uses the transactions you already have in Wealthfolio to track your parcels and cost bases, capital gains, dividends and franking credits, and to report on how your investments have performed. It can also total the figures by myTax label for each financial year (1 July - 30 June), if you want to use it at tax time.

> **Not tax or financial advice.** This is a calculation aid that gives general information only. Every figure is marked Confirmed, Estimated or Needs review. If you use it for your tax return, check every figure against your statements, and with a registered tax agent, before you lodge.

## Key features

- **Performance:** capital gain, dividends and franking credits for each holding, with charts of your return or portfolio value over time
- **Parcels and cost bases:** built from your transactions, including splits, dividend reinvestment and transfers between accounts. You can add opening parcels for holdings transferred in without a purchase history
- **Capital gains:** sales matched first in, first out, or by the method you choose (last in, first out, maximise gain, minimise gain or minimise CGT), or pick the exact parcels for a sale. A holding can have its own method, in all your accounts or in one. You can record the method used in past years, and lock the years you've lodged so their methods and parcel choices can't change. If transactions in a locked year change later, such as purchases you add, the sales they affect are marked Needs review for you to check. Covers the 50% discount and carried-forward losses
- **The CGT rules from 1 July 2027:** each holding's 30 June 2027 value, and for each sale from then of a parcel held on 30 June 2027, the gain to that day and the gain after it. For a parcel held 12 months, the first keeps the discount and the second is indexed to inflation (CPI); a parcel bought later is indexed once held 12 months. Super funds keep their discount
- **Dividends and franking credits:** with the 45-day holding period rule and the small shareholder exemption
- **ETF and managed fund annual tax statements (AMMA):** forms that follow the iShares, Betashares and Vanguard statements, and a general form for other funds. Your entries are checked against the payments you received, and the add-on can apply the statement's AMIT cost base change to your parcels
- **Foreign currency purchases and sales:** converted to Australian dollars, with the exchange rate and where it came from shown
- **More reports:** taxable income, sold securities and unrealised CGT, on screen or as CSV files
- **Tax return figures:** a summary by myTax label, or by holding as myTax asks for it, for each person and year, and CSV files for your tax agent
- **Figures you can check:** select Needs review on any figure to see why, and fix it from there where you can

## Install

You need Wealthfolio 3.13 or later (desktop app or self-hosted).

1. Download `au-investor-toolkit-wealthfolio-<version>.zip` from the [latest release](https://github.com/bubbletroubles/wealthfolio-au-investor-toolkit/releases/latest). Don't unzip it.
2. In Wealthfolio, open **Settings → Add-ons** and choose **Install from file**.
3. Pick the zip. Wealthfolio shows the permissions the add-on asks for. Approve them:
   - **Accounts:** to match your accounts to the person whose tax return they belong to
   - **Activities:** to read your transactions, and to add the cost base change from an annual tax statement after you confirm it
   - **Settings:** to read your timezone, so dates fall on the right day
   - **Files:** to save a backup of what you've entered, and CSV reports
   - **Quotes:** to read price history for the reports and for 30 June 2027 values, and exchange rate history
   - **Exchange rates:** to convert purchases, sales and prices in a foreign currency to Australian dollars
   - **Events:** to recalculate when your portfolio changes
4. **AU Investor** appears in the sidebar, or in its **Add-ons** menu, where you can pin it. Open it, then read and accept the notice.

## First steps

The add-on first asks whose tax return each of your accounts belongs to. If they are all yours, one click confirms it. An account you add to Wealthfolio later is asked about in **Needs data**. Then:

1. **Settings → Holdings:** set each holding's type (company share, ETF or AMIT trust, or managed fund). Payments stay Needs review until this is done.
2. **Settings → Taxpayers** and **Accounts:** if this Wealthfolio profile has more than one person's accounts, add a taxpayer for each person and assign their accounts. You can also leave an account out of every figure.
3. **Settings → Carried-forward capital losses:** enter any loss carried forward from your last lodged return.
4. **Income → Tax statements:** enter the annual tax statement for each ETF or managed fund when it arrives, usually in July or August.
5. **Settings → Locking past sales:** once a return is lodged, check that its sales use the method and parcels you reported (record past methods in **Settings → Matching**, or choose the parcels for a sale), then lock them.
6. **Needs data**, at the top right: work through anything else the add-on needs from you.
7. **Settings → Backup and restore:** export a backup.

Then open the **Reports** tab. The figures by myTax label and the files for a tax agent are under **Yearly summary**.

## Your data

- **Where it's kept:** everything you enter is saved in Wealthfolio's own database. It is included in Wealthfolio's backups, and in its device sync if you turn that on. The add-on doesn't connect to the internet itself.
- **Your transactions:** the add-on never edits or deletes them. The only thing it adds is the cost base change from an annual tax statement, after you confirm it. It's added as a draft for you to approve on Wealthfolio's Activities page, or posted immediately if you choose that in **Settings → Adding to Wealthfolio**.
- **Uninstalling deletes what you entered in the add-on.** Export a backup first (**Settings → Backup and restore**), and restore it after reinstalling. The backup contains your financial details, so keep it somewhere private.

## Update

Download the zip from the [latest release](https://github.com/bubbletroubles/wealthfolio-au-investor-toolkit/releases/latest) and install it the same way (**Settings → Add-ons → Install from file**). It replaces the old version and keeps what you entered. Don't uninstall first: that deletes your saved details.

## Not supported yet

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

## Help

Found a problem or have an idea? [Open an issue](https://github.com/bubbletroubles/wealthfolio-au-investor-toolkit/issues). Please leave out your financial details.

To build or change the add-on, see [docs/development.md](docs/development.md).

## Licence

MIT. Provided as is, without warranty of any kind.
