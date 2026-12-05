// 违禁词屏蔽（懒老板，2026-12-05）
//
// 口径与 choir-saas `packages/saas-server/src/lib/ugc.js`、choir-box `api/lib/sensitive.js`
// 保持一致：高精度词、规范化后匹配（去空白/标点/符号，防「赌 场」拆词）。
// 词表增删时三处一起改。
//
// 为什么放 middleware：懒老板有 68 个 API 路由，逐路由加必漏；Edge middleware 在
// 所有 /api 写请求入口统一扫 body，新路由自动覆盖。

export const BANNED_PATTERNS: RegExp[] = [
  /赌场/, /赌博/, /博彩/, /网赌/, /六合彩/, /时时彩/, /娱乐城/,
  /开户送/, /代开发票/, /办证/, /色情/, /约炮/,
  /加(微信|vx|v信).{0,4}(小姐|服务|约)/i,
]

// 正文不是用户内容的路径：登录/注册/验证码/激活码/支付回调/定时任务/埋点。
const SKIP_URL = [
  /^\/api\/auth\//,
  /^\/api\/activation\//,
  /^\/api\/admin\/activation\//,
  /^\/api\/cron\//,
  /^\/api\/log\b/,
  /^\/api\/pay\b/,
]

// 凭据/联系方式/二进制字段不扫。
const SKIP_KEY =
  /(pass(word|wd)?|secret|token|code|api[_-]?key|apikey|phone|mobile|email|openid|session|signature|nonce|base64|avatar|url|path|image|photo|file|xml|musicxml|pdf|audio|video|fingerprint)/i

export function isBannedText(text: string): boolean {
  const normalized = String(text).toLowerCase().replace(/[\s\p{P}\p{S}]/gu, '')
  return BANNED_PATTERNS.some((re) => re.test(normalized))
}

/** true = 命中违规词，调用方回 400。 */
export function bodyViolation(body: unknown, url = ''): boolean {
  const path = String(url).split('?')[0]
  if (SKIP_URL.some((re) => re.test(path))) return false
  const seen = new Set<object>()
  const walk = (value: unknown, key: string, depth: number): boolean => {
    if (depth > 8 || value == null) return false
    if (typeof value === 'string') {
      if (SKIP_KEY.test(key)) return false
      return isBannedText(value.length > 20000 ? value.slice(0, 20000) : value)
    }
    if (Array.isArray(value)) return value.some((v) => walk(v, key, depth + 1))
    if (typeof value === 'object') {
      const obj = value as Record<string, unknown>
      if (seen.has(obj)) return false
      seen.add(obj)
      return Object.entries(obj).some(([k, v]) => walk(v, k, depth + 1))
    }
    return false
  }
  return walk(body, '', 0)
}
