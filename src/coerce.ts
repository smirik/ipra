// Forces a model reply into the exact shape of the JSON schema: unknown keys dropped,
// strings stringified, numbers clamped, arrays and objects rebuilt. Rendering code can then
// rely on types, whatever the model or a provider without structured-output support returns.
type Schema = { type?: string; properties?: Record<string, Schema>; items?: Schema; enum?: unknown[]; minimum?: number; maximum?: number };

export function coerce(schema: Schema, v: unknown): unknown {
  switch (schema.type) {
    case "object": {
      const src = v && typeof v === "object" && !Array.isArray(v) ? (v as Record<string, unknown>) : {};
      const out: Record<string, unknown> = {};
      for (const [k, s] of Object.entries(schema.properties || {})) out[k] = coerce(s, src[k]);
      return out;
    }
    case "array":
      return Array.isArray(v) ? v.slice(0, 200).map((x) => coerce(schema.items || {}, x)) : [];
    case "boolean":
      return v === true || v === "true";
    case "integer":
    case "number": {
      let n = Number(v);
      if (!Number.isFinite(n)) n = 0;
      if (schema.type === "integer") n = Math.round(n);
      if (schema.minimum !== undefined) n = Math.max(schema.minimum, n);
      if (schema.maximum !== undefined) n = Math.min(schema.maximum, n);
      return n;
    }
    case "string":
    default: {
      const s = v == null ? "" : typeof v === "string" ? v : typeof v === "object" ? "" : String(v);
      if (schema.enum && !schema.enum.includes(s)) return schema.enum[schema.enum.length - 1]; // the most cautious value comes last
      return s.slice(0, 20000);
    }
  }
}
