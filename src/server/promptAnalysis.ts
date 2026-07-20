/**
 * promptAnalysis.ts — 专业模式「整段提示词分析」的纯函数部分（可用性校验 + 选项清单拼接），从 taskStore.ts 抽出以便单测。
 */

/**
 * 这些段头仍可用于日志/调试时观察模型是否按建议结构输出。
 * 但专业分析不再强制要求固定格式：只要分析模型返回了非空文本，就允许作为最终提示词进入生图。
 * 原因是后台 Prompt 配置可被运营调整，硬编码段头会让“内容可用但格式不同”的结果被误判失败。
 */
export const PRO_ANALYSIS_EXPECTED_HEADERS = [
  '商品类型',
  '主商品锁定要求',
  '参考图使用规则',
  '拍摄方案',
  '正向提示词',
  '负向提示词',
];

/** 剥掉行首常见 markdown/编号/括号装饰，便于匹配 `## 商品类型：…` / `**商品类型：**` / `【商品类型】：` / `1. 商品类型:` 等变体。 */
function stripDecorations(line: string): string {
  return line
    .replace(/^[\s#>*_-]+/, '')
    .replace(/^\d+[.、)]?\s*/, '')
    .replace(/[【[\]】]/g, '')
    .replace(/\*+/g, '')
    .replace(/_+/g, '')
    .trim();
}

/**
 * 从段式文本中提取命中的建议段头，仅用于调试观察；
 * 容忍 markdown 加粗/标题、列表编号、【】、半/全角冒号等常见格式变体。
 */
export function extractSectionHeaders(text: string): string[] {
  const results: string[] = [];
  for (const rawLine of text.split('\n')) {
    const stripped = stripDecorations(rawLine);
    if (!stripped) continue;
    for (const header of PRO_ANALYSIS_EXPECTED_HEADERS) {
      if (stripped === header) { results.push(header); break; }
      if (stripped.startsWith(header)) {
        const rest = stripped.slice(header.length).trimStart();
        if (rest.startsWith('：') || rest.startsWith(':')) { results.push(header); break; }
      }
    }
  }
  return results;
}

/** 校验分析模型写回的整段提示词是否有可用内容；不强制固定章节格式。 */
export function isValidProAnalyzedPrompt(text: string): boolean {
  return text.trim().length > 0;
}

export interface OptionHintGroup {
  key: string;
  label: string;
}

/** 已选专业选项清单文本：作为「术语提示」喂给分析模型理解意图，不要求逐字照抄。 */
export function buildSelectedOptionsHintText(
  optionKeys: Record<string, string[]>,
  optionConfig: Record<string, Record<string, string>>,
  groups: readonly OptionHintGroup[],
): string {
  const lines: string[] = [];
  for (const { key, label } of groups) {
    const selected = Array.from(new Set(optionKeys[key] || []));
    if (selected.length === 0) continue;
    const group = optionConfig[key] || {};
    for (const optionKey of selected) {
      const text = (group[optionKey] || '').trim();
      if (text) lines.push(`${label}：${text}`);
    }
  }
  return lines.join('\n');
}
