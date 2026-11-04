/**
 * 交付命令必须是「一整条语法合法的 shell 命令」——规范里的字符串是拿去执行的，不是给人看的。
 * 事故原型（2026-11-05 实测）：share 命令里 -vf scale=trunc(iw/2)*2:trunc(ih/2)*2 未加引号，
 * /bin/sh 与 bash 都会报 `Syntax error: "(" unexpected` ⇒ 分享版转码一步必挂，且只有真跑到那步才暴露。
 */
import { describe, it, expect } from 'vitest'
import { execFileSync } from 'node:child_process'
import { buildDeliveryPlan, loudnormPass1Command } from '../lib/presenter-pipeline'

const measured = {
  input_i: '-13.44',
  input_lra: '1.90',
  input_tp: '-0.11',
  input_thresh: '-23.44',
  target_offset: '-0.79',
}

describe('交付命令 shell 语法', () => {
  it('pass1 与交付计划里的每条命令都能被 sh -n 解析通过', () => {
    const plan = buildDeliveryPlan({
      renderedFile: '/tmp/in.mp4',
      outputsDir: '/tmp/out',
      name: 'x',
      measuredLoudness: measured,
    })
    const cmds = [loudnormPass1Command('/tmp/in.mp4'), ...plan.commands]
    expect(cmds.length).toBe(3)
    for (const c of cmds) {
      expect(() => execFileSync('/bin/sh', ['-n', '-c', c], { stdio: 'pipe' })).not.toThrow()
    }
  })

  it('分享版的 -vf 值带引号（否则括号会被 shell 当成子 shell）', () => {
    const plan = buildDeliveryPlan({
      renderedFile: '/tmp/in.mp4',
      outputsDir: '/tmp/out',
      name: 'x',
      measuredLoudness: measured,
    })
    expect(plan.commands[1]).toContain("-vf 'scale=trunc(iw/2)*2:trunc(ih/2)*2'")
  })
})
