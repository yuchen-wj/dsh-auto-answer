/**
 * 数据目录与题库存储。约定同其它本地插件：全部落在 <DSH_HOME>/auto-answer/ 下。
 */
import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs'
import os from 'node:os'
import path from 'node:path'

export function dshHome() {
  const env = process.env.DSH_HOME
  if (typeof env === 'string' && env.trim() !== '') return env
  return path.join(process.env.USERPROFILE || process.env.HOME || os.homedir(), '.dsh')
}

export function dataRoot() { return path.join(dshHome(), 'auto-answer') }
export function workDir() { return path.join(dataRoot(), 'work') }
export function bankPath() { return path.join(dataRoot(), 'bank.json') }

export function ensure(dir) {
  if (!existsSync(dir)) mkdirSync(dir, { recursive: true })
  return dir
}

export function readJson(file, fallback = null) {
  try {
    if (!existsSync(file)) return fallback
    return JSON.parse(readFileSync(file, 'utf8'))
  } catch { return fallback }
}

export function writeJson(file, value) {
  ensure(path.dirname(file))
  const tmp = file + '.tmp'
  writeFileSync(tmp, JSON.stringify(value, null, 2), 'utf8')
  renameSync(tmp, file)
  return file
}

/** 题库：{ items: [{ type, stem, answer }] } 或裸数组 */
export function readBank(file = bankPath()) {
  const raw = readJson(file, null)
  if (!raw) return { items: [], file }
  const items = Array.isArray(raw) ? raw : (Array.isArray(raw.items) ? raw.items : [])
  return { items, file }
}
