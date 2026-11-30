/** The JSON Schema subset the tool inputs use. Clients receive the same objects. */
export interface JsonSchema {
  type?: "object" | "array" | "string" | "integer";
  description?: string;
  properties?: Record<string, JsonSchema>;
  required?: string[];
  additionalProperties?: false;
  items?: JsonSchema;
  enum?: string[];
  anyOf?: JsonSchema[];
  minLength?: number;
  minItems?: number;
  minimum?: number;
}

function kind(value: unknown) {
  if (value === null) return "null";
  if (Array.isArray(value)) return "array";
  return Number.isInteger(value) ? "integer" : typeof value;
}

const typeNames = {
  object: "an object",
  array: "an array",
  string: "a string",
  integer: "an integer",
};

/** Problems with `value`, each naming the offending location; empty when valid. */
export function validate(schema: JsonSchema, value: unknown, at = "arguments"): string[] {
  if (schema.anyOf) {
    if (schema.anyOf.some((option) => validate(option, value, at).length === 0)) return [];
    const problem = schema.description ? "must match its description" : "has an unsupported value";
    return [`${at}: ${problem} (got ${kind(value)})`];
  }
  if (schema.enum) {
    if (schema.enum.includes(value as string)) return [];
    const options = schema.enum.map((option) => JSON.stringify(option)).join(", ");
    return [`${at}: must be one of ${options}`];
  }
  if (schema.type && kind(value) !== schema.type) {
    return [`${at}: must be ${typeNames[schema.type]} (got ${kind(value)})`];
  }
  if (typeof value === "string") return stringProblems(schema, value, at);
  if (typeof value === "number") return numberProblems(schema, value, at);
  if (Array.isArray(value)) return arrayProblems(schema, value, at);
  if (schema.type === "object") {
    return objectProblems(schema, value as Record<string, unknown>, at);
  }
  return [];
}

function stringProblems({ minLength }: JsonSchema, value: string, at: string) {
  return minLength !== undefined && value.length < minLength ? [`${at}: must not be empty`] : [];
}

function numberProblems({ minimum }: JsonSchema, value: number, at: string) {
  return minimum !== undefined && value < minimum ? [`${at}: must be at least ${minimum}`] : [];
}

function arrayProblems({ minItems, items }: JsonSchema, value: unknown[], at: string) {
  const problems: string[] = [];
  if (minItems !== undefined && value.length < minItems) {
    problems.push(`${at}: must contain at least ${minItems} item${minItems === 1 ? "" : "s"}`);
  }
  if (items) {
    for (const [index, item] of value.entries()) {
      problems.push(...validate(items, item, `${at}[${index}]`));
    }
  }
  return problems;
}

function objectProblems(schema: JsonSchema, fields: Record<string, unknown>, at: string) {
  const problems: string[] = [];
  for (const name of schema.required ?? []) {
    if (!Object.hasOwn(fields, name)) problems.push(`${at}.${name}: is required`);
  }
  const properties = schema.properties ?? {};
  for (const [name, field] of Object.entries(fields)) {
    // Own members only: "constructor" is not a declared property.
    const property = Object.hasOwn(properties, name) ? properties[name] : undefined;
    if (property) problems.push(...validate(property, field, `${at}.${name}`));
    else if (schema.additionalProperties === false) {
      problems.push(`${at}.${name}: is not a known property`);
    }
  }
  return problems;
}
