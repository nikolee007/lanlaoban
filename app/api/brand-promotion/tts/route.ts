import { NextRequest, NextResponse } from 'next/server'
import type { OUTPUT_FORMAT } from 'msedge-tts'
import {
  guardTtsCall,
  applyTtsOutcome,
  pipelineReceipt,
} from '@/lib/paid-tts-guard'

export const runtime = 'nodejs'

const MOSS_TTS_URL = process.env.MOSS_TTS_URL || 'http://124.222.200.151/moss-tts'

export async function POST(request: NextRequest) {
  try {
    const body = await request.json()
    const {
      text,
      language = 'zh',
      // ── 成本护栏入参（全部可选；不传 = 免费路径，行为与旧版一致）──
      paid,
      job,
      presenterImage,
      contentSource,
      voiceId,
      costYuan,
      pilotUnits,
      requestedUnits,
      retryCeiling,
    } = body ?? {}

    if (!text?.trim()) {
      return NextResponse.json({ error: 'text is required' }, { status: 400 })
    }

    // 先过付费闸门，再打引擎：先花钱后校验 = 护栏失效（lb-2 DoD①）
    const gate = guardTtsCall({
      provider: 'moss-tts',
      text,
      paid,
      job,
      presenterImage,
      contentSource,
      voiceId,
      costYuan,
      pilotUnits,
      requestedUnits,
      retryCeiling,
    })

    if (!gate.ok) {
      return NextResponse.json(
        {
          error: gate.message,
          code: gate.code,
          pipeline: { state: gate.job.state, fingerprint: gate.fingerprint },
        },
        { status: gate.status }
      )
    }

    // 请求带了任务快照或声明了付费 ⇒ 回执里返回管线进度（老调用方不收多余字段）
    const echoPipeline = paid === true || Boolean(job)

    // Step 1: Try MOSS-TTS-Nano (high quality, 48kHz stereo, voice cloning capable)
    try {
      const mossRes = await fetch(`${MOSS_TTS_URL}/v1/tts`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          text: text.slice(0, 3000),
          language,
          ...(voiceId ? { voiceId } : {}),
        }),
        signal: AbortSignal.timeout(30000),
      })

      if (mossRes.ok) {
        const audioBuffer = Buffer.from(await mossRes.arrayBuffer())
        const outcome = applyTtsOutcome({
          job: gate.job,
          plan: gate.plan,
          accepted: true,
          audio: {
            path: `moss-tts:${language}:${audioBuffer.length}B`,
            contentType: 'audio/wav',
            bytes: audioBuffer.length,
          },
        })
        return NextResponse.json({
          success: true,
          audioData: audioBuffer.toString('base64'),
          contentType: 'audio/wav',
          source: 'moss-tts',
          ...(echoPipeline
            ? {
                job: outcome.job,
                pipeline: pipelineReceipt(outcome, gate.fingerprint),
              }
            : {}),
        })
      }
      console.warn('[tts] MOSS-TTS returned', mossRes.status, '- falling back')
    } catch (mossErr) {
      console.warn('[tts] MOSS-TTS unavailable:', mossErr instanceof Error ? mossErr.message : mossErr)
    }

    // Step 2: Fallback to msedge-tts
    const EDGE_VOICE_MAP: Record<string, string> = {
      zh: 'zh-CN-XiaoxiaoNeural', 'zh-tw': 'zh-TW-HsiaoChenNeural',
      en: 'en-US-AriaNeural', ja: 'ja-JP-NanamiNeural', ko: 'ko-KR-SunHiNeural',
      fr: 'fr-FR-DeniseNeural', de: 'de-DE-KatjaNeural', es: 'es-ES-AlvaroNeural',
      pt: 'pt-BR-FranciscaNeural', ru: 'ru-RU-SvetlanaNeural', it: 'it-IT-ElsaNeural',
      ar: 'ar-SA-ZariyahNeural', th: 'th-TH-PremwadeeNeural',
      vi: 'vi-VN-HoaiMyNeural', id: 'id-ID-GadisNeural',
    }

    // 动态 import 而非 require：Next nodejs 运行时与 ESM 测试环境都能加载
    const { MsEdgeTTS } = await import('msedge-tts')
    const tts = new MsEdgeTTS()
    // 注：pitch/volume 在 msedge-tts v2 不是 MetadataOptions 字段（历史代码传了，运行时无副作用）——
    // 保留原样但显式转型，避免 tsc 报错；输出格式仍是历史值，行为不变。
    // ★必须 await：setMetadata 内部先 await getVoices 才设 _voice，不 await 时紧接着的
    //   rawToStream 会抛 "Speech synthesis not configured yet"（历史缺陷，兜底引擎必挂）。
    await tts.setMetadata(
      EDGE_VOICE_MAP[language] || EDGE_VOICE_MAP['en'],
      1.0 as unknown as OUTPUT_FORMAT,
      { pitch: 0, volume: 0 } as unknown as Parameters<typeof tts.setMetadata>[2]
    )
    const { audioStream } = await tts.rawToStream(text.slice(0, 3000))
    const chunks: Buffer[] = []
    for await (const chunk of audioStream) {
      chunks.push(Buffer.from(chunk))
    }
    const audioBuffer = Buffer.concat(chunks)

    // 降级供应商变了 ⇒ 记账用实际供应商（edge 免费），批准计划不冒充已覆盖
    const actualPlan =
      gate.plan.provider === 'edge-tts'
        ? gate.plan
        : { ...gate.plan, provider: 'edge-tts' as const, model: 'msedge-neural' }
    const outcome = applyTtsOutcome({
      job: gate.job,
      plan: actualPlan,
      accepted: true,
      audio: {
        path: `edge-tts:${language}:${audioBuffer.length}B`,
        contentType: 'audio/mp3',
        bytes: audioBuffer.length,
      },
    })

    return NextResponse.json({
      success: true,
      audioData: audioBuffer.toString('base64'),
      contentType: 'audio/mp3',
      source: 'edge-tts',
      ...(echoPipeline
        ? {
            job: outcome.job,
            pipeline: pipelineReceipt(outcome, gate.fingerprint),
            providerSwitched: actualPlan.provider !== gate.plan.provider,
          }
        : {}),
    })
  } catch (error: unknown) {
    console.error('[tts] both engines failed:', error)
    return NextResponse.json({ error: 'TTS 生成失败，请稍后重试' }, { status: 500 })
  }
}
