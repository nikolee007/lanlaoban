import { describe, it, expect } from 'vitest'
import { buildFallbackLang, sanitizeLang, type BossStats } from './assistant-lang'

const stats: BossStats = { balance_yuan: 12.5, service_active: true, ip_chats: 3, avatars: 2, generations: 9, generations_done: 6, orders: 4, orders_completed: 3 }

describe('懒老板数据助手 · 白名单校验与模板兜底', () => {
  it('sanitizeLang：合格放行（去围栏）；白名单外/尖括号/缺 root 首行/解释文字 拒绝', () => {
    const good = 'root = Stack([intro])\nintro = Text("hi")'
    expect(sanitizeLang(good)).toBe(good)
    expect(sanitizeLang('```\n' + good + '\n```')).toBe(good)
    for (const bad of [
      '抱歉，我不方便回答',
      'root = Stack([a])\na = Evil("<script>1</script>")',
      'root = Stack([a])\na = ScoreCard("x","y","z")',
      'a = Kpi("x","1")',
      '',
      null,
    ]) {
      expect(sanitizeLang(bad)).toBeNull()
    }
  })
  it('buildFallbackLang：按问题分流且数字来自真实统计', () => {
    expect(buildFallbackLang('我的余额和服务状态', stats)).toContain('¥12.50')
    expect(buildFallbackLang('我的数字人分身', stats)).toContain('Kpi("数字人分身", "2")')
    const gen = buildFallbackLang('我的视频生成', stats)
    expect(gen).toContain('Kpi("已完成", "6")')
    expect(gen).toContain('goto:/ai-video')
    const ord = buildFallbackLang('我的订单', stats)
    expect(ord).toContain('共 4 笔')
    const def = buildFallbackLang('随便问问', stats)
    expect(def).toContain('root = Stack(')
    expect(sanitizeLang(def)).toBeTruthy()
  })
})
