# Contributing to Vibecools

Thanks for your interest in contributing to **Vibecools**!

## Development Setup

```bash
pnpm install
pnpm dev
```

Open `http://localhost:5173`, click the Vibecools crystal icon in Vite DevTools (or press `⌘.` / `Ctrl+.`), and start hacking.

## Repository Structure

- `src/core/` — Framework-agnostic ACP client, thread registry, live page MCP server, Vibecools manager, and local security guards (zero Vite dependency).
- `src/vite/` — Thin Vite plugin adapter (`vibecools()`) and host-page floating shell / DOM picker.
- `src/panel/` — Isolated React 19 chat + Tools panel UI and `virtual:vibecools-sdk`.
- `playground/` — Local demo React app.
- `.vibecools/shared/` — Example shared project tools.
- `site/` — Static landing page for `vibecools.dev`.

## Verification

Before opening a pull request, make sure typecheck and build pass:

```bash
pnpm build
```
