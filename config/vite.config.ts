import { fileURLToPath } from 'node:url'
import { defineConfig } from 'vitest/config'
import react from '@vitejs/plugin-react'
import { perfStub } from './vite-plugin-perf-stub'
import { atomicViewport } from './vite-plugin-atomic-viewport'

const projectRoot = fileURLToPath(new URL('..', import.meta.url))
const nodeModule = String.raw`node_modules[\\/]`
const tsBeltCjs = fileURLToPath(new URL('../node_modules/@mobily/ts-belt/dist/cjs/index.js', import.meta.url))

// https://vite.dev/config/
export default defineConfig({
  root: projectRoot,
  base: './',
  plugins: [
    atomicViewport(), react(), perfStub(),
    {
      name: 'typola-katex-woff2',
      apply: 'build',
      enforce: 'pre',
      transform(css, id) {
        // 桌面 WebView 均支持 WOFF2。保留每个字族和字重，避免重复打包旧字体。
        if (!id.replaceAll('\\', '/').split('?')[0].endsWith('/katex/dist/katex.min.css')) return
        return css.replace(/(format\("woff2"\)),url\([^)]+\.woff\) format\("woff"\),url\([^)]+\.ttf\) format\("truetype"\)/gu, '$1')
      },
    },
  ],
  resolve: {
    // 上游依赖的 ESM 产物引用了无扩展名目录,改用同包 CJS 入口;
    // 表格包本身仍使用 ESM,避免产生第二份 CodeMirror 单例。
    alias: {
      '@mobily/ts-belt': tsBeltCjs,
    },
  },
  // 实验候选仓库包含独立 demo HTML 与未安装依赖；开发服务器只扫描应用入口。
  optimizeDeps: {
    exclude: ['@atomic-editor/editor', 'codemirror-markdown-tables'],
    entries: ['index.html'],
  },
  server: {
    watch: {
      ignored: ['**/src-tauri/target/**'],
    },
  },
  build: {
    rolldownOptions: {
      output: {
        codeSplitting: {
          groups: [
            {
              name: 'react-vendor',
              test: new RegExp(`${nodeModule}(react|react-dom)[\\/]`),
              priority: 50,
            },
            {
              name: 'editor-core-vendor',
              test: new RegExp(`${nodeModule}(@codemirror[\\/](state|view)|style-mod|w3c-keyname|crelt)[\\/]`),
              priority: 47,
            },
            {
              name: 'markdown-parser',
              test: new RegExp(`${nodeModule}@lezer[\\/](markdown|common|highlight)[\\/]`),
              priority: 48,
            },
            {
              name: 'editor-language-vendor',
              test: new RegExp(`${nodeModule}(@codemirror[\\/](language|lang-markdown)|@lezer)[\\/]`),
              priority: 46,
            },
            {
              name: 'editor-ui-vendor',
              test: new RegExp(`${nodeModule}(@codemirror[\\/](autocomplete|commands|lint|search|theme-one-dark)|@uiw)[\\/]`),
              priority: 45,
            },
            {
              name: 'tauri-vendor',
              test: new RegExp(`${nodeModule}@tauri-apps[\\/]`),
              priority: 40,
            },
            {
              name: 'docx-vendor',
              test: new RegExp(`${nodeModule}(docx|mammoth|jszip|pako|saxes|xmlbuilder2|@xmldom)[\\/]`),
              priority: 35,
              maxSize: 450_000,
            },
            {
              name: 'vditor-vendor',
              test: new RegExp(`${nodeModule}vditor[\\/]`),
              priority: 30,
              maxSize: 450_000,
            },
            {
              name: 'ui-vendor',
              test: new RegExp(`${nodeModule}lucide-react[\\/]`),
              priority: 25,
            },
          ],
        },
      },
    },
  },
  test: {
    environment: 'jsdom',
    include: ['src/**/*.{test,spec}.{ts,tsx}'],
    exclude: ['src/experimental/cm6-editor-spike/candidates/**'],
    setupFiles: ['./src/test/setupVitest.ts'],
    testTimeout: 30000,
    hookTimeout: 30000,
    server: {
      deps: {
        inline: ['@atomic-editor/editor', 'codemirror-markdown-tables', '@mobily/ts-belt'],
      },
    },
    deps: {
      optimizer: {
        client: {
          exclude: ['@atomic-editor/editor', 'codemirror-markdown-tables'],
        },
      },
    },
  },
})
