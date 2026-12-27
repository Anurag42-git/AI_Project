export type ToolError = { code: string; reason: string; next_step: string };

/** Uniform envelope returned by every tool (MCP, agent, REST). */
export type ToolFail = { ok: false; error: ToolError };
export type ToolOk = { ok: true } & Record<string, unknown>;
export type ToolResult = ToolOk | ToolFail;

export function ok<T extends Record<string, unknown>>(data: T): ToolOk & T {
  return { ok: true, ...data };
}

export function fail(code: string, reason: string, nextStep: string): ToolFail {
  return { ok: false, error: { code, reason, next_step: nextStep } };
}

export function isFail(result: ToolResult): result is ToolFail {
  return result.ok === false;
}
