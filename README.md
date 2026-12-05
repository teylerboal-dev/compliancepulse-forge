# CompliancePulse

CompliancePulse is a Jira issue panel and Rovo app for regulated change-control reviews. It scores evidence completeness, checks separation of duties and change windows, maps the record to selected frameworks, and publishes a deterministic Markdown + JSON audit packet to Confluence. It uses Teamwork Graph to resolve Jira-linked Bitbucket pull-request metadata.

## Live Forge Deployment (Codegeist 2026)

- **Forge App ID**: `ari:cloud:ecosystem::app/37c5bb8b-407a-48bc-8f14-4dcde5913a82` (Production `v2.1.0`, **Runs on Atlassian** eligible)
- **Target Apps**: Jira (primary) + Confluence
- **One-Click Judge/Evaluator Install Link**: [Install CompliancePulse on Jira & Confluence](https://developer.atlassian.com/console/install/37c5bb8b-407a-48bc-8f14-4dcde5913a82?signature=AYABeIuJe%2BPjfZMyDSjT324wAJ0AAAADAAdhd3Mta21zAEthcm46YXdzOmttczp1cy13ZXN0LTI6NzA5NTg3ODM1MjQzOmtleS83MDVlZDY3MC1mNTdjLTQxYjUtOWY5Yi1lM2YyZGNjMTQ2ZTcAuAECAQB4CxqLTo9l4lqXuFjNim1xJM%2Bp%2F3TVP9xHS2BrU5DRRucBV6a97bNiXSaFeiWJoJmutwAAAH4wfAYJKoZIhvcNAQcGoG8wbQIBADBoBgkqhkiG9w0BBwEwHgYJYIZIAWUDBAEuMBEEDMTGSTKtiPNaBWcNbAIBEIA7AJMdfZ2YOg%2B1rFssZ8vL8hUPvsfdhehys%2FAdororoRdWCS1fJxhCGEhaYjyMk4%2BMqAWfKW4j0M6HE%2F4AB2F3cy1rbXMAS2Fybjphd3M6a21zOmV1LXdlc3QtMTo3MDk1ODc4MzUyNDM6a2V5LzQ2MzBjZTZiLTAwYzMtNGRlMi04NzdiLTYyN2UyMDYwZTVjYwC4AQICAHi9bVMAkme4qVQX1fQHo6ePw3H40A7cGfz7yrmSfBWMXgGEcsTp2FFRahq4KcjfHw44AAAAfjB8BgkqhkiG9w0BBwagbzBtAgEAMGgGCSqGSIb3DQEHATAeBglghkgBZQMEAS4wEQQMkf5FMJ7BTaxmoTJUAgEQgDvFWIakrJxev2HVpLy2ZYDn%2BkbD4DShhY0saphfKXwWYhrIYoHEK4MJe5qPev0n4MxAqm%2FoHFdwA%2BY9SQAHYXdzLWttcwBLYXJuOmF3czprbXM6dXMtZWFzdC0xOjcwOTU4NzgzNTI0MzprZXkvNmMxMjBiYTAtNGNkNS00OTg1LWI4MmUtNDBhMDQ5NTJjYzU3ALgBAgIAeDYASx0XCjkny4iLV6vz%2BKtEGSGT6kdt0QRpkn6D%2FlVEAUTMTPVAMVSfDyAyhM7CoPsAAAB%2BMHwGCSqGSIb3DQEHBqBvMG0CAQAwaAYJKoZIhvcNAQcBMB4GCWCGSAFlAwQBLjARBAxwnw3v0I%2FkFO56BJ8CARCAOxM7c4BKjjTiz%2Fp1OL2z0Xy70Mvl5pNPiS78yzH69WnqK7639%2B7covsC56HyyK7MxcHBD%2B%2F27i677r7%2FAgAAAAAMAAAQAAAAAAAAAAAAAAAAAGQ0Fme6ccb9xzOfkYJNbQr%2F%2F%2F%2F%2FAAAAAQAAAAAAAAAAAAAAAQAAADIFFoJbIROaaXhkv6MlYBM17%2Bqt3mooEdrt5juSnkKDVCq9SM0Ep%2B3vLwsOTSzyJr2kpJnTPGbnwLSuYa8jIYUGvc0%3D&product=jira&product=confluence)
- **Codegeist 2026 Tracks**: Apps for Specialized Industries (Primary) + Best Agents (`rovo:agent`) + Best App with Atlassian MCP (`rovo:mcp`) + Best Teamwork Graph Integration (`requestTeamworkGraph`)

> The framework mappings are control-support references, not legal advice, a compliance certification, a validated quality-management system, or a substitute for an organization's approved e-signature and immutable audit-trail controls. Validate the app against your own control design before production use.

## Architecture

```mermaid
flowchart LR
  J[Jira issue panel] -->|Forge bridge invoke| R[Forge resolver]
  A[Rovo agent and actions] --> R
  M[Atlassian MCP via rovo:mcp] --> A
  R -->|asUser Jira REST| I[Jira issue + remote links]
  R -->|asUser Teamwork Graph| G[Linked Bitbucket PR metadata]
  R -->|asUser Confluence REST| C[Read SOP/test pages and create packet]
  R -->|Forge storage| S[Versioned SHA-256 snapshots]
  R --> E[Pure deterministic rule engine]
  E --> R
```

The action module key in Forge is `action` (the Forge manifest module used by Rovo). The MCP module exposes those same actions through `rovo:mcp`; Atlassian operates the hosted MCP endpoint. `src/mcp/server.ts` provides a small typed tool registry/dispatcher that mirrors the exposed tools and is exercised offline.

## Included

- `manifest.yml`: Jira issue panel (UI Kit), Rovo agent, three actions, MCP exposure, multi-app Jira/Confluence compatibility, and minimal app/product/Teamwork Graph scopes.
- `src/engine/compliance.ts`: deterministic SoD, evidence, risk, change-window, framework mapping and canonical SHA-256 packet generation.
- `src/resolvers/index.ts`: Jira issue/remote-link reads, Confluence linked-page readability checks and page creation, Teamwork Graph pull-request lookup, and Forge Storage snapshots. Calls run as the invoking user and respect that user's product permissions.
- `src/frontend/index.tsx`: readiness score, SoD and window results, evidence checklist, framework selector, linked release metadata, and packet publishing.
- `src/mcp/server.ts`: typed MCP-like tool definitions and deterministic dispatch for readiness, SoD, and packet export.
- `tests/compliance.test.ts`: offline Node test runner coverage for the rule engine, packet hash, action handlers, and MCP dispatch.

## Change record setup

The resolver reads Jira's standard issue summary, reporter and priority, plus Jira remote links. Link titles containing `SOP` or `test plan` are treated as evidence only after the linked Confluence page is readable to the acting user. The remaining control fields come from the Jira issue property `compliancepulse-change-record`, whose `value` must follow this shape:

```json
{
  "authorId": "jira-account-id-of-change-author",
  "approverId": "jira-account-id-of-independent-approver",
  "deployerId": "jira-account-id-of-deployer",
  "riskTier": "high",
  "evidence": {
    "rollbackPlan": "Restore the pre-change database snapshot and replay the journal.",
    "securitySignoff": true
  },
  "window": {
    "changeAt": "2026-12-12T10:00:00.000Z",
    "freezeWindows": [],
    "regulatedWindows": []
  }
}
```

The full author/approver/deployer identities are explicit so missing workflow metadata fails closed. The Jira issue reporter is used as `authorId` only when the property omits it. Priority is mapped conservatively to a default risk tier. `changeAt` is required; an absent or invalid timestamp blocks readiness. Window endpoints use ISO-8601 timestamps and half-open intervals `[start, end)`. A non-empty `regulatedWindows` list acts as an allow-list; every freeze interval denies a change.

Add Confluence SOP and test-plan pages as Jira remote links. Give the invoking user permission to read those pages and create a page in the destination space. An absent issue property or unreadable evidence remains incomplete rather than being inferred as approved.

Teamwork Graph reads pull requests linked to the Jira issue through Atlassian's linked-work relationship. Graph data can be empty when there is no linked PR, the user's permissions filter it, or the site admin has not granted the graph scopes. No Bitbucket data is invented from issue text.

## Offline tests

Requires Node.js 22.18+ (Node 24 recommended). Tests use Node's built-in test runner and native TypeScript type stripping; `npm test` does not install packages or make network requests. `--test-isolation=none` keeps the test runner in-process for restricted environments that deny Node worker spawning.

```sh
npm test
```

Forge dependencies are declared in `package.json`. Install them when preparing a Forge deployment:

```sh
npm install
```

## Forge deploy and install

Prerequisites: Node.js 24, npm, the Forge CLI, and an Atlassian developer site with Jira and Confluence. From this project directory:

```sh
npm install -g @forge/cli@latest
forge login
npm install
forge register CompliancePulse
forge lint
forge deploy -e development
forge install --site YOUR-SITE.atlassian.net --product jira --environment development
```

`forge register CompliancePulse` assigns and writes the real Forge app ID into `manifest.yml` (the checked-in UUID is a registration placeholder). The Jira app is the required app. Once installed in Jira, connect the optional Confluence app for the same site from Atlassian Administration, or run:

```sh
forge install --site YOUR-SITE.atlassian.net --product confluence --environment development
```

Approve the requested Jira, Confluence, Storage, Rovo and Teamwork Graph scopes during installation. To use MCP from an external client, an organization/site admin must enable the app's tools under **Atlassian Administration → Apps → Sites → Connected apps → CompliancePulse**. Configure the remote MCP endpoint as `https://mcp.atlassian.com/forge/APP_UUID`, using the UUID portion of the registered `app.id`; the MCP service is an Atlassian-hosted Forge preview feature. The Rovo MCP module exposes the three declared action keys to Rovo Studio and eligible external MCP clients.

For a later update, rerun `forge deploy -e development`; reinstall only when the CLI requests it after scope or compatibility changes. Promote to production only after validating the Jira property schema, permissions, control mappings, and Confluence storage behavior in a representative test site.
