// Incremental parser for OpenRouter's SSE stream (OpenAI-compatible chat completions).
export type SseDelta = { content?: string; error?: string; done?: boolean; usage?: { cost?: number; prompt_tokens?: number; completion_tokens?: number } };

export class SseParser {
  private buf = "";
  push(chunk: string): SseDelta[] {
    this.buf += chunk;
    const out: SseDelta[] = [];
    let i: number;
    while ((i = this.buf.indexOf("\n")) >= 0) {
      const line = this.buf.slice(0, i).replace(/\r$/, "");
      this.buf = this.buf.slice(i + 1);
      if (!line.startsWith("data:")) continue; // comments like ": OPENROUTER PROCESSING"
      const data = line.slice(5).trim();
      if (data === "[DONE]") { out.push({ done: true }); continue; }
      try {
        const j = JSON.parse(data);
        if (j.error) { out.push({ error: j.error.message || JSON.stringify(j.error) }); continue; }
        const c = j.choices?.[0]?.delta?.content;
        if (typeof c === "string" && c) out.push({ content: c });
        if (j.usage) out.push({ usage: { cost: j.usage.cost, prompt_tokens: j.usage.prompt_tokens, completion_tokens: j.usage.completion_tokens } });
        const fr = j.choices?.[0]?.finish_reason;
        if (fr === "error") out.push({ error: "Модель вернула ошибку" });
      } catch {
        // partial or non-JSON line: ignore
      }
    }
    return out;
  }
}

// Extracts the JSON object from model output (tolerates code fences or stray text around it).
export function extractJson(text: string): unknown {
  const t = text.trim();
  try { return JSON.parse(t); } catch {}
  const a = t.indexOf("{"), b = t.lastIndexOf("}");
  if (a >= 0 && b > a) return JSON.parse(t.slice(a, b + 1));
  throw new Error("Ответ модели не содержит JSON");
}
