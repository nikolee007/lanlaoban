/**
 * 付费 TTS 调用门禁 —— 把 presenter-pipeline 的「成本护栏」接进真实路由
 *
 * 由来：lb-2 DoD①。8 状态机与成本护栏此前只是孤立库（app/ 零引用），
 * 任何页面都能无预算、无批准地打付费 TTS。本模块是**唯一入口**：
 *   app/api/brand-promotion/tts/route.ts 必须先过 guardTtsCall()，再过引擎。
 *
 * 三条硬语义：
 *   ① 免费路径（未显式声明 paid）直通 —— 不改变现有调用方行为，不拦免费 edge-tts。
 *   ② 付费路径（paid=true）必须拿到「计划指纹对应批准」；试片先行、3 次失败停、
 *      换供应商须重新批准、声音克隆须有授权留痕，全部由 presenter-pipeline 裁定。
 *   ③ 出闸后无论成败都要记账（recordPaidOutcome + 证据落 job），
 *      这样失败第 3 次就自动 REJECTION_CEILING 停机，不靠人记。
 *
 * 批准来自 job.approvals（服务端签发快照），路由**只读不签发** ⇒ 客户端无法自批。
 */

import {
  newJob,
  canRequestPaidCall,
  recordPaidOutcome,
  recordEvidence,
  advance,
  planFingerprint,
  DEFAULT_RETRY_CEILING,
  type PresenterJob,
  type PaidCallPlan,
  type ProductionState,
} from './presenter-pipeline'

export type TtsProvider = 'moss-tts' | 'edge-tts'

/** 计费单位：按「千字一次调用」粗算，够用于上限判断，不追求精确账单 */
export const CHARS_PER_UNIT = 1000

export interface TtsGuardInput {
  provider: TtsProvider
  text: string
  /** 显式声明本次调用要花钱。缺省 false ⇒ 免费直通（现网调用方零改动） */
  paid?: boolean
  /** 客户端回传的任务快照；缺省则新建（状态机进度不丢靠它跨请求传递） */
  job?: PresenterJob | null
  presenterImage?: string
  contentSource?: string
  /** 指定音色/声音克隆 = 生物特征 ⇒ 必须 rightsConfirmed */
  voiceId?: string
  /** 已知成本（元）；未知传 null，会在计划里显式为「未知」 */
  costYuan?: number | null
  pilotUnits?: number
  requestedUnits?: number
  retryCeiling?: number
}

export interface TtsGuardAllow {
  ok: true
  paid: boolean
  /** 是否真的过了付费闸门（免费路径 = false） */
  gated: boolean
  job: PresenterJob
  plan: PaidCallPlan
  fingerprint: string
}

export interface TtsGuardDeny {
  ok: false
  code: string
  message: string
  /** HTTP 状态：授权类 403，预算/批准类 402 */
  status: number
  job: PresenterJob
  plan: PaidCallPlan
  fingerprint: string
}

export type TtsGuardResult = TtsGuardAllow | TtsGuardDeny

/** 文本 → 计费单位（千字取整，空文本 0） */
export function ttsUnits(text: string): number {
  const trimmed = (text ?? '').trim()
  if (!trimmed) return 0
  return Math.max(1, Math.ceil(trimmed.length / CHARS_PER_UNIT))
}

export function buildTtsPlan(input: TtsGuardInput): PaidCallPlan {
  const units = ttsUnits(input.text)
  return {
    provider: input.provider,
    model: input.provider === 'moss-tts' ? 'moss-tts-nano' : 'msedge-neural',
    assets: [],
    unit: 'calls',
    requestedUnits: input.requestedUnits ?? units,
    pilotUnits: input.pilotUnits ?? units,
    knownCostYuan: input.costYuan ?? null,
    retryCeiling: input.retryCeiling ?? DEFAULT_RETRY_CEILING,
    expectedOutput: 'audio/wav|audio/mp3 (base64)',
    touchesVoiceOrLikeness: Boolean(input.voiceId && input.voiceId.trim()),
  }
}

/**
 * 调用前闸门。返回 ok=false 时调用方必须直接回错误，**禁止**再打引擎
 * （先花钱后校验＝护栏失效）。
 */
export function guardTtsCall(input: TtsGuardInput): TtsGuardResult {
  const plan = buildTtsPlan(input)
  const job =
    input.job ??
    newJob(input.presenterImage ?? '', input.contentSource ?? '')
  const fingerprint = planFingerprint(plan)

  if (input.paid !== true) {
    return { ok: true, paid: false, gated: false, job, plan, fingerprint }
  }

  const verdict = canRequestPaidCall(job, plan)
  if (!verdict.ok) {
    return {
      ok: false,
      code: verdict.code,
      message: verdict.message,
      status: verdict.code === 'RIGHTS_NOT_CONFIRMED' ? 403 : 402,
      job,
      plan,
      fingerprint,
    }
  }
  return { ok: true, paid: true, gated: true, job, plan, fingerprint }
}

export interface TtsAudioMeta {
  /** 音频落盘/对象地址；只给得出描述就写描述，写不确切就别传这一项 */
  path?: string
  contentType?: string
  bytes?: number
  durationSec?: number
  asrReport?: string
}

export interface TtsOutcome {
  job: PresenterJob
  advancedTo: ProductionState | null
  /** 未能推进时停在哪个错误码（缺证据=MISSING_EVIDENCE 属正常，等后续环节补） */
  blocked: string | null
}

/**
 * 出闸后记账：无论成功失败都写回 job（失败累计 rejectedCandidates）。
 * 成功且有音频证据时，连续尝试逐格推进（禁跳级由 pipeline 保证）。
 */
export function applyTtsOutcome(args: {
  job: PresenterJob
  plan: PaidCallPlan
  accepted: boolean
  audio?: TtsAudioMeta
}): TtsOutcome {
  const { job, plan, accepted, audio } = args
  let next = recordPaidOutcome(job, plan, accepted)

  if (accepted && audio) {
    next = recordEvidence(next, {
      narrationAudio:
        audio.path ??
        `${plan.provider}:${audio.contentType ?? 'audio'}:${audio.bytes ?? 0}B`,
      sectionDurations: audio.durationSec ?? null,
      ...(audio.asrReport ? { asrReport: audio.asrReport } : {}),
    })
  }

  let advancedTo: ProductionState | null = null
  let blocked: string | null = null
  for (let i = 0; i < 8; i++) {
    const step = advance(next)
    if (!step.ok) {
      blocked = step.code
      break
    }
    next = step.value
    advancedTo = next.state
  }
  return { job: next, advancedTo, blocked }
}

/** 响应里给客户端的极简管线回执（不泄漏计划全量） */
export function pipelineReceipt(outcome: TtsOutcome, fingerprint: string) {
  return {
    state: outcome.job.state,
    advancedTo: outcome.advancedTo,
    blocked: outcome.blocked,
    fingerprint,
    rejectedCandidates: outcome.job.rejectedCandidates,
    acceptedCandidates: outcome.job.acceptedCandidates,
  }
}
