function extractScriptOnly(text) {
  let t = String(text || '').trim();
  if (!t) return t;

  // 去掉代码块包装
  t = t.replace(/^```[\w-]*\n?/, '').replace(/\n?```$/, '').trim();

  // 若存在“剧本:"段落，优先从其后开始
  const scriptLabel = t.match(/(?:^|\n)\s*(?:影视剧本|剧本)(?:部分)?\s*[：:]\s*/);
  if (scriptLabel) {
    const idx = scriptLabel.index + scriptLabel[0].length;
    t = t.slice(idx).trim();
  }

  // 若“原文"出现在前面，且后面有场景标记，则截到第一个场景
  const markers = ['【场景', '场景1', '场景 1', 'INT.', 'EXT.'];
  let firstScene = -1;
  for (const m of markers) {
    const i = t.indexOf(m);
    if (i !== -1 && (firstScene === -1 || i < firstScene)) firstScene = i;
  }
  if (firstScene > 0) {
    const head = t.slice(0, firstScene);
    if (head.includes('原文') || head.includes('小说')) {
      t = t.slice(firstScene).trim();
    }
  }

  return t;
}

function getImageSlotUrl(images, category, itemId, slot = 'main') {
  const item = images?.[category]?.[itemId];
  if (!item) return '';
  if (typeof item === 'string') return slot === 'main' ? item : '';
  if (item?.[slot]) return item[slot];
  if (item?.views?.[slot]) return item.views[slot];
  return '';
}

function getEntityAssets(assets, category, itemId) {
  const list = assets?.[category] || [];
  return list.find(x => x?.id === itemId) || null;
}

function getApprovedAssets(assets, category, itemId) {
  const entity = getEntityAssets(assets, category, itemId);
  return entity?.approved_assets || [];
}

function getAssetGroup(assets, groupId) {
  return (assets?.asset_groups || []).find(g => g?.group_id === groupId) || null;
}

function basenameFromUrl(url) {
  const raw = String(url || '');
  if (!raw) return '';
  try {
    if (raw.startsWith('http://') || raw.startsWith('https://')) {
      const u = new URL(raw);
      const parts = (u.pathname || '').split('/').filter(Boolean);
      return parts[parts.length - 1] || '';
    }
    const clean = raw.split('?')[0].split('#')[0];
    const parts = clean.split('/').filter(Boolean);
    return parts[parts.length - 1] || '';
  } catch (_) {
    const clean = raw.split('?')[0].split('#')[0];
    const parts = clean.split('/').filter(Boolean);
    return parts[parts.length - 1] || '';
  }
}

function formatApprovedAssetLabel(item) {
  if (!item) return '';
  const typeLabelMap = {
    T: '三视图',
    S: '设定页',
    F: '正面',
    Si: '侧面',
    B: '背面',
    M: '场景主图',
    O: '装扮',
    R: '参考图',
    G: '拼合图',
  };
  const type = item.type || '';
  const main = item.asset_id || item.filename || '';
  const typeText = typeLabelMap[type] || type || '素材';
  const outfit = item.outfit_label ? ` · ${item.outfit_label}` : '';
  return `${main}（${typeText}${outfit}）`;
}

function resolveLockReference({ images, assets, category, itemId, lockValue }) {
  const value = String(lockValue || '').trim();
  if (!value) return null;
  const slotLabelMap = { main: '主参考', front: '正面', side: '侧面', back: '背面' };

  // 旧锁：slot
  if (['main', 'front', 'side', 'back'].includes(value)) {
    const url = category === 'scenes'
      ? (value === 'main' ? getImageSlotUrl(images, 'scenes', itemId, 'main') : '')
      : getImageSlotUrl(images, 'characters', itemId, value);
    if (!url) return null;
    const filename = basenameFromUrl(url) || `${itemId}_${value}.png`;
    return {
      kind: category === 'characters' ? 'character' : 'scene',
      id: itemId,
      slot: value,
      url,
      resolvedUrl: String(url).startsWith('http') ? url : `${API}${url}`,
      filename,
      label: slotLabelMap[value] || value,
    };
  }

  // 新锁：asset_id
  const approved = getApprovedAssets(assets, category, itemId);
  let hit = approved.find(a => a?.asset_id === value);
  if (!hit) {
    // 兜底：同分类全局搜索，兼容数据尚未按实体回填的情况
    const entities = assets?.[category] || [];
    for (const e of entities) {
      const m = (e?.approved_assets || []).find(a => a?.asset_id === value);
      if (m) {
        hit = m;
        break;
      }
    }
  }
  if (hit?.url) {
    const filename = hit.filename || basenameFromUrl(hit.url) || `${value}.png`;
    return {
      kind: category === 'characters' ? 'character' : 'scene',
      id: itemId,
      slot: hit.type || '',
      url: hit.url,
      resolvedUrl: String(hit.url).startsWith('http') ? hit.url : `${API}${hit.url}`,
      filename,
      label: hit.asset_id || value,
      asset_id: hit.asset_id || value,
    };
  }

  // 新锁：group_id
  if (value.startsWith('group_')) {
    const group = getAssetGroup(assets, value);
    if (group?.composed_url) {
      const filename = basenameFromUrl(group.composed_url) || `${value}.png`;
      return {
        kind: 'group',
        id: value,
        slot: 'group',
        url: group.composed_url,
        resolvedUrl: String(group.composed_url).startsWith('http') ? group.composed_url : `${API}${group.composed_url}`,
        filename,
        label: group.label || value,
        group_id: value,
      };
    }
  }

  return null;
}

function getLockDisplayText({ assets, category, itemId, lockValue }) {
  const value = String(lockValue || '').trim();
  if (!value) return '未锁定';
  const map = { front: '正面', side: '侧面', back: '背面', main: '主参考' };
  if (map[value]) return map[value];
  if (value.startsWith('group_')) {
    const group = getAssetGroup(assets, value);
    return group ? `资产组：${group.label || value}` : value;
  }
  const approved = getApprovedAssets(assets, category, itemId);
  const hit = approved.find(a => a?.asset_id === value);
  return hit ? formatApprovedAssetLabel(hit) : value;
}

function isSlotLocked({ images, assets, category, itemId, slot, lockValue }) {
  const value = String(lockValue || '').trim();
  if (!value) return false;
  if (value === slot) return true;
  const slotUrl = getImageSlotUrl(images, category, itemId, slot);
  if (!slotUrl) return false;
  const ref = resolveLockReference({ images, assets, category, itemId, lockValue: value });
  if (!ref?.url) return false;
  return String(ref.url) === String(slotUrl);
}

function countApprovedAssets(project) {
  const assets = project?.assets || {};
  const list = [...(assets.characters || []), ...(assets.scenes || [])];
  return list.reduce((sum, entity) => sum + ((entity?.approved_assets || []).length), 0);
}

function hasAllCharacterAssets(project) {
  const chars = project?.assets?.characters || [];
  if (!chars.length) return false;
  return chars.every(c => (c?.approved_assets || []).length > 0);
}

function hasExtractedAssetDefinitions(project) {
  const assets = project?.assets || {};
  const chars = assets?.characters || [];
  const scenes = assets?.scenes || [];
  return chars.length > 0 || scenes.length > 0;
}

const WORKFLOW_STEPS = [
  { id: 'global-settings', icon: '⚙️', label: '全局设定', page: 'global-settings' },
  { id: 'story', icon: '📖', label: '故事剧本', page: 'story' },
  { id: 'assets', icon: '🎨', label: '生图工作台', page: 'assets' },
  { id: 'asset-library', icon: '🗂️', label: '资产库', page: 'asset-library' },
  { id: 'knowledge-base', icon: '📚', label: '知识库', page: 'knowledge-base' },
  { id: 'storyboard', icon: '🎬', label: '分镜制作', page: 'storyboard' },
  { id: 'preview', icon: '👁️', label: '视频预览', page: 'preview' },
];

const NAV = WORKFLOW_STEPS.filter(step => !['global-settings', 'story'].includes(step.id));
const PIPELINE_IDS = WORKFLOW_STEPS.map(x => x.id);

function normalizeWorkflowStageId(stageId) {
  if (stageId === 'text-import') return 'story';
  return stageId;
}

function getStoryText(project) {
  if (!project?.story) return '';
  if (typeof project.story === 'string') return project.story;
  if (typeof project.story?.text === 'string') return project.story.text;
  if (typeof project.story?.full_text === 'string') return project.story.full_text;
  return '';
}

function computeWorkflowStatus(project, stageStatus = {}) {
  const merged = project || {};
  const hasVideo = Array.isArray(merged?.video_results) && merged.video_results.length > 0;
  const storyText = getStoryText(merged).trim();
  const storyChapters = Array.isArray(merged?.story?.chapters) ? merged.story.chapters : [];
  const hasStory = storyText.length > 0 || storyChapters.length > 0;
  const base = {
    'global-settings': 'completed',
    'story': hasStory ? 'completed' : 'pending',
    'assets': hasExtractedAssetDefinitions(merged) ? 'completed' : 'pending',
    'asset-library': hasAllCharacterAssets(merged) ? 'completed' : 'pending',
    'knowledge-base': 'always-visible',
    'storyboard': Array.isArray(merged?.storyboard?.frames) && merged.storyboard.frames.length > 0 ? 'completed' : 'pending',
    'video': hasVideo ? 'completed' : 'pending',
    'preview': hasVideo ? 'completed' : 'always-visible',
  };

  Object.entries(stageStatus || {}).forEach(([rawStageId, runtimeStatus]) => {
    const stageId = normalizeWorkflowStageId(rawStageId);
    if (!Object.prototype.hasOwnProperty.call(base, stageId)) return;
    if (runtimeStatus === 'running' || runtimeStatus === 'failed') {
      base[stageId] = runtimeStatus;
    } else if (stageId === 'preview' && runtimeStatus === 'completed') {
      base.preview = 'completed';
    }
  });

  return base;
}

function getWorkflowActiveStep(page, workflowStatus = {}) {
  if (page === 'asset-target') return 'assets';
  if (page === 'text-import') return 'story';
  const step = WORKFLOW_STEPS.find(x => x.page === page || x.id === page);
  return step?.id || 'global-settings';
}

function getBlockedWorkflowStep(targetStepId, workflowStatus = {}) {
  if (targetStepId === 'preview' || targetStepId === 'knowledge-base') return null;
  const targetIndex = WORKFLOW_STEPS.findIndex(step => step.id === targetStepId);
  if (targetIndex <= 0) return null;
  // 分镜制作页面导航时跳过资产库检查（只需有故事剧本即可），资产库校验在生成视频按钮点击时进行
  const skipSteps = ['knowledge-base', ...((targetStepId === 'storyboard') ? ['asset-library'] : [])];
  for (let i = 0; i < targetIndex; i++) {
    const stepId = WORKFLOW_STEPS[i].id;
    if (skipSteps.includes(stepId)) continue;
    const status = workflowStatus[stepId] || 'pending';
    if (status !== 'completed' && status !== 'always-visible') {
      return WORKFLOW_STEPS[i];
    }
  }
  return null;
}

function getWorkflowStatusIcon(status) {
  const statusIconMap = {
    completed: '✓',
    running: '⚙',
    failed: '✕',
    pending: '⏸',
    'always-visible': '👁',
  };
  return statusIconMap[status] || '○';
}

function buildReferenceUploadKey(category, itemId, frameId = '') {
  const c = String(category || '').trim();
  const id = String(itemId || '').trim();
  const frame = String(frameId || '').trim() || 'main';
  return `${c}:${id}:${frame}`;
}

function buildCharacterSheetPrompt(char, charPrompt, outputAspect = '16:9') {
  const aspect = normalizeOutputAspect(outputAspect);
  const canvasHint = aspect === '9:16'
    ? '竖版画幅 9:16，构图重心偏中上'
    : '横版画幅 16:9，构图均衡偏左';
  // 优先使用新的 cn_prompt，兼容旧的 views 字段
  const cnPromptHint = charPrompt?.cn_prompt || '';
  const frontHint = charPrompt?.views?.front || '';
  const sideHint = charPrompt?.views?.side || '';
  const backHint = charPrompt?.views?.back || '';

  return [
    `角色名：${char?.name || ''}`,
    `角色设定：${char?.appearance || ''}`,
    '',
    '请生成一张”角色设定规范图”成品页，二维动漫风格，信息排布清晰，可用于动画制作参考。',
    `画幅：${canvasHint}`,
    '',
    '版式要求：',
    '1）左侧占整图约三分之一，放一张超大面部特写（眼鼻口清晰，表情自然）。',
    '2）右侧占约三分之二，放全身正视图、侧视图、背视图，三视图同角色同服装同体型。',
    '3）左下补充信息区：角色主配色板（头发、皮肤、服装主色/辅色）与简短标签。',
    '4）底部局部细节区：关键饰品/身份识别物件特写。',
    '5）右侧加入比例参考（人物与刻度或标准比例参照物同画面）。',
    '6）纯净背景、清晰线稿、细节准确，禁止裁切肢体，禁止多余角色。',
    '',
    '补充要求：',
    '请参考已有角色设定并保持人物一致性；整页不需要背景音乐相关元素；文本标注简洁中文。',
    cnPromptHint ? `角色提示词参考：${cnPromptHint}` : '',
    frontHint ? `正视图参考提示：${frontHint}` : '',
    sideHint ? `侧视图参考提示：${sideHint}` : '',
    backHint ? `背视图参考提示：${backHint}` : '',
  ].filter(Boolean).join('\n');
}
