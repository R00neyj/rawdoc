// /admin 권한 판별·응답 갈래·화면 (specs/features/F-4019.md A1~A4, A8)
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

vi.mock('../../worker/auth', () => ({ getUser: vi.fn() }))

import { getUser } from '../../worker/auth'
import { handleAdminPage, parseAdminIds } from '../../worker/adminPage'

const getUserMock = vi.mocked(getUser)
const ORIGIN = 'https://rawdoc.app'
const OPERATOR = { id: 'op-id-1', email: 'op@example.com' }
const HIDDEN = new Response('not found', { status: 404, headers: { 'X-Hidden': '1' } })

function makeEnv(over: { ids?: string; batch?: () => Promise<unknown> } = {}) {
  const batch = vi.fn(
    over.batch ??
      (async () => [
        { results: [{ users: 1234, bytes: 1_500_000, docs: 2345 }], meta: { size_after: 38_200_000 } },
        { results: [{ total: 1_900_000_000 }], meta: {} },
        { results: [{ day: 0, n: 1 }, { day: 6, n: 2 }], meta: {} },
      ]),
  )
  const prepare = vi.fn(() => ({ bind: () => ({}) }))
  const assets = vi.fn(async () => HIDDEN)
  const env = {
    DB: { prepare, batch },
    ASSETS: { fetch: assets },
    ...(over.ids === undefined ? {} : { ADMIN_USER_IDS: over.ids }),
  } as unknown as Env
  return { env, batch, prepare, assets }
}

const get = (method = 'GET') => new Request(`${ORIGIN}/admin`, { method })

beforeEach(() => {
  vi.useFakeTimers({ toFake: ['Date'] })
  vi.setSystemTime(new Date('2026-12-28T23:59:00Z'))
  getUserMock.mockReset()
})
afterEach(() => {
  vi.useRealTimers()
  vi.restoreAllMocks()
})

describe('F-4019 A1 parseAdminIds', () => {
  it('빈 값은 빈 집합', () => {
    for (const raw of [undefined, '', ' , ,']) expect(parseAdminIds(raw).size).toBe(0)
  })
  it('쉼표·공백을 정리하고 대소문자는 그대로', () => {
    expect([...parseAdminIds(' a , b,,')]).toEqual(['a', 'b'])
    expect(parseAdminIds('A').has('a')).toBe(false)
  })
})

describe('F-4019 A2 숨김', () => {
  async function expectHidden(env: Env, assets: ReturnType<typeof vi.fn>, batch: ReturnType<typeof vi.fn>, prepare: ReturnType<typeof vi.fn>, request = get()) {
    const res = await handleAdminPage(request, env)
    expect(res).toBe(HIDDEN)
    expect(assets).toHaveBeenCalledWith(request)
    expect(batch).not.toHaveBeenCalled()
    expect(prepare).not.toHaveBeenCalled()
  }

  it('비밀 없음 — 운영자여도 로그아웃이어도 숨김', async () => {
    for (const user of [OPERATOR, null]) {
      getUserMock.mockResolvedValue(user)
      const { env, assets, batch, prepare } = makeEnv()
      await expectHidden(env, assets, batch, prepare)
    }
  })

  it('빈 값은 기능 꺼짐', async () => {
    getUserMock.mockResolvedValue(null)
    const { env, assets, batch, prepare } = makeEnv({ ids: ' , ' })
    await expectHidden(env, assets, batch, prepare)
  })

  it('다른 id', async () => {
    getUserMock.mockResolvedValue({ id: 'someone', email: 's@example.com' })
    const { env, assets, batch, prepare } = makeEnv({ ids: OPERATOR.id })
    await expectHidden(env, assets, batch, prepare)
  })

  it('getUser 가 던지면 숨김', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {})
    getUserMock.mockRejectedValue(new Error('boom'))
    const { env, assets, batch, prepare } = makeEnv({ ids: OPERATOR.id })
    await expectHidden(env, assets, batch, prepare)
  })

  it('운영자의 POST 는 숨김', async () => {
    getUserMock.mockResolvedValue(OPERATOR)
    const { env, assets, batch, prepare } = makeEnv({ ids: OPERATOR.id })
    await expectHidden(env, assets, batch, prepare, get('POST'))
  })
})

describe('F-4019 A3 화면', () => {
  it('운영자 GET·HEAD 는 200 과 머리 셋', async () => {
    getUserMock.mockResolvedValue(OPERATOR)
    for (const method of ['GET', 'HEAD']) {
      const { env } = makeEnv({ ids: `x, ${OPERATOR.id}` })
      const res = await handleAdminPage(get(method), env)
      expect(res.status).toBe(200)
      expect(res.headers.get('Content-Type')).toBe('text/html; charset=utf-8')
      expect(res.headers.get('Cache-Control')).toBe('private, no-store')
      expect(res.headers.get('X-Robots-Tag')).toBe('noindex')
    }
  })

  it('문구·천 단위·막대, 스크립트·이메일·id 없음', async () => {
    getUserMock.mockResolvedValue(OPERATOR)
    const { env, batch } = makeEnv({ ids: OPERATOR.id })
    const html = await (await handleAdminPage(get(), env)).text()
    expect(batch).toHaveBeenCalledTimes(1)
    expect(html).toContain('<title>관리자 · ')
    expect(html).toContain('<h1>관리자</h1>')
    expect(html).toContain('2026-12-28 23:59 UTC 기준 · 새로고침하면 다시 읽음')
    expect(html).toContain('1,234명')
    expect(html).toContain('오늘 가입 2')
    expect(html).toContain('3명')
    expect(html).toContain('12-22')
    expect(html).toContain('2,345개')
    expect(html).toContain('본문 합계 1.5 MB')
    expect(html).toContain('500 MB 중 7% · 461.8 MB 남음')
    expect(html).toContain('10 GB 중 19% · 8.1 GB 남음')
    expect(html).toContain('<meta name="robots" content="noindex">')
    expect(html).toContain('하루는 UTC 자정(한국 시간 오전 9시)에 바뀝니다.')
    expect(html).not.toContain('<script')
    expect(html).not.toContain(OPERATOR.email)
    expect(html).not.toContain(OPERATOR.id)
    expect(html).toContain('<a href="/admin" aria-current="page">7일</a>')
  })

  it('?days=30 은 30일을 고르고, 모르는 값은 7일이며 응답에 옮기지 않는다', async () => {
    getUserMock.mockResolvedValue(OPERATOR)
    const at30 = await (await handleAdminPage(new Request(`${ORIGIN}/admin?days=30`), makeEnv({ ids: OPERATOR.id }).env)).text()
    expect(at30).toContain('<a href="/admin?days=30" aria-current="page">30일</a>')
    expect(at30).toContain('최근 30일 가입')
    expect(at30.match(/class="admin-bar"/g)).toHaveLength(30)
    const odd = await (await handleAdminPage(new Request(`${ORIGIN}/admin?days=%3Cb%3E`), makeEnv({ ids: OPERATOR.id }).env)).text()
    expect(odd).toContain('최근 7일 가입')
    expect(odd).not.toContain('<b>')
  })
})

describe('F-4019 A4 로그아웃', () => {
  it('비밀이 있으면 /login 으로 보낸다', async () => {
    getUserMock.mockResolvedValue(null)
    const { env, batch, assets } = makeEnv({ ids: OPERATOR.id })
    const res = await handleAdminPage(get(), env)
    expect(res.status).toBe(302)
    expect(res.headers.get('Location')).toBe('/login?return=%2Fadmin')
    expect(res.headers.get('Cache-Control')).toBe('no-store')
    expect(batch).not.toHaveBeenCalled()
    expect(assets).not.toHaveBeenCalled()
  })
})

describe('F-4019 A8 읽기 실패', () => {
  it('batch 가 던지면 500 과 안내, 머리는 같다', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {})
    getUserMock.mockResolvedValue(OPERATOR)
    const { env } = makeEnv({
      ids: OPERATOR.id,
      batch: async () => {
        throw new Error('d1 down')
      },
    })
    const res = await handleAdminPage(get(), env)
    expect(res.status).toBe(500)
    expect(res.headers.get('Cache-Control')).toBe('private, no-store')
    expect(res.headers.get('X-Robots-Tag')).toBe('noindex')
    const html = await res.text()
    expect(html).toContain('<h1>관리자</h1>')
    expect(html).toContain('숫자를 읽지 못했습니다. 잠시 뒤 새로고침하세요.')
    expect(html).not.toContain('d1 down')
  })
})
