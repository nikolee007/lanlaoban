'use client'
import { useEffect, useState } from 'react'
import { usePathname } from 'next/navigation'
import { CopilotKit } from '@copilotkit/react-core'
import { CopilotSidebar } from '@copilotkit/react-ui'

/**
 * AI 助手包装：只给**已登录**用户加载（2026-12-29）。
 * - 原来未登录访客也会挂 CopilotKit ⇒ 首页底部弹「Runtime info request failed with status 401」红条，
 *   右上角还出现 CopilotKit dev 横幅；/demo 早已被排除（见老注释），现在按 lanlaoban_token 门控：
 *   没 token 直接渲染 children，不请求 /api/copilotkit。
 * - 同时关掉 showDevConsole（开发/生产都不显示它那条横幅）。
 */
export default function CopilotWrap({ children }: { children: React.ReactNode }) {
  const pathname = usePathname()
  const [authed, setAuthed] = useState(false)

  useEffect(() => {
    try {
      setAuthed(!!localStorage.getItem('lanlaoban_token'))
    } catch {
      setAuthed(false)
    }
  }, [pathname])

  if (pathname?.startsWith('/demo') || !authed) return <>{children}</>

  return (
    <CopilotKit runtimeUrl="/api/copilotkit" showDevConsole={false}>
      {children}
      <CopilotSidebar
        defaultOpen={false}
        labels={{
          title: '懒老板 AI 助手',
          initial: '你好！我是懒老板 AI 助手，可以帮你：\n\n- 生成老板IP人设方案\n- 制作产品宣传视频\n- 回答懒老板平台使用问题\n\n有什么可以帮你的？',
        }}
      />
    </CopilotKit>
  )
}
