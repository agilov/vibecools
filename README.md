<p align="center">
  <a href="https://vibecools.dev">
    <img src="./assets/vibecools-logo.svg" width="84" height="84" alt="Vibecools logo" />
  </a>
</p>

<h1 align="center">Vibecools</h1>

<p align="center">
  <strong>Living, agent-crafted dev tools & isolated AI chat — floating right inside Vite DevTools.</strong>
</p>

<p align="center">
  <a href="https://vibecools.dev">Website</a> ·
  <a href="#quick-start">Quick Start</a> ·
  <a href="#writing-tools">Writing Tools</a> ·
  <a href="#architecture">Architecture</a> ·
  <a href="./SECURITY.md">Security</a>
</p>

<p align="center">
  <img src="https://img.shields.io/badge/version-0.0.1--alpha-a78bfa?style=flat-square" alt="Alpha 0.0.1" />
  <img src="https://img.shields.io/badge/vite-8%2B-41d1ff?style=flat-square&logo=vite&logoColor=white" alt="Vite 8+" />
  <img src="https://img.shields.io/badge/protocol-ACP%20%2B%20MCP-8b5cf6?style=flat-square" alt="ACP + MCP" />
  <img src="https://img.shields.io/badge/license-MIT-34d399?style=flat-square" alt="MIT License" />
</p>

---

## Why Vibecools?

Every web project accumulates bespoke debugging chores: switching themes, mocking subscription tiers, seeding local test data, testing mobile breakpoints without losing React state, or inspecting live DOM elements.

**Vibecools** turns your Vite dev server into a **programmable control deck** powered by your local AI coding agent:

- **Agent-crafted `.vibecools/` tools** — Ask in chat (*"make a tool to switch user plans"* or `/vibecool-new`) and the agent writes a typed `.tool.tsx` (+ optional `.server.ts` Node action) that hot-reloads straight into your Tools deck with zero page reload.
- **Local vs. Shared by design** — `.vibecools/local/` is gitignored for personal hacks; `.vibecools/shared/` is committed for the whole team. Flip any tool between `local` and `shared` in one click.
- **Built-in Live Page MCP (`vite-page`)** — Your agent sees the exact tab you're looking at, reads DOM/console errors, captures clean screenshots (excluding DevTools overlays), and drives a visible animated cursor across your app — no external headless browser needed.
- **Isolated & Crash-Proof** — Runs inside an isolated floating `iframe` outside your app's `#root`, surviving React crashes and `⌘R` reloads. Folds into a `32×32` floating crystal (`⌘.` / `Ctrl+.` / `Esc` / double-click header).
- **Full ACP Chat Experience** — Powered by the [Agent Client Protocol](https://agentclientprotocol.com/) (`agy acp` today; `claude` & `codex` adapters next) with multi-thread conversations persisted across dev-server restarts, inline DOM element chips (`⌘+Click` multi-select), `@file` mentions, `/` slash-command autocomplete with argument hints, voice notes, queued messages, and live plan checklists.

---

## Quick Start

```bash
pnpm add -D vibecools
```

Add `vibecools()` to your `vite.config.ts`:

```ts
import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';
import { vibecools } from 'vibecools';

export default defineConfig({
  devtools: { apply: 'serve' },
  plugins: [react(), vibecools()],
});
```

Start your dev server (`pnpm dev`), click the **Vibecools** crystal in Vite DevTools (or press `⌘.` / `Ctrl+.`), and start building tools.

> **Production safe:** Vibecools uses `apply: 'serve'` — zero bytes are shipped in `vite build`.

---

## Writing Tools

Tools live in `.vibecools/local/` (gitignored) or `.vibecools/shared/` (committed):

```tsx
// .vibecools/shared/page-theme.tool.tsx
import { defineTool, useState } from 'virtual:vibecools-sdk';

export default defineTool({
  id: 'page-theme',
  title: 'Page Theme',
  description: 'Toggle the host page color scheme live without reloading.',
  category: 'UI',
  render(ctx) {
    const [theme, setTheme] = useState<'auto' | 'dark' | 'light'>('auto');

    const apply = (next: 'auto' | 'dark' | 'light') => {
      setTheme(next);
      const el = ctx.page.document?.documentElement;
      if (el) el.style.colorScheme = next === 'auto' ? '' : next;
      ctx.log('set_theme', { theme: next });
    };

    return (
      <ctx.ui.Row gap={6}>
        {(['auto', 'dark', 'light'] as const).map((m) => (
          <ctx.ui.Button key={m} variant={theme === m ? 'primary' : 'default'} onClick={() => apply(m)}>
            {m}
          </ctx.ui.Button>
        ))}
      </ctx.ui.Row>
    );
  },
});
```

Need Node.js / database / filesystem access? Add a sibling `*.server.ts` file and call it via `ctx.server.call('myAction', payload)` — Vite loads it via `ssrLoadModule` with instant HMR.

---

## Architecture

Vibecools separates the framework-agnostic runtime from the Vite adapter so future adapters (Next.js, Webpack, standalone CLI proxy) share the exact same core:

```
src/
├── core/      # Pure Node.js: ACP sessions, ThreadRegistry, Live Page MCP, VibecoolsManager, security
├── vite/      # Thin Vite plugin adapter + host floating shell & DOM picker
├── panel/     # Isolated React 19 Chat + Tools UI & virtual:vibecools-sdk
└── index.ts   # Public library entrypoint
```

---

## Roadmap

- [x] Isolated floating shell, DOM element chips, `@file` mentions, `/` slash autocomplete, voice notes
- [x] Built-in `vite-page` MCP with animated cursor & clean screenshots
- [x] Multi-thread conversations persisted across dev-server restarts (`session/resume` + `session/load`)
- [x] `.vibecools/{local,shared}` live tool deck with drag-and-drop ordering & `*.server.ts` RPC
- [x] Per-server ephemeral auth token + Origin/CSRF + path-traversal hardening
- [ ] Pre-built standalone panel bundle (zero React requirement for Vue / Svelte / Solid projects)
- [ ] Additional ACP providers (`claude-agent-acp`, `codex-acp`) & universal `config_option` controls
- [ ] Standalone CLI proxy (`npx vibecools --proxy http://localhost:3000`) for non-Vite servers

---

## License

[MIT](./LICENSE) © 2026 Roman Agilov

---

*Vibecools is an independent open-source project and is not affiliated with, endorsed by, or sponsored by Anthropic, OpenAI, or Google.*
