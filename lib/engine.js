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
 * 文件参数（OutJson / Shot / Plan）保持调用方给的相对名不变，由引擎按数据目录解析。
 * 子进程 cwd 已经是数据目录；这里再补绝对路径只会和老版本引擎的 Join-Path 打架。
 */

/** 子进程输出解码：优先 UTF-8，不合法就按 GBK（Windows PowerShell 的默认控制台代码页） */
function decode(buf) {
  if (!buf || !buf.length) return ''
  try { return new TextDecoder('utf-8', { fatal: true }).decode(buf) } catch { }
  try { return new TextDecoder('gbk').decode(buf) } catch { return Buffer.from(buf).toString('utf8') }
}

/**
 * @param {object} opts
 * @param {string} opts.action  scan | pass | apply | answer | dump | goto | click
 * @param {Record<string,string|number|boolean>} [opts.args] 额外的 -Key value
 */
export function runEngine(opts) {
  const { action, args = {}, timeoutMs = 900_000 } = opts
  const cwd = ensure(workDir())
  // 不绕过执行策略：脚本没签名就该被策略拦，拦了就告诉用户怎么正常放行。
  const argv = ['-NoProfile', '-NonInteractive', '-File', ENGINE, '-Action', action]

  for (const [key, value] of Object.entries(args)) {
    if (value === undefined || value === null || value === false) continue
    if (value === true) { argv.push('-' + key); continue }
    // 文件参数保持原样传（相对名就传相对名）：cwd 已经是数据目录，引擎自己按数据目录解析。
    // 这里千万别补成绝对路径——老版本引擎会再 Join-Path 一次，拼出非法路径，整页扫描全废。
    argv.push('-' + key, String(value))
  }

  return new Promise((resolve) => {
    execFile(pickPowerShell(), argv, {
      cwd,
      timeout: timeoutMs,
      maxBuffer: 16 * 1024 * 1024,
      windowsHide: true,
      // 拿原始字节自己解码：引擎里设了 UTF-8 输出，但「执行策略拦脚本」这类错误发生在
      // 脚本跑起来之前，是 PowerShell 自己按控制台代码页(GBK)吐的。统一按 utf8 读会全是乱码，
      // 连带把下面的 hint 匹配也一起废掉。
      encoding: 'buffer'
    }, (error, stdoutBuf, stderrBuf) => {
      const stdout = decode(stdoutBuf)
      const stderr = decode(stderrBuf)
      const err = stderr + String(error ? error.message : '') + stdout
      const blocked = /ExecutionPolicy|not digitally signed|cannot be loaded|无法加载文件|未数字签名|UnauthorizedAccess/i.test(err)
      const timedOut = !!(error && (error.killed || error.signal))
      const hint = blocked
        ? '\n\n脚本被 PowerShell 执行策略拦住了（本工具不再使用 -ExecutionPolicy Bypass）。正常放开两步：\n' +
          '  1) Set-ExecutionPolicy -Scope CurrentUser RemoteSigned\n' +
          '  2) Unblock-File "<脚本路径>"（仅当文件是从网上下载的）\n' +
          '查看当前策略：Get-ExecutionPolicy -List'
        : timedOut
          ? `\n\n引擎跑满 ${Math.round(timeoutMs / 1000)} 秒没结束，已被强制终止。\n` +
            '整页扫描慢在 OCR（约 0.9 秒/题）。别用默认的 1-999，先用 status / windows 看本页实际有多少题，再传 --from/--to。'
          : ''
      resolve({
        ok: !error,
        code: error && typeof error.code === 'number' ? error.code : 0,
        message: (error ? (stderr.trim() || String(error.message || error)) : '') + hint,
        stdout,
        stderr,
        cwd
      })
    })
  })
}

export function workFile(name) { return path.join(workDir(), name) }
