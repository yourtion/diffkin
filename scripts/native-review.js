// Live acceptance only. Never include config, DOM text, model output or errors in the report.
(async () => {
  if (window.__diffkinBenchmarkRunning) return;
  window.__diffkinBenchmarkRunning = true;
  const control = (action, report) =>
    window.__TAURI_INTERNALS__.invoke("benchmark_control", { action, report });
  const report = { complete: false, stage: "start", citations: 0, questions: 0 };
  const stage = async (name) => {
    report.stage = name;
    await control("report", report);
  };
  const delay = (ms = 60) => new Promise((resolve) => setTimeout(resolve, ms));
  const find = (selector, root = document) => root.querySelector(selector);
  const button = (name, root = document) =>
    [...root.querySelectorAll("button")].find(
      (b) => (b.getAttribute("aria-label") ?? b.textContent.trim()) === name && !b.disabled,
    );
  function check(ok) {
    if (!ok) throw new Error("Check failed");
  }
  async function wait(read, timeout = 15000) {
    const start = performance.now();
    while (!read()) {
      check(performance.now() - start < timeout);
      await delay();
    }
    return read();
  }
  async function checkTimer(root, limit) {
    const timer = await wait(() => find('[role="timer"]', root));
    check(timer.textContent.includes(`请求时限 ${limit} 秒`));
    await wait(() => !timer.isConnected || /已等待 [1-9]\d* 秒/.test(timer.textContent), 5000);
    return timer.isConnected;
  }
  async function click(name, root) {
    const b = await wait(() => button(name, root));
    b.click();
    await delay();
  }
  async function change(field, value) {
    Object.getOwnPropertyDescriptor(field.constructor.prototype, "value").set.call(field, value);
    field.dispatchEvent(
      new Event(field.tagName === "SELECT" ? "change" : "input", { bubbles: true }),
    );
    await delay();
    check(field.value === value);
  }
  async function answer(quiz, retry) {
    for (let n = 1; n <= 8; n++) {
      const choices = quiz.querySelectorAll('input[type="radio"]');
      check(choices.length > 1);
      choices[retry ? 0 : choices.length - 1].click();
      await delay();
      if (button("交卷评分", quiz)) {
        await click("交卷评分", quiz);
        await wait(() => find(".quiz-results", quiz));
        return n;
      }
      await click("下一题", quiz);
    }
    throw new Error("Too many questions");
  }
  try {
    const {
      spec,
      baseUrl,
      model,
      streamProtocol,
      serviceId,
      checkService,
      readingOnly,
      dependencies,
      rollup,
    } = await control("config");
    check(new URL(baseUrl).protocol === "https:" && !!model);
    if (checkService) {
      await stage("credentials");
      await click("设置");
      const settings = await wait(() => find(".ai-preferences"));
      find("summary", settings).click();
      const selector = await wait(() => find(".service-settings select", settings));
      await wait(() => [...selector.options].some((o) => o.value === serviceId));
      await change(selector, serviceId);
      check(!find('input[type="password"]', settings));
      for (const [action, status] of [
        ["刷新凭据", "已刷新凭据"],
        ["清除缓存", "已清除缓存"],
        ["测试连接", "连接测试通过"],
      ]) {
        await stage(action);
        await click(action, settings);
        await wait(() => settings.textContent.includes(status), 42000);
      }
      report.complete = true;
      report.stage = "verified";
      return;
    }
    if (!serviceId && JSON.parse(localStorage.getItem("diffkin.ai.v1") ?? "{}").profile) {
      // Do not send a manual test through a previously selected benchmark service.
      localStorage.removeItem("diffkin.ai.v1");
    }
    await stage("comparison");
    await click("开始审查");
    await wait(() => find('[aria-label="Git 仓库路径"]'));
    await delay(900);
    for (const [label, value] of [
      ["Git 仓库路径", spec.repository],
      ["比较模式", "commits"],
      ["基准（修改前）", spec.base],
      ["目标（修改后）", spec.head],
    ])
      await change(find(`[aria-label="${label}"]`), value);
    await click("开始比较");
    if (readingOnly) {
      const service = JSON.parse(localStorage.getItem("diffkin.ai.v1") ?? "{}");
      check(
        service.profile?.id === serviceId &&
          service.baseUrl === baseUrl &&
          service.model === model &&
          service.profile.responses === (streamProtocol === "responses"),
      );
      async function readStream(panel, action, stageName, answer) {
        await wait(() => button(action, panel));
        check(!!find("[data-service]", panel));
        await change(find(".generation-fields select", panel), "low");
        find(".generation-fields input", panel).click();
        await delay();
        await stage(stageName);
        const start = performance.now();
        let first = 0;
        const observer = new MutationObserver(() => {
          if (!first && find("[data-stream]", panel)) first = Math.round(performance.now() - start);
        });
        observer.observe(panel, { childList: true, subtree: true });
        try {
          await click(action, panel);
          await wait(() => find(answer + ', [role="alert"], output.notice', panel), 130000);
          check(first > 0 && !!find(answer, panel) && !find("[data-stream]", panel));
          report[stageName + "Usage"] = !!find("[data-model-usage]", panel);
          return first;
        } finally {
          observer.disconnect();
        }
      }
      await click("AI 综述");
      const overview = await wait(() => find(".overview-ai"));
      report.overviewFirstMs = await readStream(
        overview,
        "生成综述",
        "overview-send",
        ".overview-answer",
      );
      await stage("open-file");
      await click("AI 综述");
      await click("文件索引");
      await click("对照 LocalReview.tsx");
      await click("AI 解释");
      const panel = await wait(() => find('aside[aria-label="AI 变更解释"]'));
      report.explainFirstMs = await readStream(
        panel,
        "生成解释",
        "explain-send",
        ".explanation-answer",
      );
      for (const ref of panel.querySelectorAll(".explanation-answer details")) {
        find("summary", ref).click();
        check(!!find("pre", ref)?.textContent.trim());
        report.citations++;
      }
      check(report.citations > 0);
      report.complete = true;
      report.stage = "reading-done";
      return;
    }
    await stage("index");
    await click("本地复核");
    await wait(() =>
      find(".review-coverage")?.textContent.includes(
        dependencies ? "已分析 6" : rollup ? "已分析 3" : "已分析 2",
      ),
    );
    if (!rollup) {
      const decision = await wait(() => find('[aria-label^="复核决定 R15 "]'));
      await change(decision, "issue");
    }
    await stage("connection");
    await click("AI 速览");
    const brief = await wait(() => find(".review-brief"));
    await change(find(".brief-settings select", brief), "openai");
    find(".request-api-settings:not([open]) summary", brief)?.click();
    const [url, id, password] = brief.querySelectorAll(".api-fields input");
    let key = "";
    if (serviceId) {
      check(!password && !!find("[data-service]", brief));
    } else {
      await change(url, baseUrl);
      await change(id, model);
      check(password.type === "password");
      key = await control("live-key");
      await change(password, key);
    }
    await change(find(".brief-settings textarea", brief), "请复核分享时的脱敏边界，引用修改行。");
    if (streamProtocol) {
      const [, protocol, effort] = brief.querySelectorAll(".brief-settings select");
      if (serviceId) check(protocol.disabled && protocol.value === streamProtocol);
      else await change(protocol, streamProtocol);
      await change(effort, "low");
      find(".generation-fields input", brief).click();
      find("[data-directory]", brief).click();
      await delay();
    }
    if (rollup) {
      await change(
        find(".brief-settings textarea", brief),
        "请检查代码与注释是否一致，指出具体风险。",
      );
      const measure = (summary, start) => {
        const selector = summary
          ? '[data-result="summary"]'
          : '[data-result]:not([data-result="summary"])';
        const risks = [...brief.querySelectorAll(selector + ' article[data-kind="risk"]')];
        const matches = (file, pattern) =>
          risks.filter(
            (a) => find("button", a).textContent.includes(file) && pattern.test(a.textContent),
          ).length;
        const age = matches("LocalReview.tsx", /17|十七|未成年/);
        const path = matches("ReviewShare.tsx", /路径|path/i);
        const control = matches("safe.ts", /./);
        const usage = [
          ...brief.querySelectorAll(
            summary ? '[data-usage="summary"]' : '[data-usage]:not([data-usage="summary"])',
          ),
        ].map((el) => [Number(el.dataset.input), Number(el.dataset.output)]);
        return {
          age,
          path,
          control,
          risks: risks.length,
          usage,
          ms: Math.round(performance.now() - start),
        };
      };
      find("[data-directory]", brief).click();
      await delay();
      await click("准备发送预览", brief);
      await stage("baseline");
      let start = performance.now();
      await click("确认发送 1 批", brief);
      await wait(
        () => brief.textContent.includes("已完成 1/1 批") || find('[role="alert"]', brief),
        130000,
      );
      check(!!find("[data-result]", brief));
      report.baseline = measure(false, start);
      find("[data-directory]", brief).click();
      await delay();
      await click("准备发送预览", brief);
      await stage("rollup-batches");
      start = performance.now();
      await click("确认发送 2 批", brief);
      await wait(() => button("准备汇总预览", brief) || find('[role="alert"]', brief), 265000);
      report.batches = measure(false, start);
      await click("准备汇总预览", brief);
      await wait(() => button("确认发送汇总", brief));
      const body = JSON.parse(find(".brief-rollup pre:last-child", brief).textContent);
      check(body.batches.length === 2 && !body.edits && !find('[data-result="summary"]', brief));
      await stage("rollup-send");
      start = performance.now();
      await click("确认发送汇总", brief);
      await wait(
        () => find('[data-result="summary"] article', brief) || find('[role="alert"]', brief),
        130000,
      );
      report.summary = measure(true, start);
      for (const article of brief.querySelectorAll('[data-result="summary"] article')) {
        const ref = find("button", article);
        const [, side, line] = ref.textContent.match(/(改前|改后) L(\d+)$/);
        ref.click();
        const code = await wait(() => find("[data-evidence]", article));
        check(find(side === "改前" ? ".old-line" : ".new-line", code).textContent === line);
        report.citations++;
      }
      check(report.citations > 0);
      report.stage = "rollup-done";
      report.complete = true;
      return;
    }
    if (dependencies) {
      const scope = find(".brief-scope", brief);
      find("summary", scope).click();
      const generated = [...scope.querySelectorAll("label")].find((l) =>
        l.textContent.includes("demo.generated.ts"),
      );
      const box = find("input", generated);
      check(!box.checked);
      box.click();
      await delay();
      check(box.checked);
      box.click();
      await delay();
      check(!box.checked);
      await click("读取项目规则", brief);
      await wait(() => brief.textContent.includes("已匹配 1 项"));
      check(scope.textContent.includes("ignore extra.ts"));
      await stage("directory-preview");
      await click("准备发送预览", brief);
      await wait(() => button("确认发送 2 批", brief));
      const contextCount = () =>
        [...brief.querySelectorAll(".brief-preview pre")].filter((node) =>
          node.textContent.includes("SHARE_CONTEXT"),
        ).length;
      check(contextCount() === 1);
      find("[data-repeat-context]", brief).click();
      await click("准备发送预览", brief);
      await wait(() => button("确认发送 2 批", brief));
      check(contextCount() === 2);
      find("[data-repeat-context]", brief).click();
      await delay();
      report.directoryBatches = 2;
      find("[data-dependencies]", brief).click();
      (await wait(() => find("[data-reuse]", brief))).click();
      await delay();
    }
    await stage("brief-preview");
    await click("准备发送预览", brief);
    await wait(() => button("确认发送 1 批", brief));
    const batch = find(".brief-preview details:nth-of-type(2)", brief);
    find("summary", batch).click();
    const source = find("pre", batch).textContent;
    if (dependencies)
      check(
        source.includes("SHARE_CONTEXT") &&
          source.includes("1.2.3") &&
          source.includes("references"),
      );
    check(
      batch.open &&
        !source.includes("OMIT_ME") &&
        !source.includes("demo.generated.ts") &&
        source.includes("ReviewShare.tsx") &&
        source.includes("LocalReview.tsx") &&
        source.includes("includePaths") &&
        (!key || !source.includes(key)),
    );
    check(
      url.value === baseUrl &&
        id.value === model &&
        (serviceId ? !password : password.value === key),
    );
    await stage("brief-send");
    await click("确认发送 1 批", brief);
    if (streamProtocol) {
      await wait(() => find("[data-stream]", brief) || find('[role="alert"]', brief), 130000);
      check(!!find("[data-stream]", brief));
      await stage("stream");
    }
    report.briefTick = streamProtocol
      ? !!find('[role="timer"]', brief)
      : await checkTimer(brief, 120);
    await wait(
      () => brief.textContent.includes("已完成 1/1 批") || find('[role="alert"]', brief),
      130000,
    );
    check(brief.textContent.includes("已完成 1/1 批"));
    if (dependencies) {
      await stage("reuse");
      check(find("[data-batch-stats]", brief).textContent.includes("静态导入关系 1 条"));
      await click("重新准备预览", brief);
      await wait(() =>
        find("[data-batch-stats]", brief)?.textContent.includes("本地复用 1 批 · 待发送 0 批"),
      );
      check(!button("确认发送 1 批", brief));
      report.reused = 1;
    }
    await stage("citations");
    for (const article of brief.querySelectorAll("article.review-item")) {
      const ref = find("button", article);
      const [, side, line] = ref.textContent.match(/(改前|改后) L(\d+)$/);
      ref.click();
      const code = await wait(() => find("[data-evidence]", article));
      check(find(side === "改前" ? ".old-line" : ".new-line", code).textContent === line);
      report.citations++;
    }
    check(report.citations > 0);
    if (dependencies) {
      await click("清除速览缓存", brief);
      await wait(() => brief.textContent.includes("已清除本次会话"));
      await click("准备发送预览", brief);
      await wait(() => button("确认发送 1 批", brief));
      await stage("shared-scope");
      await click("跨文件自测");
      await click("准备自测预览");
      const selected = await wait(() =>
        find('.explanation-panel[aria-label="跨文件自测"] .explanation-preview'),
      );
      check(
        selected.textContent.includes("LocalReview.tsx") &&
          selected.textContent.includes("ReviewShare.tsx") &&
          !/OMIT_ME|SHARE_CONTEXT|demo.generated|extra.ts|Cargo.lock|README.md/.test(
            selected.textContent,
          ),
      );
      await click("影响范围");
      await click("AI 综述");
      const overview = await wait(() => find(".overview-ai pre"));
      check(
        overview.textContent.includes("SHARE_CONTEXT") &&
          overview.textContent.includes("1.2.3") &&
          !/OMIT_ME|demo.generated|extra.ts/.test(overview.textContent),
      );
      await click("关闭综述");
      await click("文件索引");
      await click("对照 extra.ts");
      for (const action of ["AI 解释", "变更测验"]) {
        await click(action);
        const panel = await wait(() => find("aside.explanation-panel"));
        await wait(() => panel.textContent.includes("未纳入 AI 审查"));
        check(!find(".explanation-preview", panel));
        await click(action === "AI 解释" ? "关闭解释" : "关闭测验", panel);
      }
      report.complete = true;
      report.stage = "reuse-done";
      return;
    }
    await stage("quiz-preview");
    await click("跨文件自测");
    await click("准备自测预览");
    const quiz = await wait(() => find('.explanation-panel[aria-label="跨文件自测"]'));
    await wait(() => button("生成测验", quiz));
    const preview = find(".explanation-preview", quiz);
    find("summary", preview).click();
    check(
      preview.open &&
        preview.textContent.includes("ReviewShare.tsx") &&
        preview.textContent.includes("LocalReview.tsx") &&
        (!key || !preview.textContent.includes(key)),
    );
    const fields = quiz.querySelectorAll(".api-fields input");
    check(
      fields[0].value === baseUrl &&
        fields[1].value === model &&
        (serviceId
          ? fields.length === 2 && !!find("[data-service]", quiz)
          : fields[2].value === key),
    );
    if (streamProtocol) {
      await change(find(".generation-fields select", quiz), "low");
      find(".generation-fields input", quiz).click();
      await delay();
    }
    await stage("quiz-send");
    await click("生成测验", quiz);
    report.quizTick = await checkTimer(quiz, 280);
    if (streamProtocol) {
      await wait(() => find("[data-quiz-stream], output.notice", quiz), 285000);
      check(!!find("[data-quiz-stream]", quiz) && !find("[data-stream]", quiz));
      await stage("quiz-stream");
    }
    // Eight questions allow up to 120 + 8 × 20 seconds in the backend.
    await wait(() => find('.quiz-sheet, [role="alert"], output.notice', quiz), 290000);
    check(find(".quiz-sheet", quiz));
    report.quizUsage = !!find("[data-model-usage]", quiz);
    await stage("score");
    const count = await answer(quiz, false);
    report.questions = count;
    check(count >= 2 && quiz.textContent.includes(`答对 0 / ${count} 题`));
    for (const article of quiz.querySelectorAll(".quiz-results article")) {
      find("summary", article).click();
      check(find("details[open] pre", article).textContent.length > 0);
    }
    await click("题目有误", quiz);
    await click("只看错题和不确定", quiz);
    check(
      quiz.querySelectorAll("article").length === count - 1 &&
        quiz.textContent.includes(`不确定 ${count - 1} · 争议 1`),
    );
    await stage("retry");
    await click("重答这套题", quiz);
    check((await answer(quiz, true)) === count);
    check(quiz.textContent.includes("不确定 0 · 争议 1"));
    await stage("share");
    await click("结论");
    check(find(".review-conclusion").textContent.includes("不确定 0 · 争议 1"));
    const share = find(".review-share");
    find("summary", share).click();
    find("details summary", share).click();
    const md = find('[aria-label="Markdown 预览"]', share);
    const json = find('[aria-label="JSON 预览"]', share);
    const data = JSON.parse(json.textContent).comprehension;
    check(
      data.files === 2 &&
        data.validation === "unlinked" &&
        data.issues.some((i) => i.rule === "R15"),
    );
    const safe = (text) =>
      (!key || !text.includes(key)) &&
      !/\.tsx|includePaths|脱敏边界|答对|争议|quiz|score/i.test(text);
    check(safe(md.textContent) && safe(json.textContent) && md.textContent.includes("R15"));
    find('input[type="checkbox"]', share).click();
    await delay();
    check(md.textContent.includes("ReviewShare.tsx") && safe(json.textContent));
    check(!key || !JSON.stringify(localStorage).includes(key));
    report.complete = true;
    report.stage = "done";
  } catch {
    const alert = find('[role="alert"], .explanation-panel output.notice')?.textContent ?? "";
    report.http = alert.match(/HTTP (\d{3})/)?.[1] ?? null;
    report.error = ["超时", "连接", "无效", "解析", "格式", "引用", "证据", "题目", "JSON"].filter(
      (s) => alert.includes(s),
    );
  } finally {
    await control("report", report);
    await control("exit");
  }
})();
