# dsh-auto-answer（DSH 答题自动填充插件）

**对屏幕上「已经打开的答题页面」自动填充答案。**
选择题：读题 → 匹配本地题库（或由你/你的智能体给出答案）→ 点选项 → 逐题回读校验。
主观题 / 填空题：OCR 读题 → 你或你的智能体给答案 → 点进答题框逐字输入 → OCR 回读校验。
全程走 Windows UI 自动化：**不注入页面、不挂钩进程、永不点提交**。

> 不是网页插件，也不是爬接口。操作的是你屏幕上那个真实窗口：
> 通过无障碍树读出选项控件、用系统 OCR 认题干文字，然后把答案点上去。

## 左侧栏入口与知识点总结（Web GUI）

装好后左侧栏会出现 **「自应答」** 入口，点开是三个页签：

| 页签 | 作用 |
|---|---|
| 题库 | 按科目和章节分组浏览 `<数据目录>/bank.json` 里的题目（不用逐题搜索），可展开看选项与答案、勾选整组；点 **总结选中** 或 **总结全部** |
| 知识点 | 按科目和章节分组翻阅已保存的知识点。支持搜索、新增、编辑、删除；展开能看到关联题目、联网校核标记和参考来源；可 **导出 Markdown / Word** |
| 作答 | 先点 **扫描当前页**：自动判断本页是选择题、主观题还是混合页，再决定走题库匹配还是 OCR 读题。选择题可用 **查看状态 / 预演 / 开始填充**；主观题可用 **读题 / 让模型作答 / 填入答案**。执行前会弹出确认，执行中会显示「请不要移动鼠标、不要切换窗口」和进度；扫描提示学习通窗口选项为 0 时，可点 **用无障碍 Edge 打开** |

知识点用 DSH 自己的模型总结（`ctx.llm`，默认走当前模型），带上「科目」和「章节/专题」两层归类，写回同一个 `bank.json` 的 `knowledge` 字段，和题目一起管理、一起备份；没有改动题目匹配逻辑。模型总结时按 15 题一批处理，同标题会合并更新。

默认会再走一遍联网校核（`ctx.web.search`）：把每条知识点的检索资料交给模型修正、补充，只保留实际检索到的来源链接；没有联网服务时自动跳过并用题目总结的结果。面板里可以勾掉 **联网校核** 开关来加快速度，也可以给 `quiz_knowledge_generate` 传 `webSearch:false`。

导出功能会在浏览器里下载文件：`知识点总结-日期.md` 和 `知识点总结-日期.docx`（Word 文档由插件内置的最小 ZIP 写入器生成，不依赖第三方包）。

「扫描当前页」会先读当前答题窗口的无障碍树，判断有没有选项控件、有没有论述/简答/填空题型或富文本编辑器：选择题走题库匹配，主观题走 OCR 读题，两者都有就两边都做。论述/简答/填空题本来就没有单选项控件，所以不会再被误判为“不是答题页”；OCR 读到的题目会出现在上方，下面的「主观题 / 填空题」区可以读题、让模型作答，再点填入答案。真正的选择题页如果仍提示窗口「选项 0」，再点「用无障碍 Edge 打开」（会关闭当前 Edge、带 `--force-renderer-accessibility` 恢复上次会话），在 Edge 里打开学习通答题页再扫描。扫描按当前页纵向滚动读取，不会自动点「下一题」；一题一页的页面需要手动切题。

扫描/填充/读题结束后会自动把原来的 DSH 窗口切回前台，并在面板里弹完成提示。预演只是扫描并匹配题库、不点任何选项；查看状态是只读检查当前页是否已作答、视野内有多少题、题库有多少条，主观题页会直接提示改用扫描读题。

浏览器页面读不到可控制的无障碍控件时，「扫描当前页」和「开始填充」会自动切到截图模式：不靠选项控件，改用整窗截图 + OCR，返回每行文字和窗口内坐标。面板下方的「截图模式」区可以重新截图读题、填 x/y 点一次（点之前会确认，且不会提交）；OCR 文本也可以交给模型判断该点哪里。

数据目录解析顺序不变：`QUIZ_HOME` → `$DSH_HOME/auto-answer` → `~/.quiz-autofill`。
面板接口在 `/api/auto-answer/*`，没有 Web 宿主的环境（纯命令行、MCP）不会注册这些接口，原有用法不受影响。

对应工具：`quiz_knowledge_list`（翻阅）、`quiz_knowledge_generate`（总结并保存，不传 ids 就是全部题目；支持 `webSearch`、`webLimit`、`replace`、`hint`）。

还没做完、需要等真实页面素材再验证的功能（多空填空题、自动翻页、混合页一键作答等）记在 [docs/ROADMAP.md](docs/ROADMAP.md)。

## 它通用到什么程度

| 维度 | 现状 |
|---|---|
| 选窗口 | **按内容选**：枚举所有可见窗口，谁身上的单选/复选框多就是谁（学习通只是加分项）。不再写死进程名、类名、标题 |
| 窗口大小 | **自适应**：所有坐标都用元素矩形与滚动视口算，不假设分辨率；步长 = 当前视口高度 × 0.62 |
| 页面结构 | 先认「题目 N.」这类分组名（学习通就是这么给的）；认不到就**按结构兜底**：一个容器里装 2~12 个单选/复选框 = 一道题，题号按从上到下的出现顺序编 |
| 题干 | 只能 OCR（无障碍树里没有题干文字）。字形会错认，匹配靠模糊兜住 |
| 选项点选 | UIA `SelectionItem.Select()` / `TogglePattern.Toggle()`，等价真人点击，不移动鼠标 |
| 漏题检测 | 扫描时按纵向单向下滚并做覆盖率校验：缺的题逐个跳回去补扫；**连续缺 ≥2 题会报告「步长偏大」并给出建议步长** |
| 主观题 / 填空题 | 文本模式：OCR 读题 + 点进答题框逐字输入（不用剪贴板），支持多个填空框，填后 OCR 回读 |
| 提交/交卷 | 黑名单，任何情况下都不点 |
| 宿主 | 见下面的「支持矩阵」——这是 DSH 插件，官方支持 DSH / koishi 系 |

## 支持矩阵

| 形态 | 支持程度 | 怎么用 |
|---|---|---|
| cordis 插件（`quiz_*` 工具） | **官方支持**：DSH / koishi 系（`apply(ctx)` + `ctx.tools.register` 契约） | 见「用法 B」 |
| 引擎 + 核心库 + 命令行 | 官方支持，随便哪个终端 | `node bin/quiz.mjs <命令>` |
| MCP 连接器（13 个工具，`mcp/server.mjs`） | 可选，DSH 也能认；不作为对外适配承诺 | 见「用法 C」 |

说明：

- 项目定位是 **DSH 插件**。`lib/index.js` 用的是 cordis 契约，别的主力宿主（WorkBuddy 之类）
  根本不加载插件里的 JS，所以不在这方面做适配。
- 引擎（`ps/xxt.ps1`）和核心层（`lib/core.js`）本身与宿主无关，命令行随时可用；
  这也是排障和批处理时的兜底。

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
node bin/quiz.mjs windows                                 # 诊断：每个窗口暴露了多少元素/文档/选项
node bin/quiz.mjs scan   --from 1 --to 999 --full          # 整页扫描（只读，约 0.9 秒/题）
node bin/quiz.mjs run    --dry-run                         # 题库预演
node bin/quiz.mjs run                                      # 题库真填
node bin/quiz.mjs apply  --answers '{"1":["C"],"71":["C","D"]}'
node bin/quiz.mjs verify --answers-file wrong.json         # 只比对，不点
node bin/quiz.mjs fix    --answers-file wrong.json         # 只改不一致的
node bin/quiz.mjs redo   --dry-run                         # 先看找没找到「重做」按钮
node bin/quiz.mjs redo                                     # 点它
node bin/quiz.mjs text-read                                # 主观题/填空题：OCR 读题
node bin/quiz.mjs text-fill --text "答案文字"              # 填进作答框（自动定位编辑器）
node bin/quiz.mjs text-fill --text-file answer.txt         # 长文本从文件读
```

`--answers` 两种写法都收：`{"题号":["A","C"]}` 或 `[{"n":1,"letters":["A"]}]`。

数据目录：`QUIZ_HOME` → 否则 `$DSH_HOME/auto-answer` → 否则 `~/.quiz-autofill`。

**产物位置**：`-OutJson` / `-Shot` 这类相对路径一律落在数据目录的 `work/` 下，不跟你的当前目录走；
输出里会打印解析后的绝对路径。想放到别处就直接给绝对路径。

**扫描摘要**：`scan --full` 是一行一题的紧凑表（题干 70 字、每个选项 24 字），够用来判答案；
要逐字核对就读数据目录的 `work/scan.json`，那里是完整原文。

**别把题目传上去**：题干、选项、题库、截图全部落在数据目录（仓库外），提交前跑
`npm run leak` 自查——被跟踪文件里出现产物、本机路径、密钥或真实题目痕迹都会直接报错。
细节见 [SECURITY.md](SECURITY.md)「数据落在哪」。

## 用法 B：插件（DSH / koishi 系 cordis 宿主）

> 这是本项目的主用法。其它宿主的插件体系（WorkBuddy 那类）不加载 cordis 插件，故不适用。

```powershell
cd <仓库目录>
.\install.ps1            # 复制到 ~/.dsh/plugins/dsh-auto-answer + 接线 profile + 跑 smoke
.\install.ps1 -DryRun    # 只想看会改什么
```

脚本做三件事：复制文件（跳过 `.git` / `node_modules` / 产物）、往 profile 的
`dependencies` 和 `dsh.profile.bundles` 里接线（认得旧名 `quiz-autofill`，会就地改名而不是挂两份）、
跑一遍 `test/smoke.mjs`。装完**重启 DSH** 生效。

**不要装在会话工作区里。** 工作区可能被沙箱接管过 ACL，PowerShell 会把它判成「远端」，
`RemoteSigned` 也拦：`未对文件进行数字签名 / 无法在当前系统上运行该脚本`。
装到 `~/.dsh/plugins/` 下没这个问题——`install.ps1` 默认就装那儿。

**升级/重装直接再跑一次 `install.ps1` 就行**，它会先清掉旧目录再复制、再接线。
不需要先 `plugin_manager remove_bundle` —— 那个动作同样要一次 danger-full-access 审批，白多一轮。

**从网址更新**：用 `update.ps1`，它会先对 SHA256 再装（哈希值来自仓库里的 `checksums.txt`）：

```powershell
.\update.ps1 -Version 0.5.4 -DryRun     # 先看会下什么
.\update.ps1 -Version 0.5.4             # 下载 → 校验 → 解压 → 跑 install.ps1
# 直连 GitHub 不通时，换镜像，校验逻辑不变：
.\update.ps1 -Version 0.5.4 -BaseUrl https://ghproxy.net/https://github.com/yuchen-wj/dsh-auto-answer/archive/refs/tags
```

没在 `checksums.txt` 里登记过的版本会被**拒绝**（除非显式 `-AllowUnverified`）。
这是唯一能安全做到「一条命令从网址更新」的形态——不建议 `iex (iwr ...)`，那等于把执行权交给那个 URL。

**数据不长期保存，但别按步删**：这是实时工具，读的是你此刻的屏幕；可「扫描 → 看错题 → 只改错的那几题」
要跨好几次调用，中途把 `scan.json` / `plan.json` 删了，后面的 `fix` 就没有依据了。所以按**时间**清：

| 对象 | 保留时长 | 说明 |
|---|---|---|
| `scan.json` / `plan.json` | **24 小时** | 同一件事的中间结果，跨步骤要用；超时才清 |
| `tree*.json` / `text.json` / `redo.txt` / `_match_*.json` | 24 小时 | 同上 |
| `shots/*.png`（截图） | **2 小时** | 含画面，最敏感，短保留 |
| `progress.txt` / `redo.txt` | 2 小时 | 运行时流水，事后无用 |
| `bank.json` | **永久** | 题库，从不自动删 |

- 想改保留时长：`-TtlHours 48`（截图固定不超过它和 2 小时的较小值）
- 想立刻清空：`node bin/quiz.mjs clean`（题库保留）
- 想完全关掉自动清理：`-Keep`

| 工具 | 作用 |
|---|---|
| `quiz_status` | 被选中的窗口 / 题数 / 是否已作答 / 题库条数（只读） |
| `quiz_windows` | 诊断：每个可见窗口暴露了多少元素 / Document / 选项（只读，不动页面） |
| `quiz_scan` | 整页扫描，返回题干+选项，并报告步长是否偏大（只读，慢） |
| `quiz_run` | 题库自动作答；这页已作答则拒绝重扫（`force:true` 才重排） |
| `quiz_apply` | 按给定答案整题点选（一次传全部题号，别分批） |
| `quiz_verify` | 只比对，不点 |
| `quiz_fix` | 只改不一致的题 |
| `quiz_redo` | 找「重做/再做一次」并点击（可 `dryRun` 只看候选） |
| `quiz_text_read` | 主观题/填空题：截学习通/浏览器窗口 OCR 读题，返回每行文字 + 窗口相对坐标（只读） |
| `quiz_text_fill` | 主观题/填空题：把文字逐字输入作答框/填空框，可一次填多个空；只填不提交 |

**扫描慢的时候看哪**：整页扫描不往 stdout 打中间输出，但每滚一屏都会往数据目录的
`work\progress.txt` 追加一行（`round=7 pct=42 已收=18 最大题号=18 用时=31s`）。
工具看起来像卡住时先读这个文件——有新的行就是还在动，最后一行停住不动才是真卡。

## 用法 C：MCP 连接器（可选）

`mcp/server.mjs` 是零依赖的 stdio MCP 服务，工具和上面那张表一一对应。
DSH 自己也认 MCP，所以想用统一入口时挂这个；不做对外宿主适配承诺。

在全局 `mcp.json`（agent 目录，通常是 `~/.dsh/mcp.json`）里加一段，路径换成你的实际位置：

```json
{
  "mcpServers": {
    "dsh-auto-answer": {
      "type": "stdio",
      "command": "node",
      "args": ["C:/Users/<你>/.dsh/plugins/dsh-auto-answer/mcp/server.mjs"]
    }
  }
}
```

手动验证连接是否正常（不经过宿主）：

```powershell
'{"jsonrpc":"2.0","id":1,"method":"initialize","params":{"protocolVersion":"2024-11-05","capabilities":{}}}' |
  node mcp/server.mjs
```

## 用法 D：接进别的智能体（自己写集成）

`lib/core.js` 导出普通 async 函数（`status / windows / scan / run / redo / applyAnswers / verify / fix / readText / fillText`）；
`ps/xxt.ps1` 是纯 PowerShell 引擎，任何语言都能起子进程调：

```powershell
powershell -File ps/xxt.ps1 -Action pass   -From 1 -To 99 -OutJson scan.json
powershell -File ps/xxt.ps1 -Action apply  -Plan plan.json      # [{"n":1,"letters":["C"]}]
powershell -File ps/xxt.ps1 -Action verify -Plan plan.json
powershell -File ps/xxt.ps1 -Action fix    -Plan plan.json
powershell -File ps/xxt.ps1 -Action probe                       # 一行 PROBE {json}
powershell -File ps/xxt.ps1 -Action redo    [-DryRun]
powershell -File ps/xxt.ps1 -Action tree    -OutJson tree.json   # 页面结构变了时用来核对选择器
powershell -File ps/xxt.ps1 -Action windows                      # 诊断：窗口都暴露了什么
powershell -File ps/xxt.ps1 -Action subjread -OutJson subj.json  # 主观题/填空题：OCR 读题
powershell -File ps/xxt.ps1 -Action subjfill -Plan subjplan.json # 填文本；plan: {fields:[{text,x?,y?}]}
```

> 宿主如果再套一层命令白名单（有的智能体会拦 `Add-Type`，而本引擎和 UIA 都要用它），
> 就别在宿主里现场写 C# 探测窗口——直接用上面这些动作，引擎是独立子进程，不受那层限制。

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
- **路径坑（实测）**：脚本放错地方，`RemoteSigned` 也救不了。在被沙箱接管过的工作区目录下，
  `powershell -File ps/xxt.ps1` 会报「未对文件进行数字签名 / 无法在当前系统上运行该脚本」，
  即使 `Get-ExecutionPolicy` 显示 `RemoteSigned`、文件也没有 Zone.Identifier。
  同样内容的脚本放在普通本地目录或 `C:\Users\<你>\` 下就正常。
  这类目录带沙箱写过的 ACL（多出 `Everyone`、一个 capability SID、`TakeOwnership`），
  与「执行策略判定为远端」相关。**要稳定运行就把整个仓库放到用户目录下**，不要放在被沙箱接管的工作区里。

## Chromium 系的坑（Edge / Chrome / 新版学习通）

Chromium 系应用的**渲染器无障碍树默认是关的**。这时候 UIA 只看得到浏览器外壳——
标题栏按钮、工具栏、标签页，几十个元素，没有 `Document`，更没有 `RadioButton` / `CheckBox`。
本工具靠「数选项控件」选窗口，于是一个都数不到，直接报「没找到像答题页的窗口」。

这**不是**「窗口没在前台」，把窗口拉到前台也不会变。遇到时的判断顺序：

```powershell
node bin/quiz.mjs windows
```

输出里那几列就是答案：`元素 / 文档 / 选项` 全是 0、并且类名是 `Chrome_WidgetWin_1`、
`RootView`、`ClientView` 的，就是外壳没带网页层。工具这时会点名告警，不会闷着报「没找到」。

三条出路：

1. **带参数重启浏览器**，让渲染器把无障碍树暴露出来：
   ```powershell
   & "$env:ProgramFiles(x86)\Microsoft\Edge\Application\msedge.exe" --force-renderer-accessibility
   ```
   代价是要先完全退出原来的浏览器，页内未提交的作答状态可能丢。
2. **换回原生控件页面**（旧版学习通客户端、WinForms/原生控件窗口），选项是真的 `RadioButton`/`CheckBox`。
3. **走图像模式**（已内置，见下一节）：不依赖无障碍树，截图 OCR 看题，按坐标点选。

> 实测：Edge 对这个启动参数不认（Chrome 认），所以浏览器里答题基本只能走图像模式。

## 图像模式（网页层不给 UIA 时用）

原理：截目标窗口 → Windows OCR 出每行文本和坐标 → 你（人或模型）判题 → 按坐标点选项。
**完全不碰无障碍树**，所以任何浏览器、任何网页都能用；代价是慢一点、且依赖排版规整。

```powershell
node bin/quiz.mjs shot                       # 截当前浏览器窗口，输出每行文本 + 窗口相对坐标
node bin/quiz.mjs click --x 158 --y 437      # 按窗口相对坐标点一下（先抢前台，抢不到就拒绝点）
node bin/quiz.mjs click --x 158 --y 437 --dry-run   # 只看要点哪儿
```

对应的宿主动具：`quiz_shot` / `quiz_click`（DSH、MCP 都有）。

安全设计：

- 坐标必须是**窗口相对**，落点超出目标窗口直接拒绝；
- 点击前用 `ShowWindow` + Alt 解锁 + `SetForegroundWindow` 抢前台，抢不到就报错而不是乱点
  （不加这一步时，点击会落到挡在前面的窗口上，表现就是「点了没反应」）；
- `--dry-run` 只打印不点；
- 截图默认不落盘。

实战流程（智慧树判断题 5 题，Edge 里跑通）：

1. `shot` 读题目文本 → 2. 判答案 → 3. `click` 点选项 → 4. 点「下一题」→ 5. 重复。
   答题进度 20% → 40% → 60% → 80% 一路推进，最后一张截图确认第 5 题也勾上了。

局限：OCR 常常只认到题干、认不到浅灰小字选项，选项坐标要靠截图排版推算；
换一套排版就得重新量一次（同一页内布局固定时可以复用）。

## 主观题 / 填空题（文本模式）

主观题、论述题、填空题没有单选/复选框，前面的扫描和点选都用不上，所以另走一条路：**OCR 读题 + 逐字输入**。

流程：

1. 调 `quiz_text_read`（或 `quiz_shot`）读题：截当前学习通/浏览器答题窗口，返回每行文字 + 窗口相对坐标。
2. 你（或智能体）自己写答案。
3. 调 `quiz_text_fill` 传入 `text`：引擎会先把窗口抢到前台，点进答题框，`Ctrl+A` 清空，然后用 Unicode 按键逐字输入。
4. 引擎填完再截一次屏做 OCR，工具返回「回读命中 x/y 段」的校验结果。

要点：

- **不传 x/y 也能填**：引擎会从上次读题的 OCR 结果里找富文本工具栏（「段落 / 字体 / 字号 / 16px」），点它下方作为编辑器落点；普通填空框没有工具栏时，请传 x、y（窗口相对坐标，点在输入框里）。
- **多个填空框**：用 `fields: [{ text, x?, y? }, ...]` 一次传进来；每个框都能单独给坐标。
- **不用剪贴板**：学习通的富文本编辑器对 Ctrl+V 不认（实测），所以用 `SendInput` 的 Unicode 模式逐字键入，不占剪贴板、不依赖输入法。
- **清空再填**：默认 `clear: true`，先全选删除再输入；不想清空当前框里的内容就传 `clear: false`。
- **只填不提交**：不点「提交 / 交卷」，也不点「暂时保存」。
- **回读校验是粗筛**：Windows OCR 对长段落偶有错字，命中比例低时会明确提示「建议看一眼屏幕」，别把它当 100% 保证。
- 自动定位依赖上一次 `subj.json`，所以先读题再填；直接填且不给 x/y 会报错。

```powershell
node bin/quiz.mjs text-read
node bin/quiz.mjs text-fill --text "这里填答案正文"
# 多个空：fields 走 core/MCP 的 quiz_text_fill，或直接写 subjplan.json 给引擎
```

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
node test/smoke.mjs                              # 模块加载 + 工具注册 + 核心层 + 匹配桥 + MCP 清单
node test/leak-check.mjs                         # 提交前自查：产物/本机路径/密钥/真实题目
$env:QUIZ_INTEGRATION=1; node test/smoke.mjs     # 多跑一项：真的问一次客户端
```

引擎 `ps/xxt.ps1` 一个文件，动作：`scan` / `pass` / `sweep` / `apply` / `verify` / `fix` / `probe` / `redo` / `tree` / `windows` / `click` / `goto` / `dump` / `subjread` / `subjfill`。

> 改 `ps/xxt.ps1` 必须存成 **UTF-8 with BOM**：Windows PowerShell 5.1 读无 BOM 的 UTF-8 会按 GBK 解析，中文全乱、直接语法报错。

## 历史

- 0.1 `dsh-auto-answer`：只支持学习通客户端，窗口/结构写死。
- 0.2 `xuexitong-auto-answer`：拆出与宿主无关的核心层，加命令行。
- 0.3 `quiz-autofill`：窗口按内容选、页面结构兜底、步长自适应并给漏题分析、加 `redo`。
- 0.3.1：产物路径不再跟调用方 cwd 走；`Await` 显式判超时（原来会无限期阻塞）；
  加 `windows` 诊断；Chromium 外壳会被点名而不是伪装成「没找到窗口」；
  查窗口查两遍并尝试渲染器子窗口。
- 0.4.0：加 `mcp/`（零依赖 stdio MCP 服务，9 个工具）与 WorkBuddy 插件包
  （`.codebuddy-plugin/plugin.json` + `mcp.json` + `skills/`）；
  子进程输出按 utf8→gbk 兜底解码，执行策略那类错误不再变乱码。
- 0.5.0：改回 `dsh-auto-answer`，定位收敛为 **DSH 插件**；
  删掉 WorkBuddy 打包（`.codebuddy-plugin/`、`skills/`、`mcp.json`、`ai.workbuddy/`），
  只在 DSH / cordis 系 + 命令行上做维护。`mcp/` 留作可选的统一入口。
- 0.5.1：修 0.5.0 的回归——`ps/xxt.ps1` 被一次并行提交覆盖回旧版，
  和 `lib/engine.js` 的绝对路径拼成了非法路径，导致整页扫描每题 OCR 都抛异常、
  死磕到 1200 秒超时（换台机器实测到过）。这次：引擎恢复 `Resolve-Out` 统一解析产物路径，
  `engine.js` 不再擅自补绝对路径；补 OCR 连续失败熔断；扫描写 `work/progress.txt` 心跳；
  新增 `install.ps1` 一键装到 `~/.dsh/plugins` 并接线 profile。
- 0.5.2：扫描摘要改成一题一行的紧凑表（题干 70 字、选项各 24 字），一次就能读完，
  完整原文仍在 `work\scan.json`；题干裁剪上下各留 4px，识别结果太短或以「（」结尾时
  放大到 3 倍重认一次；`install.ps1` 支持覆盖升级（先清旧目录），不用再 `remove_bundle`。
- 0.5.3：隐私加固。`Resolve-Out` 发现产物要写进代码仓库时会告警；`.gitignore` 补全
  `tree*.json` / `text.json` / `progress.txt` / `redo.txt` / `*.jsonl` 等产物；
  新增 `test/leak-check.mjs`（`npm run leak`）：被跟踪文件里出现产物、本机路径、密钥
  或真实题目痕迹就报错，工作区里散落的产物只提醒（防 `git add -f`）。
- 0.5.4：新增 `update.ps1`（下载 → 比对 SHA256 → 解压 → 安装，未登记版本拒绝）与 `checksums.txt`。
  （该版的「每次开跑前清临时产物」在 0.5.5 被纠正。）
- 0.5.5：把清理改成**按时间清**——`scan.json` / `plan.json` 等中间结果留 24 小时，
  截图和流水留 2 小时，`bank.json` 永不删；参数 `-TtlHours N` 可调。
  按步清理会让「扫描 → 看完错题 → 只改错题」这条链断掉，`fix` 失去依据。
- 0.6.0：新增**主观题 / 填空题文本模式**：`quiz_text_read` / `quiz_text_fill`（引擎动作
  `subjread` / `subjfill`）。OCR 读题 → 点进答题框 → 全选清空 → Unicode 逐字输入 → OCR 回读；
  支持 `fields` 一次填多个空、显式坐标或按工具栏自动定位。不点提交和暂存。
  新增工具需要**重启 DSH** 才会出现在工具列表里。
- 0.7.0：DSH 左侧栏「自应答」入口（`sidebar.panellist` + `main` 面板）；题库按科目/章节分组，
  知识点自动归类、联网校核、参考来源、Markdown / Word 导出；面板接口 `/api/auto-answer/*`。
- 0.8.0：作答页统一扫描：先读无障碍树判断选择题/主观题/混合页；主观题支持 OCR 读题、
  模型生成答案、填入答案；新增「用无障碍 Edge 打开」、执行前确认、执行中进度和完成后切回 DSH。
- 0.8.2：扫描完成后自动切回原窗口；查看状态/预演增加说明和提示；一题一页的学习通窗口降低
  选项门槛；需要真实页面素材才能验证的多空填空和自动翻页记入 `docs/ROADMAP.md`。
- 0.8.3：浏览器无障碍树读不到可控制的选项时，「扫描当前页 / 开始填充」自动切到**截图模式**：
  整窗截图 + OCR 返回文本与窗口内坐标；面板新增「截图模式」区（截图读题、按 x/y 点一次），
  点击前必须确认、不提交；OCR 失败会明确回报。

## 许可

MIT。按现状提供，不保证答案正确，也不对使用后果负责。
