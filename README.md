# Namespan Atlas

An offline **ENS renewal calendar and .eth expiry tracker** for owners and teams with a list of second-level Ethereum Name Service names. See the exact expiry and the end of grace together, triage snapshots by urgency, and export the deadlines you want to follow.

[![Namespan Atlas with nine synthetic ENS names plotted by expiry and grace](docs/demo.webp)](docs/demo.webp)

**Try the demo:** the sample contains nine fictional records. At the fixed planning time of 20 January 2027, two records are already in grace. The first grace window ends **21 January at 12:00 UTC**. The full queue yields **12 future calendar events**. Select **In grace** to export only its two remaining deadlines.

## Quick start

1. View [`dist/NamespanAtlas.html` on the release branch](https://github.com/hailrakedofa/namespan-atlas/blob/feat/namespan-atlas-first-release/dist/NamespanAtlas.html) on GitHub. Click **Download raw file** (or use the [raw download](https://raw.githubusercontent.com/hailrakedofa/namespan-atlas/feat/namespan-atlas-first-release/dist/NamespanAtlas.html) and save it as `NamespanAtlas.html`).
2. Open the saved HTML in your browser. The demo is already loaded, no install or server required.
3. For your own plan, confirm the registrar version and the **registration expiry** in the [official ENS App](https://app.ens.domains/). Paste a CSV or press **Open CSV**, then select **Use now**. If you pasted, click **Build timeline** to apply the input. Filter by urgency as needed and export **Calendar .ics** or **Triage .csv**.

### Input format

Use `name,expiry,version` (columns can be reordered). Pass an exact ISO timestamp with UTC/offset, or whole Unix **seconds**. Use `v1`, `v2`, or `unknown` (also accepts blank for unknown). Date-only, timezone-free timestamps and Unix milliseconds are rejected rather than guessed.

```csv
name,expiry,version
ember-museum.eth,2026-12-24T12:00:00Z,v2
brass-arcade.eth,2026-11-03T07:00:00-05:00,v1
quartz-stair.eth,2027-01-25T12:00:00Z,unknown
```

Use the [synthetic sample CSV](docs/sample-snapshot.csv) as a template. Imports accept up to 500 records and only basic ASCII second-level `.eth` names (lowercased). This is a deliberately narrow input format, not a claim to implement ENS name normalization. It does not support wrapped expiry values, subnames, Unicode, or imported DNS names. Duplicate names are excluded together rather than silently picking one expiry. Correct exclusions before planning; the triage export is a report, not the source CSV.

### How the planner handles deadlines

- Documented grace windows are **90 days for ENSv1** and **28 days for ENSv2**, measured as exact 24-hour days after the supplied registration expiry. The planner treats the calculated deadline itself as past the safe window, not as a guaranteed opportunity to renew.
- A name with an unknown version has no inferred grace deadline and stays visible as **Check version**. It is excluded from the calendar. Refresh the snapshot after a renewal, ownership change or migration. Do not use a Name Wrapper expiry in place of registrar expiry; those can refer to different moments.
- The calendar includes future events only for the current filter. Alerts are included only if their trigger is still in the future relative to planning time. The calendar is a snapshot; import behavior, notifications, and replacement of old events depend on your client. Remove stale events after updating a snapshot.
- Nothing is uploaded or stored by the app. There is no live status, ownership, normalization, renewal, or availability check. Names in a historical snapshot may already have been renewed or registered by someone else. Verify directly with ENS before relying on any deadline.

Sources: [ENS expiry & grace support](https://support.ens.domains/en/articles/15180020-expiry-grace-period), [ENSv2 registrar rules](https://docs.ens.domains/ensv2/eth-registrar/), [ENSv2 indexing behavior](https://docs.ens.domains/ensv2/indexing/), and [migration and expiry guide](https://docs.ens.domains/ensv2/migration/). Calendar export uses [iCalendar (RFC 5545)](https://www.rfc-editor.org/rfc/rfc5545).

## Build and checks

```sh
npm ci
npm run build
npm test
npx playwright install chromium
npm run test:browser
```

`npm run build` embeds CSS and JavaScript in the single offline HTML. Built output has no runtime dependencies; Node / Playwright / axe are for development only. An existing Chromium executable can be supplied with `CHROMIUM_PATH`. `QA_OUTPUT=qa-output` writes real screenshots. Tests cover both grace schedules, boundary arithmetic, malformed imports and duplicate records, CSV/ICS downloads, filter behavior, mobile reflow and automated accessibility. Browser checks here used Chromium; physical devices, Firefox, Safari and calendar-client imports were not tested.

**Share copy:** Namespan Atlas puts the two .eth renewal deadlines on one timeline. Drop in a CSV, see which names are already in grace, and export a calendar without connecting a wallet.
