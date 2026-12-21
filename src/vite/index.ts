/// <reference types="@vitejs/devtools-kit" />
import { existsSync, watch } from 'node:fs';
import path from 'node:path';
import type { Plugin, ViteDevServer } from 'vite';
import {
  createVibecoolsHttpHandler,
  getPrebuiltPanelDir,
  resolvePackageRoot,
} from '../core/http-handler.ts';
import { VitePageMcpServer } from '../core/page-mcp-server.ts';
import { createSessionToken } from '../core/security.ts';
import { ThreadRegistry } from '../core/thread-registry.ts';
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
const RUNTIME_REACT_ID = '\0vibecools-runtime-react';
const RUNTIME_JSX_ID = '\0vibecools-runtime-jsx';

const RUNTIME_SDK_CODE = `
const rt = window.__VIBECOOLS_RUNTIME__;
if (!rt || !rt.sdk) {
  throw new Error('[vibecools] Panel runtime not initialized');
}
export const defineTool = rt.sdk.defineTool;
export const VIBECOOL_UI = rt.sdk.VIBECOOL_UI;
export default rt.sdk;
`;

const RUNTIME_REACT_CODE = `
const R = window.__VIBECOOLS_RUNTIME__?.React;
if (!R) throw new Error('[vibecools] React runtime not initialized');
export default R;
export const {
  Children,
  Component,
  Fragment,
  PureComponent,
  StrictMode,
  Suspense,
  cloneElement,
  createContext,
  createElement,
  createRef,
  forwardRef,
  isValidElement,
  lazy,
  memo,
  startTransition,
  use,
  useActionState,
  useCallback,
  useContext,
  useDebugValue,
  useDeferredValue,
  useEffect,
  useId,
  useImperativeHandle,
  useInsertionEffect,
  useLayoutEffect,
  useMemo,
  useOptimistic,
  useReducer,
  useRef,
  useState,
  useSyncExternalStore,
  useTransition,
} = R;
`;

const RUNTIME_JSX_CODE = `
const J = window.__VIBECOOLS_RUNTIME__?.jsxRuntime;
if (!J) throw new Error('[vibecools] JSX runtime not initialized');
export const jsx = J.jsx;
export const jsxs = J.jsxs;
export const jsxDEV = J.jsx;
export const Fragment = J.Fragment;
`;

export function vibecools(_options: VibecoolsPluginOptions = {}): Plugin {
  let registry: ThreadRegistry | null = null;
  let pageMcp: VitePageMcpServer | null = null;
  let vibecoolsMgr: VibecoolsManager | null = null;
  let pluginRootDir = process.cwd();
  let cleanupRegistered = false;
  const packageRoot = resolvePackageRoot();
  const sessionToken = createSessionToken();

  const shouldUsePrebuiltPanel = () => {
    if (!getPrebuiltPanelDir(packageRoot)) return false;
    if (process.env.VIBECOOLS_PREBUILT_PANEL === '1') return true;
    // Use source panel with HMR only when developing inside the vibecools repo itself
    const isSelfDev =
      path.resolve(pluginRootDir) === path.resolve(packageRoot) &&
      existsSync(path.join(pluginRootDir, 'src', 'panel', 'main.tsx'));
    return !isSelfDev;
  };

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

    resolveId(id, importer) {
      if (id === VIRTUAL_SDK_ID) return RESOLVED_SDK_ID;
      if (id === VIRTUAL_REGISTRY_ID || id.startsWith(VIRTUAL_REGISTRY_ID + '?')) {
        return `\0${id}`;
      }
      // Route React imports inside `.vibecools/` tools to the panel's bundled React 19
      // so Vue / Svelte / Solid / Vanilla / React 18 projects need zero React peer deps.
      if (
        shouldUsePrebuiltPanel() &&
        importer &&
        (importer.includes(`${path.sep}.vibecools${path.sep}`) ||
          importer.includes('/.vibecools/'))
      ) {
        if (id === 'react') return RUNTIME_REACT_ID;
        if (id === 'react/jsx-runtime' || id === 'react/jsx-dev-runtime') {
          return RUNTIME_JSX_ID;
        }
      }
      return null;
    },

    load(id) {
      if (id === RESOLVED_SDK_ID) {
        if (shouldUsePrebuiltPanel()) {
          return RUNTIME_SDK_CODE;
        }
        const sdkAbs = path.join(packageRoot, 'src', 'panel', 'vibecools-sdk.tsx');
        return `export * from ${JSON.stringify(sdkAbs)};\n`;
      }
      if (id === RUNTIME_REACT_ID) return RUNTIME_REACT_CODE;
      if (id === RUNTIME_JSX_ID) return RUNTIME_JSX_CODE;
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
      handler(_html, ctx) {
        if (ctx.path.includes('devtools-panel.html')) {
          return [
            {
              tag: 'script',
              children: `window.__VIBECOOLS_TOKEN__ = ${JSON.stringify(sessionToken)};`,
              injectTo: 'head-prepend',
            },
          ];
        }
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
      const vibecoolsMgrInst = vibecoolsMgr ?? new VibecoolsManager(server.config.root);
      vibecoolsMgr = vibecoolsMgrInst;
      mcpServer.setVibecoolsManager(vibecoolsMgrInst);

      const getMcpUrl = (): string | null => {
        const addr = server.httpServer?.address();
        const port =
          addr && typeof addr === 'object' && addr.port
            ? addr.port
            : (server.config.server.port ?? 5173);
        return `http://localhost:${port}/__vibecools/mcp?token=${encodeURIComponent(sessionToken)}`;
      };

      const threadRegistry = ensureRegistry(server.config.root, getMcpUrl, mcpServer);

      const invalidateAndNotifyTools = (changedAbsPath?: string) => {
        const regMod = server.moduleGraph.getModuleById(RESOLVED_REGISTRY_ID);
        if (regMod) server.moduleGraph.invalidateModule(regMod);
        if (changedAbsPath) {
          const fileMod = server.moduleGraph.getModuleById(changedAbsPath);
          if (fileMod) server.moduleGraph.invalidateModule(fileMod);
        }
        server.ws.send({
          type: 'custom',
          event: 'vibecools:updated',
          data: { tools: vibecoolsMgrInst.listTools() },
        });
        httpController.broadcastToolsUpdated();
      };

      const httpController = createVibecoolsHttpHandler({
        rootDir: server.config.root,
        sessionToken,
        mcpServer,
        threadRegistry,
        vibecools: vibecoolsMgrInst,
        viteServer: server,
        servePrebuiltPanel: shouldUsePrebuiltPanel(),
        onToolsMutated: () => {
          const regMod = server.moduleGraph.getModuleById(RESOLVED_REGISTRY_ID);
          if (regMod) server.moduleGraph.invalidateModule(regMod);
          server.ws.send({
            type: 'custom',
            event: 'vibecools:updated',
            data: { tools: vibecoolsMgrInst.listTools() },
          });
        },
      });

      vibecoolsMgrInst.ensureDirs();
      const vibecoolsDir = vibecoolsMgrInst.getBaseDir();
      let toolsNotifyTimer: ReturnType<typeof setTimeout> | null = null;
      const notifyToolsChanged = (changedAbsPath?: string) => {
        if (toolsNotifyTimer) clearTimeout(toolsNotifyTimer);
        toolsNotifyTimer = setTimeout(() => {
          toolsNotifyTimer = null;
          invalidateAndNotifyTools(changedAbsPath);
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

      server.httpServer?.once('close', () => {
        toolsFsWatcher?.close();
        httpController.dispose();
        threadRegistry.dispose();
        mcpServer.dispose();
        registry = null;
        pageMcp = null;
      });

      server.middlewares.use(async (req, res, next) => {
        const handled = await httpController.handle(req, res);
        if (!handled) next();
      });
    },
  };
}
