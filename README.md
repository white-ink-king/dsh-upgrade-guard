# dsh-upgrade-guard

[![checks](https://github.com/white-ink-king/dsh-upgrade-guard/actions/workflows/ci.yml/badge.svg)](https://github.com/white-ink-king/dsh-upgrade-guard/actions/workflows/ci.yml)

DSH 升级前的插件兼容性预检与隔离。

DSH 每次升级都会重新检查已装插件是否接受新版本，检查不通过的第三方插件会让应用起不来。兼容性守卫把这个检查提前：在更新**之前**看清哪些插件会被新版本拒绝，把有冲突的第三方插件先关掉；升级完成后打开应用，它会自动复查并恢复已经兼容的插件。

- 判定规则与 DSH 启动准入逐条一致（`engines.dsh` 优先，否则所有 `@deepseek-ai/dsh*` peer 必须满足，预发布版本参与比较）。
- 关闭动作走插件管理器自身的 `setBundleEnabled`，等价于在插件页手动关掉，不改 profile 文件。
- 随 DSH 安装的包与守卫自身永不被自动关闭；未声明版本要求的插件只标「未知 / 未声明要求」，不会被误关；冲突但未启用的插件会注明不会被关闭。

界面在「设置 → 插件 → 兼容性」标签页。详细说明见 [docs/DETAIL.zh.md](docs/DETAIL.zh.md)（[English](docs/DETAIL.md)）。

![兼容性预检：13 个插件的结论，冲突 1 个，右上角可一键关闭](docs/images/preflight.png)

## 安装

插件市场里搜索 `dsh-upgrade-guard` 直接安装（npm 上已发布 0.1.2）；或在插件管理器里按包名 `dsh-upgrade-guard` 从 npm 安装；或从源码安装（开发用）：

1. `install_bundle`，`target` 指向本目录绝对路径。安装即生效（返回 `application: applied`），网页刷新一次就能看到新标签页，不用重启 DSH。
2. 改完代码重新安装时，先 `remove_bundle`（`target` 填包名 `dsh-upgrade-guard`），再 `install_bundle`——已安装状态下 `install_bundle` 会返回 `already-installed`。改用 `set_bundle` 关开是**不够**的：链接安装下模块由 Node 的 ESM 缓存持有，开关只重组配置、不会重新 import。是否真的加载了新代码，看配置档 `upgrade-guard.state.json` 里 `lastBootAt` 有没有更新即可。

要求：DSH `>=0.2.2-rc.3 <0.4.0`（写在 `engines.dsh`）。

## 结构

| 文件 | 作用 |
| --- | --- |
| `index.js` | Host 半侧：读配置档 manifest、判定、隔离/恢复、更新后复查、注册 HTTP 路由 |
| `compat.js` | 兼容判定，逐条对齐 `@deepseek-ai/dsh-app-boot` 的启动准入规则 |
| `targets.js` | 找桌面版 `app-update.yml`、拼更新源地址、抓候选版本 |
| `client.js` | 插件页「兼容性」标签页（React，主题 token，内联中英文案） |
| `vendor/semver/` | 内置的 semver 7.8.6（ISC），见下 |
| `cordis.patch.yml` | bundle patch，插入 id 为 `upgrade-guard` 的行 |
| `scripts/` | 运维脚本：`repair-runtime.ps1` 修复更新后丢失的 pnpm 运行时路径 |
| `docs/` | 插件详情页文档 |

### 为什么内置 semver

配置档安装本地目录时用的是链接（`link:D:/...`），Node 按真实路径解析依赖，声明的 `dependencies.semver` 不会被装到本目录，`import 'semver'` 会报 `ERR_MODULE_NOT_FOUND`。把 semver 放在 `vendor/` 下并用相对路径导入后，无论链接安装还是打包安装都能解析。

### 发现新装插件的时机

判定不复用任何缓存：`GET /api/upgrade-guard/state` 每次都重新读配置档 `package.json` 与各包 manifest，所以「装了新插件要不要重启」这个问题的答案是——不需要，下一次请求就能看到。为了不必手点刷新，`client.js` 在标签页可见时每 5 秒轮询一次，并在窗口重新获得焦点、标签页重新可见时立刻重拉；配置档里出现此前没见过的包时，`evaluate()` 会通过 `trackInstalled()` 在 `evaluation.added` 里返回它们并写一条记录。跨进程（另一个标签页、市场、命令行）安装的插件，最迟 5 秒后出现在表格里。

## 自测

一条命令跑全部六个脚本（`npm test`）：

```powershell
.\test\run-tests.ps1
```

脚本按以下顺序解析环境，不需要改文件：`DSH_NODE_EXECUTABLE` → `%LOCALAPPDATA%\Programs\DeepSeek Harness\DeepSeek Harness.exe` → `%ProgramFiles%\DeepSeek Harness\DeepSeek Harness.exe`；`DSH_INSTALL_DIR` 则由可执行文件位置推出（`resources\app.asar\dsh\...` 或 `resources\app\dsh\...`）；`DSH_PROFILE_DIR` 默认 `%USERPROFILE%\.dsh\profiles\desktop`。三者都可以用环境变量覆盖，缺了会给出明确报错。

不要直接 `& $node test/parity.js` 看结果：Electron 在 Windows 上是 GUI 子系统程序，即使 `ELECTRON_RUN_AS_NODE=1`，它的 stdout 也不可靠地接到控制台——命令会静默返回，输出要么丢失要么串到后面几条命令里。`run-tests.ps1` 用 `-RedirectStandardOutput` 落到临时文件再打印，就是为了绕开这一点。

六个脚本各自验证的东西：

| 脚本 | 内容 |
| --- | --- |
| `test/static.js` | 仓库级检查：exports 指向存在的文件、client 不导入 Host 包、无本机路径泄露 |
| `test/pack.js` | 打包清单：`npm pack --dry-run` 应包含与不该包含的文件 |
| `test/parity.js` | 与安装内真实 `app-boot` 判定逐例对比（含合成边界），本机 267 例 |
| `test/logic.js` | 假 profile + 假 pluginManager，跑隔离/恢复/更新后复查/新装插件纳入 |
| `test/client.js` | 按 ModuleLoader 方式加载 `client.js`，检查标签页注册 |
| `test/smoke.js` | 更新源定位与 YAML 解析 |

`test/logic.js` 只在 `_tmp/guard-fixture/` 下建临时配置档，不会动真实 profile。

## 故障排查

### 更新后装不上、卸不掉插件：`Cannot find module ...\pnpm.mjs`

桌面版每次安装或卸载插件都会调用安装目录里的 pnpm：

```
<安装目录>\resources\runtime\primary-runtime\dependencies\pnpm\bin\pnpm.mjs
```

有些桌面更新会把 `resources\runtime` 建成空目录，真实运行时留在 `%USERPROFILE%\.dsh\dsh-runtimes\dsh-primary-runtime`。于是操作停在

```
Error: Cannot find module '...\resources\runtime\primary-runtime\dependencies\pnpm\bin\pnpm.mjs'
code: 'MODULE_NOT_FOUND'
```

界面上就是一个「卸载失败」的弹窗，而插件往往已经被从 `bundles` 里摘掉、依赖和 `node_modules` 还留着。

一条命令修好：

```powershell
.\scripts\repair-runtime.ps1
```

脚本自己找安装目录（`-InstallDir` → `DSH_INSTALL_DIR` → 正在运行的进程 → 默认安装路径）和运行时（`%USERPROFILE%\.dsh\dsh-runtimes\*` 里第一个带 pnpm 的），然后用目录联接把两边接上，并检查 `pnpm.mjs` 是否可达。手动等价：

```powershell
cmd /c mklink /J "D:\intelligent_tools\DeepseekHarness\resources\runtime\primary-runtime" "%USERPROFILE%\.dsh\dsh-runtimes\dsh-primary-runtime"
Test-Path "D:\intelligent_tools\DeepseekHarness\resources\runtime\primary-runtime\dependencies\pnpm\bin\pnpm.mjs"
```

几点注意：

- 脚本只在目标缺失或为空目录时动手，遇到有内容的真实目录会停手报错；不会改动运行时本体。
- 不需要重启 DSH：pnpm 是每次操作时按路径解析的。
- 这不是一次性的：`resources\runtime` 每次更新都可能被重建。下次装/卸插件再报这个错，先跑一遍脚本。
- 订阅式安装（`link:`）的插件目录结构不影响这一点——报错来自安装器本身，与本插件无关。

## 约束

- 不能 import 任何 `@deepseek-ai/*` 运行时包（配置档里没有）；判定规则只能自带实现，且必须与 app-boot 一致（parity 测试守着这一点）。
- Client 侧不能 import `@deepseek-ai/dsh-client-*`，React 从 `require('react')` 取。
- 关闭插件只走 `pluginManager.setBundleEnabled`，不直接改 profile 的 `package.json` / `cordis.patch.yml`。
- 永不自动关闭解析到 DSH 安装目录里的包（它们随 DSH 发布）与自身；用户自己装的 `@deepseek-ai/*` 插件不受此保护——是否「随 DSH 提供」看解析位置，不看包名前缀。
- 随 DSH 提供的包只与**当前运行版本**比较，结论标为 `shipped`、不计入冲突统计：它们常把 peer 精确钉在当前版本（`dsh-web-app` 要求 `@deepseek-ai/dsh-shell-env: 0.2.2-rc.3`），拿目标版本去比必然误报，而升级会把这些包整体换掉。

## 安全

- 所有 HTTP 路由注册在 DSH 的认证连接服务上（`connection.fetch`），路径前缀 `/api/upgrade-guard/`，未认证请求在到达处理器前就返回 401。
- 关闭/恢复只调用 `pluginManager.setBundleEnabled`，不接受任意包名：名字必须出现在当前判定结果里，且通过「已启用 / 非随 DSH 提供 / 非自身」检查。
- 状态文件写在配置档目录 `upgrade-guard.state.json`，不含任何凭据或用户数据；每次写入前会重读一次，避免两个 DSH 窗口互相覆盖对方的隔离记录。
- 一次请求最多处理 200 个包名并自动去重，防止一次调用触发上百次插件重载。
- 「读取更新源」只请求两个固定地址：桌面版 `app-update.yml` 里的 feed，以及 `registry.npmjs.org` 的 dist-tags；且出站请求走主机白名单（仅 https）。用内网镜像时，把域名加进 `DSH_UPGRADE_GUARD_FEED_HOSTS`（逗号分隔）即可；白名单外的地址会被拒绝并给出明确错误。

## 许可证

MIT，见 [LICENSE](LICENSE)。内置的 `vendor/semver/` 是 [semver](https://github.com/npm/node-semver) 7.8.6，ISC 许可，原样保留其 `LICENSE`。
