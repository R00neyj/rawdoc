// /admin — 운영자 전용 합계 보기. 스크립트 없는 완결 HTML (specs/features/F-4019.md)
import brand from '../brand.config'
import { renderSiteFooter, renderSiteHeader, SITE_CHROME_CSS } from '../src/lib/site/siteChrome'
import { adminHeading, adminView, parseRange, RANGES, readAdminStats, type AdminView, type QuotaView } from './adminStats'
import { getUser } from './auth'
import { readVar } from './origin'
import { PAGE_TOKENS_CSS } from './pageTokens'

export function parseAdminIds(raw: string | undefined): Set<string> {
  return new Set((raw ?? '').split(',').map((id) => id.trim()).filter((id) => id !== ''))
}

function escapeAttr(value: string): string {
  return value.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;')
}

const ADMIN_CSS = `
body {
  margin: 0;
  background: var(--paper);
  color: var(--ink);
  font-family: var(--font-body);
  font-size: 16px;
  line-height: 1.6;
  word-break: keep-all;
  overflow-wrap: break-word;
  -webkit-font-smoothing: antialiased;
}
* { box-sizing: border-box; letter-spacing: var(--tracking); }
.admin { max-width: 880px; margin: 48px auto 80px; padding: 0 24px; }
.admin h1 { margin: 0 0 4px; font-family: var(--font-display); font-size: 26px; line-height: 1.3; }
.admin-stamp { margin: 0 0 24px; color: var(--muted); font-size: 14px; }
.admin-grid { display: grid; grid-template-columns: repeat(auto-fit, minmax(240px, 1fr)); gap: 16px; margin-bottom: 16px; }
.admin-card { padding: 20px 24px; background: var(--panel); border: 1px solid var(--rule); border-radius: var(--radius-dialog); }
.admin-card h2 { margin: 0 0 8px; color: var(--ink-2); font-size: 14px; font-weight: 600; }
.admin-value { margin: 0; font-family: var(--font-display); font-size: 28px; line-height: 1.3; }
.admin-sub { margin: 4px 0 0; color: var(--ink-2); font-size: 14px; }
.admin-days { display: flex; gap: 6px; margin: 12px 0 0; padding: 0; list-style: none; }
.admin-day { flex: 1; min-width: 0; text-align: center; font-size: 11px; line-height: 1.4; color: var(--ink-2); }
.admin-col { display: flex; align-items: flex-end; height: 48px; margin-bottom: 4px; }
.admin-bar { width: 100%; min-height: 2px; background: var(--accent); border-radius: 2px 2px 0 0; }
.admin-day-text { display: block; white-space: nowrap; }
.admin-dense { gap: 1px; }
.admin-ends { display: flex; justify-content: space-between; margin: 0; font-size: 11px; color: var(--ink-2); }
.admin-signups { margin-bottom: 16px; }
.admin-card-head { display: flex; flex-wrap: wrap; justify-content: space-between; align-items: center; gap: 4px 12px; margin-bottom: 8px; }
.admin-card-head h2 { margin: 0; }
.admin-tabs { display: flex; gap: 4px; font-size: 14px; }
.admin-tabs a { padding: 6px 10px; color: var(--ink-2); text-decoration: none; border-radius: 6px; }
.admin-tabs a:hover { background: var(--rule-2); }
.admin-tabs a[aria-current] { background: var(--rule-2); color: var(--ink); font-weight: 600; }
.admin-track { height: 8px; margin: 12px 0 0; background: var(--rule-2); border-radius: 4px; overflow: hidden; }
.admin-fill { height: 100%; background: var(--accent); }
.admin-over .admin-fill { background: var(--ink); }
.admin-note { margin: 24px 0 0; color: var(--muted); font-size: 13px; }
@media (max-width: 480px) { .admin { margin: 24px auto 48px; padding: 0 16px; } }
`

function quotaCard(title: string, quota: QuotaView): string {
  return `    <section class="admin-card${quota.over ? ' admin-over' : ''}">
      <h2>${title}</h2>
      <p class="admin-value">${quota.size}</p>
      <p class="admin-sub">${quota.note}</p>
      <div class="admin-track"><div class="admin-fill" style="width:${quota.pct}%"></div></div>
    </section>`
}

function signupCard(signups: AdminView['signups']): string {
  const { range, days } = signups
  const dense = range > 7
  const tabs = RANGES.map(
    (d) => `<a href="/admin${d === RANGES[0] ? '' : `?days=${d}`}"${d === range ? ' aria-current="page"' : ''}>${d}일</a>`,
  ).join('')
  const bars = days
    .map((d) => {
      const text = dense ? '' : `<span class="admin-day-text">${d.label}</span> <span class="admin-day-text">${d.count}</span>`
      return `<li class="admin-day" title="${d.label} ${d.count}명"><span class="admin-col"><span class="admin-bar" style="height:${d.heightPct}%"></span></span>${text}</li>`
    })
    .join('')
  const ends = dense ? `\n      <p class="admin-ends"><span>${days[0].label}</span><span>${days[range - 1].label}</span></p>` : ''
  return `  <section class="admin-card admin-signups">
      <div class="admin-card-head"><h2>최근 ${range}일 가입</h2><nav class="admin-tabs" aria-label="가입 기간">${tabs}</nav></div>
      <p class="admin-value">${signups.total}</p>${signups.peak ? `\n      <p class="admin-sub">${signups.peak}</p>` : ''}
      <ul class="admin-days${dense ? ' admin-dense' : ''}">${bars}</ul>${ends}
    </section>`
}

function renderShell(args: { status: number; updatedAt: string; body: string }): Response {
  const html = `<!doctype html>
<html lang="ko">
  <head>
    <meta charset="UTF-8" />
    <meta name="viewport" content="width=device-width, initial-scale=1" />
    <meta name="robots" content="noindex">
    <title>관리자 · ${escapeAttr(brand.name)}</title>
    <link rel="icon" href="${escapeAttr(brand.icon)}" />
    <style>
      ${PAGE_TOKENS_CSS}
${SITE_CHROME_CSS}
${ADMIN_CSS}
    </style>
  </head>
  <body>
${renderSiteHeader({ brandName: brand.name, brandIcon: brand.icon, appCta: 'link' })}
  <main class="admin">
    <h1>관리자</h1>
    <p class="admin-stamp">${args.updatedAt} UTC 기준 · 새로고침하면 다시 읽음</p>
${args.body}
  </main>
${renderSiteFooter({ brandName: brand.name })}
  </body>
</html>
`
  return new Response(html, {
    status: args.status,
    headers: {
      'Content-Type': 'text/html; charset=utf-8',
      'Cache-Control': 'private, no-store',
      'X-Robots-Tag': 'noindex',
    },
  })
}

export function renderAdminPage(view: AdminView): Response {
  const body = `  <div class="admin-grid">
    <section class="admin-card">
      <h2>사용자</h2>
      <p class="admin-value">${view.users.count}</p>
      <p class="admin-sub">${view.users.today}</p>
    </section>
    <section class="admin-card">
      <h2>문서</h2>
      <p class="admin-value">${view.docs.count}</p>
      <p class="admin-sub">${view.docs.bytes}</p>
    </section>
  </div>
${signupCard(view.signups)}
  <div class="admin-grid">
${quotaCard('DB (D1)', view.d1)}
${quotaCard('첨부 (R2)', view.r2)}
  </div>
    <p class="admin-note">하루는 UTC 자정(한국 시간 오전 9시)에 바뀝니다. 첨부는 D1 기록의 합이라 지운 계정의 파일을 비우는 동안 실제보다 작을 수 있습니다.</p>`
  return renderShell({ status: 200, updatedAt: view.updatedAt, body })
}

export function renderAdminError(now: number): Response {
  return renderShell({ status: 500, updatedAt: adminHeading(now), body: '    <p>숫자를 읽지 못했습니다. 잠시 뒤 새로고침하세요.</p>' })
}

// 거부는 모두 정적 자산이 없는 경로에 주는 응답 그대로 — 존재를 드러내지 않는다
export async function handleAdminPage(request: Request, env: Env): Promise<Response> {
  const ids = parseAdminIds(readVar(env, 'ADMIN_USER_IDS'))
  if (ids.size === 0) return env.ASSETS.fetch(request)
  let user: Awaited<ReturnType<typeof getUser>>
  try {
    user = await getUser(request, env)
  } catch (err) {
    console.error(err)
    return env.ASSETS.fetch(request)
  }
  if (!user) return new Response(null, { status: 302, headers: { Location: '/login?return=%2Fadmin', 'Cache-Control': 'no-store' } })
  if (!ids.has(user.id) || (request.method !== 'GET' && request.method !== 'HEAD')) return env.ASSETS.fetch(request)
  const now = Date.now()
  try {
    return renderAdminPage(adminView(await readAdminStats(env.DB, now, parseRange(new URL(request.url).searchParams.get('days'))), now))
  } catch (err) {
    console.error(err)
    return renderAdminError(now)
  }
}
