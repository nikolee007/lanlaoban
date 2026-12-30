'use client'
/**
 * 懒老板 · 数据助手的 OpenUI 组件库（白名单：Stack / Row / Text / Kpi / Table / Button）
 * 模型只输出 OpenUI Lang；这里把白名单组件映射成 React UI（不渲染任意 HTML）。
 */
import React from 'react'
import { createLibrary, defineComponent, action, useIsStreaming, useRenderNode, useTriggerAction } from '@openuidev/react-lang'
import { z } from 'zod/v4'

const card: React.CSSProperties = { border: '1px solid #e5e7eb', borderRadius: 12, background: '#fff', padding: 12 }
const muted: React.CSSProperties = { color: '#8a90a0', fontSize: 12, margin: 0 }

const Stack = defineComponent({
  name: 'Stack',
  description: 'Vertically stacked children',
  props: z.object({ children: z.array(z.unknown()) }),
  component: ({ props }) => {
    const renderNode = useRenderNode()
    return <div style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>{renderNode(props.children)}</div>
  },
})

const Row = defineComponent({
  name: 'Row',
  description: 'Horizontally laid out children',
  props: z.object({ children: z.array(z.unknown()) }),
  component: ({ props }) => {
    const renderNode = useRenderNode()
    return <div style={{ display: 'flex', flexWrap: 'wrap', gap: 8 }}>{renderNode(props.children)}</div>
  },
})

const Text = defineComponent({
  name: 'Text',
  description: 'A short paragraph of text',
  props: z.object({ text: z.string() }),
  component: ({ props }) => (
    <p data-assistant-text style={{ color: '#111318', fontSize: 14, lineHeight: 1.6, margin: 0 }}>
      {props.text}
    </p>
  ),
})

const Kpi = defineComponent({
  name: 'Kpi',
  description: 'A KPI tile: label + value',
  props: z.object({ label: z.string(), value: z.string() }),
  component: ({ props }) => (
    <div data-assistant-kpi style={{ ...card, minWidth: 112, flex: '1 1 112px' }}>
      <div style={muted}>{props.label}</div>
      <div style={{ color: '#111318', fontSize: 22, fontWeight: 800, lineHeight: 1.3 }}>{props.value}</div>
    </div>
  ),
})

const Table = defineComponent({
  name: 'Table',
  description: 'A small table: title, headers (strings), rows (array of string arrays)',
  props: z.object({ title: z.string(), headers: z.array(z.string()), rows: z.array(z.array(z.string())) }),
  component: ({ props }) => {
    const cell: React.CSSProperties = { padding: '6px 8px', fontSize: 13, borderBottom: '1px solid #f0f1f3', textAlign: 'left' }
    return (
      <div data-assistant-table style={card}>
        <div style={{ fontWeight: 700, color: '#111318', fontSize: 14, marginBottom: 6 }}>{props.title}</div>
        <table style={{ width: '100%', borderCollapse: 'collapse' }}>
          <thead>
            <tr>
              {(props.headers || []).map((h, i) => (
                <th key={i} style={{ ...cell, color: '#8a90a0', fontWeight: 600 }}>
                  {h}
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {(props.rows || []).map((r, ri) => (
              <tr key={ri}>
                {(r || []).map((c, ci) => (
                  <td key={ci} style={{ ...cell, color: '#111318' }}>
                    {String(c)}
                  </td>
                ))}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    )
  },
})

const Button = defineComponent({
  name: 'Button',
  description: 'An action button; its action string (e.g. goto:/dashboard) is sent back to the app',
  props: z.object({ label: z.string(), action: action().optional() }),
  component: ({ props }) => {
    const trigger = useTriggerAction()
    const streaming = useIsStreaming()
    return (
      <button
        type="button"
        data-assistant-btn
        disabled={!!streaming}
        onClick={() => trigger(props.label, undefined, props.action)}
        style={{
          alignSelf: 'flex-start',
          border: 0,
          borderRadius: 999,
          background: '#E63946',
          color: '#fff',
          fontSize: 13,
          fontWeight: 700,
          padding: '8px 16px',
          cursor: 'pointer',
        }}
      >
        {props.label}
      </button>
    )
  },
})

export const assistantLibrary = createLibrary({ root: 'Stack', components: [Stack, Row, Text, Kpi, Table, Button] })
