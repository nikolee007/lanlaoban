import { NextResponse } from 'next/server'
import type { NextRequest } from 'next/server'
import { bodyViolation } from './lib/sensitive'

/** 需要登录才能访问的路由 */
const PROTECTED_PATHS = [
  '/interview',
  '/brand-promotion',
  '/persona',
  '/digital-human',
  '/clone',
  '/dashboard',
  '/profile',
  '/settings',
  '/admin',
  '/api/ai-assistant',
  '/api/chat',
  '/api/copilotkit',
  '/api/admin',
  '/api/clone',
]

/** 始终公开的路由（无需登录） */
const PUBLIC_PATHS = [
  '/',
  '/login',
  '/pricing',
  '/faq',
  '/about',
  '/terms',
  '/privacy',
  '/coming-soon',
  '/api/auth/login',
  '/api/auth/register',
]

export async function middleware(request: NextRequest) {
  const { pathname } = request.nextUrl

  // 全产品违禁词守卫（2026-12-05）：所有 /api 写请求统一扫 body。
  // 读 clone 不消费原 body；非 JSON（上传/流式）解析失败直接放行，交给路由自己处理。
  if (pathname.startsWith('/api/') && ['POST', 'PUT', 'PATCH'].includes(request.method)) {
    try {
      const body = await request.clone().json()
      if (bodyViolation(body, pathname)) {
        return NextResponse.json(
          { success: false, error: '内容包含不允许的词语，请修改后再发' },
          { status: 400 },
        )
      }
    } catch {
      /* 非 JSON / 大文件 / 流式请求：不拦，交给路由 */
    }
  }

  // 跳过公开路由
  if (PUBLIC_PATHS.some(p => pathname === p || pathname.startsWith(p + '/'))) {
    return NextResponse.next()
  }

  // 检查是否是受保护路由
  const isProtected = PROTECTED_PATHS.some(p => pathname === p || pathname.startsWith(p + '/'))

  if (isProtected) {
    // 从 cookie 或 Authorization header 读取 token
    const token = request.cookies.get('lanlaoban_token')?.value
      || request.headers.get('authorization')?.replace('Bearer ', '')

    if (!token) {
      // 对 API 请求返回 JSON 401
      if (pathname.startsWith('/api/')) {
        return NextResponse.json(
          { success: false, error: '请先登录', needsAuth: true },
          { status: 401 },
        )
      }
      // 对页面请求重定向到登录页
      const loginUrl = new URL('/login', request.url)
      loginUrl.searchParams.set('redirect', pathname)
      return NextResponse.redirect(loginUrl)
    }
  }

  return NextResponse.next()
}

export const config = {
  matcher: [
    // 排除静态资源
    '/((?!_next/static|_next/image|favicon.ico|public|product-images|images).*)',
  ],
}
