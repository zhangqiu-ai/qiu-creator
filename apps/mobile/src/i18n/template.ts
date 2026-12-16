/**
 * Fills `{name}` with a value. `{name|one|other}` picks by the number, for English plurals:
 * `{count|suggestion|suggestions}` gives "1 suggestion" and "2 suggestions".
 */
export function fillTemplate(text: string, values: Record<string, string | number>): string {
  const planned = text.replace(
    /\{(\w+)\|([^|}]*)\|([^}]*)\}/gu,
    (_, name: string, one: string, other: string) =>
      `${String(values[name])} ${Number(values[name]) === 1 ? one : other}`,
  );
  return planned.replace(/\{(\w+)\}/gu, (_, name: string) => String(values[name]));
}
