# 原生桌面 AI 复核验收

此验收会向指定的 HTTPS 模型服务发送两份项目源码差异，通常调用两次，可能产生费用。仅在确认接收方和源码范围后运行。需要 macOS、桌面构建环境、Python 3 和包含下列两个提交的 Git 历史。

## 复现

在仓库根目录执行，替换最后一行的地址和模型名。使用专用测试标识，关闭测试窗口后台节流，避免隐藏窗口时 WebView 暂停轮询。普通桌面构建不注册控制命令。保持窗口可见，不要在验收过程中操作窗口。

```sh
pnpm build
TAURI_CONFIG='{"productName":"Diffkin Benchmark","identifier":"dev.diffkin.benchmark","app":{"windows":[{"label":"main","title":"Diffkin QA","width":1200,"height":800,"backgroundThrottling":"disabled"}]}}' \
  cargo build --locked -p diffkin-desktop --features tauri/custom-protocol,native-benchmark
python3 scripts/native-review-run.py 'https://example.com/v1' 'model-id'
```

按隐藏提示输入 API Key，也可通过受信任的凭据工具以标准输入传入。密钥经管道进入测试进程，填到界面密码框。不要在命令参数、配置文件或报告中填写密钥。应用从 Rust 直接请求兼容 Chat Completions 的服务，无需代理或供应商 CLI。若使用自定义 Cargo 输出目录，需让脚本指向刚构建的测试二进制。验收后重新运行普通桌面构建即可恢复常规调试程序。

脚本从 `744c28e` 与 `9599d19` 提取 `LocalReview.tsx` 和新增的 `ReviewShare.tsx`，在临时 Git 仓库构造两次提交。仅在临时副本末尾追加一行 TODO，确保 R15 可复核。脚本打印阶段、耗时、引用数、题数及有限的失败分类。只有 `complete` 为真且进程正常退出才通过。速览单批最多等待 120 秒，八题自测最多等待 280 秒，脚本另留界面更新余量。

## 2026-12-12 验收记录

macOS 原生 Tauri 窗口加载生产前端，由脚本操作界面。使用方舟 Agent Plan 的 `doubao-seed-evolving`，真实 Git、桌面 IPC 与模型服务均参与。首次在速览发送后外层等待 315 秒超时，缺少 HTTP 记录，无法确认原因。测试窗口关闭后台节流并保持唤醒后，分段检查通过，全程约 186 秒。

- 开始审查并比较固定提交，本地索引覆盖两个文件，将 R15 标为问题。
- 在界面填写连接、检查发送预览并确认发送一批。约 83 秒收到 HTTP 200，逐条打开 8 处引用，核对改前或改后和行号。
- 跨文件自测复用连接，检查预览后生成 8 题，约 77 秒收到 HTTP 200。全选不确定后交卷，逐题展开证据，标记一题争议，筛选剩余七题，再重答并核对结论。
- 检查 Markdown 与 JSON 预览的默认脱敏、相对路径开关和浏览器本地存储中的密钥遗漏风险。未向外发布、写入系统剪贴板或验证下载落盘。模型内容质量和规则精度需另行评估。
