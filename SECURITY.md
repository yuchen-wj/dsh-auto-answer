# 安全说明 / 风险清单

这个工具会用**你的桌面权限、在你面前**读窗口、点鼠标等价操作。它不联网、不写系统目录、不碰凭据，
但下面这些风险是真实存在的，按严重程度排列。

## 风险清单

| # | 风险 | 严重度 | 现状与缓解 |
|---|---|---|---|
| 1 | **误点别的软件**：窗口是按「里面有多少单选/复选框」选的，可能选中别的程序的表单 | 高 | 默认要求选中窗口里 **≥8 个选项控件**才动手；`-AllowAnyWindow` 才放宽到 4。提交/交卷是代码黑名单。选中后会打印窗口进程名+标题 |
| 2 | **`redo` 点错按钮**：名字匹配「重做/再做一次/重新练习/重考」的按钮可能属于别的软件 | 中 | 只有你明确调用 `redo` / `quiz_redo` 才执行，支持 `--dry-run` 先看候选；默认不自动点 |
| 3 | **枚举所有可见窗口**：读无障碍树时会读到其它窗口的控件名称 | 中 | 只统计控件数量用于评分，**不落盘文本**；但一旦选中某窗口，其题干会被 OCR 并写入 `scan.json` |
| 4 | **截图残留**：OCR 需要截当前窗口，PNG 里可能是任何内容 | 中 | 动作结束后**默认删除** `shots/*.png`；只有加 `-KeepShot` 才保留 |
| 5 | **动态执行本地文件**：`lib/match.js` 用 `new Function()` 执行 `lib/vendor/*.js` | 中 | 这两个文件是仓库内的固定拷贝，运行前不做远程拉取；能改这两个文件的人本来也能改 `lib/*.js`，所以这不算新增的攻击面，但**别从不明来源更新这两个文件** |
| 6 | **以当前用户权限运行**：没有沙箱、没有提权，等价你亲手点 | 中 | 别在挂着网银/审批/密钥管理器的会话里跑；跑之前把不想被碰的窗口最小化 |
| 7 | **数据明文落盘**：`bank.json` / `scan.json` / `plan.json` 存题目与答案 | 低 | 建议 `QUIZ_HOME` 指到单独目录，用完清理 `work/` |
| 8 | **命令行参数可见**：`--answers '{...}'` 会出现在进程列表里 | 低 | 用 `--answers-file` 传答案 |
| 9 | **不提交、不读批改**：代码只点选项和「重做」，不点提交、不读批改结果 | — | 提交/交卷/查看错题详情永远由人操作 |

## 不做什么

- 不联网：代码里没有 `fetch` / `http` / socket。
- 不读凭据：不碰浏览器密码库、不读系统凭据管理器。
- 不注入：不挂 CDP、不改客户端文件、不注入 JS。
- 不写系统目录：只写 `QUIZ_HOME`（默认 `$DSH_HOME/auto-answer` 或 `~/.quiz-autofill`）。
- 不点提交/交卷：名字含「提交」「交卷」的控件是黑名单。
- **不绕过 PowerShell 执行策略**：不用 `-ExecutionPolicy Bypass`。策略拦截时只给正常解法
  （`Set-ExecutionPolicy -Scope CurrentUser RemoteSigned` + `Unblock-File`），不改机器级策略。

## 数据落在哪 / 别把题目传到仓库

这是最容易出事的环节：**扫描产物里有题干原文、选项、窗口标题，截图里可能还有任意内容**。
一旦 `git add` 进了仓库、推上 GitHub，历史里就再也删不干净。

| 类别 | 默认位置 | 会不会进仓库 |
|---|---|---|
| 题干/选项/题目结构 | `<数据目录>\work\scan.json` | 不会（数据目录在仓库外） |
| 题库 | `<数据目录>\bank.json` | 不会 |
| 截图 | `<数据目录>\work\shots\*.png`，默认用完即删 | 不会 |
| 进度/调试 | `<数据目录>\work\progress.txt`、`redo.txt` | 不会 |

数据目录 = `QUIZ_HOME` → `$DSH_HOME/auto-answer` → `~/.quiz-autofill`，**不在代码仓库里**。

### 不留旧数据（实时工具，但按时间清）

这工具是实时读当前屏幕的，没必要把历史攒着；但**不能每跑一步就清**：
「扫描 → 看错题 → 只改错的那几题」要跨好几次调用，中间删了 `scan.json` / `plan.json`，
后面的 `fix` 就失去依据，只能整页重扫。

默认策略（按文件修改时间判断）：

| 对象 | 保留 | 理由 |
|---|---|---|
| `scan.json` / `plan.json` / `tree*.json` / `text.json` / `_match_*.json` | 24 小时 | 同一任务的中间结果，跨步骤要用 |
| `shots/*.png`、`progress.txt`、`redo.txt` | 2 小时 | 含画面/流水，最敏感，短保留 |
| `bank.json` | 永久 | 题库，自动清理永不碰它 |

- 每次引擎启动只清**超期**的，没过期的一律不动
- `-TtlHours N` 改时长；`-Keep` 完全关掉；`node bin/quiz.mjs clean` 立刻全清（题库保留）

### 更新也要验签

`update.ps1` 从网址取包时先算 SHA256，和仓库里 `checksums.txt` 登记的值比对，不符就删包退出；
没登记过的版本直接拒绝。**不要**用 `iex (iwr ...)` 那种一把梭——那等于把任意代码执行权交给那个地址。

三道防线：

1. **引擎侧**：`Resolve-Out` 解析产物路径时，如果发现你要写进代码仓库目录，会当场 `Write-Warning` 提醒
2. **`.gitignore`**：`work/`、`shots/`、`*.png`、`*.log`、`scan*.json`、`plan*.json`、`bank.json`、`tree*.json`、`text.json`、`progress.txt`、`redo.txt`、`*.jsonl` 全部忽略
3. **提交前自查**：`node test/leak-check.mjs`（或 `npm run leak`）——
   - 被跟踪文件里出现产物 → **报错退出**
   - 文本里出现 `C:\Users\<你的用户名>\…` 这种本机路径、密钥特征、或「（单选题）+ 我的答案/正确答案」这类真实题目痕迹 → 报错
   - 工作区里散落的产物（已被忽略）→ 只提醒，防止 `git add -f` 硬加

想让它自动跑，装个钩子即可（本仓库不替你改 git 配置）：

```powershell
"node test/leak-check.mjs" | Set-Content .git/hooks/pre-commit -Encoding ascii
```

> 注意：安装副本（`~/.dsh/plugins/…`）里没有 `.git`，脚本会直接跳过，不算失败。

## 建议用法

1. 单独开一个答题用的桌面会话，关掉聊天、邮件、网银、密码管理器。
2. 先 `status` 看它选中了哪个窗口（会打印进程名+标题），确认无误再 `scan` / `apply`。
3. 第一次用新页面时先 `--dry-run`，看它打算点哪几题。
4. 敏感环境里用 `QUIZ_HOME` 指到临时目录，跑完删掉。
5. 不要 `-AllowAnyWindow` 跑在你自己都不确定是什么窗口的桌面上。
6. 分享日志/截图求助前，先跑一遍 `npm run leak`，并把 `scan.json` / `bank.json` 换成本地留档。

## 审计记录

- 仓库跟踪文件：源码、CLI、引擎脚本、测试、README；`bank.json`、`scan.json`、`plan.json`、`shots/`、`work/`、`tree*.json`、`text.json`、`progress.txt`、`redo.txt` 全部在 `.gitignore` 里。
- 17 个提交的全部历史里搜过产物路径（`work/`、`shots/`、`*.png`、`scan.json` …）：**一次都没提交过**。
- 提交历史里搜过 `ghp_` / `github_pat_` / `token=` / `password=` / `api_key` / `secret`：无命中。
- 被跟踪文件里搜过本机用户名/绝对路径：只有 README 里的 `C:\Users\<你>` 占位符。
- Node 侧零第三方依赖（无 `node_modules`）；PowerShell 只用系统自带组件（UIAutomation、System.Drawing、Windows.Media.Ocr）。

## 报告问题

发现更高危的问题，直接开 issue 或告诉我；涉及误点/数据外泄优先修。
