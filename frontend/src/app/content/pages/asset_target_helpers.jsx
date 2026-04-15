function targetStudioParseChapterIndex(value) {
  const raw = String(value || '');
  const match = raw.match(/第\s*(\d+)\s*章/);
  if (match) return Number(match[1] || 0) || Number.MAX_SAFE_INTEGER;
  const num = raw.match(/\d+/);
  if (num) return Number(num[0] || 0) || Number.MAX_SAFE_INTEGER;
  return Number.MAX_SAFE_INTEGER;
}

function targetStudioNormalizeAssetUrl(url, apiBase) {
  const u = String(url || '').trim();
  if (!u) return '';
  return u.startsWith('http') || u.startsWith('data:') ? u : `${apiBase}${u}`;
}

function targetStudioGetFrameText(frame) {
  const promptObj = frame?.video_prompt;
  const fullPrompt = typeof promptObj === 'string'
    ? promptObj
    : String(promptObj?.full_prompt || '');
  return `${String(frame?.scene_description || '')} ${fullPrompt}`.replace(/\s+/g, ' ').trim();
}

function targetStudioExtractFrameLookCue(frame) {
  const text = targetStudioGetFrameText(frame);
  if (!text) return '';

  const cues = [];
  const seen = new Set();
  const addCue = (value) => {
    const t = String(value || '').trim();
    if (!t || seen.has(t)) return;
    seen.add(t);
    cues.push(t);
  };

  const wearPatterns = [
    /穿着([^，。；,.]{1,16})/,
    /身穿([^，。；,.]{1,16})/,
    /换上([^，。；,.]{1,16})/,
    /穿着?了([^，。；,.]{1,16})/,
  ];
  wearPatterns.forEach((rule) => {
    const m = text.match(rule);
    if (m?.[1]) addCue(m[1]);
  });

  const keywordList = [
    '晚礼服', '白色裙子', '连衣裙', '短裙', '长裙', '校服', '运动服', '西装', '便装', '睡衣', '旗袍', '制服',
    '大衣', '外套', '衬衫', '牛仔裤', '篮球鞋', '运动鞋', '高跟鞋', '皮鞋', '帽子', '围巾', '手套', '披风',
    '背包', '公文包', '雨伞', '耳机'
  ];
  keywordList.forEach((word) => {
    if (text.includes(word)) addCue(word);
  });

  const propPatterns = [
    /拿着([^，。；,.]{1,12})/,
    /手持([^，。；,.]{1,12})/,
    /背着([^，。；,.]{1,12})/,
  ];
  propPatterns.forEach((rule) => {
    const m = text.match(rule);
    if (m?.[1]) addCue(`拿着${m[1]}`);
  });

  return cues.slice(0, 2).join('、');
}

function targetStudioParseFrameIdsFromSourceNote(sourceNote) {
  const text = String(sourceNote || '');
  if (!text.includes('frames=')) return [];
  const match = text.match(/frames=([^;]+)/);
  if (!match?.[1]) return [];
  return String(match[1])
    .split(',')
    .map((x) => String(x || '').trim())
    .filter(Boolean);
}

function targetStudioHasFrameIntersection(frameIds, goalFrameSet) {
  if (!goalFrameSet || !goalFrameSet.size || !Array.isArray(frameIds) || !frameIds.length) return false;
  return frameIds.some((id) => goalFrameSet.has(String(id || '').trim()));
}

function targetStudioIncludesRequiredLook(text, normalizedRequiredLook) {
  if (!normalizedRequiredLook) return false;
  return String(text || '').includes(normalizedRequiredLook);
}

function targetStudioRowResultKey(row) {
  return `${row?.session_id || ''}:${row?.result?.id || ''}`;
}

function targetStudioAssetMatchesGoal(asset, { boundFrameSet, normalizedRequiredLook }) {
  if (!asset) return false;
  const outfit = String(asset?.outfit_label || '').trim();
  const source = String(asset?.source_note || '').trim();
  const usedInFrames = Array.isArray(asset?.used_in_frames)
    ? asset.used_in_frames.map((x) => String(x || '').trim()).filter(Boolean)
    : [];
  const sourceFrames = targetStudioParseFrameIdsFromSourceNote(source);

  if (boundFrameSet.size > 0) {
    const hitBoundFrames = targetStudioHasFrameIntersection(usedInFrames, boundFrameSet) || targetStudioHasFrameIntersection(sourceFrames, boundFrameSet);
    if (hitBoundFrames) return true;
  }

  if (normalizedRequiredLook) {
    return targetStudioIncludesRequiredLook(outfit, normalizedRequiredLook) || targetStudioIncludesRequiredLook(source, normalizedRequiredLook);
  }

  if (outfit) return false;
  if (source.includes('look=')) {
    return source.includes('look=基础形象') || source.includes('look=基础场景');
  }
  return true;
}

function targetStudioResultMatchesGoal(session, result, { boundFrameSet, normalizedRequiredLook }) {
  const sess = session || {};
  const row = result || {};
  const outfit = String(row?.outfit_label || sess?.outfit_label || '').trim();
  const prompt = String(row?.prompt || sess?.prompt_used || '').trim();
  const source = String(row?.source_note || sess?.source_note || '').trim();
  const usedInFrames = Array.isArray(row?.used_in_frames)
    ? row.used_in_frames.map((x) => String(x || '').trim()).filter(Boolean)
    : [];
  const sourceFrames = targetStudioParseFrameIdsFromSourceNote(source);

  if (boundFrameSet.size > 0) {
    const hitBoundFrames = targetStudioHasFrameIntersection(usedInFrames, boundFrameSet) || targetStudioHasFrameIntersection(sourceFrames, boundFrameSet);
    if (hitBoundFrames) return true;
  }

  if (normalizedRequiredLook) {
    return targetStudioIncludesRequiredLook(outfit, normalizedRequiredLook)
      || targetStudioIncludesRequiredLook(prompt, normalizedRequiredLook)
      || targetStudioIncludesRequiredLook(source, normalizedRequiredLook);
  }

  if (outfit) return false;
  if (source.includes('look=')) {
    return source.includes('look=基础形象') || source.includes('look=基础场景');
  }
  return true;
}

function targetStudioBuildPromptWithRequiredLook(basePrompt, normalizedRequiredLook) {
  const raw = String(basePrompt || '').trim();
  if (!raw) return '';
  if (!normalizedRequiredLook) return raw;
  if (raw.includes(normalizedRequiredLook)) return raw;
  return `【分镜指定形象要求】${normalizedRequiredLook}。${raw}`;
}
