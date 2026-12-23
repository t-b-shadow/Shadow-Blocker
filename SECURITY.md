# Security Policy

## Supported Versions

| Version | Supported |
| :--- | :--- |
| `1.1.x` | Yes |
| `1.0.x` | Upgrade to `1.1.x` |

## Reporting a Vulnerability

Please **do not** open a public GitHub issue for security vulnerabilities (such as privilege escalation across extension messaging, CSP bypasses, rule-parser injection, or unsafe DOM handling in content scripts).

Instead, report vulnerabilities privately through GitHub Security Advisories:

- **Private Advisory Form:** https://github.com/t-b-shadow/Shadow-Blocker/security/advisories/new

Please include:
1. A clear description of the vulnerability and its potential impact.
2. Reproduction steps or a minimal proof-of-concept page/filter rule.
3. Browser version (`Chrome` / `Firefox`) and Shadow Blocker version.

## Reporting Malicious Domains or False-Positive Security Interstitials

- If a malicious phishing/malware site is bypassing Shadow Blocker, please report it directly to upstream security list maintainers (**URLHaus** / **Phishing Filter** listed in [THIRD_PARTY_NOTICES.md](THIRD_PARTY_NOTICES.md)) or open a Filter Issue.
- All extension code strictly avoids `eval()`, `new Function()`, and arbitrary remote code execution.
