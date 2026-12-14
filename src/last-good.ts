// 编辑期容错状态机: 输入未闭合花括号 / 半行语句造成临时语法错误时, 保留上一帧有效画布。纯函数。

export interface Diagnostic {
  message: string;
  /** DSL 内 1-based 行号 */
  line?: number;
}

export interface LastGoodState {
  /** 上一次成功渲染的来源键 (uri#block) */
  key?: string;
  dsl?: string;
}

export type RenderDecision =
  | { action: "render"; next: LastGoodState }
  /** 同一来源出现临时错误: 不触碰画布, 仅提示 */
  | { action: "keep"; diagnostic: Diagnostic; next: LastGoodState }
  /** 来源没有可保留的有效帧 (首次 / 切换到本身就非法的新文件): 清空并提示 */
  | { action: "error"; diagnostic: Diagnostic; next: LastGoodState };

export function decideRender(
  state: LastGoodState,
  key: string,
  dsl: string,
  validation: { errors: ReadonlyArray<{ message: string; line?: number }> },
): RenderDecision {
  if (validation.errors.length === 0 && dsl.trim() !== "") return { action: "render", next: { key, dsl } };
  const first = validation.errors[0];
  const diagnostic: Diagnostic = dsl.trim() === "" ? { message: "The diagram is empty." } : { message: first.message, ...(first.line !== undefined ? { line: first.line } : {}) };
  if (state.key === key && state.dsl !== undefined) return { action: "keep", diagnostic, next: state };
  return { action: "error", diagnostic, next: state.key === key ? { key } : { ...state } };
}
