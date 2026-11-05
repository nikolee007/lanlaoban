/**
 * 回归防：deliver.mjs 的 TS 加载通道必须真的能跑
 *
 * 由来（2026-11-05 B班 实测）：Mac Node v22.22.3 无 --experimental-strip-types，
 * deliver.mjs 里裸 `await import('../lib/presenter-pipeline.ts')` 抛
 * `Unknown file extension ".ts"` ⇒ CLI 名义完成、实则一条命令都跑不了。
 * 这个用例只验「TS 模块能被加载出函数」，不跑 ffmpeg，秒级、可在 CI 常开。
 */
import { describe, it, expect } from 'vitest'
import { spawnSync } from 'node:child_process'
import { writeFileSync, rmSync } from 'node:fs'
import { join } from 'node:path'
import { tmpdir } from 'node:os'
import { pathToFileURL } from 'node:url'

const root = process.cwd()

describe('deliver CLI · TS 模块加载通道', () => {
  it('loadTs 能把 lib/presenter-pipeline.ts 加载出可调用函数', () => {
    const probe = join(tmpdir(), `liwis-loadts-probe-${process.pid}.mjs`)
    const loaderUrl = pathToFileURL(join(root, 'scripts/load-ts.mjs')).href
    const deliverUrl = pathToFileURL(join(root, 'scripts/deliver.mjs')).href
    writeFileSync(
      probe,
      [
        `import { loadTs } from ${JSON.stringify(loaderUrl)}`,
        `const m = await loadTs('../lib/presenter-pipeline.ts', ${JSON.stringify(deliverUrl)})`,
        `for (const k of ['loudnormPass1Command','buildDeliveryPlan','contactSheetTimestamps','buildMachineQaReport']) {`,
        `  if (typeof m[k] !== 'function') throw new Error('missing export: ' + k)`,
        `}`,
        `console.log('LOADTS_OK')`,
      ].join('\n'),
    )
    const r = spawnSync(process.execPath, [probe], { cwd: root, encoding: 'utf8' })
    rmSync(probe, { force: true })
    expect(r.stderr).not.toContain('Unknown file extension')
    expect(r.status, r.stderr).toBe(0)
    expect(r.stdout).toContain('LOADTS_OK')
  })
})
