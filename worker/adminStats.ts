// /admin 숫자 — D1 batch 세 문장과 화면 값 (specs/features/F-4019.md 2~3장)
export const D1_LIMIT_BYTES = 500_000_000
export const R2_LIMIT_BYTES = 10_000_000_000

const DAY_MS = 86_400_000
export const RANGES = [7, 30, 90] as const

export interface AdminStats {
  users: number
  signups: number[]
  contentBytes: number
  docs: number
  d1Bytes: number | null
  r2Bytes: number
}

export interface QuotaView {
  size: string
  note: string
  pct: number
  over: boolean
}

export interface AdminView {
  updatedAt: string
  users: { count: string; today: string }
  signups: { range: number; total: string; peak: string | null; days: { label: string; count: number; heightPct: number }[] }
  docs: { count: string; bytes: string }
  d1: QuotaView
  r2: QuotaView
}

export function parseRange(raw: string | null): number {
  return RANGES.find((d) => String(d) === raw) ?? RANGES[0]
}

function dayStarts(now: number, range: number): number[] {
  const today = now - (now % DAY_MS)
  return Array.from({ length: range }, (_, i) => today - (range - 1 - i) * DAY_MS)
}

export async function readAdminStats(db: D1Database, now: number, range: number = RANGES[0]): Promise<AdminStats> {
  const starts = dayStarts(now, range)
  const [usersRes, attachRes, signupRes] = await db.batch<Record<string, number>>([
    db.prepare('SELECT COUNT(*) AS users, COALESCE(SUM(content_bytes), 0) AS bytes, COALESCE(SUM(doc_count), 0) AS docs FROM users'),
    db.prepare('SELECT COALESCE(SUM(size), 0) AS total FROM attachments'),
    db
      .prepare(`SELECT CAST((created_at - ?1) / ${DAY_MS} AS INTEGER) AS day, COUNT(*) AS n FROM users WHERE created_at >= ?1 AND created_at < ?2 GROUP BY day`)
      .bind(starts[0], starts[range - 1] + DAY_MS),
  ])
  const row = usersRes.results[0] ?? {}
  const byDay = new Map(signupRes.results.map((r) => [Number(r.day), Number(r.n)]))
  const size = (usersRes.meta as { size_after?: unknown } | undefined)?.size_after
  return {
    users: Number(row.users ?? 0),
    signups: starts.map((_, i) => byDay.get(i) ?? 0),
    contentBytes: Number(row.bytes ?? 0),
    docs: Number(row.docs ?? 0),
    d1Bytes: typeof size === 'number' ? size : null,
    r2Bytes: Number(attachRes.results[0]?.total ?? 0),
  }
}

const numberText = new Intl.NumberFormat('ko-KR')

export function formatBytes(bytes: number): string {
  return bytes < 1_000_000_000 ? `${(bytes / 1_000_000).toFixed(1)} MB` : `${(bytes / 1_000_000_000).toFixed(1)} GB`
}

export function quotaView(bytes: number | null, limit: number, limitLabel: string): QuotaView {
  if (bytes === null) return { size: '—', note: '용량을 읽지 못했습니다', pct: 0, over: false }
  const over = bytes > limit
  const percent = Math.floor((bytes / limit) * 100)
  const tail = over ? `${formatBytes(bytes - limit)} 초과` : `${formatBytes(limit - bytes)} 남음`
  return { size: formatBytes(bytes), note: `${limitLabel} 중 ${percent}% · ${tail}`, pct: Math.min(100, percent), over }
}

export function adminHeading(now: number): string {
  return new Date(now).toISOString().slice(0, 16).replace('T', ' ')
}

export function adminView(stats: AdminStats, now: number): AdminView {
  const range = stats.signups.length
  const max = Math.max(...stats.signups)
  const days = dayStarts(now, range).map((start, i) => ({
    label: new Date(start).toISOString().slice(5, 10),
    count: stats.signups[i],
    heightPct: max > 0 ? Math.round((stats.signups[i] / max) * 100) : 0,
  }))
  const peak = max > 0 ? `가장 많은 날 ${days[stats.signups.lastIndexOf(max)].label} · ${numberText.format(max)}명` : null
  return {
    updatedAt: adminHeading(now),
    users: { count: `${numberText.format(stats.users)}명`, today: `오늘 가입 ${numberText.format(stats.signups[range - 1])}` },
    signups: { range, total: `${numberText.format(stats.signups.reduce((a, b) => a + b, 0))}명`, peak, days },
    docs: { count: `${numberText.format(stats.docs)}개`, bytes: `본문 합계 ${formatBytes(stats.contentBytes)}` },
    d1: quotaView(stats.d1Bytes, D1_LIMIT_BYTES, '500 MB'),
    r2: quotaView(stats.r2Bytes, R2_LIMIT_BYTES, '10 GB'),
  }
}
