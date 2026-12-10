/**
 * 引擎调用：所有窗口/无障碍/OCR/点选动作都在 ps/xxt.ps1 里完成，这里只负责起子进程。
 * 关键点：子进程从 DSH 主进程拉起，跑在用户自己的桌面会话里，
 * 不需要任何沙箱放行，也不会弹审批。
 */
import { execFile } from 'node:child_process'
import { existsSync } from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { ensure, workDir } from './store.js'

const HERE = path.dirname(fileURLToPath(import.meta.url))
export const ENGINE = path.join(HERE, '..', 'ps', 'xxt.ps1')

function pickPowerShell() {
  const system = path.join(process.env.SystemRoot || 'C:\\Windows', 'System32', 'WindowsPowerShell', 'v1.0', 'powershell.exe')
  if (existsSync(system)) return system
  return 'powershell.exe'
}

/**
 * @param {object} opts
 * @param {string} opts.action  scan | pass | apply | answer | dump | goto | click
 * @param {Record<string,string|number|boolean>} [opts.args] 额外的 -Key value
 */
export function runEngine(opts) {
  const { action, args = {}, timeoutMs = 900_000 } = opts
  const cwd = ensure(workDir())
  const argv = ['-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-File', ENGINE, '-Action', action]

  for (const [key, value] of Object.entries(args)) {
    if (value === undefined || value === null || value === false) continue
    if (value === true) { argv.push('-' + key); continue }
    argv.push('-' + key, String(value))
  }

  return new Promise((resolve) => {
    execFile(pickPowerShell(), argv, {
      cwd,
      timeout: timeoutMs,
      maxBuffer: 16 * 1024 * 1024,
      windowsHide: true,
      encoding: 'utf8'
    }, (error, stdout, stderr) => {
      resolve({
        ok: !error,
        code: error && typeof error.code === 'number' ? error.code : 0,
        message: error ? String(error.message || error) : '',
        stdout: String(stdout || ''),
        stderr: String(stderr || ''),
        cwd
      })
    })
  })
}

export function workFile(name) { return path.join(workDir(), name) }
