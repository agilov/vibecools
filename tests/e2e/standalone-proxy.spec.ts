import http from 'node:http';
import { expect, test } from '@playwright/test';
import { startStandaloneProxy } from '../../src/cli';

test.describe('Standalone CLI Proxy & Pre-built Panel', () => {
  test('proxies any non-Vite HTML server, injects shell, opens pre-built panel and loads .vibecools tools', async ({
    page,
  }) => {
    const upstream = http.createServer((_req, res) => {
      res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
      res.end('<!doctype html><html><body><main><h1 id="upstream-h1">Non-Vite App</h1></main></body></html>');
    });
    await new Promise<void>((resolve) => upstream.listen(0, '127.0.0.1', resolve));
    const upAddr = upstream.address();
    const upPort = upAddr && typeof upAddr === 'object' ? upAddr.port : 0;

    const proxy = await startStandaloneProxy({
      targetUrl: `http://127.0.0.1:${upPort}`,
      port: 0,
      cwd: process.cwd(),
    });
    const proxyAddr = proxy.address();
    const proxyPort = proxyAddr && typeof proxyAddr === 'object' ? proxyAddr.port : 0;

    try {
      await page.goto(`http://127.0.0.1:${proxyPort}/`);
      await expect(page.locator('#upstream-h1')).toHaveText('Non-Vite App');

      const launcher = page.locator('[data-vite-claude-picker="standalone-launcher"]');
      await expect(launcher).toBeVisible();
      await launcher.click();

      const shell = page.locator('[data-vite-claude-picker="shell"]');
      await expect(shell).toBeVisible();

      const frame = page.frameLocator('iframe[data-vite-claude-picker="iframe"]');
      await expect(frame.locator('.dt-shell')).toBeVisible({ timeout: 15_000 });

      // Switch to Tools tab and verify dynamically transpiled .vibecools tools render inside the pre-built panel
      await page.locator('[data-vite-claude-picker="tools-btn"]').click();
      await expect(frame.locator('.vc-panel')).toBeVisible({ timeout: 10_000 });
      await expect(frame.locator('.vc-compact-tile, .vc-card').first()).toBeVisible({ timeout: 10_000 });
    } finally {
      proxy.close();
      upstream.close();
    }
  });
});
