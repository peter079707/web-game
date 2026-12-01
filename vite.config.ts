import tailwindcss from '@tailwindcss/vite';
import react from '@vitejs/plugin-react';
import { execSync } from 'child_process';
import fs from 'fs';
import JSZip from 'jszip';
import path from 'path';
import { defineConfig, type Plugin } from 'vite';
import { VitePWA } from 'vite-plugin-pwa';

const ZIP_EXCLUDED_DIRS = new Set(['node_modules', 'dist', '.git', '.aistudio']);
const ZIP_EXCLUDED_FILES = new Set(['.env', '.env.local', '.env.production', '.DS_Store']);

async function buildSourceZipBuffer(rootDir: string): Promise<Buffer> {
  const zip = new JSZip();

  const walk = (dir: string, relBase: string) => {
    const entries = fs.readdirSync(dir, { withFileTypes: true });
    for (const entry of entries) {
      if (entry.name.startsWith('.env') && entry.name !== '.env.example') continue;
      if (ZIP_EXCLUDED_FILES.has(entry.name)) continue;
      if (entry.name.endsWith('.zip')) continue;

      const fullPath = path.join(dir, entry.name);
      const relPath = relBase ? `${relBase}/${entry.name}` : entry.name;

      // Skip large attachment directory from zip
      if (relPath === 'public/assets/aistudio') continue;

      if (entry.isDirectory()) {
        if (ZIP_EXCLUDED_DIRS.has(entry.name)) continue;
        walk(fullPath, relPath);
      } else if (entry.isFile()) {
        zip.file(relPath, fs.readFileSync(fullPath));
      }
    }
  };

  walk(rootDir, '');
  return zip.generateAsync({
    type: 'nodebuffer',
    compression: 'DEFLATE',
    compressionOptions: { level: 6 },
  });
}

async function buildDistZipBuffer(distDir: string): Promise<Buffer> {
  const zip = new JSZip();

  const walk = (dir: string, relBase: string) => {
    const entries = fs.readdirSync(dir, { withFileTypes: true });
    for (const entry of entries) {
      if (entry.name.endsWith('.zip')) continue;
      const fullPath = path.join(dir, entry.name);
      const relPath = relBase ? `${relBase}/${entry.name}` : entry.name;
      if (relPath === 'assets/aistudio') continue;

      if (entry.isDirectory()) {
        walk(fullPath, relPath);
      } else if (entry.isFile()) {
        zip.file(relPath, fs.readFileSync(fullPath));
      }
    }
  };

  walk(distDir, '');
  zip.file('.nojekyll', '');
  return zip.generateAsync({
    type: 'nodebuffer',
    compression: 'DEFLATE',
    compressionOptions: { level: 6 },
  });
}

function projectZipPlugin(): Plugin {
  const rootDir = __dirname;
  let buildingDistZip = false;

  return {
    name: 'tegra-project-zip',
    configureServer(server) {
      server.middlewares.use('/tegra-3d-source.zip', async (_req, res, next) => {
        try {
          const buf = await buildSourceZipBuffer(rootDir);
          res.statusCode = 200;
          res.setHeader('Content-Type', 'application/zip');
          res.setHeader('Content-Disposition', 'attachment; filename="tegra-3d-source.zip"');
          res.setHeader('Content-Length', String(buf.length));
          res.end(buf);
        } catch (err) {
          next(err);
        }
      });

      server.middlewares.use('/tegra-3d-github-pages.zip', async (_req, res, next) => {
        try {
          const distZipPath = path.resolve(rootDir, 'dist', 'tegra-3d-github-pages.zip');
          if (!fs.existsSync(distZipPath)) {
            execSync('npm run build', { cwd: rootDir, stdio: 'ignore' });
          }
          const buf = fs.existsSync(distZipPath)
            ? fs.readFileSync(distZipPath)
            : await buildDistZipBuffer(path.resolve(rootDir, 'dist'));
          res.statusCode = 200;
          res.setHeader('Content-Type', 'application/zip');
          res.setHeader('Content-Disposition', 'attachment; filename="tegra-3d-github-pages.zip"');
          res.setHeader('Content-Length', String(buf.length));
          res.end(buf);
        } catch (err) {
          next(err);
        }
      });
    },
    async closeBundle(error?: Error) {
      if (error || buildingDistZip) return;
      const distDir = path.resolve(rootDir, 'dist');
      if (!fs.existsSync(distDir)) return;
      buildingDistZip = true;
      try {
        fs.writeFileSync(path.join(distDir, '.nojekyll'), '');
        const [sourceBuf, distBuf] = await Promise.all([
          buildSourceZipBuffer(rootDir),
          buildDistZipBuffer(distDir),
        ]);
        fs.writeFileSync(path.join(distDir, 'tegra-3d-source.zip'), sourceBuf);
        fs.writeFileSync(path.join(distDir, 'tegra-3d-github-pages.zip'), distBuf);
      } finally {
        buildingDistZip = false;
      }
    },
  };
}

export default defineConfig(() => {
  return {
    base: './',
    plugins: [
      react(),
      tailwindcss(),
      VitePWA({
        registerType: 'autoUpdate',
        includeAssets: ['apple-touch-icon.png', 'icon.svg'],
        manifest: {
          id: './',
          name: 'TEGRA 3D — Kota Zombie',
          short_name: 'TEGRA 3D',
          description:
            'Game bertahan hidup open-world 3D melawan gerombolan zombie dengan kendaraan, posko aman, sarang koloni, dan misi modular.',
          theme_color: '#0b1014',
          background_color: '#0b1014',
          display: 'standalone',
          orientation: 'any',
          start_url: './',
          scope: './',
          icons: [
            {
              src: './pwa-192x192.png',
              sizes: '192x192',
              type: 'image/png',
              purpose: 'any',
            },
            {
              src: './pwa-512x512.png',
              sizes: '512x512',
              type: 'image/png',
              purpose: 'any',
            },
            {
              src: './pwa-maskable-512x512.png',
              sizes: '512x512',
              type: 'image/png',
              purpose: 'maskable',
            },
          ],
        },
        workbox: {
          globPatterns: ['**/*.{js,css,html,ico,png,svg,woff,woff2}'],
          maximumFileSizeToCacheInBytes: 6 * 1024 * 1024,
          navigateFallbackDenylist: [/\.zip$/],
          runtimeCaching: [
            {
              urlPattern: /^https:\/\/fonts\.googleapis\.com\/.*/i,
              handler: 'CacheFirst',
              options: {
                cacheName: 'google-fonts-cache',
                expiration: {
                  maxEntries: 10,
                  maxAgeSeconds: 60 * 60 * 24 * 365,
                },
                cacheableResponse: {
                  statuses: [0, 200],
                },
              },
            },
            {
              urlPattern: /^https:\/\/fonts\.gstatic\.com\/.*/i,
              handler: 'CacheFirst',
              options: {
                cacheName: 'gstatic-fonts-cache',
                expiration: {
                  maxEntries: 10,
                  maxAgeSeconds: 60 * 60 * 24 * 365,
                },
                cacheableResponse: {
                  statuses: [0, 200],
                },
              },
            },
          ],
        },
        devOptions: {
          enabled: true,
          type: 'module',
        },
      }),
      // Copies src/assets into dist/ so root-relative URLs like
      // "/src/assets/images/..." (e.g. generate_image output) still resolve
      // in production builds. Do not remove.
      {
        name: 'copy-unbundled-src-assets',
        apply: 'build',
        closeBundle(error?: Error): void {
          if (error) {
            return;
          }
          const distDir = path.resolve(__dirname, 'dist');
          const srcAssets = path.resolve(__dirname, 'src/assets');
          const distAssets = path.resolve(distDir, 'src/assets');
          if (fs.existsSync(distDir) && fs.existsSync(srcAssets)) {
            fs.cpSync(srcAssets, distAssets, { recursive: true, force: true });
          }
        },
      },
      projectZipPlugin(),
    ],
    resolve: {
      alias: {
        '@': path.resolve(__dirname, '.'),
      },
    },
    server: {
      // HMR is disabled in AI Studio via DISABLE_HMR env var.
      // Do not modify—file watching is disabled to prevent flickering during agent edits.
      hmr: process.env.DISABLE_HMR !== 'true',
      // Disable file watching when DISABLE_HMR is true to save CPU during agent edits.
      watch: process.env.DISABLE_HMR === 'true' ? null : {},
    },
  };
});
