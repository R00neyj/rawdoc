// /admin 숫자 읽기와 화면 값 (specs/features/F-4019.md A5~A7)
import { describe, expect, it } from 'vitest'
import { asD1, openTestDb } from '../../worker/testD1'
import { adminView, D1_LIMIT_BYTES, formatBytes, parseRange, quotaView, R2_LIMIT_BYTES, readAdminStats, type AdminStats } from '../../worker/adminStats'

const DAY = 86_400_000
const at = (iso: string) => Date.parse(iso)

function stats(over: Partial<AdminStats> = {}): AdminStats {
  return { users: 0, signups: [0, 0, 0, 0, 0, 0, 0], contentBytes: 0, docs: 0, d1Bytes: 0, r2Bytes: 0, ...over }
}

function insertUser(db: ReturnType<typeof openTestDb>, id: string, createdAt: number, bytes = 0, docs = 0) {
  db.prepare('INSERT INTO users (id, email, created_at, content_bytes, doc_count) VALUES (?,?,?,?,?)').run(id, `${id}@example.com`, createdAt, bytes, docs)
}

describe('F-4019 A5 날짜 7칸', () => {
  const now = at('2026-12-28T23:59:00Z')

  it('UTC 날짜 7개, 경계 가입을 맞는 날에 센다', async () => {
    const db = openTestDb()
    insertUser(db, 'a', at('2026-12-21T23:59:59.999Z'))
    insertUser(db, 'b', at('2026-12-22T00:00:00.000Z'))
    insertUser(db, 'c', at('2026-12-24T12:00:00Z'))
    insertUser(db, 'd', at('2026-12-28T00:00:00Z'))
    insertUser(db, 'e', at('2026-12-28T23:00:00Z'))
    const read = await readAdminStats(asD1(db), now)
    expect(read.users).toBe(5)
    expect(read.signups).toEqual([1, 0, 1, 0, 0, 0, 2])
    const view = adminView(read, now)
    expect(view.signups.days.map((d) => d.label)).toEqual(['12-22', '12-23', '12-24', '12-25', '12-26', '12-27', '12-28'])
    expect(view.signups.days.map((d) => d.count)).toEqual([1, 0, 1, 0, 0, 0, 2])
    expect(view.signups.total).toBe('4명')
    expect(view.users.today).toBe('오늘 가입 2')
  })

  it('막대 높이는 최대값 대비, 전부 0 이면 모두 0', () => {
    const view = adminView(stats({ signups: [1, 0, 2, 0, 4, 0, 0] }), now)
    expect(view.signups.days.map((d) => d.heightPct)).toEqual([25, 0, 50, 0, 100, 0, 0])
    expect(adminView(stats(), now).signups.days.map((d) => d.heightPct)).toEqual([0, 0, 0, 0, 0, 0, 0])
  })

  it('월 경계를 넘는 7일도 UTC 날짜로 센다', () => {
    const view = adminView(stats(), at('2027-01-02T00:00:00Z'))
    expect(view.signups.days.map((d) => d.label)).toEqual(['12-27', '12-28', '12-29', '12-30', '12-31', '01-01', '01-02'])
    expect(DAY).toBe(86_400_000)
  })

  it('90일을 고르면 90칸, 첫날 0시 전 가입은 빠진다', async () => {
    const db = openTestDb()
    const first = at('2026-12-28T00:00:00Z') - 89 * DAY
    insertUser(db, 'a', first - 1)
    insertUser(db, 'b', first)
    insertUser(db, 'c', at('2026-12-28T23:00:00Z'))
    const read = await readAdminStats(asD1(db), now, 90)
    expect(read.signups).toHaveLength(90)
    expect([read.signups[0], read.signups[89]]).toEqual([1, 1])
    const view = adminView(read, now)
    expect(view.signups).toMatchObject({ range: 90, total: '2명' })
    expect([view.signups.days[0].label, view.signups.days[89].label]).toEqual(['09-30', '12-28'])
    expect(view.users.today).toBe('오늘 가입 1')
  })

  it('가장 많은 날 — 같으면 최근 날, 가입이 없으면 없음', () => {
    expect(adminView(stats({ signups: [3, 0, 3, 0, 1, 0, 0] }), now).signups.peak).toBe('가장 많은 날 12-24 · 3명')
    expect(adminView(stats(), now).signups.peak).toBeNull()
  })

  it('parseRange 는 30·90 만 받고 나머지는 7', () => {
    expect(['30', '90', '7', null, '', '365', '30x', '-1'].map(parseRange)).toEqual([30, 90, 7, 7, 7, 7, 7, 7])
  })
})

describe('F-4019 A6 크기·퍼센트', () => {
  it('십진 MB·GB', () => {
    expect(formatBytes(38_200_000)).toBe('38.2 MB')
    expect(formatBytes(1_900_000_000)).toBe('1.9 GB')
    expect(formatBytes(0)).toBe('0.0 MB')
  })

  it('D1 줄: 한도 중 내림 퍼센트와 남은 크기', () => {
    const q = quotaView(38_200_000, D1_LIMIT_BYTES, '500 MB')
    expect(q).toMatchObject({ size: '38.2 MB', note: '500 MB 중 7% · 461.8 MB 남음', pct: 7, over: false })
  })

  it('넘으면 초과와 막대 100%', () => {
    const q = quotaView(512_000_000, D1_LIMIT_BYTES, '500 MB')
    expect(q.note).toBe('500 MB 중 102% · 12.0 MB 초과')
    expect(q.pct).toBe(100)
    expect(q.over).toBe(true)
  })

  it('크기를 못 읽으면 — 와 안내', () => {
    const q = quotaView(null, D1_LIMIT_BYTES, '500 MB')
    expect(q).toMatchObject({ size: '—', note: '용량을 읽지 못했습니다', pct: 0, over: false })
  })

  it('화면 값: 카드 문구와 한도 상수', () => {
    expect(D1_LIMIT_BYTES).toBe(500_000_000)
    expect(R2_LIMIT_BYTES).toBe(10_000_000_000)
    const view = adminView(stats({ users: 1234, docs: 2345, contentBytes: 1_500_000, d1Bytes: 38_200_000, r2Bytes: 1_900_000_000 }), at('2026-12-28T09:05:00Z'))
    expect(view.updatedAt).toBe('2026-12-28 09:05')
    expect(view.users.count).toBe('1,234명')
    expect(view.docs).toEqual({ count: '2,345개', bytes: '본문 합계 1.5 MB' })
    expect(view.d1.size).toBe('38.2 MB')
    expect(view.r2.note).toBe('10 GB 중 19% · 8.1 GB 남음')
  })
})

describe('F-4019 A7 readAdminStats', () => {
  it('사용자·첨부 합계, size_after 는 없으면 null', async () => {
    const db = openTestDb()
    const now = at('2026-12-28T12:00:00Z')
    insertUser(db, 'a', at('2026-12-27T01:00:00Z'), 100, 2)
    insertUser(db, 'b', at('2026-12-28T01:00:00Z'), 50, 1)
    insertUser(db, 'c', at('2026-01-01T00:00:00Z'), 10, 4)
    const att = db.prepare('INSERT INTO attachments (owner_id, id, ext, mime, size, width, height, created_at) VALUES (?,?,?,?,?,?,?,?)')
    att.run('a', 'x1', 'png', 'image/png', 1000, 1, 1, 0)
    att.run('b', 'x2', 'png', 'image/png', 234, 1, 1, 0)
    const read = await readAdminStats(asD1(db), now)
    expect(read).toEqual({ users: 3, signups: [0, 0, 0, 0, 0, 1, 1], contentBytes: 160, docs: 7, d1Bytes: null, r2Bytes: 1234 })
  })

  it('사용자·첨부가 없어도 0', async () => {
    const read = await readAdminStats(asD1(openTestDb()), at('2026-12-28T12:00:00Z'))
    expect(read).toMatchObject({ users: 0, signups: [0, 0, 0, 0, 0, 0, 0], contentBytes: 0, docs: 0, r2Bytes: 0 })
  })
})
