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
        entity_name: e.name,
        category: e.category,
      });
    }
  }
  return rows;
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

function assetLibraryBuildEntityFolders(filteredAssets) {
  const entityMap = new Map();
  (Array.isArray(filteredAssets) ? filteredAssets : []).forEach((asset) => {
    const entityKey = String(asset.entity_id || '');
    if (!entityKey) return;
    if (!entityMap.has(entityKey)) {
      entityMap.set(entityKey, {
        key: entityKey,
        entityId: asset.entity_id,
        entityName: asset.entity_name || asset.entity_id || '未命名实体',
        category: asset.category === 'scenes' ? 'scenes' : 'characters',
        firstApprovedAt: String(asset.approved_at || ''),
        assets: [],
      });
    }
    const entity = entityMap.get(entityKey);
    if (String(asset.approved_at || '') > String(entity.firstApprovedAt || '')) {
      entity.firstApprovedAt = String(asset.approved_at || '');
    }
    entity.assets.push(asset);
  });

  return Array.from(entityMap.values())
    .map((entity) => ({
      ...entity,
      count: entity.assets.length,
      assets: entity.assets
        .slice()
        .sort((a, b) => String(b?.approved_at || '').localeCompare(String(a?.approved_at || ''))),
    }))
    .sort((a, b) => {
      if (a.category !== b.category) return a.category === 'characters' ? -1 : 1;
      if (String(a.firstApprovedAt || '') !== String(b.firstApprovedAt || '')) {
        return String(b.firstApprovedAt || '').localeCompare(String(a.firstApprovedAt || ''));
      }
      return String(a.entityName || '').localeCompare(String(b.entityName || ''), 'zh-Hans-CN');
    });
}

function assetLibraryBuildCategoryFolders(entityFolders) {
  const groups = {
    characters: { key: 'characters', label: '角色', subtitle: '角色文件夹', entities: [], assetCount: 0 },
    scenes: { key: 'scenes', label: '场景', subtitle: '场景文件夹', entities: [], assetCount: 0 },
  };
  (Array.isArray(entityFolders) ? entityFolders : []).forEach((entity) => {
    const target = groups[entity.category === 'scenes' ? 'scenes' : 'characters'];
    target.entities.push(entity);
    target.assetCount += Number(entity.count || 0);
  });
  return Object.values(groups).filter((x) => x.entities.length > 0);
}

function assetLibraryGetVisibleEntityFolders(entityFolders, categoryKey) {
  if (!categoryKey) return [];
  return (Array.isArray(entityFolders) ? entityFolders : []).filter((x) => x.category === categoryKey);
}
