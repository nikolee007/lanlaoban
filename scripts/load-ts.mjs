#!/usr/bin/env node
/**
 * loadTs — 在 Node 无原生 TS 支持时加载本项目的 .ts 模块
 *
 * 由来（2026-11-05 B班 实测缺陷）：Mac 的 Node v22.22.3 不认 `--experimental-strip-types`，
 * 而 scripts/deliver.mjs 里 `await import('../lib/presenter-pipeline.ts')` 直接抛
 * `Unknown file extension ".ts"` ⇒ 交付 CLI 100% 跑不起来（lb-2 DoD② 名义完成、实则不可执行）。
 *
 * 做法：用 esbuild（本项目已有 devDependency，vite/vitest 同源）把 TS 转成 ESM，
 *      按源码 sha256 内容寻址缓存到 <tmp>/liwis-ts-cache，源码不变就复用、不重复转译。
 *      只适用于自包含模块（本仓 lib/presenter-pipeline.ts 无任何 import）；有相对 import 的模块不支持。
 *
 * 用法：
 *   import { loadTs } from './load-ts.mjs'
 *   const m = await loadTs('../lib/presenter-pipeline.ts', import.meta.url)
 */
import { readFileSync, writeFileSync, mkdirSync, existsSync } from 'node:fs'
import { createHash } from 'node:crypto'
import { join, dirname, resolve, basename } from 'node:path'
import { tmpdir } from 'node:os'
import { fileURLToPath, pathToFileURL } from 'node:url'

export async function loadTs(spec, base) {
  const fromDir = base ? dirname(fileURLToPath(base)) : process.cwd()
  const abs = resolve(fromDir, spec)
  const code = readFileSync(abs, 'utf8')
  const hash = createHash('sha256').update(code).digest('hex').slice(0, 16)
  const cacheDir = join(tmpdir(), 'liwis-ts-cache')
  mkdirSync(cacheDir, { recursive: true })
  const cached = join(cacheDir, `${basename(abs, '.ts')}-${hash}.mjs`)
  if (!existsSync(cached)) {
    let transformSync
    try {
      ({ transformSync } = await import('esbuild'))
    } catch {
      throw new Error('加载 TS 需要 esbuild：请在项目根 `npm i -D esbuild`（本仓已随 vite/vitest 装好）')
    }
    const r = transformSync(code, {
      loader: 'ts',
      format: 'esm',
      target: 'node20',
      sourcefile: abs,
      sourcemap: 'inline',
      legalComments: 'none',
    })
    writeFileSync(cached, r.code)
  }
  return import(pathToFileURL(cached).href)
}
