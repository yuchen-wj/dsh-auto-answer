# xuexitong-auto-answer（学习通自动作答 · 通用版）

**对「已经打开的学习通 Windows 客户端」里的题目自动填充答案。**
读题 → 匹配本地题库（或由你/你的智能体给出答案）→ 点选项 → 逐题回读校验。
全程走 Windows UI 自动化：**不注入页面、不挂钩进程、永不点提交**。

> 不是网页插件，也不是爬接口。操作的是你屏幕上那个真实的学习通窗口：
> 通过无障碍树读出题目结构与选项、用系统 OCR 认题干文字，然后把答案点上去。

**通用性**：核心（`lib/core.js` + `ps/xxt.ps1` + 题库）不依赖任何特定宿主。
有插件机制的宿主（DSH / koishi 系）用 `cordis.patch.yml` 这层适配；
没有插件机制的（WorkBuddy、任意 agent 框架、纯终端、CI）直接跑命令行 `node bin/xxt.mjs`。
唯一硬性条件是 Windows + 学习通客户端窗口。

---

## 它到底动了什么

| 环节 | 手段 | 有没有碰客户端内部 |
|---|---|---|
| 找到窗口 | Win32 `EnumWindows` + `PrintWindow` | 否，只截图 |
| 读题目结构 | UI Automation：每道题是 `Group "题目 N."`，选项是 `RadioButton` / `CheckBox`，带矩形与选中态 | 否，读系统无障碍信息 |
| 读题干文字 | 无障碍树里**没有**题干，只能截那一条带子送 Windows 自带 OCR | 否，只读像素 |
| 点选项 | UIA `SelectionItem.Select()` / `TogglePattern.Toggle()` | 否，等价真人点击，不移动鼠标 |
| 翻屏 | 滚动容器单向下滚，按题号做覆盖率校验 | 否 |

没有 `chrome.debugger`、没有 CDP、没有 JS 注入、没有改客户端文件。客户端把我们当普通用户操作。

---

## 人的活和程序的活（重要）

程序只做「把答案点上去并回读确认」。以下动作**永远是用户手动做**，工具不会代劳：

| 动作 | 谁做 | 说明 |
|---|---|---|
| **提交 / 交卷** | 用户 | 代码里提交按钮是黑名单，永不点击 |
| **打开「重做 / 再练一次」** | 用户 | 改哪一页由你决定，程序不碰导航 |
| **查看「错题详情 / 正确答案」** | 用户 | 学习通只有登录用户能看到批改结果，程序不读、不猜 |
| 决定改哪几题 | 用户（或用户把错题详情贴给智能体） | 智能体只按你给的题号去改 |

程序能做的：读当前页面、按题号点选、按题号比对、报告读回结果。

---

## 用法 A：命令行（任何宿主 / 终端）

```powershell
# 看状态：窗口在不在、多少题、这页作答过没有、题库几条
node bin/xxt.mjs status

# 整页扫描（只读；约 0.9 秒/题，95 题 ~ 80 秒）
node bin/xxt.mjs scan --from 1 --to 999 --full

# 用题库自动作答（--dry-run 先预演）
node bin/xxt.mjs run --dry-run
node bin/xxt.mjs run

# 自己给答案：首次作答用 apply
node bin/xxt.mjs apply --answers '{"1":["C"],"2":["C"],"71":["C","D"]}'

# 重做/纠错：先 verify 比对，再 fix 只改错的那几题
node bin/xxt.mjs verify --answers '[{"n":62,"letters":["A","B","C","D"]}]'
node bin/xxt.mjs fix    --answers-file wrong.json

# 数据目录（题库、工作文件）默认 DSH_HOME/auto-answer，否则 ~/.xuexitong-answer
$env:XXT_HOME = 'D:\xxt'; node bin/xxt.mjs status
```

`--answers` 两种写法都收：`{"题号":["A","C"]}` 或 `[{"n":1,"letters":["A"]}]`。

## 用法 B：插件（DSH / koishi 系 cordis 宿主）

```powershell
Copy-Item .\xuexitong-auto-answer "$env:USERPROFILE\.dsh\plugins\xuexitong-auto-answer" -Recurse
# profile 的 dependencies 加： "xuexitong-auto-answer": "link:C:/Users/<你>/.dsh/plugins/xuexitong-auto-answer"
# profile 的 dsh.profile.bundles 加： "xuexitong-auto-answer"
```

注册六个工具，与命令行一一对应：

| 工具 | 作用 |
|---|---|
| `xxt_status` | 窗口/题数/是否已作答/题库条数（只读） |
| `xxt_scan` | 整页扫描，返回题干+选项（只读，慢） |
| `xxt_run` | 题库自动作答；这页已作答则拒绝重扫（`force:true` 才重排） |
| `xxt_apply` | 按给定答案整题点选 |
| `xxt_verify` | 只比对，不点（重做前先看哪几题不对） |
| `xxt_fix` | 只改不一致的题 |

## 用法 C：接进别的智能体

`lib/core.js` 导出的都是普通 async 函数（`status / scan / run / applyAnswers / verify / fix`），
`ps/xxt.ps1` 是纯 PowerShell 引擎，也可以被任何语言起子进程调用：

```powershell
powershell -File ps/xxt.ps1 -Action pass   -From 1 -To 99 -OutJson scan.json
powershell -File ps/xxt.ps1 -Action apply  -Plan plan.json      # plan.json: [{"n":1,"letters":["C"]}]
powershell -File ps/xxt.ps1 -Action verify -Plan plan.json      # 只比对
powershell -File ps/xxt.ps1 -Action fix    -Plan plan.json      # 只改不一致
powershell -File ps/xxt.ps1 -Action probe                       # 输出一行 PROBE {json}
```

---

## 重做 / 纠错：只改错的那几题

**规矩：看到第一题已经有选择，就不要整页重扫。**

- 整页重扫约 75 秒（95 题），慢在 OCR；纠错根本不需要题干文字，只要选项的选中态。
- `verify` 只跳到给定题号读选中态，把 `cur=` 与 `want=` 摆出来，一个选项都不点。
- `fix` 做同一件事，但只点与 `want` 不一致的那几题，已对上的原样跳过，点完逐题回读。
- `run` 会先探一次视野：首题已有选择就直接拒绝整页重填，提示走上面两个命令；确实要重排再加 `force`。
- 前面已经填好、上一轮也校验过的题，不需要再验证一遍。

---

## 题库

放在数据目录（`XXT_HOME` / `DSH_HOME/auto-answer` / `~/.xuexitong-answer`）的 `bank.json`：

```json
{
  "items": [
    { "type": "single", "stem": "下列哪个命令用于查看当前工作目录", "answer": "B" },
    { "type": "multi",  "stem": "以下属于面向对象三大基本特性的有", "answer": "ABD" },
    { "type": "judge",  "stem": "HTTP 协议是无状态协议", "answer": "对" }
  ]
}
```

- `type`：`single` / `multi` / `judge`
- `answer`：字母（`A`、`ABD`），判断题写 `对` / `错`
- 匹配是「归一化 + 二元组 Dice + 编辑距离」取大，能吃掉空格、标点、全半角、少量 OCR 错字
- 题库命中率不高时不必硬凑：把题干贴给智能体，让它判答案，再用 `apply` / `fix`

## 已知边界

- **题干只能靠 OCR**：这个壳把选项暴露给无障碍树，题干没有。字形会错认（「马克思主义」→「马克思主立」），匹配靠模糊兜住。
- **慢**：一屏只能完整看到 3~4 题，95 题约 80 秒。慢在 OCR。
- **只认学习通 Chromium 客户端**：浏览器里的网页版是另一棵树，选择器对不上。
- **改版即失效**：选择器绑在「题目 N. / RadioButton / CheckBox」上，换一版 UI 要改 `ps/xxt.ps1`。
- **不提交、不读批改**：交卷和错题详情都是人的事。

## 开发

```powershell
node test/smoke.mjs                            # 模块加载 + 工具注册 + 匹配桥
$env:XXT_INTEGRATION=1; node test/smoke.mjs    # 多跑一项：真的问一次客户端
```

引擎是 `ps/xxt.ps1` 一个文件，动作：`scan` / `pass` / `sweep` / `apply` / `verify` / `fix` / `probe` / `click` / `goto` / `dump`。
Node 侧只负责起子进程和读写 JSON。

> 改 `ps/xxt.ps1` 时存成 **UTF-8 with BOM**：Windows PowerShell 5.1 读无 BOM 的 UTF-8 会按 GBK 解析，中文全乱、直接语法报错。

## 许可

MIT。按现状提供，不保证答案正确，也不对使用后果负责。
