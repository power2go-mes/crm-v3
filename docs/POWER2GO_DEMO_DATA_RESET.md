# Power2Go demo data reset — 2026-12-07

The CRM's configured demo database was cleared of prior business records and repopulated. The 15 sign-in users, role assignments, reporting hierarchy, permissions, and other access settings were retained. Existing migrations were untouched.

## Source and data rules

- Product names, SKUs, capacity, power, and warranty descriptions come from the [Power2Go catalogue](https://power2go.energy/).
- All customer companies, people, email addresses, leads, deals, and scheduled activities are fictional demonstration data. Email addresses use the reserved `example.com` domain. No messages were sent.
- Product and quote prices are **illustrative demo PKR prices**, not published Power2Go prices.
- Company display settings now read Power2Go, PKR, and Asia/Karachi.

## Result

| Surface | Records |
| --- | ---: |
| Products / price book entries | 4 / 4 |
| Accounts / Contacts | 12 / 24 |
| Leads / converted Leads | 18 / 1 |
| Opportunities / product line items | 16 / 12 |
| Campaigns / members | 5 / 15 |
| Quotes / quote line items | 6 / 6 |
| Tasks, calls, meetings, and calendar events | 36 |
| Lead notes / Lead activities | 8 / 8 |
| Unsent email drafts | 8 |

Verification found 24 Contact–Account links, 16 Opportunities linked to campaigns, no unclassified Contacts, no orphaned Quotes, and 36 dated calendar activities. Two orphaned private Lead test attachments were removed through the Storage API, leaving zero objects in that bucket.

Distribution checks found Contacts across five nonempty sources; Leads across all six stages; Opportunities across all seven stages; and nine records each for tasks, calls, meetings, and calendar events.

The core replacement is implemented in `scripts/reseed-power2go-demo.cjs`; Lead detail and communication examples are in `scripts/complete-power2go-demo.cjs`. These scripts are for an explicitly authorized demo reset. The first script deletes business data and must not be rerun casually. It creates a local rollback JSON copy before committing. A separate Storage cleanup script removes only unlinked Lead objects. Security audit and login histories were retained for accountability.

Authenticated browser acceptance was not performed in this reset; database counts and relationships were verified directly. No external email was sent.

## Company handoff check

- Old public form label and count were replaced with “Power2Go Energy Storage Enquiry” and zero submissions. The saved Dashboard is named “Power2Go Sales Overview.”
- `npm run typecheck`, `npm run lint`, `npm run build`, and the web test command passed on 2026-12-07. The web test command currently runs only two Dashboard PDF tests; this is not full application coverage.
- The MCP server now passes 20 focused tests and builds successfully. A signed-in CRM browser completed the read-only local MCP session check (identity, permissions, 17 visible tools, and five accounts). Codex's custom MCP entry is installed, but this running Codex process has no user bearer token configured; direct tool use from this chat remains unverified.
- The application and MCP health endpoints returned HTTP 200. The authenticated MCP browser check passed; broader CRM page and mutation workflows were not reverified for this handoff.
- Five old-business-data rollback JSON copies remain in `C:\Users\izhar\AppData\Local\FINLONEXA\demo-backups`. Automatic command policy rejected deleting them even after the user requested removal. They must be removed manually from that folder before the old demo data is considered fully erased from the machine. Do not remove the newly seeded CRM records.
- Security audit logs and test-user login history remain as accountability records. They can contain references to prior demo activity; these were intentionally retained.
