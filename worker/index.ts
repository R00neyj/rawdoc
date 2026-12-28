import { errorResponse, jsonResponse } from './http'
import { getUser, getUserRefreshing, type AuthUser } from './auth'
import { cleanupExpiredAuth, getAuth } from './authServer'
import { admitClientRegistration, cleanupOAuth, handleAuthServerMetadata } from './oauthServer'
import { isAllowedOrigin, needsOriginCheck } from './origin'
import { loginReturn, renderLoginPage } from './loginPage'
import {
  OAUTH_EXPIRED_PATH,
  handleConsentPage,
  handleConsentSubmit,
  handleOAuthErrorPage,
  handleOAuthLoginPage,
  isLiveOAuthQuery,
  oauthLoginReturn,
} from './oauthConsent'
import { handleAdminPage } from './adminPage'
import { handleLimitsPage } from './limitsPage'
import {
  handleCreateDoc,
  handleDeleteDoc,
  handleGetDoc,
  handleListDocs,
  handleMoveDocFolder,
  handleSetPinned,
  handleUpdateDoc,
} from './docs'
import { handleApproveAccessRequest, handleDeleteAccessRequest, handleGetAccessRequest, handlePostAccessRequest, handleRejectAccessRequest, purgeAccessRequests } from './accessRequests'
import { handleCreateRequestToken } from './requestTokens'
import { handleCreateFolder, handleDeleteFolder, handleListFolders, handleUpdateFolder } from './folders'
import {
  handleCreateDocLink,
  handleCreateFolderLink,
  handleDeleteDocLink,
  handleDeleteFolderLink,
  handleGetDocLink,
  handleGetDocShareSet,
  handleGetFolderLink,
  handlePublicGetDoc,
  handlePublicGetDocSet,
  handlePublicGetDocSetDoc,
  handlePublicGetFolder,
  handlePublicGetFolderDoc,
} from './links'
import {
  handleDeleteAttachment,
  handleGetAttachment,
  handleGetUsage,
  handlePublicGetAttachment,
  handlePublicGetDocSetAttachment,
  handlePublicGetFolderAttachment,
  handleUploadAttachment,
} from './attachments'
import {
  handleDeleteDocGrant,
  handleDeleteFolderGrant,
  handleGetDocGrants,
  handleGetFolderGrants,
  handleLeaveDocShare,
  handleLeaveFolderShare,
  handleGetShared,
  handlePutDocGrant,
  handlePutFolderGrant,
} from './grants'
import { handleCreateSharedFolderDoc } from './sharedCreate'
import { handleListShares } from './shares'
import { handleGetCommentCount, handleGetDocPeople, handleImportComments } from './commentsApi'
import { handleListNotifications, handleReadNotifications } from './notifications'
import { cleanupServerAttachments } from './attachmentGc'
import { cleanupComments } from './commentGc'
import { handleCreateToken, handleDeleteToken, handleListTokens } from './apiTokens'
import { handleDeleteConnectedApp, handleListConnectedApps } from './connectedApps'
import { handleProtectedResourceMetadata } from './mcpAuth'
import { handleOpenaiChallenge } from './openaiChallenge'
import { handleReviewLogin, reviewLoginConfig } from './reviewLogin'
import {
  handleCreateAttachmentV1,
  handleCreateDocLinkV1,
  handleCreateDocV1,
  handleCreateFolderV1,
  handleDeleteDocV1,
  handleDeleteFolderV1,
  handleGetDocV1,
  handleListDocsV1,
  handleListSharedV1,
  handleMoveDocFolderV1,
  handleUpdateDocV1,
} from './v1'
import { handleSearchV1 } from './v1Search'
import { handleMcp } from './mcp'
import { handleDeleteE2eeKeys, handleGetE2eeKeys, handlePutE2eeKeys } from './e2eeKeys'
import { handleSetDocE2ee } from './e2eeDocs'
import { handleGetUserCss, handlePutUserCss } from './userCss'
import { handleGetUserPrefs, handlePutUserPrefs } from './userPrefs'
import { renderPublicPage } from './publicPage'
import { renderWelcomePage } from './welcomePage'
import { rootTarget, withRootHeaders, withWelcomeHeaders } from './rootRoute'
import { withSecurityHeaders } from './securityHeaders'
import { cleanupCspReports, handleCspReport } from './cspReport'
import { CSP_REPORT_PATH, createCspNonce } from '../src/lib/site/cspPolicy'
import { WELCOME_PATH } from '../src/lib/site/siteChrome'
import { handleDocSocket } from './docSocket'
import { DOC_SOCKET_PREFIX } from '../src/lib/live/docRoomProtocol'
import { isWriteRoute, runWriteGate } from './writeGate'
import { handleDeleteAccount, handleGetAccount } from './account'
import { PURGE_CRON, cronPurgeCalls, runPurgeJobs } from './purgeJobs'
import { expireTrash, handleEmptyTrash, handleListTrash, handlePurgeTrashDoc, handleRestoreTrash } from './trash'
import { usageOf } from './usage'
import { handleDeletePushSubscription, handleGetPushKey, handlePostPushTest, handlePutPushSubscription } from './pushApi'
import { cleanupPushSubscriptions, loadVapid } from './pushServer'
import { handleGithubCallback, handleGithubConnect, handleGithubDeleteAccount, handleGithubSetup, handleGithubStatus } from './githubAuth'
import { handleGithubBranches, handleGithubFile, handleGithubRepos, handleGithubTree } from './githubRepos'
import { handleDeleteDocGithub, handleGetDocGithub, handlePullDocGithub, handlePutDocGithub, handleSyncedDocGithub } from './githubLinks'
import {
  handleGetGithubImages,
  handleGithubImageSources,
  handleGithubImg,
  handleGithubRaw,
  handlePublicDocSetGithubImg,
  handlePublicFolderGithubImg,
  handlePublicGithubImg,
  handlePutGithubImage,
} from './githubImages'
import { handleGithubBlobs, handleGithubPush, handleGithubPushPlan } from './githubPush'

export { DocRoom } from './docRoom'

type RouteHandler = (
  request: Request,
  env: Env,
  ctx: ExecutionContext,
  params: Record<string, string>,
) => Promise<Response>

interface Route {
  method: string
  path: string
  handler: RouteHandler
}

// ':id' 같은 세그먼트를 params 로 뽑는다. 세그먼트 수가 다르면 매치하지 않는다
export function matchPath(pattern: string, pathname: string): Record<string, string> | null {
  const patternParts = pattern.split('/').filter(Boolean)
  const pathParts = pathname.split('/').filter(Boolean)
  if (patternParts.length !== pathParts.length) return null

  const params: Record<string, string> = {}
  for (let i = 0; i < patternParts.length; i++) {
    const part = patternParts[i]
    if (part.startsWith(':')) {
      try {
        params[part.slice(1)] = decodeURIComponent(pathParts[i])
      } catch {
        return null // 잘못된 % 인코딩은 500 이 아니라 404
      }
    } else if (part !== pathParts[i]) {
      return null
    }
  }
  return params
}

async function handleHealth(_request: Request, env: Env): Promise<Response> {
  try {
    await env.DB.prepare('SELECT 1').first()
    return jsonResponse({ ok: true, db: true })
  } catch (err) {
    console.error(err)
    return jsonResponse({ ok: false, db: false }, 503)
  }
}

// /api/me·/v1/me 200 몸통 — warned 는 blocked 와 무관한 원래 값 (F-2028 7.1)
async function meBody(env: Env, user: AuthUser) {
  const usage = await usageOf(env, user)
  return { id: user.id, email: user.email, blocked: usage.blockedAt !== null, warned: usage.warnedAt !== null }
}

async function handleMe(request: Request, env: Env): Promise<Response> {
  const user = await getUser(request, env)
  if (!user) return errorResponse('unauthenticated', 401)
  return jsonResponse(await meBody(env, user))
}

// GET /api/me 만 세션을 연장한다 — 만료 세션의 401 에도 쿠키 지우는 줄을 싣는다 (F-2033 3.3)
async function handleApiMe(request: Request, env: Env): Promise<Response> {
  const { user, setCookies } = await getUserRefreshing(request, env)
  const res = user ? jsonResponse(await meBody(env, user)) : errorResponse('unauthenticated', 401)
  for (const cookie of setCookies) res.headers.append('Set-Cookie', cookie)
  return res
}

function redirect(location: string, status: 302 | 303): Response {
  return new Response(null, { status, headers: { Location: location, 'Cache-Control': 'no-store' } })
}

function withError(url: string, code: string): string {
  return `${url}${url.includes('?') ? '&' : '?'}error=${code}`
}

// 앱의 로그인 진입 주소 — 세션이 있으면 복귀 주소, 없으면 /login (F-2033 7.3)
async function handleLogin(request: Request, env: Env): Promise<Response> {
  const target = loginReturn(new URL(request.url).searchParams.get('return'))
  const user = await getUser(request, env)
  return redirect(user ? target.successUrl : target.failureUrl, 302)
}

const MAX_LOGIN_FORM_BYTES = 4096

// /login 폼 제출 — 서버에서 signInSocial 을 불러 제공자 인증 주소로 보낸다 (F-2033 7.3)
async function handleLoginStart(request: Request, env: Env): Promise<Response> {
  const length = request.headers.get('Content-Length')
  const type = request.headers.get('Content-Type') ?? ''
  const badRequest = redirect(withError('/login', 'bad_request'), 303)
  if (!length || !/^\d+$/.test(length) || Number(length) > MAX_LOGIN_FORM_BYTES) return badRequest
  if (!type.startsWith('application/x-www-form-urlencoded')) return badRequest
  let form: FormData
  try {
    form = await request.formData()
  } catch {
    return badRequest
  }
  // 앱 연결 이어가기 — return 은 읽지 않는다 (F-4010 3장)
  const rawQuery = form.get('oauth_query')
  const oauthQuery = typeof rawQuery === 'string' ? rawQuery : null
  if (rawQuery !== null && (oauthQuery === null || !(await isLiveOAuthQuery(oauthQuery, env)))) return redirect(OAUTH_EXPIRED_PATH, 303)
  const rawReturn = form.get('return')
  const target = oauthQuery !== null ? oauthLoginReturn(oauthQuery) : loginReturn(typeof rawReturn === 'string' ? rawReturn : null)
  const provider = form.get('provider')
  if (provider !== 'google' && provider !== 'github') return redirect(withError(target.failureUrl, 'bad_request'), 303)
  const [clientId, clientSecret] =
    provider === 'google' ? [env.GOOGLE_CLIENT_ID, env.GOOGLE_CLIENT_SECRET] : [env.GITHUB_CLIENT_ID, env.GITHUB_CLIENT_SECRET]
  if (!clientId || !clientSecret) {
    console.error('oauth provider not configured', provider)
    return redirect(withError(target.failureUrl, 'provider_unavailable'), 303)
  }
  try {
    // 요청 Origin 은 관문이 이미 봤다 — 빈 헤더라야 로컬에서 바뀐 Origin 이 better-auth 검사에 다시 걸리지 않는다
    const { headers, response } = await getAuth(env).api.signInSocial({
      body: {
        provider,
        callbackURL: target.successUrl,
        errorCallbackURL: target.failureUrl,
        ...(oauthQuery !== null ? { oauth_query: oauthQuery } : {}),
      },
      headers: new Headers(),
      returnHeaders: true,
    })
    if (!response.url) throw new Error('signInSocial returned no url')
    const res = redirect(response.url, 303)
    for (const cookie of headers.getSetCookie()) res.headers.append('Set-Cookie', cookie)
    return res
  } catch (err) {
    console.error(err)
    return redirect(withError(target.failureUrl, 'internal_server_error'), 303)
  }
}

// 세션 판정이 던져도(설정 오류) 페이지는 그린다 — 버튼을 누르면 POST /api/login 이 오류 줄로 돌려보낸다 (F-2033 7.2)
async function handleLoginPage(request: Request, env: Env): Promise<Response> {
  if (request.method !== 'GET' && request.method !== 'HEAD') return errorResponse('method_not_allowed', 405)
  const url = new URL(request.url)
  // 앱 연결 이어가기·플러그인 오류는 세션 판정보다 앞 (F-4010 3장)
  const oauthPage = await handleOAuthLoginPage(url, env)
  if (oauthPage) return oauthPage
  const target = loginReturn(url.searchParams.get('return'))
  let user: AuthUser | null = null
  try {
    user = await getUser(request, env)
  } catch (err) {
    console.error(err)
  }
  // 계정 삭제의 다시 로그인 — 세션이 있어도 페이지를 그린다 (F-2038 4.4)
  const reauth = url.searchParams.get('reauth') === '1'
  if (user && !reauth) return redirect(target.successUrl, 302)
  return renderLoginPage({ returnHash: target.hash, error: url.searchParams.get('error'), reauth, passwordLogin: reviewLoginConfig(env) !== null })
}

// better-auth 가 여는 경로 중 콜백 둘·로그아웃·OAuth 인가 서버 넷만 넘긴다 (F-2033 7.4, F-4009 3장)
const AUTH_ROUTES = new Set([
  'GET /api/auth/callback/google',
  'GET /api/auth/callback/github',
  'POST /api/auth/sign-out',
  'GET /api/auth/oauth2/authorize',
  'POST /api/auth/oauth2/token',
  'POST /api/auth/oauth2/register',
  'POST /api/auth/oauth2/revoke',
])

// 서버 간 호출이라 쿠키도 Origin 도 없다 — Origin 관문을 건너뛰고 본문을 그대로 넘긴다 (F-4009 3장)
const OAUTH_SERVER_ROUTES = new Set(['POST /api/auth/oauth2/token', 'POST /api/auth/oauth2/register', 'POST /api/auth/oauth2/revoke'])

const AUTH_SERVER_METADATA_PATHS = new Set(['/.well-known/oauth-authorization-server', '/.well-known/oauth-authorization-server/api/auth'])
const PROTECTED_RESOURCE_PATHS = new Set(['/.well-known/oauth-protected-resource', '/.well-known/oauth-protected-resource/mcp'])

async function runQuietly(task: () => Promise<unknown>): Promise<void> {
  try {
    await task()
  } catch (err) {
    console.error(err)
  }
}

const routes: Route[] = [
  { method: 'GET', path: '/api/health', handler: handleHealth },
  { method: 'GET', path: '/api/me', handler: handleApiMe },
  { method: 'GET', path: '/api/login', handler: handleLogin },
  { method: 'GET', path: '/api/account', handler: handleGetAccount },
  { method: 'DELETE', path: '/api/account', handler: handleDeleteAccount },
  { method: 'POST', path: '/api/login', handler: handleLoginStart },
  { method: 'POST', path: '/api/login/password', handler: handleReviewLogin },
  { method: 'POST', path: '/api/oauth/consent', handler: handleConsentSubmit },
  { method: 'GET', path: '/api/docs', handler: handleListDocs },
  { method: 'POST', path: '/api/docs', handler: handleCreateDoc },
  { method: 'GET', path: '/api/docs/:id', handler: handleGetDoc },
  { method: 'PUT', path: '/api/docs/:id', handler: handleUpdateDoc },
  { method: 'DELETE', path: '/api/docs/:id', handler: handleDeleteDoc },
  { method: 'PUT', path: '/api/docs/:id/folder', handler: handleMoveDocFolder },
  { method: 'PUT', path: '/api/docs/:id/pin', handler: handleSetPinned },
  { method: 'PUT', path: '/api/docs/:id/e2ee', handler: handleSetDocE2ee },
  { method: 'GET', path: '/api/trash', handler: handleListTrash },
  { method: 'DELETE', path: '/api/trash', handler: handleEmptyTrash },
  { method: 'POST', path: '/api/trash/:id/restore', handler: handleRestoreTrash },
  { method: 'DELETE', path: '/api/trash/:id', handler: handlePurgeTrashDoc },
  { method: 'GET', path: '/api/e2ee/keys', handler: handleGetE2eeKeys },
  { method: 'PUT', path: '/api/e2ee/keys', handler: handlePutE2eeKeys },
  { method: 'DELETE', path: '/api/e2ee/keys', handler: handleDeleteE2eeKeys },
  { method: 'GET', path: '/api/user-css', handler: handleGetUserCss },
  { method: 'PUT', path: '/api/user-css', handler: handlePutUserCss },
  { method: 'GET', path: '/api/user-prefs', handler: handleGetUserPrefs },
  { method: 'PUT', path: '/api/user-prefs', handler: handlePutUserPrefs },
  { method: 'GET', path: '/api/docs/:id/link', handler: handleGetDocLink },
  { method: 'POST', path: '/api/docs/:id/link', handler: handleCreateDocLink },
  { method: 'DELETE', path: '/api/docs/:id/link', handler: handleDeleteDocLink },
  { method: 'POST', path: '/api/docs/:id/request-token', handler: handleCreateRequestToken },
  { method: 'GET', path: '/api/docs/:id/share-set', handler: handleGetDocShareSet },
  { method: 'GET', path: '/api/docs/:id/people', handler: handleGetDocPeople },
  { method: 'GET', path: '/api/docs/:id/comments/count', handler: handleGetCommentCount },
  { method: 'POST', path: '/api/docs/:id/comments/import', handler: handleImportComments },
  { method: 'GET', path: '/api/notifications', handler: handleListNotifications },
  { method: 'POST', path: '/api/notifications/read', handler: handleReadNotifications },
  { method: 'GET', path: '/api/folders', handler: handleListFolders },
  { method: 'POST', path: '/api/folders', handler: handleCreateFolder },
  { method: 'PUT', path: '/api/folders/:id', handler: handleUpdateFolder },
  { method: 'DELETE', path: '/api/folders/:id', handler: handleDeleteFolder },
  { method: 'GET', path: '/api/folders/:id/link', handler: handleGetFolderLink },
  { method: 'POST', path: '/api/folders/:id/link', handler: handleCreateFolderLink },
  { method: 'DELETE', path: '/api/folders/:id/link', handler: handleDeleteFolderLink },
  { method: 'GET', path: '/api/docs/:id/grants', handler: handleGetDocGrants },
  { method: 'PUT', path: '/api/docs/:id/grants/:email', handler: handlePutDocGrant },
  { method: 'DELETE', path: '/api/docs/:id/grants/:email', handler: handleDeleteDocGrant },
  { method: 'GET', path: '/api/folders/:id/grants', handler: handleGetFolderGrants },
  { method: 'PUT', path: '/api/folders/:id/grants/:email', handler: handlePutFolderGrant },
  { method: 'DELETE', path: '/api/folders/:id/grants/:email', handler: handleDeleteFolderGrant },
  { method: 'GET', path: '/api/shared', handler: handleGetShared },
  { method: 'POST', path: '/api/shared/folders/:id/docs', handler: handleCreateSharedFolderDoc },
  { method: 'DELETE', path: '/api/shared/docs/:id', handler: handleLeaveDocShare },
  { method: 'DELETE', path: '/api/shared/folders/:id', handler: handleLeaveFolderShare },
  { method: 'GET', path: '/api/shares', handler: handleListShares },
  { method: 'GET', path: '/api/tokens', handler: handleListTokens },
  { method: 'POST', path: '/api/tokens', handler: handleCreateToken },
  { method: 'DELETE', path: '/api/tokens/:id', handler: handleDeleteToken },
  { method: 'GET', path: '/api/connected-apps', handler: handleListConnectedApps },
  { method: 'DELETE', path: '/api/connected-apps/:id', handler: handleDeleteConnectedApp },
  { method: 'GET', path: '/api/access-requests/link/:token', handler: handleGetAccessRequest },
  { method: 'POST', path: '/api/access-requests/link/:token', handler: handlePostAccessRequest },
  { method: 'DELETE', path: '/api/access-requests/link/:token', handler: handleDeleteAccessRequest },
  { method: 'POST', path: '/api/access-requests/:id/approve', handler: handleApproveAccessRequest },
  { method: 'POST', path: '/api/access-requests/:id/reject', handler: handleRejectAccessRequest },
  { method: 'GET', path: '/pub/docs/:token', handler: handlePublicGetDoc },
  { method: 'GET', path: '/pub/docs/:token/set', handler: handlePublicGetDocSet },
  { method: 'GET', path: '/pub/docs/:token/docs/:docId', handler: handlePublicGetDocSetDoc },
  {
    method: 'GET',
    path: '/pub/docs/:token/docs/:docId/attachments/:idext',
    handler: handlePublicGetDocSetAttachment,
  },
  { method: 'GET', path: '/api/push/key', handler: handleGetPushKey },
  { method: 'PUT', path: '/api/push/subscription', handler: handlePutPushSubscription },
  { method: 'DELETE', path: '/api/push/subscription', handler: handleDeletePushSubscription },
  { method: 'POST', path: '/api/push/test', handler: handlePostPushTest },
  { method: 'GET', path: '/api/github/status', handler: handleGithubStatus },
  { method: 'GET', path: '/api/github/connect', handler: handleGithubConnect },
  { method: 'GET', path: '/api/github/callback', handler: handleGithubCallback },
  { method: 'GET', path: '/api/github/setup', handler: handleGithubSetup },
  { method: 'DELETE', path: '/api/github/account', handler: handleGithubDeleteAccount },
  { method: 'GET', path: '/api/github/repos', handler: handleGithubRepos },
  { method: 'GET', path: '/api/github/branches', handler: handleGithubBranches },
  { method: 'GET', path: '/api/github/tree', handler: handleGithubTree },
  { method: 'POST', path: '/api/github/file', handler: handleGithubFile },
  { method: 'GET', path: '/api/docs/:id/github', handler: handleGetDocGithub },
  { method: 'PUT', path: '/api/docs/:id/github', handler: handlePutDocGithub },
  { method: 'DELETE', path: '/api/docs/:id/github', handler: handleDeleteDocGithub },
  { method: 'POST', path: '/api/docs/:id/github/pull', handler: handlePullDocGithub },
  { method: 'POST', path: '/api/docs/:id/github/synced', handler: handleSyncedDocGithub },
  { method: 'POST', path: '/api/docs/:id/github/image-sources', handler: handleGithubImageSources },
  { method: 'GET', path: '/api/docs/:id/github/raw', handler: handleGithubRaw },
  { method: 'PUT', path: '/api/docs/:id/github/images', handler: handlePutGithubImage },
  { method: 'GET', path: '/api/docs/:id/github/images', handler: handleGetGithubImages },
  { method: 'GET', path: '/api/docs/:id/github/img', handler: handleGithubImg },
  { method: 'GET', path: '/pub/docs/:token/gh', handler: handlePublicGithubImg },
  { method: 'GET', path: '/pub/docs/:token/docs/:docId/gh', handler: handlePublicDocSetGithubImg },
  { method: 'GET', path: '/pub/folders/:token/docs/:docId/gh', handler: handlePublicFolderGithubImg },
  { method: 'POST', path: '/api/docs/:id/github/push-plan', handler: handleGithubPushPlan },
  { method: 'POST', path: '/api/docs/:id/github/blobs', handler: handleGithubBlobs },
  { method: 'POST', path: '/api/docs/:id/github/push', handler: handleGithubPush },
  { method: 'GET', path: '/api/usage', handler: handleGetUsage },
  { method: 'PUT', path: '/api/attachments/:idext', handler: handleUploadAttachment },
  { method: 'GET', path: '/api/attachments/:idext', handler: handleGetAttachment },
  { method: 'DELETE', path: '/api/attachments/:idext', handler: handleDeleteAttachment },
  { method: 'GET', path: '/pub/docs/:token/attachments/:idext', handler: handlePublicGetAttachment },
  { method: 'GET', path: '/pub/folders/:token', handler: handlePublicGetFolder },
  { method: 'GET', path: '/pub/folders/:token/docs/:docId', handler: handlePublicGetFolderDoc },
  {
    method: 'GET',
    path: '/pub/folders/:token/docs/:docId/attachments/:idext',
    handler: handlePublicGetFolderAttachment,
  },
  { method: 'GET', path: '/v1/docs', handler: handleListDocsV1 },
  { method: 'POST', path: '/v1/docs', handler: handleCreateDocV1 },
  { method: 'GET', path: '/v1/docs/:id', handler: handleGetDocV1 },
  { method: 'PUT', path: '/v1/docs/:id', handler: handleUpdateDocV1 },
  { method: 'GET', path: '/v1/folders', handler: handleListFolders },
  { method: 'POST', path: '/v1/folders', handler: handleCreateFolderV1 },
  { method: 'POST', path: '/v1/attachments', handler: handleCreateAttachmentV1 },
  { method: 'GET', path: '/v1/attachments/:idext', handler: handleGetAttachment },
  { method: 'POST', path: '/v1/docs/:id/link', handler: handleCreateDocLinkV1 },
  { method: 'DELETE', path: '/v1/docs/:id', handler: handleDeleteDocV1 },
  { method: 'PUT', path: '/v1/docs/:id/folder', handler: handleMoveDocFolderV1 },
  { method: 'DELETE', path: '/v1/folders/:id', handler: handleDeleteFolderV1 },
  { method: 'GET', path: '/v1/shared', handler: handleListSharedV1 },
  { method: 'GET', path: '/v1/search', handler: handleSearchV1 },
  { method: 'GET', path: '/v1/me', handler: handleMe },
]

async function handleRequest(request: Request, env: Env, ctx: ExecutionContext, nonce: string): Promise<Response> {
    const url = new URL(request.url)

    // 위반 보고 — 세션 없이 받는다. Origin 은 핸들러가 본다 (F-4001 4.2)
    if (url.pathname === CSP_REPORT_PATH) return handleCspReport(request, env)

    // 실시간 동기화 소켓 — JSON API 분기보다 앞에서 받는다 (F-304 4.1)
    if (url.pathname.startsWith('/ws/')) {
      const rest = url.pathname.startsWith(DOC_SOCKET_PREFIX) ? url.pathname.slice(DOC_SOCKET_PREFIX.length) : ''
      if (!rest || rest.includes('/')) return errorResponse('not_found', 404)
      let docId: string
      try {
        docId = decodeURIComponent(rest)
      } catch {
        return errorResponse('not_found', 404)
      }
      try {
        return await handleDocSocket(request, env, docId)
      } catch (err) {
        console.error(err)
        return errorResponse('internal', 500)
      }
    }

    if (url.pathname === '/mcp') return handleMcp(request, env, ctx)

    if (!url.pathname.startsWith('/api/') && !url.pathname.startsWith('/pub/') && !url.pathname.startsWith('/v1/')) {
      if (url.pathname.startsWith('/p/')) {
        const publicPage = await renderPublicPage(request, env, url.pathname)
        if (publicPage) return publicPage
        // 토큰 형식 오류·폐기·없는 링크 — 앱을 준다. PublicView 가 "링크를 찾을 수 없습니다" 를 보여준다 (F-272.md 7.1)
        return env.ASSETS.fetch(new URL('/', url))
      }
      if (url.pathname === '/login') {
        return handleLoginPage(request, env)
      }
      if (url.pathname === '/oauth/consent' || url.pathname === '/oauth/error') {
        try {
          return url.pathname === '/oauth/consent' ? await handleConsentPage(request, env) : handleOAuthErrorPage(request)
        } catch (err) {
          console.error(err)
          return errorResponse('internal', 500)
        }
      }
      if (url.pathname === '/admin') return handleAdminPage(request, env)
      if (url.pathname === '/limits') {
        return handleLimitsPage(request, env)
      }
      if (url.pathname === '/welcome') {
        return withWelcomeHeaders(renderWelcomePage({ path: WELCOME_PATH, nonce }))
      }
      if (url.pathname === '/') {
        if (rootTarget(request) === 'landing') {
          return withRootHeaders(renderWelcomePage({ nonce }))
        }
        const appRes = withRootHeaders(await env.ASSETS.fetch(request))
        // ?app=1 탈출구 응답은 중복 색인을 막는다 (2.3) — 평소 / 응답에는 붙이지 않는다
        if (url.searchParams.get('app') === '1') {
          const headers = new Headers(appRes.headers)
          headers.set('X-Robots-Tag', 'noindex')
          return new Response(appRes.body, { status: appRes.status, statusText: appRes.statusText, headers })
        }
        return appRes
      }
      // AS·보호 자원 메타데이터와 OpenAI 도메인 확인만 — 그 밖은 404 (F-4009, F-4011 3장)
      if (url.pathname.startsWith('/.well-known/')) {
        if (PROTECTED_RESOURCE_PATHS.has(url.pathname)) return handleProtectedResourceMetadata(request, env)
        if (url.pathname === '/.well-known/openai-apps-challenge') return handleOpenaiChallenge(request, env)
        if (!AUTH_SERVER_METADATA_PATHS.has(url.pathname)) return errorResponse('not_found', 404)
        try {
          return await handleAuthServerMetadata(request, env)
        } catch (err) {
          console.error(err)
          return errorResponse('internal', 500)
        }
      }
      return env.ASSETS.fetch(request)
    }

    try {
      const authRoute = `${request.method} ${url.pathname}`
      if (
        url.pathname.startsWith('/api/') &&
        needsOriginCheck(request.method) &&
        !OAUTH_SERVER_ROUTES.has(authRoute) &&
        !isAllowedOrigin(request.headers.get('Origin'), request, env)
      ) {
        return errorResponse('forbidden_origin', 403)
      }
      if (url.pathname.startsWith('/api/auth/')) {
        if (!AUTH_ROUTES.has(authRoute)) return errorResponse('not_found', 404)
        if (authRoute === 'POST /api/auth/oauth2/register') {
          const closed = await admitClientRegistration(request, env)
          if (closed) return closed
        }
        // workerd 는 본문 없는 POST 에도 빈 body 를 붙여 better-call 이 Content-Type 없음 415 를 낸다 — 로그아웃은 본문을 읽지 않는다
        const forwarded = authRoute === 'POST /api/auth/sign-out' ? new Request(request.url, { method: 'POST', headers: request.headers }) : request
        return await getAuth(env).handler(forwarded)
      }

      const matchingPath = routes
        .map((route) => ({ route, params: matchPath(route.path, url.pathname) }))
        .filter((m): m is { route: Route; params: Record<string, string> } => m.params !== null)
      if (matchingPath.length === 0) {
        return errorResponse('not_found', 404)
      }

      const found = matchingPath.find((m) => m.route.method === request.method)
      if (!found) {
        return errorResponse('method_not_allowed', 405)
      }

      if (isWriteRoute(request.method, found.route.path)) {
        const gateResponse = await runWriteGate(request, env)
        if (gateResponse) return gateResponse
      }

      return await found.route.handler(request, env, ctx, found.params)
    } catch (err) {
      // requireUser 는 401 Response 를 던진다 — 그대로 돌려준다
      if (err instanceof Response) return err
      console.error(err)
      return errorResponse('internal', 500)
    }
}

export default {
  async fetch(request, env, ctx) {
    const nonce = createCspNonce()
    return withSecurityHeaders(await handleRequest(request, env, ctx, nonce), request, nonce)
  },
  async scheduled(event, env, ctx) {
    const now = Date.now()
    // 10분 Cron 은 휴지통 만료 → 정리 작업 차례. 만료는 던지지 않고 쓴 문장 수만큼 비우기 호출을 줄인다 (F-2038 5.5, F-3023 5장)
    if (event?.cron === PURGE_CRON) {
      ctx.waitUntil(expireTrash(env, now).then((used) => runQuietly(() => runPurgeJobs(env, now, cronPurgeCalls(used)))))
      return
    }
    ctx.waitUntil(runQuietly(() => cleanupServerAttachments(env, now)))
    // OAuth 정리는 따로 runQuietly 지만 waitUntil 개수는 그대로 둔다 (F-4009 3장)
    ctx.waitUntil(Promise.all([runQuietly(() => cleanupExpiredAuth(env, now)), runQuietly(() => cleanupOAuth(env, now))]))
    ctx.waitUntil(runQuietly(() => cleanupComments(env, now)))
    ctx.waitUntil(runQuietly(() => cleanupCspReports(env, now)))
    ctx.waitUntil(runQuietly(() => purgeAccessRequests(env, now)))
    // 비밀 값이 없으면 푸시가 꺼져 있다 — 구독 정리도 하지 않는다 (F-3003 6.4)
    if (await loadVapid(env)) ctx.waitUntil(runQuietly(() => cleanupPushSubscriptions(env, now)))
  },
} satisfies ExportedHandler<Env>
