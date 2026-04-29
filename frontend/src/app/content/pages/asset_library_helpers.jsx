function assetLibraryGetAllEntities(library) {
  const chars = (library?.characters || []).map((c) => ({
    id: c.id,
    name: c.name || c.id,
    category: 'characters',
    label: `角色 · ${c.name || c.id}`,
    approved: c.approved_assets || [],
    sessions: c.generation_sessions || [],
  }));
  const scenes = (library?.scenes || []).map((s) => ({
    id: s.id,
    name: s.name || s.id,
    category: 'scenes',
    label: `场景 · ${s.name || s.id}`,
    approved: s.approved_assets || [],
    sessions: s.generation_sessions || [],
  }));
  return [...chars, ...scenes];
}

function assetLibraryGetApprovedFlatList(library) {
  const rows = [];
  for (const e of assetLibraryGetAllEntities(library)) {
    for (const item of e.approved || []) {
      rows.push({
        ...item,
        entity_id: e.id,
        entity_key: e.id,
        entity_name: e.name,
        category: e.category,
      });
    }
  }
  return rows;
}

function assetLibraryParseVideoSequenceFromTitle(titleRaw) {
  const title = String(titleRaw || '').trim();
  if (!title.includes('_')) return 0;
  const head = title.split('_', 1)[0].trim();
  return /^\d+$/.test(head) ? Number(head) : 0;
}

function assetLibraryBuildStoryboardFrameMeta(storyboardFrames) {
  const map = new Map();
  const rows = Array.isArray(storyboardFrames) ? storyboardFrames : [];
  rows.forEach((frame) => {
    const frameId = String(frame?.id || '').trim();
    if (!frameId) return;
    map.set(frameId, {
      seq: Number(frame?.sequence || 0),
      chapter: String(frame?.chapter || '').trim(),
    });
  });
  return map;
}

function assetLibraryFormatVideoStatus(statusRaw) {
  const status = String(statusRaw || '').trim().toLowerCase();
  if (status === 'done') return '已完成';
  if (status === 'polling') return '生成中';
  if (status === 'pending') return '待处理';
  if (status === 'failed') return '失败';
  if (status === 'timeout') return '超时';
  return status || '未知状态';
}

function assetLibraryGetVideoFlatList(library, storyboardFrames) {
  const frameMetaById = assetLibraryBuildStoryboardFrameMeta(storyboardFrames);
  const rows = Array.isArray(library?.videos) ? library.videos : [];

  return rows.map((item, index) => {
    const frameId = String(item?.frame_id || '').trim();
    const frameMeta = frameMetaById.get(frameId) || {};
    const chapter = String(item?.chapter || frameMeta.chapter || '未分章').trim() || '未分章';
    const chapterFolder = String(item?.chapter_folder || chapter).trim() || '未分章';
    const frameSequence = Number(item?.frame_sequence || frameMeta.seq || assetLibraryParseVideoSequenceFromTitle(item?.title) || 0);
    const previewUrl = String(item?.local_url || item?.source_url || '').trim();
    const status = String(item?.status || '').trim().toLowerCase() || 'done';
    const assetId = String(item?.id || `video_${index}`);

    return {
      ...item,
      asset_id: assetId,
      category: 'videos',
      entity_id: chapterFolder,
      entity_key: `videos:${chapterFolder}`,
      entity_name: chapter,
      url: previewUrl,
      preview_url: previewUrl,
      copy_url: String(item?.local_url || item?.source_url || '').trim(),
      approved_at: String(item?.updated_at || item?.created_at || ''),
      asset_type: 'VIDEO',
      source: String(item?.model || 'video'),
      source_note: String(item?.title || ''),
      status,
      status_label: assetLibraryFormatVideoStatus(status),
      frame_sequence: frameSequence > 0 ? frameSequence : null,
    };
  });
}

function assetLibraryBuildSearchTokens(searchTextRaw) {
  return String(searchTextRaw || '')
    .trim()
    .toLowerCase()
    .split(/\s+/)
    .map((token) => token.trim())
    .filter(Boolean);
}

function assetLibraryBuildCategoryCounts(allAssets) {
  const list = Array.isArray(allAssets) ? allAssets : [];
  return {
    all: list.length,
    characters: list.filter((asset) => asset.category === 'characters').length,
    scenes: list.filter((asset) => asset.category === 'scenes').length,
    videos: list.filter((asset) => asset.category === 'videos').length,
  };
}

function assetLibraryFilterAssets(allAssets, categoryFilter, searchTokens) {
  const list = Array.isArray(allAssets) ? allAssets : [];
  const tokens = Array.isArray(searchTokens) ? searchTokens : [];
  return list.filter((asset) => {
    if (categoryFilter !== 'all' && asset.category !== categoryFilter) return false;
    if (!tokens.length) return true;
    const haystack = [
      asset.entity_name,
      asset.entity_id,
      asset.asset_id,
      asset.filename,
      asset.asset_type,
      asset.outfit_label,
      asset.source,
      asset.source_note,
      asset.title,
      asset.status,
      asset.status_label,
      asset.chapter,
      asset.chapter_folder,
      asset.frame_id,
      asset.frame_sequence ? `#${asset.frame_sequence}` : '',
    ]
      .map((v) => String(v || '').toLowerCase())
      .join(' ');
    return tokens.every((token) => haystack.includes(token));
  });
}

function assetLibraryBuildFrameSeqById(storyboardFrames) {
  const map = new Map();
  const rows = Array.isArray(storyboardFrames) ? storyboardFrames : [];
  rows.forEach((frame) => {
    const fid = String(frame?.id || '').trim();
    const seq = Number(frame?.sequence || 0);
    if (!fid) return;
    map.set(fid, seq > 0 ? seq : null);
  });
  return map;
}

function assetLibraryParseFrameIdsFromSourceNote(sourceNote) {
  const text = String(sourceNote || '');
  if (!text.includes('frames=')) return [];
  const match = text.match(/frames=([^;]+)/);
  if (!match?.[1]) return [];
  return String(match[1])
    .split(',')
    .map((x) => String(x || '').trim())
    .filter(Boolean);
}

function assetLibraryGetFrameHints(asset, frameSeqById) {
  if (asset?.category === 'videos') {
    const seq = Number(asset?.frame_sequence || frameSeqById.get(asset?.frame_id) || 0);
    if (seq > 0) return [`#${seq}`];
    const frameId = String(asset?.frame_id || '').trim();
    return frameId ? [frameId] : [];
  }

  const seqSet = new Set();
  const rawSet = new Set();
  const sourceFrames = assetLibraryParseFrameIdsFromSourceNote(asset?.source_note);
  const usedFrames = Array.isArray(asset?.used_in_frames) ? asset.used_in_frames : [];
  [...sourceFrames, ...usedFrames].forEach((frameIdRaw) => {
    const frameId = String(frameIdRaw || '').trim();
    if (!frameId) return;
    const seq = Number(frameSeqById.get(frameId) || 0);
    if (seq > 0) seqSet.add(seq);
    else rawSet.add(frameId);
  });
  const seqList = Array.from(seqSet)
    .sort((a, b) => a - b)
    .map((x) => `#${x}`);
  const rawList = Array.from(rawSet);
  return [...seqList, ...rawList];
}

function assetLibraryBuildEntityFolders(filteredAssets, library) {
  const entityMap = new Map();
  const chars = Array.isArray(library?.characters) ? library.characters : [];
  const scenes = Array.isArray(library?.scenes) ? library.scenes : [];
  const videos = Array.isArray(library?.videos) ? library.videos : [];

  chars.forEach((c) => {
    const key = String(c?.id || '');
    if (!key) return;
    entityMap.set(key, {
      key,
      entityId: c.id,
      entityName: c.name || c.id || '未命名角色',
      category: 'characters',
      firstApprovedAt: '',
      assets: [],
    });
  });

  scenes.forEach((s) => {
    const key = String(s?.id || '');
    if (!key) return;
    entityMap.set(key, {
      key,
      entityId: s.id,
      entityName: s.name || s.id || '未命名场景',
      category: 'scenes',
      firstApprovedAt: '',
      assets: [],
    });
  });

  videos.forEach((item) => {
    const chapter = String(item?.chapter || '未分章').trim() || '未分章';
    const chapterFolder = String(item?.chapter_folder || chapter).trim() || '未分章';
    const key = `videos:${chapterFolder}`;
    if (!entityMap.has(key)) {
      entityMap.set(key, {
        key,
        entityId: chapterFolder,
        entityName: chapter,
        category: 'videos',
        firstApprovedAt: '',
        assets: [],
      });
    }
  });

  (Array.isArray(filteredAssets) ? filteredAssets : []).forEach((asset) => {
    const entityKey = String(asset?.entity_key || asset?.entity_id || '');
    if (!entityKey) return;
    if (!entityMap.has(entityKey)) {
      entityMap.set(entityKey, {
        key: entityKey,
        entityId: asset.entity_id,
        entityName: asset.entity_name || asset.entity_id || '未命名实体',
        category: asset.category === 'scenes' ? 'scenes' : (asset.category === 'videos' ? 'videos' : 'characters'),
        firstApprovedAt: '',
        assets: [],
      });
    }
    const entity = entityMap.get(entityKey);
    if (String(asset.approved_at || '') > String(entity.firstApprovedAt || '')) {
      entity.firstApprovedAt = String(asset.approved_at || '');
    }
    entity.assets.push(asset);
  });

  const categoryRank = { characters: 0, scenes: 1, videos: 2 };

  return Array.from(entityMap.values())
    .map((entity) => ({
      ...entity,
      count: entity.assets.length,
      assets: entity.assets
        .slice()
        .sort((a, b) => String(b?.approved_at || '').localeCompare(String(a?.approved_at || ''))),
    }))
    .sort((a, b) => {
      const rankDiff = (categoryRank[a.category] ?? 99) - (categoryRank[b.category] ?? 99);
      if (rankDiff !== 0) return rankDiff;
      if (String(a.firstApprovedAt || '') !== String(b.firstApprovedAt || '')) {
        return String(b.firstApprovedAt || '').localeCompare(String(a.firstApprovedAt || ''));
      }
      return String(a.entityName || '').localeCompare(String(b.entityName || ''), 'zh-Hans-CN');
    });
}

function assetLibraryBuildCategoryFolders(entityFolders, library) {
  const groups = {
    characters: { key: 'characters', label: '角色', subtitle: '角色文件夹', entities: [], assetCount: 0, assetUnit: '张图' },
    scenes: { key: 'scenes', label: '场景', subtitle: '场景文件夹', entities: [], assetCount: 0, assetUnit: '张图' },
    videos: { key: 'videos', label: '视频', subtitle: '章节文件夹', entities: [], assetCount: 0, assetUnit: '条视频' },
  };

  (Array.isArray(entityFolders) ? entityFolders : []).forEach((entity) => {
    const target = groups[entity.category === 'scenes' ? 'scenes' : (entity.category === 'videos' ? 'videos' : 'characters')];
    target.entities.push(entity);
    target.assetCount += Number(entity.count || 0);
  });

  const hasChars = (library?.characters?.length || 0) > 0 || groups.characters.entities.length > 0;
  const hasScenes = (library?.scenes?.length || 0) > 0 || groups.scenes.entities.length > 0;
  const hasVideos = (library?.videos?.length || 0) > 0 || groups.videos.entities.length > 0;

  return Object.values(groups).filter((x) => (
    (x.key === 'characters' && hasChars)
    || (x.key === 'scenes' && hasScenes)
    || (x.key === 'videos' && hasVideos)
  ));
}

function assetLibraryGetVisibleEntityFolders(entityFolders, categoryKey) {
  if (!categoryKey) return [];
  return (Array.isArray(entityFolders) ? entityFolders : []).filter((x) => x.category === categoryKey);
}

function assetLibraryFormatVideoLabel(asset) {
  return String(asset?.title || asset?.filename || asset?.asset_id || '未命名视频');
}
