#!/usr/bin/env node
/**
 * 懒老板成片 · 交付规范化 CLI（lb-2 DoD②「交付物补联络表 + 机器质检报告 + 响度归一化 -16 LUFS」的可执行件）
 *
 * 复用 lib/presenter-pipeline.ts 的既有规范（不另造口径）：
 *   loudnormPass1Command / buildDeliveryPlan / contactSheetTimestamps / buildMachineQaReport
 *
 * 用法：
 *   node scripts/deliver.mjs <renderedFile> [--out DIR] [--name NAME] [--clock SEC]
 *   node scripts/deliver.mjs --selfcheck [--out DIR]     # 反假绿三层自检（负控+正控，需要 ffmpeg 生成夹具）
 * 产出（每条成片）：
 *   <out>/<name>-master.mp4   两遍 loudnorm 母版（I=-16 / TP=-1.5）
 *   <out>/<name>-share.mp4    分享版（crf24 / 128k）
 *   <out>/<name>-contact.jpg  联络表 9 帧（3x3）
 *   <out>/<name>-qa.json      机器质检报告（passed/failures/fields）
 * 退出码：0 通过 / 1 质检不过 / 2 用法错误 / 3 执行异常
 * 依赖：ffmpeg / ffprobe（本机实测在 /usr/local/bin；脚本已把 /usr/local/bin、/opt/homebrew/bin 补进 PATH，
 *       因为 ssh/cron 的非交互 PATH 里没有它们 ⇒ 早先会假报「ffmpeg 不存在」）
 * 注意：本文件是 .mjs 而非 .ts —— scripts/ 不进 Next 的类型检查，避免为 .ts 扩展名导入去改 tsconfig。
 *       TS 模块一律经 ./load-ts.mjs 加载：Node v22.22.3 无 --experimental-strip-types，
 *       裸 `import('../lib/x.ts')` 会抛 Unknown file extension ".ts"（2026-11-05 B班 实测）。
 */
import { spawnSync } from 'node:child_process'
import { mkdirSync, writeFileSync, rmSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { loadTs } from './load-ts.mjs'

// 非交互 shell 的 PATH 常缺 /usr/local/bin（Mac 的 ffmpeg 就在这）⇒ 显式补齐
process.env.PATH = ['/usr/local/bin', '/opt/homebrew/bin', process.env.PATH ?? ''].filter(Boolean).join(':')

function sh(cmd) {
  const r = spawnSync('/bin/sh', ['-c', cmd], { encoding: 'utf8', maxBuffer: 64 * 1024 * 1024 })
  return { out: String(r.stdout ?? ''), err: String(r.stderr ?? ''), code: r.status ?? 1 }
}

/** 取 ffmpeg loudnorm 的 JSON 输出块（ffmpeg 打到 stderr） */
function parseLoudnorm(blob) {
  const m = [...blob.matchAll(/\{[^{}]*"input_i"[^{}]*\}/g)]
  if (!m.length) return null
  try {
    const j = JSON.parse(m[m.length - 1][0])
    const num = (v) => (v === '-inf' || v === 'inf' || v == null ? null : Number(v))
    return {
      input_i: j.input_i,
      input_lra: j.input_lra,
      input_tp: j.input_tp,
      input_thresh: j.input_thresh,
      target_offset: j.target_offset,
      integratedLufs: num(j.input_i),
      truePeakDbtp: num(j.input_tp),
    }
  } catch {
    return null
  }
}

function ffprobeJson(file) {
  const r = sh(`ffprobe -v error -print_format json -show_format -show_streams '${file}'`)
  if (r.code !== 0) throw new Error(`ffprobe 失败：${r.err.slice(-300)}`)
  return JSON.parse(r.out)
}

function probeOf(file) {
  const p = ffprobeJson(file)
  const s = p.streams ?? []
  const r = sh(`ffmpeg -hide_banner -i '${file}' -af loudnorm=I=-16:LRA=11:TP=-1.5:print_format=json -f null -`)
  const l = parseLoudnorm(r.err + r.out)
  return {
    decodeOk: true,
    hasVideoStream: s.some((x) => x.codec_type === 'video'),
    hasAudioStream: s.some((x) => x.codec_type === 'audio'),
    durationSec: Number(p.format?.duration ?? 0),
    integratedLufs: l?.integratedLufs ?? null,
    truePeakDbtp: l?.truePeakDbtp ?? null,
  }
}

async function runDelivery(input, outDir, name, clockOverride) {
  const { loudnormPass1Command, buildDeliveryPlan, contactSheetTimestamps, buildMachineQaReport } = await loadTs(
    '../lib/presenter-pipeline.ts',
    import.meta.url,
  )
  for (const p of [input, outDir]) {
    if (/[\s'"`$]/.test(p)) throw new Error(`路径含空格/引号，无法安全拼进 ffmpeg 命令：${p}`)
  }
  mkdirSync(outDir, { recursive: true })

  // ① 源文件探针
  const srcProbe = ffprobeJson(input)
  const streams = srcProbe.streams ?? []
  const srcDuration = Number(srcProbe.format?.duration ?? 0)

  // ② 第一遍：测原始响度（无音轨 / 全静音 ⇒ 测不到，直接判不通过，不臆造数字）
  const pass1 = sh(loudnormPass1Command(input))
  const measured = parseLoudnorm(pass1.err + pass1.out)
  if (!measured) {
    const probe = {
      decodeOk: true,
      hasVideoStream: streams.some((s) => s.codec_type === 'video'),
      hasAudioStream: streams.some((s) => s.codec_type === 'audio'),
      durationSec: srcDuration,
      integratedLufs: null,
      truePeakDbtp: null,
    }
    const report = buildMachineQaReport(probe, { durationSec: srcDuration, sections: [], lockedAt: new Date().toISOString() })
    const qaPath = join(outDir, `${name}-qa.json`)
    writeFileSync(qaPath, JSON.stringify({ input, report, note: '未测到响度（无音轨或全静音）' }, null, 2))
    return { ok: false, report, qaPath, probe }
  }

  // ③ 第二遍：母版 + 分享版（用规范里的命令，不手写 ffmpeg 参数）
  const plan = buildDeliveryPlan({ renderedFile: input, outputsDir: outDir, name, measuredLoudness: measured })
  const masterPath = plan.outputs.master
  const sharePath = plan.outputs.share
  const r1 = sh(plan.commands[0])
  if (r1.code !== 0) throw new Error(`母版 loudnorm 失败：${r1.err.slice(-300)}`)
  const r2 = sh(plan.commands[1])
  if (r2.code !== 0) throw new Error(`分享版转码失败：${r2.err.slice(-300)}`)

  // ④ 联络表 9 帧（位置由规范派生）+ 3x3 拼接
  const masterProbe = ffprobeJson(masterPath)
  const masterDur = Number(masterProbe.format?.duration ?? srcDuration)
  const ts = contactSheetTimestamps(masterDur)
  if (!ts.ok) throw new Error(`联络表时间点非法：${ts.message}`)
  const frameDir = join(outDir, `.frames-${name}`)
  mkdirSync(frameDir, { recursive: true })
  ts.value.forEach((t, i) => {
    const r = sh(
      `ffmpeg -hide_banner -loglevel error -y -ss ${t} -i '${masterPath}' -frames:v 1 -vf scale=320:-2 '${join(frameDir, `f${String(i).padStart(2, '0')}.png`)}'`,
    )
    if (r.code !== 0) throw new Error(`抽帧 ${t}s 失败：${r.err.slice(-200)}`)
  })
  const sheet = join(outDir, `${name}-contact.jpg`)
  const r3 = sh(`ffmpeg -hide_banner -loglevel error -y -i '${join(frameDir, 'f%02d.png')}' -vf tile=3x3 '${sheet}'`)
  if (r3.code !== 0) throw new Error(`联络表拼接失败：${r3.err.slice(-200)}`)
  rmSync(frameDir, { recursive: true, force: true })

  // ⑤ 机器质检：测母版（不是测源文件）
  const mprobe = probeOf(masterPath)
  const clockDur = clockOverride ? Number(clockOverride) : srcDuration
  const report = buildMachineQaReport({ ...mprobe, durationSec: Number(masterDur.toFixed(3)) }, { durationSec: clockDur, sections: [], lockedAt: new Date().toISOString() })
  const qaPath = join(outDir, `${name}-qa.json`)
  writeFileSync(
    qaPath,
    JSON.stringify(
      { input, clock: { durationSec: clockDur }, measuredSource: measured, outputs: { master: masterPath, share: sharePath, contactSheet: sheet }, timestamps: ts.value, report },
      null,
      2,
    ),
  )
  return { ok: report.passed, report, qaPath, masterPath, sharePath, sheet, probe: mprobe, measuredSource: measured }
}

async function selfcheck(outDir) {
  const { buildMachineQaReport } = await loadTs('../lib/presenter-pipeline.ts', import.meta.url)
  const dir = join(outDir, '.selfcheck')
  rmSync(dir, { recursive: true, force: true })
  mkdirSync(dir, { recursive: true })
  let bad = 0
  // 正控：能走完全流程的样本（testsrc + 440Hz，源响度不达标 ⇒ 归一化后应达标）
  const good = join(dir, 'good.mp4')
  if (sh(`ffmpeg -hide_banner -loglevel error -y -f lavfi -i testsrc=size=640x360:rate=25:duration=6 -f lavfi -i sine=frequency=440:duration=6 -c:v libx264 -pix_fmt yuv420p -c:a aac -shortest '${good}'`).code !== 0)
    throw new Error('生成正控夹具失败')
  const pos = await runDelivery(good, join(dir, 'out'), 'good', undefined)
  const posDelta = Math.abs((pos.probe.integratedLufs ?? 0) - -16)
  const posOk = pos.ok && pos.report.failures.length === 0
  if (!posOk) bad++
  console.log(`${posOk ? 'OK  ' : 'BAD '} P1 正控 归一化后 I=${pos.probe.integratedLufs} TP=${pos.probe.truePeakDbtp} 偏差=${posDelta.toFixed(2)} passed=${pos.report.passed}`)

  // 负控1：无音轨
  const noaudio = join(dir, 'noaudio.mp4')
  sh(`ffmpeg -hide_banner -loglevel error -y -f lavfi -i color=c=gray:s=640x360:d=6 -c:v libx264 -pix_fmt yuv420p '${noaudio}'`)
  const n1 = buildMachineQaReport(probeOf(noaudio), { durationSec: 6, sections: [], lockedAt: 'selfcheck' })
  if (n1.passed) bad++
  console.log(`${n1.passed ? 'BAD ' : 'OK  '} N1 无音轨 passed=${n1.passed} failures=${n1.failures.join('|') || '—'}`)

  // 负控2：纯音频（无视频流）
  const aonly = join(dir, 'audioonly.m4a')
  sh(`ffmpeg -hide_banner -loglevel error -y -f lavfi -i sine=frequency=440:duration=6 -c:a aac '${aonly}'`)
  const n2 = buildMachineQaReport(probeOf(aonly), { durationSec: 6, sections: [], lockedAt: 'selfcheck' })
  if (n2.passed) bad++
  console.log(`${n2.passed ? 'BAD ' : 'OK  '} N2 无视频流 passed=${n2.passed} failures=${n2.failures.join('|') || '—'}`)

  // 负控3（恒真自查）：未归一化的源文件喂同一个质检函数，必须 FAIL
  const srcProbe = probeOf(good)
  const n3 = buildMachineQaReport(srcProbe, { durationSec: srcProbe.durationSec, sections: [], lockedAt: 'selfcheck' })
  if (n3.passed) bad++
  console.log(`${n3.passed ? 'BAD ' : 'OK  '} N3 源文件未归一化 passed=${n3.passed} I=${srcProbe.integratedLufs} failures=${n3.failures.join('|') || '—'}`)

  console.log(`SELFCHECK VERDICT=${bad === 0 ? 'PASS' : 'FAIL'} bad=${bad}`)
  return bad === 0 ? 0 : 1
}

async function main() {
  const argv = process.argv.slice(2)
  const opt = (k, def) => {
    const i = argv.indexOf(`--${k}`)
    return i >= 0 && argv[i + 1] && !argv[i + 1].startsWith('--') ? argv[i + 1] : def
  }
  if (argv.includes('--selfcheck')) {
    process.exit(await selfcheck(resolve(opt('out', join(process.cwd(), 'output', 'selfcheck')))))
  }
  if (!argv.length || argv[0].startsWith('--')) {
    console.error('用法: node scripts/deliver.mjs <renderedFile> [--out DIR] [--name NAME] [--clock SEC] | --selfcheck [--out DIR]')
    process.exit(2)
  }
  const input = resolve(argv[0])
  const outDir = resolve(opt('out', join(process.cwd(), 'output', 'delivery')))
  const name = opt('name', input.split('/').pop().replace(/\.[^.]+$/, ''))
  const r = await runDelivery(input, outDir, name, opt('clock'))
  if (r.masterPath) {
    console.log(`MASTER=${r.masterPath}`)
    console.log(`SHARE=${r.sharePath}`)
    console.log(`CONTACT=${r.sheet} frames=9`)
  }
  console.log(
    `QA=${r.qaPath} passed=${r.report.passed} I=${r.probe.integratedLufs} TP=${r.probe.truePeakDbtp} src_I=${r.measuredSource?.integratedLufs ?? 'n/a'} target=-16`,
  )
  if (r.report.failures.length) console.log(`FAILURES=${r.report.failures.join('|')}`)
  process.exit(r.ok ? 0 : 1)
}

main().catch((e) => {
  console.error(`ERROR ${e.message}`)
  process.exit(3)
})
