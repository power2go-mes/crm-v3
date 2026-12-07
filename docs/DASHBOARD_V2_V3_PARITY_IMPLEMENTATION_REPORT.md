# Dashboard parity checkpoint — 2026-12-07

Status: **PARTIAL**. This file records current Dashboard work and acceptance evidence; it does not certify CRM v2 visual or functional parity.

## Implementation

- Reused the existing Dashboard metrics and per-user `dashboard_home_layout` contracts, five chart components, six bounded table widgets, ECharts renderer, and jsPDF exporter. No migration was added or replayed.
- The home grid defaults to the source order: Accounts chart, Leads by Source, Accounts table; Leads by Stage, Campaigns chart, Contacts table; Opportunities chart, Won Leads, Open Leads; Campaigns table, Closed Won Opportunities. A saved personal order takes precedence.
- Restored Reorder mode with drag handles and keyboard-accessible earlier/later controls. Save persists the order, Cancel discards the draft, and Reset deletes the personal layout to restore the source default. Added a link to saved Dashboard management and an export progress label.
- Stabilized chart inputs across unrelated Dashboard renders. The ECharts effect now depends on the chart's actual data and configuration fields, so new wrapper objects in both home and saved Dashboards do not dispose and reinitialize an unchanged chart. Export waits until visible table data is registered and labels that wait in the button.
- Saved Dashboard export now has the same authorized-table readiness gate. Table registration uses a stable component ID and callback, while loaded rows retain a stable reference between unchanged query results. This prevents an unrelated render from repeatedly clearing and re-registering PDF data.
- Kept KPI values and chart/table content on the existing authenticated aggregate and bounded query contracts. No demonstration values were added.

## Browser evidence

- Authenticated as the existing Sarah Admin development user, the home page displayed five KPI cards, five chart containers, and six table widgets with live record counts. Leads by Source rendered horizontal bars.
- Last 7 Days produced empty KPI/chart/table results; Last 30 Days restored visible records; All Time was restored. Other date options and timezone boundaries remain untested.
- Reorder moved the Accounts chart behind Leads by Source. Cancel restored it. Save kept the changed order after reload. Reset restored the source default first row.
- The saved Dashboards list opened an existing Dashboard with chart and table components. Create/edit/delete/favorite/default/component mutations were not exercised on existing business records.
- A browser Export click did not yield a captured download within 15 seconds and showed no page error or console error. Export button behavior and generated file integrity in a real browser remain **BLOCKED** after Chrome access became unavailable to this chat.
- The next browser connection attempt returned “Local browser access is unavailable for this chat.” No further blind retries were made.
- A later continuation got the same browser-access result. There is no new browser export or screenshot evidence from that continuation.
- Another focused browser check returned the same access failure. The CRM v2 source directory was also unavailable at the documented local path in this continuation, so no new source-specific authoring options were inferred.

## Focused verification

- `dashboard-pdf.test.ts`: 2 PASS, covering a paginated PDF header/output and rejection of an unregistered table.
- After the chart lifecycle and export-readiness changes, the same 2 PDF tests, web TypeScript, and focused ESLint passed again. The real browser download remains unverified.
- After the saved Dashboard readiness and stable-registration changes, web TypeScript, focused ESLint, both PDF tests, and the production build passed. No database migration or business records changed.
- Web TypeScript: PASS. Focused Dashboard ESLint: PASS.
- Production web build: PASS, including Next.js compilation, TypeScript and static page generation. `git diff --check`: PASS (line-ending warnings only).
- Visual comparison against the supplied CRM v2 screenshot at matched desktop/mobile viewports: **BLOCKED**. Restricted-role, branch-scope, field-masking and cross-user isolation browser matrix: **NOT EXECUTED in this pass**. Existing database permissions were not changed.

## Remaining acceptance work

1. Restore authorized Chrome access; capture and inspect a real PDF download, then test saved Dashboard authoring and controls with isolated fixtures.
2. Exercise Last 60/90 Days and Custom Range, URL Back/Forward, resizing, sidebar changes, navigation return, mobile layout, and console/network checks.
3. Compare matched v2/v3 screenshots and correct material differences. Run representative role and branch access checks before claiming security acceptance.
