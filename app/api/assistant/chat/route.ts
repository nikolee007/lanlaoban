import { NextRequest, NextResponse } from 'next/server'
import { getAuthUserId } from '@/lib/auth'
import { db } from '@/lib/db'
import { getClient, getDefaultModel } from '@/lib/openai'
import { buildFallbackLang, buildPrompt, sanitizeLang, MAX_Q, type BossStats } from '@/lib/assistant-lang'

export const dynamic = 'force-dynamic'

/** 老板的「数据助手」（OpenUI 只读）：只读**自己**的数据；模型只输出受控 OpenUI Lang，失败走确定性模板。 */
export async function POST(req: NextRequest) {
  const userId = getAuthUserId(req.headers)
  if (!userId) return NextResponse.json({ error: '请先登录' }, { status: 401 })
  let body: { question?: unknown } = {}
  try {
    body = await req.json()
  } catch {
    body = {}
  }
  const question = typeof body?.question === 'string' ? body.question.trim() : ''
  if (!question) return NextResponse.json({ error: '请先输入想问的问题' }, { status: 400 })
  if (question.length > MAX_Q) return NextResponse.json({ error: `问题最多 ${MAX_Q} 字` }, { status: 400 })

  const safe = async <T>(p: Promise<T>, fb: T): Promise<T> => {
    try {
      return await p
    } catch {
      return fb
    }
  }
  const [user, ipChats, avatars, gens, gensDone, orders, ordersDone] = await Promise.all([
    safe(db.user.findUnique({ where: { id: userId }, select: { balanceYuan: true, serviceActive: true } }), null as { balanceYuan: number; serviceActive: boolean } | null),
    safe(db.ipChat.count({ where: { userId } }), 0),
    safe(db.cloneAvatar.count({ where: { userId } }), 0),
    safe(db.cloneGeneration.count({ where: { userId } }), 0),
    safe(db.cloneGeneration.count({ where: { userId, status: 'done' } }), 0),
    safe(db.purchaseOrder.count({ where: { userId } }), 0),
    safe(db.purchaseOrder.count({ where: { userId, status: 'completed' } }), 0),
  ])
  const stats: BossStats = {
    balance_yuan: Number(user?.balanceYuan ?? 0),
    service_active: !!user?.serviceActive,
    ip_chats: Number(ipChats || 0),
    avatars: Number(avatars || 0),
    generations: Number(gens || 0),
    generations_done: Number(gensDone || 0),
    orders: Number(orders || 0),
    orders_completed: Number(ordersDone || 0),
  }

  let lang: string | null = null
  let source: 'llm' | 'fallback' = 'fallback'
  try {
    const client = getClient()
    const completion = await client.chat.completions.create({
      model: getDefaultModel(),
      messages: [{ role: 'user', content: buildPrompt(question, stats) }],
      max_tokens: 1200,
      temperature: 0.3,
    })
    const raw = completion?.choices?.[0]?.message?.content || ''
    const clean = sanitizeLang(raw)
    if (clean) {
      lang = clean
      source = 'llm'
    }
  } catch {
    /* 模型不可用/超时：静默走模板 */
  }
  if (!lang) lang = buildFallbackLang(question, stats)
  return NextResponse.json({ lang, source, question })
}
