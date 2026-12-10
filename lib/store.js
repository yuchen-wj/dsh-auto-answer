/**
 * 数据目录与题库存储 —— 不绑定任何插件宿主。
 *
 * 解析顺序：
 *   1. 环境变量 XXT_HOME            显式指定，最优先
 *   2. 环境变量 DSH_HOME/auto-answer 兼容旧版本（题库原来就放这儿）
 *   3. ~/.xuexitong-answer          其它宿主 / 纯命令行
 */
import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs'
import os from 'node:os'
import path from 'node:path'

function home() { return process.env.USERPROFILE || process.env.HOME || os.homedir() }

export function dataRoot() {
  const explicit = process.env.XXT_HOME
  if (typeof explicit === 'string' && explicit.trim() !== '') return explicit.trim()
  const dsh = process.env.DSH_HOME
  if (typeof dsh === 'string' && dsh.trim() !== '') return path.join(dsh.trim(), 'auto-answer')
  return path.join(home(), '.xuexitong-answer')
}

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
