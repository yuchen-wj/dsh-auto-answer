param(
  [ValidateSet('scan', 'click', 'goto', 'answer', 'dump', 'sweep', 'pass', 'apply', 'verify', 'fix', 'probe', 'tree', 'windows', 'redo', 'clean', 'ocr', 'ocrpass', 'clickat', 'clicks', 'subjread', 'subjfill')]
  [string]$Action = 'scan',
  [int]$Hwnd = 0,
  [int]$N = 0,
  [int]$X = 0,
  [int]$Y = 0,
  [int]$From = 1,
  [int]$To = 95,
  [string]$Letters = '',
  [string]$Bank = 'extension\data\sample-bank.json',
  [string]$Plan = '',
  [switch]$DryRun,
  [switch]$AllowAnyWindow,
  [switch]$KeepShot,
  [switch]$Keep,
  [int]$TtlHours = 24,
  [string]$OutJson = 'shots\scan.json',
  [string]$Shot = 'shots\xxt-live.png'
)

# ---------------- 路径 ----------------
# 相对路径一律挂在「数据目录」下，不跟调用方 cwd 走。
# 调用方（engine.js / 各种宿主）传相对名时，产物落在 work/ 下；传绝对路径就原样用。
# 规则和 lib/store.js 一致：QUIZ_HOME > $DSH_HOME/auto-answer > ~/.quiz-autofill
$script:OutRoot = $null
function Get-OutRoot {
    if ($script:OutRoot) { return $script:OutRoot }
    if ($env:QUIZ_HOME -and $env:QUIZ_HOME.Trim()) { $root = $env:QUIZ_HOME.Trim() }
    elseif ($env:DSH_HOME -and $env:DSH_HOME.Trim()) { $root = Join-Path $env:DSH_HOME.Trim() 'auto-answer' }
    else {
        $home = if ($env:USERPROFILE) { $env:USERPROFILE } else { $HOME }
        $root = Join-Path $home '.quiz-autofill'
    }
    $work = Join-Path $root 'work'
    if (-not (Test-Path -LiteralPath $work)) { New-Item -ItemType Directory -Force -Path $work | Out-Null }
    $script:OutRoot = $work
    return $work
}

# 相对 -> 数据目录下的绝对路径；绝对路径原样返回（调用方可能已经补好了）
function Resolve-Out([string]$p) {
    if ([string]::IsNullOrWhiteSpace($p)) { $p = 'out.json' }
    if (-not [System.IO.Path]::IsPathRooted($p)) { $p = Join-Path (Get-OutRoot) $p }
    $dir = Split-Path -Parent $p
    if ($dir -and -not (Test-Path -LiteralPath $dir)) { New-Item -ItemType Directory -Force -Path $dir | Out-Null }
    # 产物可能含题干原文、窗口标题、甚至截图——写进代码仓库就有被提交上去的风险
    $repoRoot = Split-Path -Parent $PSScriptRoot
    if ($p.ToLower().StartsWith($repoRoot.ToLower() + '\')) {
        Write-Warning ("产物落在代码仓库里了：$p —— 别提交它（仓库可能被推上去）。默认应写在数据目录 " + (Get-OutRoot))
    }
    return $p
}

# 仓库内的相对路径（题库样例、辅助脚本）按脚本位置算，不按 cwd
function Resolve-Repo([string]$p) {
    if ([string]::IsNullOrWhiteSpace($p)) { return '' }
    if ([System.IO.Path]::IsPathRooted($p)) { return $p }
    return (Join-Path (Split-Path -Parent $PSScriptRoot) $p)
}

# 过期的临时产物才清。**不能每跑一步就清**：扫描 → 看错题 → 只改错的那几题
# 这条链要跨好几次调用，中间把 scan.json / plan.json 删了，后面的 fix 就没有依据了。
# 所以按时间清：默认 24 小时（截图和进度这类含画面/流水的东西只留 2 小时）。
function Clear-StaleArtifacts {
    if ($Keep) { return }
    $root = Get-OutRoot
    $now = Get-Date
    $shotTtl = [Math]::Min($TtlHours, 2)
    $rules = @(
        @{ Pat = 'shots\*.png'; Hours = $shotTtl },
        @{ Pat = 'progress.txt'; Hours = $shotTtl },
        @{ Pat = 'redo.txt'; Hours = $shotTtl },
        @{ Pat = 'text.json'; Hours = $TtlHours },
        @{ Pat = 'tree*.json'; Hours = $TtlHours },
        @{ Pat = 'scan.json'; Hours = $TtlHours },
        @{ Pat = 'plan.json'; Hours = $TtlHours },
        @{ Pat = 'subj.json'; Hours = $TtlHours },
        @{ Pat = 'subjplan.json'; Hours = $TtlHours },
        @{ Pat = 'subjfill.json'; Hours = $TtlHours },
        @{ Pat = '_match_*.json'; Hours = $TtlHours }
    )
    foreach ($rule in $rules) {
        Get-ChildItem (Join-Path $root $rule.Pat) -File -ErrorAction SilentlyContinue |
            Where-Object { ($now - $_.LastWriteTime).TotalHours -gt $rule.Hours } |
            Remove-Item -Force -ErrorAction SilentlyContinue
    }
}

# 彻底清空数据目录里的产物（题库 bank.json 保留）
function Clear-AllArtifacts {
    $root = Get-OutRoot
    $n = 0
    foreach ($item in (Get-ChildItem $root -Recurse -File -ErrorAction SilentlyContinue)) {
        if ($item.Name -eq 'bank.json') { continue }
        Remove-Item $item.FullName -Force -ErrorAction SilentlyContinue
        if (-not (Test-Path $item.FullName)) { $n++ }
    }
    Write-Host "已清掉 $n 个产物文件（bank.json 保留）：$root"
}

# 长任务心跳：调用方看不到 stdout 的中间输出，但可以读 work/progress.txt 判断「还在动」还是「卡死」
function Write-Tick([string]$msg) {
    try {
        $line = ("[{0}] {1}" -f (Get-Date -Format 'HH:mm:ss'), $msg)
        [System.IO.File]::AppendAllText((Resolve-Out 'progress.txt'), $line + "`n", (New-Object System.Text.UTF8Encoding $false))
    } catch { }
}

# 学习通客户端（Chromium 壳）答题页工具 —— 不注入、不挂钩：
#   读：UI Automation 取题目结构与选项，题干走截图 + Windows 自带 OCR
#   写：UIA Invoke/SelectionItem 点选项（等价于真人点击，不移动鼠标、不需要窗口置顶）
# 说明：UIA 树里题干文字缺失（只有选项可选），所以题干必须 OCR。

$ErrorActionPreference = 'Stop'
# 子进程被 Node 以 UTF-8 读取，控制台默认是 GBK/936，不改成 UTF-8 中文会变乱码
try { [Console]::OutputEncoding = [System.Text.Encoding]::UTF8 } catch { }
Add-Type -AssemblyName UIAutomationClient, UIAutomationTypes, System.Drawing, System.Windows.Forms
Add-Type -AssemblyName System.Runtime.WindowsRuntime
[void][Windows.Storage.Streams.InMemoryRandomAccessStream, Windows.Storage, ContentType = WindowsRuntime]
[void][Windows.Storage.Streams.DataWriter, Windows.Storage, ContentType = WindowsRuntime]
[void][Windows.Graphics.Imaging.BitmapDecoder, Windows.Graphics.Imaging, ContentType = WindowsRuntime]
[void][Windows.Media.Ocr.OcrEngine, Windows.Media.Ocr, ContentType = WindowsRuntime]
[void][Windows.Globalization.Language, Windows.Globalization, ContentType = WindowsRuntime]

# ---------------- Win32 ----------------

$cs = @'
using System; using System.Text; using System.Collections.Generic; using System.Runtime.InteropServices;
public class X {
  public delegate bool EnumProc(IntPtr h, IntPtr l);
  static EnumProc _keep;
  [DllImport("user32.dll")] public static extern bool EnumWindows(EnumProc cb, IntPtr l);
  [DllImport("user32.dll")] public static extern bool EnumChildWindows(IntPtr parent, EnumProc cb, IntPtr l);
  [DllImport("user32.dll")] public static extern uint GetWindowThreadProcessId(IntPtr h, out uint pid);
  [DllImport("user32.dll")] public static extern bool IsWindowVisible(IntPtr h);
  [DllImport("user32.dll")] public static extern bool IsIconic(IntPtr h);
  [DllImport("user32.dll", CharSet=CharSet.Unicode)] public static extern int GetWindowTextW(IntPtr h, StringBuilder s, int n);
  [DllImport("user32.dll", CharSet=CharSet.Unicode)] public static extern int GetClassNameW(IntPtr h, StringBuilder s, int n);
  [DllImport("user32.dll")] public static extern bool GetWindowRect(IntPtr h, out RECT r);
  [DllImport("user32.dll")] public static extern bool PrintWindow(IntPtr h, IntPtr hdc, uint flags);
  [DllImport("user32.dll")] public static extern bool SetProcessDPIAware();
  [DllImport("user32.dll")] public static extern IntPtr GetForegroundWindow();
  [DllImport("user32.dll")] public static extern bool SetForegroundWindow(IntPtr h);
  [DllImport("user32.dll")] public static extern bool ShowWindow(IntPtr h, int cmd);
  [DllImport("user32.dll")] public static extern void keybd_event(byte vk, byte scan, uint flags, UIntPtr extra);
  [DllImport("user32.dll")] public static extern bool SetCursorPos(int x, int y);
  [DllImport("user32.dll")] public static extern void mouse_event(uint f, uint dx, uint dy, uint d, IntPtr extra);
  public struct RECT { public int Left, Top, Right, Bottom; }
  public static void Dpi() { try { SetProcessDPIAware(); } catch {} }
  public static void Click(int x, int y) {
    SetCursorPos(x, y);
    System.Threading.Thread.Sleep(120);
    mouse_event(0x0002, 0, 0, 0, IntPtr.Zero);
    System.Threading.Thread.Sleep(60);
    mouse_event(0x0004, 0, 0, 0, IntPtr.Zero);
  }
  public static IntPtr Foreground() { try { return GetForegroundWindow(); } catch { return IntPtr.Zero; } }
  // 抢前台：先还原窗口，再用 Alt 键解锁前台切换限制，最多试 3 次
  public static bool ForceFore(IntPtr h) {
    // 只在最小化时才还原；本来最大化的窗口 show(9) 会把它缩回普通大小
    try { if (IsIconic(h)) { ShowWindow(h, 9); } } catch {}
    for (int i = 0; i < 3; i++) {
      try { keybd_event(0x12, 0, 0, UIntPtr.Zero); keybd_event(0x12, 0, 2, UIntPtr.Zero); } catch {}
      try { SetForegroundWindow(h); } catch {}
      System.Threading.Thread.Sleep(140);
      if (GetForegroundWindow() == h) return true;
    }
    return GetForegroundWindow() == h;
  }
  public static void Wheel(int delta) { mouse_event(0x0800, 0, 0, (uint)delta, IntPtr.Zero); }
  public static List<IntPtr> All() { var l = new List<IntPtr>(); _keep = delegate(IntPtr h, IntPtr i) { l.Add(h); return true; }; EnumWindows(_keep, IntPtr.Zero); return l; }
  public static List<IntPtr> Children(IntPtr parent) { var l = new List<IntPtr>(); _keep = delegate(IntPtr h, IntPtr i) { l.Add(h); return true; }; EnumChildWindows(parent, _keep, IntPtr.Zero); return l; }
  public static string Cls(IntPtr h) { var s = new StringBuilder(256); GetClassNameW(h, s, 256); return s.ToString(); }
  public static string Title(IntPtr h) { var s = new StringBuilder(512); GetWindowTextW(h, s, 512); return s.ToString(); }
  public static RECT Rect(IntPtr h) { RECT r; GetWindowRect(h, out r); return r; }
  public static uint Pid(IntPtr h) { uint p; GetWindowThreadProcessId(h, out p); return p; }
  public static bool Grab(IntPtr h, string path) {
    RECT r = Rect(h); int w = r.Right - r.Left, ht = r.Bottom - r.Top;
    if (w <= 0 || ht <= 0) return false;
    using (var bmp = new System.Drawing.Bitmap(w, ht)) {
      using (var g = System.Drawing.Graphics.FromImage(bmp)) {
        IntPtr hdc = g.GetHdc(); bool ok = PrintWindow(h, hdc, 2); g.ReleaseHdc(hdc);
        if (!ok) g.CopyFromScreen(r.Left, r.Top, 0, 0, new System.Drawing.Size(w, ht));
      }
      bmp.Save(path, System.Drawing.Imaging.ImageFormat.Png);
    }
    return true;
  }
}
'@
if (-not ('X' -as [type])) { Add-Type -TypeDefinition $cs -ReferencedAssemblies System.Drawing }
[X]::Dpi() | Out-Null

# 文本注入：不走剪贴板（学习通编辑器对 Ctrl+V 不认），用 SendInput 的 Unicode 模式逐字输入
$csKeys = @'
using System;
using System.Runtime.InteropServices;
public class SK {
  [DllImport("user32.dll")] public static extern void keybd_event(byte bVk, byte bScan, uint dwFlags, UIntPtr dwExtraInfo);
  [DllImport("user32.dll", SetLastError=true)] public static extern uint SendInput(uint n, INPUT[] inputs, int size);
  [StructLayout(LayoutKind.Sequential)] public struct KEYBDINPUT { public ushort wVk; public ushort wScan; public uint dwFlags; public uint time; public IntPtr dwExtraInfo; }
  [StructLayout(LayoutKind.Explicit, Size=40)] public struct INPUT { [FieldOffset(0)] public uint type; [FieldOffset(8)] public KEYBDINPUT ki; }
  public static void Down(byte vk, byte scan) { keybd_event(vk, scan, 0, UIntPtr.Zero); }
  public static void Up(byte vk, byte scan) { keybd_event(vk, scan, 2, UIntPtr.Zero); }
  public static uint TypeChar(char c) {
    var arr = new INPUT[2];
    arr[0].type = 1; arr[0].ki.wVk = 0; arr[0].ki.wScan = (ushort)c; arr[0].ki.dwFlags = 4;
    arr[1].type = 1; arr[1].ki.wVk = 0; arr[1].ki.wScan = (ushort)c; arr[1].ki.dwFlags = 6;
    return SendInput(2, arr, Marshal.SizeOf(typeof(INPUT)));
  }
}
'@
if (-not ('SK' -as [type])) { Add-Type -TypeDefinition $csKeys }

# ---------------- OCR ----------------

$asTaskGeneric = ([System.WindowsRuntimeSystemExtensions].GetMethods() | Where-Object {
        $_.Name -eq 'AsTask' -and $_.GetParameters().Count -eq 1 -and
        $_.GetParameters()[0].ParameterType.Name -eq 'IAsyncOperation`1'
    })[0]

function Await($WinRtTask, $ResultType, [int]$TimeoutMs = 20000) {
    $m = $asTaskGeneric.MakeGenericMethod($ResultType)
    $t = $m.Invoke($null, @($WinRtTask))
    # 只 Wait 不判结果的话，任务超时后 .Result 会无限期阻塞，整个引擎挂死、外面连错都收不到
    if (-not $t.Wait($TimeoutMs)) { throw ("WinRT 调用超时（{0}ms）：{1}" -f $TimeoutMs, $ResultType.Name) }
    if ($t.IsFaulted) {
        $e = $t.Exception
        while ($e -and $e.InnerException) { $e = $e.InnerException }
        throw ("WinRT 调用失败：{0}" -f $e.Message)
    }
    $t.Result
}

$script:OcrEngine = $null
function Get-OcrEngine {
    if ($script:OcrEngine) { return $script:OcrEngine }
    $lang = New-Object Windows.Globalization.Language 'zh-Hans-CN'
    $e = [Windows.Media.Ocr.OcrEngine]::TryCreateFromLanguage($lang)
    if (-not $e) { $e = [Windows.Media.Ocr.OcrEngine]::TryCreateFromUserProfileLanguages() }
    if (-not $e) { throw 'no OCR engine' }
    $script:OcrEngine = $e
    return $e
}

# Bitmap -> 文本。走内存流，避开 StorageFile 对非应用目录的拒绝。
function Ocr-Bitmap([System.Drawing.Bitmap]$bmp) {
    $ms = New-Object System.IO.MemoryStream
    $bmp.Save($ms, [System.Drawing.Imaging.ImageFormat]::Png)
    $bytes = $ms.ToArray(); $ms.Dispose()
    $ras = New-Object Windows.Storage.Streams.InMemoryRandomAccessStream
    $dw = New-Object Windows.Storage.Streams.DataWriter($ras.GetOutputStreamAt(0))
    $dw.WriteBytes($bytes)
    [void](Await ($dw.StoreAsync()) ([uint32]))
    [void]$dw.DetachStream()
    $ras.Seek(0)
    $dec = Await ([Windows.Graphics.Imaging.BitmapDecoder]::CreateAsync($ras)) ([Windows.Graphics.Imaging.BitmapDecoder])
    $sb = Await ($dec.GetSoftwareBitmapAsync()) ([Windows.Graphics.Imaging.SoftwareBitmap])
    $res = Await ((Get-OcrEngine).RecognizeAsync($sb)) ([Windows.Media.Ocr.OcrResult])

    # Windows OCR 对多行块的输出顺序不可靠（会按列返回），必须自己按坐标重排：
    # 先按 Y 聚成行，行内按 X 排。
    $items = @()
    foreach ($line in $res.Lines) {
        $ws = @($line.Words)
        if ($ws.Count -eq 0) { continue }
        $ys = @($ws | ForEach-Object { [double]$_.BoundingRect.Y })
        $xs = @($ws | ForEach-Object { [double]$_.BoundingRect.X })
        $items += [pscustomobject]@{
            y = [double](($ys | Measure-Object -Minimum).Minimum)
            x = [double](($xs | Measure-Object -Minimum).Minimum)
            t = [string]$line.Text
        }
    }
    if ($items.Count -eq 0) { return '' }

    $sorted = @($items | Sort-Object y, x)

    $rows = @()
    $curY = [double]::NaN
    foreach ($it in $sorted) {
        $y = [double]$it.y
        if ($rows.Count -eq 0 -or [Math]::Abs($y - $curY) -gt 12) {
            $rows += , @($it)
            $curY = $y
        } else {
            $rows[$rows.Count - 1] = @($rows[$rows.Count - 1]) + $it
        }
    }

    $lines = @()
    foreach ($row in $rows) {
        $parts = @($row | Sort-Object x | ForEach-Object { [string]$_.t })
        $lines += ($parts -join ' ')
    }
    $text = [string]($lines -join ' ')
    # Windows OCR 会把字距偏大的页面逐字拆成独立 word，拼回来就是「胡 锦 涛 指 出」。
    # 中文（含常见标点）之间的空白直接吃掉；英文单词之间的空格不受影响。
    $cjk = '[\u4e00-\u9fa5\u3000-\u303f\uff00-\uffef]'
    $text = [regex]::Replace($text, "(?<=$cjk)\s+(?=$cjk)", '')
    return $text
}

# ---------------- 窗口与元素 ----------------

# 数一个窗口里有多少单选框/复选框 —— 用来判断"这个窗口是不是答题页"，不认进程名、不认标题
function Count-Options($root) {
    $n = 0
    try {
        foreach ($e in $root.FindAll([System.Windows.Automation.TreeScope]::Descendants, [System.Windows.Automation.Condition]::TrueCondition)) {
            $ct = $e.Current.ControlType.ProgrammaticName
            if ($ct -eq 'ControlType.RadioButton' -or $ct -eq 'ControlType.CheckBox') { $n++ }
            if ($n -gt 300) { break }
        }
    } catch { }
    return $n
}

# 一个窗口的无障碍树概况：元素数、有没有 Document、有多少选项、是不是 Chromium 外壳
function Get-TreeFacts($root) {
    $n = 0; $docs = 0; $opts = 0
    try {
        foreach ($e in $root.FindAll([System.Windows.Automation.TreeScope]::Descendants, [System.Windows.Automation.Condition]::TrueCondition)) {
            $n++
            $ct = $e.Current.ControlType.ProgrammaticName
            if ($ct -eq 'ControlType.Document') { $docs++ }
            elseif ($ct -eq 'ControlType.RadioButton' -or $ct -eq 'ControlType.CheckBox') { $opts++ }
            if ($n -ge 4000) { break }
        }
    } catch { }
    $cls = ''
    try { $cls = [string]$root.Current.ClassName } catch { }
    $chromium = $cls -match 'Chrome_WidgetWin|RootView|BrowserRootView|ClientView|Intermediate D3D Window'
    return [pscustomobject]@{ elements = $n; documents = $docs; options = $opts; cls = $cls; chromium = $chromium }
}

# 顶层树只有外壳时，试试渲染器子窗口——Chromium 的网页层在它里面
function Find-ChromiumContent([IntPtr]$h) {
    foreach ($c in [X]::Children($h)) {
        $cls = [X]::Cls($c)
        if ($cls -notmatch 'Chrome_RenderWidgetHostHWND|Chrome_WidgetWin_0|Intermediate D3D Window') { continue }
        try {
            $r = [System.Windows.Automation.AutomationElement]::FromHandle([IntPtr]$c)
            if (-not $r) { continue }
            $f = Get-TreeFacts $r
            if ($f.options -gt 0) { return [pscustomobject]@{ root = $r; facts = $f } }
        } catch { }
    }
    return $null
}

# 选窗口：谁身上的选项控件多就是谁。学习通只是加分项，不是必要条件。
function Find-TargetWindow {
    if ($Hwnd -ne 0) {
        $h = [IntPtr]$Hwnd
        [void][X]::ForceFore($h)
        Start-Sleep -Milliseconds 150
        return $h
    }
    $minOpts = if ($AllowAnyWindow) { 2 } else { 8 }
    $candidates = @()
    $chromium = @()
    $docNoOpts = @()

    # Chromium 的无障碍树按需建立；如果第一遍全是 0 选项，先把最像答题页的窗口切到前台再查，
    # 有些客户端要窗口激活后才会把网页层/选项控件暴露出来。
    $activated = @{}
    for ($attempt = 1; $attempt -le 3; $attempt++) {
        $best = [IntPtr]::Zero; $bestScore = -1; $bestNote = ''
        $likely = @()
        $candidates = @(); $chromium = @(); $docNoOpts = @()
        foreach ($h in [X]::All()) {
            if (-not [X]::IsWindowVisible($h)) { continue }
            $r = [X]::Rect($h)
            $w = $r.Right - $r.Left; $ht = $r.Bottom - $r.Top
            if ($w -lt 400 -or $ht -lt 300) { continue }   # 任意尺寸都行，只挡掉弹窗/工具条
            $title = [X]::Title($h)
            $proc = try { (Get-Process -Id ([X]::Pid($h)) -ErrorAction Stop).ProcessName } catch { '' }
            if ([string]::IsNullOrWhiteSpace($title) -and [string]::IsNullOrWhiteSpace($proc)) { continue }
            $root = $null
            try { $root = [System.Windows.Automation.AutomationElement]::FromHandle($h) } catch { continue }
            if (-not $root) { continue }
            $f = Get-TreeFacts $root
            if ($f.options -lt $minOpts -and $f.chromium) {
                $hit = Find-ChromiumContent $h
                if ($hit) { $root = $hit.root; $f = $hit.facts }
            }
            $candidates += ("{0} | {1} | 元素 {2} / 文档 {3} / 选项 {4}" -f $proc, $title, $f.elements, $f.documents, $f.options)
            if ($f.chromium -and $f.documents -eq 0) { $chromium += ("{0} | {1} | {2}" -f $proc, $title, $f.cls) }
            if ($f.documents -gt 0 -and $f.options -eq 0) { $docNoOpts += ("{0} | {1}" -f $proc, $title) }
            $likelyScore = 0
            if ($f.options -eq 0) {
                if ($proc -match 'cxstudy|xuexi|chaoxing') { $likelyScore += 50 }
                elseif ($proc -match '^(msedge|chrome|brave|firefox|360se|qqbrowser|sogou)') { $likelyScore += 20 }
                if ($title -match '学习通|超星|考试|作业|答题') { $likelyScore += 30 }
                if ($likelyScore -gt 0 -and $f.documents -gt 0) { $likelyScore += 5 }
            }
            if ($likelyScore -gt 0) {
                $likely += [pscustomobject]@{ h = $h; score = $likelyScore; proc = $proc; title = $title }
            }
            # 门槛：普通窗口至少 8 个选项才算"像答题页"；学习通/超星窗口如果已经能读到网页层，
            # 2 个选项就可能是判断题/单题页，不能因为门槛太高把一题一页的答题页也挡掉。
            $isQuizWindow = ($proc -match 'cxstudy|xuexi|chaoxing') -or ($title -match '学习通|超星|作业作答')
            $needOpts = if ($isQuizWindow -and $f.documents -gt 0) { 2 } else { $minOpts }
            if ($f.options -lt $needOpts) { continue }
            $bonus = if ($proc -match 'cxstudy|xuexi|chaoxing') { 20 } else { 0 }
            $score = $f.options + $bonus
            if ($score -gt $bestScore) {
                $bestScore = $score; $best = $h
                $bestNote = ("{0} | {1} | {2} 个选项控件" -f $proc, $title, $f.options)
            }
        }
        if ($best -ne [IntPtr]::Zero) {
            Write-Host "target: $bestNote"
            $ok = [X]::ForceFore($best)
            Start-Sleep -Milliseconds 180
            if (-not $ok) {
                throw ("目标窗口没能切到前台（当前前台 hwnd=$([X]::Foreground())）。请先手动点一下学习通/Edge 答题窗口，再重试。")
            }
            Write-Host 'target: 已切到前台'
            return $best
        }
        $pick = $null
        foreach ($cand in ($likely | Sort-Object score -Descending)) {
            $key = $cand.h.ToString()
            if (-not $activated.ContainsKey($key)) { $pick = $cand; break }
        }
        if ($pick) {
            $activated[$pick.h.ToString()] = $true
            Write-Host ("target: 先把候选窗口切到前台 -> {0} | {1}" -f $pick.proc, $pick.title)
            [void][X]::ForceFore($pick.h)
            Start-Sleep -Milliseconds 700
        } elseif ($attempt -lt 3) {
            Start-Sleep -Milliseconds 350
        } else {
            break
        }
    }

    $msg = @()
    $msg += "没找到像答题页的窗口（门槛 $minOpts 个单选/复选框）。"
    if ($chromium.Count) {
        $msg += ''
        $msg += '检测到 Chromium 内核窗口，但无障碍树里只有外壳、没有网页层：'
        foreach ($c in $chromium) { $msg += '  - ' + $c }
        $msg += ''
        $msg += '这是渲染器的无障碍默认关闭（Edge / Chrome / 新版学习通都是 Chromium 内核），'
        $msg += '即使切到前台也读不到网页层。两条出路：'
        $msg += '  1) 带 --force-renderer-accessibility 重启浏览器再试'
        $msg += '  2) 换回暴露原生 RadioButton / CheckBox 的页面（旧版客户端、原生控件窗口）'
    } else {
        $msg += '把答题页切到前台、别最小化再试。'
    }
    if ($docNoOpts.Count) {
        $msg += ''
        $msg += '有窗口能读到网页层，但选项数还是 0（学习通客户端常见）：'
        foreach ($c in $docNoOpts) { $msg += '  - ' + $c }
        $msg += '已经把这些候选窗口切到前台试过，选项数还是 0：通常是选项控件没有暴露成无障碍单选框/复选框。请：'
        $msg += '  1) 用无障碍模式打开 Edge/浏览器再试（带 --force-renderer-accessibility 重启，或点面板里的「用无障碍 Edge 打开」）'
        $msg += '  2) 确认已经进入具体作业的答题页，不是首页/消息/笔记/课程/云盘/作业列表页面'
        $msg += '  3) 本工具读取当前页并向下滚动，不会自动点「下一题」；一题一页的页面需要手动切题'
    }
    if ($candidates.Count) {
        $msg += ''
        $msg += '候选窗口（进程 | 标题 | 元素数 / 文档数 / 选项数）：'
        foreach ($c in $candidates) { $msg += '  ' + $c }
    }
    $msg += ''
    $msg += '本次没有点击任何东西。'
    throw ($msg -join "`n")
}

# 诊断：把当前所有可见窗口的暴露情况列一遍，不做任何动作
function Do-Windows {
    Write-Host ("{0,-18} {1,-7} {2,-11} {3,6} {4,8} {5,8}  {6}" -f '进程', 'PID', '大小', '元素', '文档', '选项', '标题 | 类名')
    $n = 0
    foreach ($h in [X]::All()) {
        if (-not [X]::IsWindowVisible($h)) { continue }
        $r = [X]::Rect($h)
        $w = $r.Right - $r.Left; $ht = $r.Bottom - $r.Top
        if ($w -lt 200 -or $ht -lt 150) { continue }
        $title = [X]::Title($h)
        $proc = try { (Get-Process -Id ([X]::Pid($h)) -ErrorAction Stop).ProcessName } catch { '?' }
        $root = $null
        try { $root = [System.Windows.Automation.AutomationElement]::FromHandle($h) } catch { }
        if (-not $root) { continue }
        $f = Get-TreeFacts $root
        $flag = if ($f.chromium -and $f.documents -eq 0) { '  [Chromium 外壳：没有网页层]' } else { '' }
        $n++
        Write-Host ("{0,-18} {1,-7} {2,-11} {3,6} {4,8} {5,8}  {6}" -f $proc, ([X]::Pid($h)), ("{0}x{1}" -f $w, $ht), $f.elements, $f.documents, $f.options, (($title -replace '\s+', ' ') + ' | ' + $f.cls + $flag))
    }
    Write-Host ""
    Write-Host "共 $n 个候选窗口。选项 > 0 才可能被当成答题页；Chromium 外壳若文档/选项都是 0，就是渲染器无障碍没开。"
}

$script:Root = $null
function Get-Root { if (-not $script:Root) { $script:Root = [System.Windows.Automation.AutomationElement]::FromHandle((Find-TargetWindow)) }; $script:Root }

# 宽松取窗口：严格门槛（≥8 个选项控件）不通过时，按进程名挑一个。
# 只用在不点的场景（读批改页文本）和显式动作（点「重做」）里，绝不用于批量点选项。
function Get-RootLoose {
    if ($script:Root) { return $script:Root }
    try { return (Get-Root) } catch { }
    $best = [IntPtr]::Zero; $bestArea = 0
    foreach ($w in [X]::All()) {
        if (-not [X]::IsWindowVisible($w)) { continue }
        $r = [X]::Rect($w)
        $a = ($r.Right - $r.Left) * ($r.Bottom - $r.Top)
        if ($a -lt 120000) { continue }
        $proc = try { (Get-Process -Id ([X]::Pid($w)) -ErrorAction Stop).ProcessName } catch { '' }
        if ($proc -match 'cxstudy|xuexi|chaoxing' -and $a -gt $bestArea) { $best = $w; $bestArea = $a }
    }
    if ($best -eq [IntPtr]::Zero) { throw '没找到学习通/超星窗口（宽松模式也只认这几个进程名）' }
    $script:Root = [System.Windows.Automation.AutomationElement]::FromHandle($best)
    [void][X]::ForceFore($best)
    Start-Sleep -Milliseconds 150
    return $script:Root
}

function Get-Flat {
    (Get-Root).FindAll([System.Windows.Automation.TreeScope]::Descendants, [System.Windows.Automation.Condition]::TrueCondition)
}

# "题目 12." -> 12
function Get-QIndex($el) {
    $m = [regex]::Match($el.Current.Name, '(\d+)\s*\.')
    if ($m.Success) { return [int]$m.Groups[1].Value }
    return 0
}

function Get-QuestionsByLabel {
    $out = @()
    foreach ($e in (Get-Flat)) {
        if ($e.Current.ControlType.ProgrammaticName -ne 'ControlType.Group') { continue }
        $n = Get-QIndex $e
        if ($n -le 0) { continue }
        $r = $e.Current.BoundingRectangle
        $out += [pscustomobject]@{ N = $n; El = $e; X = [int]$r.X; Y = [int]$r.Y; W = [int]$r.Width; H = [int]$r.Height }
    }
    return $out | Sort-Object N
}

# 通用式：不认名字，只认结构 —— 一个容器里装着 2~12 个单选/复选框，就是一道题。
# 给不写「题目 N.」的客户端兜底；题号由 Do-Pass 按从上到下的遇到顺序编。
function Get-QuestionsByStructure {
    $opts = @()
    foreach ($e in (Get-Flat)) {
        $ct = $e.Current.ControlType.ProgrammaticName
        if ($ct -eq 'ControlType.RadioButton' -or $ct -eq 'ControlType.CheckBox') { $opts += $e }
    }
    if ($opts.Count -lt 2) { return @() }

    $count = @{}; $refs = @{}
    foreach ($o in $opts) {
        $cur = $o
        for ($d = 0; $d -lt 6; $d++) {
            $p = $null
            try { $p = $cur.Parent } catch { $p = $null }
            if (-not $p) { break }
            $rid = ($p.GetRuntimeId() -join '-')
            if (-not $count.ContainsKey($rid)) { $count[$rid] = 0 }
            $count[$rid] = [int]$count[$rid] + 1
            if (-not $refs.ContainsKey($rid)) { $refs[$rid] = $p }
            $cur = $p
        }
    }

    $picked = @{}
    foreach ($o in $opts) {
        $cur = $o
        for ($d = 0; $d -lt 6; $d++) {
            $p = $null
            try { $p = $cur.Parent } catch { $p = $null }
            if (-not $p) { break }
            $rid = ($p.GetRuntimeId() -join '-')
            $c = [int]$count[$rid]
            if ($c -ge 2 -and $c -le 12) { $picked[$rid] = $p; break }
            $cur = $p
        }
    }

    $out = @()
    foreach ($rid in $picked.Keys) {
        $el = $picked[$rid]
        $r = $el.Current.BoundingRectangle
        if ($r.Width -le 0 -or $r.Height -le 0) { continue }
        $out += [pscustomobject]@{ N = 0; El = $el; X = [int]$r.X; Y = [int]$r.Y; W = [int]$r.Width; H = [int]$r.Height }
    }
    return $out | Sort-Object Y, X
}

function Get-Questions {
    $byLabel = @(Get-QuestionsByLabel)
    if ($byLabel.Count) { return $byLabel }
    return @(Get-QuestionsByStructure)
}

function Get-Options($group) {
    $kids = $group.FindAll([System.Windows.Automation.TreeScope]::Descendants, [System.Windows.Automation.Condition]::TrueCondition)
    $out = @()
    foreach ($k in $kids) {
        $ct = $k.Current.ControlType.ProgrammaticName
        if ($ct -ne 'ControlType.RadioButton' -and $ct -ne 'ControlType.CheckBox') { continue }
        $raw = $k.Current.Name
        $m = [regex]::Match($raw, '^\s*([A-Ha-h])\s*(.*)$')
        $letter = ''; $text = $raw
        if ($m.Success) { $letter = $m.Groups[1].Value.ToUpper(); $text = $m.Groups[2].Value }
        $text = $text -replace '选择\s*$', ''
        $text = $text.Trim()
        $sel = Get-OptionState $k
        $r = $k.Current.BoundingRectangle
        $out += [pscustomobject]@{
            letter = $letter; text = $text; selected = $sel
            kind = $(if ($ct -eq 'ControlType.RadioButton') { 'radio' } else { 'check' })
            X = [int]$r.X; Y = [int]$r.Y; W = [int]$r.Width; H = [int]$r.Height; El = $k
        }
    }
    return $out
}

function Get-TypeFromText([string]$t) {
    if ($t -match '多选') { return 'multi' }
    if ($t -match '判断') { return 'judge' }
    if ($t -match '单选') { return 'single' }
    if ($t -match '填空') { return 'fill' }
    if ($t -match '简答|问答|论述') { return 'short' }
    return ''
}

# ---------------- 截图与题干 OCR ----------------

$script:ShotPath = $null
$script:Bmp = $null
$script:Origin = $null

function Get-Shot {
    if ($script:Bmp) { return $script:Bmp }
    $h = (Get-Root).Current.NativeWindowHandle
    $r = [X]::Rect([IntPtr]$h)
    $script:Origin = @{ X = $r.Left; Y = $r.Top }
    $shotPath = Resolve-Out $Shot
    [void][X]::Grab([IntPtr]$h, $shotPath)
    $script:Bmp = [System.Drawing.Bitmap]::FromFile($shotPath)
    return $script:Bmp
}

# 放大 N 倍后 OCR 一块区域
function Ocr-Region($bmp, [int]$cropX, [int]$cropY, [int]$w, [int]$h, [int]$scale) {    $rect = New-Object System.Drawing.Rectangle $cropX, $cropY, $w, $h
    $small = $bmp.Clone($rect, $bmp.PixelFormat)
    $big = New-Object System.Drawing.Bitmap ($w * $scale), ($h * $scale)
    $g = [System.Drawing.Graphics]::FromImage($big)
    $g.InterpolationMode = [System.Drawing.Drawing2D.InterpolationMode]::HighQualityBicubic
    $g.DrawImage($small, 0, 0, $w * $scale, $h * $scale)
    $g.Dispose(); $small.Dispose()
    $text = Ocr-Bitmap $big
    $big.Dispose()
    return $text
}

# 题干明显没识别干净：太短、或者停在左括号上（说明题干被裁掉了一半）
# ---------------- 图像模式（浏览器网页层不暴露无障碍时用） ----------------

# 整张图 OCR，带每行位置。坐标是「窗口内位图坐标」，加窗口左上角就是屏幕坐标。
function Ocr-Layout([System.Drawing.Bitmap]$bmp) {
    $ms = New-Object System.IO.MemoryStream
    $bmp.Save($ms, [System.Drawing.Imaging.ImageFormat]::Png)
    $bytes = $ms.ToArray(); $ms.Dispose()
    $ras = New-Object Windows.Storage.Streams.InMemoryRandomAccessStream
    $dw = New-Object Windows.Storage.Streams.DataWriter($ras.GetOutputStreamAt(0))
    $dw.WriteBytes($bytes)
    [void](Await ($dw.StoreAsync()) ([uint32]))
    [void]$dw.DetachStream()
    $ras.Seek(0)
    $dec = Await ([Windows.Graphics.Imaging.BitmapDecoder]::CreateAsync($ras)) ([Windows.Graphics.Imaging.BitmapDecoder])
    $sb = Await ($dec.GetSoftwareBitmapAsync()) ([Windows.Graphics.Imaging.SoftwareBitmap])
    $res = Await ((Get-OcrEngine).RecognizeAsync($sb)) ([Windows.Media.Ocr.OcrResult])

    $out = @()
    foreach ($line in $res.Lines) {
        $ws = @($line.Words)
        if ($ws.Count -eq 0) { continue }
        $rects = @($ws | ForEach-Object { $_.BoundingRect })
        $x1 = ($rects | ForEach-Object { [double]$_.X } | Measure-Object -Minimum).Minimum
        $y1 = ($rects | ForEach-Object { [double]$_.Y } | Measure-Object -Minimum).Minimum
        $x2 = ($rects | ForEach-Object { [double]($_.X + $_.Width) } | Measure-Object -Maximum).Maximum
        $y2 = ($rects | ForEach-Object { [double]($_.Y + $_.Height) } | Measure-Object -Maximum).Maximum
        $t = [string]$line.Text
        $cjk = '[\u4e00-\u9fa5\u3000-\u303f\uff00-\uffef]'
        $t = [regex]::Replace($t, "(?<=$cjk)\s+(?=$cjk)", '')
        $out += [pscustomobject]@{
            t = $t.Trim()
            x = [int]$x1; y = [int]$y1
            w = [int]($x2 - $x1); h = [int]($y2 - $y1)
        }
    }
    return @($out | Sort-Object y, x)
}

# 图像模式的目标窗口：显式 -Hwnd > 前台浏览器 > 最大的浏览器窗口 > 前台任意窗口
function Get-ProcName([IntPtr]$h) {
    try { return (Get-Process -Id ([X]::Pid($h)) -ErrorAction Stop).ProcessName } catch { return '' }
}

function Get-ScreenWindow {
    if ($Hwnd -ne 0) {
        $h = [IntPtr]$Hwnd
        [void][X]::ForceFore($h)
        Start-Sleep -Milliseconds 120
        return $h
    }
    # 截图模式优先找“浏览器里的学习通答题页”，其次才是学习通客户端窗口。
    # 这样同时开着客户端首页和浏览器答题页时，不会截到客户端首页。
    $browserQuiz = [IntPtr]::Zero; $browserQuizArea = 0
    $clientQuiz = [IntPtr]::Zero; $clientQuizArea = 0
    foreach ($h in [X]::All()) {
        if (-not [X]::IsWindowVisible($h)) { continue }
        $r = [X]::Rect($h)
        $w = $r.Right - $r.Left; $ht = $r.Bottom - $r.Top
        if ($w -lt 600 -or $ht -lt 400) { continue }
        $proc = Get-ProcName $h
        $title = [X]::Title($h)
        $area = $w * $ht
        if ($proc -match '^(msedge|chrome|brave|firefox|360se|qqbrowser|sogou)') {
            if ($title -match '学习通|超星|作业作答' -and $area -gt $browserQuizArea) {
                $browserQuiz = $h; $browserQuizArea = $area
            }
        } elseif ($proc -match '^(cxstudy|xuexi|chaoxing)') {
            if ($area -gt $clientQuizArea) { $clientQuiz = $h; $clientQuizArea = $area }
        }
    }
    if ($browserQuiz -ne [IntPtr]::Zero) {
        [void][X]::ForceFore($browserQuiz)
        Start-Sleep -Milliseconds 150
        return $browserQuiz
    }
    if ($clientQuiz -ne [IntPtr]::Zero) {
        [void][X]::ForceFore($clientQuiz)
        Start-Sleep -Milliseconds 150
        return $clientQuiz
    }
    $isBrowser = { param($p) $p -match '^(msedge|chrome|brave|firefox|360se|qqbrowser|sogou)' }
    $fg = [X]::Foreground()
    if ($fg -ne [IntPtr]::Zero) {
        $r = [X]::Rect($fg)
        $proc = Get-ProcName $fg
        if ((& $isBrowser $proc) -and ($r.Right - $r.Left) -ge 600 -and ($r.Bottom - $r.Top) -ge 400) { return $fg }
    }
    $best = [IntPtr]::Zero; $bestArea = 0
    foreach ($h in [X]::All()) {
        if (-not [X]::IsWindowVisible($h)) { continue }
        if (-not (& $isBrowser (Get-ProcName $h))) { continue }
        $r = [X]::Rect($h)
        $a = ($r.Right - $r.Left) * ($r.Bottom - $r.Top)
        if ($a -gt $bestArea) { $best = $h; $bestArea = $a }
    }
    if ($best -ne [IntPtr]::Zero) {
        [void][X]::ForceFore($best)
        Start-Sleep -Milliseconds 150
        return $best
    }
    if ($fg -ne [IntPtr]::Zero) { return $fg }
    throw '图像模式找不到目标窗口：把答题页切到前台再试'
}

# 截窗口 + 整页 OCR，输出 { win, lines } 到 JSON；-KeepShot 时保留 PNG
function Do-Ocr([string]$out) {
    $h = Get-ScreenWindow
    $r = [X]::Rect($h)
    $w = $r.Right - $r.Left; $ht = $r.Bottom - $r.Top
    if ($w -le 0 -or $ht -le 0) { throw '目标窗口尺寸为 0，可能最小化了' }
    $png = Resolve-Out 'shots\web.png'
    $dir = Split-Path -Parent $png
    if ($dir -and -not (Test-Path $dir)) { New-Item -ItemType Directory -Force $dir | Out-Null }
    [void][X]::Grab($h, $png)
    $bmp = [System.Drawing.Bitmap]::FromFile($png)
    try {
        $lines = @(Ocr-Layout $bmp)
        $obj = [pscustomobject]@{
            win   = [pscustomobject]@{ x = $r.Left; y = $r.Top; w = $w; h = $ht }
            size  = [pscustomobject]@{ w = $bmp.Width; h = $bmp.Height }
            title = [X]::Title($h)
            lines = $lines
        }
        $path = Resolve-Out $out
        [System.IO.File]::WriteAllText($path, ($obj | ConvertTo-Json -Depth 6), (New-Object System.Text.UTF8Encoding $false))
        Write-Host ("ocr: {0} 行 -> {1}（窗口 {2}x{3} @{4},{5}）" -f $lines.Count, $path, $w, $ht, $r.Left, $r.Top)
    } finally {
        $bmp.Dispose()
        if (-not $KeepShot) { Remove-Item $png -Force -ErrorAction SilentlyContinue }
    }
}

# 按屏幕坐标点一下。只允许点在目标窗口内，且必须先把目标窗口抢到前台，否则点的是别人。
function Do-ClickAt([int]$px, [int]$py) {
    $h = Get-ScreenWindow
    $r = [X]::Rect($h)
    if ($px -lt $r.Left -or $px -gt $r.Right -or $py -lt $r.Top -or $py -gt $r.Bottom) {
        throw ("坐标 ($px,$py) 不在目标窗口内（窗口 $($r.Left),$($r.Top) - $($r.Right),$($r.Bottom)），拒绝点击")
    }
    if ($DryRun) { Write-Host ("dry: 本应点击 $px,$py"); return }
    if (-not [X]::ForceFore($h)) {
        throw ("目标窗口没能切到前台（当前前台 hwnd=$([X]::Foreground())），拒绝点击，避免点到别的窗口")
    }
    Start-Sleep -Milliseconds 180
    [X]::Click($px, $py)
    Start-Sleep -Milliseconds 250
    Write-Host ("已点击 $px,$py")
}

# 滚一屏（鼠标滚轮），坐标落在窗口内容区中间
function Do-Wheel([IntPtr]$h, [int]$delta, [int]$px, [int]$py) {
    if (-not [X]::ForceFore($h)) {
        throw ("滚动前目标窗口没能切到前台（当前前台 hwnd=$([X]::Foreground())），拒绝滚动，避免滚到别的窗口")
    }
    Start-Sleep -Milliseconds 90
    [void][X]::SetCursorPos($px, $py)
    Start-Sleep -Milliseconds 80
    [X]::Wheel($delta)
    Start-Sleep -Milliseconds 450
}

# 整页图像 OCR：一屏一屏往下滚，每屏的文本+坐标都记下来
function Do-OcrPass([string]$out, [int]$maxScreens, [int]$wheel) {
    $h = Get-ScreenWindow
    $r = [X]::Rect($h)
    $w = $r.Right - $r.Left; $ht = $r.Bottom - $r.Top
    if ($w -le 0 -or $ht -le 0) { throw '目标窗口尺寸为 0，可能最小化了' }
    if ($maxScreens -le 0) { $maxScreens = 10 }
    if ($wheel -eq 0) { $wheel = -360 }
    $cx = [int](($r.Left + $r.Right) / 2)
    $cy = [int](($r.Top + $r.Bottom) / 2)
    $screens = @()
    $lastKey = ''
    $dir = Split-Path -Parent (Resolve-Out 'shots\x.png')
    if ($dir -and -not (Test-Path $dir)) { New-Item -ItemType Directory -Force $dir | Out-Null }

    for ($i = 0; $i -lt $maxScreens; $i++) {
        $png = Resolve-Out ('shots\web-{0}.png' -f $i)
        [void][X]::Grab($h, $png)
        $bmp = [System.Drawing.Bitmap]::FromFile($png)
        $lines = @(Ocr-Layout $bmp)
        $bmp.Dispose()
        # 默认不留截图；-KeepShot 时保留（截图里可能有别的窗口内容）
        if (-not $KeepShot) { Remove-Item $png -Force -ErrorAction SilentlyContinue }
        $screens += [pscustomobject]@{ i = $i; lines = $lines }
        $key = (($lines | Select-Object -First 4 | ForEach-Object { $_.t }) -join '|')
        if ($i -gt 0 -and $key -eq $lastKey) { break }   # 滚不动了/到底了
        $lastKey = $key
        Do-Wheel $h $wheel $cx $cy
    }

    $obj = [pscustomobject]@{
        win     = [pscustomobject]@{ x = $r.Left; y = $r.Top; w = $w; h = $ht }
        title   = [X]::Title($h)
        screens = $screens
    }
    $path = Resolve-Out $out
    [System.IO.File]::WriteAllText($path, ($obj | ConvertTo-Json -Depth 6), (New-Object System.Text.UTF8Encoding $false))
    $total = ($screens | ForEach-Object { $_.lines.Count } | Measure-Object -Sum).Sum
    Write-Host ("ocr pass: {0} 屏 / {1} 行 -> {2}" -f $screens.Count, $total, $path)
}

# 按坐标清单批量点击。plan 文件：[{x,y}] 或 [[x,y], ...]，x/y 是屏幕绝对坐标
function Do-ClickList([string]$path) {
    $abs = Resolve-Out $path
    if (-not (Test-Path $abs)) { throw "点击清单不存在: $abs" }
    $raw = [System.IO.File]::ReadAllText($abs, [System.Text.Encoding]::UTF8) | ConvertFrom-Json
    $pts = @()
    foreach ($it in @($raw)) {
        if ($null -eq $it) { continue }
        if ($it -is [array]) { $pts += [pscustomobject]@{ x = [int]$it[0]; y = [int]$it[1] } }
        else { $pts += [pscustomobject]@{ x = [int]$it.x; y = [int]$it.y } }
    }
    if (-not $pts.Count) { Write-Host '点击清单是空的'; return }
    $h = Get-ScreenWindow
    $r = [X]::Rect($h)
    [void][X]::SetForegroundWindow($h)
    Start-Sleep -Milliseconds 150
    $done = 0
    foreach ($p in $pts) {
        if ($p.x -lt $r.Left -or $p.x -gt $r.Right -or $p.y -lt $r.Top -or $p.y -gt $r.Bottom) {
            Write-Host ("跳过 ($($p.x),$($p.y))：不在窗口内")
            continue
        }
        if ($DryRun) { Write-Host ("dry: 点 $($p.x),$($p.y)"); continue }
        [X]::Click($p.x, $p.y)
        Start-Sleep -Milliseconds 260
        $done++
    }
    if (-not $DryRun) { Write-Host ("已点击 $done 处") }
}

function Test-StemSuspect([string]$text) {
    $t = ([string]$text).Trim()
    if ($t.Length -lt 6) { return $true }
    if ($t -match '[（(]\s*$') { return $true }
    return $false
}

function Get-StemText($q, $options) {
    $bmp = Get-Shot
    $oy = $script:Origin.Y; $ox = $script:Origin.X
    # 上下各留 4px：题干末尾常是「（  ）」这种括号，卡着选项上沿裁会把括号切掉
    $padY = 4
    $top = $q.Y - $padY
    $bottom = if ($options.Count) { ($options | Measure-Object -Property Y -Minimum).Minimum } else { $q.Y + $q.H }
    $bottom += $padY
    $h = $bottom - $top - 2
    if ($h -lt 24) { $h = 60 }
    $x = $q.X + 4
    $w = $q.W - 8
    $cropX = $x - $ox; $cropY = $top - $oy
    if ($cropX -lt 0) { $cropX = 0 }
    if ($cropY -lt 0) { $cropY = 0 }
    if ($cropX + $w -gt $bmp.Width) { $w = $bmp.Width - $cropX }
    if ($cropY + $h -gt $bmp.Height) { $h = $bmp.Height - $cropY }
    if ($w -le 0 -or $h -le 0) { return '' }

    $text = Ocr-Region $bmp $cropX $cropY $w $h 2
    # 疑似的（截断/过短）放大到 3 倍再认一次，取更好的那份
    if (Test-StemSuspect $text) {
        try {
            $text2 = Ocr-Region $bmp $cropX $cropY $w $h 3
            if ($text2.Length -gt $text.Length -and -not (Test-StemSuspect $text2)) { $text = $text2 }
            elseif ($text2.Length -gt $text.Length * 1.3) { $text = $text2 }
        } catch { }
    }
    return $text
}

# ---------------- 动作 ----------------

function Invoke-Element($el) {
    $p = $null
    if ($el.TryGetCurrentPattern([System.Windows.Automation.InvokePattern]::Pattern, [ref]$p)) { $p.Invoke(); return 'invoke' }
    if ($el.TryGetCurrentPattern([System.Windows.Automation.SelectionItemPattern]::Pattern, [ref]$p)) { $p.Select(); return 'select' }
    throw '元素不支持 Invoke/SelectionItem'
}

function Set-Selected($el, [bool]$want) {
    $p = $null
    # 复选框只支持 TogglePattern，单选框走 SelectionItemPattern/InvokePattern
    if ($el.TryGetCurrentPattern([System.Windows.Automation.TogglePattern]::Pattern, [ref]$p)) {
        $on = ($p.Current.ToggleState -eq [System.Windows.Automation.ToggleState]::On)
        if ($on -eq $want) { return 'already' }
        $p.Toggle()
        return 'toggle'
    }
    if ($el.TryGetCurrentPattern([System.Windows.Automation.SelectionItemPattern]::Pattern, [ref]$p)) {
        if ($p.Current.IsSelected -eq $want) { return 'already' }
        $p.Select()
        return 'select'
    }
    if ($el.TryGetCurrentPattern([System.Windows.Automation.InvokePattern]::Pattern, [ref]$p)) {
        $p.Invoke()
        return 'invoke'
    }
    throw '元素不支持 Toggle/SelectionItem/Invoke'
}

function Get-OptionState($el) {
    $p = $null
    if ($el.TryGetCurrentPattern([System.Windows.Automation.SelectionItemPattern]::Pattern, [ref]$p)) { return [bool]$p.Current.IsSelected }
    if ($el.TryGetCurrentPattern([System.Windows.Automation.TogglePattern]::Pattern, [ref]$p)) { return ($p.Current.ToggleState -eq [System.Windows.Automation.ToggleState]::On) }
    return $false
}

function Get-ContentRect {
    $best = $null; $bestArea = 0
    foreach ($e in (Get-Flat)) {
        if ($e.Current.ControlType.ProgrammaticName -ne 'ControlType.Document') { continue }
        $r = $e.Current.BoundingRectangle
        $a = $r.Width * $r.Height
        if ($a -gt $bestArea) { $best = $r; $bestArea = $a }
    }
    return $best
}

function Do-Scan($skip = $null) {
    $qs = Get-Questions
    $cr = Get-ContentRect
    if (-not $cr) { throw '没找到内容区' }
    $top = $cr.Top; $bottom = $cr.Bottom

    $result = @()
    $ocrFail = 0          # 连续 OCR 失败计数（熔断用）
    $firstError = ''
    foreach ($q in $qs) {
        if ($q.N -gt 0 -and $skip -and $skip.ContainsKey([int]$q.N)) { continue }  # 这一屏之前已经 OCR 过就不重复花钱
        $opts = Get-Options $q.El
        $stemBottom = if ($opts.Count) { ($opts | Measure-Object -Property Y -Minimum).Minimum } else { $q.Y + 60 }
        # 只处理完整落在滚动视口里的题，跨边界的不 OCR（会切半行）
        if ($q.Y -lt ($top - 2)) { continue }
        if ($stemBottom -gt ($bottom - 4)) { continue }
        if ($stemBottom - $q.Y -lt 16) { continue }

        $stem = ''
        try {
            $stem = Get-StemText $q $opts
            $ocrFail = 0
        } catch {
            $ocrFail++
            if (-not $firstError) { $firstError = $_.Exception.Message }
            # 熔断：连着几题都 OCR 不出来，说明不是个别题目切边，而是截图/路径/OCR 本身坏了。
            # 以前这里是每题 catch 后继续，结果整页滚 120 轮、1200 秒超时，外面什么错都看不到。
            if ($ocrFail -ge 5) {
                throw ("连续 $ocrFail 题 OCR 失败，已中止扫描（不是个别题目问题）。`n首个错误：$firstError`n" +
                    "常见原因：产物路径非法（写不出截图）、窗口被遮挡、OCR 语言包缺失。先用 -Action windows 看窗口状态。")
            }
            $stem = ''
        }
        $type = Get-TypeFromText $stem
        if (-not $type) {
            if ($opts.Count -eq 2) { $type = 'judge' }
            elseif ($opts.Count -and $opts[0].kind -eq 'check') { $type = 'multi' }
            elseif ($opts.Count) { $type = 'single' }
        }
        $rid = ''
        try { $rid = ($q.El.GetRuntimeId() -join '-') } catch { }
        $result += [pscustomobject]@{
            n       = $q.N
            type    = $type
            stem    = $stem
            rid     = $rid
            y       = $q.Y
            h       = $q.H
            options = @($opts | ForEach-Object { [pscustomobject]@{ letter = $_.letter; text = $_.text; selected = $_.selected; y = $_.Y; h = $_.H } })
        }
    }
    return $result
}

function Parse-Letters([string]$s) {
    $out = @()
    foreach ($ch in ([string]$s).ToUpper().ToCharArray()) {
        if ($ch -match '^[A-H]$') { $out += [string]$ch }
    }
    return $out
}

function Do-Click {
    $qs = Get-Questions
    $q = $qs | Where-Object { $_.N -eq $N } | Select-Object -First 1
    if (-not $q) { throw "找不到第 $N 题" }
    $opts = Get-Options $q.El
    $want = Parse-Letters $Letters
    $done = @()
    foreach ($o in $opts) {
        $shouldBe = $want -contains $o.letter
        if ($DryRun) {
            if ($shouldBe -ne $o.selected) { $done += "$($o.letter):$(if ($shouldBe) { 'on' } else { 'off' })-dry" }
            continue
        }
        if ($shouldBe -eq $o.selected) { continue }
        $how = Set-Selected $o.El $shouldBe
        if ($how -ne 'already') { $done += "$($o.letter):$how" }
    }
    return ($done -join ' ')
}

function Reset-Shot {
    if ($script:Bmp) { $script:Bmp.Dispose(); $script:Bmp = $null }
    $script:Origin = $null
}

function JumpTo([int]$n) {
    foreach ($e in (Get-Flat)) {
        if ($e.Current.ControlType.ProgrammaticName -eq 'ControlType.ListItem' -and $e.Current.Name -eq $n.ToString()) {
            [void](Invoke-Element $e)
            Start-Sleep -Milliseconds 800
            Reset-Shot   # 滚动了，之前那张截图作废，否则题干会张冠李戴
            return $true
        }
    }
    return $false
}

function Do-Goto {
    if (-not (JumpTo $N)) { throw "找不到题号 $N" }
    return "jumped to $N"
}

function Get-Scroller {
    # 取"视口占比最小"的可滚动容器 = 内容最长的那个
    $best = $null; $bestView = 101.0
    foreach ($e in (Get-Flat)) {
        $p = $null
        if (-not $e.TryGetCurrentPattern([System.Windows.Automation.ScrollPattern]::Pattern, [ref]$p)) { continue }
        try {
            if (-not $p.Current.VerticallyScrollable) { continue }
            $v = $p.Current.VerticalViewSize
            if ($v -gt 0.5 -and $v -lt $bestView) { $best = $p; $bestView = $v }
        } catch { }
    }
    return $best
}

# 单向下滚 + 覆盖率证明：不跳来跳去，也不用猜什么时候该停
# 步长按当前视口算（窗口多大都自适应）；扫完统计缺口，缺得多说明步长偏大。
function Do-Pass([int]$from, [int]$to) {
    $sc = Get-Scroller
    if (-not $sc) { throw '找不到可滚动的题目容器' }
    $sw = [System.Diagnostics.Stopwatch]::StartNew()
    # 长任务要留心跳：调用方（智能体/终端）看不到 stdout 的中间输出，
    # 但可以隔几秒读一次 work/progress.txt 判断「还在动」还是「卡死了」。
    $progressFile = Resolve-Out 'progress.txt'
    # 带 BOM 建文件：Windows PowerShell 的 Get-Content 默认按 ANSI 读，没 BOM 中文会花屏
    try { [System.IO.File]::WriteAllText($progressFile, '', (New-Object System.Text.UTF8Encoding $true)) } catch { }
    Write-Tick ("pass 开始 from=$from to=$to")

    $labelMode = @(Get-QuestionsByLabel).Count -gt 0
    # 题目总数无障碍树里就有，先用它把上界收口，免得为了 1-20 题滚完整页
    if ($labelMode) {
        $treeMax = (Get-Questions | Measure-Object -Property N -Maximum).Maximum
        if ($treeMax -and $to -gt $treeMax) { $to = [int]$treeMax }
    }

    try { $sc.SetScrollPercent(-1, 0) } catch { }
    Start-Sleep -Milliseconds 800
    Reset-Shot

    $seen = @{}       # 题号 -> 题目
    $seenRid = @{}    # 无题号模式下的去重
    $seq = 0
    $rounds = 0
    $view = $sc.Current.VerticalViewSize
    $step = [Math]::Max(1.0, [Math]::Min(30.0, $view * 0.62))
    $lastPct = -1.0

    while ($rounds -lt 120) {
        $rounds++
        $r = Do-Scan $(if ($labelMode) { $seen } else { $null })
        foreach ($q in $r) {
            if ($q.n -le 0) {
                $key = if ($q.rid) { $q.rid } else { "y$($q.y)" }
                if ($seenRid.ContainsKey($key)) { continue }
                $seenRid[$key] = $true
                $seq++
                $q.n = $seq
            }
            if ($q.n -ge $from -and $q.n -le $to -and -not $seen.ContainsKey([int]$q.n)) { $seen[[int]$q.n] = $q }
        }
        $pct = $sc.Current.VerticalScrollPercent
        # 目标区间已经收齐就别再往下滚了
        $maxSeen = 0
        foreach ($k in $seen.Keys) { if ([int]$k -gt $maxSeen) { $maxSeen = [int]$k } }
        Write-Tick ("round=$rounds pct=$([Math]::Round($pct,1)) 已收=$($seen.Count) 最大题号=$maxSeen 用时=$([Math]::Round($sw.Elapsed.TotalSeconds,1))s")
        if ($maxSeen -ge $to) { break }
        if ($pct -ge 99.5) { break }
        if ($pct -le $lastPct + 0.01 -and $rounds -gt 1) { break }  # 滚不动了
        $lastPct = $pct
        $target = [Math]::Min(100.0, $pct + $step)
        try { $sc.SetScrollPercent(-1, $target) } catch { break }
        Start-Sleep -Milliseconds 650
        Reset-Shot
    }

    # 上界按实际题号收口：调用方常传 999，不夹住的话补扫会去找 96..999 这些根本不存在的题
    $maxN = 0
    foreach ($k in $seen.Keys) { if ([int]$k -gt $maxN) { $maxN = [int]$k } }
    if ($maxN -ge $from -and $to -gt $maxN) { $to = $maxN }

    # 覆盖率兜底：逐个跳过去补扫漏掉的题
    $missing = @()
    for ($i = $from; $i -le $to; $i++) { if (-not $seen.ContainsKey($i)) { $missing += $i } }
    foreach ($i in $missing) {
        if (-not (JumpTo $i)) { continue }
        $r = Do-Scan
        foreach ($q in $r) {
            if ([int]$q.n -eq $i -and -not $seen.ContainsKey($i)) { $seen[$i] = $q }
        }
    }

    $out = @()
    foreach ($k in ($seen.Keys | Sort-Object)) { $out += $seen[$k] }
    $stillMissing = @()
    for ($i = $from; $i -le $to; $i++) { if (-not $seen.ContainsKey($i)) { $stillMissing += $i } }

    # 缺口分析：连续缺（a,b 都缺）= 步长偏大；单题缺 = 边界切半，补扫能救
    $gapRun = 0; $gapRunMax = 0
    for ($i = $from; $i -le $to; $i++) {
        if ($seen.ContainsKey($i)) { $gapRun = 0 }
        else { $gapRun++; if ($gapRun -gt $gapRunMax) { $gapRunMax = $gapRun } }
    }
    $hint = ''
    if ($gapRunMax -ge 2) {
        $next = [Math]::Max(1.0, [Math]::Round($view * 0.62 / ($gapRunMax + 1), 1))
        $hint = "连续漏 $gapRunMax 题：步长偏大（当前步长约 $([Math]::Round($view * 0.62,1))% 视口），建议降到 $next% 左右"
    }

    Write-Tick ("pass 结束 收齐=$($out.Count) 屏数=$rounds 缺=$($stillMissing.Count) 用时=$([Math]::Round($sw.Elapsed.TotalSeconds,1))s")

    return [pscustomobject]@{
        items = $out; rounds = $rounds; recovered = $missing.Count; missing = $stillMissing
        labelMode = $labelMode; stepPct = [Math]::Round($view * 0.62, 1); gapHint = $hint
    }
}

# 滚动扫全页：跳题 -> 扫描 -> 取视野内最大题号继续
function Do-Sweep([int]$from, [int]$to) {
    $all = @{}
    $n = $from
    $guard = 0
    while ($n -le $to -and $guard -lt 400) {
        $guard++
        if (-not (JumpTo $n)) { break }
        $r = Do-Scan
        if (-not $r.Count) { $n++; continue }
        foreach ($q in $r) {
            if (-not $all.ContainsKey([int]$q.n)) { $all[[int]$q.n] = $q }
        }
        $maxN = [int](($r | Measure-Object -Property n -Maximum).Maximum)
        if ($maxN -le $n -and $r.Count) { $maxN = $n }
        $n = $maxN + 1
    }
    # 补漏：逐个跳过去单独扫
    for ($i = $from; $i -le $to; $i++) {
        if ($all.ContainsKey($i)) { continue }
        if (-not (JumpTo $i)) { continue }
        $r = Do-Scan
        foreach ($q in $r) {
            if ([int]$q.n -eq $i -and -not $all.ContainsKey($i)) { $all[$i] = $q }
        }
    }
    $out = @()
    foreach ($k in ($all.Keys | Sort-Object)) { $out += $all[$k] }
    return $out
}

# 按计划点选：plan = [{ n, letters }]
function Do-Apply([string]$PlanPath) {
    if (-not (Test-Path $PlanPath)) { throw "计划文件不存在: $PlanPath" }
    $plan = [System.IO.File]::ReadAllText((Resolve-Path $PlanPath).Path, [System.Text.Encoding]::UTF8) | ConvertFrom-Json
    $ok = 0; $skip = 0; $fail = @()
    $lastJump = -100
    foreach ($p in $plan) {
        $n = [int]$p.n
        $letters = ($p.letters -join '')
        if (-not $letters) { $skip++; continue }
        if ($n - $lastJump -gt 3 -or $n -lt $lastJump) {
            if (-not (JumpTo $n)) { $fail += "#$n 跳转失败"; continue }
            $lastJump = $n
        }
        try {
            $qs = Get-Questions
            $q = $qs | Where-Object { $_.N -eq $n } | Select-Object -First 1
            if (-not $q) { $fail += "#$n 找不到题目"; continue }
            $opts = Get-Options $q.El
            $want = Parse-Letters $letters
            $touched = 0
            foreach ($o in $opts) {
                $shouldBe = $want -contains $o.letter
                if ($shouldBe -eq $o.selected) { continue }
                $how = Set-Selected $o.El $shouldBe
                if ($how -ne 'already') { $touched++ }
            }
            # 回读校验（无障碍状态是异步更新的，必须等一下）
            Start-Sleep -Milliseconds 260
            $after = Get-Options $q.El
            $got = @($after | Where-Object { $_.selected } | ForEach-Object { $_.letter })
            $gotSorted = ($got | Sort-Object) -join ''
            $wantSorted = ($want | Sort-Object) -join ''
            if ($gotSorted -eq $wantSorted) { $ok++; Write-Host "#$n ok $letters" }
            else { $fail += "#$n 回读不符 期望:$wantSorted 实际:$gotSorted" }
        }
        catch { $fail += "#$n " + $_.Exception.Message }
        Start-Sleep -Milliseconds 120
    }
    Write-Host ""
    Write-Host "已答 $ok 题，跳过 $skip 题，失败 $($fail.Count) 题"
    foreach ($f in $fail) { Write-Host "  ! $f" }
}

# 增量校验/修正：只跳到 plan 里点到的题号，读当前选择与期望比对。
#   -Fix 关：只报告哪几题不一致，一个选项都不点
#   -Fix 开：只点不一致的那几题，已经对上的直接跳过
# 用途：这一页之前已经作答过（首题有选择），就不必整页 OCR 重扫，改哪题看哪题。
function Do-Verify([string]$PlanPath, [switch]$Fix) {
    if (-not (Test-Path $PlanPath)) { throw "计划文件不存在: $PlanPath" }
    $plan = [System.IO.File]::ReadAllText((Resolve-Path $PlanPath).Path, [System.Text.Encoding]::UTF8) | ConvertFrom-Json
    $same = 0; $diff = 0; $fixed = 0; $fail = @(); $changed = @()
    $lastJump = -100
    foreach ($p in $plan) {
        $n = [int]$p.n
        $letters = ($p.letters -join '')
        if (-not $letters) { continue }
        if ($n - $lastJump -gt 3 -or $n -lt $lastJump) {
            if (-not (JumpTo $n)) { $fail += "#$n 跳转失败"; continue }
            $lastJump = $n
        }
        try {
            $q = Get-Questions | Where-Object { $_.N -eq $n } | Select-Object -First 1
            if (-not $q) { $fail += "#$n 找不到题目"; continue }
            $want = Parse-Letters $letters
            $wantSorted = ($want | Sort-Object) -join ''
            $before = @((Get-Options $q.El) | Where-Object { $_.selected } | ForEach-Object { $_.letter })
            $beforeSorted = ($before | Sort-Object) -join ''
            if ($beforeSorted -eq $wantSorted) { $same++; continue }   # 已经对上，不点
            $diff++
            if (-not $Fix) { $changed += "#$n cur=$beforeSorted want=$wantSorted"; continue }
            foreach ($o in (Get-Options $q.El)) {
                $shouldBe = $want -contains $o.letter
                if ($shouldBe -eq $o.selected) { continue }
                [void](Set-Selected $o.El $shouldBe)
            }
            Start-Sleep -Milliseconds 260
            $after = @((Get-Options $q.El) | Where-Object { $_.selected } | ForEach-Object { $_.letter })
            $afterSorted = ($after | Sort-Object) -join ''
            if ($afterSorted -eq $wantSorted) { $fixed++; Write-Host "#$n fixed $beforeSorted -> $afterSorted" }
            else { $fail += "#$n 回读不符 期望:$wantSorted 实际:$afterSorted" }
        }
        catch { $fail += "#$n " + $_.Exception.Message }
        Start-Sleep -Milliseconds 120
    }
    if ($Fix) { Write-Host "`n已对上 $same 题，改 $fixed 题，仍不一致 $($diff - $fixed) 题，失败 $($fail.Count) 题" }
    else { Write-Host "`n已对上 $same 题，需要改 $diff 题" }
    foreach ($c in $changed) { Write-Host "  ~ $c" }
    foreach ($f in $fail) { Write-Host "  ! $f" }
}

# 快速探状态：只看当前视野，数已有选择的题 -> 判断这页是不是已经作答过。
# 输出一行 PROBE {json}，给上层判断"要不要整页重扫"。
# 页面文本快照（只读）：批改结果页没有选项控件，看"正确答案/我的答案"只能靠文本
function Do-Text([string]$out) {
    $rows = @()
    foreach ($e in (Get-Flat)) {
        if ($rows.Count -ge 2000) { break }
        try {
            $c = $e.Current
            if ([string]::IsNullOrWhiteSpace($c.Name)) { continue }
            $r = $c.BoundingRectangle
            $rows += [pscustomobject]@{
                type = $c.ControlType.ProgrammaticName
                name = $c.Name
                x    = [int]$r.X
                y    = [int]$r.Y
                w    = [int]$r.Width
                h    = [int]$r.Height
            }
        } catch { }
    }
    [System.IO.File]::WriteAllText((Resolve-Out $out), ($rows | ConvertTo-Json -Depth 4), (New-Object System.Text.UTF8Encoding $false))
}

function Do-Probe {
    $notes = @()
    if (-not $script:Root) {
        try { [void](Get-Root) } catch {
            $notes += $_.Exception.Message
            try {
                [void](Get-RootLoose)
                $notes += '宽松兜底：按进程名挑了窗口（不是答题页也能看文本，但不会点）'
            } catch { }
        }
    }
    if (-not $script:Root) {
        # 拿不到无障碍树（典型：浏览器网页层不开）→ 整页图像识别，产出 ocr.json（多屏，带坐标）
        try { Do-OcrPass 'ocr.json' 8 -360 } catch { $notes += ('图像模式也没成：' + $_.Exception.Message) }
        throw ($notes -join ' ')
    }

    $qs = Get-Questions
    $answered = 0
    foreach ($q in $qs) {
        $sel = @((Get-Options $q.El) | Where-Object { $_.selected })
        if ($sel.Count) { $answered++ }
    }
    $minN = 0; $maxN = 0; $firstSel = ''
    if ($qs.Count) {
        $minN = [int](($qs | Measure-Object -Property N -Minimum).Minimum)
        $maxN = [int](($qs | Measure-Object -Property N -Maximum).Maximum)
        $q1 = $qs | Where-Object { $_.N -eq $minN } | Select-Object -First 1
        if ($q1) {
            $firstSel = @((Get-Options $q1.El) | Where-Object { $_.selected } | ForEach-Object { $_.letter })
            $firstSel = ($firstSel | Sort-Object) -join ''
        }
    }
    # 顺带留一份页面文本快照：批改结果页没有选项控件，只能靠文本看「正确答案/我的答案」
    try { Do-Text 'shots\text.json' } catch { }
    $obj = [pscustomobject]@{
        questions      = $qs.Count
        minN           = $minN
        maxN           = $maxN
        answeredInView = $answered
        firstN         = $minN
        firstSelected  = $firstSel
        notes          = ($notes -join ' ')
    }
    Write-Host ("PROBE " + ($obj | ConvertTo-Json -Compress))
}

# 把当前无障碍树 dump 成 JSON：题目一个都认不出来时用它核对选择器
function Do-Tree([string]$out) {
    # 诊断用：严格能选中就选严格的，选不中（例如选项控件为 0）就退回进程名宽松选一个学习通窗口
    try { [void](Get-Root) } catch { [void](Get-RootLoose) }
    $rows = @()
    foreach ($e in (Get-Flat)) {
        if ($rows.Count -ge 600) { break }
        try {
            $c = $e.Current
            $r = $c.BoundingRectangle
            $rows += [pscustomobject]@{
                type = $c.ControlType.ProgrammaticName
                name = $c.Name
                aid  = $c.AutomationId
                cls  = $c.ClassName
                x    = [int]$r.X
                y    = [int]$r.Y
                w    = [int]$r.Width
                h    = [int]$r.Height
            }
        } catch { }
    }
    $treePath = Resolve-Out $out
    [System.IO.File]::WriteAllText($treePath, ($rows | ConvertTo-Json -Depth 4), (New-Object System.Text.UTF8Encoding $false))
    Write-Host ("tree: {0} 个元素 -> {1}" -f $rows.Count, $treePath)
}

# 找「重做 / 再做一次 / 重新练习」按钮并点它。
# 只在明确调用 redo 时执行；提交/交卷永远是黑名单。
function Do-Redo {
    # 「重做」是显式动作，用宽松取窗口：批改页选项控件很少，过不了严格门槛
    [void](Get-RootLoose)
    $pat = '重做|再做一次|重新做|重新练习|再练|重考|重新答题'
    $log = New-Object System.Collections.Generic.List[string]
    $cands = @()
    foreach ($e in (Get-Flat)) {
        $ct = $e.Current.ControlType.ProgrammaticName
        if ($ct -ne 'ControlType.Button' -and $ct -ne 'ControlType.Hyperlink' -and $ct -ne 'ControlType.Text') { continue }
        $nm = $e.Current.Name
        if ([string]::IsNullOrWhiteSpace($nm)) { continue }
        if ($nm -notmatch $pat) { continue }
        $r = $e.Current.BoundingRectangle
        if ($r.Width -le 0 -or $r.Height -le 0) { continue }
        $cands += [pscustomobject]@{
            name = ($nm -replace '\s+', ' ').Trim(); type = $ct; el = $e
            y = [int]$r.Y; isText = ($ct -eq 'ControlType.Text')
            cx = [int]($r.X + $r.Width / 2); cy = [int]($r.Y + $r.Height / 2)
        }
    }
    if (-not $cands.Count) {
        $log.Add('没找到「重做」按钮')
        Write-Host '没找到「重做」按钮：可能要先点进作业详情，或这一页本来就是可作答状态'
        [System.IO.File]::WriteAllLines((Resolve-Out 'shots\redo.txt'), $log, (New-Object System.Text.UTF8Encoding $false))
        return
    }
    foreach ($c in $cands) { $log.Add("候选: $($c.type) $($c.name) @$($c.cx),$($c.cy)") }
    Write-Host ("候选: " + (($cands | ForEach-Object { "$($_.name)" }) -join ' , '))
    $hit = $cands | Sort-Object isText, y | Select-Object -First 1
    if ($DryRun) {
        $log.Add("dry: 本应点击「$($hit.name)」")
        Write-Host ("dry: 本应点击「" + $hit.name + "」")
        [System.IO.File]::WriteAllLines((Resolve-Out 'shots\redo.txt'), $log, (New-Object System.Text.UTF8Encoding $false))
        return
    }

    # 先走无障碍 Invoke；不行再退回鼠标点击（等价真人点这个坐标）
    $how = ''
    try { $how = Invoke-Element $hit.el } catch { $how = '' }
    if (-not $how) {
        try { [X]::Click($hit.cx, $hit.cy); $how = 'mouse' } catch { $how = '失败:' + $_.Exception.Message }
    }
    $log.Add("点击「$($hit.name)」($how)")
    Start-Sleep -Milliseconds 1200
    Reset-Shot

    # 动作确认弹窗：出现「确定/确认/是」就点它（只在这个流程里做）
    $confirm = @()
    foreach ($e in (Get-Flat)) {
        $ct = $e.Current.ControlType.ProgrammaticName
        if ($ct -ne 'ControlType.Button' -and $ct -ne 'ControlType.Hyperlink') { continue }
        $nm = ($e.Current.Name -replace '\s+', '').Trim()
        if ($nm -notmatch '^(确定|确认|是|继续|立即重做|开始重做)$') { continue }
        $confirm += [pscustomobject]@{ name = $e.Current.Name.Trim(); el = $e }
    }
    if ($confirm.Count) {
        $c = $confirm[0]
        $how2 = ''
        try { $how2 = Invoke-Element $c.el } catch { $how2 = '' }
        $log.Add("确认弹窗：「$($c.name)」($how2)")
        Write-Host "确认弹窗：$($c.name)"
        Start-Sleep -Milliseconds 1500
        Reset-Shot
    } else {
        $log.Add('没有确认弹窗')
    }

    # 记录点了之后页面上还有没有「重做」，方便判断到底进没进作答页
    $still = @()
    foreach ($e in (Get-Flat)) {
        if ($e.Current.ControlType.ProgrammaticName -ne 'ControlType.Hyperlink') { continue }
        $nm = $e.Current.Name
        if ($nm -match $pat) { $still += $nm.Trim() }
    }
    $log.Add('页面仍可见的重做入口: ' + ($(if ($still.Count) { $still -join ',' } else { '无（可能已进作答页）' })))
    [System.IO.File]::WriteAllLines((Resolve-Out 'shots\redo.txt'), $log, (New-Object System.Text.UTF8Encoding $false))
    Write-Host ("已点击「$($hit.name)」($how)")
}

function Do-Answer {
    $scan = Do-Scan
    if (-not $scan.Count) { return '视野内没有可处理的题' }

    $bankPath = Resolve-Repo $Bank
    if (-not $bankPath -or -not (Test-Path $bankPath)) { throw "题库文件不存在: $bankPath" }
    $rawText = [System.IO.File]::ReadAllText((Resolve-Path $bankPath).Path, [System.Text.Encoding]::UTF8)
    $raw = $rawText | ConvertFrom-Json
    $items = if ($raw.items) { $raw.items } else { $raw }

    $tmpIn = Resolve-Out 'shots\_match_in.json'
    $tmpOut = Resolve-Out 'shots\_match_out.json'
    $payload = @{ items = @($items); questions = @($scan) } | ConvertTo-Json -Depth 8
    [System.IO.File]::WriteAllText($tmpIn, $payload, (New-Object System.Text.UTF8Encoding $false))

    # 这个动作需要仓库里本不带的 tools/match-run.mjs（核心层走 lib/match.js，不需要它）
    $matchRun = Resolve-Repo 'tools\match-run.mjs'
    if (-not (Test-Path $matchRun)) {
        throw "answer 动作需要 match-run.mjs（$matchRun），本仓库没有带它。要走题库匹配请用 run / apply。"
    }
    & node $matchRun $tmpIn $tmpOut | Out-Host
    if (-not (Test-Path $tmpOut)) { throw '匹配脚本没有产出结果' }
    $res = ([System.IO.File]::ReadAllText($tmpOut, [System.Text.Encoding]::UTF8) | ConvertFrom-Json).results

    $report = @()
    foreach ($r in $res) {
        $picked = if ($r.clicks.Count) { $r.clicks -join '' } else { '-' }
        $line = "#$($r.n) [$($r.status) $($r.score)] -> $picked  $($r.note)"
        Write-Host $line
        $report += $line
        if ($r.status -eq 'hit' -and $r.clicks.Count) {
            if ($DryRun) {
                Write-Host "   (dry-run) 本应点第 $($r.n) 题的 $picked"
            } else {
                $done = Do-Click -N $r.n -Letters ($r.clicks -join '')
                Write-Host "   点击: $done"
                Start-Sleep -Milliseconds 250
            }
        }
    }
    return ($report -join "`n")
}

# ---------------- 主观题 / 填空题（文本作答） ----------------

# 找主观题窗口：学习通客户端 / 标题带「学习通」的窗口优先，其次浏览器答题页。
# 不随便回退到前台任意窗口——填错地方比没填更糟。
function Get-SubjWindow {
    if ($Hwnd -ne 0) { return [IntPtr]$Hwnd }
    $browserRe = '^(msedge|chrome|brave|firefox|360se|qqbrowser|sogou)'
    $isQuiz = {
        param($h)
        $proc = Get-ProcName $h
        if ($proc -match '^(cxstudy|xuexi|chaoxing)') { return $true }
        $title = [X]::Title($h)
        return ($title -match '学习通|超星|作业作答')
    }
    $isBrowser = { param($h) (Get-ProcName $h) -match $browserRe }
    $quizBest = [IntPtr]::Zero; $quizArea = 0
    $webBest = [IntPtr]::Zero; $webArea = 0
    foreach ($h in [X]::All()) {
        if (-not [X]::IsWindowVisible($h)) { continue }
        $r = [X]::Rect($h)
        if ($r.Left -le -10000 -or $r.Top -le -10000) { continue }
        $w = $r.Right - $r.Left; $ht = $r.Bottom - $r.Top
        if ($w -lt 600 -or $ht -lt 400) { continue }
        $a = $w * $ht
        if (& $isQuiz $h) {
            if ($a -gt $quizArea) { $quizBest = $h; $quizArea = $a }
        } elseif (& $isBrowser $h) {
            if ($a -gt $webArea) { $webBest = $h; $webArea = $a }
        }
    }
    if ($quizBest -ne [IntPtr]::Zero) { return $quizBest }
    if ($webBest -ne [IntPtr]::Zero) { return $webBest }
    throw '没找到学习通/浏览器答题窗口：把答题页切到前台再试，或者显式传 -Hwnd'
}

# 屏幕截图（先把窗口抢到前台后再截，避免截到压在上面的窗口）
function Get-SubjBitmap($h) {
    $r = [X]::Rect($h)
    $w = $r.Right - $r.Left; $ht = $r.Bottom - $r.Top
    if ($w -le 0 -or $ht -le 0) { throw '目标窗口尺寸为 0，可能最小化了' }
    $bmp = New-Object System.Drawing.Bitmap($w, $ht)
    $g = [System.Drawing.Graphics]::FromImage($bmp)
    $g.CopyFromScreen($r.Left, $r.Top, 0, 0, (New-Object System.Drawing.Size($w, $ht)))
    $g.Dispose()
    return $bmp
}

function Do-SubjRead([string]$out) {
    $h = Get-SubjWindow
    if (-not [X]::ForceFore($h)) { throw ("目标窗口没能切到前台（当前前台 hwnd=$([X]::Foreground())），拒绝读题") }
    Start-Sleep -Milliseconds 350
    $r = [X]::Rect($h)
    $bmp = Get-SubjBitmap $h
    try {
        $lines = @(Ocr-Layout $bmp)
        if ($KeepShot) {
            $png = Resolve-Out 'shots\subj.png'
            $dir = Split-Path -Parent $png
            if ($dir -and -not (Test-Path $dir)) { New-Item -ItemType Directory -Force $dir | Out-Null }
            $bmp.Save($png, [System.Drawing.Imaging.ImageFormat]::Png)
        }
        $obj = [pscustomobject]@{
            win   = [pscustomobject]@{ x = $r.Left; y = $r.Top; w = ($r.Right - $r.Left); h = ($r.Bottom - $r.Top) }
            title = [X]::Title($h)
            proc  = (Get-ProcName $h)
            lines = $lines
        }
        $path = Resolve-Out $out
        [System.IO.File]::WriteAllText($path, ($obj | ConvertTo-Json -Depth 6), (New-Object System.Text.UTF8Encoding $false))
        Write-Host ("subjread: {0} 行 -> {1}" -f $lines.Count, $path)
    } finally { $bmp.Dispose() }
}

# 从上次读题（subj.json）的 OCR 结果里找编辑区：工具栏（段落/字体/字号/16px）下方。
# 找不到就要求显式给坐标——纯填空框的页面本来也没有富文本工具栏。
function Get-SubjAutoPoint {
    $p = Resolve-Out 'subj.json'
    if (-not (Test-Path $p)) { throw '还没读过题，无法自动定位答题框：先跑一次 subjread，或者显式给 x、y' }
    $data = [System.IO.File]::ReadAllText($p, [System.Text.Encoding]::UTF8) | ConvertFrom-Json
    $lines = @($data.lines)
    if (-not $lines.Count) { throw '上次读题没有识别到文字，无法自动定位答题框' }
    $toolbar = @($lines | Where-Object { ([string]$_.t) -match '段落|字体|字号|16px' })
    if ($toolbar.Count) {
        $minX = ($toolbar | ForEach-Object { [int]$_.x } | Measure-Object -Minimum).Minimum
        $maxY = ($toolbar | ForEach-Object { ([int]$_.y + [int]$_.h) } | Measure-Object -Maximum).Maximum
        return @{ x = [int]($minX + 40); y = [int]($maxY + 60) }
    }
    $hint = @($lines | Where-Object { ([string]$_.t) -match '作答|答案|请输入|输入' })
    if ($hint.Count) {
        $minX = ($hint | ForEach-Object { [int]$_.x } | Measure-Object -Minimum).Minimum
        $maxY = ($hint | ForEach-Object { ([int]$_.y + [int]$_.h) } | Measure-Object -Maximum).Maximum
        return @{ x = [int]($minX + 20); y = [int]($maxY + 80) }
    }
    throw '上次读题的 OCR 结果里找不到编辑器，请显式给 x、y（窗口相对坐标，点在输入框内部）'
}

function Send-SubjText([string]$text) {
    $sent = 0
    foreach ($ch in $text.ToCharArray()) {
        if ($ch -eq "`r") { continue }
        if ($ch -eq "`n") {
            [SK]::Down(0x0D, 0x1C); Start-Sleep -Milliseconds 30; [SK]::Up(0x0D, 0x1C)
            Start-Sleep -Milliseconds 40
            continue
        }
        if ([SK]::TypeChar($ch) -eq 2) { $sent++ }
        Start-Sleep -Milliseconds 18
    }
    return $sent
}

# plan: { fields: [{ text, x?, y?, clear? }] }；x/y 是窗口相对坐标，缺省时用 subj.json 自动定位。
function Do-SubjFill([string]$planPath) {
    $abs = Resolve-Out $planPath
    if (-not (Test-Path $abs)) { throw "填充清单不存在: $abs" }
    $plan = ([System.IO.File]::ReadAllText($abs, [System.Text.Encoding]::UTF8) | ConvertFrom-Json)
    $h = Get-SubjWindow
    $r = [X]::Rect($h)
    $items = if ($null -ne $plan.fields) { @($plan.fields) } else { @($plan) }
    $dry = ([bool]$DryRun) -or ([bool]$plan.dryRun)
    $auto = $null
    $points = @()
    foreach ($it in $items) {
        $txt = [string]$it.text
        if (-not $txt.Trim()) { continue }
        if ($null -ne $it.x -and $null -ne $it.y) {
            $relX = [int]$it.x; $relY = [int]$it.y
        } else {
            if ($null -eq $auto) { $auto = Get-SubjAutoPoint }
            $relX = [int]$auto.x; $relY = [int]$auto.y
        }
        $absX = $r.Left + $relX; $absY = $r.Top + $relY
        if ($absX -lt $r.Left -or $absX -gt $r.Right -or $absY -lt $r.Top -or $absY -gt $r.Bottom) {
            throw ("落点窗口内 ($relX,$relY) 超出目标窗口，拒绝点击")
        }
        $clear = if ($null -ne $it.clear) { [bool]$it.clear } else { $true }
        $points += [pscustomobject]@{ text = $txt; absX = $absX; absY = $absY; relX = $relX; relY = $relY; clear = $clear }
    }
    if (-not $points.Count) { Write-Host '填充清单是空的'; return }
    if ($dry) {
        foreach ($p in $points) { Write-Host ("dry: 将点击窗口内 ({0},{1})，输入 {2} 字" -f $p.relX, $p.relY, $p.text.Length) }
        return
    }
    if (-not [X]::ForceFore($h)) { throw ("目标窗口没能切到前台（当前前台 hwnd=$([X]::Foreground())），拒绝输入") }
    Start-Sleep -Milliseconds 350
    $info = @()
    foreach ($p in $points) {
        [X]::Click($p.absX, $p.absY)
        Start-Sleep -Milliseconds 350
        if ($p.clear) {
            [SK]::Down(0x11, 0x1D); [SK]::Down(0x41, 0x1E); Start-Sleep -Milliseconds 40
            [SK]::Up(0x41, 0x1E); [SK]::Up(0x11, 0x1D); Start-Sleep -Milliseconds 150
            [SK]::Down(0x08, 0x0E); Start-Sleep -Milliseconds 40; [SK]::Up(0x08, 0x0E)
            Start-Sleep -Milliseconds 250
        }
        $sent = Send-SubjText $p.text
        Start-Sleep -Milliseconds 300
        $info += [pscustomobject]@{ x = $p.relX; y = $p.relY; chars = $sent; wanted = $p.text.Length }
    }
    Start-Sleep -Milliseconds 900
    $bmp = Get-SubjBitmap $h
    try { $lines = @(Ocr-Layout $bmp) } finally { $bmp.Dispose() }
    $obj = [pscustomobject]@{
        win    = [pscustomobject]@{ x = $r.Left; y = $r.Top; w = ($r.Right - $r.Left); h = ($r.Bottom - $r.Top) }
        title  = [X]::Title($h)
        proc   = (Get-ProcName $h)
        fields = $info
        lines  = $lines
    }
    $out = if ($OutJson) { $OutJson } else { 'subjfill.json' }
    $path = Resolve-Out $out
    [System.IO.File]::WriteAllText($path, ($obj | ConvertTo-Json -Depth 6), (New-Object System.Text.UTF8Encoding $false))
    $total = ($info | ForEach-Object { [int]$_.chars } | Measure-Object -Sum).Sum
    Write-Host ("subjfill: {0} 处 / {1} 字 -> {2}" -f $info.Count, $total, $path)
}

# ---------------- 入口 ----------------

# 只清过期的（默认 24 小时，截图 2 小时），别把正在用的中间结果删了
Clear-StaleArtifacts

$script:PrevForeground = [X]::Foreground()
try {
switch ($Action) {
    'scan' {
        $r = Do-Scan
        $outPath = $null
        if ($OutJson) {
            $outPath = Resolve-Out $OutJson
            $json = $r | ConvertTo-Json -Depth 6
            [System.IO.File]::WriteAllText($outPath, $json, (New-Object System.Text.UTF8Encoding $false))
        }
        $i = 0
        foreach ($q in $r) {
            $i++
            $opts = ($q.options | ForEach-Object { "$($_.letter) $($_.text)" }) -join ' | '
            Write-Host ("[{0}] #{1} {2} :: {3}" -f $i, $q.n, $q.type, $q.stem)
            Write-Host ("     " + $opts)
        }
        Write-Host "`n共 $($r.Count) 题在视野内 -> $outPath"
    }
    'click' {
        Write-Host (Do-Click)
    }
    'goto' {
        Write-Host (Do-Goto)
    }
    'dump' {
        $qs = Get-Questions
        Write-Host "questions: $($qs.Count)"
    }
    'answer' {
        [void](Do-Answer)
    }
    'pass' {
        $sw = [System.Diagnostics.Stopwatch]::StartNew()
        $p = Do-Pass $From $To
        $sw.Stop()
        $outPath = Resolve-Out $OutJson
        $json = $p.items | ConvertTo-Json -Depth 6
        [System.IO.File]::WriteAllText($outPath, $json, (New-Object System.Text.UTF8Encoding $false))
        Write-Host ("单向下滚 {0} 屏，收齐 {1} 题（{2}-{3}），补扫 {4} 题，步长 {5}%，用时 {6:N1}s" -f $p.rounds, $p.items.Count, $From, $To, $p.recovered, $p.stepPct, ($sw.ElapsedMilliseconds / 1000))
        Write-Host ("编号方式: " + $(if ($p.labelMode) { '题号（Group 名字）' } else { '按出现顺序（页面没有题号标签）' }))
        if ($p.missing.Count) { Write-Host "仍然缺: $($p.missing -join ',')" } else { Write-Host "覆盖率: 100% -> $outPath" }
        if ($p.gapHint) { Write-Host ("步长分析: " + $p.gapHint) }
        # 一题都没认出来，多半是页面结构变了：把无障碍树 dump 一份，方便核对选择器
        if ($p.items.Count -eq 0) { Do-Tree 'shots\tree.json' }
    }
    'redo' {
        Do-Redo
    }
    'tree' {
        Do-Tree $(if ($OutJson) { $OutJson } else { 'shots\tree.json' })
    }
    'windows' {
        Do-Windows
    }
    'sweep' {
        $r = Do-Sweep $From $To
        $outPath = Resolve-Out $OutJson
        $json = $r | ConvertTo-Json -Depth 6
        [System.IO.File]::WriteAllText($outPath, $json, (New-Object System.Text.UTF8Encoding $false))
        $missing = @()
        for ($i = $From; $i -le $To; $i++) { if (-not ($r | Where-Object { $_.n -eq $i })) { $missing += $i } }
        Write-Host "扫到 $($r.Count) 题（$From-$To）-> $outPath"
        if ($missing.Count) { Write-Host "缺: $($missing -join ',')" }
    }
    'apply' {
        Do-Apply $Plan
    }
    'verify' {
        Do-Verify $Plan
    }
    'fix' {
        Do-Verify $Plan -Fix
    }
    'probe' {
        Do-Probe
    }
    'ocr' {
        Do-Ocr $(if ($OutJson) { $OutJson } else { 'ocr.json' })
    }
    'subjread' {
        Do-SubjRead $(if ($OutJson) { $OutJson } else { 'subj.json' })
    }
    'subjfill' {
        if (-not $Plan) { throw 'subjfill 需要 -Plan（JSON 文件）' }
        Do-SubjFill $Plan
    }
    'ocrpass' {
        Do-OcrPass $(if ($OutJson) { $OutJson } else { 'ocr.json' }) $N $From
    }
    'clickat' {
        Do-ClickAt $X $Y
    }
    'clicks' {
        Do-ClickList $Plan
    }
    'clean' {
        Clear-AllArtifacts
    }
}
} finally {
    # 扫描/填充完把原来的窗口（通常是 DSH）切回来，别把用户留在学习通窗口里
    if ($script:PrevForeground -ne [IntPtr]::Zero) {
        try {
            if ([X]::IsWindowVisible($script:PrevForeground)) {
                [void][X]::ForceFore($script:PrevForeground)
            }
        } catch { }
    }
}

# 默认不留截图：窗口里可能是别的内容，截图落盘就是隐私残留。要留证据再加 -KeepShot
if (-not $KeepShot) {
    $dir = Split-Path -Parent (Resolve-Out $Shot)
    if ($dir -and (Test-Path $dir)) {
        Get-ChildItem (Join-Path $dir '*.png') -ErrorAction SilentlyContinue | Remove-Item -Force -ErrorAction SilentlyContinue
    }
}
