/// <reference types="vite/client" />

declare module 'virtual:vibecools-sdk' {
  export type VibecoolPageApi = import('./vibecools-sdk').VibecoolPageApi;
  export type VibecoolServerApi = import('./vibecools-sdk').VibecoolServerApi;
  export type VibecoolStorageApi = import('./vibecools-sdk').VibecoolStorageApi;
  export type VibecoolUiKit = import('./vibecools-sdk').VibecoolUiKit;
  export type VibecoolContext = import('./vibecools-sdk').VibecoolContext;
  export type VibecoolDefinition = import('./vibecools-sdk').VibecoolDefinition;

  export { useCallback, useEffect, useMemo, useRef, useState } from 'react';
  export function defineTool(def: VibecoolDefinition): VibecoolDefinition;
  export const VIBECOOL_UI: VibecoolUiKit;
}

declare module 'virtual:vibecools-registry' {
  export interface LoadedVibecool {
    meta: import('../core/types').VibecoolMeta;
    definition: import('./vibecools-sdk').VibecoolDefinition | null;
  }

  export const vibecools: LoadedVibecool[];
  export default vibecools;
}
