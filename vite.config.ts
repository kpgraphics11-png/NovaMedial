import tailwindcss from '@tailwindcss/vite';
import react from '@vitejs/plugin-react';
import crypto from 'crypto';
import fs from 'fs';
import path from 'path';
import { defineConfig, type Plugin } from 'vite';
import { VitePWA } from 'vite-plugin-pwa';

export default defineConfig(({ command }) => {
  const isFileBundle = process.env.VITE_BASE === './';
  const builtAt = Number(process.env.NOVA_BOOT_BUILT_AT || 0) || Date.now();
  const buildId =
    String(process.env.NOVA_BOOT_BUILD_ID || '').trim() ||
    `${command === 'build' ? 'prod' : 'dev'}_${builtAt.toString(36)}_${crypto.randomBytes(3).toString('hex')}`;

  const novaBuildInfoPlugin = (): Plugin => ({
    name: 'nova-build-info',
    enforce: 'post',
    transformIndexHtml: {
      order: 'post',
      handler(html) {
        let out = html;
        if (!out.includes('name="nova-build-id"')) {
          out = out.replace(
            '<head>',
            `<head>\n    <meta name="nova-build-id" content="${buildId}" />`
          );
        }
        let manifestCount = 0;
        out = out.replace(/<link\b[^>]*rel=["']manifest["'][^>]*>\s*/gi, () => {
          manifestCount += 1;
          return manifestCount === 1 ? '<link rel="manifest" href="/manifest.webmanifest" />\n    ' : '';
        });
        return out;
      }
    },
    writeBundle(options) {
      if (command !== 'build') return;
      const outDir = options.dir ? path.resolve(options.dir) : path.resolve(import.meta.dirname, 'dist');
      try {
        fs.mkdirSync(outDir, { recursive: true });
        fs.writeFileSync(
          path.join(outDir, 'build-info.json'),
          JSON.stringify({ buildId, builtAt })
        );
        const builtHtmlPath = path.join(outDir, 'index.html');
        if (fs.existsSync(builtHtmlPath)) {
          const raw = fs.readFileSync(builtHtmlPath, 'utf8');
          let manifestCount = 0;
          const deduped = raw.replace(/<link\b[^>]*rel=["']manifest["'][^>]*>\s*/gi, () => {
            manifestCount += 1;
            return manifestCount === 1 ? '<link rel="manifest" href="/manifest.webmanifest" />\n    ' : '';
          });
          if (deduped !== raw) {
            fs.writeFileSync(builtHtmlPath, deduped, 'utf8');
          }
        }
      } catch {}
    }
  });

  return {
    base: isFileBundle ? './' : '/',
    define: {
      __NOVA_BUILD_ID__: JSON.stringify(buildId),
      __NOVA_BUILT_AT__: JSON.stringify(builtAt)
    },
    plugins: [
      novaBuildInfoPlugin(),
      react(),
      tailwindcss(),
      VitePWA({
        disable: isFileBundle,
        registerType: 'autoUpdate',
        devOptions: {
          enabled: false
        },
        includeAssets: [
          'favicon.ico',
          'favicon.png',
          'apple-touch-icon.png',
          'logo.png',
          'nova-logo-v3.png',
          'nova-icon-192-v3.png',
          'nova-icon-512-v3.png',
          'nova-icon-maskable-512-v3.png'
        ],
        manifest: {
          id: '/',
          name: 'NOVA Social Universe',
          short_name: 'NOVA',
          description: 'Official Social Universe with real-time connectivity, verified creators, calls, and stories.',
          theme_color: '#0A0A0C',
          background_color: '#0A0A0C',
          display: 'standalone',
          orientation: 'any',
          start_url: '/',
          scope: '/',
          icons: [
            {
              src: '/nova-icon-192-v3.png',
              sizes: '192x192',
              type: 'image/png',
              purpose: 'any'
            },
            {
              src: '/nova-icon-512-v3.png',
              sizes: '512x512',
              type: 'image/png',
              purpose: 'any'
            },
            {
              src: '/nova-icon-maskable-512-v3.png',
              sizes: '512x512',
              type: 'image/png',
              purpose: 'maskable'
            }
          ]
        },
        workbox: {
          maximumFileSizeToCacheInBytes: 6 * 1024 * 1024,
          cleanupOutdatedCaches: true,
          skipWaiting: true,
          clientsClaim: true,
          ignoreURLParametersMatching: [/^utm_/, /^fbclid$/],
          globPatterns: ['**/*.{js,css,ico,png,svg,woff,woff2}'],
          navigateFallback: null,
          runtimeCaching: [
            {
              urlPattern: /^\/(__|api\/|ws|build-info\.json)/i,
              handler: 'NetworkOnly'
            },
            {
              urlPattern: /^\/manifest\.webmanifest$/i,
              handler: 'NetworkFirst',
              options: {
                cacheName: 'nova-manifest-cache',
                networkTimeoutSeconds: 4,
                cacheableResponse: {
                  statuses: [200]
                }
              }
            },
            {
              urlPattern: ({ request }) => request.mode === 'navigate',
              handler: 'NetworkFirst',
              options: {
                cacheName: 'nova-pages-cache',
                networkTimeoutSeconds: 10,
                cacheableResponse: {
                  statuses: [200]
                }
              }
            },
            {
              urlPattern: /^https:\/\/fonts\.googleapis\.com\/.*/i,
              handler: 'CacheFirst',
              options: {
                cacheName: 'google-fonts-cache',
                expiration: {
                  maxEntries: 10,
                  maxAgeSeconds: 60 * 60 * 24 * 365
                },
                cacheableResponse: {
                  statuses: [0, 200]
                }
              }
            },
            {
              urlPattern: /^https:\/\/cdnjs\.cloudflare\.com\/.*/i,
              handler: 'CacheFirst',
              options: {
                cacheName: 'cdnjs-cache',
                expiration: {
                  maxEntries: 10,
                  maxAgeSeconds: 60 * 60 * 24 * 30
                },
                cacheableResponse: {
                  statuses: [0, 200]
                }
              }
            }
          ]
        }
      })
    ],
    build: {
      sourcemap: false,
      rollupOptions: {
        output: {
          manualChunks(id) {
            if (id.includes('node_modules/react/') || id.includes('node_modules/react-dom/')) {
              return 'react-vendor';
            }
            if (id.includes('src/utils/phonkAuraCatalog') || id.includes('src/utils/musicLibrary')) {
              return 'music-catalog';
            }
          }
        }
      }
    },
    resolve: {
      alias: {
        '@': path.resolve(import.meta.dirname, '.')
      }
    },
    server: {
      // HMR is disabled in AI Studio via DISABLE_HMR env var.
      hmr: false,
      ws: false as const,
      allowedHosts: true as const,
      // Disable file watching to save CPU during agent edits.
      watch: null
    }
  };
});

