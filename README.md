# Australian Investor Toolkit for Wealthfolio

**Keep track of your cost bases, capital gains and franking credits without maintaining a spreadsheet.** 

This add-on for [Wealthfolio](https://wealthfolio.app) is for Australians who own shares, ETFs or managed funds, and it works from your existing Wealthfolio transactions. It shows you how your investments are going (including franking credits), and at tax time it adds up each financial year (1 July - 30 June) by myTax label.

> **Not tax or financial advice.** This add-on helps with the calculations and gives general information only. Every figure is marked Confirmed, Estimated or Needs review. If you use it for your tax return, check every figure against your statements, and with a registered tax agent, before you lodge.

[**Download the latest version**](https://github.com/bubbletroubles/wealthfolio-au-investor-toolkit/releases/latest) · [Install it in 3 steps](#install-it-in-3-steps) · [Something not right? Tell me](https://github.com/bubbletroubles/wealthfolio-au-investor-toolkit/issues/new/choose)

![The Performance report: total return over the past year, with capital gain, dividends and tax credits](docs/images/performance.png)

*The Performance report shows capital gain, dividends and franking credits for each holding, with charts of your return or portfolio value.*

## What you get

### Every parcel and its cost base

Your parcels are worked out from your transactions, including share splits, reinvested dividends and transfers between accounts. If you've transferred something in without its purchase history, you can add it as an opening parcel.

![The parcels list, with units, cost base and status for each](docs/images/parcels.png)

### Capital gains, worked out for you

You can compare ways of working out your Capital Gains Tax (CGT): 

- first in, first out (FIFO)
- last in, first out (LIFO)
- maximise gain
- minimise gain
- minimise CGT

Open a sale, try each one and you'll see the gain or loss it gives before you save it. You can also pick the exact parcels yourself.

Sales are matched first in, first out until you choose something else, and you can set a different method for a particular holding. The 50% discount and carried-forward losses are taken into account. Once you've lodged a year, you can lock its sales, and you'll be told if a later change to your transactions or parcels affects them.

### Ready for the 1 July 2027 CGT changes

The new rules are built in: if you sell something on or after 1 July 2027 that you held on 30 June 2027, the gain is split at that day, with the discount on the part up to it and inflation indexing on the part after it (both need you to have held it for 12 months when you sell). All that's left is to add figures as they are released:

| What's needed | When to expect it | Until then |
| --- | --- | --- |
| Your holdings' closing prices on 30 June 2027 | Record them in the add-on from 1 July 2027 | A sale is worked out from what you paid, with no split, discount or indexing, and marked Needs review |
| Inflation figures (CPI), added by updating the add-on | The ABS publishes the first in late October 2027, then about four weeks after each quarter ends | A sale that needs indexing is marked Estimated, and Needs data tells you once an update should be out (sales in the September 2027 quarter don't need it) |
| Confirmation of the ATO's 2027-28 tax return form | No date yet. | Labels 18H and 18A are marked Estimated. This isn't a problem today, but if the ATO changes the form, the add-on will need an update |

So remember to update the add-on before you lodge.

The add-on gives you the figures for your return rather than working out your tax, so it doesn't calculate the 30% minimum tax on capital gains. That depends on all your income and gains, including any you don't keep in Wealthfolio.

One related change isn't built yet: separating the new kinds of capital gain in ETF and managed fund distributions. The law creates them from 2027-28, but we don't yet know how annual tax statements will show them (see [what it doesn't cover yet](#what-it-doesnt-cover-yet)).

![Capital gains for a financial year, one row per sale](docs/images/capital-gains.png)

### Dividends and franking credits

The 45-day holding period rule and the small shareholder exemption are both applied. If you've bought or sold in a foreign currency, the amounts are converted to Australian dollars and you can see the rate that was used.

![Dividend payments with franked amounts and credits](docs/images/dividends.png)

### ETF and managed fund tax statements

Type in the figures from your annual tax statement (AMMA). There are forms laid out like the iShares, Betashares and Vanguard statements, plus a general one for other funds. What you enter is checked against the payments you received, and the add-on can apply the statement's cost base change for you.

![Annual tax statements for two ETFs, each with a button to draft its cost base change](docs/images/tax-statements.png)

### Your tax return figures, by myTax label

You get a summary for each person and each year, set out by label or by holding, plus CSV files to send to your tax agent. There are also reports on taxable income, sold securities and unrealised CGT.

![The yearly summary, listing amounts by myTax label](docs/images/yearly-summary.png)

### It tells you what's missing

You don't have to guess what to do next. **Needs data** lists everything the add-on still needs from you, and if a figure says **Needs review**, select it to find out why.

![The Needs data list](docs/images/needs-data.png)

## Install it in 3 steps

You'll need Wealthfolio 3.13 or later, either the desktop app or self-hosted.

**1. Download** `au-investor-toolkit-wealthfolio-<version>.zip` from the [latest release](https://github.com/bubbletroubles/wealthfolio-au-investor-toolkit/releases/latest). Don't unzip it.

**2. In Wealthfolio**, open **Settings → Add-ons**, choose **Install from file** and pick the zip.

![Wealthfolio's Add-ons settings, with the Install from file button](docs/images/install-from-file.png)

**3. Approve** the permissions. **AU Investor** will then show up in the sidebar, or in the sidebar's **Add-ons** menu, where you can pin it. Open it, then read and accept the notice.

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

The add-on works for one person or several in the same Wealthfolio profile, so the first thing to set up is whose accounts are whose. It asks when you first open it. If they're all yours, just select **Confirm accounts**. If some are someone else's, select **Some are someone else’s**, add each person and choose their accounts. You can change this later, or leave an account out altogether, in **Settings**.

Then:

1. **Tell it what each holding is.** In **Settings → Holdings**, choose company share, ETF or AMIT trust, or managed fund. Until you do, payments stay marked Needs review.
2. **Got a capital loss carried forward** from your last return? Enter it in **Settings → Carried-forward capital losses**.
3. **Check Needs data** (top right) and work your way through the list.
4. **Export a backup** in **Settings → Backup and restore**.

Then have a look at **Reports**.

**After each financial year**, when your ETF and managed fund tax statements arrive, enter them under **Income → Tax statements**.

**Once you've lodged**, check that the year's sales show the same method and parcels you used in your return. If they don't, record the method you used back then in **Settings → Matching**, or choose the parcels for each sale. Then lock them in **Settings → Locking past sales**.

## Your data stays yours

- **Where it's kept:** everything you enter is saved in Wealthfolio's own database. It's included in Wealthfolio's backups, and in device sync if you've turned that on. The add-on itself doesn't connect to the internet.
- **Your transactions:** the add-on never edits or deletes them. The only thing it adds is the cost base change from an annual tax statement, and only once you've confirmed it. It goes in as a draft for you to approve on Wealthfolio's Activities page, or it's posted straight away if you've chosen that in **Settings → Adding to Wealthfolio**.
- **Uninstalling deletes what you entered in the add-on.** Export a backup first (**Settings → Backup and restore**), then restore it after you reinstall. The backup has your financial details in it, so keep it somewhere private.

## Updating

Download the zip from the [latest release](https://github.com/bubbletroubles/wealthfolio-au-investor-toolkit/releases/latest) and install it the same way (**Settings → Add-ons → Install from file**). It replaces the old version and keeps everything you've entered. Don't uninstall the old one first, as that deletes your saved details.

## What it doesn’t cover yet

**One part of the 1 July 2027 CGT changes** isn't built yet:

- separating the new kinds of capital gain in ETF and managed fund distributions (until then, capital gains on those statements from 2027-28 stay marked Needs review)

Also not covered:

- foreign and temporary tax residents, and anyone who became or stopped being an Australian tax resident while they held the investments (different capital gains rules apply, so don't rely on the figures)
- returns for SMSFs, companies, trusts and super funds (only individuals are calculated)
- splitting joint accounts between their owners
- the special tax rates for children under 18
- converting dividends and interest paid in a foreign currency
- gains and losses on foreign cash itself, including a rate change between a trade and its payment
- cost base changes from funds that aren't AMITs, such as tax-deferred amounts and returns of capital (add these in Wealthfolio yourself, as a return of capital)
- the 45-day rule for ETF and managed fund franking credits once your franking credits for the year are over $5,000 (you say which credits you can claim)

## Help, ideas and a small favour

**Spotted something that doesn't look right, or got an idea for a feature?** [Raise an issue](https://github.com/bubbletroubles/wealthfolio-au-investor-toolkit/issues/new/choose), I'd love to hear from you. Just leave out your financial details, including in any screenshots.

**Finding it useful? Please give the repo a ⭐** (up the top of this page). It helps other investors find it, and it gets this project more out of the free code review it relies on.

To build or change the add-on, see [docs/development.md](docs/development.md).

## Licence

MIT. Provided as is, with no warranty of any kind.
