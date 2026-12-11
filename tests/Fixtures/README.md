# Test fixtures

JSON snapshots of typical Graph / EXO / Intune responses, used by mocked-cmdlet tests so the existing collectors can be tested without a live tenant.

## Layout

```
tests/Fixtures/
├── Graph/         Microsoft Graph API responses (Get-MgUser, Get-MgSubscribedSku, etc.)
├── Exchange/      Exchange Online cmdlet outputs (Get-OrganizationConfig, Get-Mailbox, etc.)
├── Intune/        Microsoft Graph DeviceManagement responses
├── Network/       Hyper-V host snapshots, UniFi site data, FortiGate and SonicWall API responses and config exports
└── Reports/       Full-tenant fixtures used by end-to-end report tests
```

## Naming convention

`<resource>-<scenario>.json` — for example:

- `Graph/users-empty.json` — empty tenant, zero users
- `Graph/users-normal.json` — 5-10 users with realistic property mix
- `Graph/users-throttled.json` — represents a 429 throttle response (used to test retry behavior)
- `Graph/users-missing-permission.json` — represents a 403 (used to test the `Unknown` status path)

### Baseline package fixtures (`Intune/*.example`)

`Intune/baseline-*-synthetic.*.example` feed the Intune baseline importer and drift tests. They are invented from scratch: made-up setting ids, repeating-digit GUIDs, and no benchmark text. Real benchmark exports (CIS Build Kits, STIG packages) are licensed and must never be added here. The `.example` extension keeps them from being mistaken for a real export; a test copies one into `TestDrive` under `.json` or `.xml` before importing it.

### Network and hypervisor fixtures (`Network/`)

`Network/*-synthetic.*` and `Network/hyperv-snapshot-*.json` feed the network posture collector tests (`tests/Network`). They are invented from scratch, not captured from a device:

- Addresses come from the documentation ranges (`192.0.2.0/24`, `198.51.100.0/24`, `203.0.113.0/24`), MAC addresses from `00:00:5e:00:53:xx`, and serial numbers start with `SYNTH`.
- Every value that would be a secret on a real device (a Wi-Fi passphrase, a password hash, a private key, a shared secret, an API token) contains the marker `SYNTHETIC-SECRET`. The tests assert that the marker never appears in a collector's report, warnings or errors, so keep the marker on any secret-like value you add.
- `fortigate-api-synthetic.json` and `sonicwall-api-synthetic.json` hold one response per request path; the tests answer a mocked `Invoke-RestMethod` from them.
- `sonicwall-settings-synthetic.exp.txt` lists the key=value pairs of a settings export one per line so it can be reviewed. A real `.exp` file is those pairs joined by `&` and base64-encoded; the test builds that in `TestDrive`.

Never add a real configuration backup, settings export or controller response here, even a redacted one: they carry credentials, keys and network layout.

## Loading a fixture

```powershell
BeforeAll {
    . (Join-Path $PSScriptRoot '../../src/M365-Assess/Entra/Get-MfaReport.ps1')

    # Load a fixture file. $PSScriptRoot resolves to tests/<Domain>/.
    $fixturePath = Join-Path $PSScriptRoot '../Fixtures/Graph/users-normal.json'
    $script:users = Get-Content $fixturePath -Raw | ConvertFrom-Json
}

Describe 'Get-MfaReport' {
    It 'should classify users by MFA strength' {
        Mock Get-MgUser { return $script:users }
        $result = Get-MfaReport
        $result | Should -Not -BeNullOrEmpty
    }
}
```

## Why fixtures vs. inline mocks

Inline `Mock Get-MgUser { return @(@{...}, @{...}) }` is fine for one-off tests, but:

- **Real-shape coverage**: fixtures use the actual property names + types Graph returns (PascalCase, GUID strings, DateTime serializations). Inline mocks tend to drift toward simpler PowerShell-friendly shapes.
- **Reusability**: one fixture file feeds N tests. Editing the canonical "what does a normal tenant's user list look like" lives in one place.
- **Cross-platform CI** (B6 #777): the smoke lane on ubuntu/macos can run report-generation tests against checked-in fixtures without needing live-tenant access.
- **Per-scenario testing**: switching from `users-normal.json` to `users-throttled.json` in a single line lets a test exercise different error paths without rewriting the mock setup.

## Line endings

`.gitattributes` pins `tests/Fixtures/**/*.json` to LF so JSON parsing and any SHA-based comparisons stay deterministic across Windows / Linux / macOS runners.

## Adding a new fixture

1. Decide which API + scenario the fixture represents
2. Capture a real response (or hand-author one based on Microsoft Learn API docs) — strip any tenant-specific identifiers, replace with `00000000-0000-0000-0000-000000000000`-style placeholders
3. Pretty-print the JSON for review (`ConvertTo-Json -Depth 10`) and commit
4. Update at least one test to use it; verify with `Invoke-Pester`
5. Reference the fixture from `docs/TESTING.md`'s fixtures section if it represents a new error-path category

## Related

- [`docs/TESTING.md`](../../docs/TESTING.md) — testing conventions, including fixture pattern
- B6 #777 (cross-platform smoke lane) consumes fixtures for tenant-free report generation
- C5 #784 (behavioral tests) — behavior tests assert invariants across all collectors; some use fixtures for repeatable inputs
