# 记忆本 · Memory Notebook

一扇专门用来**看懂、翻找和写下记忆**的本地桌面记事本。

它不把 Markdown 直接丢给你编辑，而是把记忆库摊开成三栏：左边是结构地图，中间是记忆卡片，右边是正文或阅读指南。正式记忆只读；新想法先写进收件箱，整理前先看官方 `dry-run` 预览，再由你确认入库。

![记忆本主界面（合成演示数据）](docs/preview-public.png)

> 当前版本 v1.0.2 · Windows x64 · MIT License。单文件构建约 1.90 MiB，界面使用原生 HTML/CSS/JS，无前端框架、无 CDN、无遥测。

## 它能做什么

- **一眼看懂结构**：左侧按决策、教训、日志、项目笔记、库档案分组，再按主题或年月展开；顶部「记忆地图」直接给出数量与分布。
- **找得到内容**：按标题、正文、标签或主题搜索；`Ctrl + K` 聚焦搜索，`N` 写新记忆，`Esc` 清空搜索或关闭弹窗。
- **放心读**：卡片点开后在右侧显示渲染后的正文、来源、标签、主题、项目、日期、把握程度和到期待复核提醒。正式记忆没有编辑框，界面不会绕过 `mem.py` 的校验、索引与历史记录。
- **轻松写**：选类型（决策 / 教训 / 日志）、填标题正文，可选主题、项目、标签和把握程度，保存进收件箱。
- **先预览再入库**：收件箱里点「整理入库」，先展示 `mem.py consolidate --dry-run` 的真实输出，确认后才执行并重新读取正式记忆。
- **只读体检**：左上角记忆库徽标运行只读的 `mem.py verify`，展示校验结果。
- **换个记忆库**：点右上角记忆库位置 →「切换」，选同时含有 `memory/` 和 `scripts/mem.py` 的文件夹；校验和试读通过后才记住新位置并切换，下次启动仍然生效。
- **设置一眼看清**：右上角齿轮打开「设置记忆本」，直接看到应用数据目录、正在读写的记忆库、当前 Python 路径及来源；记忆库和 Python 都能在这里切换。
- **Python 自动找到并记住**：依次从 `MEMORY_NOTEBOOK_PYTHON`、上次记住的位置、`PATH`、Windows 注册表、`D:\tools` 和常见安装目录寻找 Python 3；首次找到后写入应用自己的偏好文件，下次启动不用重选。也可以在设置里手动选择 `python.exe`，或点「自动查找」重新探测；选择取消、文件无效时会留在设置里说明原因，不破坏当前可用环境。
- **便携目录**：应用偏好、日志、WebView2 缓存、单文件运行资源都在应用数据目录，不放进记忆库；数据目录可用 `MEMORY_NOTEBOOK_DATA_DIR` 指定，便于整体搬移或备份。

## 下载与启动

前往 [Releases](../../releases/latest) 下载 `MemoryNotebook-1.0.2-win-x64.exe`。它是单个可执行文件，放到任意目录即可，不需要安装器。

运行前提：

- Windows 10/11 x64；
- .NET Framework 4.8（Windows 10/11 通常自带）；
- Microsoft Edge WebView2 Runtime（Win11 通常已自带）；
- 写笔记和运行体检需要 Python 3（读取界面本身不调用 Python）。

记忆库位置按以下优先级决定：`MEMORY_NOTEBOOK_ROOT` 环境变量 → 上次在界面里成功切换的位置 → 默认「文档」目录下的 `MemoryVault`。首次启动时可以用环境变量指定已有记忆库：

```powershell
$env:MEMORY_NOTEBOOK_ROOT   = 'D:\my-vault'
$env:MEMORY_NOTEBOOK_PYTHON = 'C:\Python312\python.exe'
$env:MEMORY_NOTEBOOK_AUTHOR = 'human:your-name'
.\MemoryNotebook-1.0.2-win-x64.exe
```

- `MEMORY_NOTEBOOK_PYTHON` 未设置时，会按「记住的位置 → `PATH` → Windows 注册表 → `D:\tools` → 常见安装目录」寻找可用的 Python 3，找到后记住；也可以直接设置该变量（环境变量优先，设置界面会提示）。
- `MEMORY_NOTEBOOK_AUTHOR` 未设置时，来源写为 `human:<Windows 用户名>（记忆本）`。
- `MEMORY_NOTEBOOK_DATA_DIR` 未设置时，应用数据默认跟着程序目录走：程序放在 `D:\MemoryNotebook\app\` 时数据在同级目录 `D:\MemoryNotebook\data\`；程序放在普通文件夹时使用该文件夹下的 `MemoryNotebook.data\`。偏好写到 `preferences.json`，日志在 `logs\host.log`，WebView2 缓存在 `WebView2\`，单文件运行资源在 `runtime\<内容哈希>\`，都不会写进记忆库。

### 在界面里切换记忆库位置

右上角显示当前记忆库路径，点它再点「切换」，选择有效的记忆库文件夹。程序先校验目录、试读新库，成功后才把位置写入应用数据目录的 `preferences.json`（原子替换，和记住的 Python 路径互不覆盖）并切换到新库；取消、选错或读取失败时保留原位置，不改动任何记忆文件。切换后库是否健康仍以左下角的 `mem.py verify` 结果为准。

`MEMORY_NOTEBOOK_ROOT` 始终优先级最高：如果启动时设置了它，在界面里切换只会临时生效，下次启动仍会回到环境变量指定的位置，界面会明确提示。希望新选的位置长期生效时，启动前不要设置该环境变量。

### 接入你自己的记忆库

记忆本是记忆库的前端宿主，不附带 `mem.py` 引擎。它要求目标目录里已有 `memory/` 和 `scripts/mem.py`，并且该 CLI 支持 `verify`、`add --stdin-json`、`consolidate --dry-run`、`consolidate`。目录约定、frontmatter 字段与调用契约见 [docs/MEMORY-FORMAT.md](docs/MEMORY-FORMAT.md)。

## 安全与边界

- **正式库只读**：浏览、搜索、复制正文都不写记忆文件。
- **写入只走官方通道**：保存草稿调用 `mem.py add`，整理调用 `mem.py consolidate`；界面不直接拼写正式 Markdown。
- **整理没有全局回滚**：上游 CLI 中途失败可能已有部分落盘，因此确认屏会明确告知，并在确认前只调用 `--dry-run`。
- **草稿和正式记忆分开**：保存成功只代表进了收件箱。
- **本地优先**：应用不发起外部网络请求，不上传记忆；WebView2 进程只加载本地虚拟域名 `https://memorynotebook.local`。
- **一处已知边界**：若上游 `mem.py` 用「日期 + 主题」生成 uid，同日同主题跨类型可能出现 uid 冲突。界面会在体检里如实显示失败，不会掩盖。

## 从源码构建

仓库不需要 npm、NuGet 还原或 .NET SDK，只需要 Windows 自带的 .NET Framework 4.8 C# 编译器；第三方 DLL 与许可证已随仓库提供。

```powershell
# 常规构建 -> build/app/
powershell -NoProfile -ExecutionPolicy Bypass -File scripts/build.ps1

# 单文件构建 -> build/single/MemoryNotebook.exe
powershell -NoProfile -ExecutionPolicy Bypass -File scripts/build.ps1 -SingleFile
```

单文件版完整内嵌了托管库、原生 loader、图标与静态前端；唯一的系统外部依赖是 WebView2 Evergreen Runtime。

## 测试

后端冒烟测试只应指向干净记忆库的**一次性临时副本**，脚本会真实调用 `add` 与 `consolidate`，请避免使用已有待整理草稿的库副本：

```powershell
powershell -NoProfile -ExecutionPolicy Bypass -File tests/backend-smoke.ps1 `
  -Root "C:\path\to\disposable-vault-copy" -Python "C:\Python312\python.exe"
```

前端无头验收使用协议忠实的本地 mock，不接触真实记忆库；它需要 Node.js 24 和本机 Edge：

```powershell
$env:MEMORY_NOTEBOOK_RUN_TEMP = "C:\path\to\ui-artifacts"
$env:MEMORY_NOTEBOOK_EDGE = "C:\Program Files (x86)\Microsoft\Edge\Application\msedge.exe"
# 可选：指向独立构建输出，不覆盖项目内的 build/app
$env:MEMORY_NOTEBOOK_WWWROOT = "D:\path\to\build\app\wwwroot"
node tests/ui-smoke.mjs
```

测试输出、浏览器 profile 与截图全部写入 `MEMORY_NOTEBOOK_RUN_TEMP`，不会写进仓库。

## 目录

| 路径 | 内容 |
| --- | --- |
| [src/Core](src/Core) | C# 记忆库适配：扫描 Markdown、解析 frontmatter、校验草稿、调用 `mem.py` |
| [src/App](src/App) | WinForms 宿主：窗口、单文件引导、WebView2 虚拟域名与消息桥 |
| [wwwroot](wwwroot) | 原生三栏界面：HTML / CSS / JavaScript |
| [scripts/build.ps1](scripts/build.ps1) | 常规构建与 `-SingleFile` 离线构建 |
| [tests](tests) | 后端冒烟测试与无头 UI 验收（脚本内为合成演示数据） |
| [lib](lib) | 随仓库分发的 Newtonsoft.Json 与 WebView2 SDK |
| [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md) | 宿主、消息边界、单文件资源与失败策略 |
| [docs/MEMORY-FORMAT.md](docs/MEMORY-FORMAT.md) | 记忆库目录、frontmatter 与 CLI 契约 |
| [licenses](licenses) 与 [THIRD_PARTY_NOTICES.md](THIRD_PARTY_NOTICES.md) | 第三方许可证与上游归属 |

## 许可证与致谢

本项目自有代码以 [MIT License](LICENSE) 开源。WinForms / WebView2 宿主骨架与应用清单改编自 ZERO VAULT（Copyright © 2026 ZERO VAULT contributors，MIT），其许可证保留在 [licenses/zero-vault-LICENSE.txt](licenses/zero-vault-LICENSE.txt)。Newtonsoft.Json 与 Microsoft Edge WebView2 SDK 的许可证同样保留在 `licenses/`，详见 [THIRD_PARTY_NOTICES.md](THIRD_PARTY_NOTICES.md)。

欢迎提 Issue 和 PR。反馈问题时请不要粘贴真实记忆内容、个人路径或任何凭据。
