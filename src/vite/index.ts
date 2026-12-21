/// <reference types="@vitejs/devtools-kit" />
import { readdirSync, readFileSync, watch } from 'node:fs';
import type { IncomingMessage, ServerResponse } from 'node:http';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import type { Plugin, ViteDevServer } from 'vite';
import { VitePageMcpServer } from '../core/page-mcp-server.ts';
import { detectProvidersStatus, pickDefaultProviderId } from '../core/providers.ts';
import { createSessionToken, verifyLocalRequest } from '../core/security.ts';
import { ThreadRegistry } from '../core/thread-registry.ts';
import {
  API_BASE,
  PICKER_CHANNEL_NAME,
  type ElementContext,
  type FileAttachment,
  type ServerEvent,
  type UserMessageSegment,
} from '../core/types.ts';
import { VibecoolsManager } from '../core/vibecools-manager.ts';
import { getHostPickerScript } from './host-script.ts';

export interface VibecoolsPluginOptions {
  /** Default ACP provider ID (defaults to 'agy') */
  provider?: string;
}

const VIRTUAL_SDK_ID = 'virtual:vibecools-sdk';
const RESOLVED_SDK_ID = '\0virtual:vibecools-sdk';
const VIRTUAL_REGISTRY_ID = 'virtual:vibecools-registry';
const RESOLVED_REGISTRY_ID = '\0virtual:vibecools-registry';

async function readJsonBody<T>(req: IncomingMessage): Promise<T> {
  const chunks: Buffer[] = [];
  for await (const chunk of req) {
    chunks.push(typeof chunk === 'string' ? Buffer.from(chunk) : chunk);
  }
  const raw = Buffer.concat(chunks).toString('utf8').trim();
  if (!raw) return {} as T;
  return JSON.parse(raw) as T;
}

const IGNORED_DIRS = new Set([
  'node_modules',
  '.git',
  'dist',
  'build',
  '.vite',
  '.next',
  '.nuxt',
  'coverage',
  '.turbo',
  '.cache',
]);

interface IndexedProjectFile {
  path: string;
  name: string;
  uri: string;
}

function createProjectFileIndex(rootDir: string): () => IndexedProjectFile[] {
  let cached: IndexedProjectFile[] = [];
  let cachedAt = 0;

  return () => {
    const now = Date.now();
    if (cached.length > 0 && now - cachedAt < 5000) {
      return cached;
    }
    const results: IndexedProjectFile[] = [];
    const walk = (dir: string, relPrefix: string) => {
      if (results.length >= 2000) return;
      let entries;
      try {
        entries = readdirSync(dir, { withFileTypes: true });
      } catch {
        return;
      }
      for (const entry of entries) {
        if (results.length >= 2000) break;
        if (entry.name.startsWith('.') && entry.name !== '.env' && entry.name !== '.env.local') {
          if (entry.isDirectory()) continue;
        }
        if (entry.isDirectory()) {
          if (IGNORED_DIRS.has(entry.name)) continue;
          walk(path.join(dir, entry.name), relPrefix ? `${relPrefix}/${entry.name}` : entry.name);
        } else if (entry.isFile()) {
          const relPath = relPrefix ? `${relPrefix}/${entry.name}` : entry.name;
          results.push({
            path: relPath,
            name: entry.name,
            uri: pathToFileURL(path.join(dir, entry.name)).href,
          });
        }
      }
    };
    walk(rootDir, '');
    cached = results;
    cachedAt = now;
    return results;
  };
}

function sendJson(res: ServerResponse, statusCode: number, data: unknown): void {
  res.statusCode = statusCode;
  res.setHeader('Content-Type', 'application/json; charset=utf-8');
  res.end(JSON.stringify(data));
}

export function vibecools(_options: VibecoolsPluginOptions = {}): Plugin {
  let registry: ThreadRegistry | null = null;
  let pageMcp: VitePageMcpServer | null = null;
  let vibecoolsMgr: VibecoolsManager | null = null;
  let pluginRootDir = process.cwd();
  let cleanupRegistered = false;
  const sessionToken = createSessionToken();

  const ensureRegistry = (
    cwd: string,
    getMcpUrl: () => string | null,
    mcpServer: VitePageMcpServer,
  ) => {
    if (!registry) {
      registry = new ThreadRegistry(cwd, getMcpUrl, (threadId) => {
        mcpServer.unbindThread(threadId);
      });
    }
    if (!cleanupRegistered) {
      cleanupRegistered = true;
      const onExit = () => {
        registry?.dispose();
        pageMcp?.dispose();
      };
      process.once('SIGINT', onExit);
      process.once('SIGTERM', onExit);
      process.once('exit', onExit);
    }
    return registry;
  };

  return {
    name: 'vite-plugin-vibecools',
    apply: 'serve',

    config() {
      return {
        server: {
          watch: {
            ignored: ['**/.vibecools/**'],
          },
        },
      };
    },

    configResolved(config) {
      pluginRootDir = config.root;
      if (!vibecoolsMgr) {
        vibecoolsMgr = new VibecoolsManager(config.root);
      }
    },

    resolveId(id) {
      if (id === VIRTUAL_SDK_ID) return RESOLVED_SDK_ID;
      if (id === VIRTUAL_REGISTRY_ID || id.startsWith(VIRTUAL_REGISTRY_ID + '?')) {
        return `\0${id}`;
      }
      return null;
    },

    load(id) {
      if (id === RESOLVED_SDK_ID) {
        const sdkAbs = path.join(pluginRootDir, 'src', 'panel', 'vibecools-sdk.tsx');
        return `export * from ${JSON.stringify(sdkAbs)};\n`;
      }
      if (id === RESOLVED_REGISTRY_ID || id.startsWith(RESOLVED_REGISTRY_ID + '?')) {
        const mgr = vibecoolsMgr ?? new VibecoolsManager(pluginRootDir);
        return mgr.generateRegistryModuleCode();
      }
      return null;
    },

    handleHotUpdate({ file, server }) {
      const mgr = vibecoolsMgr ?? new VibecoolsManager(pluginRootDir);
      if (file.startsWith(mgr.getBaseDir())) {
        const regMod = server.moduleGraph.getModuleById(RESOLVED_REGISTRY_ID);
        if (regMod) server.moduleGraph.invalidateModule(regMod);
        const fileMod = server.moduleGraph.getModuleById(file);
        if (fileMod) server.moduleGraph.invalidateModule(fileMod);
        server.ws.send({
          type: 'custom',
          event: 'vibecools:updated',
          data: { tools: mgr.listTools() },
        });
        // Prevent Vite from triggering a full-page reload; ToolsPanel hot-reloads the registry in place
        return [];
      }
      return undefined;
    },

    devtools: {
      setup(ctx) {
        ctx.docks.register({
          id: 'vibecools',
          title: 'Vibecools',
          icon: '/__vibecools/logo.svg',
          type: 'action',
          action: {
            importFrom: '/__vibecools/dock-action.js',
          },
        });
      },
    },

    transformIndexHtml: {
      order: 'pre',
      handler(html, ctx) {
        // Inject the ephemeral session token into the isolated panel HTML
        if (ctx.path.includes('devtools-panel.html')) {
          return [
            {
              tag: 'script',
              children: `window.__VIBECOOLS_TOKEN__ = ${JSON.stringify(sessionToken)};`,
              injectTo: 'head-prepend',
            },
          ];
        }
        // Inject the minimal try/catch host shell & DOM picker ONLY on the host app page
        return [
          {
            tag: 'script',
            attrs: { type: 'module', 'data-vite-claude-picker': 'true' },
            children: getHostPickerScript(sessionToken),
            injectTo: 'body',
          },
        ];
      },
    },

    configureServer(server: ViteDevServer) {
      const mcpServer = new VitePageMcpServer();
      pageMcp = mcpServer;
      const vibecools = vibecoolsMgr ?? new VibecoolsManager(server.config.root);
      vibecoolsMgr = vibecools;
      mcpServer.setVibecoolsManager(vibecools);

      // Watch .vibecools/ with our own fs.watch (Vite ignores .vibecools/** so adding/removing
      // tools never triggers a disruptive full-page reload on the host app or panel iframe)
      vibecools.ensureDirs();
      const vibecoolsDir = vibecools.getBaseDir();
      let toolsNotifyTimer: ReturnType<typeof setTimeout> | null = null;
      const notifyToolsChanged = (changedAbsPath?: string) => {
        if (toolsNotifyTimer) clearTimeout(toolsNotifyTimer);
        toolsNotifyTimer = setTimeout(() => {
          toolsNotifyTimer = null;
          const regMod = server.moduleGraph.getModuleById(RESOLVED_REGISTRY_ID);
          if (regMod) {
            server.moduleGraph.invalidateModule(regMod);
          }
          if (changedAbsPath) {
            const fileMod = server.moduleGraph.getModuleById(changedAbsPath);
            if (fileMod) server.moduleGraph.invalidateModule(fileMod);
          }
          server.ws.send({
            type: 'custom',
            event: 'vibecools:updated',
            data: { tools: vibecools.listTools() },
          });
        }, 60);
      };

      let toolsFsWatcher: ReturnType<typeof watch> | null = null;
      try {
        toolsFsWatcher = watch(vibecoolsDir, { recursive: true }, (_eventType, filename) => {
          const abs = filename ? path.join(vibecoolsDir, String(filename)) : undefined;
          notifyToolsChanged(abs);
        });
      } catch {
        server.watcher.add(vibecoolsDir);
        server.watcher.on('add', (p) => { if (p.startsWith(vibecoolsDir)) notifyToolsChanged(p); });
        server.watcher.on('unlink', (p) => { if (p.startsWith(vibecoolsDir)) notifyToolsChanged(p); });
        server.watcher.on('change', (p) => { if (p.startsWith(vibecoolsDir)) notifyToolsChanged(p); });
      }

      const getMcpUrl = (): string | null => {
        const addr = server.httpServer?.address();
        const port =
          addr && typeof addr === 'object' && addr.port
            ? addr.port
            : (server.config.server.port ?? 5173);
        return `http://localhost:${port}/__vibecools/mcp?token=${encodeURIComponent(sessionToken)}`;
      };

      const threadRegistry = ensureRegistry(server.config.root, getMcpUrl, mcpServer);
      const getProjectFiles = createProjectFileIndex(server.config.root);

      server.httpServer?.once('close', () => {
        toolsFsWatcher?.close();
        threadRegistry.dispose();
        mcpServer.dispose();
        registry = null;
        pageMcp = null;
      });

      server.middlewares.use(async (req, res, next) => {
        const url = req.url?.split('?')[0];
        if (!url) {
          return next();
        }

        if (url === '/__vibecools/mcp') {
          if (!verifyLocalRequest(req, sessionToken)) {
            sendJson(res, 403, { ok: false, error: 'Forbidden' });
            return;
          }
          await mcpServer.handleMcpHttpRequest(req, res);
          return;
        }

        if (req.method === 'GET' && url === '/__vibecools/logo.svg') {
          res.statusCode = 200;
          res.setHeader('Content-Type', 'image/svg+xml; charset=utf-8');
          res.setHeader('Cache-Control', 'no-cache');
          try {
            res.end(readFileSync(path.join(pluginRootDir, 'assets', 'vibecools-logo.svg'), 'utf8'));
          } catch {
            res.statusCode = 404;
            res.end();
          }
          return;
        }

        if (req.method === 'GET' && url === '/__vibecools/dock-action.js') {
          res.statusCode = 200;
          res.setHeader('Content-Type', 'application/javascript; charset=utf-8');
          res.setHeader('Cache-Control', 'no-cache');
          res.end(`
export default function toggleVibecools(ctx) {
  try {
    const ch = new BroadcastChannel(${JSON.stringify(PICKER_CHANNEL_NAME)});
    ch.postMessage({ type: 'shell:toggle' });
    setTimeout(() => ch.close(), 50);
    setTimeout(() => {
      try {
        ctx?.docks?.switchEntry?.(null);
      } catch {}
    }, 0);
  } catch (err) {
    console.warn('[vibecools] toggle failed:', err);
  }
}
`);
          return;
        }

        if (!url.startsWith(API_BASE)) {
          return next();
        }

        if (!verifyLocalRequest(req, sessionToken)) {
          sendJson(res, 403, { ok: false, error: 'Forbidden' });
          return;
        }

        const route = url.slice(API_BASE.length);

        if (req.method === 'GET' && route === '/bridge') {
          const parsedUrl = new URL(req.url || '/', 'http://localhost');
          const tabId = parsedUrl.searchParams.get('tabId') || undefined;
          const pageUrl = parsedUrl.searchParams.get('url') || undefined;
          const title = parsedUrl.searchParams.get('title') || undefined;
          const vw = Number(parsedUrl.searchParams.get('vw') || 0) || undefined;
          const vh = Number(parsedUrl.searchParams.get('vh') || 0) || undefined;
          mcpServer.registerBridgeClient(req, res, {
            tabId,
            url: pageUrl,
            title,
            width: vw,
            height: vh,
          });
          return;
        }

        if (req.method === 'POST' && (route === '/bridge-meta' || route === '/bridge-active')) {
          try {
            const body = await readJsonBody<{
              tabId?: string;
              url?: string;
              title?: string;
              width?: number;
              height?: number;
              focused?: boolean;
            }>(req);
            if (body.tabId) {
              mcpServer.updateTabMeta(body.tabId, {
                url: body.url,
                title: body.title,
                width: body.width,
                height: body.height,
                focused: route === '/bridge-active' ? true : body.focused,
              });
            }
            sendJson(res, 200, { ok: true });
          } catch {
            sendJson(res, 400, { ok: false });
          }
          return;
        }

        if (req.method === 'POST' && route === '/bridge-result') {
          try {
            const body = await readJsonBody<{
              cmdId?: string;
              result?: unknown;
              error?: string;
            }>(req);
            if (body.cmdId) {
              mcpServer.handleBridgeResult(body.cmdId, body.result, body.error);
            }
            sendJson(res, 200, { ok: true });
          } catch {
            sendJson(res, 400, { ok: false });
          }
          return;
        }

        if (req.method === 'GET' && route === '/tools') {
          sendJson(res, 200, {
            tools: vibecools.listTools(),
            order: vibecools.getSettings().order,
            history: vibecools.getHistory(30),
          });
          return;
        }

        if (req.method === 'POST' && route === '/tools/order') {
          try {
            const body = await readJsonBody<{ order?: string[] }>(req);
            if (!Array.isArray(body.order)) {
              sendJson(res, 400, { ok: false, error: 'Missing order array' });
              return;
            }
            const settings = vibecools.saveOrder(body.order);
            sendJson(res, 200, { ok: true, order: settings.order });
          } catch {
            sendJson(res, 400, { ok: false });
          }
          return;
        }

        if (req.method === 'POST' && route === '/tools/run') {
          try {
            const body = await readJsonBody<{
              toolId?: string;
              action?: string;
              payload?: unknown;
            }>(req);
            if (!body.toolId || !body.action) {
              sendJson(res, 400, { ok: false, error: 'Missing toolId or action' });
              return;
            }
            const result = await vibecools.runServerAction(
              server,
              body.toolId,
              body.action,
              body.payload,
            );
            sendJson(res, 200, { ok: true, result });
          } catch (err) {
            sendJson(res, 500, {
              ok: false,
              error: err instanceof Error ? err.message : String(err),
            });
          }
          return;
        }

        if (req.method === 'POST' && route === '/tools/log') {
          try {
            const body = await readJsonBody<{
              toolId?: string;
              action?: string;
              payload?: unknown;
            }>(req);
            if (body.toolId && body.action) {
              vibecools.recordClientLog(body.toolId, body.action, body.payload);
            }
            sendJson(res, 200, { ok: true });
          } catch {
            sendJson(res, 400, { ok: false });
          }
          return;
        }

        if (req.method === 'POST' && route === '/tools/scope') {
          try {
            const body = await readJsonBody<{
              toolId?: string;
              scope?: 'local' | 'shared';
            }>(req);
            if (!body.toolId || (body.scope !== 'local' && body.scope !== 'shared')) {
              sendJson(res, 400, { ok: false, error: 'Invalid toolId or scope' });
              return;
            }
            const moved = vibecools.moveToolScope(body.toolId, body.scope);
            const regMod = server.moduleGraph.getModuleById(RESOLVED_REGISTRY_ID);
            if (regMod) {
              server.moduleGraph.invalidateModule(regMod);
            }
            server.ws.send({
              type: 'custom',
              event: 'vibecools:updated',
              data: { tools: vibecools.listTools() },
            });
            sendJson(res, 200, { ok: true, tool: moved, tools: vibecools.listTools() });
          } catch (err) {
            sendJson(res, 400, {
              ok: false,
              error: err instanceof Error ? err.message : String(err),
            });
          }
          return;
        }

        if (req.method === 'POST' && route === '/tools/delete') {
          try {
            const body = await readJsonBody<{ toolId?: string }>(req);
            if (!body.toolId) {
              sendJson(res, 400, { ok: false, error: 'Missing toolId' });
              return;
            }
            const deleted = vibecools.deleteTool(body.toolId);
            const regMod = server.moduleGraph.getModuleById(RESOLVED_REGISTRY_ID);
            if (regMod) {
              server.moduleGraph.invalidateModule(regMod);
            }
            server.ws.send({
              type: 'custom',
              event: 'vibecools:updated',
              data: { tools: vibecools.listTools() },
            });
            sendJson(res, 200, { ok: deleted, tools: vibecools.listTools() });
          } catch (err) {
            sendJson(res, 400, {
              ok: false,
              error: err instanceof Error ? err.message : String(err),
            });
          }
          return;
        }

        if (req.method === 'GET' && route === '/files') {
          const parsedUrl = new URL(req.url || '/', 'http://localhost');
          const q = (parsedUrl.searchParams.get('q') || '').trim().toLowerCase();
          const all = getProjectFiles();
          let matched: IndexedProjectFile[];
          if (!q) {
            matched = all.slice(0, 25);
          } else {
            const namePrefix: IndexedProjectFile[] = [];
            const nameSub: IndexedProjectFile[] = [];
            const pathSub: IndexedProjectFile[] = [];
            for (const f of all) {
              const nameL = f.name.toLowerCase();
              const pathL = f.path.toLowerCase();
              if (nameL.startsWith(q)) namePrefix.push(f);
              else if (nameL.includes(q)) nameSub.push(f);
              else if (pathL.includes(q)) pathSub.push(f);
            }
            matched = [...namePrefix, ...nameSub, ...pathSub].slice(0, 25);
          }
          sendJson(res, 200, { files: matched });
          return;
        }

        if (req.method === 'GET' && route === '/events') {
          const parsedUrl = new URL(req.url || '/', 'http://localhost');
          const requestedThreadId = parsedUrl.searchParams.get('threadId');
          const thread = threadRegistry.getThread(requestedThreadId);

          res.writeHead(200, {
            'Content-Type': 'text/event-stream; charset=utf-8',
            'Cache-Control': 'no-cache, no-transform',
            Connection: 'keep-alive',
          });

          const writeEvent = (ev: ServerEvent) => {
            if (res.writableEnded) return;
            res.write(`data: ${JSON.stringify(ev)}\n\n`);
          };

          writeEvent({
            type: 'threads',
            data: {
              threads: threadRegistry.listThreads(),
              activeThreadId: thread.id,
            },
          });
          // Replay current state immediately (including pending permission prompts!)
          writeEvent({ type: 'snapshot', data: thread.manager.getSnapshot() });

          const onEvent = (ev: ServerEvent) => writeEvent(ev);
          const onThreadsChanged = () => {
            writeEvent({
              type: 'threads',
              data: {
                threads: threadRegistry.listThreads(),
                activeThreadId: thread.id,
              },
            });
          };

          thread.manager.on('event', onEvent);
          threadRegistry.on('threads_changed', onThreadsChanged);

          const heartbeat = setInterval(() => {
            if (!res.writableEnded) {
              res.write(': ping\n\n');
            }
          }, 20000);
          heartbeat.unref();

          req.on('close', () => {
            clearInterval(heartbeat);
            thread.manager.off('event', onEvent);
            threadRegistry.off('threads_changed', onThreadsChanged);
          });
          return;
        }

        if (req.method === 'POST' && route === '/threads') {
          try {
            const body = await readJsonBody<{ fromThreadId?: string; tabId?: string }>(req);
            const created = threadRegistry.createThread({
              fromThreadId: body.fromThreadId,
              boundTabId: body.tabId,
            });
            if (body.tabId) {
              mcpServer.bindTab(body.tabId, created.id);
            }
            sendJson(res, 200, {
              ok: true,
              threadId: created.id,
              threads: threadRegistry.listThreads(),
            });
          } catch (err) {
            sendJson(res, 400, {
              ok: false,
              error: err instanceof Error ? err.message : 'Failed to create thread',
            });
          }
          return;
        }

        if (req.method === 'POST' && route === '/threads/rename') {
          try {
            const body = await readJsonBody<{ threadId?: string; title?: string }>(req);
            if (!body.threadId || typeof body.title !== 'string') {
              sendJson(res, 400, { ok: false, error: 'Missing threadId or title' });
              return;
            }
            threadRegistry.renameThread(body.threadId, body.title);
            sendJson(res, 200, {
              ok: true,
              threads: threadRegistry.listThreads(),
            });
          } catch (err) {
            sendJson(res, 400, {
              ok: false,
              error: err instanceof Error ? err.message : 'Failed to rename thread',
            });
          }
          return;
        }

        if (req.method === 'POST' && route === '/threads/delete') {
          try {
            const body = await readJsonBody<{ threadId?: string }>(req);
            if (!body.threadId) {
              sendJson(res, 400, { ok: false, error: 'Missing threadId' });
              return;
            }
            const { nextThreadId } = threadRegistry.deleteThread(body.threadId);
            sendJson(res, 200, {
              ok: true,
              nextThreadId,
              threads: threadRegistry.listThreads(),
            });
          } catch (err) {
            sendJson(res, 400, {
              ok: false,
              error: err instanceof Error ? err.message : 'Failed to delete thread',
            });
          }
          return;
        }

        if (req.method === 'POST' && route === '/send') {
          try {
            const body = await readJsonBody<{
              threadId?: string;
              text?: string;
              contexts?: ElementContext[];
              segments?: UserMessageSegment[];
              attachments?: FileAttachment[];
              tabId?: string;
            }>(req);
            const thread = threadRegistry.getThread(body.threadId);
            if (body.tabId) {
              mcpServer.bindTab(body.tabId, thread.id);
              threadRegistry.setBoundTab(thread.id, body.tabId);
            }
            void thread.manager.sendMessage(
              body.text ?? '',
              Array.isArray(body.contexts) ? body.contexts : [],
              Array.isArray(body.segments) ? body.segments : undefined,
              Array.isArray(body.attachments) ? body.attachments : [],
            );
            sendJson(res, 200, { ok: true, threadId: thread.id });
          } catch (err) {
            sendJson(res, 400, {
              ok: false,
              error: err instanceof Error ? err.message : 'Invalid request',
            });
          }
          return;
        }

        if (req.method === 'POST' && route === '/permission') {
          try {
            const body = await readJsonBody<{
              threadId?: string;
              requestId?: string;
              optionId?: string;
              cancelled?: boolean;
            }>(req);
            if (!body.requestId) {
              sendJson(res, 400, { ok: false, error: 'Missing requestId' });
              return;
            }
            const thread = threadRegistry.getThread(body.threadId);
            const handled = thread.manager.respondPermission(
              body.requestId,
              body.optionId,
              Boolean(body.cancelled),
            );
            sendJson(res, 200, { ok: handled });
          } catch (err) {
            sendJson(res, 400, {
              ok: false,
              error: err instanceof Error ? err.message : 'Invalid request',
            });
          }
          return;
        }

        if (req.method === 'GET' && route === '/providers') {
          try {
            const parsedUrl = new URL(req.url || '/', 'http://localhost');
            const refresh = parsedUrl.searchParams.get('refresh') === '1';
            const providers = await detectProvidersStatus(refresh);
            const recommendedId = await pickDefaultProviderId();
            const preferredProviderId = threadRegistry.getPreferredProviderId();
            sendJson(res, 200, { ok: true, providers, recommendedId, preferredProviderId });
          } catch (err) {
            sendJson(res, 500, {
              ok: false,
              error: err instanceof Error ? err.message : 'Failed to detect providers',
            });
          }
          return;
        }

        if (req.method === 'POST' && route === '/provider') {
          try {
            const body = await readJsonBody<{ threadId?: string; providerId?: string }>(req);
            if (!body.providerId) {
              sendJson(res, 400, { ok: false, error: 'Missing providerId' });
              return;
            }
            const thread = threadRegistry.getThread(body.threadId);
            thread.manager.setProvider(body.providerId);
            threadRegistry.setPreferredProviderId(body.providerId);
            sendJson(res, 200, { ok: true, providerId: body.providerId });
          } catch (err) {
            sendJson(res, 400, {
              ok: false,
              error: err instanceof Error ? err.message : 'Invalid request',
            });
          }
          return;
        }

        if (req.method === 'POST' && route === '/model') {
          try {
            const body = await readJsonBody<{ threadId?: string; modelId?: string }>(req);
            if (!body.modelId) {
              sendJson(res, 400, { ok: false, error: 'Missing modelId' });
              return;
            }
            const thread = threadRegistry.getThread(body.threadId);
            await thread.manager.setModel(body.modelId);
            sendJson(res, 200, { ok: true });
          } catch (err) {
            sendJson(res, 400, {
              ok: false,
              error: err instanceof Error ? err.message : 'Invalid request',
            });
          }
          return;
        }

        if (req.method === 'POST' && route === '/effort') {
          try {
            const body = await readJsonBody<{ threadId?: string; effortId?: string }>(req);
            if (!body.effortId) {
              sendJson(res, 400, { ok: false, error: 'Missing effortId' });
              return;
            }
            const thread = threadRegistry.getThread(body.threadId);
            await thread.manager.setEffort(body.effortId);
            sendJson(res, 200, { ok: true });
          } catch (err) {
            sendJson(res, 400, {
              ok: false,
              error: err instanceof Error ? err.message : 'Invalid request',
            });
          }
          return;
        }

        if (req.method === 'POST' && route === '/mode') {
          try {
            const body = await readJsonBody<{ threadId?: string; modeId?: string }>(req);
            if (!body.modeId) {
              sendJson(res, 400, { ok: false, error: 'Missing modeId' });
              return;
            }
            const thread = threadRegistry.getThread(body.threadId);
            await thread.manager.setMode(body.modeId);
            sendJson(res, 200, { ok: true });
          } catch (err) {
            sendJson(res, 400, {
              ok: false,
              error: err instanceof Error ? err.message : 'Invalid request',
            });
          }
          return;
        }

        if (req.method === 'POST' && route === '/warmup') {
          const body = await readJsonBody<{ threadId?: string }>(req).catch(
            () => ({}) as { threadId?: string },
          );
          const thread = threadRegistry.getThread(body.threadId);
          thread.manager.warmUp();
          sendJson(res, 200, { ok: true });
          return;
        }

        if (req.method === 'POST' && route === '/cancel') {
          const body = await readJsonBody<{ threadId?: string }>(req).catch(() => ({} as { threadId?: string }));
          const thread = threadRegistry.getThread(body.threadId);
          thread.manager.cancel();
          sendJson(res, 200, { ok: true });
          return;
        }

        if (req.method === 'POST' && route === '/reset') {
          const body = await readJsonBody<{ threadId?: string }>(req).catch(() => ({} as { threadId?: string }));
          const thread = threadRegistry.getThread(body.threadId);
          thread.manager.reset();
          sendJson(res, 200, { ok: true });
          return;
        }

        next();
      });
    },
  };
}
