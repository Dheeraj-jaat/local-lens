# Security Policy

## Threat model and controls

LocalLens assumes webpages and model output are hostile. It assumes the user controls loopback Ollama; a LAN endpoint expands trust to that machine. Threats include prompt injection, malicious metadata, hallucination, unsafe output, privilege confusion, unintended page access, endpoint substitution, persistence, and dependency compromise.

- Extraction is user-initiated; no persistent content script exists. HTTP/HTTPS host access is granted at installation so a persistent side panel can follow tab changes without repeated permission failures.
- Permissions are `scripting`, `storage`, and `sidePanel`. `scripting` injects the bounded extractor only after a summary click; HTTP/HTTPS host access supplies the active page's URL.
- Endpoint validation allows loopback or private-address ranges only.
- Source has untrusted-data delimiters, no tools or extension privileges, and cannot choose destinations.
- Output is JSON/schema/citation validated and rendered by React as text. There is no raw HTML, remote code, `eval`, or returned-command execution.
- Page bodies and summaries are not persisted. Diagnostics omit source text.
- The CSP permits packaged scripts only. Generation is cancellable and sequential.

Controls reduce prompt-injection risk; they cannot guarantee every model ignores every malicious string. Citations are traceability pointers, not external verification.

## Known limitations and reporting

Ollama browser-origin access may need user configuration. Required HTTP/HTTPS host access increases impact if the extension itself is compromised, though LocalLens registers no always-on content script and performs no background extraction. Other local processes can impersonate or access unauthenticated loopback Ollama. Private-IP validation does not authenticate a LAN machine. Extraction heuristics can select misleading source material. A compromised browser, dependency, or model runner is outside this boundary.

Report issues privately to the project maintainer. Do not include page text, credentials, profiles, or model data. Include version, browser, OS, public-content reproduction steps, and sanitized diagnostics. This source-only release has no hosted disclosure endpoint.
