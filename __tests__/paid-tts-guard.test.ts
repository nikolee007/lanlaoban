/**
 * 付费 TTS 门禁单测（lb-2 DoD① 接线取证）
 * 正控：合法批准放行；负控：无批准/无授权/换供应商/3 次失败停 全部拦下；
 * 路由层：拦截发生在打引擎之前（fetch 调用数 = 0）。
 */
import { describe, it, expect, vi, beforeEach } from 'vitest'
import {
  buildTtsPlan,
  guardTtsCall,
  applyTtsOutcome,
  ttsUnits,
} from '@/lib/paid-tts-guard'
import {
  newJob,
  approvePlan,
  recordEvidence,
  planFingerprint,
} from '@/lib/presenter-pipeline'

const TEXT = '这是一段用于测试付费门禁的旁白文本'

function approvedJob(text = TEXT, provider: 'moss-tts' | 'edge-tts' = 'moss-tts') {
  const plan = buildTtsPlan({ provider, text })
  const job = newJob('assets/presenter.png', 'docs/SCRIPT.md')
  return { job: { ...job, approvals: [approvePlan(plan, 'NIKO', '2026-11-05T22:20:00+08:00')] }, plan }
}

describe('① 免费路径不拦（现网调用方零改动）', () => {
  it('未声明 paid ⇒ 放行且 gated=false', () => {
    const r = guardTtsCall({ provider: 'moss-tts', text: TEXT })
    expect(r.ok).toBe(true)
    if (r.ok) {
      expect(r.gated).toBe(false)
      expect(r.paid).toBe(false)
    }
  })
})

describe('② 付费路径：无批准一律拦在引擎之前', () => {
  it('首次付费且请求量 > 试片 ⇒ PILOT_REQUIRED(402)', () => {
    const r = guardTtsCall({
      provider: 'moss-tts',
      text: TEXT,
      paid: true,
      requestedUnits: 5,
      pilotUnits: 1,
    })
    expect(r.ok).toBe(false)
    if (!r.ok) {
      expect(r.code).toBe('PILOT_REQUIRED')
      expect(r.status).toBe(402)
    }
  })

  it('计划与批准不同 ⇒ NO_APPROVAL(402)', () => {
    const plan = buildTtsPlan({ provider: 'moss-tts', text: TEXT, costYuan: 0.5 })
    const job = { ...newJob('a.png', 'b.md'), approvals: [approvePlan(plan, 'NIKO', 'now')] }
    // 同一句话、已知成本 0.5 → 0.9：计划指纹变 ⇒ 旧批准失效（量未超试片，故不是 PILOT_REQUIRED）
    const r = guardTtsCall({ provider: 'moss-tts', text: TEXT, paid: true, costYuan: 0.9, job })
    expect(r.ok).toBe(false)
    if (!r.ok) {
      expect(r.code).toBe('NO_APPROVAL')
      expect(r.fingerprint).not.toBe(planFingerprint(plan))
    }
  })

  it('声音克隆未留授权 ⇒ RIGHTS_NOT_CONFIRMED(403)', () => {
    const r = guardTtsCall({
      provider: 'moss-tts',
      text: TEXT,
      paid: true,
      voiceId: 'niko-voice-v1',
    })
    expect(r.ok).toBe(false)
    if (!r.ok) {
      expect(r.code).toBe('RIGHTS_NOT_CONFIRMED')
      expect(r.status).toBe(403)
    }
  })

  it('声音克隆 + 已留授权 + 计划已批 ⇒ 放行', () => {
    const plan = buildTtsPlan({ provider: 'moss-tts', text: TEXT, voiceId: 'niko-voice-v1' })
    const base = recordEvidence(newJob('assets/p.png', 'docs/SCRIPT.md'), {
      rightsConfirmed: 'wangqian-niko-voice-2026-11-05.pdf',
    })
    const job = { ...base, approvals: [approvePlan(plan, 'NIKO', '2026-11-05T22:20:00+08:00')] }
    const r = guardTtsCall({
      provider: 'moss-tts',
      text: TEXT,
      paid: true,
      voiceId: 'niko-voice-v1',
      job,
    })
    expect(r.ok).toBe(true)
    if (r.ok) expect(r.gated).toBe(true)
  })

  it('换供应商 ⇒ PLAN_MISMATCH(402)', () => {
    const plan = buildTtsPlan({ provider: 'moss-tts', text: TEXT })
    const job = { ...newJob('a.png', 'b.md'), approvals: [approvePlan(plan, 'NIKO', 'now')] }
    const r = guardTtsCall({ provider: 'edge-tts', text: TEXT, paid: true, job })
    expect(r.ok).toBe(false)
    if (!r.ok) expect(r.code).toBe('PLAN_MISMATCH')
  })

  it('连续 3 次被否 ⇒ REJECTION_CEILING(402)', () => {
    const { job, plan } = approvedJob()
    let j = job
    for (let i = 0; i < 3; i++) {
      j = applyTtsOutcome({ job: j, plan, accepted: false }).job
    }
    expect(j.rejectedCandidates).toBe(3)
    const r = guardTtsCall({ provider: 'moss-tts', text: TEXT, paid: true, job: j })
    expect(r.ok).toBe(false)
    if (!r.ok) expect(r.code).toBe('REJECTION_CEILING')
  })
})

describe('③ 出闸记账：成功累加、证据落 job、禁跳级', () => {
  it('成功 ⇒ acceptedCandidates=1、narrationAudio 入证据、状态不越过缺证据的格', () => {
    const { job, plan } = approvedJob()
    const out = applyTtsOutcome({
      job,
      plan,
      accepted: true,
      audio: { path: 'assets/audio/raw/take1.wav', contentType: 'audio/wav', bytes: 1024 },
    })
    expect(out.job.acceptedCandidates).toBe(1)
    expect(out.job.rejectedCandidates).toBe(0)
    expect(String(out.job.evidence.narrationAudio)).toContain('take1.wav')
    // intake → content_locked 缺 script/beatSheet/pronunciationList ⇒ 停在 intake 并报缺证据
    expect(out.job.state).toBe('intake')
    expect(out.advancedTo).toBeNull()
    expect(out.blocked).toBe('MISSING_EVIDENCE')
  })

  it('内容锁定后出音频 ⇒ 真推进到 audio_locked', () => {
    const { job, plan } = approvedJob()
    const ready = recordEvidence(job, {
      script: 'docs/SCRIPT.md',
      beatSheet: 'docs/BEAT_SHEET.md',
      pronunciationList: 'docs/PRON.md',
      narrationAudio: 'assets/audio/raw/take1.wav',
      asrReport: 'qa/asr/take1.json',
      sectionDurations: 'qa/asr/take1.json#sections',
    })
    const out = applyTtsOutcome({ job: ready, plan, accepted: true })
    expect(out.advancedTo).toBe('audio_locked')
    expect(out.job.state).toBe('audio_locked')
    expect(out.blocked).toBe('MISSING_EVIDENCE') // 下一格要 route/timeline/storyboard
  })

  it('计费单位按千字取整', () => {
    expect(ttsUnits('')).toBe(0)
    expect(ttsUnits('短文')).toBe(1)
    expect(ttsUnits('字'.repeat(2500))).toBe(3)
  })
})

describe('④ 路由层：拦截发生在打引擎之前', () => {
  beforeEach(() => {
    vi.resetModules()
    vi.unstubAllGlobals()
  })

  it('付费无批准 ⇒ 402 且 fetch 零调用', async () => {
    const fetchMock = vi.fn()
    vi.stubGlobal('fetch', fetchMock)
    const { POST } = await import('@/app/api/brand-promotion/tts/route')
    const { NextRequest } = await import('next/server')
    const req = new NextRequest('http://localhost/api/brand-promotion/tts', {
      method: 'POST',
      body: JSON.stringify({ text: TEXT, paid: true, requestedUnits: 4, pilotUnits: 1 }),
      headers: { 'Content-Type': 'application/json' },
    })
    const res = await POST(req as never)
    const json = (await res.json()) as { code?: string }
    expect(res.status).toBe(402)
    expect(json.code).toBe('PILOT_REQUIRED')
    expect(fetchMock).not.toHaveBeenCalled()
  })

  it('免费路径 ⇒ 200 走 edge 降级且带管线回执', async () => {
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue({ ok: false, status: 503 }))
    vi.doMock('msedge-tts', () => ({
      MsEdgeTTS: class {
        setMetadata() {}
        async rawToStream() {
          return { audioStream: (async function* () { yield Buffer.from('fake-mp3') })() }
        }
      },
    }))
    const { POST } = await import('@/app/api/brand-promotion/tts/route')
    const { NextRequest } = await import('next/server')
    const req = new NextRequest('http://localhost/api/brand-promotion/tts', {
      method: 'POST',
      body: JSON.stringify({ text: TEXT, job: newJob('a.png', 'b.md') }),
      headers: { 'Content-Type': 'application/json' },
    })
    const res = await POST(req as never)
    const json = (await res.json()) as { source?: string; pipeline?: { state?: string } }
    expect(res.status).toBe(200)
    expect(json.source).toBe('edge-tts')
    expect(json.pipeline?.state).toBe('intake')
  })

  it('空文本 ⇒ 400（不触达闸门）', async () => {
    const fetchMock = vi.fn()
    vi.stubGlobal('fetch', fetchMock)
    const { POST } = await import('@/app/api/brand-promotion/tts/route')
    const { NextRequest } = await import('next/server')
    const req = new NextRequest('http://localhost/api/brand-promotion/tts', {
      method: 'POST',
      body: JSON.stringify({ text: '   ' }),
      headers: { 'Content-Type': 'application/json' },
    })
    const res = await POST(req as never)
    expect(res.status).toBe(400)
    expect(fetchMock).not.toHaveBeenCalled()
  })
})
