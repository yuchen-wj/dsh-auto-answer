# quiz-autofill（屏幕答题自动填充）

**对屏幕上「已经打开的答题页面」自动填充答案。**
读题 → 匹配本地题库（或由你/你的智能体给出答案）→ 点选项 → 逐题回读校验。
全程走 Windows UI 自动化：**不注入页面、不挂钩进程、永不点提交**。

> 不是网页插件，也不是爬接口。操作的是你屏幕上那个真实窗口：
> 通过无障碍树读出选项控件、用系统 OCR 认题干文字，然后把答案点上去。

## 它通用到什么程度

| 维度 | 现状 |
|---|---|
| 选窗口 | **按内容选**：枚举所有可见窗口，谁身上的单选/复选框多就是谁（学习通只是加分项）。不再写死进程名、类名、标题 |
| 窗口大小 | **自适应**：所有坐标都用元素矩形与滚动视口算，不假设分辨率；步长 = 当前视口高度 × 0.62 |
| 页面结构 | 先认「题目 N.」这类分组名（学习通就是这么给的）；认不到就**按结构兜底**：一个容器里装 2~12 个单选/复选框 = 一道题，题号按从上到下的出现顺序编 |
| 题干 | 只能 OCR（无障碍树里没有题干文字）。字形会错认，匹配靠模糊兜住 |
| 选项点选 | UIA `SelectionItem.Select()` / `TogglePattern.Toggle()`，等价真人点击，不移动鼠标 |
| 漏题检测 | 扫描时按纵向单向下滚并做覆盖率校验：缺的题逐个跳回去补扫；**连续缺 ≥2 题会报告「步长偏大」并给出建议步长** |
| 提交/交卷 | 黑名单，任何情况下都不点 |
| 宿主 | 核心无宿主依赖；DSH/koishi 系用 cordis 适配层，其它宿主（WorkBuddy、任意 agent、纯终端、CI）直接跑命令行 |

---

## 人的活和程序的活（重要）

程序只做「把答案点上去并回读确认」。以下动作**永远是用户手动做**：

| 动作 | 谁做 | 说明 |
|---|---|---|
| **提交 / 交卷** | 用户 | 提交按钮是黑名单，永不点击 |
| **查看错题详情 / 正确答案** | 用户 | 只有登录用户能看到批改结果，程序不读、不猜；看完把题号+答案交给智能体 |
| 决定改哪几题 | 用户 | 智能体只按你给的题号去改 |
| 打开「重做」 | 用户 **或** 明确调用 `redo` | `redo` 只在你明确让它点的时候才找「重做/再做一次」按钮；默认不自动点 |

---

## 用法 A：命令行（任何宿主 / 终端）

```powershell
node bin/quiz.mjs status                                  # 选中了哪个窗口、多少题、是否已作答
node bin/quiz.mjs scan   --from 1 --to 999 --full          # 整页扫描（只读，约 0.9 秒/题）
node bin/quiz.mjs run    --dry-run                         # 题库预演
node bin/quiz.mjs run                                      # 题库真填
node bin/quiz.mjs apply  --answers '{"1":["C"],"71":["C","D"]}'
node bin/quiz.mjs verify --answers-file wrong.json         # 只比对，不点
node bin/quiz.mjs fix    --answers-file wrong.json         # 只改不一致的
node bin/quiz.mjs redo   --dry-run                         # 先看找没找到「重做」按钮
node bin/quiz.mjs redo                                     # 点它
```

`--answers` 两种写法都收：`{"题号":["A","C"]}` 或 `[{"n":1,"letters":["A"]}]`。

数据目录：`QUIZ_HOME` → 否则 `$DSH_HOME/auto-answer` → 否则 `~/.quiz-autofill`。

## 用法 B：插件（DSH / koishi 系 cordis 宿主）

```powershell
Copy-Item .\quiz-autofill "$env:USERPROFILE\.dsh\plugins\quiz-autofill" -Recurse
# profile 的 dependencies 加： "quiz-autofill": "link:C:/Users/<你>/.dsh/plugins/quiz-autofill"
# profile 的 dsh.profile.bundles 加： "quiz-autofill"
```

| 工具 | 作用 |
|---|---|
| `quiz_status` | 被选中的窗口 / 题数 / 是否已作答 / 题库条数（只读） |
| `quiz_scan` | 整页扫描，返回题干+选项，并报告步长是否偏大（只读，慢） |
| `quiz_run` | 题库自动作答；这页已作答则拒绝重扫（`force:true` 才重排） |
| `quiz_apply` | 按给定答案整题点选 |
| `quiz_verify` | 只比对，不点 |
| `quiz_fix` | 只改不一致的题 |
| `quiz_redo` | 找「重做/再做一次」并点击（可 `dryRun` 只看候选） |

## 用法 C：接进别的智能体

`lib/core.js` 导出普通 async 函数（`status / scan / run / redo / applyAnswers / verify / fix`）；
`ps/xxt.ps1` 是纯 PowerShell 引擎，任何语言都能起子进程调：

```powershell
powershell -File ps/xxt.ps1 -Action pass   -From 1 -To 99 -OutJson scan.json
powershell -File ps/xxt.ps1 -Action apply  -Plan plan.json      # [{"n":1,"letters":["C"]}]
powershell -File ps/xxt.ps1 -Action verify -Plan plan.json
powershell -File ps/xxt.ps1 -Action fix    -Plan plan.json
powershell -File ps/xxt.ps1 -Action probe                       # 一行 PROBE {json}
powershell -File ps/xxt.ps1 -Action redo    [-DryRun]
powershell -File ps/xxt.ps1 -Action tree    -OutJson tree.json   # 页面结构变了时用来核对选择器
```

---

## 重做 / 纠错：只改错的那几题

**规矩：看到第一题已经有选择，就不要整页重扫。**

- 整页重扫约 75 秒（95 题），慢在 OCR；纠错根本不需要题干文字，只要选项的选中态。
- `verify` 只跳到给定题号读选中态，把 `cur=` 与 `want=` 摆出来，一个选项都不点。
- `fix` 只点与 `want` 不一致的那几题，已对上的原样跳过，点完逐题回读。
- `run` 会先探一次视野：首题已有选择就直接拒绝整页重填；确实要重排加 `force`。

流程通常是：你提交 → 你看错题详情 → 你把错题和正确答案告诉我（或贴图）→ `verify` 比对 → `fix` 只改那几题 → 你提交。

## 题库

放在数据目录的 `bank.json`：

```json
{
  "items": [
    { "type": "single", "stem": "下列哪个命令用于查看当前工作目录", "answer": "B" },
    { "type": "multi",  "stem": "以下属于面向对象三大基本特性的有", "answer": "ABD" },
    { "type": "judge",  "stem": "HTTP 协议是无状态协议", "answer": "对" }
  ]
}
```

匹配是「归一化 + 二元组 Dice + 编辑距离」取大，能吃掉空格、标点、全半角、少量 OCR 错字。
题库命中率不高时不必硬凑：把题干贴给智能体判答案，再用 `apply` / `fix`。

## 已知边界

- **题干只能靠 OCR**：字形会错认（「马克思主义」→「马克思主立」），匹配靠模糊兜住。
- **无题号的页面**：题号只能按出现顺序编，`verify/fix/apply` 依赖题号定位，这种页面请一次通读后顺序作答，别中途跳题。
- **不支持纯图像题目**：没有无障碍选项控件的（图片选项、纯 canvas）读不到。
- **改版即失效**：结构兜底只看「容器里有几个单选/复选框」，客户端换渲染方式（选项不再是 Radio/CheckBox）就认不出。
- **不提交、不读批改**：交卷和错题详情都是人的事。

## 安全

它用你的桌面权限、在你面前点控件。误点风险、截图残留、可读到的窗口内容都写在 [SECURITY.md](SECURITY.md) 里，别跳过。

## 执行策略

本工具**不使用** `-ExecutionPolicy Bypass`，系统策略照常生效。前置条件只有一条：`RemoteSigned`（Windows 默认档，本地脚本直接能跑）。

被拦时的正常做法（不动机器级设置）：

```powershell
Get-ExecutionPolicy -List                                   # 先看当前是什么
Set-ExecutionPolicy -Scope CurrentUser RemoteSigned         # 只改当前用户
Unblock-File .\ps\xxt.ps1                                   # 仅当文件是从网上下载的
```

## 开发

```powershell
node test/smoke.mjs                              # 模块加载 + 工具注册 + 核心层 + 匹配桥
$env:QUIZ_INTEGRATION=1; node test/smoke.mjs     # 多跑一项：真的问一次客户端
```

引擎 `ps/xxt.ps1` 一个文件，动作：`scan` / `pass` / `sweep` / `apply` / `verify` / `fix` / `probe` / `redo` / `tree` / `click` / `goto` / `dump`。

> 改 `ps/xxt.ps1` 必须存成 **UTF-8 with BOM**：Windows PowerShell 5.1 读无 BOM 的 UTF-8 会按 GBK 解析，中文全乱、直接语法报错。

## 历史

- 0.1 `dsh-auto-answer`：只支持学习通客户端，窗口/结构写死。
- 0.2 `xuexitong-auto-answer`：拆出与宿主无关的核心层，加命令行。
- 0.3 `quiz-autofill`：窗口按内容选、页面结构兜底、步长自适应并给漏题分析、加 `redo`。

## 许可

MIT。按现状提供，不保证答案正确，也不对使用后果负责。
