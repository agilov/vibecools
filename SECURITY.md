# Security Policy

## Threat Model & Local Dev Protections

Vibecools runs **strictly during local development** (`apply: 'serve'` in Vite — zero bytes are bundled into production builds). Because Vibecools bridges a local browser tab with a local ACP coding agent and optional `.vibecools/*.server.ts` Node.js actions, we enforce multiple layers of local defense:

1. **Per-Server Ephemeral Secret Token**: Each Vite dev server instance generates a 192-bit random token (`crypto.randomBytes(24)`). Every `/__vibecools/api/*` and `/__vibecools/mcp` request must present this token via the `x-vibecools-token` header (or `?token=` for SSE/MCP).
2. **Origin & Fetch Metadata Validation**: Requests with non-localhost `Origin` headers or cross-site `Sec-Fetch-Site` headers are rejected with `403 Forbidden`, preventing arbitrary websites in other browser tabs from triggering local actions (CSRF / DNS rebinding).
3. **Same-Origin `postMessage`**: Host ↔ iframe messaging is pinned to `window.location.origin`.
4. **Path Traversal Guards**: All `.vibecools/` file operations (`run`, `move`, `delete`) verify that resolved paths remain strictly inside `.vibecools/`.

## Reporting a Vulnerability

Please report security issues privately via [GitHub Security Advisories](https://github.com/agilov/vibecools/security/advisories/new) instead of opening a public issue.
