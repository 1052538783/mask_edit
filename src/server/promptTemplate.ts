/**
 * Prompt 模板渲染器。
 *
 * 业务文案全部来自后台配置；这里仅负责变量替换和可选区块控制。
 * 支持：{{variable}} 与 {{#if variable}}...{{/if}}。
 */

export type PromptTemplateVariables = Record<string, string | number | boolean | null | undefined>;

const CONDITIONAL_PATTERN = /{{#if\s+([A-Za-z][A-Za-z0-9_]*)}}([\s\S]*?){{\/if}}/g;
const VARIABLE_PATTERN = /{{\s*([A-Za-z][A-Za-z0-9_]*)\s*}}/g;
const TEMPLATE_TOKEN_PATTERN = /{{[^{}]+}}/g;

function variableText(value: PromptTemplateVariables[string]): string {
  if (value === null || value === undefined || value === false) return '';
  return String(value);
}

export function templateVariableNames(template: string): string[] {
  const names = new Set<string>();
  for (const match of template.matchAll(/{{(?:#if\s+)?([A-Za-z][A-Za-z0-9_]*)\s*}}/g)) {
    names.add(match[1]);
  }
  return [...names];
}

export function validatePromptTemplate(template: string, allowedVariables: readonly string[], fieldName: string): void {
  const allowed = new Set(allowedVariables);
  const unknown = templateVariableNames(template).filter(name => !allowed.has(name));
  if (unknown.length) {
    throw new Error(`PROMPT_CONFIG_INVALID:${fieldName} contains unknown variables: ${unknown.join(', ')}`);
  }
  const stripped = template
    .replace(/{{#if\s+[A-Za-z][A-Za-z0-9_]*}}/g, '')
    .replace(/{{\/if}}/g, '')
    .replace(VARIABLE_PATTERN, '');
  if (TEMPLATE_TOKEN_PATTERN.test(stripped)) {
    throw new Error(`PROMPT_CONFIG_INVALID:${fieldName} contains invalid template syntax`);
  }
  const opens = (template.match(/{{#if\s+[A-Za-z][A-Za-z0-9_]*}}/g) || []).length;
  const closes = (template.match(/{{\/if}}/g) || []).length;
  if (opens !== closes) {
    throw new Error(`PROMPT_CONFIG_INVALID:${fieldName} contains unmatched if blocks`);
  }
}

export function renderPromptTemplate(template: string, variables: PromptTemplateVariables): string {
  let rendered = template;
  let previous = '';
  while (rendered !== previous) {
    previous = rendered;
    rendered = rendered.replace(CONDITIONAL_PATTERN, (_match, name: string, body: string) => (
      variableText(variables[name]).trim() ? body : ''
    ));
  }
  rendered = rendered.replace(VARIABLE_PATTERN, (_match, name: string) => variableText(variables[name]));
  return rendered.trim();
}
