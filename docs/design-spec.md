# Australian Investor Toolkit for Wealthfolio - Design Spec

_Last updated 20 December 2026 · Status: Phase 1 complete and checked against a real year, released as 1.0.0 (see Phasing)_

The design is split by area. Code comments cite a section by its title, such as (design spec, "Parcel management"): search `docs/design/` for the heading.

| File | Sections |
| --- | --- |
| [Overview and requirements](design/overview.md) | Overview, Functional requirements |
| [Architecture and data model](design/architecture.md) | Wealthfolio data model findings, Phase 0 findings (real data, 28 Nov 2026), Architecture, Permissions, Manifest outline, Code layout, Annotation data model, Why storage, not activity metadata (v1), Types, Storage keys, Integrity |
| [Tax engine](design/tax-engine.md) | Tax engine, CGT parcels, Matching sales to parcels, Parcel management, Locking past sales, Gain calculation, Financial year attribution, AMIT apportionment across parcels, Franking credits and dividends, Status and source, AMMA statements, 45-day holding period rule, Industry super Member Direct accounts, Foreign currency |
| [CGT changes from 1 July 2027](design/cgt-2027.md) | CGT changes from 1 July 2027 |
| [UI and screens](design/screens.md) | UI and screens, Looks and works like Wealthfolio, Navigation, Taxpayers and filters, Dates, Why a figure needs review, Needs data, Narrow screens |
| [Reports and exports](design/reports.md) | Reports and exports, Tax return label summary (individual), Other reports, Portfolio reports, AMMA cash reconciliation, CGT schedule CSV columns |
| [Testing, phasing and planning](design/planning.md) | Testing, phasing and risks, Testing, Order of use, Phasing, Backlog, Onboarding existing holdings, Risks, Decisions, Open questions |
