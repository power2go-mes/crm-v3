# CRM v3 design consistency audit — 2026-11-28

## Scope and evidence

Inspected the 55 Dashboard App Router `page.tsx` files for page containers, headings, backgrounds, and shared header usage. Reviewed the shared shell, typography configuration, and representative authenticated browser pages: Calls, Meetings, Settings, and Roles. Earlier in this session, Reports, My Jobs, Calendar, and Activities were also checked in the browser.

## Corrected

- Bundled Montserrat locally and set the Tailwind sans, serif, and mono utilities to the same face so existing overrides cannot introduce a different UI font. Chart text uses Montserrat too.
- Replaced the dynamic `max-w-*` class construction in `PageContainer` with static Tailwind classes so every declared width is generated reliably.
- Set the shared `PageHeader` title to 24 px and subtitle to 14 px, and removed its default second breadcrumb because the application header already renders one.
- Corrected white headings and faint inactive filter text on the light Calls and Meetings pages; aligned the Tasks header and filters.
- Aligned the Settings landing header with the light CRM surface and 24 px heading used by Reports and work pages.
- Aligned Lead, Campaign, Opportunity, and saved Dashboard detail backgrounds with the shared `background` token.
- Limited automatic scroll reveal animation to explicitly opted-in elements. Animating every grid child caused unnecessary motion during navigation and scrolling.
- Removed the extra gradient treatments from the Account, Contact, Campaign, Opportunity, and Lead Kanban boards, and aligned their board surfaces with the light CRM palette.
- Replaced the dark gradient on the personal MCP settings card and the gray Password card with standard white surfaces. Corrected two muted detail buttons and a 9 px Calendar label.
- Removed hardcoded Dashboard KPI growth percentages, decorative menu buttons, and time toggles that did not affect chart data. Chart headings now follow the actual displayed widget. The working date filter and export controls remain.
- Display all five authorized Dashboard KPI cards, including Campaigns and Opportunities, and label their totals accurately.

## Verification

- Authenticated browser check: computed body font was `Montserrat, sans-serif`; the font loaded, and a Settings role code label also resolved to Montserrat.
- Web TypeScript check passed. Focused Dashboard and chart ESLint passed.
- Responsive pass: the shared list view dropdown now stays inside a 390 px viewport; Leads Kanban columns remain readable and scroll within the board. All five Leads views were checked at 390 px without page-level overflow.
- My Jobs, Activities, and Tasks now use the shared DataGrid's mobile card presentation below the desktop breakpoint. Authenticated browser checks showed real records and actions in the cards at 390 px, with no page-level overflow.
- Forecast stage filters scroll within their control at 390 px instead of wrapping labels into narrow columns. Forecast was checked at 390 px and 768 px without page-level overflow. Full web TypeScript and focused ESLint passed after these changes.

## Still to verify

- The source inspection covers all 55 route pages, but browser captures were made for representative pages only. Each setting subpage, detail page, modal, and mobile breakpoint still needs a visual acceptance pass before claiming complete application-wide parity.
- Some module-specific cards and forms intentionally retain local sizing. A full component-by-component spacing inventory remains open.
- The mobile pass covered the principal list/work routes and representative cards, not every modal, detail page, setting subpage, or device size. Those require separate interaction and visual checks before calling the entire CRM responsive.
- Lead Create was observed at 390 × 844 with its overlay starting 24 px below the viewport top. The shared `space-y-6` page container adds margin to direct fixed children. The page animation also created a containing/stacking context. Removed that animation, reset direct fixed-child margin, and bounded the Create dialog with an internally scrolling body. TypeScript, focused ESLint, and `git diff --check` pass. The final browser recheck is pending because Chrome access became unavailable to this chat after the CSS correction.
- Extended the optional mobile DataGrid cards to Leads, Accounts, Contacts, Campaigns, Opportunities, Calls, and Meetings, preserving their desktop table layout. Shared mobile cards retain cell content, sorting, selection, and row actions. TypeScript and focused ESLint pass; these newly enabled module cards have not received browser interaction checks because Chrome access is unavailable.
- Follow-up small-screen refinements: mobile cards now lead with the record name/title instead of utility columns such as completion or actions, and long links can wrap inside cards. Shared pagination uses a compact current-page label with Previous/Next on phones, keeps page numbers on larger screens, and gives each page-size selector a unique label target. The Lead creation header and footer wrap at narrow widths while its form body remains scrollable.
- The bundled Montserrat files cover regular, medium, semibold, and bold. Italic text uses browser synthesis; a dedicated italic asset would be needed for identical italic glyphs across devices. Outbound email HTML and generated Web-to-Lead embed code request Montserrat, but an external email client or host page may use generic sans-serif if it does not have the font installed.

No business workflows, permissions, database tables, or migrations were changed by this UI pass.

## Authenticated browser checkpoint — 2026-12-07

- Chrome opened the running development CRM as Sarah Admin. The Leads Kanban showed 19 converted records in the Convert column; converted records are therefore visible for this authenticated identity. The Dashboard rendered all five KPI cards, five chart containers, six table widgets, and the updated horizontal Leads by Source chart.
- Created one isolated Lead (`ca33437d-236d-4486-a294-8c076f1d3fa7`, title `Codex Kanban QA 20261207`) and dragged it from New to Contacted. The New and Contacted counts changed from 2/1 to 1/2 after the successful save. One earlier drag showed a generic failure; the board now surfaces the underlying mutation message when the returned error is an object rather than an `Error`.
- The native “Move this Lead to Deleted Leads?” confirmation caused the Chrome control connection to time out on two attempts. The fixture was still visible after the first timeout; the follow-up below records the completed recovery.
- `npm --workspace=apps/web run typecheck` and focused ESLint for `lead-kanban-board.tsx` passed. No migration or unrelated module was changed in this pass.
- This is a desktop smoke check, not matched CRM v2/v3 visual acceptance. Mobile, restricted-role, filter, export, and complete Dashboard management checks remain open.

### Follow-up verification

- Replaced the Lead detail page's native archive confirmation with a centered, accessible in-page confirmation. It shows an in-progress state and preserves the error message if the archive fails.
- In the authenticated browser, archived the isolated Lead and observed the active Kanban total return from 28 to 27. The same title appeared in Deleted Leads with a Restore action. The recoverable archive is verified; no permanent deletion was attempted.
- Dashboard date controls changed the URL and results: Last 7 Days showed empty KPIs, charts, and tables; Last 30 Days restored the current visible counts; All Time was restored afterward. This verifies interaction and data refresh for those options in the current session, not timezone boundary correctness or every filter option.
