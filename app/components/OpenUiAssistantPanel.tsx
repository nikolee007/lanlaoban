'use client'
/**
 * 懒老板 · 数据助手（OpenUI 落地第三站 · 只读）
 * 问一句 → POST /api/assistant/chat（只读自己数据 + 受控 OpenUI Lang）→ 本地渲染 KPI / 表格 / 跳转按钮。
 */
import React, { useCallback, useEffect, useState } from 'react'
import { usePathname, useRouter } from 'next/navigation'
import { Renderer } from '@openuidev/react-lang'
import { assistantLibrary } from './assistant-library'

interface Turn {
  q: string
  lang: string
  source: 'llm' | 'fallback'
  error?: string
}

const SUGGESTIONS = ['我的余额和服务状态', '我的数字人分身', '我的视频生成', '我的订单']

export default function OpenUiAssistantPanel() {
  const pathname = usePathname()
  const router = useRouter()
  const [authed, setAuthed] = useState(false)
  const [open, setOpen] = useState(false)
  const [input, setInput] = useState('')
  const [busy, setBusy] = useState(false)
  const [turns, setTurns] = useState<Turn[]>([])

  useEffect(() => {
    try {
      setAuthed(!!localStorage.getItem('lanlaoban_token'))
    } catch {
      setAuthed(false)
    }
  }, [pathname])

  const ask = useCallback(
    async (qRaw?: string) => {
      const q = String(qRaw ?? input).trim()
      if (!q || busy) return
      setBusy(true)
      if (!qRaw) setInput('')
      try {
        const token = localStorage.getItem('lanlaoban_token') || ''
        const res = await fetch('/api/assistant/chat', {
          method: 'POST',
          headers: { 'content-type': 'application/json', Authorization: `Bearer ${token}` },
          body: JSON.stringify({ question: q }),
        })
        const data = await res.json().catch(() => ({}))
        if (!res.ok) throw new Error(data?.error || '助手暂时不可用，请稍后再试')
        setTurns((t) => [...t, { q, lang: String(data.lang || ''), source: data.source === 'llm' ? 'llm' : 'fallback' }])
      } catch (e: unknown) {
        setTurns((t) => [...t, { q, lang: '', source: 'fallback', error: e instanceof Error ? e.message : '助手暂时不可用' }])
      } finally {
        setBusy(false)
      }
    },
    [busy, input],
  )

  const onAction = useCallback(
    (ev: unknown) => {
      let text = ''
      try {
        text = typeof ev === 'string' ? ev : JSON.stringify(ev)
      } catch {
        text = String(ev)
      }
      const m = /goto:(\/[A-Za-z0-9_\-/]+)/.exec(text || '')
      if (m) {
        router.push(m[1])
        setOpen(false)
      }
    },
    [router],
  )

  if (!authed || pathname?.startsWith('/demo')) return null

  return (
    <>
      {!open && (
        <button type="button" data-assistant-fab onClick={() => setOpen(true)} title="数据助手（实验）" style={fabStyle}>
          <span>助手</span>
        </button>
      )}
      {open && (
        <div data-assistant-panel style={panelStyle}>
          <div style={headStyle}>
            <div style={{ display: 'inline-flex', alignItems: 'center', gap: 6, fontSize: 14, fontWeight: 700, color: '#111318' }}>
              <span>数据助手</span>
              <em style={{ fontStyle: 'normal', fontSize: 11, fontWeight: 600, color: '#8a90a0', background: '#f0f1f4', borderRadius: 999, padding: '2px 8px' }}>实验 · 只读</em>
            </div>
            <button type="button" aria-label="关闭助手" onClick={() => setOpen(false)} style={closeStyle}>
              ×
            </button>
          </div>
          <div style={bodyStyle}>
            {turns.length === 0 && (
              <>
                <p style={{ margin: 0, fontSize: 12, color: '#8a90a0' }}>问一句你自己的数据，助手会用真实数字画成卡片（不会改动任何东西）。试试：</p>
                <div style={{ display: 'flex', flexWrap: 'wrap', gap: 6 }}>
                  {SUGGESTIONS.map((s) => (
                    <button key={s} type="button" className="assistant-chip" onClick={() => ask(s)} style={chipStyle}>
                      {s}
                    </button>
                  ))}
                </div>
              </>
            )}
            {turns.map((t, i) => (
              <div key={i} style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
                <div style={qStyle}>{t.q}</div>
                {t.error ? (
                  <div style={{ fontSize: 13, color: '#E63946' }}>{t.error}</div>
                ) : (
                  <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
                    <Renderer response={t.lang} library={assistantLibrary} isStreaming={false} onAction={onAction} onError={(errs: unknown[]) => console.warn('[openui]', errs)} />
                    {t.source === 'fallback' && <div style={{ fontSize: 11, color: '#a0a4ad' }}>（模板视图 · 模型未启用或输出未通过校验）</div>}
                  </div>
                )}
              </div>
            ))}
            {busy && <p style={{ margin: 0, fontSize: 12, color: '#8a90a0' }}>正在查数据…</p>}
          </div>
          <div style={footStyle}>
            <input
              data-assistant-input
              type="text"
              maxLength={200}
              value={input}
              onChange={(e) => setInput(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === 'Enter') void ask()
              }}
              placeholder="问一句，例如：我的余额和服务状态"
              style={inputStyle}
            />
            <button type="button" data-assistant-send disabled={busy || !input.trim()} onClick={() => void ask()} style={sendStyle}>
              发送
            </button>
          </div>
        </div>
      )}
    </>
  )
}

const fabStyle: React.CSSProperties = {
  position: 'fixed', right: 24, bottom: 88, zIndex: 1500, display: 'inline-flex', alignItems: 'center', gap: 6,
  height: 40, padding: '0 16px', border: 0, borderRadius: 999, background: '#111318', color: '#fff', fontSize: 13, fontWeight: 700,
  cursor: 'pointer', boxShadow: '0 10px 24px -8px rgba(17,19,24,.45)',
}
const panelStyle: React.CSSProperties = {
  position: 'fixed', right: 24, bottom: 84, zIndex: 1600, width: 420, maxWidth: 'calc(100vw - 32px)', height: 540,
  maxHeight: 'calc(100vh - 48px)', display: 'flex', flexDirection: 'column', background: '#F3F4F8',
  border: '1px solid #e5e7eb', borderRadius: 16, boxShadow: '0 24px 60px -20px rgba(17,19,24,.4)', overflow: 'hidden',
  color: '#111318',
}
const headStyle: React.CSSProperties = { display: 'flex', alignItems: 'center', justifyContent: 'space-between', padding: '12px 14px', background: '#fff', borderBottom: '1px solid #eef0f3' }
const closeStyle: React.CSSProperties = { border: 0, background: 'transparent', cursor: 'pointer', color: '#8a90a0', fontSize: 18, lineHeight: 1, padding: '2px 4px' }
const bodyStyle: React.CSSProperties = { flex: 1, minHeight: 0, overflowY: 'auto', padding: '12px 14px', display: 'flex', flexDirection: 'column', gap: 10 }
const chipStyle: React.CSSProperties = { border: '1px solid #e5e7eb', background: '#fff', borderRadius: 999, padding: '5px 10px', fontSize: 12, color: '#111318', cursor: 'pointer' }
const qStyle: React.CSSProperties = { alignSelf: 'flex-end', maxWidth: '85%', background: '#111318', color: '#fff', fontSize: 13, padding: '7px 12px', borderRadius: '12px 12px 4px 12px' }
const footStyle: React.CSSProperties = { display: 'flex', gap: 6, padding: '10px 12px', background: '#fff', borderTop: '1px solid #eef0f3' }
const inputStyle: React.CSSProperties = { flex: 1, minWidth: 0, height: 34, border: '1px solid #e5e7eb', borderRadius: 10, padding: '0 10px', fontSize: 13, outline: 'none' }
const sendStyle: React.CSSProperties = { height: 34, padding: '0 14px', border: 0, borderRadius: 999, background: '#E63946', color: '#fff', fontSize: 13, fontWeight: 700, cursor: 'pointer' }
