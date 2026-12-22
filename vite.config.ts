import path from 'node:path'
import { nimiAppVitePlugin } from '@nimiplatform/app-tools/vite'
import { defineConfig, loadEnv, mergeConfig, type Plugin } from 'vite'
import { version } from './package.json'
import chatbox from './vite.config.web'

const repoRoot = process.cwd()
const rendererOutDir = path.resolve(repoRoot, 'dist/renderer')

function managedDocument(): Plugin {
  return {
    name: 'chatbox-managed-document',
    config() {
      // Chatbox's Vite root is src/renderer; pin outDir to <repo>/dist/renderer
      // so both managed-web and web-release builds emit into nimi.app.yaml build.output_dir.
      return {
        build: {
          outDir: rendererOutDir,
          emptyOutDir: true,
        },
      }
    },
    transformIndexHtml: {
      order: 'pre',
      handler(html) {
        // All protected calls use the Nimi Shell bridge or same-origin Web coordination.
        // The managed build has no provider proxy or original Electron Node IPC.
        return html
          .replace('%VIEWPORT_CONTENT%', 'width=device-width, initial-scale=1')
          .replace(/<title>.*?<\/title>/, '<title>Chatbox</title>')
          .replace(/<meta\s+name="description"[^>]*>/, '')
          .replace(/<!-- standalone startup -->[\s\S]*?<!-- \/standalone startup -->/, '')
          // Vite bundles the theme initializer ahead of the renderer in the external entry.
          .replace('<script data-initial-theme>', '<script type="module">')
          .replace(/<script\b[^>]*\bsrc="https:\/\/[^"]+"[^>]*>\s*<\/script>/g, '')
          .replace(
            '<head>',
            `<head><meta http-equiv="Content-Security-Policy" content="connect-src 'self'; object-src 'none'; base-uri 'self'">`
          )
      },
    },
  }
}

export default defineConfig(({ mode }) => {
  const env = { ...loadEnv(mode, repoRoot, ''), ...process.env }
  return mergeConfig(chatbox, {
    root: path.resolve(repoRoot, 'src/renderer'),
    base: '/',
    plugins: [
      nimiAppVitePlugin({
        root: repoRoot,
        env,
        release: mode === 'web-release',
        credentialMode: 'same-origin-cookie',
      }),
      managedDocument(),
    ],
    resolve: { dedupe: ['react', 'react-dom', 'react/jsx-runtime'] },
    define: {
      __CHATBOX_NIMI__: 'true',
      'process.env.CHATBOX_BUILD_VERSION': JSON.stringify(version),
      'process.env.CHATBOX_SKIP_GUIDE': JSON.stringify('1'),
    },
    cacheDir: path.resolve(repoRoot, 'node_modules/.vite-nimi'),
    build: { outDir: rendererOutDir, emptyOutDir: true },
    server: { host: '127.0.0.1', strictPort: true, watch: { ignored: ['**/.nimi/local/**'] } },
  })
})
