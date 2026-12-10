# dsh-auto-answer

**让 DSH 直接对「已经打开的学习通 Windows 客户端」里的题目作答。**
读题 → 匹配本地题库 → 点选项/填空 → 逐题回读校验，全程走 Windows UI 自动化，**不注入页面、不挂钩进程、永不点交卷**。

> 不是网页插件，也不是爬接口。它操作的是你屏幕上那个真实的学习通客户端窗口：
> DSH 通过无障碍树读出题干与选项、用系统 OCR 认题干文字，然后把答案点上去。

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

## 前置条件

- Windows 10 / 11，装有简体中文 OCR 语言包（系统设置 → 语言 → 中文（简体）的手写/OCR 组件）
- **学习通客户端已登录，并停在答题页**（作业 / 章节测验 / 考试都行）
- DSH（DeepSeek Harness）桌面版

## 安装

```powershell
# 1. 放到插件目录
Copy-Item .\dsh-auto-answer "$env:USERPROFILE\.dsh\plugins\dsh-auto-answer" -Recurse

# 2. 在 profile 里登记：~/.dsh/profiles/desktop/package.json
#    dependencies 加一行：
#      "dsh-auto-answer": "link:C:/Users/<你>/.dsh/plugins/dsh-auto-answer",
#    dsh.profile.bundles 数组里加一项：
#      "dsh-auto-answer",

# 3. 建链接，让 profile 能按包名解析到它
New-Item -ItemType Junction `
  -Path "$env:USERPROFILE\.dsh\profiles\desktop\node_modules\dsh-auto-answer" `
  -Target "$env:USERPROFILE\.dsh\plugins\dsh-auto-answer"

# 4. 重启 DSH
```

重启后对话里多出六个工具：`xxt_status` / `xxt_scan` / `xxt_run` / `xxt_apply` / `xxt_verify` / `xxt_fix`。

## 用

```
xxt_status                     看一眼：窗口在不在、这页多少题、这页作答过没有、题库多少条
xxt_scan   { "full": true }    只读扫描，把每道题的题干和选项列出来
xxt_apply  { "answers": [ {"n": 3, "letters": ["C"]} ] }   自己给答案（整题重填）
xxt_verify { "answers": [ {"n": 62, "letters": ["A","B","C","D"]} ] }  只比对，不点
xxt_fix    { "answers": [ {"n": 62, "letters": ["A","B","C","D"]} ] }  只改不一致的题
xxt_run    { "dryRun": true }  题库自动作答（先预演，不点）
xxt_run                        {}  真点
```

`xxt_run` 默认阈值 0.86：低于阈值不会瞎点，记为「疑似」留给你。

## 重做 / 纠错：只改错的那几题

**规矩：看到第一题已经有选择，就不要整页重扫。**

- 整页重扫一次约 75 秒（95 题），慢在 OCR；而纠错根本不需要题干文字，只要选项的选中态。
- `xxt_verify` 只跳到给定题号读选中态，把 `cur=` 与 `want=` 摆出来，一个选项都不点。
- `xxt_fix` 做同一件事，但只点与 `want` 不一致的那几题，已对上的原样跳过，点完逐题回读。
- `xxt_run` 会先探一次视野：首题已有选择就直接拒绝整页重填，让你走上面两个工具；确实要从头重排再加 `force: true`。
- 前面已经填好、上一轮也校验过的题，不需要再验证一遍。

## 题库

放在 `<DSH_HOME>/auto-answer/bank.json`：

```json
{
  "items": [
    { "type": "single", "stem": "下列哪个命令用于查看当前工作目录", "answer": "B" },
    { "type": "multi",  "stem": "以下属于面向对象三大基本特性的有", "answer": "ABD" },
    { "type": "judge",  "stem": "HTTP 协议是无状态协议", "answer": "对" },
    { "type": "fill",   "stem": "TCP 建立连接需要__次握手", "answer": "3" }
  ]
}
```

- `type`：`single` / `multi` / `judge` / `fill`
- `answer`：字母（`A`、`ABD`），判断题写 `对` / `错`
- 匹配是"归一化 + 二元组 Dice + 编辑距离"取大，能吃掉空格、标点、全半角、少量 OCR 错字

## 已知边界

- **题干只能靠 OCR**：这个壳把选项暴露给了无障碍树，题干没有。所以题干里会有字形错认（「马克思主义」可能读成「马克思主立义」），匹配靠模糊兜住。
- **慢**：一屏只能完整看到 3~4 题，全页 95 题约 80 秒。慢在 OCR，不在别处。
- **字体加密页不支持**：题干如果是私有字体渲染的乱码，会直接跳过不猜。
- **改版即失效**：选择器绑在"题目 N. / RadioButton / CheckBox"这些结构上，学习通换一版 UI 就得改 `ps/xxt.ps1`。
- **不提交**：交卷按钮在代码里是黑名单，永远不点。最后一步你自己来。

## 开发

```powershell
node test/smoke.mjs            # 14 项：模块加载、四个工具注册、匹配桥
$env:XXT_INTEGRATION=1; node test/smoke.mjs   # 多跑一项：真的问一次客户端
```

引擎是 `ps/xxt.ps1` 一个文件：`scan` / `pass` / `sweep` / `apply` / `verify` / `fix` / `probe` / `click` / `goto` / `dump` / `answer`。Node 侧只负责起子进程和读写 JSON。

- `probe`：只看当前视野，数有几题已有选择，输出一行 `PROBE {json}`，用来判断"这页作答过没有"。
- `verify` / `fix`：按 plan 逐题跳过去读选中态；`fix` 只点不一致的那几项。两者都不 OCR 题干。

> 改 `ps/xxt.ps1` 时记得存成 **UTF-8 with BOM**：Windows PowerShell 5.1 读无 BOM 的 UTF-8 会按 GBK 解析，中文全乱、直接语法报错。

## 许可

MIT。按现状提供，不保证题库答案正确，也不对使用后果负责。
