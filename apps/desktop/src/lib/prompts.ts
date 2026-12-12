export const promptDefaults = {
  brief: "请按意图归纳本批变化，指出最需要人工核对的风险，并引用实际变更行。\n{{data}}",
  overview:
    "请概括这次变更的目的、各部分的关系和建议的审查顺序。指出还需核实之处。\n范围：{{scope}}\n分布：{{summary}}\n路径：\n{{files}}\n冻结差异摘录：\n{{diff}}",
  explain:
    "请说明这处变更对行为的影响，并引用对应行号。\n文件：{{path}}\n所选变更：{{selection}}\n改前：{{before}}\n改后：{{after}}\n我的问题：{{question}}",
  quiz: "请用下面的冻结差异设计 {{questionCount}} 道单选题，重点考察改动前后的行为。\n证据：{{evidence}}",
};
export type PromptMode = keyof typeof promptDefaults;
export const tokens = {
  brief: ["data"],
  overview: ["scope", "summary", "files", "diff", "context"],
  explain: ["path", "selection", "before", "after", "question", "context"],
  quiz: ["questionCount", "evidence", "context"],
};

export function savedPrompt(mode: PromptMode) {
  try {
    return localStorage.getItem(`diffkin.prompt.${mode}.v1`) ?? promptDefaults[mode];
  } catch {
    return promptDefaults[mode];
  }
}
export function savePrompt(mode: PromptMode, template: string) {
  try {
    localStorage.setItem(`diffkin.prompt.${mode}.v1`, template);
  } catch {
    /* Session input remains usable. */
  }
}
