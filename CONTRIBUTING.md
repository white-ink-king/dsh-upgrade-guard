# 参与贡献

感谢你愿意改进这个插件。它很小，所以规则也很少——但下面几条是这个项目能正常工作的前提。

## 环境

- Windows，已安装 DeepSeek Harness 桌面版。
- 改完代码要在本机验证，因为插件的正确性有一半取决于 DSH 的启动准入规则：
  自动化只能覆盖一半，剩下的一半要看真机。

## 开发循环

1. 直接在检出目录里改（配置档里装一份指向该目录的链接，改完即改到运行中的插件）。
2. `.\test\run-tests.ps1` 跑全部自测；`node test/static.js` 可在任意 Node 20+ 上跑，不需要 DSH。
3. `plugin_manager` 里 `remove_bundle`（target 用包名）→ `install_bundle`（target 用目录绝对路径）。
   **只关开 bundle 不会重新 import**，Node 会沿用缓存。
4. 刷新网页，看配置档里的 `upgrade-guard.state.json` 是否出现新的 `lastBootAt`——这是「新代码已加载」的证据。

## 硬约束

这些不是风格偏好，是踩过的坑：

- Host 半侧（`index.js`、`compat.js`、`targets.js`）不 import 任何 `@deepseek-ai/*` 运行时包，也不依赖 profile 的 `node_modules`；需要第三方库就放 `vendor/`。
- Client 半侧（`client.js`）只 `require('react')`，不 import 任何 `@deepseek-ai/dsh-client-*`。
- 判定逻辑必须与 `@deepseek-ai/dsh-app-boot` 的 `evaluatePluginCompatibility` 一致；`test/parity.js` 是这条约束的看门人，改规则先改它。
- 启停插件只走 `pluginManager.setBundleEnabled`，不直接写 profile 的 `package.json` / `cordis.patch.yml`。
- 永远不自动关闭「解析到 DSH 安装目录」的包和插件自身。
- 出站请求必须经过 `targets.js` 的主机白名单；新增来源要同时加白名单和测试。
- 所有路由都要带 `requestBody`：GET 缺它会 400（`Request with GET/HEAD method cannot have body`）。

## 提交

- 一个提交做一件事；提交信息用 `fix:`、`feat:`、`docs:`、`test:`、`chore:` 前缀。
- 改了行为就更新 `CHANGELOG.md` 的 Unreleased，并在 `docs/DETAIL.zh.md` 与 `docs/DETAIL.md` 两边同步。
- 新增用户可见文案要中英各一份（`client.js` 的 `COPY`、`locale/*.json`）。

## 发布

1. `package.json` 更新版本号，`CHANGELOG.md` 把 Unreleased 改成 `## [x.y.z] — YYYY-MM-DD`。
2. `node test/static.js && node test/pack.js` 全绿；本机再跑 `.\test\run-tests.ps1`（需要真装 DSH）。
3. `npm pack --dry-run --json` 确认包里没有 `test/`、`.github/`、`_tmp/`、`artifacts/`。
4. 提交，打 tag `vX.Y.Z` 并推送。`.github/workflows/release.yml` 会核对 tag 与 `package.json` 一致，然后在 CI 里 `npm publish --provenance`——不要在本地直接 publish，CI 发布才有可追溯的 provenance 声明。
5. 该工作流需要仓库 secret `NPM_TOKEN`（npm 的 Automation token，权限仅 publish）。
