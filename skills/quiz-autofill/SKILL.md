---
name: quiz-autofill
description: 当用户要在**已经打开**的答题页上自动填充答案时使用（学习通/超星、章节测验、自测练习、竞赛演练）。触发说法：帮我答题、把这页填上、自动选答案、扫描这一页题目、校对答案对不对、只改错的那几题、查看还剩几道没填。不适用于需要登录爬取、抓包取题、后台批量刷课这类需求。
---

# 答题自动填充

对屏幕上已经打开的答题窗口做事：**读题 → 匹配答案 → 点选项 → 回读校验**。
用 Windows UI 自动化读控件、用系统 OCR 认题干，不注入页面、不挂钩进程。

## 先确认两件事

1. **本机装没装 Node**：工具链是本仓库的 `lib/` + `ps/xxt.ps1`，需要 `node` 在 PATH 上。
2. **PowerShell 执行策略**：`xxt.ps1` 没签名，策略为 `Restricted` 时会直接报 UnauthorizedAccess。
   让用户自己执行（不要替他改机器级设置）：
   ```powershell
   Set-ExecutionPolicy -Scope CurrentUser RemoteSigned
   ```

## 正常流程

| 步骤 | 工具 | 说明 |
|---|---|---|
| 1. 摸环境 | `quiz_windows` | 列出每个窗口暴露了多少元素 / Document / 选项。窗口选不中就靠它 |
| 2. 看状态 | `quiz_status` | 选了哪个窗口、本页多少题、这页作答过没有、题库多少条 |
| 3. 扫一遍 | `quiz_scan` | 只读，约 0.9 秒/题。**别用默认 1-999**，先按 status 报的题数传范围 |
| 4. 填 | `quiz_run`（题库）/ `quiz_apply`（自己判的答案） | 只填充，永不点提交 |
| 5. 复核 | `quiz_verify` / `quiz_fix` | 只跳到指定题号，先比对再只改不一致的 |
| 6. 错题 | `quiz_wrong` | 读批改结果页文本，列出「我的答案 ≠ 正确答案」 |

没有题库也能用：自己判断答案后走 `quiz_apply`，只给要填的题号。

## 硬边界（不要越线）

- **永不点提交 / 交卷**，也不代为判断「要不要交」。
- **不动真实计分作业**：页面如果是课程平台的真实作业或考试（标签页能看到学校、课程名），
  停下来告诉用户这和「帮他使用工具」不是一回事，让他自己答；可以做讲解、出练习题、搭本地测试页。
- 只操作**用户明确指出的那个窗口**。误点风险写在仓库 `SECURITY.md` 里。

## 常见故障怎么判

| 现象 | 判断 |
|---|---|
| 「没找到像答题页的窗口」+ 输出里点名 Chromium 外壳 | 渲染器无障碍默认关闭。让用户加 `--force-renderer-accessibility` 重启浏览器，或换原生控件页面。**别反复重试**，重试不会好 |
| `windows` 里目标窗口「元素 / 文档 / 选项」全是 0 | 同上，外壳没带网页层 |
| 报 UnauthorizedAccess | 执行策略。按上面两步放开 |
| 一题都没认出来，`pass` 输出里提到缺号 | 步长偏大或题干被切半，缩小 `--from/--to` 范围重扫 |
| 结果里出现大量 `仍然缺: 96,97,…` | 传了超过本页题数的 `to`。按实际题数重扫 |

## 命令行兜底

MCP 工具没挂上时，同一套能力在命令行里：

```powershell
node bin/quiz.mjs windows
node bin/quiz.mjs status
node bin/quiz.mjs scan   --from 1 --to 40 --full
node bin/quiz.mjs apply  --answers '{"3":["B"],"7":["A","C"]}'
node bin/quiz.mjs fix    --answers-file wrong.json
```
