function assetsParseChapterIndex(value) {
  const raw = String(value || '');
  const match = raw.match(/第\s*(\d+)\s*章/);
  if (match) return Number(match[1] || 0) || Number.MAX_SAFE_INTEGER;
  const num = raw.match(/\d+/);
  if (num) return Number(num[0] || 0) || Number.MAX_SAFE_INTEGER;
  return Number.MAX_SAFE_INTEGER;
}

function assetsGetFrameText(frame) {
  const promptObj = frame?.video_prompt;
  const fullPrompt = typeof promptObj === 'string'
    ? promptObj
    : String(promptObj?.full_prompt || '');
  return `${String(frame?.scene_description || '')} ${fullPrompt}`.replace(/\s+/g, ' ').trim();
}

function assetsInferCharacterLookHint(frame) {
  const text = assetsGetFrameText(frame);
  if (!text) return '基础形象';
  const hints = [];
  const seen = new Set();
  const add = (value) => {
    const t = String(value || '').trim();
    if (!t || seen.has(t)) return;
    seen.add(t);
    hints.push(t);
  };

  const wearMatch = text.match(/穿着([^，。；,.]{1,16})/);
  if (wearMatch?.[1]) add(wearMatch[1]);
  const wearAlt = text.match(/身穿([^，。；,.]{1,16})/);
  if (wearAlt?.[1]) add(wearAlt[1]);
  const wearSwap = text.match(/换上([^，。；,.]{1,16})/);
  if (wearSwap?.[1]) add(wearSwap[1]);

  const keywordList = [
    '晚礼服', '白色裙子', '连衣裙', '短裙', '长裙', '校服', '运动服', '西装', '便装', '睡衣', '旗袍', '制服',
    '大衣', '外套', '衬衫', '牛仔裤', '篮球鞋', '运动鞋', '高跟鞋', '皮鞋', '帽子', '围巾', '手套', '披风'
  ];
  keywordList.forEach((word) => {
    if (text.includes(word)) add(word);
  });

  const propMatch = text.match(/拿着([^，。；,.]{1,12})/);
  if (propMatch?.[1]) add(`拿着${propMatch[1]}`);

  if (!hints.length) return '基础形象';
  const composed = hints.slice(0, 3).join('、');
  return composed.length > 36 ? `${composed.slice(0, 36)}...` : composed;
}

function assetsInferSceneHint(frame) {
  const text = assetsGetFrameText(frame);
  if (!text) return '基础场景';
  const hints = [];
  const add = (value) => {
    const t = String(value || '').trim();
    if (!t || hints.includes(t)) return;
    hints.push(t);
  };
  ['清晨', '白天', '黄昏', '夜晚', '雨夜', '雪夜', '室内', '室外'].forEach((word) => {
    if (text.includes(word)) add(word);
  });
  const moodMatch = text.match(/氛围[：: ]?([^，。；,.]{1,10})/);
  if (moodMatch?.[1]) add(moodMatch[1]);
  if (!hints.length) return '基础场景';
  return hints.slice(0, 2).join('、');
}

function assetsBuildGoalStats(entity, lookHint) {
  const hint = String(lookHint || '').trim();
  const approvedRows = Array.isArray(entity?.approved_assets) ? entity.approved_assets : [];
  const draftRows = Array.isArray(entity?.generation_sessions)
    ? entity.generation_sessions.flatMap((sess) => (Array.isArray(sess?.results) ? sess.results : []).map((r) => ({ sess, r })))
    : [];

  const matchApproved = approvedRows.filter((item) => {
    const outfit = String(item?.outfit_label || '').trim();
    const note = String(item?.source_note || '').trim();
    if (hint === '基础形象' || hint === '基础场景') return !outfit;
    return outfit.includes(hint) || note.includes(hint);
  }).length;

  const matchDraft = draftRows.filter(({ sess, r }) => {
    if (String(r?.status || '') !== 'draft') return false;
    const outfit = String(r?.outfit_label || sess?.outfit_label || '').trim();
    const prompt = String(r?.prompt || sess?.prompt_used || '').trim();
    if (hint === '基础形象' || hint === '基础场景') return !outfit;
    return outfit.includes(hint) || prompt.includes(hint);
  }).length;

  return { approved: matchApproved, draft: matchDraft };
}

function assetsCollectTargetFrameMeta(storyboardFrames, targetId, category) {
  const relatedFrames = (Array.isArray(storyboardFrames) ? storyboardFrames : []).filter((frame) => {
    if (category === 'scenes') return String(frame?.scene_id || '') === String(targetId || '');
    const ids = Array.isArray(frame?.characters_involved)
      ? frame.characters_involved
      : (Array.isArray(frame?.characters) ? frame.characters : []);
    return ids.includes(targetId);
  });
  const chapters = [];
  const chapterSeen = new Set();
  const frameSeqs = [];
  const frameIds = [];
  relatedFrames.forEach((frame) => {
    const chapterLabel = String(frame?.chapter || '').trim();
    if (chapterLabel && !chapterSeen.has(chapterLabel)) {
      chapterSeen.add(chapterLabel);
      chapters.push(chapterLabel);
    }
    const seq = Number(frame?.sequence || 0);
    if (seq > 0) frameSeqs.push(seq);
    const fid = String(frame?.id || '').trim();
    if (fid) frameIds.push(fid);
  });
  frameSeqs.sort((a, b) => a - b);
  const firstChapter = chapters.length ? Math.min(...chapters.map(assetsParseChapterIndex)) : Number.MAX_SAFE_INTEGER;
  const firstFrame = frameSeqs.length ? frameSeqs[0] : Number.MAX_SAFE_INTEGER;
  return { chapters, frameSeqs, frameIds, firstChapter, firstFrame };
}

function assetsFormatFrameFolderTitle(seq, chapter) {
  const num = Number(seq || 0);
  if (num <= 0) return '未绑定分镜';
  return chapter ? `#${num} · ${chapter}` : `#${num}`;
}

function assetsNormalizeSeqs(values) {
  return Array.from(
    new Set(
      (Array.isArray(values) ? values : [])
        .map((x) => Number(x || 0))
        .filter((x) => x > 0)
    )
  ).sort((a, b) => a - b);
}

function assetsNormalizeChapters(values) {
  return Array.from(
    new Set(
      (Array.isArray(values) ? values : [])
        .map((x) => String(x || '').trim())
        .filter(Boolean)
    )
  ).sort((a, b) => assetsParseChapterIndex(a) - assetsParseChapterIndex(b));
}

function assetsBuildScopedGoal(goal, seqScope, chapterScope, frameMetaBySeq) {
  const scopedSeqs = assetsNormalizeSeqs(seqScope);
  const chaptersFromSeq = scopedSeqs
    .map((seq) => String(frameMetaBySeq.get(seq)?.chapter || '').trim())
    .filter(Boolean);
  const scopedChapters = assetsNormalizeChapters([
    ...(Array.isArray(chapterScope) ? chapterScope : []),
    ...chaptersFromSeq,
  ]);
  return {
    ...goal,
    frameSeqs: scopedSeqs,
    chapters: scopedChapters,
    firstFrame: scopedSeqs.length ? scopedSeqs[0] : Number(goal.firstFrame || Number.MAX_SAFE_INTEGER),
    firstChapter: scopedChapters.length
      ? Math.min(...scopedChapters.map(assetsParseChapterIndex))
      : Number(goal.firstChapter || Number.MAX_SAFE_INTEGER),
  };
}

function buildAssetsFrameMetaBySeq(storyboardFrames) {
  const map = new Map();
  (Array.isArray(storyboardFrames) ? storyboardFrames : []).forEach((frame) => {
    const seq = Number(frame?.sequence || 0);
    if (seq <= 0) return;
    const chapter = String(frame?.chapter || '').trim();
    if (!map.has(seq)) {
      map.set(seq, { seq, chapter });
    } else if (!map.get(seq).chapter && chapter) {
      map.get(seq).chapter = chapter;
    }
  });
  return map;
}

function buildAssetsGoalCards({ assetLibrary, filteredChars, filteredScenes, storyboardFrames }) {
  const charEntityMap = new Map((assetLibrary?.characters || []).map((x) => [String(x?.id || ''), x]));
  const sceneEntityMap = new Map((assetLibrary?.scenes || []).map((x) => [String(x?.id || ''), x]));

  const charGoalMap = new Map();
  (Array.isArray(storyboardFrames) ? storyboardFrames : [])
    .slice()
    .sort((a, b) => Number(a?.sequence || 0) - Number(b?.sequence || 0))
    .forEach((frame) => {
      const charIds = Array.isArray(frame?.characters_involved)
        ? frame.characters_involved
        : (Array.isArray(frame?.characters) ? frame.characters : []);
      const lookHint = assetsInferCharacterLookHint(frame);
      charIds.forEach((charId) => {
        const cid = String(charId || '').trim();
        if (!cid) return;
        const char = (Array.isArray(filteredChars) ? filteredChars : []).find((x) => String(x?.id || '') === cid);
        if (!char) return;
        const key = `char-goal:${cid}:${lookHint}`;
        if (!charGoalMap.has(key)) {
          const entity = charEntityMap.get(cid) || char;
          const stats = assetsBuildGoalStats(entity, lookHint);
          charGoalMap.set(key, {
            id: key,
            category: 'characters',
            entityId: cid,
            name: char.name || cid,
            role: char.role || '角色',
            requiredLook: lookHint,
            typeLabel: lookHint,
            chapters: [],
            frameSeqs: [],
            frameIds: [],
            firstChapter: Number.MAX_SAFE_INTEGER,
            firstFrame: Number.MAX_SAFE_INTEGER,
            approved: stats.approved,
            draft: stats.draft,
          });
        }
        const goal = charGoalMap.get(key);
        const chapter = String(frame?.chapter || '').trim();
        if (chapter && !goal.chapters.includes(chapter)) goal.chapters.push(chapter);
        const seq = Number(frame?.sequence || 0);
        if (seq > 0 && !goal.frameSeqs.includes(seq)) goal.frameSeqs.push(seq);
        const fid = String(frame?.id || '').trim();
        if (fid && !goal.frameIds.includes(fid)) goal.frameIds.push(fid);
        goal.firstChapter = Math.min(goal.firstChapter, assetsParseChapterIndex(chapter));
        if (seq > 0) goal.firstFrame = Math.min(goal.firstFrame, seq);
      });
    });

  (Array.isArray(filteredChars) ? filteredChars : []).forEach((char) => {
    const cid = String(char?.id || '').trim();
    if (!cid) return;
    const hasGoal = Array.from(charGoalMap.values()).some((g) => g.entityId === cid);
    if (hasGoal) return;
    const fallbackChapter = String(char?.first_appears || '').trim();
    const lookHint = '基础形象';
    const key = `char-goal:${cid}:${lookHint}`;
    const entity = charEntityMap.get(cid) || char;
    const stats = assetsBuildGoalStats(entity, lookHint);
    charGoalMap.set(key, {
      id: key,
      category: 'characters',
      entityId: cid,
      name: char.name || cid,
      role: char.role || '角色',
      requiredLook: lookHint,
      typeLabel: lookHint,
      chapters: fallbackChapter ? [fallbackChapter] : [],
      frameSeqs: [],
      frameIds: [],
      firstChapter: fallbackChapter ? assetsParseChapterIndex(fallbackChapter) : Number.MAX_SAFE_INTEGER,
      firstFrame: Number.MAX_SAFE_INTEGER,
      approved: stats.approved,
      draft: stats.draft,
    });
  });

  const sceneCards = (Array.isArray(filteredScenes) ? filteredScenes : []).map((scene) => {
    const meta = assetsCollectTargetFrameMeta(storyboardFrames, scene.id, 'scenes');
    const frameBound = meta.frameSeqs.length > 0;
    const hint = frameBound
      ? assetsInferSceneHint(
          (Array.isArray(storyboardFrames) ? storyboardFrames : []).find((f) => String(f?.scene_id || '') === String(scene.id || '')) || {}
        )
      : '基础场景';
    const fallbackChapters = [];
    if (!meta.chapters.length && Array.isArray(scene?.appears_in)) {
      scene.appears_in.forEach((item) => {
        const text = String(item || '').trim();
        if (text) fallbackChapters.push(text);
      });
    }
    const mergedChapters = meta.chapters.length ? meta.chapters : fallbackChapters;
    const entity = sceneEntityMap.get(String(scene?.id || '')) || scene;
    const stats = assetsBuildGoalStats(entity, hint);
    return {
      id: `scene-goal:${scene.id}:${hint}`,
      category: 'scenes',
      entityId: scene.id,
      name: scene.name || scene.id,
      typeLabel: hint,
      requiredLook: hint,
      chapters: mergedChapters,
      frameSeqs: meta.frameSeqs,
      frameIds: meta.frameIds || [],
      firstChapter: mergedChapters.length ? Math.min(...mergedChapters.map(assetsParseChapterIndex)) : meta.firstChapter,
      firstFrame: meta.firstFrame,
      approved: stats.approved,
      draft: stats.draft,
    };
  });

  const charCards = Array.from(charGoalMap.values()).map((g) => ({
    ...g,
    frameSeqs: g.frameSeqs.slice().sort((a, b) => a - b),
    chapters: g.chapters.slice().sort((a, b) => assetsParseChapterIndex(a) - assetsParseChapterIndex(b)),
  }));

  const all = [...charCards, ...sceneCards];
  all.sort((a, b) => {
    if (a.firstChapter !== b.firstChapter) return a.firstChapter - b.firstChapter;
    if (a.firstFrame !== b.firstFrame) return a.firstFrame - b.firstFrame;
    if (a.category !== b.category) return a.category === 'characters' ? -1 : 1;
    if (String(a.name) !== String(b.name)) return String(a.name).localeCompare(String(b.name), 'zh-Hans-CN');
    return String(a.typeLabel || '').localeCompare(String(b.typeLabel || ''), 'zh-Hans-CN');
  });
  return all;
}

function buildAssetsCharacterHierarchyRoots({ characterGoalCards, frameMetaBySeq, goalParentMode }) {
  if (!Array.isArray(characterGoalCards) || !characterGoalCards.length) return [];

  if (goalParentMode === 'character') {
    const rootMap = new Map();
    characterGoalCards.forEach((goal) => {
      const rootKey = `char:${goal.entityId}`;
      if (!rootMap.has(rootKey)) {
        rootMap.set(rootKey, {
          key: rootKey,
          icon: '👤',
          title: goal.name || goal.entityId || '未命名角色',
          subtitle: goal.role || '角色',
          firstChapter: Number(goal.firstChapter || Number.MAX_SAFE_INTEGER),
          firstFrame: Number(goal.firstFrame || Number.MAX_SAFE_INTEGER),
          childMap: new Map(),
        });
      }
      const root = rootMap.get(rootKey);
      root.firstChapter = Math.min(root.firstChapter, Number(goal.firstChapter || Number.MAX_SAFE_INTEGER));
      root.firstFrame = Math.min(root.firstFrame, Number(goal.firstFrame || Number.MAX_SAFE_INTEGER));

      const frameSeqs = assetsNormalizeSeqs(goal.frameSeqs);
      const chapterBuckets = new Map();
      if (frameSeqs.length) {
        frameSeqs.forEach((seq) => {
          const frameMeta = frameMetaBySeq.get(seq);
          const chapterLabel = String(frameMeta?.chapter || '').trim() || '未标注章节';
          const bucketKey = `chapter:${chapterLabel}`;
          if (!chapterBuckets.has(bucketKey)) {
            chapterBuckets.set(bucketKey, {
              localKey: bucketKey,
              chapterLabel,
              sortChapter: assetsParseChapterIndex(chapterLabel),
              sortSeq: seq,
              seqs: [],
            });
          }
          const bucket = chapterBuckets.get(bucketKey);
          bucket.seqs.push(seq);
          bucket.sortSeq = Math.min(bucket.sortSeq, seq);
        });
      } else {
        const chapterHints = assetsNormalizeChapters(goal.chapters);
        if (chapterHints.length) {
          chapterHints.forEach((chapterLabel) => {
            chapterBuckets.set(`chapter:${chapterLabel}`, {
              localKey: `chapter:${chapterLabel}`,
              chapterLabel,
              sortChapter: assetsParseChapterIndex(chapterLabel),
              sortSeq: Number.MAX_SAFE_INTEGER,
              seqs: [],
            });
          });
        } else {
          chapterBuckets.set('chapter:unbound', {
            localKey: 'chapter:unbound',
            chapterLabel: '未绑定章节',
            sortChapter: Number.MAX_SAFE_INTEGER,
            sortSeq: Number.MAX_SAFE_INTEGER,
            seqs: [],
          });
        }
      }

      chapterBuckets.forEach((bucket) => {
        const childKey = `${rootKey}:${bucket.localKey}`;
        if (!root.childMap.has(childKey)) {
          root.childMap.set(childKey, {
            key: childKey,
            icon: '🗂️',
            title: bucket.chapterLabel,
            subtitle: '',
            sortSeq: bucket.sortSeq,
            sortChapter: bucket.sortChapter,
            seqSet: new Set(),
            lookMap: new Map(),
          });
        }
        const child = root.childMap.get(childKey);
        bucket.seqs.forEach((seq) => child.seqSet.add(seq));
        child.sortSeq = Math.min(child.sortSeq, bucket.sortSeq);
        child.sortChapter = Math.min(child.sortChapter, bucket.sortChapter);

        const lookKey = goal.id;
        const scopedGoal = assetsBuildScopedGoal(
          goal,
          bucket.seqs,
          bucket.chapterLabel === '未绑定章节' ? [] : [bucket.chapterLabel],
          frameMetaBySeq
        );
        if (!child.lookMap.has(lookKey)) {
          child.lookMap.set(lookKey, {
            ...scopedGoal,
            folderKey: `${rootKey}:${childKey}:${lookKey}`,
          });
          return;
        }
        const prev = child.lookMap.get(lookKey);
        const mergedSeqs = assetsNormalizeSeqs([...(prev.frameSeqs || []), ...(scopedGoal.frameSeqs || [])]);
        const mergedChapters = assetsNormalizeChapters([...(prev.chapters || []), ...(scopedGoal.chapters || [])]);
        const mergedGoal = assetsBuildScopedGoal({ ...goal, ...prev }, mergedSeqs, mergedChapters, frameMetaBySeq);
        child.lookMap.set(lookKey, {
          ...mergedGoal,
          folderKey: prev.folderKey || `${rootKey}:${childKey}:${lookKey}`,
        });
      });
    });

    return Array.from(rootMap.values())
      .map((root) => {
        const children = Array.from(root.childMap.values())
          .map((child) => {
            const childSeqs = Array.from(child.seqSet || []).sort((a, b) => a - b);
            const looks = Array.from(child.lookMap.values()).sort((a, b) => {
              if (a.firstChapter !== b.firstChapter) return a.firstChapter - b.firstChapter;
              if (a.firstFrame !== b.firstFrame) return a.firstFrame - b.firstFrame;
              return String(a.requiredLook || '').localeCompare(String(b.requiredLook || ''), 'zh-Hans-CN');
            });
            return {
              ...child,
              subtitle: childSeqs.length
                ? `包含分镜：${childSeqs.map((x) => `#${x}`).join('、')}`
                : '该章节暂无明确分镜号',
              looks,
              lookCount: looks.length,
            };
          })
          .sort((a, b) => {
            if (a.sortChapter !== b.sortChapter) return a.sortChapter - b.sortChapter;
            if (a.sortSeq !== b.sortSeq) return a.sortSeq - b.sortSeq;
            return String(a.title || '').localeCompare(String(b.title || ''), 'zh-Hans-CN');
          });
        return {
          key: root.key,
          icon: root.icon,
          title: root.title,
          subtitle: root.subtitle,
          firstChapter: root.firstChapter,
          firstFrame: root.firstFrame,
          children,
          lookCount: children.reduce((sum, child) => sum + Number(child.lookCount || 0), 0),
        };
      })
      .sort((a, b) => {
        if (a.firstChapter !== b.firstChapter) return a.firstChapter - b.firstChapter;
        if (a.firstFrame !== b.firstFrame) return a.firstFrame - b.firstFrame;
        return String(a.title || '').localeCompare(String(b.title || ''), 'zh-Hans-CN');
      });
  }

  const rootMap = new Map();
  characterGoalCards.forEach((goal) => {
    const frameSeqs = Array.isArray(goal.frameSeqs) && goal.frameSeqs.length ? goal.frameSeqs : [0];
    frameSeqs.forEach((seqRaw) => {
      const seq = Number(seqRaw || 0);
      const frameMeta = seq > 0 ? frameMetaBySeq.get(seq) : null;
      const frameChapter = String(frameMeta?.chapter || '').trim();
      const rootKey = seq > 0 ? `frame:${seq}` : 'frame:unbound';
      if (!rootMap.has(rootKey)) {
        rootMap.set(rootKey, {
          key: rootKey,
          icon: '🎬',
          title: assetsFormatFrameFolderTitle(seq, frameChapter),
          subtitle: seq > 0 ? (frameChapter || '未标注章节') : '未绑定分镜',
          sortSeq: seq > 0 ? seq : Number.MAX_SAFE_INTEGER,
          sortChapter: frameChapter ? assetsParseChapterIndex(frameChapter) : Number.MAX_SAFE_INTEGER,
          childMap: new Map(),
        });
      }
      const root = rootMap.get(rootKey);
      const childLocalKey = `char:${goal.entityId}`;
      const childKey = `${rootKey}:${childLocalKey}`;
      if (!root.childMap.has(childKey)) {
        root.childMap.set(childKey, {
          key: childKey,
          icon: '👤',
          title: goal.name || goal.entityId || '未命名角色',
          subtitle: goal.role || '角色',
          firstChapter: Number(goal.firstChapter || Number.MAX_SAFE_INTEGER),
          firstFrame: Number(goal.firstFrame || Number.MAX_SAFE_INTEGER),
          lookMap: new Map(),
        });
      }
      const child = root.childMap.get(childKey);
      child.firstChapter = Math.min(child.firstChapter, Number(goal.firstChapter || Number.MAX_SAFE_INTEGER));
      child.firstFrame = Math.min(child.firstFrame, Number(goal.firstFrame || Number.MAX_SAFE_INTEGER));
      const lookKey = goal.id;
      const scopedGoal = assetsBuildScopedGoal(goal, seq > 0 ? [seq] : [], frameChapter ? [frameChapter] : [], frameMetaBySeq);
      if (!child.lookMap.has(lookKey)) {
        child.lookMap.set(lookKey, {
          ...scopedGoal,
          folderKey: `${rootKey}:${childKey}:${lookKey}`,
        });
        return;
      }
      const prev = child.lookMap.get(lookKey);
      const mergedSeqs = assetsNormalizeSeqs([...(prev.frameSeqs || []), ...(scopedGoal.frameSeqs || [])]);
      const mergedChapters = assetsNormalizeChapters([...(prev.chapters || []), ...(scopedGoal.chapters || [])]);
      const mergedGoal = assetsBuildScopedGoal({ ...goal, ...prev }, mergedSeqs, mergedChapters, frameMetaBySeq);
      child.lookMap.set(lookKey, {
        ...mergedGoal,
        folderKey: prev.folderKey || `${rootKey}:${childKey}:${lookKey}`,
      });
    });
  });

  return Array.from(rootMap.values())
    .map((root) => {
      const children = Array.from(root.childMap.values())
        .map((child) => {
          const looks = Array.from(child.lookMap.values()).sort((a, b) => {
            if (a.firstChapter !== b.firstChapter) return a.firstChapter - b.firstChapter;
            if (a.firstFrame !== b.firstFrame) return a.firstFrame - b.firstFrame;
            return String(a.requiredLook || '').localeCompare(String(b.requiredLook || ''), 'zh-Hans-CN');
          });
          return {
            ...child,
            looks,
            lookCount: looks.length,
          };
        })
        .sort((a, b) => {
          if (a.firstChapter !== b.firstChapter) return a.firstChapter - b.firstChapter;
          if (a.firstFrame !== b.firstFrame) return a.firstFrame - b.firstFrame;
          return String(a.title || '').localeCompare(String(b.title || ''), 'zh-Hans-CN');
        });
      return {
        key: root.key,
        icon: root.icon,
        title: root.title,
        subtitle: root.subtitle,
        sortSeq: root.sortSeq,
        sortChapter: root.sortChapter,
        children,
        lookCount: children.reduce((sum, child) => sum + Number(child.lookCount || 0), 0),
      };
    })
    .sort((a, b) => {
      if (a.sortChapter !== b.sortChapter) return a.sortChapter - b.sortChapter;
      if (a.sortSeq !== b.sortSeq) return a.sortSeq - b.sortSeq;
      return String(a.title || '').localeCompare(String(b.title || ''), 'zh-Hans-CN');
    });
}
