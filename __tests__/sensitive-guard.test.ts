// 懒老板违禁词守卫（2026-12-05）
import { describe, it, expect } from 'vitest'
import { NextRequest } from 'next/server'
import { isBannedText, bodyViolation } from '../lib/sensitive'
import { middleware } from '../middleware'

describe('违禁词判定', () => {
  it('命中赌博广告与拆词变体', () => {
    expect(isBannedText('澳门赌场线上开户')).toBe(true)
    expect(isBannedText('澳门 赌 场 线上 开户')).toBe(true)
  })
  it('正常内容不误伤', () => {
    expect(isBannedText('帮我写一条合唱团招生文案')).toBe(false)
  })
  it('对象/数组递归', () => {
    expect(bodyViolation({ messages: [{ content: '博彩开户' }] })).toBe(true)
    expect(bodyViolation({ messages: [{ content: '正常提问' }] })).toBe(false)
  })
  it('敏感键与敏感路由豁免', () => {
    expect(bodyViolation({ password: '赌场' })).toBe(false)
    expect(bodyViolation({ content: '赌场' }, '/api/auth/login')).toBe(false)
  })
})

describe('middleware 全局守卫', () => {
  const post = (path: string, body: unknown) =>
    new NextRequest(`http://localhost${path}`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify(body),
    })

  it('API 写请求命中违规词 → 400', async () => {
    const res = await middleware(post('/api/chat', { messages: [{ content: '澳门赌场线上开户' }] }))
    expect(res.status).toBe(400)
  })

  it('正常请求放行（不返回 400）', async () => {
    const res = await middleware(post('/api/chat', { messages: [{ content: '帮我写招生文案' }] }))
    expect(res.status).not.toBe(400)
  })

  it('登录路由豁免', async () => {
    const res = await middleware(post('/api/auth/login', { email: 'a@b.c', password: '赌场-test' }))
    expect(res.status).not.toBe(400)
  })
})
