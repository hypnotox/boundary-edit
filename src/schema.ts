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

/** Problems with `value`, each naming the offending location; empty when valid. */
export function validate(schema: JsonSchema, value: unknown, at = "arguments"): string[] {
  if (schema.anyOf) {
    return schema.anyOf.some((option) => validate(option, value, at).length === 0)
      ? []
      : [
          `${at}: ${schema.description ? "must match its description" : "has an unsupported value"} (got ${kind(value)})`,
        ];
  }
  if (schema.enum) {
    return schema.enum.includes(value as string)
      ? []
      : [`${at}: must be one of ${schema.enum.map((option) => JSON.stringify(option)).join(", ")}`];
  }
  if (schema.type && kind(value) !== schema.type) {
    return [
      `${at}: must be ${schema.type === "array" ? "an array" : schema.type === "object" ? "an object" : `a${schema.type === "integer" ? "n" : ""} ${schema.type}`} (got ${kind(value)})`,
    ];
  }
  const problems: string[] = [];
  if (
    typeof value === "string" &&
    schema.minLength !== undefined &&
    value.length < schema.minLength
  ) {
    problems.push(`${at}: must not be empty`);
  }
  if (typeof value === "number" && schema.minimum !== undefined && value < schema.minimum) {
    problems.push(`${at}: must be at least ${schema.minimum}`);
  }
  if (Array.isArray(value)) {
    if (schema.minItems !== undefined && value.length < schema.minItems) {
      problems.push(
        `${at}: must contain at least ${schema.minItems} item${schema.minItems === 1 ? "" : "s"}`,
      );
    }
    if (schema.items) {
      for (const [index, item] of value.entries()) {
        problems.push(...validate(schema.items, item, `${at}[${index}]`));
      }
    }
  } else if (schema.type === "object") {
    const fields = value as Record<string, unknown>;
    for (const name of schema.required ?? []) {
      if (!Object.hasOwn(fields, name)) problems.push(`${at}.${name}: is required`);
    }
    for (const [name, field] of Object.entries(fields)) {
      const property =
        schema.properties && Object.hasOwn(schema.properties, name)
          ? schema.properties[name]
          : undefined;
      if (property) problems.push(...validate(property, field, `${at}.${name}`));
      else if (schema.additionalProperties === false)
        problems.push(`${at}.${name}: is not a known property`);
    }
  }
  return problems;
}
