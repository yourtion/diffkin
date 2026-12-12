# Diffkin · 观变

**看清代码的每一次变化。**

Diffkin 是一个轻量、本地、只读的代码审查桌面客户端。它在 Git diff 之上提供多语言结构分析（格式折叠、函数移动、局部改名）、多仓库冻结审查、按需的 AI 解释与理解测验，以及需要明确确认的固定提交验证。

> **当前版本 `0.3.0-alpha.5`（Alpha）** · MIT 许可证 · macOS 原生核心流程已验收，跨平台发布门槛尚未全部完成。

[下载 Release](https://github.com/yourtion/diffkin/releases) · [使用指南](docs/usage.md) · [CHANGELOG](CHANGELOG.md) · [Actions](https://github.com/yourtion/diffkin/actions)

---

## 为什么是 Diffkin

|                            |                                                                                                           |
| -------------------------- | --------------------------------------------------------------------------------------------------------- |
| 🧊 **冻结快照**            | 每次比较都会捕获一份不可变的快照，审查标记绑定快照、内容和分析规则版本，不会被后续改动悄悄改写。          |
| 🔍 **结构化 diff**         | JS/TS、Python、Java、Go、Rust、Vue 的格式变化有证明才折叠，函数移动和局部改名单独归组，真实编辑始终可见。 |
| 🔒 **本地只读**            | 不执行仓库脚本、Git filters、hooks 或外部 diff，也不自动拉取对象。代码不离开本机，除非你主动调用 AI。     |
| 🤖 **AI 只在你需要时出现** | 综述、解释、测验都可预览后按需调用。综述基于取样，解释和测验可核对源码引用。                              |
| 🧪 **可核对的验证**        | 在固定提交的完整副本上运行你指定的程序，并对照基线，结果绑定版本与工具身份。                              |
| 🗂️ **多仓库**              | 把 API、SDK、Web 等多个仓库放进一个工作区统一审查，支持手工关联和历史快照。                               |

### 接下来的计划

面向人工和 AI 生成的变更，统一「总览 → 复核 → 阅读 → 测验 → 结论」审查流程。先改善离线阅读与审查进度，再增加本地规则、按需 AI 分组和跨文件自测。固定提交验证保留独立入口。

具体范围见 [Roadmap](docs/roadmap.md) 和 [AI 编码 MR 理解与复核](docs/AI-REVIEW.md)。已发布 Alpha 和开发分支存在差异。开发分支已加入紧凑阅读、跨视图审查进度、[本地复核](docs/usage.md#本地复核)、[分批 AI 速览与引用核对](docs/usage.md#分批速览与风险)、[跨文件自测与脱敏分享](docs/usage.md#跨文件自测与结论)和基于共同祖先的分支审查。

---

## 快速开始

### 从源码运行

需要以下环境：

- Node：版本见 `.node-version`（24.x）
- pnpm：版本见 `package.json` 的 `packageManager`
- Rust：由 `rust-toolchain.toml` 自动安装
- **Git 2.45+**
- 桌面平台依赖：见 [Tauri prerequisites](https://v2.tauri.app/start/prerequisites/)

```sh
pnpm install --frozen-lockfile
pnpm desktop dev
```

### 第一次审查

1. 点击「开始审查」，选择本地仓库（`⌘/Ctrl O`）。默认比较**全部本地改动**。
2. 点击「开始比较」，在**变更总览**中按目录查看影响范围。
3. 点击目录进入**连续阅读**；需要看全文时，打开**文件对照**（`J/K` 切换文件，`Alt ↑/↓` 跳转变化）。
4. 看不懂的地方点击「解释这段变化」；想检验自己的理解，点击「变更测验」。
5. 逐个文件标记已审查。

比较两个分支时，把参照版本放在「基准（修改前）」，把要审查的版本放在「目标（修改后）」。比较模式、限额、AI 服务配置、多仓库和验证的完整说明见 **[使用指南](docs/usage.md)**。

> [!NOTE]
> `pnpm dev` 只能在浏览器中预览界面；读取本地 Git、运行比较内核和执行验证需要桌面应用。

---

## 当前能力与边界

| 能力       | Alpha 范围                                                                                                                  |
| ---------- | --------------------------------------------------------------------------------------------------------------------------- |
| 文本       | UTF-8，保留 CR / LF / CRLF、Unicode 和末尾换行事实                                                                          |
| 格式       | JS/TS、Python、Java、Go、Rust 的保守语法/token 核对与有限标量括号归一；支持独立纯格式子区域，真实编辑保持可见               |
| 移动       | 同文件、同声明容器内唯一命名函数/方法的相对重排；JS/TS 支持简单变量绑定的箭头/函数表达式；继续显示内部修改                  |
| 局部改名   | JS/TS 简单参数和一级 let/const；Python 简单参数/赋值、Java 参数/local、Go 参数/var、Rust 参数/let；声明及全部引用对应才归组 |
| Vue        | SFC script 分块并复用 JS/TS 规则；模板、样式、块属性和跨块绑定保留文本                                                      |
| 展示       | 双栏/统一 diff、父子变更组、选中移动关系对照；JS/TS、Python、Java、Go、Rust、Vue 按文件类型高亮                             |
| Git 元数据 | 唯一内容改路径、模式、symlink、gitlink、LFS、冲突、binary/不可解码内容明确展示                                              |
| 大文件     | 细化上限每侧 200,000 字节 / 5,000 行；超过上限保留原文或明确预览/元数据状态                                                 |
| AI         | OpenAI 兼容 API；Codex、Claude Code、Pi、Trae 及其他 ACP 工具（macOS / Linux）；综述、解释、测验                            |
| 验证       | 仅 Unix、可信本机程序；单仓库固定提交 + 可选基线；副本不是安全沙箱                                                          |

- **会回退的情况**：解析错误、语义敏感区域、名称碰撞、引用增删和未知作用域都会明确回退为普通文本 diff。改名和移动始终可见，不推断行为等价。
- **尚未实现**：跨文件符号、复杂作用域改名、Vue 模板绑定的确认型关系；自动跨仓库契约推断、依赖候选联合装配、AI 风险扫描、自动 rebase、自动更新。
- **大对象**：子模块工作区的 dirty 状态不递归读取。超过 2 MiB 的 Git blob 只提供对象身份；工作区中的超大文件只提供有限预览。

各语言的范围与测试证据见[核心语言能力矩阵](docs/acceptance/core-languages.md)；当前验收范围与未完成事项见 [M3/M4 验收记录](docs/acceptance/m3-m4.md)。

---

## CLI

CLI 与桌面应用共用快照、文本和结构内核，结果以 JSON 输出到 stdout。

```sh
cargo run -p diffkin-cli -- before.ts after.ts
cargo run -p diffkin-cli -- --structure before.ts after.ts
cargo run -p diffkin-cli -- --repo /path/to/repo --mode commits --base HEAD~1 --head HEAD
cargo run -p diffkin-cli -- --repo /path/to/repo --mode commits --base main --head HEAD --merge-base --review
cargo run -p diffkin-cli -- --repo /path/to/repo --mode worktree --untracked
cargo run -p diffkin-cli -- --repo /path/to/repo --mode worktree --verify-all
cargo run -p diffkin-cli -- --repo /path/to/repo --path-scope src/
```

| 退出码 | 含义   |
| ------ | ------ |
| `0`    | 无变化 |
| `1`    | 有变化 |
| `2`    | 错误   |

---

## 参与开发

技术栈：React 19 + TypeScript + CodeMirror 6 · Rsbuild/Rspack · Tauri 2 + Rust workspace · Oxlint / Oxfmt · Playwright。

```sh
pnpm check            # 版本一致性 + 格式 + lint + 类型检查 + 脚本测试
pnpm protocol:check   # Rust DTO → TS 协议是否漂移
pnpm build
pnpm test:ui          # 浏览器交互测试
cargo fmt --all -- --check
cargo clippy --workspace --all-targets --locked -- -D warnings
cargo test --workspace --locked
```

提交前请核对[正确性不变量和测试门槛](docs/quality.md)，协议从 Rust DTO 生成。

### 目录结构

| 目录                 | 职责                                                    |
| -------------------- | ------------------------------------------------------- |
| `apps/desktop`       | React 界面、Tauri 桥接、有界任务和快照缓存              |
| `apps/cli`           | 文件与仓库比较，JSON 输出                               |
| `packages/protocol`  | 由 `crates/domain` 生成的 TypeScript 协议类型           |
| `crates/domain`      | Rust DTO，生成 TypeScript 协议                          |
| `crates/application` | 只读 Git 捕获、多仓库冻结内容、审查依据与有界 JSON 存储 |
| `crates/analysis`    | 无损文本、语法关系、覆盖证明和取消预算                  |
| `crates/explanation` | 冻结片段、API 和 CLI 调用、提示词模板与解释引用校验     |
| `crates/validation`  | 固定提交装配、明确确认后的可信本机执行、日志与结果      |
| `fixtures`           | 结构、正确性与多语言的冻结输入和预期结果                |
| `docs/acceptance`    | 正确性、性能原始记录与未验收事项                        |
| `third-party`        | 第三方许可文本与可核对来源                              |
| `.github`、`scripts` | CI、版本、发版、协议与许可材料                          |

### 发版

```sh
pnpm version:set <version>   # 例如 0.3.0-alpha.6
pnpm format && pnpm check
# 提交版本、源码和锁文件后
git tag v<version> && git push origin v<version>
```

推送 tag 后，会触发版本校验、三平台 CI，以及 macOS（Apple Silicon / Intel）、Windows x64、Linux x64 的构建；全部产物齐备后，生成 `SHA256SUMS` 和 Release 草稿。已公开的 Release 不允许重跑覆盖。

macOS 发布包默认对应用和 CLI 做 ad-hoc 签名，自动更新仍待配置。签名、公证和更新的配置方法见 [CI 与发布说明](docs/releasing.md)。

---

## 文档

| 类别 | 文档                                                                                                                                                                    |
| ---- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 使用 | [使用指南](docs/usage.md) · [CHANGELOG](CHANGELOG.md)                                                                                                                   |
| 设计 | [AI 编码 MR 理解与复核](docs/AI-REVIEW.md) · [流程与功能界面](UX-FLOW.md) · [视觉设计规范](DESIGN.md)                                                                   |
| 架构 | [整体架构](docs/architecture.md) · [Roadmap](docs/roadmap.md) · [质量与性能门槛](docs/quality.md) · [CI 与发布](docs/releasing.md)                                      |
| 验收 | [M3/M4](docs/acceptance/m3-m4.md) · [M2](docs/acceptance/m2.md) · [核心语言能力](docs/acceptance/core-languages.md) · [大型仓库](docs/acceptance/large-repositories.md) |

原始讨论：[高级代码差异工具设计](chatgpt-conversation://6ae14eed-2b28-83ec-b62e-843ae0316ce8)。

## 许可证

[MIT](LICENSE)。第三方依赖保留各自的许可证，材料见 [`third-party/`](third-party)。
