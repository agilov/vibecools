import { expect, test } from '@playwright/test';
import { execSync } from 'node:child_process';
import { readdirSync, readFileSync, rmSync } from 'node:fs';
import path from 'node:path';
import { openVibecoolsPanel } from './helpers/vibecools';

test.describe('Security & Transport Hardening', () => {
  test('rejects unauthenticated requests to API and MCP endpoints', async ({ page }) => {
    await openVibecoolsPanel(page);

    const noTokenThreads = await page.request.get('/__vibecools/api/tools');
    expect(noTokenThreads.status()).toBe(403);

    const wrongTokenThreads = await page.request.get('/__vibecools/api/tools', {
      headers: { 'x-vibecools-token': 'invalid-token-value' },
    });
    expect(wrongTokenThreads.status()).toBe(403);

    const noTokenMcp = await page.request.post('/__vibecools/mcp', {
      data: { jsonrpc: '2.0', id: 1, method: 'tools/list' },
    });
    expect(noTokenMcp.status()).toBe(403);

    const noTokenRunTool = await page.request.post('/__vibecools/api/tools/run', {
      data: { toolId: 'page-theme', action: 'ping' },
    });
    expect(noTokenRunTool.status()).toBe(403);
  });

  test('rejects cross-origin and cross-site requests even with valid session token', async ({ page }) => {
    const { token } = await openVibecoolsPanel(page);

    // Valid token + localhost origin succeeds
    const validRes = await page.request.get('/__vibecools/api/tools', {
      headers: { 'x-vibecools-token': token },
    });
    expect(validRes.status()).toBe(200);

    // Foreign Origin header is blocked
    const evilOriginRes = await page.request.get('/__vibecools/api/tools', {
      headers: {
        'x-vibecools-token': token,
        Origin: 'https://evil.example',
      },
    });
    expect(evilOriginRes.status()).toBe(403);

    // Sec-Fetch-Site: cross-site is blocked
    const crossSiteRes = await page.request.get('/__vibecools/api/tools', {
      headers: {
        'x-vibecools-token': token,
        'Sec-Fetch-Site': 'cross-site',
      },
    });
    expect(crossSiteRes.status()).toBe(403);

    // Foreign Origin on MCP endpoint is also blocked
    const evilMcpRes = await page.request.post(`/__vibecools/mcp?token=${encodeURIComponent(token)}`, {
      headers: { Origin: 'https://attacker.tld' },
      data: { jsonrpc: '2.0', id: 1, method: 'tools/list' },
    });
    expect(evilMcpRes.status()).toBe(403);
  });

  test('blocks path traversal attempts in tool deletion and server actions', async ({ page }) => {
    const { token } = await openVibecoolsPanel(page);

    const delTraversal = await page.request.post('/__vibecools/api/tools/delete', {
      headers: { 'x-vibecools-token': token },
      data: { toolId: '../../package.json' },
    });
    const delBody = (await delTraversal.json()) as { ok?: boolean };
    expect(delBody.ok).toBe(false);

    const runTraversal = await page.request.post('/__vibecools/api/tools/run', {
      headers: { 'x-vibecools-token': token },
      data: { toolId: '../../vite.config', action: 'default' },
    });
    expect(runTraversal.ok()).toBe(false);
  });

  test('production bundle contains zero vibecools code or session tokens', async ({}, testInfo) => {
    // Only need to verify the static app production build once (on chromium project)
    test.skip(testInfo.project.name !== 'chromium', 'Build output is browser-independent');

    const distDir = path.resolve(process.cwd(), 'dist-prod-test');
    try {
      execSync('npx vite build --outDir dist-prod-test', { cwd: process.cwd(), stdio: 'pipe' });
      const files: string[] = [];
      const walk = (dir: string) => {
        for (const entry of readdirSync(dir, { withFileTypes: true })) {
          const full = path.join(dir, entry.name);
          if (entry.isDirectory()) walk(full);
          else files.push(full);
        }
      };
      walk(distDir);
      expect(files.length).toBeGreaterThan(0);

      for (const file of files) {
        const content = readFileSync(file, 'utf8');
        expect(content).not.toContain('__VIBECOOLS_TOKEN__');
        expect(content).not.toContain('/__vibecools/api');
        expect(content).not.toContain('data-vite-claude-picker');
      }
    } finally {
      rmSync(distDir, { recursive: true, force: true });
    }
  });
});
