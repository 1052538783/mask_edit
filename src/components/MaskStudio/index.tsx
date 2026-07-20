'use client';

/**
 * Mask / 交互编辑工作台外壳：顶部按模型切换 Tab，每个模型进入它自己支持的编辑模式——
 * 不同模型的可实现方式完全不同，不能共用一套交互：
 * - image2（GPT-Image-2）：原生支持蒙版编辑，画笔涂抹 + 服务端本地强制合成兜底精度
 *   （参见 my/dock/AI相关文档/生图模型/image2/image2.md）。
 * - banana2 / banana2pro：使用多颜色区域标注；模型同时接收原图、彩色标注图和分区指令，
 *   服务端再按标注生成的 Mask 做严格合成。
 * - seedream5pro：点选/框选交互编辑，坐标归一化后拼进 Prompt 文本，没有蒙版图片
 *   （参见 my/dock/AI相关文档/生图模型/Seedream5.0pro/交互编辑指南.md）。
 */

import { useEffect, useState } from 'react';
import MaskPaintPanel from './MaskPaintPanel';
import PointBoxPanel from './PointBoxPanel';
import RegionAnnotationPanel from './RegionAnnotationPanel';
import { getModelLabel } from '../../services/displayFormat';
import type { FrontendModelConfig } from '../../services/taskApi';
import type { GenerationModel } from '../../services/database';
import type { ServerRecordMeta } from '../../services/recordsApi';

interface MaskStudioProps {
  models: FrontendModelConfig[];
  showToast: (message: string, type: 'success' | 'error' | 'info') => void;
  onRecordSaved?: (meta: ServerRecordMeta) => void;
}

const MODE_HINT: Partial<Record<GenerationModel, string>> = {
  image2: '画笔涂抹要修改的区域；蒙版会原生发给模型做编辑引导，服务端同时强制保证蒙版之外零改动。',
  banana2: '用不同颜色标注多个区域，并分别配置移除或替换要求；模型会同时参考原图与彩色标注图。',
  banana2pro: '用不同颜色标注多个区域，并分别配置移除或替换要求；模型会同时参考原图与彩色标注图。',
  seedream5pro: '点选一个位置或框选一片区域，坐标会自动写进提示词，模型据此理解编辑位置。',
};

export default function MaskStudio({ models, showToast, onRecordSaved }: MaskStudioProps) {
  const [activeModel, setActiveModel] = useState<GenerationModel | ''>('');

  useEffect(() => {
    if (!models.length) return;
    if (!activeModel || !models.some(item => item.value === activeModel)) {
      setActiveModel(models[0].value);
    }
  }, [activeModel, models]);

  if (!models.length) {
    return <div className="mask-studio"><p className="ms-status">当前没有已启用的生图模型，请联系管理员在模型后台启用后重试。</p></div>;
  }

  return (
    <div className="mask-studio-shell">
      <section className="ms-model-picker">
        <div className="ms-model-picker-title">
          <div>
            <span className="ms-section-index">编辑模型</span>
            <strong>选择适合这次修改的模型</strong>
          </div>
          <span className="ms-model-count">{models.length} 个可用</span>
        </div>
        <nav className="ms-model-tabs" aria-label="局部编辑模式切换">
          {models.map(item => (
            <button
              key={item.value}
              type="button"
              className={`ms-model-tab${activeModel === item.value ? ' active' : ''}`}
              onClick={() => setActiveModel(item.value)}
            >
              <span className="ms-model-dot" aria-hidden />
              {getModelLabel(item.value)}
            </button>
          ))}
        </nav>
        {activeModel && MODE_HINT[activeModel] && (
          <p className="ms-mode-hint"><span aria-hidden>i</span>{MODE_HINT[activeModel]}</p>
        )}
      </section>
      {activeModel === 'seedream5pro' ? (
        <PointBoxPanel key={activeModel} model={activeModel} showToast={showToast} onRecordSaved={onRecordSaved} />
      ) : activeModel === 'banana2' || activeModel === 'banana2pro' ? (
        <RegionAnnotationPanel key={activeModel} model={activeModel} showToast={showToast} onRecordSaved={onRecordSaved} />
      ) : activeModel ? (
        <MaskPaintPanel key={activeModel} model={activeModel} showToast={showToast} onRecordSaved={onRecordSaved} />
      ) : null}
    </div>
  );
}
