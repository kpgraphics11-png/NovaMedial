/// <reference types="vite/client" />
/// <reference types="vite-plugin-pwa/client" />

declare const __NOVA_BUILD_ID__: string;
declare const __NOVA_BUILT_AT__: number;

interface Window {
  __novaDeferredPrompt?: any;
  __novaUpdateApplying?: boolean;
}
