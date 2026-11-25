/** Turning model text into JSON, and Zod schemas into JSON Schema for the providers. */
import { z } from 'zod';

/**
 * Finds the JSON value in a model's reply: the whole text, a ```json fence, or the first balanced
 * {...} / [...] in it. Throws with a short reason when there is none.
 */
export function extractJson(text: string): unknown {
  const t = text.trim();
  if (!t) throw new Error('The reply was empty.');
  try {
    return JSON.parse(t);
  } catch {
    /* look inside */
  }
  const fence = /```(?:json)?\s*([\s\S]*?)```/i.exec(t);
  if (fence?.[1]) {
    try {
      return JSON.parse(fence[1].trim());
    } catch {
      /* keep looking */
    }
  }
  for (let start = 0; start < t.length; start++) {
    const open = t[start];
    if (open !== '{' && open !== '[') continue;
    const end = matchingBracket(t, start);
    if (end < 0) continue;
    try {
      return JSON.parse(t.slice(start, end + 1));
    } catch {
      /* try the next bracket */
    }
  }
  throw new Error('The reply had no JSON in it.');
}

function matchingBracket(s: string, start: number): number {
  const stack: string[] = [];
  let inString = false;
  for (let i = start; i < s.length; i++) {
    const c = s[i];
    if (inString) {
      if (c === '\\') i++;
      else if (c === '"') inString = false;
      continue;
    }
    if (c === '"') inString = true;
    else if (c === '{' || c === '[') stack.push(c === '{' ? '}' : ']');
    else if (c === '}' || c === ']') {
      if (stack.pop() !== c) return -1;
      if (stack.length === 0) return i;
    }
  }
  return -1;
}

/** JSON Schema for a Zod schema, without the $schema line some providers reject. */
export function toJsonSchema(schema: z.ZodType): Record<string, unknown> {
  const js = z.toJSONSchema(schema, { target: 'draft-7', unrepresentable: 'any' }) as Record<string, unknown>;
  delete js.$schema;
  return js;
}

/**
 * Strict-mode JSON Schema (Codex --output-schema, OpenAI strict): every object lists all its
 * properties as required and allows no extras. Returns a copy.
 */
export function strictSchema(schema: Record<string, unknown>): Record<string, unknown> {
  const walk = (node: unknown): unknown => {
    if (Array.isArray(node)) return node.map(walk);
    if (!node || typeof node !== 'object') return node;
    const out: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(node)) out[k] = walk(v);
    if (out.type === 'object' && out.properties && typeof out.properties === 'object') {
      out.required = Object.keys(out.properties as object);
      out.additionalProperties = false;
    }
    return out;
  };
  return walk(schema) as Record<string, unknown>;
}

/** Validation errors as short lines the model can act on. */
export function describeIssues(error: z.ZodError): string {
  return error.issues
    .slice(0, 12)
    .map((i) => `- ${i.path.length ? i.path.join('.') : '(root)'}: ${i.message}`)
    .join('\n');
}
