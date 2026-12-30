/**
 * 懒老板 · 数据助手（OpenUI 落地第三站 · 只读，2026-12-30）
 * 服务端：把「当前登录老板自己的」真实数据交给模型 → 只接受受控组件白名单的 OpenUI Lang；
 * 模型不可用/输出不合格 → 确定性模板（同一份真实数据）。
 */
export const MAX_Q = 200
export const MAX_LANG = 6000
const ALLOWED = new Set(['Stack', 'Row', 'Text', 'Kpi', 'Table', 'Button'])

export type BossStats = {
  balance_yuan: number
  service_active: boolean
  ip_chats: number
  avatars: number
  generations: number
  generations_done: number
  orders: number
  orders_completed: number
}

/** 只接受白名单组件 + 合法行格式 + 首行必须 root = Stack(；不合格返回 null（调用方走兜底） */
export function sanitizeLang(text: unknown): string | null {
  if (typeof text !== 'string') return null
  let t = text.trim()
  const fence = t.match(/```(?:\w+)?\s*([\s\S]*?)```/)
  if (fence) t = fence[1].trim()
  if (!t || t.length > MAX_LANG || /[<>]/.test(t)) return null
  const lines = t.split(/\n+/).map((x) => x.trim()).filter(Boolean)
  if (!lines.length || lines.length > 80) return null
  if (!/^root\s*=\s*Stack\(/.test(lines[0])) return null
  for (const line of lines) {
    const m = /^([A-Za-z_][A-Za-z0-9_]*)\s*=\s*(.+)$/.exec(line)
    if (!m) return null
    const rhs = m[2].trim()
    if (m[1] === 'root') {
      if (!/^Stack\(/.test(rhs)) return null
      continue
    }
    if (/^["']/.test(rhs)) continue
    const cm = /^([A-Za-z][A-Za-z0-9_]*)\(/.exec(rhs)
    if (!cm || !ALLOWED.has(cm[1])) return null
  }
  return t
}

export function buildPrompt(question: string, stats: BossStats): string {
  return [
    '你是「懒老板」的数据小助手。用户是已登录的老板，下面是他自己的账号数据（真实值）。',
    '只输出 OpenUI Lang 文本，不要代码围栏、不要解释。',
    '每行一条 `变量 = 组件(参数...)`；第一行必须是 `root = Stack([...])`。',
    '可用组件（只能用这些）：Stack(children) / Row(children) / Text("...") / Kpi("指标名","数值") / Table("标题",["列1","列2"],[[...]]) / Button("文字","goto:/路径")。',
    '按钮路径只允许：/dashboard /digital-human /ai-video /generate /profile。',
    '所有数字只能来自给定数据，禁止编造；最多 3 个 Table、6 个 Kpi；字符串里不要用双引号嵌套；总长度 < 4000 字。',
    '',
    '数据（JSON）：' + JSON.stringify(stats),
    '问题：' + question,
  ].join('\n')
}

export function buildFallbackLang(question: string, s: BossStats): string {
  const q = String(question || '')
  if (/余额|充值|服务|开通/.test(q)) {
    return [
      'root = Stack([intro, kpis, cta])',
      `intro = Text("你的账户：算力余额 ¥${Number(s.balance_yuan).toFixed(2)}，短视频服务${s.service_active ? '已开通' : '未开通'}。")`,
      'kpis = Row([k1, k2])',
      `k1 = Kpi("算力余额", "¥${Number(s.balance_yuan).toFixed(2)}")`,
      `k2 = Kpi("服务状态", "${s.service_active ? '已开通' : '未开通'}")`,
      'cta = Button("打开工作台", "goto:/dashboard")',
    ].join('\n')
  }
  if (/分身|数字人|形象/.test(q)) {
    return [
      'root = Stack([intro, kpis, cta])',
      `intro = Text("你目前有 ${s.avatars} 个数字人分身。")`,
      'kpis = Row([k1])',
      `k1 = Kpi("数字人分身", "${s.avatars}")`,
      'cta = Button("打开数字人", "goto:/digital-human")',
    ].join('\n')
  }
  if (/生成|视频|素材/.test(q)) {
    return [
      'root = Stack([intro, kpis, cta])',
      `intro = Text("视频生成：累计 ${s.generations} 条，已完成 ${s.generations_done} 条。")`,
      'kpis = Row([k1, k2])',
      `k1 = Kpi("生成任务", "${s.generations}")`,
      `k2 = Kpi("已完成", "${s.generations_done}")`,
      'cta = Button("去生成视频", "goto:/ai-video")',
    ].join('\n')
  }
  if (/订单|采购/.test(q)) {
    return [
      'root = Stack([intro, kpis, cta])',
      `intro = Text("你的采购订单：共 ${s.orders} 笔，已完成 ${s.orders_completed} 笔。")`,
      'kpis = Row([k1, k2])',
      `k1 = Kpi("订单", "${s.orders}")`,
      `k2 = Kpi("已完成", "${s.orders_completed}")`,
      'cta = Button("打开工作台", "goto:/dashboard")',
    ].join('\n')
  }
  return [
    'root = Stack([intro, kpis, tbl, cta])',
    `intro = Text("你的账号数据概览：")`,
    'kpis = Row([k1, k2, k3])',
    `k1 = Kpi("算力余额", "¥${Number(s.balance_yuan).toFixed(2)}")`,
    `k2 = Kpi("数字人分身", "${s.avatars}")`,
    `k3 = Kpi("视频生成", "${s.generations_done}/${s.generations}")`,
    'tbl = Table("账号概况", ["项目", "数量"], [[t1, v1], [t2, v2], [t3, v3]])',
    't1 = "IP 对话"',
    `v1 = "${s.ip_chats}"`,
    't2 = "采购订单"',
    `v2 = "${s.orders}"`,
    't3 = "已完成订单"',
    `v3 = "${s.orders_completed}"`,
    'cta = Button("打开工作台", "goto:/dashboard")',
  ].join('\n')
}
