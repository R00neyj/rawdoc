/// <reference types="vitest/config" />
import { mkdirSync, readdirSync, readFileSync, statSync, writeFileSync } from 'node:fs'
import { dirname, join, relative, resolve as resolvePath, sep } from 'node:path'
import { fileURLToPath } from 'node:url'
import { build, defineConfig, runnerImport, type Plugin } from 'vite'
import react from '@vitejs/plugin-react'
import { VitePWA } from 'vite-plugin-pwa'
import brand from './brand.config'
import { SITE_DESCRIPTION, SITE_URL } from './src/lib/site/siteMeta'
import { createHash } from 'node:crypto'
import { BOOT_PAINT_SCRIPT } from './src/app/boot/bootPaint'
import { cspRevisionSource } from './src/lib/site/cspPolicy'
import { PUSH_SW_MAX_BYTES } from './src/pwa/pushSwCore'
import type { SiteInput } from './site/build'

const rootDir = fileURLToPath(new URL('.', import.meta.url))

// tokens.css 에서 색 토큰을 정규식으로 읽는다. after 가 있으면 그 선택자 블록 이후에서 찾는다 (hex 중복 금지 — F-115 3.1)
function readTokenColor(name: string, after = ''): string {
  const cssPath = fileURLToPath(new URL('./src/styles/tokens.css', import.meta.url))
  const css = readFileSync(cssPath, 'utf-8')
  const start = after ? css.indexOf(after) : 0
  if (start < 0) throw new Error(`tokens.css 에서 ${after} 를 찾을 수 없습니다`)
  const match = new RegExp(`--${name}:\\s*(#[0-9a-fA-F]{3,8})`).exec(css.slice(start))
  if (!match) throw new Error(`tokens.css 에서 --${name} 토큰을 찾을 수 없습니다`)
  return match[1]
}

// 매니페스트는 다크 종이색 — 설치 앱 네비바·스플래시가 밝은 띠로 보이지 않게
const manifestColor = readTokenColor('paper', ":root[data-theme='dark']")
const siteUrl = SITE_URL
const description = SITE_DESCRIPTION
// 변수로 빼 둔다 — vite-plugin-pwa 타입에 file_handlers[].icons 가 없어 객체 리터럴이면 타입 오류
const MD_FILE_HANDLER = {
  action: '/',
  accept: { 'text/markdown': ['.md'] },
  icons: [{ src: '/icons/icon-256.png', sizes: '256x256', type: 'image/png' }],
}

// content/**/*.md 상대경로(posix, '/' 구분자) 목록. .gitkeep 등은 무시한다 (F-272.md 3.2)
function listMarkdownFiles(dir: string, base: string = dir): string[] {
  let entries: string[]
  try {
    entries = readdirSync(dir)
  } catch {
    return []
  }
  const out: string[] = []
  for (const entry of entries) {
    const full = join(dir, entry)
    if (statSync(full).isDirectory()) {
      out.push(...listMarkdownFiles(full, base))
    } else if (entry.endsWith('.md')) {
      out.push(relative(base, full).split(sep).join('/'))
    }
  }
  return out
}

// 저장소 content/**/*.md 를 빌드가 만든 HTML/sitemap/robots/404 로 바꿔 outDir 에 쓴다 (F-272.md 3.2)
function sitePlugin(): Plugin {
  let outDir = ''
  return {
    name: 'rawdoc-site',
    enforce: 'post',
    apply: 'build',
    configResolved(config) {
      outDir = resolvePath(config.root, config.build.outDir)
    },
    closeBundle: {
      sequential: true,
      order: 'post',
      async handler() {
        const contentDir = resolvePath(rootDir, 'content')
        const content: Record<string, string> = {}
        for (const relPath of listMarkdownFiles(contentDir)) {
          content[relPath] = readFileSync(join(contentDir, relPath), 'utf-8')
        }

        const assetsDir = join(outDir, 'assets')
        const cssFiles = readdirSync(assetsDir).filter((f: string) => /^index-.*\.css$/.test(f))
        if (cssFiles.length !== 1) {
          throw new Error(`dist/assets 에서 index-*.css 를 정확히 1개 찾아야 합니다 (${cssFiles.length}개 찾음)`)
        }
        const appCssHref = `/assets/${cssFiles[0]}`

        const { module } = await runnerImport<typeof import('./site/build')>('/site/build.ts', {
          root: rootDir,
          configFile: false,
        })

        const input: SiteInput = { content, appCssHref, builtAt: new Date() }
        const output = module.buildSite(input)

        for (const [relPath, text] of Object.entries(output)) {
          const dest = join(outDir, relPath)
          mkdirSync(dirname(dest), { recursive: true })
          writeFileSync(dest, text, 'utf-8')
        }
      },
    },
  }
}

// index.html 의 %BRAND_NAME% 치환, theme-color·--accent·OG/Twitter 카드 태그 주입 (specs/architecture.md 5장)
// 모드·앱 정책만 바꾼 배포도 index.html revision 이 바뀌게 한다 (F-4001 3.4)
const cspRev = createHash('sha256').update(cspRevisionSource()).digest('hex').slice(0, 8)

function brandHtmlPlugin(): Plugin {
  return {
    name: 'brand-html',
    transformIndexHtml(html: string) {
      return {
        html: html.replace(/%BRAND_NAME%/g, brand.name),
        tags: [
          {
            tag: 'meta',
            attrs: { name: 'theme-color', content: brand.accent },
            injectTo: 'head-prepend',
          },
          {
            tag: 'style',
            children: `:root{--brand-accent:${brand.accent}}`,
            injectTo: 'head-prepend',
          },
          { tag: 'meta', attrs: { name: 'csp-rev', content: cspRev }, injectTo: 'head' },
          { tag: 'meta', attrs: { property: 'og:type', content: 'website' }, injectTo: 'head' },
          { tag: 'meta', attrs: { property: 'og:title', content: brand.name }, injectTo: 'head' },
          {
            tag: 'meta',
            attrs: { property: 'og:description', content: description },
            injectTo: 'head',
          },
          { tag: 'meta', attrs: { property: 'og:url', content: siteUrl }, injectTo: 'head' },
          {
            tag: 'meta',
            attrs: { property: 'og:image', content: new URL(brand.ogImage, siteUrl).href },
            injectTo: 'head',
          },
          { tag: 'meta', attrs: { property: 'og:image:width', content: '2400' }, injectTo: 'head' },
          { tag: 'meta', attrs: { property: 'og:image:height', content: '1260' }, injectTo: 'head' },
          { tag: 'meta', attrs: { property: 'og:image:alt', content: description }, injectTo: 'head' },
          { tag: 'meta', attrs: { property: 'og:locale', content: 'ko_KR' }, injectTo: 'head' },
          {
            tag: 'meta',
            attrs: { name: 'twitter:card', content: 'summary_large_image' },
            injectTo: 'head',
          },
          {
            tag: 'meta',
            attrs: { name: 'twitter:title', content: brand.name },
            injectTo: 'head',
          },
          {
            tag: 'meta',
            attrs: { name: 'twitter:description', content: description },
            injectTo: 'head',
          },
          {
            tag: 'meta',
            attrs: { name: 'twitter:image', content: new URL(brand.ogImage, siteUrl).href },
            injectTo: 'head',
          },
        ],
      }
    },
  }
}

// index.html 의 %BOOT_PAINT_SCRIPT% 자리표시를 머리 스크립트로 바꾼다 (specs/features/F-2015.md 4.3)
function bootPaintPlugin(): Plugin {
  return {
    name: 'boot-paint',
    transformIndexHtml(html: string) {
      if (!html.includes('%BOOT_PAINT_SCRIPT%')) {
        throw new Error('index.html 에서 %BOOT_PAINT_SCRIPT% 자리표시를 찾을 수 없습니다')
      }
      // 함수로 넘겨야 스크립트 안의 $' ·$& 가 치환 패턴으로 풀려 HTML 이 겹치지 않는다
      return html.replace('%BOOT_PAINT_SCRIPT%', () => `<script>${BOOT_PAINT_SCRIPT}</script>`)
    },
  }
}

// @fontsource CSS 의 .woff 대체 줄을 지운다 — 쓰지 않는 woff 가 dist 에 실리지 않게 (specs/features/F-2040.md 3.2)
function stripFontsourceWoffPlugin(): Plugin {
  return {
    name: 'strip-fontsource-woff',
    enforce: 'pre',
    transform(code: string, id: string) {
      if (!/[\\/]@fontsource[\\/]noto-serif-kr[\\/][^?]*\.css(\?|$)/.test(id)) return null
      return { code: code.replace(/,\s*url\([^)]*\.woff\)\s*format\(['"]woff['"]\)/g, ''), map: null }
    },
  }
}

// 푸시 처리기를 고전 스크립트 push-sw.js 로 따로 묶는다. VitePWA 가 closeBundle 에서 precache 를 만들므로 그 앞 generateBundle 에서 낸다 (F-3004 5.1)
function pushSwPlugin(): Plugin {
  return {
    name: 'rawdoc-push-sw',
    apply: 'build',
    async generateBundle() {
      const result = await build({
        configFile: false,
        root: rootDir,
        publicDir: false,
        logLevel: 'warn',
        build: {
          write: false,
          emptyOutDir: false,
          lib: { entry: resolvePath(rootDir, 'src/pwa/pushSw.ts'), formats: ['iife'], name: 'pushSw' },
        },
      })
      const outputs = Array.isArray(result) ? result : [result]
      const chunks = outputs.flatMap((out) => ('output' in out ? out.output : [])).filter((item) => item.type === 'chunk')
      if (chunks.length !== 1) throw new Error(`push-sw.js 는 IIFE 청크 하나여야 합니다 (${chunks.length}개)`)
      const source = chunks[0].code
      const bytes = new TextEncoder().encode(source).length
      if (bytes > PUSH_SW_MAX_BYTES) throw new Error(`push-sw.js 가 ${bytes} B 로 상한 ${PUSH_SW_MAX_BYTES} B 를 넘습니다`)
      this.emitFile({ type: 'asset', fileName: 'push-sw.js', source })
    },
  }
}

// https://vite.dev/config/
export default defineConfig({
  // GSAP 등 서드파티 저작권 주석을 청크 끝에 남긴다 — Vite 기본값은 지운다 (specs/features/F-2049.md 3.3)
  esbuild: { legalComments: 'eof' },
  build: {
    rollupOptions: {
      // 랜딩(/welcome)이 불러올 편집기 데모. 워커가 정적 HTML 에 경로를 직접 적으므로
      // 이 엔트리만 해시 없는 고정 이름으로 낸다 (specs/features/F-239.md 2.1)
      input: {
        index: fileURLToPath(new URL('./index.html', import.meta.url)),
        'welcome-demo': fileURLToPath(new URL('./src/welcome/demo.ts', import.meta.url)),
      },
      output: {
        entryFileNames: (chunk) =>
          chunk.name === 'welcome-demo' ? 'assets/welcome-demo.js' : 'assets/[name]-[hash].js',
      },
    },
  },
  plugins: [
    react(),
    stripFontsourceWoffPlugin(),
    brandHtmlPlugin(),
    bootPaintPlugin(),
    pushSwPlugin(),
    VitePWA({
      // 새 서비스 워커가 대기 상태가 되면 앱이 직접 알린다 (registerType 'prompt').
      // injectRegister:false — 등록 스크립트는 src/pwa/useAppUpdate.js 가 useRegisterSW 로
      // 대신한다 (specs/features/F-117.md)
      registerType: 'prompt',
      injectRegister: false,
      devOptions: { enabled: false },
      manifest: {
        name: brand.name,
        short_name: brand.shortName,
        description,
        lang: 'ko',
        id: '/',
        start_url: '/',
        scope: '/',
        display: 'standalone',
        theme_color: manifestColor,
        background_color: manifestColor,
        icons: [
          { src: '/icons/icon-192.png', sizes: '192x192', type: 'image/png', purpose: 'any' },
          { src: '/icons/icon-512.png', sizes: '512x512', type: 'image/png', purpose: 'any' },
          {
            src: '/icons/icon-maskable-512.png',
            sizes: '512x512',
            type: 'image/png',
            purpose: 'maskable',
          },
        ],
        // OS 에서 .md 파일을 이 앱으로 열 수 있게 한다. icons 가 없으면 Windows 탐색기 파일 아이콘이 빈다 (F-119)
        file_handlers: [MD_FILE_HANDLER],
      },
      workbox: {
        // 서체는 KaTeX 만 precache 하고 나머지는 쓸 때 받아 fonts 캐시에 둔다 (F-2040)
        globPatterns: ['**/*.{js,css,html,png,svg,webmanifest}', 'assets/KaTeX_*.woff2'],
        // 링크 미리보기 이미지는 오프라인 동작에 필요 없다. 랜딩 번들은 서비스 워커가 제어하는 앱 사용자가 볼 일이 없다 (F-2049 4.2)
        globIgnores: ['og-image.png', 'assets/welcome-demo.js'],
        // Workbox 기본 상한은 2MiB. 가장 큰 precache 파일 createEditor-*.js 가 약 1.7MB 라 여유를 둔다 — 넘으면 precache 에서 조용히 빠진다 (F-2040 4.1)
        maximumFileSizeToCacheInBytes: 3 * 1024 * 1024,
        // precache 에 없는 서체 조각(같은 출처 /assets/*.woff2)은 쓸 때 받아 둔다 (F-2040 4.1)
        runtimeCaching: [
          {
            urlPattern: ({ url, sameOrigin }) =>
              sameOrigin && url.pathname.startsWith('/assets/') && url.pathname.endsWith('.woff2'),
            handler: 'CacheFirst',
            options: {
              cacheName: 'fonts',
              expiration: { maxEntries: 400 },
              cacheableResponse: { statuses: [200] },
            },
          },
        ],
        navigateFallback: 'index.html',
        // Cloudflare 예약 경로(/cdn-cgi/*)·로그인 페이지(/login)·공개 API 는 SW 가 index.html 로 가로채면 안 된다
        // /welcome 은 워커가 언제나 랜딩을 준다 — SW 가 index.html 로 가로채면 그 랜딩이 안 나간다 (F-2051 2.5)
        // Workbox 는 이 목록을 경로 + 쿼리(`/login?return=…`)에 맞춘다 — 끝을 `$` 로 막으면 쿼리가 붙은 주소를 못 거른다.
        // 그래서 끝은 `(\?|$)` 로 둔다 (2026-09-24 로그아웃 뒤 `/login?return=%23%2F` 가 앱으로 떨어지던 버그)
        navigateFallbackDenylist: [
          /^\/api\//, /^\/pub\//, /^\/v1\//, /^\/cdn-cgi\//, /^\/welcome(\?|$)/,
          /^\/guides(\/|\?|$)/, /^\/changelog(\?|$)/, /^\/help(\?|$)/, /^\/privacy(\?|$)/, /^\/terms(\?|$)/, /^\/login(\?|$)/,
          /^\/sitemap\.xml(\?|$)/, /^\/robots\.txt(\?|$)/, /^\/llms\.txt(\?|$)/, /^\/404(\.html)?(\?|$)/,
          // 워커가 그리는 앱 연결 화면 — 로그인된 브라우저에서 동의 화면 대신 앱이 뜨던 버그 (F-4010)
          /^\/oauth\//, /^\/limits(\?|$)/, /^\/admin(\?|$)/, /^\/mcp(\?|$)/, /^\/\.well-known\//,
        ],
        cleanupOutdatedCaches: true,
        // 푸시 처리기 — precache 에 들어가 그 revision 이 sw.js 를 바꾼다 (F-3004 5.2·5.3)
        importScripts: ['/push-sw.js'],
      },
    }),
    sitePlugin(),
  ],
  test: {
    include: ['tests/{src,worker,site,cli}/**/*.test.{js,jsx,ts,tsx}'],
    environment: 'node',
    // e2e 와 동시에 돌면 worker 테스트의 beforeAll import('./index')가 기본 10초를 넘겨 99개가 skipped 됨 (2026-09-28 측정)
    hookTimeout: 30_000,
    testTimeout: 15_000,
    // vi.mock('partyserver') 가 진짜 y-partyserver 안까지 먹게 한다 (F-503 Y1)
    server: { deps: { inline: ['y-partyserver'] } },
  },
})
