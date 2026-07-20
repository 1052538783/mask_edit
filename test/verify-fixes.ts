/**
 * verify-fixes.ts — 「展示数据与真实运行数据一致性」修复的最小验证脚本（不调用任何付费接口）。
 *
 * 运行：npx tsx test/verify-fixes.ts
 * 覆盖：渠道解析、上游 endpoint 拼接、tokens 缺失口径、记录三态、日志展示措辞回归。
 */
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { bananaEndpointFromChannel } from '../src/services/bananaEndpoint';
import { computeTotalTokens } from '../src/server/logging/tokens';
import { deriveRecordStatus } from '../src/services/recordStatus';
import { DEFAULT_CHANNEL_CONFIG } from '../src/server/config/defaults';
import { validateChannelConfigFile } from '../src/server/config/schema';
import { isValidProAnalyzedPrompt, buildSelectedOptionsHintText } from '../src/server/promptAnalysis';
import { modelToFamily } from '../src/server/pricing/lookup';
import { getPromptOptionEntries, readMaskEditPromptConfig, validateMaskEditPromptConfig } from '../src/server/promptCatalog';
import { renderPromptTemplate, validatePromptTemplate } from '../src/server/promptTemplate';
import { validateModelDisplayConfigFile } from '../src/server/models/schema';
import { DEFAULT_MODEL_DISPLAY_CONFIG } from '../src/server/models/defaults';

let passed = 0;
function check(name: string, fn: () => void) {
  try { fn(); passed += 1; console.log(`  ✓ ${name}`); }
  catch (error) { console.error(`  ✗ ${name}\n    ${error instanceof Error ? error.message : String(error)}`); process.exitCode = 1; }
}

console.log('1) 渠道配置驱动（banana 兜底）');
check('nano-banana-pro 默认启用渠道按 order 排序，默认 bananarouter 优先（2026-07-02 起默认启用，不再是禁用兜底）', () => {
  const pro = DEFAULT_CHANNEL_CONFIG.families['nano-banana-pro'];
  assert.ok(pro, '应存在 nano-banana-pro family');
  const enabled = pro.channels.filter(c => c.enabled).sort((a, b) => a.order - b.order);
  assert.ok(enabled.length >= 1);
  assert.equal(enabled[0].provider, 'bananarouter');
});
check('nano-banana-2 启用渠道按 order 排序，默认 bananarouter 优先', () => {
  const fam = DEFAULT_CHANNEL_CONFIG.families['nano-banana-2'];
  const enabled = fam.channels.filter(c => c.enabled).sort((a, b) => a.order - b.order);
  assert.ok(enabled.length >= 1);
  assert.equal(enabled[0].provider, 'bananarouter');
});
check('Nano Banana 默认配置使用无 -preview 主模型名', () => {
  for (const family of ['nano-banana-2', 'nano-banana-pro'] as const) {
    for (const channel of DEFAULT_CHANNEL_CONFIG.families[family].channels) {
      assert.ok(!channel.realModel.endsWith('-preview'), `${family}/${channel.id} 不应把 preview 名称作为主请求`);
    }
  }
});
check('分析模型族默认接入 Qwen3.5-flash（DashScope）与豆包（Ark）', () => {
  const qwen = DEFAULT_CHANNEL_CONFIG.families['qwen3.5-flash-analysis'];
  const doubao = DEFAULT_CHANNEL_CONFIG.families['doubao-seed-lite-analysis'];
  assert.ok(qwen, '应存在 qwen3.5-flash-analysis family');
  assert.ok(doubao, '应存在 doubao-seed-lite-analysis family');
  assert.equal(qwen.role, 'analysis');
  assert.equal(doubao.role, 'analysis');
  assert.equal(qwen.channels[0].provider, 'dashscope');
  assert.equal(qwen.channels[0].realModel, 'qwen3.5-flash');
  assert.equal(doubao.channels[0].provider, 'volcengine');
  assert.equal(doubao.channels[0].realModel, 'doubao-seed-2-0-lite-260428');
  assert.equal(DEFAULT_CHANNEL_CONFIG.families['gemini-3.1-flash-lite-analysis'].role, 'analysis');
});
check('analysisModelOrder 默认包含且仅包含三个分析族、Gemini 仍为主选、无重复', () => {
  const order = DEFAULT_CHANNEL_CONFIG.analysisModelOrder || [];
  assert.equal(order.length, 3);
  assert.equal(new Set(order).size, 3);
  assert.equal(order[0], 'gemini-3.1-flash-lite-analysis');
  assert.ok(order.includes('qwen3.5-flash-analysis'));
  assert.ok(order.includes('doubao-seed-lite-analysis'));
  for (const key of order) assert.ok(DEFAULT_CHANNEL_CONFIG.families[key], `analysisModelOrder 引用了不存在的族 ${key}`);
});
check('Seedream 5 Pro 默认接入火山 Ark 渠道', () => {
  const fam = DEFAULT_CHANNEL_CONFIG.families['seedream-5-pro'];
  assert.ok(fam, '应存在 seedream-5-pro family');
  assert.equal(modelToFamily('seedream5pro'), 'seedream-5-pro');
  assert.equal(fam.channels[0].provider, 'volcengine');
  assert.equal(fam.channels[0].realModel, 'doubao-seedream-5-0-pro-260628');
});
check('analysisModelOrder 引用不存在的族会被拒绝保存', () => {
  const unsafe = structuredClone(DEFAULT_CHANNEL_CONFIG);
  unsafe.analysisModelOrder = ['not-a-real-family'];
  assert.throws(() => validateChannelConfigFile(unsafe), /CONFIG_INVALID:.*analysisModelOrder/);
});
check('analysisModelOrder 重复条目会被拒绝保存', () => {
  const unsafe = structuredClone(DEFAULT_CHANNEL_CONFIG);
  unsafe.analysisModelOrder = ['gemini-3.1-flash-lite-analysis', 'gemini-3.1-flash-lite-analysis'];
  assert.throws(() => validateChannelConfigFile(unsafe), /CONFIG_INVALID:.*analysisModelOrder/);
});
check('渠道后台不能把任意环境变量密钥发送到任意外部 URL', () => {
  const unsafe = structuredClone(DEFAULT_CHANNEL_CONFIG);
  const channel = unsafe.families['nano-banana-2'].channels[0];
  channel.baseURL = 'https://attacker.example';
  channel.apiKeyEnv = 'TENCENT_SECRET_KEY';
  assert.throws(() => validateChannelConfigFile(unsafe), /CONFIG_INVALID:.*(?:apiKeyEnv|baseURL)/);
});
check('前端模型默认比例受 schema 约束且主模型切换会应用默认值', () => {
  const invalid = structuredClone(DEFAULT_MODEL_DISPLAY_CONFIG);
  invalid.models[0].defaultAspectRatio = 'not-a-ratio';
  assert.throws(() => validateModelDisplayConfigFile(invalid), /MODEL_CONFIG_INVALID:.*defaultAspectRatio/);
  const appSource = readFileSync(path.join(process.cwd(), 'src/App.tsx'), 'utf8');
  assert.ok(appSource.includes('defaultsAppliedForModel'));
  assert.ok(appSource.includes('setImageSize(modelConfig.defaultResolution)'));
  assert.ok(appSource.includes('setAspectRatio(modelConfig.defaultAspectRatio)'));
});

console.log('2) 上游 endpoint 由 baseURL(origin)+realModel 拼接');
check('apiyi 的 /v1 baseURL 取 origin，落到 /v1beta（不出现 /v1/v1beta）', () => {
  const url = bananaEndpointFromChannel('https://api.apiyi.com/v1', 'gemini-3-pro-image-preview');
  assert.equal(url, 'https://api.apiyi.com/v1beta/models/gemini-3-pro-image-preview:generateContent');
  assert.ok(!url.includes('/v1/v1beta'));
});
check('bananarouter host baseURL 正常拼接', () => {
  const url = bananaEndpointFromChannel('https://api.bananarouter.com', 'gemini-3.1-flash-image-preview');
  assert.equal(url, 'https://api.bananarouter.com/v1beta/models/gemini-3.1-flash-image-preview:generateContent');
});
check('改 realModel → 请求 URL 同步变化', () => {
  const a = bananaEndpointFromChannel('https://api.bananarouter.com', 'model-a');
  const b = bananaEndpointFromChannel('https://api.bananarouter.com', 'model-b');
  assert.notEqual(a, b);
  assert.ok(a.includes('model-a') && b.includes('model-b'));
});

console.log('3) Tokens 缺失口径（缺失≠0）');
check('上游未返回 usage → totalTokens = undefined（不是 0）', () => {
  assert.equal(computeTotalTokens(undefined), undefined);
  assert.equal(computeTotalTokens(null), undefined);
});
check('部分字段缺失按存在值计', () => {
  assert.equal(computeTotalTokens({ promptTokens: 5 }), 5);
  assert.equal(computeTotalTokens({ completionTokens: 7 }), 7);
});
check('完整 usage 求和', () => {
  assert.equal(computeTotalTokens({ promptTokens: 10, completionTokens: 20 }), 30);
});

console.log('4) 生成记录三态（缺日志≠成功）');
check('无 apiLog → unknown', () => assert.equal(deriveRecordStatus(undefined), 'unknown'));
check('success:false → failed', () => assert.equal(deriveRecordStatus({ success: false }), 'failed'));
check('success:true → success', () => assert.equal(deriveRecordStatus({ success: true }), 'success'));

console.log('5) 日志展示措辞回归（后台日志可查完整上游请求/响应）');
const root = process.cwd();
const forbidden: { file: string; text: string }[] = [
  { file: 'src/components/RecordsView/index.tsx', text: '完整 API 请求' },
  { file: 'src/components/RecordsView/index.tsx', text: '完整 API 返回' },
  { file: 'src/app/SSAdmin/logs/LogsViewer.tsx', text: '原始日志 JSON</' },
  { file: 'src/devtools/LogPanel.tsx', text: '真实上游返回（完整原始）' },
  { file: 'src/app/SSAdmin/cost/CostView.tsx', text: 'Tokens 是模型返回的真实用量' },
];
for (const { file, text } of forbidden) {
  check(`${file} 不再包含「${text}」`, () => {
    const content = readFileSync(path.join(root, file), 'utf8');
    assert.ok(!content.includes(text), `仍包含不准确措辞：${text}`);
  });
}
check('后台 API 日志页展示完整 API 请求', () => {
  const content = readFileSync(path.join(root, 'src/app/SSAdmin/logs/LogsViewer.tsx'), 'utf8');
  assert.ok(content.includes('完整 API 请求'), '后台日志页应提供完整 API 请求展示');
});
check('后台 API 日志页展示完整 API 响应', () => {
  const content = readFileSync(path.join(root, 'src/app/SSAdmin/logs/LogsViewer.tsx'), 'utf8');
  assert.ok(content.includes('完整 API 响应'), '后台日志页应提供完整 API 响应展示');
});

console.log('6) banana 跨渠道兜底：不得在 model-not-found 上短路（每渠道 realModel 可不同）');
check('generateBananaWithChannels 函数体内不含 image2 式的 param 短路（classifyError）', () => {
  const content = readFileSync(path.join(root, 'src/services/geminiApi.ts'), 'utf8');
  const start = content.indexOf('async function generateBananaWithChannels');
  const end = content.indexOf('\n}\n', start);
  assert.ok(start >= 0 && end > start, '找不到 generateBananaWithChannels 函数体');
  const body = content.slice(start, end);
  assert.ok(!body.includes('classifyError'), 'generateBananaWithChannels 不应包含 classifyError 短路——各渠道 realModel 不同，一个渠道 model-not-found 不代表其他渠道也失败，必须继续兜底');
});

check('智能比例优先使用场景构图参考图，缺失时回退首张主图', () => {
  const taskStoreSource = readFileSync(path.join(root, 'src/server/taskStore.ts'), 'utf8');
  const adapterSource = readFileSync(path.join(root, 'src/services/geminiApi.ts'), 'utf8');
  assert.ok(taskStoreSource.includes("images.ecommerce.find(image => image.slot === 'scene') || images.ecommerce[0]"));
  assert.ok(taskStoreSource.includes('smartAspectSource: img === smartAspectReference'));
  assert.ok(adapterSource.includes('images.find(image => image.smartAspectSource) || images[0]'));
});

check('Image2 默认停用且仍可由后台配置重新启用', () => {
  const defaultsSource = readFileSync(path.join(root, 'src/server/models/defaults.ts'), 'utf8');
  const adminSource = readFileSync(path.join(root, 'src/app/SSAdmin/models/ModelsEditor.tsx'), 'utf8');
  const taskStoreSource = readFileSync(path.join(root, 'src/server/taskStore.ts'), 'utf8');
  assert.match(defaultsSource, /modelKey: 'image2'[\s\S]{0,260}enabled: false/);
  assert.ok(adminSource.includes("mutate(index, 'enabled', event.target.checked)"));
  assert.ok(taskStoreSource.includes('if (!isModelEnabled(model))'));
});

check('后台停用全部模型时前端不偷偷回退到 banana2', () => {
  const appSource = readFileSync(path.join(root, 'src/App.tsx'), 'utf8');
  const effectiveModelsStart = appSource.indexOf('const effectiveGenerationModels');
  const effectiveModelsEnd = appSource.indexOf('const effectiveOutputFormat', effectiveModelsStart);
  assert.ok(effectiveModelsStart >= 0 && effectiveModelsEnd > effectiveModelsStart);
  const effectiveModelsBlock = appSource.slice(effectiveModelsStart, effectiveModelsEnd);
  assert.ok(!effectiveModelsBlock.includes("['banana2']"));
  assert.ok(appSource.includes('当前没有已启用的生图模型'));
});

console.log('7) 专业模式「整段提示词分析」— 可用性校验（isValidProAnalyzedPrompt）');
const FULL_SECTION_TEXT = ['商品类型', '主商品锁定要求', '参考图使用规则', '拍摄方案', '正向提示词', '负向提示词']
  .map(header => `<${header}>\n内容`).join('\n\n');
check('建议段头齐全 → 通过', () => assert.equal(isValidProAnalyzedPrompt(FULL_SECTION_TEXT), true));
check('只有四段但内容可用 → 通过（不再强制章节格式）', () => {
  const text = ['商品类型', '主商品锁定要求', '参考图使用规则', '拍摄方案'].map(h => `${h}：\n内容`).join('\n\n');
  assert.equal(isValidProAnalyzedPrompt(text), true);
});
check('无段头的完整自然语言提示词 → 通过', () => {
  const text = '以主商品图为强参考，保持产品本体、颜色、图案、材质和结构一致，生成真实商业摄影质感。';
  assert.equal(isValidProAnalyzedPrompt(text), true);
});
check('空文本 → 不通过', () => assert.equal(isValidProAnalyzedPrompt('   '), false));
check('只有换行和制表符 → 不通过', () => assert.equal(isValidProAnalyzedPrompt('\n\t  \n'), false));
check('缺正向/负向提示词段头但有可用内容 → 通过', () => {
  const text = ['商品类型', '主商品锁定要求', '参考图使用规则', '拍摄方案'].map(h => `<${h}>\n内容`).join('\n\n');
  assert.equal(isValidProAnalyzedPrompt(text), true);
});
check('只有模型返回的一段简短提示词 → 通过', () => {
  assert.equal(isValidProAnalyzedPrompt('高清电商商品重拍图，干净自然光，主体清晰。'), true);
});

console.log('8) 已选专业选项清单拼接（buildSelectedOptionsHintText）');
const OPTION_GROUPS = [
  { key: 'material', label: '面料材质' },
  { key: 'photoStyle', label: '拍摄风格' },
] as const;
check('选中项按 label：文案 格式拼接，未选组不出现', () => {
  const text = buildSelectedOptionsHintText(
    { material: ['棉'], photoStyle: [] },
    { material: { 棉: '面料：棉，质感自然。' }, photoStyle: { 简约现代风: '风格氛围：简约现代风。' } },
    OPTION_GROUPS,
  );
  assert.equal(text, '面料材质：面料：棉，质感自然。');
});
check('全部未选 → 空字符串（不注入无意义的空段）', () => {
  const text = buildSelectedOptionsHintText({ material: [], photoStyle: [] }, {}, OPTION_GROUPS);
  assert.equal(text, '');
});
check('同一组多选 → 每项各占一行', () => {
  const text = buildSelectedOptionsHintText(
    { material: ['棉', '亚麻'], photoStyle: [] },
    { material: { 棉: '面料：棉。', 亚麻: '面料：亚麻。' }, photoStyle: {} },
    OPTION_GROUPS,
  );
  assert.equal(text, '面料材质：面料：棉。\n面料材质：面料：亚麻。');
});

console.log('9) Prompt 全量配置化（运行时不得藏业务提示词）');
check('Prompt 配置 schema v3 包含全部拼装模板', () => {
  const config = readMaskEditPromptConfig();
  assert.equal(config.schemaVersion, 3);
  assert.ok(config.promptAssembly.analysisRequestTemplate.includes('{{metaInstruction}}'));
  assert.ok(config.promptAssembly.generationRequestTemplate.includes('{{prompt}}'));
  assert.ok(config.promptAssembly.referenceItemTemplate.includes('{{role}}'));
});
check('模板条件区块按变量是否为空控制', () => {
  const template = 'A{{#if note}}\n说明：{{note}}{{/if}}\nB';
  assert.equal(renderPromptTemplate(template, { note: '' }), 'A\nB');
  assert.equal(renderPromptTemplate(template, { note: '自定义' }), 'A\n说明：自定义\nB');
});
check('模板中未知变量会在保存时被拒绝', () => {
  assert.throws(
    () => validatePromptTemplate('{{known}} {{typo}}', ['known'], 'test'),
    /unknown variables: typo/,
  );
});
check('生图请求模板支持并校验比例/尺寸变量', () => {
  validatePromptTemplate('{{aspectRatio}} {{outputSize}} {{outputSpec}} {{resolution}}', ['aspectRatio', 'outputSize', 'outputSpec', 'resolution'], 'generationRequestTemplate');
  const source = readFileSync(path.join(root, 'src/server/promptCatalog.ts'), 'utf8');
  for (const variable of ['aspectRatio', 'outputSize', 'outputSpec', 'resolution']) assert.ok(source.includes(`'${variable}'`));
});
check('旧页面提交已废弃业务规则变量时自动迁移，不阻断保存', () => {
  const legacyConfig = structuredClone(readMaskEditPromptConfig()) as any;
  legacyConfig.promptAssembly.referenceUsageTemplate = '{{#if productConsistencyRule}}{{productConsistencyRule}}\n{{/if}}{{#if sceneRule}}{{sceneRule}}\n{{/if}}{{#if referenceItems}}参考图：\n{{referenceItems}}{{/if}}';
  legacyConfig.promptAssembly.productConsistencyRule = '旧产品规则';
  legacyConfig.promptAssembly.sceneWithReferenceRule = '旧场景规则';
  const normalized = validateMaskEditPromptConfig(legacyConfig);
  assert.equal(normalized.promptAssembly.referenceUsageTemplate, '{{#if referenceItems}}参考图：\n{{referenceItems}}{{/if}}');
  assert.ok(!('productConsistencyRule' in normalized.promptAssembly));
});
check('taskStore 不再包含主图/场景业务提示词常量', () => {
  const content = readFileSync(path.join(root, 'src/server/taskStore.ts'), 'utf8');
  for (const forbiddenText of ['MAIN_PRODUCT_LOCK_TEXT', 'SCENE_REFERENCE_LOCK_TEXT', '产品一致性规则：', '场景一致性规则：', '场景生成规则：']) {
    assert.ok(!content.includes(forbiddenText), `taskStore 仍包含硬编码提示词：${forbiddenText}`);
  }
});
check('主图与场景图统一读取后台 aiRole，不再按 slot key 覆盖', () => {
  const content = readFileSync(path.join(root, 'src/server/taskStore.ts'), 'utf8');
  const start = content.indexOf('function referenceRoleText');
  const end = content.indexOf('\n}\n', start);
  const body = content.slice(start, end);
  assert.ok(body.includes('slot?.aiRole'));
  assert.ok(!body.includes("slot.key === 'main'"));
  assert.ok(!body.includes("slot.key === 'scene'"));
});
check('通用生图：后台不内置任何业务提示词（无选项组、生图模板只透传用户提示词）', () => {
  const config = readMaskEditPromptConfig();
  for (const group of getPromptOptionEntries(config)) {
    assert.equal(group.options.length, 0, `选项组 ${group.key} 不应再内置任何选项提示词`);
  }
  assert.equal(config.promptAssembly.generationRequestTemplate, '{{prompt}}', '生图请求模板必须只透传用户提示词');
  assert.ok(!('mask_edit.proAnalysis' in config.prompts), '不应再配置分析元指令（分析阶段已关闭）');
  for (const slot of config.referenceSlots) {
    assert.equal(slot.aiRole, '', `参考图槽位 ${slot.key} 不应内置 AI 用途文案`);
    assert.equal(slot.required, false, `参考图槽位 ${slot.key} 应为可选（支持纯文生图）`);
  }
});

console.log('10) GPT-Image-2 渠道契约（有图必须 edits + multipart 文件）');
const imageAdapterPath = path.join(root, 'src/services/geminiApi.ts');
const imageAdapterSource = readFileSync(imageAdapterPath, 'utf8');
const openApiSource = readFileSync(path.join(root, 'openapi.yaml'), 'utf8');

function functionSource(source: string, functionName: string, nextFunctionName: string): string {
  const start = source.indexOf(`async function ${functionName}`);
  const end = source.indexOf(`async function ${nextFunctionName}`, start + 1);
  assert.ok(start >= 0 && end > start, `无法定位 ${functionName} 函数`);
  return source.slice(start, end);
}

check('OpenAPI 明示百度上游有图/无图分流契约', () => {
  assert.match(openApiSource, /withReferences: \/images\/edits/);
  assert.match(openApiSource, /withoutReferences: \/images\/generations/);
  assert.match(openApiSource, /referenceField: image\[\]/);
});

for (const [name, nextName] of [
  ['generateWithGptImage2', 'generateWithBananaRouterGptImage2'],
  ['generateWithBananaRouterGptImage2', 'generateWithMtuoGptImage2'],
  ['generateWithMtuoGptImage2', 'generateWithBaiduGptImage2'],
  ['generateWithBaiduGptImage2', 'generateImage2WithFallback'],
] as const) {
  check(`${name}: 任意参考图都选 edits，无图才选 generations`, () => {
    const body = functionSource(imageAdapterSource, name, nextName);
    assert.match(body, /images\.length > 0 \? [A-Z0-9_]+_EDITS_ENDPOINT : [A-Z0-9_]+_GENERATIONS_ENDPOINT/);
    assert.match(body, /new FormData\(\)/);
    assert.match(body, /Promise\.all\(images\.map\(inlineDataToFile\)\)/);
  });
}

check('百度有图请求严格使用 image[]，并且不发 output_format', () => {
  const body = functionSource(imageAdapterSource, 'generateWithBaiduGptImage2', 'generateImage2WithFallback');
  assert.ok(body.includes("formData.append('image[]', file)"));
  assert.ok(body.includes("allowOutputFormat: false"));
  assert.ok(!body.includes("formData.append('output_format'"));
  const multipart = body.slice(body.indexOf('const formData = new FormData()'));
  const orderedTokens = [
    "formData.append('model'",
    "formData.append('prompt'",
    "formData.append('n'",
    "formData.append('size'",
    "formData.append('quality'",
    "formData.append('image[]'",
  ];
  let previous = -1;
  for (const token of orderedTokens) {
    const current = multipart.indexOf(token);
    assert.ok(current > previous, `百度 multipart 字段顺序错误：${token}`);
    previous = current;
  }
});

check('API易 Official 不再误发 gpt-image-2-vip，使用 gpt-image-2 + image[]', () => {
  assert.ok(imageAdapterSource.includes("requestProfile === 'official' ? 'gpt-image-2'"));
  assert.ok(imageAdapterSource.includes("requestProfile === 'official' ? 'image[]' : 'image'"));
  assert.ok(imageAdapterSource.includes("generateWithGptImage2(apiYiKey, parts, aspectRatio, imageSize, outputFormat, 'vip', false, t, 'official')"));
});

check('URL-only 参考图先受限下载为 File，不得把 URL 字符串塞入 multipart', () => {
  assert.ok(imageAdapterSource.includes('async function downloadRemoteImageAsFile'));
  assert.ok(imageAdapterSource.includes("redirect: 'error'"));
  assert.ok(imageAdapterSource.includes("mimeType.startsWith('image/')"));
  assert.ok(imageAdapterSource.includes("await lookup(hostname, { all: true, verbatim: true })"));
  assert.ok(imageAdapterSource.includes('detectedImageMimeType(bytes)'));
  assert.ok(imageAdapterSource.includes('100_000_000'));
  assert.ok(imageAdapterSource.includes('OPENAI_IMAGE_MAX_REFERENCE_BYTES'));
  assert.ok(imageAdapterSource.includes("throw new Error('参考图 URL 不得指向本机、链路本地或内网地址。')"));
  assert.ok(!/formData\.append\([^\n]+(?:sourceUrl|remoteImageUrl)/.test(imageAdapterSource));
});

check('每个兜底渠道都调用自己的请求组装器，不复用前一渠道 body', () => {
  const start = imageAdapterSource.indexOf('async function generateImage2WithFallback');
  const end = imageAdapterSource.indexOf('function wrapErrorWithLog', start + 1);
  assert.ok(start >= 0 && end > start, '无法定位 generateImage2WithFallback 函数');
  const body = imageAdapterSource.slice(start, end);
  for (const adapter of [
    'generateWithMtuoGptImage2',
    'generateWithBaiduGptImage2',
    'generateWithGptImage2',
    'generateWithBananaRouterGptImage2',
  ]) {
    assert.ok(body.includes(adapter), `兜底链缺少 ${adapter} 独立组装器`);
  }
});

console.log('11) 异步任务生命周期与结果持久化契约');
const taskStoreSource = readFileSync(path.join(root, 'src/server/taskStore.ts'), 'utf8');
const taskApiSource = readFileSync(path.join(root, 'src/services/taskApi.ts'), 'utf8');
check('30 分钟扫描将运行中任务转为 failed/TASK_TIMEOUT，不直接删除', () => {
  const body = taskStoreSource.slice(taskStoreSource.indexOf('export function sweepExpiredTasks'), taskStoreSource.indexOf('function installTaskCleanupTimer'));
  assert.ok(body.includes("task.status = 'failed'"));
  assert.ok(body.includes("task.errorCode = 'TASK_TIMEOUT'"));
  assert.ok(body.indexOf('taskMap.delete(taskId)') > body.indexOf('if (now - task.updatedAt <= TERMINAL_TASK_TTL_MS)'));
});
check('提交记录落盘失败时不启动异步生图', () => {
  const body = taskStoreSource.slice(taskStoreSource.indexOf('export function submitGenerationTask'), taskStoreSource.indexOf('function validateTaskSubmission'));
  assert.ok(body.includes("throw new Error('TASK_PERSIST_FAILED:"));
  assert.ok(body.indexOf("throw new Error('TASK_PERSIST_FAILED:") < body.indexOf('setTimeout('));
});
check('成功状态只能在结果明细成功落盘后写入', () => {
  const body = taskStoreSource.slice(taskStoreSource.indexOf('async function runGenerationTask'), taskStoreSource.indexOf('async function buildMemoryImageResult'));
  assert.ok(body.indexOf('persistDetailSafe(taskId, { memoryResults') < body.indexOf("task.status = 'success'"));
  assert.ok(body.includes('TASK_STATE_PERSIST_FAILED'));
});
check('任务查询的 fetch 与 JSON body 解析共用同一个超时 finally', () => {
  const body = taskApiSource.slice(taskApiSource.indexOf('async function fetchJsonWithTimeout'), taskApiSource.indexOf('function wait('));
  assert.ok(body.indexOf('await parseJsonResponse<T>(response)') < body.indexOf('window.clearTimeout(timer)'));
  assert.ok(body.includes('signal: controller.signal'));
});
check('Nano Banana 仅在模型不存在时尝试 preview 兼容别名', () => {
  assert.ok(imageAdapterSource.includes('function previewAliasForImageModel'));
  assert.ok(imageAdapterSource.includes('isUpstreamModelNotFound(primaryError)'));
  assert.ok(imageAdapterSource.includes('apiLog?.statusCode === 404'));
});

console.log(`\n完成：${passed} 项通过${process.exitCode ? '，存在失败项' : ''}`);
