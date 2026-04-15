(() => {
  const { useState, useEffect, useCallback, useRef, useMemo } = React;
  function resolveApiBase() {
    try {
      if (typeof window !== "undefined" && typeof window.__MANGA_API__ === "string") {
        const custom = window.__MANGA_API__.trim();
        if (custom) return custom;
      }
      if (typeof localStorage !== "undefined") {
        const saved = String(localStorage.getItem("manga_api_base") || "").trim();
        if (saved) return saved;
      }
    } catch (_) {
    }
    return "http://localhost:8000";
  }
  const API = resolveApiBase();
  const WAN_IMAGE_DATAURI_CACHE = /* @__PURE__ */ new Map();
  const DEFAULT_VIDEO_MODEL_OPTIONS = [
    {
      value: "seedance2.0",
      label: "Seedance 2.0\uFF08@\u56FE\u7247\u9501\u5B9A\uFF09",
      copyHint: "\u590D\u5236\u7ED3\u679C\u4E3A\u63D0\u793A\u8BCD + @\u7D20\u6750\u540D\uFF0C\u9002\u5408 Seedance \u5DE5\u4F5C\u6D41\u3002"
    },
    {
      value: "wan2.2",
      label: "Wan 2.2\uFF08img_url \u9996\u5E27\uFF09",
      copyHint: "\u590D\u5236\u7ED3\u679C\u4E3A\u7ED3\u6784\u5316 JSON\uFF08input.prompt + input.img_url\uFF09\u3002"
    }
  ];
  const DEFAULT_OUTPUT_ASPECT_OPTIONS = [
    {
      value: "16:9",
      label: "16:9 \u6A2A\u5C4F",
      resolution: "1920x1080",
      wanResolution: "1080P",
      promptLine: "\u7EDF\u4E00\u6A2A\u5C4F\u6784\u56FE\uFF0C\u753B\u5E45\u56FA\u5B9A\u4E3A16:9\uFF081920x1080\uFF09"
    },
    {
      value: "9:16",
      label: "9:16 \u7AD6\u5C4F",
      resolution: "1080x1920",
      wanResolution: "1080P",
      promptLine: "\u7EDF\u4E00\u7AD6\u5C4F\u6784\u56FE\uFF0C\u753B\u5E45\u56FA\u5B9A\u4E3A9:16\uFF081080x1920\uFF09"
    }
  ];
  let VIDEO_MODEL_OPTIONS = [...DEFAULT_VIDEO_MODEL_OPTIONS];
  let OUTPUT_ASPECT_OPTIONS = [...DEFAULT_OUTPUT_ASPECT_OPTIONS];
  function normalizeOutputAspect(value) {
    const v = String(value || "").trim();
    if (v === "9:16" || v === "9\uFF1A16" || v === "9 / 16") return "9:16";
    return "16:9";
  }
  function getAspectMeta(value) {
    const normalized = normalizeOutputAspect(value);
    return OUTPUT_ASPECT_OPTIONS.find((x) => x.value === normalized) || OUTPUT_ASPECT_OPTIONS[0];
  }
  function getAspectRatioStyle(value) {
    const normalized = normalizeOutputAspect(value);
    return normalized === "9:16" ? "9 / 16" : "16 / 9";
  }
  function mapVideoModelOptions(videoModels) {
    if (!videoModels || typeof videoModels !== "object") return [...DEFAULT_VIDEO_MODEL_OPTIONS];
    const options = Object.entries(videoModels).map(([key, meta]) => {
      const label = (meta == null ? void 0 : meta.label) || key;
      const copyHint = (meta == null ? void 0 : meta.copy_hint) || (key === "wan2.2" ? "\u590D\u5236\u7ED3\u679C\u4E3A\u7ED3\u6784\u5316 JSON\uFF08input.prompt + input.img_url\uFF09\u3002" : "\u590D\u5236\u7ED3\u679C\u4E3A\u63D0\u793A\u8BCD + @\u7D20\u6750\u540D\uFF0C\u9002\u5408 Seedance \u5DE5\u4F5C\u6D41\u3002");
      return { value: key, label, copyHint };
    });
    return options.length ? options : [...DEFAULT_VIDEO_MODEL_OPTIONS];
  }
  function mapAspectOptions(aspects) {
    if (!Array.isArray(aspects) || aspects.length === 0) return [...DEFAULT_OUTPUT_ASPECT_OPTIONS];
    const mapped = aspects.map((item) => {
      const value = normalizeOutputAspect((item == null ? void 0 : item.value) || (item == null ? void 0 : item.id) || (item == null ? void 0 : item.aspect) || "16:9");
      const label = (item == null ? void 0 : item.label) || (value === "9:16" ? "9:16 \u7AD6\u5C4F" : "16:9 \u6A2A\u5C4F");
      const resolution = (item == null ? void 0 : item.resolution) || (value === "9:16" ? "1080x1920" : "1920x1080");
      const wanResolution = (item == null ? void 0 : item.wan_resolution) || "1080P";
      const promptLine = (item == null ? void 0 : item.prompt_line) || (value === "9:16" ? "\u7EDF\u4E00\u7AD6\u5C4F\u6784\u56FE\uFF0C\u753B\u5E45\u56FA\u5B9A\u4E3A9:16\uFF081080x1920\uFF09" : "\u7EDF\u4E00\u6A2A\u5C4F\u6784\u56FE\uFF0C\u753B\u5E45\u56FA\u5B9A\u4E3A16:9\uFF081920x1080\uFF09");
      return { value, label, resolution, wanResolution, promptLine };
    });
    const uniq = [];
    const seen = /* @__PURE__ */ new Set();
    for (const opt of mapped) {
      if (seen.has(opt.value)) continue;
      seen.add(opt.value);
      uniq.push(opt);
    }
    return uniq.length ? uniq : [...DEFAULT_OUTPUT_ASPECT_OPTIONS];
  }
  function appendAspectConstraint(promptText, outputAspect) {
    const meta = getAspectMeta(outputAspect);
    const base = String(promptText || "").trim();
    const normalized = base.replace(/(?:^|\n)\s*画幅要求[:：].*(?=\n|$)/g, "").replace(/(?:^|\n)\s*统一输出画幅[:：].*(?=\n|$)/g, "").replace(/\b(?:16[:：]\s*9|9[:：]\s*16)\b/g, "").replace(/[ \t]{2,}/g, " ").replace(/\n{3,}/g, "\n\n").trim();
    const aspectLine = `\u753B\u5E45\u8981\u6C42\uFF1A${meta.promptLine}`;
    if (!normalized) return aspectLine;
    return `${normalized}
${aspectLine}`;
  }
  async function toDataUriFromUrl(url) {
    if (!url) throw new Error("\u7F3A\u5C11\u56FE\u7247 URL");
    if (WAN_IMAGE_DATAURI_CACHE.has(url)) return WAN_IMAGE_DATAURI_CACHE.get(url);
    const res = await fetch(url);
    if (!res.ok) throw new Error(`\u56FE\u7247\u8BFB\u53D6\u5931\u8D25\uFF08HTTP ${res.status}\uFF09`);
    const blob = await res.blob();
    const dataUri = await new Promise((resolve, reject) => {
      const reader = new FileReader();
      reader.onload = () => resolve(reader.result);
      reader.onerror = () => reject(new Error("\u56FE\u7247\u8F6C Base64 \u5931\u8D25"));
      reader.readAsDataURL(blob);
    });
    WAN_IMAGE_DATAURI_CACHE.set(url, dataUri);
    return dataUri;
  }
  function useStoryStream(callbacks = {}) {
    const esRef = React.useRef(null);
    function startStoryStream(params) {
      if (esRef.current) esRef.current.close();
      const qs = new URLSearchParams({
        project_id: params.project_id,
        genre: params.genre,
        theme: params.theme,
        outline: params.outline,
        chapters: String(params.chapters || 3),
        total_chapters: String(params.total_chapters || 20),
        api_key: params.api_key
      });
      const es = new EventSource(`${API}/api/story/generate-stream?${qs}`);
      esRef.current = es;
      es.onmessage = (e) => {
        let data;
        try {
          data = JSON.parse(e.data);
        } catch (_) {
          return;
        }
        switch (data.type) {
          case "chapter_start":
            callbacks.onChapterStart && callbacks.onChapterStart(data.index);
            break;
          case "chunk":
            callbacks.onChunk && callbacks.onChunk(data.text);
            break;
          case "chapter_done":
            callbacks.onChapterDone && callbacks.onChapterDone(data.chapter);
            break;
          case "done":
            callbacks.onDone && callbacks.onDone(data.story);
            es.close();
            break;
          case "error":
            callbacks.onError && callbacks.onError(data.message || "\u751F\u6210\u5931\u8D25");
            es.close();
            break;
          default:
            break;
        }
      };
      es.onerror = () => {
        callbacks.onError && callbacks.onError("SSE \u8FDE\u63A5\u5F02\u5E38\uFF0C\u8BF7\u91CD\u8BD5");
        es.close();
      };
    }
    function cancelStoryStream() {
      esRef.current && esRef.current.close();
      esRef.current = null;
    }
    React.useEffect(() => () => cancelStoryStream(), []);
    return { startStoryStream, cancelStoryStream };
  }
  function useTaskProgress() {
    const esMapRef = React.useRef({});
    function subscribeTask(taskId, { onProgress, onDone, onFailed } = {}) {
      if (!taskId) return () => {
      };
      if (esMapRef.current[taskId]) esMapRef.current[taskId].close();
      const es = new EventSource(`${API}/api/tasks/${taskId}/stream`);
      esMapRef.current[taskId] = es;
      es.onmessage = (e) => {
        let data;
        try {
          data = JSON.parse(e.data);
        } catch (_) {
          return;
        }
        onProgress && onProgress(data);
        if (data.status === "done") {
          onDone && onDone(data);
          es.close();
          delete esMapRef.current[taskId];
        } else if (data.status === "failed") {
          onFailed && onFailed(data);
          es.close();
          delete esMapRef.current[taskId];
        }
      };
      es.onerror = () => {
        onFailed && onFailed({ status: "failed", error: "SSE \u8FDE\u63A5\u5F02\u5E38" });
        es.close();
        delete esMapRef.current[taskId];
      };
      return () => {
        es.close();
        delete esMapRef.current[taskId];
      };
    }
    React.useEffect(() => () => {
      Object.values(esMapRef.current).forEach((es) => es.close());
    }, []);
    return { subscribeTask };
  }
  function useVideoPoll() {
    const timersRef = React.useRef({});
    function startVideoPoll(taskId, callbacks = {}, intervalMs = 5e3) {
      if (!taskId) return () => {
      };
      if (timersRef.current[taskId]) clearInterval(timersRef.current[taskId]);
      const timer = setInterval(async () => {
        try {
          const res = await fetch(`${API}/api/videos/poll/${taskId}`);
          if (!res.ok) {
            clearInterval(timer);
            delete timersRef.current[taskId];
            callbacks.onFailed && callbacks.onFailed({ status: "failed", error: "\u4EFB\u52A1\u4E0D\u5B58\u5728\u6216\u5DF2\u8FC7\u671F" });
            return;
          }
          const data = await res.json();
          const status = data.status;
          const record = data.record;
          if (status === "done") {
            clearInterval(timer);
            delete timersRef.current[taskId];
            callbacks.onDone && callbacks.onDone(record);
          } else if (status === "failed" || status === "timeout") {
            clearInterval(timer);
            delete timersRef.current[taskId];
            callbacks.onFailed && callbacks.onFailed(record || { status });
          } else {
            callbacks.onPolling && callbacks.onPolling(record);
          }
        } catch (_) {
        }
      }, intervalMs);
      timersRef.current[taskId] = timer;
      return () => {
        clearInterval(timer);
        delete timersRef.current[taskId];
      };
    }
    React.useEffect(() => () => {
      Object.values(timersRef.current).forEach(clearInterval);
    }, []);
    return { startVideoPoll };
  }
  function useToast() {
    const [toasts, setToasts] = useState([]);
    const show = useCallback((msg, type = "info") => {
      const id = Date.now();
      setToasts((t) => [...t, { id, msg, type }]);
      setTimeout(() => setToasts((t) => t.filter((x) => x.id !== id)), 3e3);
    }, []);
    return { toasts, show };
  }
  function extractScriptOnly(text) {
    let t = String(text || "").trim();
    if (!t) return t;
    t = t.replace(/^```[\w-]*\n?/, "").replace(/\n?```$/, "").trim();
    const scriptLabel = t.match(/(?:^|\n)\s*(?:影视剧本|剧本)(?:部分)?\s*[：:]\s*/);
    if (scriptLabel) {
      const idx = scriptLabel.index + scriptLabel[0].length;
      t = t.slice(idx).trim();
    }
    const markers = ["\u3010\u573A\u666F", "\u573A\u666F1", "\u573A\u666F 1", "INT.", "EXT."];
    let firstScene = -1;
    for (const m of markers) {
      const i = t.indexOf(m);
      if (i !== -1 && (firstScene === -1 || i < firstScene)) firstScene = i;
    }
    if (firstScene > 0) {
      const head = t.slice(0, firstScene);
      if (head.includes("\u539F\u6587") || head.includes("\u5C0F\u8BF4")) {
        t = t.slice(firstScene).trim();
      }
    }
    return t;
  }
  function getImageSlotUrl(images, category, itemId, slot = "main") {
    var _a, _b;
    const item = (_a = images == null ? void 0 : images[category]) == null ? void 0 : _a[itemId];
    if (!item) return "";
    if (typeof item === "string") return slot === "main" ? item : "";
    if (item == null ? void 0 : item[slot]) return item[slot];
    if ((_b = item == null ? void 0 : item.views) == null ? void 0 : _b[slot]) return item.views[slot];
    return "";
  }
  function getEntityAssets(assets, category, itemId) {
    const list = (assets == null ? void 0 : assets[category]) || [];
    return list.find((x) => (x == null ? void 0 : x.id) === itemId) || null;
  }
  function getApprovedAssets(assets, category, itemId) {
    const entity = getEntityAssets(assets, category, itemId);
    return (entity == null ? void 0 : entity.approved_assets) || [];
  }
  function getAssetGroup(assets, groupId) {
    return ((assets == null ? void 0 : assets.asset_groups) || []).find((g) => (g == null ? void 0 : g.group_id) === groupId) || null;
  }
  function basenameFromUrl(url) {
    const raw = String(url || "");
    if (!raw) return "";
    try {
      if (raw.startsWith("http://") || raw.startsWith("https://")) {
        const u = new URL(raw);
        const parts2 = (u.pathname || "").split("/").filter(Boolean);
        return parts2[parts2.length - 1] || "";
      }
      const clean = raw.split("?")[0].split("#")[0];
      const parts = clean.split("/").filter(Boolean);
      return parts[parts.length - 1] || "";
    } catch (_) {
      const clean = raw.split("?")[0].split("#")[0];
      const parts = clean.split("/").filter(Boolean);
      return parts[parts.length - 1] || "";
    }
  }
  function formatApprovedAssetLabel(item) {
    if (!item) return "";
    const typeLabelMap = {
      T: "\u4E09\u89C6\u56FE",
      S: "\u8BBE\u5B9A\u9875",
      F: "\u6B63\u9762",
      Si: "\u4FA7\u9762",
      B: "\u80CC\u9762",
      M: "\u573A\u666F\u4E3B\u56FE",
      O: "\u88C5\u626E",
      R: "\u53C2\u8003\u56FE",
      G: "\u62FC\u5408\u56FE"
    };
    const type = item.type || "";
    const main = item.asset_id || item.filename || "";
    const typeText = typeLabelMap[type] || type || "\u7D20\u6750";
    const outfit = item.outfit_label ? ` \xB7 ${item.outfit_label}` : "";
    return `${main}\uFF08${typeText}${outfit}\uFF09`;
  }
  function resolveLockReference({ images, assets, category, itemId, lockValue }) {
    const value = String(lockValue || "").trim();
    if (!value) return null;
    const slotLabelMap = { main: "\u4E3B\u53C2\u8003", front: "\u6B63\u9762", side: "\u4FA7\u9762", back: "\u80CC\u9762" };
    if (["main", "front", "side", "back"].includes(value)) {
      const url = category === "scenes" ? value === "main" ? getImageSlotUrl(images, "scenes", itemId, "main") : "" : getImageSlotUrl(images, "characters", itemId, value);
      if (!url) return null;
      const filename = basenameFromUrl(url) || `${itemId}_${value}.png`;
      return {
        kind: category === "characters" ? "character" : "scene",
        id: itemId,
        slot: value,
        url,
        resolvedUrl: String(url).startsWith("http") ? url : `${API}${url}`,
        filename,
        label: slotLabelMap[value] || value
      };
    }
    const approved = getApprovedAssets(assets, category, itemId);
    let hit = approved.find((a) => (a == null ? void 0 : a.asset_id) === value);
    if (!hit) {
      const entities = (assets == null ? void 0 : assets[category]) || [];
      for (const e of entities) {
        const m = ((e == null ? void 0 : e.approved_assets) || []).find((a) => (a == null ? void 0 : a.asset_id) === value);
        if (m) {
          hit = m;
          break;
        }
      }
    }
    if (hit == null ? void 0 : hit.url) {
      const filename = hit.filename || basenameFromUrl(hit.url) || `${value}.png`;
      return {
        kind: category === "characters" ? "character" : "scene",
        id: itemId,
        slot: hit.type || "",
        url: hit.url,
        resolvedUrl: String(hit.url).startsWith("http") ? hit.url : `${API}${hit.url}`,
        filename,
        label: hit.asset_id || value,
        asset_id: hit.asset_id || value
      };
    }
    if (value.startsWith("group_")) {
      const group = getAssetGroup(assets, value);
      if (group == null ? void 0 : group.composed_url) {
        const filename = basenameFromUrl(group.composed_url) || `${value}.png`;
        return {
          kind: "group",
          id: value,
          slot: "group",
          url: group.composed_url,
          resolvedUrl: String(group.composed_url).startsWith("http") ? group.composed_url : `${API}${group.composed_url}`,
          filename,
          label: group.label || value,
          group_id: value
        };
      }
    }
    return null;
  }
  function getLockDisplayText({ assets, category, itemId, lockValue }) {
    const value = String(lockValue || "").trim();
    if (!value) return "\u672A\u9501\u5B9A";
    const map = { front: "\u6B63\u9762", side: "\u4FA7\u9762", back: "\u80CC\u9762", main: "\u4E3B\u53C2\u8003" };
    if (map[value]) return map[value];
    if (value.startsWith("group_")) {
      const group = getAssetGroup(assets, value);
      return group ? `\u8D44\u4EA7\u7EC4\uFF1A${group.label || value}` : value;
    }
    const approved = getApprovedAssets(assets, category, itemId);
    const hit = approved.find((a) => (a == null ? void 0 : a.asset_id) === value);
    return hit ? formatApprovedAssetLabel(hit) : value;
  }
  function isSlotLocked({ images, assets, category, itemId, slot, lockValue }) {
    const value = String(lockValue || "").trim();
    if (!value) return false;
    if (value === slot) return true;
    const slotUrl = getImageSlotUrl(images, category, itemId, slot);
    if (!slotUrl) return false;
    const ref = resolveLockReference({ images, assets, category, itemId, lockValue: value });
    if (!(ref == null ? void 0 : ref.url)) return false;
    return String(ref.url) === String(slotUrl);
  }
  function hasAllCharacterAssets(project) {
    var _a;
    const chars = ((_a = project == null ? void 0 : project.assets) == null ? void 0 : _a.characters) || [];
    if (!chars.length) return false;
    return chars.every((c) => ((c == null ? void 0 : c.approved_assets) || []).length > 0);
  }
  function hasExtractedAssetDefinitions(project) {
    const assets = (project == null ? void 0 : project.assets) || {};
    const chars = (assets == null ? void 0 : assets.characters) || [];
    const scenes = (assets == null ? void 0 : assets.scenes) || [];
    return chars.length > 0 || scenes.length > 0;
  }
  const WORKFLOW_STEPS = [
    { id: "global-settings", icon: "\u2699\uFE0F", label: "\u5168\u5C40\u8BBE\u5B9A", page: "global-settings" },
    { id: "story", icon: "\u{1F4D6}", label: "\u6545\u4E8B\u5267\u672C", page: "story" },
    { id: "assets", icon: "\u{1F3A8}", label: "\u751F\u56FE\u5DE5\u4F5C\u53F0", page: "assets" },
    { id: "asset-library", icon: "\u{1F5C2}\uFE0F", label: "\u8D44\u4EA7\u5E93", page: "asset-library" },
    { id: "storyboard", icon: "\u{1F3AC}", label: "\u5206\u955C\u811A\u672C", page: "storyboard" },
    { id: "video", icon: "\u{1F3A5}", label: "\u5206\u955C\u89C6\u9891", page: "storyboard" },
    { id: "preview", icon: "\u{1F441}\uFE0F", label: "\u89C6\u9891\u9884\u89C8", page: "preview" }
  ];
  const NAV = WORKFLOW_STEPS.filter((step) => !["global-settings", "story"].includes(step.id));
  const PIPELINE_IDS = WORKFLOW_STEPS.map((x) => x.id);
  function normalizeWorkflowStageId(stageId) {
    if (stageId === "text-import") return "story";
    return stageId;
  }
  function getStoryText(project) {
    var _a, _b;
    if (!(project == null ? void 0 : project.story)) return "";
    if (typeof project.story === "string") return project.story;
    if (typeof ((_a = project.story) == null ? void 0 : _a.text) === "string") return project.story.text;
    if (typeof ((_b = project.story) == null ? void 0 : _b.full_text) === "string") return project.story.full_text;
    return "";
  }
  function computeWorkflowStatus(project, stageStatus = {}) {
    var _a, _b;
    const merged = project || {};
    const hasVideo = Array.isArray(merged == null ? void 0 : merged.video_results) && merged.video_results.length > 0;
    const storyText = getStoryText(merged).trim();
    const storyChapters = Array.isArray((_a = merged == null ? void 0 : merged.story) == null ? void 0 : _a.chapters) ? merged.story.chapters : [];
    const hasStory = storyText.length > 0 || storyChapters.length > 0;
    const hasGlobalSettings = !!((merged == null ? void 0 : merged.global_settings) && typeof merged.global_settings === "object");
    const base = {
      "global-settings": hasGlobalSettings ? "completed" : "completed",
      "story": hasStory ? "completed" : "pending",
      "assets": hasExtractedAssetDefinitions(merged) ? "completed" : "pending",
      "asset-library": hasAllCharacterAssets(merged) ? "completed" : "pending",
      "storyboard": Array.isArray((_b = merged == null ? void 0 : merged.storyboard) == null ? void 0 : _b.frames) && merged.storyboard.frames.length > 0 ? "completed" : "pending",
      "video": hasVideo ? "completed" : "pending",
      "preview": hasVideo ? "completed" : "always-visible"
    };
    Object.entries(stageStatus || {}).forEach(([rawStageId, runtimeStatus]) => {
      const stageId = normalizeWorkflowStageId(rawStageId);
      if (!Object.prototype.hasOwnProperty.call(base, stageId)) return;
      if (runtimeStatus === "running" || runtimeStatus === "failed") {
        base[stageId] = runtimeStatus;
      } else if (stageId === "preview" && runtimeStatus === "completed") {
        base.preview = "completed";
      }
    });
    return base;
  }
  function getWorkflowActiveStep(page, workflowStatus = {}) {
    if (page === "asset-target") return "assets";
    if (page === "storyboard") {
      return workflowStatus.video === "running" || workflowStatus.video === "completed" ? "video" : "storyboard";
    }
    if (page === "text-import") return "story";
    const step = WORKFLOW_STEPS.find((x) => x.page === page || x.id === page);
    return (step == null ? void 0 : step.id) || "global-settings";
  }
  function getBlockedWorkflowStep(targetStepId, workflowStatus = {}) {
    if (targetStepId === "preview") return null;
    const targetIndex = WORKFLOW_STEPS.findIndex((step) => step.id === targetStepId);
    if (targetIndex <= 0) return null;
    for (let i = 0; i < targetIndex; i++) {
      const stepId = WORKFLOW_STEPS[i].id;
      const status = workflowStatus[stepId] || "pending";
      if (status !== "completed" && status !== "always-visible") {
        return WORKFLOW_STEPS[i];
      }
    }
    return null;
  }
  function getWorkflowStatusIcon(status) {
    const statusIconMap = {
      completed: "\u2713",
      running: "\u2699",
      failed: "\u2715",
      pending: "\u23F8",
      "always-visible": "\u{1F441}"
    };
    return statusIconMap[status] || "\u25CB";
  }
  function buildReferenceUploadKey(category, itemId, frameId = "") {
    const c = String(category || "").trim();
    const id = String(itemId || "").trim();
    const frame = String(frameId || "").trim() || "main";
    return `${c}:${id}:${frame}`;
  }
  function buildCharacterSheetPrompt(char, charPrompt, outputAspect = "16:9") {
    var _a, _b, _c;
    const aspect = normalizeOutputAspect(outputAspect);
    const canvasHint = aspect === "9:16" ? "\u7AD6\u7248\u753B\u5E45 9:16\uFF0C\u6784\u56FE\u91CD\u5FC3\u504F\u4E2D\u4E0A" : "\u6A2A\u7248\u753B\u5E45 16:9\uFF0C\u6784\u56FE\u5747\u8861\u504F\u5DE6";
    const frontHint = ((_a = charPrompt == null ? void 0 : charPrompt.views) == null ? void 0 : _a.front) || "";
    const sideHint = ((_b = charPrompt == null ? void 0 : charPrompt.views) == null ? void 0 : _b.side) || "";
    const backHint = ((_c = charPrompt == null ? void 0 : charPrompt.views) == null ? void 0 : _c.back) || "";
    return [
      `\u89D2\u8272\u540D\uFF1A${(char == null ? void 0 : char.name) || ""}`,
      `\u89D2\u8272\u8BBE\u5B9A\uFF1A${(char == null ? void 0 : char.appearance) || ""}`,
      "",
      '\u8BF7\u751F\u6210\u4E00\u5F20\u201C\u89D2\u8272\u8BBE\u5B9A\u89C4\u8303\u56FE"\u6210\u54C1\u9875\uFF0C\u4E8C\u7EF4\u52A8\u6F2B\u98CE\u683C\uFF0C\u4FE1\u606F\u6392\u5E03\u6E05\u6670\uFF0C\u53EF\u7528\u4E8E\u52A8\u753B\u5236\u4F5C\u53C2\u8003\u3002',
      `\u753B\u5E45\uFF1A${canvasHint}`,
      "",
      "\u7248\u5F0F\u8981\u6C42\uFF1A",
      "1\uFF09\u5DE6\u4FA7\u5360\u6574\u56FE\u7EA6\u4E09\u5206\u4E4B\u4E00\uFF0C\u653E\u4E00\u5F20\u8D85\u5927\u9762\u90E8\u7279\u5199\uFF08\u773C\u9F3B\u53E3\u6E05\u6670\uFF0C\u8868\u60C5\u81EA\u7136\uFF09\u3002",
      "2\uFF09\u53F3\u4FA7\u5360\u7EA6\u4E09\u5206\u4E4B\u4E8C\uFF0C\u653E\u5168\u8EAB\u6B63\u89C6\u56FE\u3001\u4FA7\u89C6\u56FE\u3001\u80CC\u89C6\u56FE\uFF0C\u4E09\u89C6\u56FE\u540C\u89D2\u8272\u540C\u670D\u88C5\u540C\u4F53\u578B\u3002",
      "3\uFF09\u5DE6\u4E0B\u8865\u5145\u4FE1\u606F\u533A\uFF1A\u89D2\u8272\u4E3B\u914D\u8272\u677F\uFF08\u5934\u53D1\u3001\u76AE\u80A4\u3001\u670D\u88C5\u4E3B\u8272/\u8F85\u8272\uFF09\u4E0E\u7B80\u77ED\u6807\u7B7E\u3002",
      "4\uFF09\u5E95\u90E8\u5C40\u90E8\u7EC6\u8282\u533A\uFF1A\u5173\u952E\u9970\u54C1/\u8EAB\u4EFD\u8BC6\u522B\u7269\u4EF6\u7279\u5199\u3002",
      "5\uFF09\u53F3\u4FA7\u52A0\u5165\u6BD4\u4F8B\u53C2\u8003\uFF08\u4EBA\u7269\u4E0E\u523B\u5EA6\u6216\u6807\u51C6\u6BD4\u4F8B\u53C2\u7167\u7269\u540C\u753B\u9762\uFF09\u3002",
      "6\uFF09\u7EAF\u51C0\u80CC\u666F\u3001\u6E05\u6670\u7EBF\u7A3F\u3001\u7EC6\u8282\u51C6\u786E\uFF0C\u7981\u6B62\u88C1\u5207\u80A2\u4F53\uFF0C\u7981\u6B62\u591A\u4F59\u89D2\u8272\u3002",
      "",
      "\u8865\u5145\u8981\u6C42\uFF1A",
      "\u8BF7\u53C2\u8003\u5DF2\u6709\u89D2\u8272\u8BBE\u5B9A\u5E76\u4FDD\u6301\u4EBA\u7269\u4E00\u81F4\u6027\uFF1B\u6574\u9875\u4E0D\u9700\u8981\u80CC\u666F\u97F3\u4E50\u76F8\u5173\u5143\u7D20\uFF1B\u6587\u672C\u6807\u6CE8\u7B80\u6D01\u4E2D\u6587\u3002",
      frontHint ? `\u6B63\u89C6\u56FE\u53C2\u8003\u63D0\u793A\uFF1A${frontHint}` : "",
      sideHint ? `\u4FA7\u89C6\u56FE\u53C2\u8003\u63D0\u793A\uFF1A${sideHint}` : "",
      backHint ? `\u80CC\u89C6\u56FE\u53C2\u8003\u63D0\u793A\uFF1A${backHint}` : ""
    ].filter(Boolean).join("\n");
  }
  function resolveVideoUrl(item) {
    const local = (item == null ? void 0 : item.local_url) || "";
    if (local) {
      return String(local).startsWith("http") ? local : `${API}${local}`;
    }
    return (item == null ? void 0 : item.source_url) || "";
  }
  function AssetSelectorModal({
    isOpen,
    title = "\u4ECE\u8D44\u4EA7\u5E93\u9009\u62E9",
    assets = [],
    projectId = "",
    category = "all",
    confirmLoading = false,
    onClose,
    onSelect
  }) {
    const [selectedId, setSelectedId] = useState("");
    const [keyword, setKeyword] = useState("");
    const [libraryAssets, setLibraryAssets] = useState([]);
    const [loading, setLoading] = useState(false);
    const [loadError, setLoadError] = useState("");
    const [localCategory, setLocalCategory] = useState(category);
    const [page, setPage] = useState(1);
    const PAGE_SIZE = 60;
    const useApiMode = !!projectId && !assets.length;
    useEffect(() => {
      setLocalCategory(category);
    }, [category]);
    useEffect(() => {
      if (!isOpen) {
        setSelectedId("");
        setKeyword("");
        setLoadError("");
        setPage(1);
      }
    }, [isOpen]);
    useEffect(() => {
      setPage(1);
    }, [keyword, localCategory, isOpen]);
    useEffect(() => {
      if (!isOpen || !useApiMode) return;
      async function fetchAssetLibrary() {
        setLoading(true);
        setLoadError("");
        try {
          const res = await fetch(`${API}/api/assets/library/${projectId}`);
          if (!res.ok) throw new Error("\u52A0\u8F7D\u8D44\u4EA7\u5E93\u5931\u8D25");
          const data = await res.json();
          const allAssets = [];
          for (const char of data.characters || []) {
            for (const asset of char.approved_assets || []) {
              allAssets.push({
                ...asset,
                entity_id: char.id,
                entity_name: char.name,
                category: "characters"
              });
            }
          }
          for (const scene of data.scenes || []) {
            for (const asset of scene.approved_assets || []) {
              allAssets.push({
                ...asset,
                entity_id: scene.id,
                entity_name: scene.name,
                category: "scenes"
              });
            }
          }
          setLibraryAssets(allAssets);
        } catch (err) {
          console.error("\u52A0\u8F7D\u8D44\u4EA7\u5E93\u5931\u8D25:", err);
          setLoadError((err == null ? void 0 : err.message) || "\u52A0\u8F7D\u8D44\u4EA7\u5E93\u5931\u8D25");
        } finally {
          setLoading(false);
        }
      }
      fetchAssetLibrary();
    }, [isOpen, projectId, useApiMode]);
    const sourceAssets = useApiMode ? libraryAssets : assets;
    const orderedSourceAssets = (sourceAssets || []).slice().sort((a, b) => String((b == null ? void 0 : b.approved_at) || "").localeCompare(String((a == null ? void 0 : a.approved_at) || "")));
    const showCategoryFilter = (() => {
      if (useApiMode) return true;
      const categories = new Set((sourceAssets || []).map((item) => item == null ? void 0 : item.category).filter(Boolean));
      return categories.size > 1;
    })();
    if (!isOpen) return null;
    const list = orderedSourceAssets.filter((a) => {
      if (localCategory !== "all" && a.category !== localCategory) return false;
      const k = String(keyword || "").trim();
      if (!k) return true;
      const searchLower = k.toLowerCase();
      return String(a.asset_id || "").toLowerCase().includes(searchLower) || String(a.filename || "").toLowerCase().includes(searchLower) || String(a.entity_name || "").toLowerCase().includes(searchLower) || String(a.entity_id || "").toLowerCase().includes(searchLower);
    });
    const totalPages = Math.max(1, Math.ceil(list.length / PAGE_SIZE));
    const currentPage = Math.min(Math.max(1, page), totalPages);
    const pageStart = (currentPage - 1) * PAGE_SIZE;
    const visibleList = list.slice(pageStart, pageStart + PAGE_SIZE);
    const selectedItem = orderedSourceAssets.find((item) => String((item == null ? void 0 : item.asset_id) || "") === String(selectedId || "")) || null;
    return /* @__PURE__ */ React.createElement("div", { className: "modal-overlay", onClick: onClose }, /* @__PURE__ */ React.createElement("div", { className: "modal asset-selector-modal", "data-testid": "asset-selector-modal", onClick: (e) => e.stopPropagation() }, /* @__PURE__ */ React.createElement("div", { className: "modal-head asset-selector-modal__head" }, title), /* @__PURE__ */ React.createElement("div", { className: "modal-body asset-selector-modal__body" }, /* @__PURE__ */ React.createElement("div", { className: "asset-selector-modal__controls" }, showCategoryFilter && /* @__PURE__ */ React.createElement(
      "select",
      {
        className: "asset-selector-modal__category",
        "data-testid": "asset-selector-category",
        value: localCategory,
        onChange: (e) => setLocalCategory(e.target.value)
      },
      /* @__PURE__ */ React.createElement("option", { value: "all" }, "\u5168\u90E8\u5206\u7C7B"),
      /* @__PURE__ */ React.createElement("option", { value: "characters" }, "\u89D2\u8272"),
      /* @__PURE__ */ React.createElement("option", { value: "scenes" }, "\u573A\u666F")
    ), /* @__PURE__ */ React.createElement(
      "input",
      {
        className: "asset-selector-modal__search",
        "data-testid": "asset-selector-search",
        value: keyword,
        onChange: (e) => setKeyword(e.target.value),
        placeholder: "\u641C\u7D22 asset_id / \u6587\u4EF6\u540D / \u5B9E\u4F53\u540D"
      }
    )), loadError && /* @__PURE__ */ React.createElement("div", { className: "global-settings-alert", style: { marginBottom: "10px" } }, /* @__PURE__ */ React.createElement("strong", null, "\u8D44\u4EA7\u5E93\u52A0\u8F7D\u5931\u8D25"), /* @__PURE__ */ React.createElement("div", null, loadError)), loading && /* @__PURE__ */ React.createElement("div", { className: "loading-bar", style: { marginBottom: "10px" } }), /* @__PURE__ */ React.createElement("div", { className: "asset-selector-modal__grid" }, visibleList.map((item) => {
      const src = String(item.url || "").startsWith("http") ? item.url : `${API}${item.url || ""}`;
      const selected = selectedId === item.asset_id;
      return /* @__PURE__ */ React.createElement(
        "button",
        {
          key: item.asset_id,
          "data-testid": `asset-selector-card-${item.asset_id}`,
          onClick: () => setSelectedId(item.asset_id),
          className: `asset-selector-modal__card ${selected ? "is-selected" : ""}`
        },
        item.url ? /* @__PURE__ */ React.createElement(
          "img",
          {
            src,
            alt: item.asset_id,
            className: "asset-selector-modal__thumb",
            loading: "lazy",
            decoding: "async"
          }
        ) : /* @__PURE__ */ React.createElement("div", { className: "asset-selector-modal__placeholder" }, "\u65E0\u56FE"),
        /* @__PURE__ */ React.createElement("div", { className: "asset-selector-modal__meta" }, /* @__PURE__ */ React.createElement("div", { className: "asset-selector-modal__asset-id", title: item.asset_id }, item.asset_id), item.entity_name && /* @__PURE__ */ React.createElement("div", { className: "asset-selector-modal__entity", title: item.entity_name }, item.entity_name), /* @__PURE__ */ React.createElement("div", { className: "asset-selector-modal__usage", title: `\u5DF2\u5728 ${(item.used_in_frames || []).length} \u4E2A\u5206\u955C\u4F4D\u7F6E\u4E2D\u88AB\u5F15\u7528` }, "\u5DF2\u4F7F\u7528 ", (item.used_in_frames || []).length, " \u6B21"))
      );
    }), loading ? /* @__PURE__ */ React.createElement("div", { className: "asset-selector-modal__empty" }, "\u52A0\u8F7D\u8D44\u4EA7\u4E2D...") : !list.length ? /* @__PURE__ */ React.createElement("div", { className: "asset-selector-modal__empty" }, useApiMode ? "\u6682\u65E0\u8D44\u4EA7\uFF0C\u8BF7\u5148\u4E0A\u4F20\u6216\u751F\u6210\u8D44\u4EA7" : "\u6CA1\u6709\u53EF\u9009\u8D44\u4EA7") : null), list.length > 0 && /* @__PURE__ */ React.createElement("div", { className: "asset-selector-modal__pager" }, /* @__PURE__ */ React.createElement("span", { className: "asset-selector-modal__pager-meta" }, "\u5171 ", list.length, " \u5F20 \xB7 \u7B2C ", currentPage, "/", totalPages, " \u9875"), /* @__PURE__ */ React.createElement("div", { className: "asset-selector-modal__pager-actions" }, /* @__PURE__ */ React.createElement(
      "button",
      {
        className: "btn btn-ghost btn-sm",
        disabled: currentPage <= 1,
        onClick: () => setPage((p) => Math.max(1, p - 1))
      },
      "\u4E0A\u4E00\u9875"
    ), /* @__PURE__ */ React.createElement(
      "button",
      {
        className: "btn btn-ghost btn-sm",
        disabled: currentPage >= totalPages,
        onClick: () => setPage((p) => Math.min(totalPages, p + 1))
      },
      "\u4E0B\u4E00\u9875"
    )))), /* @__PURE__ */ React.createElement("div", { className: "modal-foot" }, /* @__PURE__ */ React.createElement("button", { className: "btn btn-ghost", "data-testid": "asset-selector-cancel", onClick: onClose, disabled: confirmLoading }, "\u53D6\u6D88"), /* @__PURE__ */ React.createElement(
      "button",
      {
        className: "btn btn-primary",
        "data-testid": "asset-selector-confirm",
        disabled: !selectedId || confirmLoading,
        onClick: () => onSelect && onSelect(selectedId, selectedItem)
      },
      confirmLoading ? "\u23F3 \u9501\u5B9A\u4E2D..." : "\u786E\u8BA4\u9009\u62E9"
    ))));
  }
  function FrameCard({
    projectId = "",
    frame,
    apiKey = "",
    images,
    assets,
    imageLocks,
    onRegen,
    regenLoading,
    toast,
    videoModel = "seedance2.0",
    outputAspect = "16:9",
    frameVideo = null,
    onGenerateVideo = null,
    onDeleteVideo = null,
    generatingVideo = false,
    videoGenEnabled = false,
    onUploadReference = null,
    onLockAssetReference = null,
    onUpdateFrame = null,
    referenceUploadState = {}
  }) {
    var _a, _b, _c;
    const [copied, setCopied] = useState(false);
    const [wanPreparing, setWanPreparing] = useState(false);
    const [selectorTarget, setSelectorTarget] = useState(null);
    const [selectorSubmitting, setSelectorSubmitting] = useState(false);
    const [promptDraft, setPromptDraft] = useState("");
    const [durationDraft, setDurationDraft] = useState("");
    const [savingFrame, setSavingFrame] = useState(false);
    const [aiAsk, setAiAsk] = useState("");
    const [aiLoading, setAiLoading] = useState(false);
    const [aiSuggestedPrompt, setAiSuggestedPrompt] = useState("");
    const isWan = videoModel === "wan2.2";
    const isSeedance = !isWan;
    const aspectMeta = getAspectMeta(outputAspect);
    const basePrompt = typeof frame.video_prompt === "string" ? frame.video_prompt : ((_a = frame.video_prompt) == null ? void 0 : _a.full_prompt) || JSON.stringify(frame.video_prompt || "");
    const normalizedOriginalPrompt = String(basePrompt || "").replace(/@[\w.\-_\u4e00-\u9fa5]+/g, "").replace(/[ \t]{2,}/g, " ").trim();
    const currentDuration = String((frame == null ? void 0 : frame.duration) || "").trim();
    const recommendedDuration = String((frame == null ? void 0 : frame.recommended_duration) || currentDuration || "").trim();
    const normalizedPromptDraft = String(promptDraft || "").replace(/@[\w.\-_\u4e00-\u9fa5]+/g, "").replace(/[ \t]{2,}/g, " ").trim();
    const promptWithAspect = appendAspectConstraint(normalizedPromptDraft, outputAspect);
    const hasPendingChanges = normalizedPromptDraft !== normalizedOriginalPrompt || String(durationDraft || "").trim() !== currentDuration;
    useEffect(() => {
      setPromptDraft(normalizedOriginalPrompt);
      setDurationDraft(currentDuration || recommendedDuration || "");
    }, [frame == null ? void 0 : frame.id, normalizedOriginalPrompt, currentDuration, recommendedDuration]);
    const charIds = frame.characters_involved || [];
    const chars = ((assets == null ? void 0 : assets.characters) || []).filter((c) => charIds.includes(c.id));
    const scene = ((assets == null ? void 0 : assets.scenes) || []).find((s) => s.id === frame.scene_id);
    const isLoading = regenLoading[frame.id];
    const charLockedImgs = [];
    const missingCharLocks = [];
    chars.forEach((char) => {
      var _a2;
      const lockedValue = (_a2 = imageLocks == null ? void 0 : imageLocks.characters) == null ? void 0 : _a2[char.id];
      if (!lockedValue) {
        missingCharLocks.push(char.name);
        return;
      }
      const ref = resolveLockReference({
        images,
        assets,
        category: "characters",
        itemId: char.id,
        lockValue: lockedValue
      });
      if (!ref) {
        const display = getLockDisplayText({
          assets,
          category: "characters",
          itemId: char.id,
          lockValue: lockedValue
        });
        missingCharLocks.push(`${char.name}\uFF08\u5DF2\u9501\u5B9A${display}\u4F46\u65E0\u56FE\u7247\uFF09`);
        return;
      }
      const label = ref.asset_id || ref.label || "";
      charLockedImgs.push({
        kind: ref.kind || "character",
        url: ref.url,
        resolvedUrl: ref.resolvedUrl,
        filename: ref.filename,
        label: `${char.name}\xB7${label}`
      });
    });
    let sceneLockedRef = null;
    if (scene && ((_b = imageLocks == null ? void 0 : imageLocks.scenes) == null ? void 0 : _b[scene.id])) {
      const sceneRef = resolveLockReference({
        images,
        assets,
        category: "scenes",
        itemId: scene.id,
        lockValue: (_c = imageLocks == null ? void 0 : imageLocks.scenes) == null ? void 0 : _c[scene.id]
      });
      if (sceneRef) {
        sceneLockedRef = {
          kind: sceneRef.kind || "scene",
          url: sceneRef.url,
          resolvedUrl: sceneRef.resolvedUrl,
          filename: sceneRef.filename,
          label: sceneRef.asset_id ? `\u573A\u666F\xB7${sceneRef.asset_id}` : `\u573A\u666F\xB7${scene.name}`
        };
      }
    }
    let sceneAutoRef = null;
    if (!sceneLockedRef && scene) {
      const url = getImageSlotUrl(images, "scenes", scene.id, "main");
      if (url) {
        const sname = (scene.name || "").replace(/\//g, "_").replace(/\\/g, "_").replace(/ /g, "_");
        const filename = `${scene.id}_${sname}_\u573A\u666F.png`;
        const resolvedUrl = String(url).startsWith("http") ? url : `${API}${url}`;
        sceneAutoRef = { kind: "scene", url, resolvedUrl, filename, label: `\u573A\u666F\xB7${scene.name}` };
      }
    }
    const sceneRefForWan = sceneLockedRef;
    const sceneRefForSeedance = sceneLockedRef || sceneAutoRef;
    const lockedImgs = isWan ? [...charLockedImgs, ...sceneRefForWan ? [sceneRefForWan] : []] : [...charLockedImgs, ...sceneRefForSeedance ? [sceneRefForSeedance] : []];
    const atRefs = lockedImgs.map((i) => `@${i.filename}`).join(" ");
    const seedancePrompt = atRefs ? `${promptWithAspect}
${atRefs}` : promptWithAspect;
    const wanPrimaryRef = sceneRefForWan || charLockedImgs[0] || null;
    const wanPayload = {
      model: "wan2.2-i2v-plus",
      input: { prompt: promptWithAspect },
      parameters: { resolution: aspectMeta.wanResolution, prompt_extend: true }
    };
    if (wanPrimaryRef) {
      wanPayload.input.img_url = wanPrimaryRef.resolvedUrl;
    }
    const outputText = isWan ? JSON.stringify(wanPayload, null, 2) : seedancePrompt;
    const canUseForVideo = isSeedance ? missingCharLocks.length === 0 : !!wanPrimaryRef;
    async function persistFrameEdits() {
      if (!onUpdateFrame || !hasPendingChanges) return true;
      const finalDuration = String(durationDraft || "").trim() || recommendedDuration || currentDuration;
      if (!normalizedPromptDraft) {
        toast("\u63D0\u793A\u8BCD\u4E0D\u80FD\u4E3A\u7A7A", "error");
        return false;
      }
      if (!finalDuration) {
        toast("\u8BF7\u586B\u5199\u955C\u5934\u65F6\u957F", "error");
        return false;
      }
      setSavingFrame(true);
      try {
        await Promise.resolve(onUpdateFrame(frame.id, {
          video_prompt: normalizedPromptDraft,
          duration: finalDuration
        }));
        return true;
      } catch (e) {
        toast(`\u4FDD\u5B58\u5931\u8D25\uFF1A${e.message || e}`, "error");
        return false;
      } finally {
        setSavingFrame(false);
      }
    }
    async function askPromptAssistant() {
      if (!apiKey) return toast("\u8BF7\u5148\u586B\u5199 API Key", "error");
      if (!projectId) return toast("\u7F3A\u5C11\u9879\u76EEID", "error");
      setAiLoading(true);
      try {
        const res = await fetch(`${API}/api/storyboard/prompt-assistant`, {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            project_id: projectId,
            api_key: apiKey,
            frame_id: frame.id,
            current_prompt: normalizedPromptDraft,
            user_message: aiAsk
          })
        });
        const data = await res.json().catch(() => ({}));
        if (!res.ok) throw new Error(data.detail || "AI \u5EFA\u8BAE\u5931\u8D25");
        const suggestion = String(data.suggested_prompt || "").trim();
        if (!suggestion) throw new Error("AI \u672A\u8FD4\u56DE\u6709\u6548\u63D0\u793A\u8BCD");
        setAiSuggestedPrompt(suggestion);
        toast("\u5DF2\u751F\u6210\u5206\u955C\u63D0\u793A\u8BCD\u5EFA\u8BAE", "success");
      } catch (e) {
        toast(`AI \u5EFA\u8BAE\u5931\u8D25\uFF1A${e.message || e}`, "error");
      }
      setAiLoading(false);
    }
    async function copy() {
      if (wanPreparing) return;
      if (isSeedance && !canUseForVideo) {
        toast(`\u8BF7\u5148\u5728\u300C\u7D20\u6750\u5DE5\u4F5C\u53F0\u300D\u9875\u4E3A\u4EE5\u4E0B\u89D2\u8272\u9501\u5B9A\u53C2\u8003\u56FE\uFF1A${missingCharLocks.join("\u3001")}`, "error");
        return;
      }
      if (isWan && !wanPrimaryRef) {
        toast("Wan 2.2 \u9700\u8981\u9996\u5E27\u53C2\u8003\u56FE\uFF1A\u8BF7\u5728\u7D20\u6750\u9875\u9501\u5B9A\u4E00\u4E2A\u89D2\u8272\u4E3B\u53C2\u8003\u56FE\u6216\u5F53\u524D\u573A\u666F\u56FE", "error");
        return;
      }
      try {
        let textToCopy = outputText;
        if (isWan && wanPrimaryRef) {
          setWanPreparing(true);
          const base64DataUri = await toDataUriFromUrl(wanPrimaryRef.resolvedUrl);
          const payloadForCopy = JSON.parse(JSON.stringify(wanPayload));
          payloadForCopy.input.img_url = base64DataUri;
          textToCopy = JSON.stringify(payloadForCopy, null, 2);
        }
        await navigator.clipboard.writeText(textToCopy);
        setCopied(true);
        setTimeout(() => setCopied(false), 1200);
        if (isWan) toast("\u5DF2\u590D\u5236 Wan \u8BF7\u6C42\u4F53\uFF08\u542B Base64 \u539F\u56FE\uFF09", "success");
      } catch (e) {
        toast(`\u590D\u5236\u5931\u8D25\uFF1A${e.message || e}`, "error");
      } finally {
        if (isWan) setWanPreparing(false);
      }
    }
    const frameVideoUrl = frameVideo ? resolveVideoUrl(frameVideo) : "";
    const frameVideoPending = frameVideo && (frameVideo.status === "pending" || frameVideo.status === "timeout");
    const frameVideoDownloadError = (frameVideo == null ? void 0 : frameVideo.download_error) || "";
    const getUploadBusy = (category, itemId) => {
      const key = buildReferenceUploadKey(category, itemId, (frame == null ? void 0 : frame.id) || "");
      return !!referenceUploadState[key];
    };
    return /* @__PURE__ */ React.createElement("div", { className: "frame-card" }, /* @__PURE__ */ React.createElement(
      AssetSelectorModal,
      {
        isOpen: !!selectorTarget,
        title: selectorTarget ? `\u4ECE\u8D44\u4EA7\u5E93\u9009\u62E9\uFF1A${selectorTarget.name}` : "\u4ECE\u8D44\u4EA7\u5E93\u9009\u62E9",
        projectId,
        category: (selectorTarget == null ? void 0 : selectorTarget.category) || "all",
        confirmLoading: selectorSubmitting,
        onClose: () => setSelectorTarget(null),
        onSelect: async (assetId) => {
          if (!selectorTarget || !assetId) return;
          try {
            setSelectorSubmitting(true);
            await Promise.resolve(
              onLockAssetReference && onLockAssetReference(selectorTarget.category, selectorTarget.itemId, assetId)
            );
            setSelectorTarget(null);
          } finally {
            setSelectorSubmitting(false);
          }
        }
      }
    ), /* @__PURE__ */ React.createElement("div", { className: "frame-head" }, /* @__PURE__ */ React.createElement("span", { className: "frame-num" }, "#", frame.sequence), /* @__PURE__ */ React.createElement("span", { className: "frame-chapter" }, frame.chapter), frame.duration && /* @__PURE__ */ React.createElement("span", { className: "frame-shot" }, frame.duration)), /* @__PURE__ */ React.createElement("div", { className: "frame-body" }, /* @__PURE__ */ React.createElement("div", { className: "frame-scene-desc" }, frame.scene_description), /* @__PURE__ */ React.createElement("div", { style: { position: "relative", marginBottom: "8px" } }, (chars.length > 0 || scene) && /* @__PURE__ */ React.createElement("div", { className: "frame-ref-panel" }, /* @__PURE__ */ React.createElement("div", { className: "frame-ref-title" }, "\u5206\u955C\u53C2\u8003\u56FE\uFF08\u53CC\u6A21\u5F0F\uFF09"), /* @__PURE__ */ React.createElement("div", { className: "frame-ref-grid" }, chars.map((char) => {
      var _a2;
      const lockValue = ((_a2 = imageLocks == null ? void 0 : imageLocks.characters) == null ? void 0 : _a2[char.id]) || "";
      const lockText = getLockDisplayText({
        assets,
        category: "characters",
        itemId: char.id,
        lockValue
      });
      const lockRef = resolveLockReference({
        images,
        assets,
        category: "characters",
        itemId: char.id,
        lockValue
      });
      const uploadBusy = getUploadBusy("characters", char.id);
      return /* @__PURE__ */ React.createElement("div", { key: `ctl_char_${char.id}`, className: `frame-ref-card ${uploadBusy ? "is-uploading" : ""}` }, /* @__PURE__ */ React.createElement("div", { className: "frame-ref-card-title" }, "\u{1F464} ", char.name), /* @__PURE__ */ React.createElement("div", { className: "frame-ref-actions" }, /* @__PURE__ */ React.createElement(
        "button",
        {
          className: "btn btn-sm frame-ref-action upload",
          disabled: uploadBusy,
          onClick: () => onUploadReference && onUploadReference("characters", char.id)
        },
        uploadBusy ? "\u23F3 \u4E0A\u4F20\u5E76\u9501\u5B9A\u4E2D..." : "\u{1F4E4} \u672C\u5730\u4E0A\u4F20"
      ), /* @__PURE__ */ React.createElement(
        "button",
        {
          className: "btn btn-sm frame-ref-action select",
          disabled: uploadBusy,
          onClick: () => setSelectorTarget({ category: "characters", itemId: char.id, name: `\u89D2\u8272 ${char.name}` })
        },
        "\u{1F5C2}\uFE0F \u4ECE\u8D44\u4EA7\u5E93\u9009\u62E9"
      )), /* @__PURE__ */ React.createElement("div", { className: `frame-ref-lock-state ${lockValue ? "locked" : ""}` }, /* @__PURE__ */ React.createElement("span", { className: "dot" }), (lockRef == null ? void 0 : lockRef.resolvedUrl) && /* @__PURE__ */ React.createElement("img", { src: lockRef.resolvedUrl, alt: "" }), /* @__PURE__ */ React.createElement("span", null, uploadBusy ? "\u5904\u7406\u4E2D..." : `\u5F53\u524D\u9501\u5B9A\uFF1A${lockText}`)));
    }), scene && (() => {
      var _a2;
      const lockValue = ((_a2 = imageLocks == null ? void 0 : imageLocks.scenes) == null ? void 0 : _a2[scene.id]) || "";
      const lockText = getLockDisplayText({
        assets,
        category: "scenes",
        itemId: scene.id,
        lockValue
      });
      const lockRef = resolveLockReference({
        images,
        assets,
        category: "scenes",
        itemId: scene.id,
        lockValue
      });
      const uploadBusy = getUploadBusy("scenes", scene.id);
      return /* @__PURE__ */ React.createElement("div", { key: `ctl_scene_${scene.id}`, className: `frame-ref-card ${uploadBusy ? "is-uploading" : ""}` }, /* @__PURE__ */ React.createElement("div", { className: "frame-ref-card-title" }, "\u{1F3DE}\uFE0F ", scene.name), /* @__PURE__ */ React.createElement("div", { className: "frame-ref-actions" }, /* @__PURE__ */ React.createElement(
        "button",
        {
          className: "btn btn-sm frame-ref-action upload",
          disabled: uploadBusy,
          onClick: () => onUploadReference && onUploadReference("scenes", scene.id)
        },
        uploadBusy ? "\u23F3 \u4E0A\u4F20\u5E76\u9501\u5B9A\u4E2D..." : "\u{1F4E4} \u672C\u5730\u4E0A\u4F20"
      ), /* @__PURE__ */ React.createElement(
        "button",
        {
          className: "btn btn-sm frame-ref-action select",
          disabled: uploadBusy,
          onClick: () => setSelectorTarget({ category: "scenes", itemId: scene.id, name: `\u573A\u666F ${scene.name}` })
        },
        "\u{1F5C2}\uFE0F \u4ECE\u8D44\u4EA7\u5E93\u9009\u62E9"
      )), /* @__PURE__ */ React.createElement("div", { className: `frame-ref-lock-state ${lockValue ? "locked" : ""}` }, /* @__PURE__ */ React.createElement("span", { className: "dot" }), (lockRef == null ? void 0 : lockRef.resolvedUrl) && /* @__PURE__ */ React.createElement("img", { src: lockRef.resolvedUrl, alt: "" }), /* @__PURE__ */ React.createElement("span", null, uploadBusy ? "\u5904\u7406\u4E2D..." : `\u5F53\u524D\u9501\u5B9A\uFF1A${lockText}`)));
    })())), /* @__PURE__ */ React.createElement("div", { className: "frame-locked-list" }, lockedImgs.map((img) => /* @__PURE__ */ React.createElement(
      "div",
      {
        key: img.filename,
        className: "frame-locked-chip"
      },
      /* @__PURE__ */ React.createElement("img", { src: img.resolvedUrl, alt: "" }),
      /* @__PURE__ */ React.createElement("span", null, isSeedance ? `@${img.filename}` : img.filename)
    )), lockedImgs.length === 0 && /* @__PURE__ */ React.createElement("span", { className: "frame-locked-empty" }, "\u6682\u65E0\u53EF\u7528\u7684\u9501\u5B9A\u5F15\u7528\u56FE")), isSeedance && !canUseForVideo && /* @__PURE__ */ React.createElement("div", { style: {
      marginTop: "8px",
      padding: "8px 10px",
      border: "1px solid #ffe082",
      borderRadius: "6px",
      background: "#fff8e1",
      color: "#7a5a00",
      fontSize: "12px"
    } }, "\u26A0\uFE0F \u751F\u89C6\u9891\u524D\u8BF7\u5148\u9501\u5B9A\u89D2\u8272\u53C2\u8003\u56FE\uFF1A", missingCharLocks.join("\u3001"))), /* @__PURE__ */ React.createElement("div", { className: "video-prompt-section" }, /* @__PURE__ */ React.createElement("div", { className: "vp-label" }, isWan ? "Wan \u8BF7\u6C42\u4F53" : "\u89C6\u9891\u63D0\u793A\u8BCD", isSeedance && atRefs && /* @__PURE__ */ React.createElement("span", { style: { color: "var(--gold)", marginLeft: "6px", fontSize: "10px" } }, "\u542B @ \u5F15\u7528")), /* @__PURE__ */ React.createElement("div", { style: { display: "flex", gap: "8px", alignItems: "center", marginBottom: "8px", flexWrap: "wrap" } }, /* @__PURE__ */ React.createElement("span", { style: { fontSize: "11px", color: "var(--muted)" } }, "\u955C\u5934\u65F6\u957F"), /* @__PURE__ */ React.createElement(
      "input",
      {
        value: durationDraft,
        onChange: (e) => setDurationDraft(e.target.value),
        placeholder: "\u5982\uFF1A5-8\u79D2",
        style: { width: "100px" }
      }
    ), recommendedDuration && /* @__PURE__ */ React.createElement(
      "button",
      {
        className: "btn btn-ghost btn-sm",
        onClick: () => setDurationDraft(recommendedDuration),
        type: "button"
      },
      "\u8FD8\u539F\u7CFB\u7EDF\u5EFA\u8BAE\uFF08",
      recommendedDuration,
      "\uFF09"
    )), /* @__PURE__ */ React.createElement("div", { style: { fontSize: "11px", color: "var(--muted)", marginBottom: "6px" } }, "\u7EDF\u4E00\u753B\u5E45\uFF1A", aspectMeta.label, "\uFF08", aspectMeta.resolution, "\uFF09"), isWan && /* @__PURE__ */ React.createElement("div", { style: { fontSize: "11px", color: "var(--muted)", marginBottom: "6px" } }, "Wan \u9996\u5E27\u53C2\u8003\uFF1A", wanPrimaryRef ? wanPrimaryRef.label : "\u672A\u8BBE\u7F6E\uFF08\u8BF7\u9501\u5B9A\u89D2\u8272\u4E3B\u53C2\u8003\u6216\u573A\u666F\u56FE\uFF09"), !isWan && /* @__PURE__ */ React.createElement(
      "textarea",
      {
        value: promptDraft,
        onChange: (e) => setPromptDraft(e.target.value),
        rows: 6,
        style: {
          width: "100%",
          border: "1px solid var(--border)",
          borderRadius: "8px",
          padding: "10px 12px",
          fontSize: "12px",
          lineHeight: "1.7",
          resize: "vertical",
          background: "white",
          marginBottom: "8px"
        },
        placeholder: "\u53EF\u76F4\u63A5\u7F16\u8F91\u89C6\u9891\u63D0\u793A\u8BCD"
      }
    ), !isWan && /* @__PURE__ */ React.createElement("div", { style: { marginBottom: "8px" } }, /* @__PURE__ */ React.createElement(
      "textarea",
      {
        value: aiAsk,
        onChange: (e) => setAiAsk(e.target.value),
        rows: 2,
        placeholder: "\u544A\u8BC9 AI \u4F60\u8981\u4F18\u5316\u7684\u65B9\u5411\uFF0C\u4F8B\u5982\uFF1A\u589E\u5F3A\u955C\u5934\u8FD0\u52A8\u3001\u628A\u60C5\u7EEA\u538B\u6291\u611F\u66F4\u5F3A",
        style: { width: "100%", resize: "vertical", fontSize: "12px", lineHeight: "1.6" }
      }
    ), /* @__PURE__ */ React.createElement("div", { style: { display: "flex", gap: "8px", marginTop: "6px", flexWrap: "wrap" } }, /* @__PURE__ */ React.createElement("button", { className: "btn btn-ghost btn-sm", onClick: askPromptAssistant, disabled: aiLoading }, aiLoading ? "\u23F3 \u751F\u6210\u4E2D..." : "\u{1F916} AI\u751F\u6210\u63D0\u793A\u8BCD"), aiSuggestedPrompt && /* @__PURE__ */ React.createElement(
      "button",
      {
        className: "btn btn-ghost btn-sm",
        onClick: () => {
          setPromptDraft(aiSuggestedPrompt);
          toast("\u5DF2\u81EA\u52A8\u586B\u5145\u5230\u63D0\u793A\u8BCD\u8F93\u5165\u6846", "success");
        }
      },
      "\u2935\uFE0F \u91C7\u7528\u5E76\u586B\u5145"
    )), aiSuggestedPrompt && /* @__PURE__ */ React.createElement(
      "textarea",
      {
        value: aiSuggestedPrompt,
        readOnly: true,
        rows: 4,
        style: { width: "100%", resize: "vertical", fontSize: "12px", lineHeight: "1.6", marginTop: "6px", background: "var(--paper2)" }
      }
    )), /* @__PURE__ */ React.createElement(
      "div",
      {
        className: "prompt-box",
        onClick: copy,
        style: { position: "relative", lineHeight: "1.8", minHeight: "80px", whiteSpace: "pre-wrap" }
      },
      outputText,
      copied && /* @__PURE__ */ React.createElement("div", { className: "copied-flash" }, "\u2713 \u5DF2\u590D\u5236")
    ), /* @__PURE__ */ React.createElement("div", { className: "copy-hint" }, isWan ? "\u70B9\u51FB\u590D\u5236\u7ED3\u6784\u5316 JSON\uFF08\u81EA\u52A8\u628A\u9996\u5E27\u56FE\u8F6C\u4E3A Base64 \u539F\u56FE\uFF09" : "\u70B9\u51FB\u590D\u5236\u5B8C\u6574\u63D0\u793A\u8BCD\uFF08\u542B@\u5F15\u7528\uFF09"), /* @__PURE__ */ React.createElement("div", { className: "frame-actions" }, /* @__PURE__ */ React.createElement(
      "button",
      {
        className: "btn btn-ghost btn-sm",
        disabled: !hasPendingChanges || savingFrame,
        onClick: persistFrameEdits,
        type: "button"
      },
      savingFrame ? "\u23F3 \u4FDD\u5B58\u4E2D..." : "\u{1F4BE} \u4FDD\u5B58\u672C\u5361\u4FEE\u6539"
    ), /* @__PURE__ */ React.createElement(
      "button",
      {
        className: "btn btn-primary btn-sm",
        disabled: !canUseForVideo || wanPreparing || savingFrame,
        onClick: copy
      },
      isWan && wanPreparing ? "\u23F3 \u5904\u7406\u4E2D..." : `\u{1F4CB} ${isWan ? "\u590D\u5236 Wan \u8BF7\u6C42\u4F53" : "\u590D\u5236\u7528\u4E8E\u751F\u89C6\u9891"}`
    ), /* @__PURE__ */ React.createElement(
      "button",
      {
        className: "btn btn-ghost btn-sm",
        disabled: isLoading || savingFrame,
        onClick: () => onRegen(frame.id)
      },
      isLoading ? "\u23F3 \u751F\u6210\u4E2D..." : "\u{1F504} \u91CD\u65B0\u751F\u6210"
    ), /* @__PURE__ */ React.createElement(
      "button",
      {
        className: "btn btn-ghost btn-sm",
        disabled: !canUseForVideo || generatingVideo || !videoGenEnabled || savingFrame,
        onClick: async () => {
          const ok = await persistFrameEdits();
          if (!ok) return;
          onGenerateVideo && onGenerateVideo(frame.id);
        },
        title: videoGenEnabled ? "\u76F4\u63A5\u8C03\u7528\u89C6\u9891API\u751F\u6210\u5E76\u81EA\u52A8\u56DE\u586B\u9884\u89C8" : "\u8BF7\u5148\u5728API\u914D\u7F6E\u4E2D\u5FC3\u586B\u5199\u89C6\u9891API Key\u4E0E\u63D0\u4EA4\u63A5\u53E3"
      },
      generatingVideo ? "\u23F3 \u751F\u89C6\u9891\u4E2D..." : "\u{1F3A5} \u751F\u6210\u89C6\u9891"
    )), /* @__PURE__ */ React.createElement("div", { style: {
      marginTop: "10px",
      border: "1px solid var(--border)",
      borderRadius: "8px",
      background: "var(--paper2)",
      padding: "8px"
    } }, /* @__PURE__ */ React.createElement("div", { style: { fontSize: "11px", color: "var(--muted)", marginBottom: "6px" } }, "\u8BE5\u5206\u955C\u89C6\u9891\u9884\u89C8\uFF08\u6309 frame_id \u7ED1\u5B9A\uFF0C\u663E\u793A\u6700\u65B0\u4E00\u6761\uFF09"), frameVideoPending && /* @__PURE__ */ React.createElement("div", { style: {
      padding: "10px",
      fontSize: "12px",
      color: "#7a5a00",
      border: "1px solid #ffe082",
      borderRadius: "6px",
      background: "#fff8e1"
    } }, "\u23F3 ", frameVideo.status === "timeout" ? "\u751F\u6210\u8D85\u65F6" : "\u4EFB\u52A1\u5DF2\u63D0\u4EA4\uFF0C\u7B49\u5F85\u5B8C\u6210", frameVideo.task_id && /* @__PURE__ */ React.createElement("span", { style: { marginLeft: "6px", fontFamily: "JetBrains Mono,monospace", fontSize: "11px" } }, "task_id: ", frameVideo.task_id), /* @__PURE__ */ React.createElement("div", { style: { marginTop: "4px", fontSize: "11px", color: "var(--muted)" } }, frameVideo.status_note)), !frameVideoPending && frameVideoDownloadError && frameVideoUrl && /* @__PURE__ */ React.createElement("div", { style: {
      padding: "6px 8px",
      fontSize: "11px",
      color: "#856404",
      background: "#fff3cd",
      borderRadius: "4px",
      marginBottom: "6px"
    } }, "\u26A0\uFE0F \u672C\u5730\u4E0B\u8F7D\u5931\u8D25\uFF08", frameVideoDownloadError, "\uFF09\uFF0C\u4EE5\u4E0B\u89C6\u9891\u76F4\u63A5\u4ECE\u4E91\u7AEF\u64AD\u653E\uFF0C\u53EF\u80FD\u6709\u65F6\u6548\u6027"), !frameVideoPending && frameVideoUrl && /* @__PURE__ */ React.createElement(
      "video",
      {
        src: frameVideoUrl,
        controls: true,
        preload: "metadata",
        style: { width: "100%", maxHeight: "220px", background: "#000", borderRadius: "6px" }
      }
    ), !frameVideoPending && !frameVideoUrl && /* @__PURE__ */ React.createElement("div", { style: {
      padding: "10px",
      fontSize: "12px",
      color: "var(--muted)",
      border: "1px dashed var(--border)",
      borderRadius: "6px",
      background: "white"
    } }, "\u8FD8\u6CA1\u6709\u7ED1\u5B9A\u5230\u8BE5\u5206\u955C\u7684\u89C6\u9891\u7ED3\u679C\u3002"), !frameVideoPending && frameVideoUrl && /* @__PURE__ */ React.createElement("div", { style: { display: "flex", gap: "6px", flexWrap: "wrap", marginTop: "8px" } }, /* @__PURE__ */ React.createElement(
      "a",
      {
        className: "btn btn-ghost btn-sm",
        href: frameVideoUrl,
        download: (frameVideo == null ? void 0 : frameVideo.filename) || "video.mp4",
        target: "_blank",
        rel: "noreferrer"
      },
      "\u2B07\uFE0F \u4E0B\u8F7D\u672C\u955C\u5934\u89C6\u9891"
    ), (frameVideo == null ? void 0 : frameVideo.id) && /* @__PURE__ */ React.createElement(
      "button",
      {
        className: "btn btn-ghost btn-sm",
        onClick: () => onDeleteVideo && onDeleteVideo(frameVideo.id),
        type: "button"
      },
      "\u{1F5D1}\uFE0F \u5220\u9664"
    ), !(frameVideo == null ? void 0 : frameVideo.local_url) && (frameVideo == null ? void 0 : frameVideo.source_url) && /* @__PURE__ */ React.createElement("span", { style: { fontSize: "11px", color: "var(--muted)", alignSelf: "center" } }, "\uFF08\u4E91\u7AEF\u94FE\u63A5\uFF0C\u6CE8\u610F\u65F6\u6548\uFF09"))))));
  }
  function StoryboardPage({
    project,
    apiKey,
    videoApiKey,
    videoApiEndpoint,
    videoStatusEndpoint,
    seedanceModelId,
    wanModelId,
    toast,
    onUpdated
  }) {
    var _a, _b, _c, _d, _e, _f, _g, _h;
    const [loading, setLoading] = useState(false);
    const [storyboard, setStoryboard] = useState((project == null ? void 0 : project.storyboard) || null);
    const [regenLoading, setRegenLoading] = useState({});
    const [images, setImages] = useState({ characters: {}, scenes: {} });
    const [assetLibrary, setAssetLibrary] = useState(null);
    const [filterChapter, setFilterChapter] = useState("");
    const [videoModel, setVideoModel] = useState((project == null ? void 0 : project.video_model) || ((_a = project == null ? void 0 : project.storyboard) == null ? void 0 : _a.video_model) || "seedance2.0");
    const [videoResolution, setVideoResolution] = useState(
      String(((_b = project == null ? void 0 : project.storyboard_settings) == null ? void 0 : _b.video_resolution) || ((_d = (_c = project == null ? void 0 : project.global_settings) == null ? void 0 : _c.default_params) == null ? void 0 : _d.video_quality) || "1080p").trim().toUpperCase() === "720P" ? "720P" : "1080P"
    );
    const [outputAspect, setOutputAspect] = useState(
      normalizeOutputAspect(((_e = project == null ? void 0 : project.storyboard_settings) == null ? void 0 : _e.output_aspect) || ((_f = project == null ? void 0 : project.storyboard) == null ? void 0 : _f.output_aspect) || "16:9")
    );
    const [savingVideoModel, setSavingVideoModel] = useState(false);
    const [videoResults, setVideoResults] = useState([]);
    const [videoGenerating, setVideoGenerating] = useState({});
    const [referenceUploading, setReferenceUploading] = useState({});
    const [referenceLocking, setReferenceLocking] = useState({});
    const [templates, setTemplates] = useState([]);
    const [selectedTemplate, setSelectedTemplate] = useState("\u4EFF\u771F\u4EBA\u5199\u5B9E");
    const [templateContent, setTemplateContent] = useState("");
    const [editingTemplate, setEditingTemplate] = useState(false);
    const [templateTab, setTemplateTab] = useState("select");
    const [newTemplateName, setNewTemplateName] = useState("");
    const [creatingTemplate, setCreatingTemplate] = useState(false);
    const [templateAiAsk, setTemplateAiAsk] = useState("");
    const [templateAiLoading, setTemplateAiLoading] = useState(false);
    const [templateAiSuggested, setTemplateAiSuggested] = useState("");
    const [globalBase, setGlobalBase] = useState("");
    const [extractingBase, setExtractingBase] = useState(false);
    const [baseEditing, setBaseEditing] = useState(false);
    const [planStep, setPlanStep] = useState("idle");
    const [plan, setPlan] = useState(null);
    const [planTaskId, setPlanTaskId] = useState("");
    const [generateProgress, setGenerateProgress] = useState("");
    const planUnsubRef = useRef(null);
    const localUploadInputRef = useRef(null);
    const pendingLocalUploadRef = useRef(null);
    const { subscribeTask } = useTaskProgress();
    const { startVideoPoll } = useVideoPoll();
    useEffect(() => {
      var _a2, _b2, _c2, _d2, _e2, _f2, _g2, _h2, _i, _j;
      setStoryboard((project == null ? void 0 : project.storyboard) || null);
      if ((_a2 = project == null ? void 0 : project.storyboard) == null ? void 0 : _a2.global_base) setGlobalBase(project.storyboard.global_base);
      else setGlobalBase(((_b2 = project == null ? void 0 : project.storyboard_settings) == null ? void 0 : _b2.global_base) || "");
      if ((_c2 = project == null ? void 0 : project.storyboard) == null ? void 0 : _c2.template_name) setSelectedTemplate(project.storyboard.template_name);
      else if ((_d2 = project == null ? void 0 : project.storyboard_settings) == null ? void 0 : _d2.template_name) setSelectedTemplate(project.storyboard_settings.template_name);
      setReferenceUploading({});
      setReferenceLocking({});
      setVideoModel((project == null ? void 0 : project.video_model) || ((_e2 = project == null ? void 0 : project.storyboard) == null ? void 0 : _e2.video_model) || "seedance2.0");
      setVideoResolution(
        String(((_f2 = project == null ? void 0 : project.storyboard_settings) == null ? void 0 : _f2.video_resolution) || ((_h2 = (_g2 = project == null ? void 0 : project.global_settings) == null ? void 0 : _g2.default_params) == null ? void 0 : _h2.video_quality) || "1080p").trim().toUpperCase() === "720P" ? "720P" : "1080P"
      );
      setOutputAspect(
        normalizeOutputAspect(((_i = project == null ? void 0 : project.storyboard_settings) == null ? void 0 : _i.output_aspect) || ((_j = project == null ? void 0 : project.storyboard) == null ? void 0 : _j.output_aspect) || "16:9")
      );
      if (project) {
        loadImages();
        loadAssetLibrary();
        loadVideoResults();
      }
      setPlanStep("idle");
      setPlan(null);
      setPlanTaskId("");
      setGenerateProgress("");
      if (planUnsubRef.current) {
        planUnsubRef.current();
        planUnsubRef.current = null;
      }
      setFilterChapter("");
      setVideoGenerating({});
      loadTemplates();
      setNewTemplateName("");
      setTemplateAiAsk("");
      setTemplateAiSuggested("");
    }, [project == null ? void 0 : project.id, project == null ? void 0 : project.storyboard, project == null ? void 0 : project.video_model, (_g = project == null ? void 0 : project.storyboard_settings) == null ? void 0 : _g.output_aspect]);
    useEffect(() => {
      var _a2;
      if (((_a2 = project == null ? void 0 : project.storyboard_settings) == null ? void 0 : _a2.global_base) && !globalBase) {
        setGlobalBase(project.storyboard_settings.global_base);
      }
    }, [project]);
    useEffect(() => {
      return () => {
        if (planUnsubRef.current) {
          planUnsubRef.current();
          planUnsubRef.current = null;
        }
      };
    }, []);
    async function loadTemplates() {
      try {
        const res = await fetch(`${API}/api/templates`);
        const data = await res.json();
        setTemplates(data.templates || []);
      } catch (e) {
      }
    }
    async function loadTemplateContent(name) {
      try {
        const res = await fetch(`${API}/api/templates/${encodeURIComponent(name)}`);
        const data = await res.json();
        setTemplateContent(data.content || "");
      } catch (e) {
      }
    }
    async function saveTemplateContent() {
      try {
        const res = await fetch(`${API}/api/templates/${encodeURIComponent(selectedTemplate)}`, {
          method: "PUT",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ content: templateContent })
        });
        const data = await res.json().catch(() => ({}));
        if (!res.ok) throw new Error(data.detail || "\u4FDD\u5B58\u5931\u8D25");
        toast("\u6A21\u677F\u5DF2\u4FDD\u5B58", "success");
        setEditingTemplate(false);
        setTemplateAiSuggested("");
      } catch (e) {
        toast(`\u4FDD\u5B58\u5931\u8D25\uFF1A${e.message || e}`, "error");
      }
    }
    async function createTemplate() {
      const name = String(newTemplateName || "").trim();
      if (!name) return toast("\u8BF7\u8F93\u5165\u6A21\u677F\u540D\u79F0", "error");
      if (/[\\/:*?"<>|]/.test(name)) {
        return toast('\u6A21\u677F\u540D\u79F0\u4E0D\u80FD\u5305\u542B \\ / : * ? " < > |', "error");
      }
      setCreatingTemplate(true);
      try {
        const res = await fetch(`${API}/api/templates/${encodeURIComponent(name)}/create`, {
          method: "POST"
        });
        const data = await res.json().catch(() => ({}));
        if (!res.ok) throw new Error(data.detail || "\u65B0\u5EFA\u6A21\u677F\u5931\u8D25");
        await loadTemplates();
        setSelectedTemplate(name);
        await loadTemplateContent(name);
        setTemplateTab("edit");
        setEditingTemplate(true);
        setNewTemplateName("");
        setTemplateAiAsk("");
        setTemplateAiSuggested("");
        toast("\u6A21\u677F\u5DF2\u65B0\u5EFA\uFF0C\u53EF\u76F4\u63A5\u7F16\u8F91\u5E76\u4FDD\u5B58", "success");
      } catch (e) {
        toast(`\u65B0\u5EFA\u5931\u8D25\uFF1A${e.message || e}`, "error");
      }
      setCreatingTemplate(false);
    }
    async function askTemplateAssistant() {
      if (!apiKey) return toast("\u8BF7\u5148\u586B\u5199 API Key", "error");
      if (!(project == null ? void 0 : project.id)) return toast("\u7F3A\u5C11\u9879\u76EEID", "error");
      setTemplateAiLoading(true);
      try {
        const res = await fetch(`${API}/api/storyboard/template-assistant`, {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            project_id: project.id,
            api_key: apiKey,
            template_name: selectedTemplate,
            current_content: templateContent,
            user_message: templateAiAsk
          })
        });
        const data = await res.json().catch(() => ({}));
        if (!res.ok) throw new Error(data.detail || "\u6A21\u677F\u5EFA\u8BAE\u751F\u6210\u5931\u8D25");
        const suggestion = String(data.suggested_template || "").trim();
        if (!suggestion) throw new Error("AI \u672A\u8FD4\u56DE\u6709\u6548\u6A21\u677F");
        setTemplateAiSuggested(suggestion);
        toast("\u5DF2\u751F\u6210\u6A21\u677F\u5EFA\u8BAE\uFF0C\u53EF\u4E00\u952E\u586B\u5145", "success");
      } catch (e) {
        toast(`AI \u751F\u6210\u5931\u8D25\uFF1A${e.message || e}`, "error");
      }
      setTemplateAiLoading(false);
    }
    async function loadImages() {
      try {
        const res = await fetch(`${API}/api/images/${project.id}`);
        setImages(await res.json());
      } catch (e) {
      }
    }
    async function loadAssetLibrary() {
      if (!(project == null ? void 0 : project.id)) return;
      try {
        const res = await fetch(`${API}/api/assets/library/${project.id}`);
        if (!res.ok) return;
        const data = await res.json();
        setAssetLibrary({
          characters: data.characters || [],
          scenes: data.scenes || [],
          asset_groups: data.asset_groups || []
        });
      } catch (_) {
      }
    }
    async function lockAssetReference(category, itemId, assetId, frameId = "", options = {}) {
      if (!(project == null ? void 0 : project.id)) return;
      const lockKey = buildReferenceUploadKey(category, itemId, frameId);
      setReferenceLocking((prev) => ({ ...prev, [lockKey]: true }));
      try {
        const res = await fetch(`${API}/api/assets/lock-reference`, {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            project_id: project.id,
            category,
            item_id: itemId,
            asset_id: assetId,
            frame_id: frameId || ""
          })
        });
        const data = await res.json().catch(() => ({}));
        if (!res.ok) throw new Error(data.detail || "\u9501\u5B9A\u5931\u8D25");
        await loadAssetLibrary();
        await loadImages();
        onUpdated && onUpdated();
        if (!(options == null ? void 0 : options.silentSuccess)) {
          toast("\u5DF2\u4ECE\u8D44\u4EA7\u5E93\u9501\u5B9A\u53C2\u8003\u56FE", "success");
        }
      } catch (e) {
        toast(`\u9501\u5B9A\u5931\u8D25\uFF1A${e.message || e}`, "error");
        throw e;
      } finally {
        setReferenceLocking((prev) => {
          const next = { ...prev };
          delete next[lockKey];
          return next;
        });
      }
    }
    async function uploadAndLockReferenceFile(file, category, itemId, frameId = "") {
      if (!(project == null ? void 0 : project.id) || !file) return;
      const uploadKey = buildReferenceUploadKey(category, itemId, frameId);
      setReferenceUploading((prev) => ({ ...prev, [uploadKey]: true }));
      try {
        const form = new FormData();
        form.append("project_id", project.id);
        form.append("entity_id", itemId);
        form.append("asset_type", category === "characters" ? "R" : "M");
        form.append("outfit_label", "");
        form.append("source_note", "storyboard_local_upload");
        form.append("source", "storyboard_upload");
        form.append("file", file);
        const upRes = await fetch(`${API}/api/assets/upload`, { method: "POST", body: form });
        const upData = await upRes.json().catch(() => ({}));
        if (!upRes.ok) throw new Error(upData.detail || "\u4E0A\u4F20\u5931\u8D25");
        if (upData.asset_id) {
          await lockAssetReference(category, itemId, upData.asset_id, frameId, { silentSuccess: true });
          toast("\u4E0A\u4F20\u6210\u529F\u5E76\u5DF2\u9501\u5B9A", "success");
        } else {
          await loadAssetLibrary();
          await loadImages();
          onUpdated && onUpdated();
          toast("\u4E0A\u4F20\u6210\u529F\uFF0C\u5DF2\u540C\u6B65\u8D44\u4EA7\u5E93", "success");
        }
      } catch (err) {
        toast(`\u4E0A\u4F20\u5931\u8D25\uFF1A${err.message || err}`, "error");
      } finally {
        setReferenceUploading((prev) => {
          const next = { ...prev };
          delete next[uploadKey];
          return next;
        });
      }
    }
    function uploadAndLockReference(category, itemId, frameId = "") {
      if (!(project == null ? void 0 : project.id)) return;
      pendingLocalUploadRef.current = { category, itemId, frameId };
      if (!localUploadInputRef.current) {
        toast("\u4E0A\u4F20\u63A7\u4EF6\u672A\u5C31\u7EEA\uFF0C\u8BF7\u5237\u65B0\u540E\u91CD\u8BD5", "error");
        return;
      }
      localUploadInputRef.current.value = "";
      localUploadInputRef.current.click();
    }
    function onLocalUploadInputChange(e) {
      var _a2;
      const file = (_a2 = e.target.files) == null ? void 0 : _a2[0];
      const pending = pendingLocalUploadRef.current;
      pendingLocalUploadRef.current = null;
      if (!file || !pending) return;
      uploadAndLockReferenceFile(file, pending.category, pending.itemId, pending.frameId);
    }
    async function loadVideoResults() {
      if (!(project == null ? void 0 : project.id)) return;
      try {
        const res = await fetch(`${API}/api/videos/${project.id}`);
        if (!res.ok) return;
        const data = await res.json();
        setVideoResults(data.videos || []);
      } catch (_) {
      }
    }
    async function deleteVideoRecord(videoId) {
      if (!(project == null ? void 0 : project.id) || !videoId) return;
      const ok = window.confirm("\u786E\u8BA4\u5220\u9664\u8FD9\u4E2A\u89C6\u9891\u7ED3\u679C\u5417\uFF1F\u5220\u9664\u540E\u4E0D\u53EF\u6062\u590D\u3002");
      if (!ok) return;
      try {
        const res = await fetch(`${API}/api/videos/${project.id}/${videoId}`, { method: "DELETE" });
        const data = await res.json().catch(() => ({}));
        if (!res.ok) throw new Error(data.detail || "\u5220\u9664\u5931\u8D25");
        await loadVideoResults();
        toast("\u89C6\u9891\u5DF2\u5220\u9664", "success");
        onUpdated && onUpdated();
      } catch (e) {
        toast(`\u5220\u9664\u5931\u8D25\uFF1A${e.message || e}`, "error");
      }
    }
    async function extractGlobalBase() {
      if (!apiKey) return toast("\u8BF7\u5148\u586B\u5199 API Key", "error");
      setExtractingBase(true);
      try {
        const res = await fetch(`${API}/api/storyboard/extract-global-base`, {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ project_id: project.id, api_key: apiKey })
        });
        const data = await res.json();
        setGlobalBase(data.global_base || "");
        toast("\u5168\u5C40\u57FA\u5E95\u5DF2\u63D0\u53D6", "success");
      } catch (e) {
        toast("\u63D0\u53D6\u5931\u8D25", "error");
      }
      setExtractingBase(false);
    }
    async function generatePlan() {
      if (!apiKey) return toast("\u8BF7\u5148\u586B\u5199 API Key", "error");
      if (!(project == null ? void 0 : project.story)) return toast("\u8BF7\u5148\u751F\u6210\u5267\u672C", "error");
      if (!globalBase) return toast("\u8BF7\u5148\u63D0\u53D6\u6216\u586B\u5199\u5168\u5C40\u57FA\u5E95", "error");
      setPlanStep("planning");
      setLoading(true);
      try {
        const res = await fetch(`${API}/api/storyboard/plan`, {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            project_id: project.id,
            api_key: apiKey,
            template_name: selectedTemplate,
            global_base: globalBase,
            output_aspect: outputAspect
          })
        });
        const data = await res.json().catch(() => ({}));
        if (!res.ok) throw new Error(data.detail || "\u89C4\u5212\u751F\u6210\u5931\u8D25");
        setPlan(data.plan || null);
        setPlanStep("confirming");
        toast("\u5206\u955C\u89C4\u5212\u5DF2\u751F\u6210\uFF0C\u8BF7\u786E\u8BA4\u540E\u5F00\u59CB\u751F\u6210", "success");
      } catch (e) {
        setPlanStep("idle");
        toast("\u89C4\u5212\u751F\u6210\u5931\u8D25\uFF1A" + e.message, "error");
      }
      setLoading(false);
    }
    function updateFrameCount(chapterIndex, newCount) {
      const nextCount = Number.isFinite(newCount) ? Math.max(1, Math.min(12, newCount)) : 1;
      setPlan((prev) => {
        if (!prev) return prev;
        return {
          ...prev,
          chapters: (prev.chapters || []).map(
            (ch) => ch.chapter_index === chapterIndex ? { ...ch, frame_count: nextCount } : ch
          )
        };
      });
    }
    async function generateFromPlan() {
      if (!apiKey) return toast("\u8BF7\u5148\u586B\u5199 API Key", "error");
      if (!(project == null ? void 0 : project.story)) return toast("\u8BF7\u5148\u751F\u6210\u5267\u672C", "error");
      if (!plan) return toast("\u8BF7\u5148\u751F\u6210\u5E76\u786E\u8BA4\u89C4\u5212", "error");
      setPlanStep("generating");
      setLoading(true);
      try {
        const res = await fetch(`${API}/api/storyboard/generate-from-plan`, {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            project_id: project.id,
            api_key: apiKey,
            template_name: selectedTemplate,
            global_base: globalBase,
            output_aspect: outputAspect,
            plan
          })
        });
        const data = await res.json();
        if (!res.ok) throw new Error(data.detail || "\u751F\u6210\u5931\u8D25");
        const taskId = data.task_id;
        const totalChapters = data.total_chapters || ((plan == null ? void 0 : plan.chapters) || []).length || 0;
        if (!taskId) throw new Error("\u540E\u7AEF\u672A\u8FD4\u56DE task_id");
        setPlanTaskId(taskId);
        setGenerateProgress(`0/${totalChapters} - \u4EFB\u52A1\u5DF2\u63D0\u4EA4`);
        if (planUnsubRef.current) {
          planUnsubRef.current();
          planUnsubRef.current = null;
        }
        planUnsubRef.current = subscribeTask(taskId, {
          onProgress: (p) => {
            const progress = `${p.progress || 0}/${p.total || totalChapters}`;
            setGenerateProgress(`${progress} - ${p.message || ""}`);
          },
          onDone: async () => {
            setPlanStep("done");
            setLoading(false);
            setGenerateProgress("");
            toast("\u5206\u955C\u751F\u6210\u5B8C\u6210\uFF01", "success");
            if (onUpdated) await onUpdated();
            planUnsubRef.current = null;
          },
          onFailed: (p) => {
            setPlanStep("confirming");
            setLoading(false);
            setGenerateProgress("");
            toast("\u751F\u6210\u5931\u8D25\uFF1A" + ((p == null ? void 0 : p.error) || "\u672A\u77E5\u9519\u8BEF"), "error");
            planUnsubRef.current = null;
          }
        });
      } catch (e) {
        toast("\u751F\u6210\u5931\u8D25\uFF1A" + e.message, "error");
        setPlanStep("confirming");
        setLoading(false);
      }
    }
    async function regenFrame(frameId) {
      if (!apiKey) return;
      setRegenLoading((r) => ({ ...r, [frameId]: true }));
      try {
        const res = await fetch(`${API}/api/storyboard/regenerate-frame-v2`, {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            project_id: project.id,
            frame_id: frameId,
            api_key: apiKey,
            template_name: selectedTemplate,
            global_base: globalBase,
            output_aspect: outputAspect
          })
        });
        if (!res.ok) throw new Error();
        const data = await res.json();
        setStoryboard((prev) => {
          const next = JSON.parse(JSON.stringify(prev));
          const frame = next.frames.find((f) => f.id === frameId);
          if (frame) frame.video_prompt = data.video_prompt;
          return next;
        });
        toast("\u63D0\u793A\u8BCD\u5DF2\u66F4\u65B0", "success");
      } catch (e) {
        toast("\u91CD\u65B0\u751F\u6210\u5931\u8D25", "error");
      }
      setRegenLoading((r) => ({ ...r, [frameId]: false }));
    }
    async function updateFrame(frameId, patch = {}) {
      var _a2, _b2;
      if (!(project == null ? void 0 : project.id) || !frameId) return null;
      const body = {
        project_id: project.id,
        frame_id: frameId,
        duration: (_a2 = patch.duration) != null ? _a2 : "",
        video_prompt: (_b2 = patch.video_prompt) != null ? _b2 : ""
      };
      const res = await fetch(`${API}/api/storyboard/update-frame`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(body)
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(data.detail || "\u4FDD\u5B58\u5206\u955C\u5931\u8D25");
      const nextFrame = data.frame || null;
      if (nextFrame) {
        setStoryboard((prev) => {
          if (!prev) return prev;
          const frames2 = (prev.frames || []).map((f) => f.id === frameId ? { ...f, ...nextFrame } : f);
          return { ...prev, frames: frames2 };
        });
      }
      onUpdated && onUpdated();
      return nextFrame;
    }
    async function saveVideoModel(nextModel) {
      if (!(project == null ? void 0 : project.id)) return;
      setSavingVideoModel(true);
      try {
        const res = await fetch(`${API}/api/video-model-config`, {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            project_id: project.id,
            video_model: nextModel,
            output_aspect: outputAspect,
            output_resolution: videoResolution
          })
        });
        let data = {};
        try {
          data = await res.json();
        } catch (_) {
        }
        if (!res.ok) throw new Error(data.detail || "\u4FDD\u5B58\u5931\u8D25");
        setVideoModel(data.video_model || nextModel);
        setOutputAspect(normalizeOutputAspect(data.output_aspect || outputAspect));
        setVideoResolution(String(data.output_resolution || videoResolution || "1080P").toUpperCase() === "720P" ? "720P" : "1080P");
        toast("\u89C6\u9891\u6A21\u578B\u5DF2\u5207\u6362", "success");
        onUpdated && onUpdated();
      } catch (e) {
        toast("\u5207\u6362\u5931\u8D25\uFF1A" + e.message, "error");
      }
      setSavingVideoModel(false);
    }
    async function saveOutputAspect(nextAspect) {
      if (!(project == null ? void 0 : project.id)) return;
      setSavingVideoModel(true);
      try {
        const currentModel = videoModel || "seedance2.0";
        const res = await fetch(`${API}/api/video-model-config`, {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            project_id: project.id,
            video_model: currentModel,
            output_aspect: nextAspect,
            output_resolution: videoResolution
          })
        });
        let data = {};
        try {
          data = await res.json();
        } catch (_) {
        }
        if (!res.ok) throw new Error(data.detail || "\u4FDD\u5B58\u5931\u8D25");
        const normalizedAspect = normalizeOutputAspect(data.output_aspect || nextAspect);
        setOutputAspect(normalizedAspect);
        setVideoResolution(String(data.output_resolution || videoResolution || "1080P").toUpperCase() === "720P" ? "720P" : "1080P");
        if (storyboard) {
          setStoryboard((prev) => prev ? { ...prev, output_aspect: normalizedAspect } : prev);
        }
        toast("\u8F93\u51FA\u753B\u5E45\u5DF2\u5207\u6362", "success");
        onUpdated && onUpdated();
      } catch (e) {
        toast("\u5207\u6362\u5931\u8D25\uFF1A" + e.message, "error");
      }
      setSavingVideoModel(false);
    }
    async function saveVideoResolution(nextResolution) {
      if (!(project == null ? void 0 : project.id)) return;
      setSavingVideoModel(true);
      try {
        const currentModel = videoModel || "seedance2.0";
        const currentAspect = outputAspect || "16:9";
        const normalizedRes = String(nextResolution || "").trim().toUpperCase() === "720P" ? "720P" : "1080P";
        const res = await fetch(`${API}/api/video-model-config`, {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            project_id: project.id,
            video_model: currentModel,
            output_aspect: currentAspect,
            output_resolution: normalizedRes
          })
        });
        let data = {};
        try {
          data = await res.json();
        } catch (_) {
        }
        if (!res.ok) throw new Error(data.detail || "\u4FDD\u5B58\u5931\u8D25");
        const savedRes = String(data.output_resolution || normalizedRes).toUpperCase() === "720P" ? "720P" : "1080P";
        setVideoResolution(savedRes);
        toast("\u89C6\u9891\u6E05\u6670\u5EA6\u5DF2\u5207\u6362", "success");
        onUpdated && onUpdated();
      } catch (e) {
        toast("\u5207\u6362\u5931\u8D25\uFF1A" + e.message, "error");
      }
      setSavingVideoModel(false);
    }
    async function generateVideoForFrame(frameId) {
      if (!(project == null ? void 0 : project.id)) return;
      if (!videoApiKey) return toast("\u8BF7\u5148\u5728 API \u914D\u7F6E\u4E2D\u5FC3\u586B\u5199\u89C6\u9891 API Key", "error");
      if (!videoApiEndpoint) return toast("\u8BF7\u5148\u586B\u5199\u89C6\u9891\u63D0\u4EA4\u63A5\u53E3 URL", "error");
      const activeVideoModel2 = videoModel || "seedance2.0";
      const modelId = activeVideoModel2 === "wan2.2" ? wanModelId || "" : seedanceModelId || "";
      setVideoGenerating((s) => ({ ...s, [frameId]: true }));
      try {
        const res = await fetch(`${API}/api/videos/generate-frame`, {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            project_id: project.id,
            frame_id: frameId,
            video_api_key: videoApiKey,
            video_endpoint: videoApiEndpoint,
            video_status_endpoint: videoStatusEndpoint || "",
            video_model_id: modelId,
            auto_download: true
          })
        });
        const data = await res.json().catch(() => ({}));
        if (!res.ok) throw new Error(data.detail || "\u63D0\u4EA4\u5931\u8D25");
        const status = data.status;
        const taskId = data.task_id;
        const record = data.record;
        if (record) {
          setVideoResults((prev) => {
            const next = prev.filter((v) => v.id !== record.id);
            return [record, ...next];
          });
        }
        if (status === "done") {
          setVideoGenerating((s) => ({ ...s, [frameId]: false }));
          await loadVideoResults();
          toast("\u89C6\u9891\u751F\u6210\u5B8C\u6210\uFF01", "success");
          return;
        }
        if (taskId && (status === "polling" || status === "pending")) {
          toast(data.message || "\u89C6\u9891\u5DF2\u63D0\u4EA4\uFF0C\u540E\u53F0\u751F\u6210\u4E2D...", "info");
          startVideoPoll(taskId, {
            onPolling: (rec) => {
              if (!(rec == null ? void 0 : rec.id)) return;
              setVideoResults((prev) => prev.map((v) => v.id === rec.id ? rec : v));
            },
            onDone: async () => {
              setVideoGenerating((s) => ({ ...s, [frameId]: false }));
              await loadVideoResults();
              onUpdated && onUpdated();
              toast("\u89C6\u9891\u751F\u6210\u5B8C\u6210\uFF0C\u5DF2\u81EA\u52A8\u56DE\u586B\u9884\u89C8\uFF01", "success");
            },
            onFailed: (rec) => {
              setVideoGenerating((s) => ({ ...s, [frameId]: false }));
              toast(`\u89C6\u9891\u751F\u6210\u5931\u8D25\uFF1A${(rec == null ? void 0 : rec.error) || (rec == null ? void 0 : rec.status) || "\u672A\u77E5\u9519\u8BEF"}`, "error");
            }
          }, 5e3);
          return;
        }
        setVideoGenerating((s) => ({ ...s, [frameId]: false }));
        toast(data.message || "\u4EFB\u52A1\u5DF2\u63D0\u4EA4\uFF0C\u8BF7\u7A0D\u540E\u5237\u65B0\u67E5\u770B", "info");
      } catch (e) {
        setVideoGenerating((s) => ({ ...s, [frameId]: false }));
        toast("\u751F\u89C6\u9891\u5931\u8D25\uFF1A" + (e.message || e), "error");
      }
    }
    const frames = (storyboard == null ? void 0 : storyboard.frames) || [];
    const imageLocks = (project == null ? void 0 : project.image_locks) || { characters: {}, scenes: {} };
    const activeVideoModel = videoModel || (project == null ? void 0 : project.video_model) || (storyboard == null ? void 0 : storyboard.video_model) || "seedance2.0";
    const activeVideoModelMeta = VIDEO_MODEL_OPTIONS.find((m) => m.value === activeVideoModel) || VIDEO_MODEL_OPTIONS[0];
    const activeOutputAspect = normalizeOutputAspect(outputAspect || ((_h = project == null ? void 0 : project.storyboard_settings) == null ? void 0 : _h.output_aspect) || (storyboard == null ? void 0 : storyboard.output_aspect) || "16:9");
    const activeOutputAspectMeta = getAspectMeta(activeOutputAspect);
    const chapters = [...new Set(frames.map((f) => f.chapter))];
    const filteredFrames = filterChapter ? frames.filter((f) => f.chapter === filterChapter) : frames;
    const frameVideoMap = useMemo(() => {
      const map = {};
      (videoResults || []).forEach((item) => {
        const fid = String((item == null ? void 0 : item.frame_id) || "").trim();
        if (!fid) return;
        if (!map[fid]) map[fid] = item;
      });
      return map;
    }, [videoResults]);
    return /* @__PURE__ */ React.createElement("div", null, /* @__PURE__ */ React.createElement(
      "input",
      {
        ref: localUploadInputRef,
        "data-testid": "storyboard-local-upload-input",
        type: "file",
        accept: "image/*",
        style: { display: "none" },
        onChange: onLocalUploadInputChange
      }
    ), /* @__PURE__ */ React.createElement("div", { className: "section-header" }, /* @__PURE__ */ React.createElement("h2", null, "\u{1F3AC} \u5206\u955C\u751F\u6210"), /* @__PURE__ */ React.createElement("div", { className: "section-divider" }), storyboard && /* @__PURE__ */ React.createElement("span", { className: "status-badge status-done" }, "\u2713 ", storyboard.total_frames, " \u683C\u5206\u955C")), /* @__PURE__ */ React.createElement("div", { className: "card" }, /* @__PURE__ */ React.createElement("div", { className: "card-header" }, /* @__PURE__ */ React.createElement("span", { className: "step-num" }, "1"), "\u63D0\u793A\u8BCD\u98CE\u683C\u6A21\u677F"), /* @__PURE__ */ React.createElement("div", { className: "card-body" }, /* @__PURE__ */ React.createElement("div", { className: "tabs", style: { marginBottom: "12px" } }, /* @__PURE__ */ React.createElement("button", { className: `tab ${templateTab === "select" ? "active" : ""}`, onClick: () => setTemplateTab("select") }, "\u9009\u62E9\u6A21\u677F"), /* @__PURE__ */ React.createElement("button", { className: `tab ${templateTab === "edit" ? "active" : ""}`, onClick: () => {
      setTemplateTab("edit");
      loadTemplateContent(selectedTemplate);
    } }, "\u67E5\u770B/\u7F16\u8F91")), templateTab === "select" && /* @__PURE__ */ React.createElement("div", null, /* @__PURE__ */ React.createElement("div", { style: { display: "flex", gap: "8px", flexWrap: "wrap", marginBottom: "8px" } }, templates.map((t) => /* @__PURE__ */ React.createElement(
      "button",
      {
        key: t.name,
        className: `btn btn-sm ${selectedTemplate === t.name ? "btn-primary" : "btn-ghost"}`,
        onClick: () => setSelectedTemplate(t.name)
      },
      t.name
    ))), /* @__PURE__ */ React.createElement("div", { style: { fontSize: "12px", color: "var(--muted)" } }, "\u5F53\u524D\u9009\u62E9\uFF1A", /* @__PURE__ */ React.createElement("strong", null, selectedTemplate), "\xB7 AI \u751F\u6210\u5206\u955C\u63D0\u793A\u8BCD\u65F6\u5C06\u4E25\u683C\u9075\u5B88\u6B64\u6A21\u677F\u7684\u5199\u4F5C\u89C4\u5219"), /* @__PURE__ */ React.createElement("div", { style: { display: "flex", gap: "8px", marginTop: "10px", flexWrap: "wrap" } }, /* @__PURE__ */ React.createElement(
      "input",
      {
        value: newTemplateName,
        onChange: (e) => setNewTemplateName(e.target.value),
        placeholder: "\u65B0\u6A21\u677F\u540D\u79F0\uFF08\u5982\uFF1A\u60AC\u7591\u7EAA\u5B9E\uFF09",
        style: { minWidth: "220px" }
      }
    ), /* @__PURE__ */ React.createElement("button", { className: "btn btn-ghost btn-sm", onClick: createTemplate, disabled: creatingTemplate }, creatingTemplate ? "\u23F3 \u65B0\u5EFA\u4E2D..." : "\u2795 \u65B0\u5EFA\u6A21\u677F"))), templateTab === "edit" && /* @__PURE__ */ React.createElement("div", null, /* @__PURE__ */ React.createElement("div", { style: { display: "flex", gap: "8px", marginBottom: "8px" } }, /* @__PURE__ */ React.createElement("span", { style: { fontSize: "12px", color: "var(--muted)", flex: 1 } }, "\u7F16\u8F91\u300C", selectedTemplate, "\u300D\u6A21\u677F\u89C4\u5219\uFF0C\u4FDD\u5B58\u540E\u7ACB\u5373\u751F\u6548"), editingTemplate ? /* @__PURE__ */ React.createElement(React.Fragment, null, /* @__PURE__ */ React.createElement("button", { className: "btn btn-primary btn-sm", onClick: saveTemplateContent }, "\u{1F4BE} \u4FDD\u5B58"), /* @__PURE__ */ React.createElement("button", { className: "btn btn-ghost btn-sm", onClick: () => setEditingTemplate(false) }, "\u53D6\u6D88")) : /* @__PURE__ */ React.createElement("button", { className: "btn btn-ghost btn-sm", onClick: () => setEditingTemplate(true) }, "\u270F\uFE0F \u7F16\u8F91")), /* @__PURE__ */ React.createElement("div", { style: { marginBottom: "8px" } }, /* @__PURE__ */ React.createElement(
      "textarea",
      {
        value: templateAiAsk,
        onChange: (e) => setTemplateAiAsk(e.target.value),
        rows: 2,
        placeholder: "\u544A\u8BC9 AI \u4F60\u5E0C\u671B\u6A21\u677F\u504F\u5411\u4EC0\u4E48\uFF0C\u4F8B\u5982\uFF1A\u5FEB\u8282\u594F\u77ED\u955C\u5934\u3001\u53E3\u8BED\u53F0\u8BCD\u3001\u66F4\u5F3A\u73AF\u5883\u97F3",
        style: { width: "100%", resize: "vertical", fontSize: "12px", lineHeight: "1.6" }
      }
    ), /* @__PURE__ */ React.createElement("div", { style: { display: "flex", gap: "8px", marginTop: "6px", flexWrap: "wrap" } }, /* @__PURE__ */ React.createElement("button", { className: "btn btn-ghost btn-sm", onClick: askTemplateAssistant, disabled: templateAiLoading }, templateAiLoading ? "\u23F3 \u751F\u6210\u4E2D..." : "\u{1F916} AI\u751F\u6210\u6A21\u677F"), templateAiSuggested && /* @__PURE__ */ React.createElement(
      "button",
      {
        className: "btn btn-ghost btn-sm",
        onClick: () => {
          setTemplateContent(templateAiSuggested);
          setEditingTemplate(true);
          toast("\u5DF2\u81EA\u52A8\u586B\u5145\u5230\u6A21\u677F\u7F16\u8F91\u533A", "success");
        }
      },
      "\u2935\uFE0F \u91C7\u7528\u5E76\u586B\u5145"
    )), templateAiSuggested && /* @__PURE__ */ React.createElement(
      "textarea",
      {
        value: templateAiSuggested,
        readOnly: true,
        rows: 6,
        style: {
          width: "100%",
          resize: "vertical",
          fontSize: "12px",
          lineHeight: "1.6",
          marginTop: "6px",
          background: "var(--paper2)",
          fontFamily: "JetBrains Mono, monospace"
        }
      }
    )), /* @__PURE__ */ React.createElement(
      "textarea",
      {
        value: templateContent,
        onChange: (e) => setTemplateContent(e.target.value),
        readOnly: !editingTemplate,
        style: {
          width: "100%",
          minHeight: "260px",
          fontFamily: "JetBrains Mono, monospace",
          fontSize: "12px",
          border: "1px solid var(--border)",
          borderRadius: "6px",
          padding: "12px",
          background: editingTemplate ? "white" : "var(--paper2)",
          resize: "vertical",
          lineHeight: "1.7"
        }
      }
    )))), /* @__PURE__ */ React.createElement("div", { className: "card" }, /* @__PURE__ */ React.createElement("div", { className: "card-header" }, /* @__PURE__ */ React.createElement("span", { className: "step-num" }, "2"), "\u5168\u5C40\u57FA\u5E95"), /* @__PURE__ */ React.createElement("div", { className: "card-body" }, /* @__PURE__ */ React.createElement("p", { style: { fontSize: "13px", color: "var(--muted)", marginBottom: "12px" } }, "\u6240\u6709\u955C\u5934\u5171\u4EAB\u7684\u73AF\u5883\u57FA\u5E95\uFF08\u65F6\u4EE3\u80CC\u666F\u3001\u6C14\u5019\u3001\u5149\u7EBF\u57FA\u8C03\u3001\u8272\u8C03\u98CE\u683C\uFF09\uFF0C\u653E\u6700\u524D\u9762\u4E00\u6B21\uFF0C\u5404\u955C\u5934\u4E0D\u91CD\u590D\u63CF\u8FF0\u3002"), /* @__PURE__ */ React.createElement("div", { style: { display: "flex", gap: "8px", marginBottom: "10px" } }, /* @__PURE__ */ React.createElement("button", { className: "btn btn-ghost btn-sm", onClick: extractGlobalBase, disabled: extractingBase || !(project == null ? void 0 : project.story) }, extractingBase ? "\u23F3 \u63D0\u53D6\u4E2D..." : "\u{1F916} AI \u81EA\u52A8\u63D0\u53D6"), /* @__PURE__ */ React.createElement("button", { className: "btn btn-ghost btn-sm", onClick: () => setBaseEditing((e) => !e) }, baseEditing ? "\u5B8C\u6210\u7F16\u8F91" : "\u270F\uFE0F \u624B\u52A8\u7F16\u8F91")), extractingBase && /* @__PURE__ */ React.createElement("div", { className: "loading-bar" }), /* @__PURE__ */ React.createElement(
      "textarea",
      {
        value: globalBase,
        onChange: (e) => setGlobalBase(e.target.value),
        readOnly: !baseEditing && !extractingBase,
        placeholder: "\u70B9\u51FB\u300CAI \u81EA\u52A8\u63D0\u53D6\u300D\u6216\u624B\u52A8\u586B\u5199\u5168\u5C40\u57FA\u5E95\u63CF\u8FF0...",
        style: {
          width: "100%",
          minHeight: "80px",
          fontFamily: "Noto Sans SC, sans-serif",
          fontSize: "13px",
          border: "1px solid var(--border)",
          borderRadius: "6px",
          padding: "10px 12px",
          background: baseEditing ? "white" : "var(--paper2)",
          resize: "vertical",
          lineHeight: "1.8"
        }
      }
    ))), /* @__PURE__ */ React.createElement("div", { className: "card" }, /* @__PURE__ */ React.createElement("div", { className: "card-header" }, /* @__PURE__ */ React.createElement("span", { className: "step-num" }, "3"), "\u751F\u6210\u5206\u955C"), /* @__PURE__ */ React.createElement("div", { className: "card-body" }, /* @__PURE__ */ React.createElement("p", { style: { fontSize: "13px", color: "var(--muted)", marginBottom: "12px" } }, "\u6309\u7167\u6240\u9009\u6A21\u677F\u89C4\u5219\uFF0C\u7ED3\u5408\u5168\u5C40\u57FA\u5E95\uFF0C\u4E3A\u6BCF\u4E2A\u5173\u952E\u5267\u60C5\u8282\u70B9\u751F\u6210\u4E2D\u6587\u5BFC\u6F14\u8BED\u8A00\u7684\u89C6\u9891\u63D0\u793A\u8BCD\u3002"), /* @__PURE__ */ React.createElement("div", { className: "model-config-hint", style: { marginBottom: "10px" } }, /* @__PURE__ */ React.createElement("div", { className: "left" }, /* @__PURE__ */ React.createElement("span", null, "\u{1F39E}\uFE0F"), /* @__PURE__ */ React.createElement("span", null, "\u5F53\u524D\u89C6\u9891\u6A21\u578B\uFF1A", activeVideoModelMeta.label, " \xB7 \u8F93\u51FA\u753B\u5E45\uFF1A", activeOutputAspectMeta.label)), /* @__PURE__ */ React.createElement("div", { style: { display: "flex", gap: "8px", flexWrap: "wrap", justifyContent: "flex-end" } }, /* @__PURE__ */ React.createElement(
      "select",
      {
        value: activeVideoModel,
        disabled: savingVideoModel,
        onChange: (e) => saveVideoModel(e.target.value),
        style: {
          minWidth: "220px",
          background: "var(--paper2)",
          border: "1px solid var(--border)",
          color: "var(--ink)",
          borderRadius: "6px",
          padding: "6px 10px",
          fontSize: "12px"
        }
      },
      VIDEO_MODEL_OPTIONS.map((opt) => /* @__PURE__ */ React.createElement("option", { key: opt.value, value: opt.value }, opt.label))
    ), /* @__PURE__ */ React.createElement(
      "select",
      {
        value: activeOutputAspect,
        disabled: savingVideoModel,
        onChange: (e) => saveOutputAspect(e.target.value),
        style: {
          minWidth: "140px",
          background: "var(--paper2)",
          border: "1px solid var(--border)",
          color: "var(--ink)",
          borderRadius: "6px",
          padding: "6px 10px",
          fontSize: "12px"
        }
      },
      OUTPUT_ASPECT_OPTIONS.map((opt) => /* @__PURE__ */ React.createElement("option", { key: opt.value, value: opt.value }, opt.label))
    ), /* @__PURE__ */ React.createElement(
      "select",
      {
        value: videoResolution,
        disabled: savingVideoModel,
        onChange: (e) => saveVideoResolution(e.target.value),
        style: {
          minWidth: "120px",
          background: "var(--paper2)",
          border: "1px solid var(--border)",
          color: "var(--ink)",
          borderRadius: "6px",
          padding: "6px 10px",
          fontSize: "12px"
        }
      },
      /* @__PURE__ */ React.createElement("option", { value: "720P" }, "720P"),
      /* @__PURE__ */ React.createElement("option", { value: "1080P" }, "1080P")
    ))), /* @__PURE__ */ React.createElement("div", { style: { fontSize: "12px", color: "var(--muted)", marginBottom: "10px" } }, activeVideoModelMeta.copyHint, " \u5F53\u524D\u7EDF\u4E00\u5C3A\u5BF8\uFF1A", activeOutputAspectMeta.resolution, "\u3002"), (loading || planStep === "planning" || planStep === "generating") && /* @__PURE__ */ React.createElement("div", { className: "loading-bar" }), /* @__PURE__ */ React.createElement("div", { style: { display: "flex", gap: "8px", flexWrap: "wrap" } }, /* @__PURE__ */ React.createElement("button", { className: "btn btn-primary", onClick: generatePlan, disabled: loading || !(project == null ? void 0 : project.story) }, planStep === "planning" ? "\u23F3 \u89C4\u5212\u4E2D..." : planStep === "generating" ? "\u23F3 \u751F\u6210\u4E2D..." : "\u{1F4CB} \u5148\u751F\u6210\u89C4\u5212"), storyboard && /* @__PURE__ */ React.createElement(
      "button",
      {
        className: "btn btn-ghost",
        onClick: generatePlan,
        disabled: loading || planStep === "planning" || planStep === "generating"
      },
      "\u{1F504} \u91CD\u65B0\u89C4\u5212"
    )), generateProgress && /* @__PURE__ */ React.createElement("div", { style: { fontSize: "12px", color: "#7a5a00", marginTop: "8px" } }, "\u751F\u6210\u8FDB\u5EA6\uFF1A", generateProgress), planTaskId && planStep === "generating" && /* @__PURE__ */ React.createElement("div", { style: { fontSize: "11px", color: "var(--muted)", marginTop: "4px" } }, "\u4EFB\u52A1ID\uFF1A", planTaskId))), planStep === "confirming" && plan && /* @__PURE__ */ React.createElement("div", { className: "card" }, /* @__PURE__ */ React.createElement("div", { className: "card-header" }, /* @__PURE__ */ React.createElement("span", { className: "step-num" }, "3.5"), "\u5206\u955C\u89C4\u5212\u786E\u8BA4"), /* @__PURE__ */ React.createElement("div", { className: "card-body" }, /* @__PURE__ */ React.createElement("div", { style: { marginBottom: "8px", color: "var(--muted)", fontSize: "13px" } }, "\u9884\u8BA1\u603B\u955C\u5934\u6570\uFF1A", plan.total_frames_estimate || (plan.chapters || []).reduce((s, c) => s + (c.frame_count || 0), 0), " \u683C", plan.pacing_note ? ` \xB7 ${plan.pacing_note}` : ""), (plan.chapters || []).map((ch) => /* @__PURE__ */ React.createElement(
      "div",
      {
        key: ch.chapter_index,
        style: {
          display: "flex",
          alignItems: "center",
          gap: "12px",
          padding: "8px 0",
          borderBottom: "1px solid var(--border)"
        }
      },
      /* @__PURE__ */ React.createElement("span", { style: { minWidth: "140px", fontSize: "13px" } }, "\u7B2C", ch.chapter_index, "\u7AE0\u300A", ch.chapter_title, "\u300B"),
      /* @__PURE__ */ React.createElement("span", { style: { fontSize: "12px", color: "var(--muted)", flex: 1 } }, ch.emotion_arc || "\u2014"),
      /* @__PURE__ */ React.createElement("span", { style: { fontSize: "12px", color: "var(--muted)" } }, "\u955C\u5934\u6570\uFF1A"),
      /* @__PURE__ */ React.createElement(
        "input",
        {
          type: "number",
          min: "1",
          max: "12",
          value: ch.frame_count || 1,
          onChange: (e) => updateFrameCount(ch.chapter_index, parseInt(e.target.value || "1", 10)),
          style: {
            width: "58px",
            textAlign: "center",
            border: "1px solid var(--border)",
            borderRadius: "4px",
            padding: "4px",
            background: "white"
          }
        }
      )
    )), /* @__PURE__ */ React.createElement("div", { style: { display: "flex", gap: "8px", marginTop: "16px" } }, /* @__PURE__ */ React.createElement("button", { className: "btn btn-primary", onClick: generateFromPlan, disabled: loading }, "\u2705 \u786E\u8BA4\u89C4\u5212\uFF0C\u5F00\u59CB\u751F\u6210"), /* @__PURE__ */ React.createElement(
      "button",
      {
        className: "btn btn-ghost",
        onClick: generatePlan,
        disabled: loading
      },
      "\u91CD\u65B0\u89C4\u5212"
    ), /* @__PURE__ */ React.createElement(
      "button",
      {
        className: "btn btn-ghost",
        onClick: () => {
          setPlanStep("idle");
          setPlan(null);
          setPlanTaskId("");
          setGenerateProgress("");
        },
        disabled: loading
      },
      "\u53D6\u6D88\u89C4\u5212"
    )))), /* @__PURE__ */ React.createElement("div", { className: "card" }, /* @__PURE__ */ React.createElement("div", { className: "card-header" }, /* @__PURE__ */ React.createElement("span", { className: "step-num" }, "4"), "\u5206\u955C\u7ED3\u679C", storyboard && /* @__PURE__ */ React.createElement("span", { style: { marginLeft: "auto", fontSize: "12px", color: "#aaa", fontWeight: "normal" } }, "\u6A21\u677F\uFF1A", storyboard.template_name || selectedTemplate, " \xB7 \u6A21\u578B\uFF1A", activeVideoModelMeta.label, " \xB7 \u753B\u5E45\uFF1A", activeOutputAspectMeta.label)), /* @__PURE__ */ React.createElement("div", { className: "card-body" }, !storyboard && /* @__PURE__ */ React.createElement("div", { style: {
      padding: "14px",
      border: "1px dashed var(--border)",
      borderRadius: "8px",
      background: "var(--paper2)",
      fontSize: "13px",
      color: "var(--muted)"
    } }, "\u8FD8\u6CA1\u6709\u5206\u955C\u7ED3\u679C\u3002\u70B9\u51FB\u4E0A\u65B9\u300C\u751F\u6210\u5206\u955C\u300D\u540E\uFF0C\u8FD9\u91CC\u4F1A\u5C55\u793A\u6BCF\u683C\u7ED3\u679C\uFF0C\u5E76\u53EF\u76F4\u63A5\u5728\u5361\u7247\u5185\u751F\u6210\u4E0E\u9884\u89C8\u89C6\u9891\u3002"), storyboard && /* @__PURE__ */ React.createElement(React.Fragment, null, /* @__PURE__ */ React.createElement("div", { style: {
      display: "flex",
      alignItems: "center",
      justifyContent: "space-between",
      gap: "8px",
      flexWrap: "wrap",
      marginBottom: "12px"
    } }, /* @__PURE__ */ React.createElement("div", { style: { fontSize: "12px", color: "var(--muted)" } }, "\u5171 ", storyboard.total_frames || 0, " \u683C\uFF0C\u5F53\u524D\u663E\u793A ", filteredFrames.length, " \u683C")), storyboard.global_base && /* @__PURE__ */ React.createElement("div", { style: {
      background: "var(--paper2)",
      borderRadius: "6px",
      padding: "10px 14px",
      marginBottom: "16px",
      borderLeft: "3px solid var(--gold)",
      fontSize: "12px",
      color: "#444",
      lineHeight: "1.8"
    } }, /* @__PURE__ */ React.createElement("div", { style: { fontSize: "10px", color: "var(--muted)", marginBottom: "4px", fontWeight: 600, letterSpacing: "1px" } }, "\u5168\u5C40\u57FA\u5E95"), storyboard.global_base), chapters.length > 1 && /* @__PURE__ */ React.createElement("div", { className: "filter-bar" }, /* @__PURE__ */ React.createElement("span", { style: { fontSize: "12px", color: "var(--muted)" } }, "\u7B5B\u9009\u7AE0\u8282\uFF1A"), /* @__PURE__ */ React.createElement("button", { className: `btn btn-sm ${!filterChapter ? "btn-primary" : "btn-ghost"}`, onClick: () => setFilterChapter("") }, "\u5168\u90E8"), chapters.map((ch) => /* @__PURE__ */ React.createElement(
      "button",
      {
        key: ch,
        className: `btn btn-sm ${filterChapter === ch ? "btn-primary" : "btn-ghost"}`,
        onClick: () => setFilterChapter(ch)
      },
      ch
    ))), filteredFrames.length === 0 && /* @__PURE__ */ React.createElement("div", { style: {
      padding: "14px",
      border: "1px solid #ffd89b",
      borderRadius: "8px",
      background: "#fff6e6",
      fontSize: "13px",
      color: "#7a5a00"
    } }, "\u5206\u955C\u5DF2\u751F\u6210\u4F46\u5F53\u524D\u6CA1\u6709\u53EF\u5C55\u793A\u7684\u5361\u7247\u3002\u53EF\u80FD\u662F\u7B5B\u9009\u6761\u4EF6\u5BFC\u81F4\uFF0C\u5EFA\u8BAE\u70B9\u51FB\u300C\u91CD\u65B0\u751F\u6210\u5168\u90E8\u300D\u518D\u8BD5\u3002"), filteredFrames.length > 0 && /* @__PURE__ */ React.createElement("div", { className: "storyboard-grid" }, filteredFrames.map((frame) => /* @__PURE__ */ React.createElement(
      FrameCard,
      {
        key: frame.id,
        projectId: (project == null ? void 0 : project.id) || "",
        apiKey,
        frame,
        images,
        assets: { ...(project == null ? void 0 : project.assets) || {}, ...assetLibrary || {} },
        imageLocks,
        onRegen: regenFrame,
        regenLoading,
        toast,
        videoModel: activeVideoModel,
        outputAspect: activeOutputAspect,
        frameVideo: frameVideoMap[frame.id] || null,
        onGenerateVideo: generateVideoForFrame,
        onDeleteVideo: deleteVideoRecord,
        generatingVideo: !!videoGenerating[frame.id],
        videoGenEnabled: !!videoApiKey && !!videoApiEndpoint,
        onUpdateFrame: updateFrame,
        onUploadReference: (category, itemId) => uploadAndLockReference(category, itemId, frame.id),
        onLockAssetReference: (category, itemId, assetId) => lockAssetReference(category, itemId, assetId, frame.id),
        referenceUploadState: { ...referenceUploading, ...referenceLocking }
      }
    )))))));
  }
  function TextImportPage({ project, apiKey, toast, onUpdated, onGoStory }) {
    const [uploading, setUploading] = useState(false);
    const handleFileUpload = async (file) => {
      if (!file) return;
      setUploading(true);
      const formData = new FormData();
      formData.append("file", file);
      formData.append("api_key", apiKey);
      try {
        const res = await fetch(`${API}/api/story/upload-script`, {
          method: "POST",
          body: formData
        });
        if (!res.ok) throw new Error(await res.text());
        const data = await res.json();
        toast("\u5267\u672C\u4E0A\u4F20\u6210\u529F", "success");
        if (onUpdated) onUpdated();
      } catch (e) {
        toast("\u4E0A\u4F20\u5931\u8D25: " + e.message, "error");
      } finally {
        setUploading(false);
      }
    };
    const handleDragOver = (e) => {
      e.preventDefault();
      e.stopPropagation();
    };
    const handleDrop = (e) => {
      e.preventDefault();
      e.stopPropagation();
      const files = e.dataTransfer.files;
      if (files.length > 0) {
        handleFileUpload(files[0]);
      }
    };
    const handleFileInput = (e) => {
      const file = e.target.files[0];
      if (file) handleFileUpload(file);
    };
    return /* @__PURE__ */ React.createElement("div", { className: "page" }, /* @__PURE__ */ React.createElement("div", { className: "section-header" }, /* @__PURE__ */ React.createElement("h2", null, "\u{1F4C4} \u6587\u672C\u5BFC\u5165"), /* @__PURE__ */ React.createElement("div", { className: "section-divider" }), /* @__PURE__ */ React.createElement("span", { className: "status-badge status-done" }, "\u652F\u6301 .txt .pdf .docx \u683C\u5F0F")), /* @__PURE__ */ React.createElement("div", { className: "card" }, /* @__PURE__ */ React.createElement("div", { className: "card-header" }, /* @__PURE__ */ React.createElement("span", { className: "step-num" }, "1"), "\u4E0A\u4F20\u5267\u672C\u6587\u4EF6"), /* @__PURE__ */ React.createElement("div", { className: "card-body" }, /* @__PURE__ */ React.createElement(
      "div",
      {
        className: "upload-zone",
        onDragOver: handleDragOver,
        onDrop: handleDrop,
        onClick: () => document.getElementById("file-input").click()
      },
      /* @__PURE__ */ React.createElement("div", { className: "upload-icon" }, "\u{1F4C4}"),
      /* @__PURE__ */ React.createElement("h3", null, "\u62D6\u62FD\u6587\u4EF6\u5230\u6B64\u5904\uFF0C\u6216\u70B9\u51FB\u9009\u62E9"),
      /* @__PURE__ */ React.createElement("p", null, "\u652F\u6301\u6587\u672C\u6587\u4EF6\u3001PDF\u3001Word\u6587\u6863\u3002\u7CFB\u7EDF\u5C06\u81EA\u52A8\u63D0\u53D6\u6587\u672C\u5185\u5BB9\u3002"),
      /* @__PURE__ */ React.createElement(
        "input",
        {
          id: "file-input",
          type: "file",
          accept: ".txt,.pdf,.docx",
          onChange: handleFileInput,
          style: { display: "none" }
        }
      ),
      uploading && /* @__PURE__ */ React.createElement("div", { className: "loading-spinner" }, "\u4E0A\u4F20\u4E2D...")
    ))), (project == null ? void 0 : project.story) && /* @__PURE__ */ React.createElement("div", { className: "card" }, /* @__PURE__ */ React.createElement("div", { className: "card-header" }, /* @__PURE__ */ React.createElement("span", { className: "step-num" }, "2"), "\u5F53\u524D\u5267\u672C\u9884\u89C8"), /* @__PURE__ */ React.createElement("div", { className: "card-body" }, /* @__PURE__ */ React.createElement("div", { className: "story-preview" }, /* @__PURE__ */ React.createElement("h4", null, project.story.title), /* @__PURE__ */ React.createElement("p", null, project.story.summary || project.story.synopsis || ""), /* @__PURE__ */ React.createElement("button", { className: "btn btn-primary", onClick: () => onGoStory && onGoStory() }, "\u8FDB\u5165\u5267\u672C\u9875\u9762\u7F16\u8F91")))));
  }
  function VideoPreviewPage({ project, toast }) {
    var _a;
    const [videos, setVideos] = useState([]);
    const [loading, setLoading] = useState(false);
    const [deleting, setDeleting] = useState({});
    useEffect(() => {
      if (!(project == null ? void 0 : project.id)) return;
      load();
    }, [project == null ? void 0 : project.id]);
    async function load() {
      setLoading(true);
      try {
        const res = await fetch(`${API}/api/videos/${project.id}`);
        const data = await res.json().catch(() => ({}));
        if (!res.ok) throw new Error(data.detail || "\u8BFB\u53D6\u89C6\u9891\u5931\u8D25");
        setVideos(data.videos || []);
      } catch (e) {
        toast(`\u8BFB\u53D6\u89C6\u9891\u5931\u8D25\uFF1A${e.message || e}`, "error");
      }
      setLoading(false);
    }
    async function removeVideo(videoId) {
      if (!(project == null ? void 0 : project.id) || !videoId) return;
      const ok = window.confirm("\u786E\u8BA4\u5220\u9664\u8FD9\u4E2A\u89C6\u9891\u7ED3\u679C\u5417\uFF1F\u5220\u9664\u540E\u4E0D\u53EF\u6062\u590D\u3002");
      if (!ok) return;
      setDeleting((prev) => ({ ...prev, [videoId]: true }));
      try {
        const res = await fetch(`${API}/api/videos/${project.id}/${videoId}`, { method: "DELETE" });
        const data = await res.json().catch(() => ({}));
        if (!res.ok) throw new Error(data.detail || "\u5220\u9664\u5931\u8D25");
        setVideos((prev) => prev.filter((v) => v.id !== videoId));
        toast("\u89C6\u9891\u5DF2\u5220\u9664", "success");
      } catch (e) {
        toast(`\u5220\u9664\u5931\u8D25\uFF1A${e.message || e}`, "error");
      }
      setDeleting((prev) => {
        const next = { ...prev };
        delete next[videoId];
        return next;
      });
    }
    const sequenceMap = useMemo(() => {
      var _a2;
      const map = {};
      const frames = ((_a2 = project == null ? void 0 : project.storyboard) == null ? void 0 : _a2.frames) || [];
      frames.forEach((f, idx) => {
        const key = String((f == null ? void 0 : f.id) || "").trim();
        if (!key) return;
        map[key] = {
          chapter: String((f == null ? void 0 : f.chapter) || ""),
          sequence: Number((f == null ? void 0 : f.sequence) || idx + 1)
        };
      });
      return map;
    }, [(_a = project == null ? void 0 : project.storyboard) == null ? void 0 : _a.frames]);
    const orderedVideos = useMemo(() => {
      return [...videos || []].sort((a, b) => {
        const aMeta = sequenceMap[String((a == null ? void 0 : a.frame_id) || "").trim()] || {};
        const bMeta = sequenceMap[String((b == null ? void 0 : b.frame_id) || "").trim()] || {};
        const aSeq = Number(aMeta.sequence || Number.MAX_SAFE_INTEGER);
        const bSeq = Number(bMeta.sequence || Number.MAX_SAFE_INTEGER);
        if (aSeq !== bSeq) return aSeq - bSeq;
        const aTime = String((a == null ? void 0 : a.created_at) || "");
        const bTime = String((b == null ? void 0 : b.created_at) || "");
        return aTime.localeCompare(bTime);
      });
    }, [videos, sequenceMap]);
    return /* @__PURE__ */ React.createElement("div", null, /* @__PURE__ */ React.createElement("div", { className: "section-header" }, /* @__PURE__ */ React.createElement("h2", null, "\u{1F441}\uFE0F \u89C6\u9891\u9884\u89C8"), /* @__PURE__ */ React.createElement("div", { className: "section-divider" }), /* @__PURE__ */ React.createElement("span", { className: `status-badge ${videos.length ? "status-done" : "status-pending"}` }, videos.length ? `\u2713 ${videos.length} \u6761\u89C6\u9891` : "\u25CB \u6682\u65E0\u89C6\u9891")), /* @__PURE__ */ React.createElement("div", { className: "card" }, /* @__PURE__ */ React.createElement("div", { className: "card-header" }, /* @__PURE__ */ React.createElement("span", { className: "step-num" }, "1"), "\u5168\u90E8\u89C6\u9891\u7ED3\u679C"), /* @__PURE__ */ React.createElement("div", { className: "card-body" }, /* @__PURE__ */ React.createElement("div", { style: { display: "flex", gap: "8px", marginBottom: "10px" } }, /* @__PURE__ */ React.createElement("button", { className: "btn btn-ghost btn-sm", onClick: load, disabled: loading }, loading ? "\u23F3 \u5237\u65B0\u4E2D..." : "\u21BB \u5237\u65B0")), !videos.length && !loading && /* @__PURE__ */ React.createElement("div", { style: { padding: "14px", border: "1px dashed var(--border)", borderRadius: "8px", color: "var(--muted)" } }, "\u8FD8\u6CA1\u6709\u89C6\u9891\u7ED3\u679C\u3002\u8BF7\u5230\u300C\u5206\u955C\u811A\u672C\u300D\u9875\u9762\u5728\u5BF9\u5E94\u5206\u955C\u5361\u7247\u70B9\u51FB\u201C\u751F\u6210\u89C6\u9891\u201D\u3002"), /* @__PURE__ */ React.createElement("div", { style: { display: "grid", gridTemplateColumns: "repeat(auto-fill,minmax(260px,1fr))", gap: "10px" } }, orderedVideos.map((v) => {
      const url = resolveVideoUrl(v);
      const frameMeta = sequenceMap[String((v == null ? void 0 : v.frame_id) || "").trim()] || {};
      return /* @__PURE__ */ React.createElement("div", { key: v.id, style: { border: "1px solid var(--border)", borderRadius: "10px", padding: "8px", background: "var(--paper2)" } }, /* @__PURE__ */ React.createElement("div", { style: { fontSize: "12px", marginBottom: "6px" } }, "frame_id\uFF1A", /* @__PURE__ */ React.createElement("b", null, v.frame_id || "-"), frameMeta.chapter && /* @__PURE__ */ React.createElement("span", { style: { marginLeft: "6px", color: "var(--muted)" } }, "\xB7 ", frameMeta.chapter, " \xB7 #", frameMeta.sequence || "-")), url ? /* @__PURE__ */ React.createElement("video", { src: url, controls: true, preload: "metadata", style: { width: "100%", borderRadius: "6px", background: "#000" } }) : /* @__PURE__ */ React.createElement("div", { style: { height: "140px", display: "grid", placeItems: "center", border: "1px dashed var(--border)", borderRadius: "6px", color: "var(--muted)" } }, "\u89C6\u9891\u5730\u5740\u4E0D\u53EF\u7528"), /* @__PURE__ */ React.createElement("div", { style: { display: "flex", gap: "6px", marginTop: "8px" } }, url && /* @__PURE__ */ React.createElement("a", { className: "btn btn-ghost btn-sm", href: url, target: "_blank", rel: "noreferrer", download: v.filename || "video.mp4" }, "\u2B07\uFE0F \u4E0B\u8F7D"), /* @__PURE__ */ React.createElement(
        "button",
        {
          className: "btn btn-ghost btn-sm",
          onClick: () => removeVideo(v.id),
          disabled: !!deleting[v.id]
        },
        deleting[v.id] ? "\u5220\u9664\u4E2D..." : "\u{1F5D1}\uFE0F \u5220\u9664"
      ), /* @__PURE__ */ React.createElement("span", { style: { fontSize: "11px", color: "var(--muted)", alignSelf: "center" } }, v.status || "")));
    })))));
  }
  function ZoomOverlay({ src, filename, onClose }) {
    return /* @__PURE__ */ React.createElement("div", { className: "img-zoom-overlay", onClick: onClose }, /* @__PURE__ */ React.createElement("img", { src, alt: filename, onClick: (e) => e.stopPropagation() }), /* @__PURE__ */ React.createElement("div", { className: "img-zoom-info" }, filename));
  }
  function CharImgSlot({ charId, charName, view, viewLabel, imgUrl, onUpload, isMain = false, isLocked = false, onLock, outputAspect = "16:9" }) {
    const [zoomed, setZoomed] = useState(false);
    const filename = `${charId}_${charName}_${viewLabel}.png`;
    const fullUrl = imgUrl ? `${API}${imgUrl}` : null;
    const ratio = getAspectRatioStyle(outputAspect);
    function download() {
      if (!fullUrl) return;
      const a = document.createElement("a");
      a.href = fullUrl;
      a.download = filename;
      a.click();
    }
    function copyName() {
      navigator.clipboard.writeText(filename);
    }
    return /* @__PURE__ */ React.createElement(React.Fragment, null, zoomed && fullUrl && /* @__PURE__ */ React.createElement(ZoomOverlay, { src: fullUrl, filename, onClose: () => setZoomed(false) }), /* @__PURE__ */ React.createElement("div", { className: `img-slot ${fullUrl ? "has-img" : ""}`, style: isMain ? { border: "1.5px solid #d4a017", borderRadius: "6px" } : {} }, fullUrl ? /* @__PURE__ */ React.createElement(React.Fragment, null, isLocked && /* @__PURE__ */ React.createElement("div", { className: "img-lock-badge" }, "\u5DF2\u9501\u5B9A\u5F15\u7528"), /* @__PURE__ */ React.createElement(
      "img",
      {
        src: fullUrl,
        alt: viewLabel,
        style: { cursor: "zoom-in", aspectRatio: ratio },
        onClick: () => setZoomed(true)
      }
    ), /* @__PURE__ */ React.createElement("div", { className: "img-slot-label" }, viewLabel, isMain && " \u2605"), /* @__PURE__ */ React.createElement("div", { className: "img-actions" }, /* @__PURE__ */ React.createElement("button", { className: "img-action-btn", onClick: onUpload, title: "\u91CD\u65B0\u4E0A\u4F20" }, "\u2191\u6362"), /* @__PURE__ */ React.createElement("button", { className: "img-action-btn", onClick: download, title: "\u4E0B\u8F7D" }, "\u2193\u5B58"), /* @__PURE__ */ React.createElement("button", { className: "img-action-btn", onClick: onLock, title: "\u9501\u5B9A\u4E3A\u5206\u955C\u5F15\u7528\u56FE" }, isLocked ? "\u{1F512}\u5DF2\u9501" : "\u{1F512}\u9501\u5B9A"), /* @__PURE__ */ React.createElement("button", { className: "img-action-btn", onClick: copyName, title: "\u590D\u5236\u6587\u4EF6\u540D" }, "\u{1F4CB}\u540D"))) : /* @__PURE__ */ React.createElement("div", { className: "img-slot-empty", onClick: onUpload }, /* @__PURE__ */ React.createElement("span", null, "\uFF0B"), /* @__PURE__ */ React.createElement("small", null, viewLabel), /* @__PURE__ */ React.createElement("small", null, "\u70B9\u51FB\u4E0A\u4F20"))));
  }
  function SceneImgSlot({ sceneId, sceneName, imgUrl, onUpload, isLocked = false, onLock, outputAspect = "16:9" }) {
    const [zoomed, setZoomed] = useState(false);
    const filename = `${sceneId}_${sceneName}_\u573A\u666F.png`;
    const fullUrl = imgUrl ? `${API}${imgUrl}` : null;
    const ratio = getAspectRatioStyle(outputAspect);
    function download() {
      if (!fullUrl) return;
      const a = document.createElement("a");
      a.href = fullUrl;
      a.download = filename;
      a.click();
    }
    function copyName() {
      navigator.clipboard.writeText(filename);
    }
    return /* @__PURE__ */ React.createElement(React.Fragment, null, zoomed && fullUrl && /* @__PURE__ */ React.createElement(ZoomOverlay, { src: fullUrl, filename, onClose: () => setZoomed(false) }), /* @__PURE__ */ React.createElement("div", { className: `scene-img-slot ${fullUrl ? "has-img" : ""}` }, fullUrl ? /* @__PURE__ */ React.createElement(React.Fragment, null, isLocked && /* @__PURE__ */ React.createElement("div", { className: "img-lock-badge" }, "\u5DF2\u9501\u5B9A\u5F15\u7528"), /* @__PURE__ */ React.createElement(
      "img",
      {
        src: fullUrl,
        alt: sceneName,
        style: { cursor: "zoom-in", width: "100%", aspectRatio: ratio },
        onClick: () => setZoomed(true)
      }
    ), /* @__PURE__ */ React.createElement("div", { className: "img-actions", style: { width: "100%" } }, /* @__PURE__ */ React.createElement("button", { className: "img-action-btn", onClick: onUpload }, "\u2191 \u6362\u56FE"), /* @__PURE__ */ React.createElement("button", { className: "img-action-btn", onClick: download }, "\u2193 \u4E0B\u8F7D"), /* @__PURE__ */ React.createElement("button", { className: "img-action-btn", onClick: onLock }, isLocked ? "\u{1F512}\u5DF2\u9501" : "\u{1F512}\u9501\u5B9A"), /* @__PURE__ */ React.createElement("button", { className: "img-action-btn", onClick: copyName }, "\u{1F4CB} \u590D\u5236\u540D"))) : /* @__PURE__ */ React.createElement("div", { className: "img-slot-empty", onClick: onUpload, style: { padding: "16px" } }, /* @__PURE__ */ React.createElement("span", null, "\uFF0B"), /* @__PURE__ */ React.createElement("small", null, "\u70B9\u51FB\u4E0A\u4F20\u573A\u666F\u56FE\u7247"))));
  }
  function StoryPage({ project, apiKey, toast, onUpdated }) {
    var _a;
    const [form, setForm] = useState({ genre: "\u7384\u5E7B", theme: "", outline: "", chapters: 3 });
    const [genLoading, setGenLoading] = useState(false);
    const [continueLoading, setContinueLoading] = useState(false);
    const [continueCount, setContinueCount] = useState(2);
    const [story, setStory] = useState((project == null ? void 0 : project.story) || null);
    const [streamingChapter, setStreamingChapter] = useState(null);
    const [streamBuffer, setStreamBuffer] = useState("");
    const [selectedChapter, setSelectedChapter] = useState(0);
    const [regenLoading, setRegenLoading] = useState({});
    const [regenInstModal, setRegenInstModal] = useState(null);
    const [regenInst, setRegenInst] = useState("");
    const [storyType, setStoryType] = useState(((_a = project == null ? void 0 : project.story) == null ? void 0 : _a.story_type) || null);
    const [detectLoading, setDetectLoading] = useState(false);
    const [adaptLoading, setAdaptLoading] = useState({});
    const [adaptAllLoading, setAdaptAllLoading] = useState(false);
    const [adaptProgress, setAdaptProgress] = useState("");
    const adaptAllUnsubRef = useRef(null);
    const { startStoryStream, cancelStoryStream } = useStoryStream({
      onChapterStart: (index) => {
        setStreamingChapter(index);
        setStreamBuffer("");
      },
      onChunk: (text) => {
        setStreamBuffer((prev) => prev + text);
      },
      onChapterDone: (chapter) => {
        setStory((prev) => {
          const next = prev ? { ...prev } : { title: "\u751F\u6210\u4E2D", chapters: [] };
          const chapters2 = [...next.chapters || []];
          const idx = chapters2.findIndex((c) => c.index === chapter.index);
          if (idx >= 0) chapters2[idx] = chapter;
          else chapters2.push(chapter);
          next.chapters = chapters2.sort((a, b) => (a.index || 0) - (b.index || 0));
          return next;
        });
        setStreamBuffer("");
        setStreamingChapter(null);
      },
      onDone: (storyData) => {
        setStory(storyData);
        setStoryType((storyData == null ? void 0 : storyData.story_type) || null);
        setSelectedChapter(0);
        setGenLoading(false);
        setStreamingChapter(null);
        setStreamBuffer("");
        toast("\u5267\u672C\u751F\u6210\u5B8C\u6210\uFF01", "success");
        onUpdated && onUpdated();
      },
      onError: (msg) => {
        setGenLoading(false);
        setStreamingChapter(null);
        toast("\u751F\u6210\u5931\u8D25\uFF1A" + msg, "error");
      }
    });
    const { subscribeTask } = useTaskProgress();
    useEffect(() => {
      var _a2, _b;
      setStory((project == null ? void 0 : project.story) || null);
      setStoryType(((_a2 = project == null ? void 0 : project.story) == null ? void 0 : _a2.story_type) || null);
      setSelectedChapter(0);
      setStreamingChapter(null);
      setStreamBuffer("");
      setRegenLoading({});
      setAdaptLoading({});
      setAdaptProgress("");
      setContinueCount(2);
      if ((_b = project == null ? void 0 : project.story) == null ? void 0 : _b.genre) {
        setForm((prev) => ({ ...prev, genre: project.story.genre }));
      } else {
        setForm((prev) => ({ ...prev, genre: "\u7384\u5E7B" }));
      }
    }, [project == null ? void 0 : project.id, project == null ? void 0 : project.story]);
    useEffect(() => {
      return () => {
        cancelStoryStream();
        if (adaptAllUnsubRef.current) adaptAllUnsubRef.current();
        adaptAllUnsubRef.current = null;
      };
    }, []);
    const GENRES = ["\u7384\u5E7B", "\u90FD\u5E02", "\u79D1\u5E7B", "\u53E4\u98CE", "\u60AC\u7591", "\u70ED\u8840", "\u604B\u7231", "\u672B\u4E16"];
    async function generate() {
      if (!apiKey) return toast("\u8BF7\u5148\u586B\u5199 API Key", "error");
      if (!(project == null ? void 0 : project.id)) return toast("\u8BF7\u5148\u521B\u5EFA/\u9009\u62E9\u9879\u76EE", "error");
      if (!form.theme || !form.outline) return toast("\u8BF7\u586B\u5199\u4E3B\u9898\u548C\u5927\u7EB2", "error");
      setGenLoading(true);
      setStory((prev) => prev ? { ...prev, chapters: [] } : { title: "\u751F\u6210\u4E2D", chapters: [] });
      setStoryType(null);
      setSelectedChapter(0);
      setStreamingChapter(null);
      setStreamBuffer("");
      startStoryStream({ ...form, project_id: project.id, api_key: apiKey });
    }
    async function continueStory() {
      if (!apiKey) return toast("\u8BF7\u5148\u586B\u5199 API Key", "error");
      if (!(project == null ? void 0 : project.id)) return toast("\u8BF7\u5148\u521B\u5EFA/\u9009\u62E9\u9879\u76EE", "error");
      if (!story || !Array.isArray(story.chapters) || story.chapters.length === 0) {
        return toast("\u8BF7\u5148\u751F\u6210\u521D\u59CB\u7AE0\u8282\uFF0C\u518D\u7EE7\u7EED\u521B\u4F5C", "error");
      }
      const count = Math.max(1, Math.min(10, Number(continueCount) || 1));
      setContinueLoading(true);
      try {
        const res = await fetch(`${API}/api/story/continue`, {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            project_id: project.id,
            count,
            api_key: apiKey
          })
        });
        const data = await res.json().catch(() => ({}));
        if (!res.ok) throw new Error(data.detail || "\u7EED\u5199\u5931\u8D25");
        setStory((prev) => ({
          ...prev || {},
          ...data,
          genre: ((prev == null ? void 0 : prev.genre) || (story == null ? void 0 : story.genre) || form.genre || "").trim()
        }));
        setSelectedChapter(Math.max(0, (data.all_chapters || []).length - count));
        toast(`\u5DF2\u7EED\u5199 ${count} \u7AE0`, "success");
        onUpdated && onUpdated();
      } catch (e) {
        toast(`\u7EED\u5199\u5931\u8D25\uFF1A${e.message || e}`, "error");
      }
      setContinueLoading(false);
    }
    async function regenChapter(chapterIndex, instruction = "") {
      setRegenLoading((r) => ({ ...r, [chapterIndex]: true }));
      try {
        const res = await fetch(`${API}/api/story/regen-chapter`, {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            project_id: project.id,
            chapter_index: chapterIndex,
            instruction,
            api_key: apiKey
          })
        });
        if (!res.ok) throw new Error(await res.text());
        const newCh = await res.json();
        setStory((prev) => {
          const next = JSON.parse(JSON.stringify(prev));
          const idx = next.chapters.findIndex((c) => c.index === chapterIndex);
          if (idx >= 0) next.chapters[idx] = newCh;
          return next;
        });
        toast("\u7AE0\u8282\u5DF2\u91CD\u65B0\u751F\u6210", "success");
        onUpdated && onUpdated();
      } catch (e) {
        toast("\u91CD\u65B0\u751F\u6210\u5931\u8D25\uFF1A" + e.message, "error");
      }
      setRegenLoading((r) => ({ ...r, [chapterIndex]: false }));
      setRegenInstModal(null);
      setRegenInst("");
    }
    async function detectType() {
      if (!apiKey) return toast("\u8BF7\u5148\u586B\u5199 API Key", "error");
      setDetectLoading(true);
      try {
        const res = await fetch(`${API}/api/story/detect-type`, {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ project_id: project.id, api_key: apiKey })
        });
        const data = await res.json();
        setStoryType(data.story_type);
        toast(`\u68C0\u6D4B\u7ED3\u679C\uFF1A${data.story_type}`, "success");
        onUpdated && onUpdated();
      } catch (e) {
        toast("\u68C0\u6D4B\u5931\u8D25", "error");
      }
      setDetectLoading(false);
    }
    async function adaptChapter(chapterIndex) {
      if (!apiKey) return toast("\u8BF7\u5148\u586B\u5199 API Key", "error");
      setAdaptLoading((a) => ({ ...a, [chapterIndex]: true }));
      toast("\u5DF2\u5F00\u59CB\u63D0\u70BC\uFF0C\u53EF\u5207\u6362\u7AE0\u8282\u7EE7\u7EED\u64CD\u4F5C", "info");
      try {
        const res = await fetch(`${API}/api/story/adapt-chapter`, {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ project_id: project.id, chapter_index: chapterIndex, api_key: apiKey })
        });
        if (!res.ok) throw new Error(await res.text());
        const data = await res.json();
        setStory((prev) => {
          const next = JSON.parse(JSON.stringify(prev));
          const ch = next.chapters.find((c) => c.index === chapterIndex);
          if (ch) {
            ch.adapted_script = data.adapted_script;
            ch.is_adapted = true;
          }
          return next;
        });
        toast("\u5267\u672C\u5316\u5B8C\u6210", "success");
        onUpdated && onUpdated();
      } catch (e) {
        toast("\u63D0\u70BC\u5931\u8D25\uFF1A" + e.message, "error");
      }
      setAdaptLoading((a) => ({ ...a, [chapterIndex]: false }));
    }
    async function adaptAll() {
      if (!apiKey) return toast("\u8BF7\u5148\u586B\u5199 API Key", "error");
      setAdaptAllLoading(true);
      setAdaptProgress("");
      try {
        const res = await fetch(`${API}/api/story/adapt-all-chapters`, {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ project_id: project.id, api_key: apiKey })
        });
        const data = await res.json().catch(() => ({}));
        if (!res.ok) throw new Error(data.detail || "\u6279\u91CF\u63D0\u70BC\u63D0\u4EA4\u5931\u8D25");
        const taskId = data.task_id;
        if (!taskId) throw new Error("\u540E\u7AEF\u672A\u8FD4\u56DE task_id");
        toast(`\u5DF2\u5F00\u59CB\u6279\u91CF\u63D0\u70BC\uFF08\u5171 ${data.total || "?"} \u7AE0\uFF09\uFF0C\u8FDB\u5EA6\u5B9E\u65F6\u66F4\u65B0`, "info");
        if (adaptAllUnsubRef.current) adaptAllUnsubRef.current();
        adaptAllUnsubRef.current = subscribeTask(taskId, {
          onProgress: (p) => {
            const now = `${p.progress || 0}/${p.total || data.total || 0}`;
            const msg = p.message || "\u5904\u7406\u4E2D...";
            setAdaptProgress(`${now} - ${msg}`);
            if (String(msg).includes("\u7AE0\u5B8C\u6210")) onUpdated && onUpdated();
          },
          onDone: () => {
            setAdaptAllLoading(false);
            setAdaptProgress("");
            toast("\u5168\u90E8\u7AE0\u8282\u5267\u672C\u5316\u5B8C\u6210", "success");
            onUpdated && onUpdated();
            adaptAllUnsubRef.current = null;
          },
          onFailed: (p) => {
            setAdaptAllLoading(false);
            setAdaptProgress("");
            toast("\u6279\u91CF\u63D0\u70BC\u5931\u8D25\uFF1A" + ((p == null ? void 0 : p.error) || "\u672A\u77E5\u9519\u8BEF"), "error");
            adaptAllUnsubRef.current = null;
          }
        });
      } catch (e) {
        setAdaptAllLoading(false);
        setAdaptProgress("");
        toast("\u6279\u91CF\u63D0\u70BC\u5931\u8D25\uFF1A" + e.message, "error");
      }
    }
    const chapters = (story == null ? void 0 : story.chapters) || [];
    const currentCh = chapters[selectedChapter] || null;
    const adaptedCount = chapters.filter((c) => c.is_adapted).length;
    const scriptText = (currentCh == null ? void 0 : currentCh.adapted_script) ? extractScriptOnly(currentCh.adapted_script) : "";
    const lockedGenre = String((story == null ? void 0 : story.genre) || "").trim();
    const isGenreLocked = !!lockedGenre;
    return /* @__PURE__ */ React.createElement("div", null, /* @__PURE__ */ React.createElement("div", { className: "section-header" }, /* @__PURE__ */ React.createElement("h2", null, "\u{1F4D6} \u5267\u672C\u521B\u4F5C"), /* @__PURE__ */ React.createElement("div", { className: "section-divider" }), story && /* @__PURE__ */ React.createElement("span", { className: "status-badge status-done" }, "\u2713 ", chapters.length, "\u7AE0"), adaptedCount > 0 && /* @__PURE__ */ React.createElement("span", { className: "status-badge status-done", style: { background: "#d4edda", color: "#155724" } }, "\u{1F4CB} ", adaptedCount, "\u7AE0\u5DF2\u5267\u672C\u5316")), /* @__PURE__ */ React.createElement("div", { className: "card" }, /* @__PURE__ */ React.createElement("div", { className: "card-header" }, /* @__PURE__ */ React.createElement("span", { className: "step-num" }, "1"), "\u521B\u4F5C\u53C2\u6570"), /* @__PURE__ */ React.createElement("div", { className: "card-body" }, /* @__PURE__ */ React.createElement("div", { className: "form-row" }, /* @__PURE__ */ React.createElement("div", { className: "form-group", style: { flexBasis: "120px", flexGrow: 0 } }, /* @__PURE__ */ React.createElement("label", null, "\u9898\u6750\u65B9\u5411"), /* @__PURE__ */ React.createElement(
      "select",
      {
        value: isGenreLocked ? lockedGenre : form.genre,
        onChange: (e) => setForm({ ...form, genre: e.target.value }),
        disabled: isGenreLocked
      },
      GENRES.map((g) => /* @__PURE__ */ React.createElement("option", { key: g }, g))
    ), isGenreLocked && /* @__PURE__ */ React.createElement("div", { style: { fontSize: "11px", color: "var(--muted)", marginTop: "4px" } }, "\u5DF2\u9501\u5B9A\u4E3A\u300C", lockedGenre, "\u300D\uFF0C\u7EED\u5199\u9636\u6BB5\u4E0D\u53EF\u66F4\u6539")), /* @__PURE__ */ React.createElement("div", { className: "form-group", style: { flexBasis: "80px", flexGrow: 0 } }, /* @__PURE__ */ React.createElement("label", null, "\u7AE0\u8282\u6570"), /* @__PURE__ */ React.createElement(
      "input",
      {
        type: "number",
        min: "1",
        max: "10",
        value: form.chapters,
        onChange: (e) => setForm({ ...form, chapters: parseInt(e.target.value) })
      }
    )), /* @__PURE__ */ React.createElement("div", { className: "form-group" }, /* @__PURE__ */ React.createElement("label", null, "\u4E3B\u9898\u65B9\u5411"), /* @__PURE__ */ React.createElement(
      "input",
      {
        value: form.theme,
        placeholder: "\u5982\uFF1A\u5C11\u5E74\u9006\u5929\u6539\u547D\uFF0C\u4ECE\u5E9F\u6750\u5230\u5F3A\u8005",
        onChange: (e) => setForm({ ...form, theme: e.target.value })
      }
    ))), /* @__PURE__ */ React.createElement("div", { className: "form-group" }, /* @__PURE__ */ React.createElement("label", null, "\u5927\u7EB2\u5173\u952E\u8BCD"), /* @__PURE__ */ React.createElement(
      "textarea",
      {
        value: form.outline,
        rows: 3,
        placeholder: "\u5982\uFF1A\u4E3B\u89D2\u88AB\u5BB6\u65CF\u9A71\u9010\u3001\u5076\u83B7\u4E0A\u53E4\u4F20\u627F\u3001\u8E0F\u4E0A\u4FEE\u70BC\u4E4B\u8DEF...",
        onChange: (e) => setForm({ ...form, outline: e.target.value })
      }
    )), genLoading && /* @__PURE__ */ React.createElement("div", { className: "loading-bar" }), /* @__PURE__ */ React.createElement("div", { style: { display: "flex", gap: "8px" } }, /* @__PURE__ */ React.createElement("button", { className: "btn btn-primary", onClick: generate, disabled: genLoading }, genLoading ? "\u23F3 \u751F\u6210\u4E2D..." : "\u2728 \u751F\u6210\u5267\u672C"), story && /* @__PURE__ */ React.createElement("button", { className: "btn btn-ghost", onClick: generate, disabled: genLoading }, "\u{1F504} \u91CD\u65B0\u751F\u6210"), story && /* @__PURE__ */ React.createElement(React.Fragment, null, /* @__PURE__ */ React.createElement(
      "input",
      {
        type: "number",
        min: "1",
        max: "10",
        value: continueCount,
        onChange: (e) => setContinueCount(e.target.value),
        style: { width: "90px" }
      }
    ), /* @__PURE__ */ React.createElement("button", { className: "btn btn-ghost", onClick: continueStory, disabled: continueLoading || genLoading }, continueLoading ? "\u23F3 \u7EED\u5199\u4E2D..." : "\u2795 \u7EE7\u7EED\u521B\u4F5C"))))), story && /* @__PURE__ */ React.createElement("div", { className: "card" }, /* @__PURE__ */ React.createElement("div", { className: "card-header" }, /* @__PURE__ */ React.createElement("span", { className: "step-num" }, "2"), "\u63D0\u70BC\u4E3A\u5F71\u89C6\u5267\u672C", storyType && /* @__PURE__ */ React.createElement("span", { style: {
      marginLeft: "8px",
      fontSize: "11px",
      padding: "2px 8px",
      borderRadius: "10px",
      fontWeight: 600,
      background: storyType === "\u5267\u672C" ? "#d4edda" : "#fff3cd",
      color: storyType === "\u5267\u672C" ? "#155724" : "#856404"
    } }, storyType)), /* @__PURE__ */ React.createElement("div", { className: "card-body" }, !storyType ? /* @__PURE__ */ React.createElement("div", { className: "adapt-banner" }, /* @__PURE__ */ React.createElement("span", { style: { fontSize: "20px" } }, "\u{1F50D}"), /* @__PURE__ */ React.createElement("div", { style: { flex: 1 } }, /* @__PURE__ */ React.createElement("div", { style: { fontWeight: 600, marginBottom: "2px" } }, "\u5148\u68C0\u6D4B\u6587\u672C\u7C7B\u578B"), /* @__PURE__ */ React.createElement("div", null, "AI \u5224\u65AD\u5F53\u524D\u5185\u5BB9\u662F\u5C0F\u8BF4\u8FD8\u662F\u5DF2\u6709\u5267\u672C\u683C\u5F0F")), /* @__PURE__ */ React.createElement("button", { className: "btn btn-primary btn-sm", onClick: detectType, disabled: detectLoading }, detectLoading ? "\u23F3 \u68C0\u6D4B\u4E2D..." : "\u{1F50D} \u68C0\u6D4B\u7C7B\u578B")) : storyType === "\u5267\u672C" ? /* @__PURE__ */ React.createElement("div", { style: {
      background: "#d4edda",
      borderRadius: "6px",
      padding: "10px 14px",
      fontSize: "13px",
      color: "#155724"
    } }, "\u2713 \u5F53\u524D\u5185\u5BB9\u5DF2\u662F\u5267\u672C\u683C\u5F0F\uFF0C\u53EF\u76F4\u63A5\u8FDB\u5165\u7D20\u6750\u5DE5\u4F5C\u53F0") : /* @__PURE__ */ React.createElement(React.Fragment, null, /* @__PURE__ */ React.createElement("div", { className: "adapt-banner" }, /* @__PURE__ */ React.createElement("span", { style: { fontSize: "20px" } }, "\u{1F4CB}"), /* @__PURE__ */ React.createElement("div", { style: { flex: 1 } }, /* @__PURE__ */ React.createElement("div", { style: { fontWeight: 600, marginBottom: "2px" } }, "\u68C0\u6D4B\u4E3A\u5C0F\u8BF4\u683C\u5F0F"), /* @__PURE__ */ React.createElement("div", null, "\u53EF\u9010\u7AE0\u6216\u6279\u91CF\u63D0\u70BC\u4E3A\u5F71\u89C6\u5267\u672C\uFF0C\u63D0\u70BC\u540E\u5C06\u5728\u540C\u5C4F\u5DE6\u53F3\u5BF9\u7167\u5C55\u793A\u300C\u539F\u6587 + \u5267\u672C\u300D")), /* @__PURE__ */ React.createElement(
      "button",
      {
        className: "btn btn-primary btn-sm",
        onClick: adaptAll,
        disabled: adaptAllLoading
      },
      adaptAllLoading ? "\u23F3 \u63D0\u70BC\u4E2D..." : "\u26A1 \u5168\u90E8\u63D0\u70BC"
    )), /* @__PURE__ */ React.createElement("div", { style: { fontSize: "12px", color: "var(--muted)" } }, "\u5DF2\u63D0\u70BC ", adaptedCount, " / ", chapters.length, " \u7AE0"), adaptProgress && /* @__PURE__ */ React.createElement("div", { style: { fontSize: "12px", color: "#7a5a00", marginTop: "4px" } }, "\u8FDB\u5EA6\uFF1A", adaptProgress)))), story && /* @__PURE__ */ React.createElement("div", { className: "card", style: { overflow: "hidden" } }, /* @__PURE__ */ React.createElement("div", { className: "card-header" }, /* @__PURE__ */ React.createElement("span", { className: "step-num" }, storyType ? "3" : "2"), "\u300A", story.title, "\u300B"), /* @__PURE__ */ React.createElement("div", { className: "story-lr" }, /* @__PURE__ */ React.createElement("div", { className: "story-toc" }, /* @__PURE__ */ React.createElement("div", { className: "story-toc-header" }, "\u7AE0\u8282\u76EE\u5F55"), chapters.map((ch, i) => /* @__PURE__ */ React.createElement(
      "button",
      {
        key: ch.index,
        className: `toc-item ${selectedChapter === i ? "active" : ""}`,
        onClick: () => setSelectedChapter(i)
      },
      /* @__PURE__ */ React.createElement("span", { className: "toc-num" }, "Ch.", ch.index),
      /* @__PURE__ */ React.createElement("span", { style: { flex: 1, overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" } }, ch.title),
      /* @__PURE__ */ React.createElement(
        "span",
        {
          className: `toc-dot ${adaptLoading[ch.index] ? "loading" : ch.is_adapted ? "adapted" : "not-adapted"}`,
          title: adaptLoading[ch.index] ? "\u63D0\u70BC\u4E2D" : ch.is_adapted ? "\u5DF2\u63D0\u70BC\u4E3A\u5267\u672C" : "\u672A\u63D0\u70BC"
        }
      )
    )), streamingChapter !== null && /* @__PURE__ */ React.createElement("div", { style: {
      margin: "8px",
      padding: "8px",
      border: "2px solid var(--gold)",
      borderRadius: "8px",
      background: "#fff9ef"
    } }, /* @__PURE__ */ React.createElement("div", { style: { display: "flex", alignItems: "center", gap: "8px", marginBottom: "6px" } }, /* @__PURE__ */ React.createElement("span", { className: "toc-num" }, "Ch.", streamingChapter), /* @__PURE__ */ React.createElement("span", { style: { fontSize: "12px", color: "#7a5a00" } }, "\u6B63\u5728\u751F\u6210..."), /* @__PURE__ */ React.createElement("span", { className: "toc-dot loading" })), /* @__PURE__ */ React.createElement("div", { style: {
      fontSize: "12px",
      color: "var(--muted)",
      whiteSpace: "pre-wrap",
      lineHeight: "1.7",
      maxHeight: "160px",
      overflow: "auto"
    } }, streamBuffer, /* @__PURE__ */ React.createElement("span", null, "\u258B")))), currentCh ? /* @__PURE__ */ React.createElement("div", { className: "story-chapter-view" }, /* @__PURE__ */ React.createElement("div", { className: "chapter-view-header" }, /* @__PURE__ */ React.createElement("h3", null, "\u7B2C", currentCh.index, "\u7AE0 ", currentCh.title), storyType === "\u5C0F\u8BF4" && !currentCh.is_adapted && /* @__PURE__ */ React.createElement(
      "button",
      {
        className: "btn btn-sm",
        onClick: () => adaptChapter(currentCh.index),
        disabled: adaptLoading[currentCh.index],
        style: { background: "#27ae60", color: "white", border: "none" }
      },
      adaptLoading[currentCh.index] ? "\u23F3" : "\u{1F4CB}",
      " \u63D0\u70BC\u5267\u672C"
    ), (adaptLoading[currentCh.index] || adaptAllLoading) && /* @__PURE__ */ React.createElement("div", { className: "chapter-hint" }, "\u63D0\u70BC\u4EFB\u52A1\u8FDB\u884C\u4E2D\uFF0C\u4F60\u53EF\u4EE5\u5207\u6362\u7AE0\u8282\u6216\u5207\u6362\u9875\u9762\u7EE7\u7EED\u64CD\u4F5C\uFF0C\u7ED3\u679C\u4F1A\u81EA\u52A8\u4FDD\u5B58\u3002")), /* @__PURE__ */ React.createElement("div", { className: "chapter-view-body" }, currentCh.is_adapted && scriptText ? /* @__PURE__ */ React.createElement("div", { className: "chapter-compare-grid" }, /* @__PURE__ */ React.createElement("div", { className: "content-panel" }, /* @__PURE__ */ React.createElement("div", { className: "content-section-label" }, "\u539F\u6587\uFF08\u5C0F\u8BF4\uFF09"), /* @__PURE__ */ React.createElement("div", { className: "content-original is-muted" }, currentCh.original_content || currentCh.content)), /* @__PURE__ */ React.createElement("div", { className: "content-panel" }, /* @__PURE__ */ React.createElement("div", { className: "content-section-label" }, "\u5F71\u89C6\u5267\u672C"), /* @__PURE__ */ React.createElement("div", { className: "content-script" }, scriptText))) : /* @__PURE__ */ React.createElement("div", { className: "content-section" }, /* @__PURE__ */ React.createElement("div", { className: "content-section-label" }, "\u5185\u5BB9"), /* @__PURE__ */ React.createElement("div", { className: "content-original" }, currentCh.original_content || currentCh.content))), /* @__PURE__ */ React.createElement("div", { className: "adapt-btn-bar" }, /* @__PURE__ */ React.createElement(
      "button",
      {
        className: "btn btn-ghost btn-sm",
        disabled: regenLoading[currentCh.index],
        onClick: () => regenChapter(currentCh.index)
      },
      regenLoading[currentCh.index] ? "\u23F3" : "\u{1F504}",
      " \u91CD\u65B0\u751F\u6210"
    ), /* @__PURE__ */ React.createElement(
      "button",
      {
        className: "btn btn-ghost btn-sm",
        disabled: regenLoading[currentCh.index],
        onClick: () => {
          setRegenInstModal(currentCh.index);
          setRegenInst("");
        }
      },
      "\u270F\uFE0F \u5E26\u6307\u4EE4\u91CD\u65B0\u751F\u6210"
    ), currentCh.is_adapted && /* @__PURE__ */ React.createElement(
      "button",
      {
        className: "btn btn-sm",
        disabled: adaptLoading[currentCh.index],
        onClick: () => adaptChapter(currentCh.index),
        style: { background: "#27ae60", color: "white", border: "none" }
      },
      adaptLoading[currentCh.index] ? "\u23F3" : "\u{1F504}",
      " \u91CD\u65B0\u63D0\u70BC\u5267\u672C"
    ))) : /* @__PURE__ */ React.createElement("div", { style: {
      display: "flex",
      alignItems: "center",
      justifyContent: "center",
      color: "var(--muted)",
      fontSize: "13px",
      flex: 1
    } }, "\u2190 \u70B9\u51FB\u5DE6\u4FA7\u7AE0\u8282\u67E5\u770B\u5185\u5BB9"))), regenInstModal !== null && /* @__PURE__ */ React.createElement("div", { className: "modal-overlay", onClick: () => setRegenInstModal(null) }, /* @__PURE__ */ React.createElement("div", { className: "modal", onClick: (e) => e.stopPropagation() }, /* @__PURE__ */ React.createElement("div", { className: "modal-head" }, "\u270F\uFE0F \u5E26\u6307\u4EE4\u91CD\u65B0\u751F\u6210"), /* @__PURE__ */ React.createElement("div", { className: "modal-body" }, /* @__PURE__ */ React.createElement("div", { className: "form-group" }, /* @__PURE__ */ React.createElement("label", null, "\u4FEE\u6539\u65B9\u5411"), /* @__PURE__ */ React.createElement(
      "textarea",
      {
        value: regenInst,
        onChange: (e) => setRegenInst(e.target.value),
        rows: 3,
        placeholder: "\u5982\uFF1A\u7ED3\u5C3E\u6539\u5F97\u66F4\u6709\u60AC\u5FF5\u3001\u589E\u52A0\u4E3B\u89D2\u4E0E\u5E08\u5144\u7684\u5BF9\u8BDD\u51B2\u7A81...",
        autoFocus: true
      }
    ))), /* @__PURE__ */ React.createElement("div", { className: "modal-foot" }, /* @__PURE__ */ React.createElement("button", { className: "btn btn-ghost", onClick: () => setRegenInstModal(null) }, "\u53D6\u6D88"), /* @__PURE__ */ React.createElement(
      "button",
      {
        className: "btn btn-primary",
        onClick: () => regenChapter(regenInstModal, regenInst),
        disabled: !regenInst.trim()
      },
      "\u5F00\u59CB\u751F\u6210"
    )))));
  }
  function assetsParseChapterIndex(value) {
    const raw = String(value || "");
    const match = raw.match(/第\s*(\d+)\s*章/);
    if (match) return Number(match[1] || 0) || Number.MAX_SAFE_INTEGER;
    const num = raw.match(/\d+/);
    if (num) return Number(num[0] || 0) || Number.MAX_SAFE_INTEGER;
    return Number.MAX_SAFE_INTEGER;
  }
  function assetsGetFrameText(frame) {
    const promptObj = frame == null ? void 0 : frame.video_prompt;
    const fullPrompt = typeof promptObj === "string" ? promptObj : String((promptObj == null ? void 0 : promptObj.full_prompt) || "");
    return `${String((frame == null ? void 0 : frame.scene_description) || "")} ${fullPrompt}`.replace(/\s+/g, " ").trim();
  }
  function assetsInferCharacterLookHint(frame) {
    const text = assetsGetFrameText(frame);
    if (!text) return "\u57FA\u7840\u5F62\u8C61";
    const hints = [];
    const seen = /* @__PURE__ */ new Set();
    const add = (value) => {
      const t = String(value || "").trim();
      if (!t || seen.has(t)) return;
      seen.add(t);
      hints.push(t);
    };
    const wearMatch = text.match(/穿着([^，。；,.]{1,16})/);
    if (wearMatch == null ? void 0 : wearMatch[1]) add(wearMatch[1]);
    const wearAlt = text.match(/身穿([^，。；,.]{1,16})/);
    if (wearAlt == null ? void 0 : wearAlt[1]) add(wearAlt[1]);
    const wearSwap = text.match(/换上([^，。；,.]{1,16})/);
    if (wearSwap == null ? void 0 : wearSwap[1]) add(wearSwap[1]);
    const keywordList = [
      "\u665A\u793C\u670D",
      "\u767D\u8272\u88D9\u5B50",
      "\u8FDE\u8863\u88D9",
      "\u77ED\u88D9",
      "\u957F\u88D9",
      "\u6821\u670D",
      "\u8FD0\u52A8\u670D",
      "\u897F\u88C5",
      "\u4FBF\u88C5",
      "\u7761\u8863",
      "\u65D7\u888D",
      "\u5236\u670D",
      "\u5927\u8863",
      "\u5916\u5957",
      "\u886C\u886B",
      "\u725B\u4ED4\u88E4",
      "\u7BEE\u7403\u978B",
      "\u8FD0\u52A8\u978B",
      "\u9AD8\u8DDF\u978B",
      "\u76AE\u978B",
      "\u5E3D\u5B50",
      "\u56F4\u5DFE",
      "\u624B\u5957",
      "\u62AB\u98CE"
    ];
    keywordList.forEach((word) => {
      if (text.includes(word)) add(word);
    });
    const propMatch = text.match(/拿着([^，。；,.]{1,12})/);
    if (propMatch == null ? void 0 : propMatch[1]) add(`\u62FF\u7740${propMatch[1]}`);
    if (!hints.length) return "\u57FA\u7840\u5F62\u8C61";
    const composed = hints.slice(0, 3).join("\u3001");
    return composed.length > 36 ? `${composed.slice(0, 36)}...` : composed;
  }
  function assetsInferSceneHint(frame) {
    const text = assetsGetFrameText(frame);
    if (!text) return "\u57FA\u7840\u573A\u666F";
    const hints = [];
    const add = (value) => {
      const t = String(value || "").trim();
      if (!t || hints.includes(t)) return;
      hints.push(t);
    };
    ["\u6E05\u6668", "\u767D\u5929", "\u9EC4\u660F", "\u591C\u665A", "\u96E8\u591C", "\u96EA\u591C", "\u5BA4\u5185", "\u5BA4\u5916"].forEach((word) => {
      if (text.includes(word)) add(word);
    });
    const moodMatch = text.match(/氛围[：: ]?([^，。；,.]{1,10})/);
    if (moodMatch == null ? void 0 : moodMatch[1]) add(moodMatch[1]);
    if (!hints.length) return "\u57FA\u7840\u573A\u666F";
    return hints.slice(0, 2).join("\u3001");
  }
  function assetsBuildGoalStats(entity, lookHint) {
    const hint = String(lookHint || "").trim();
    const approvedRows = Array.isArray(entity == null ? void 0 : entity.approved_assets) ? entity.approved_assets : [];
    const draftRows = Array.isArray(entity == null ? void 0 : entity.generation_sessions) ? entity.generation_sessions.flatMap((sess) => (Array.isArray(sess == null ? void 0 : sess.results) ? sess.results : []).map((r) => ({ sess, r }))) : [];
    const matchApproved = approvedRows.filter((item) => {
      const outfit = String((item == null ? void 0 : item.outfit_label) || "").trim();
      const note = String((item == null ? void 0 : item.source_note) || "").trim();
      if (hint === "\u57FA\u7840\u5F62\u8C61" || hint === "\u57FA\u7840\u573A\u666F") return !outfit;
      return outfit.includes(hint) || note.includes(hint);
    }).length;
    const matchDraft = draftRows.filter(({ sess, r }) => {
      if (String((r == null ? void 0 : r.status) || "") !== "draft") return false;
      const outfit = String((r == null ? void 0 : r.outfit_label) || (sess == null ? void 0 : sess.outfit_label) || "").trim();
      const prompt = String((r == null ? void 0 : r.prompt) || (sess == null ? void 0 : sess.prompt_used) || "").trim();
      if (hint === "\u57FA\u7840\u5F62\u8C61" || hint === "\u57FA\u7840\u573A\u666F") return !outfit;
      return outfit.includes(hint) || prompt.includes(hint);
    }).length;
    return { approved: matchApproved, draft: matchDraft };
  }
  function assetsCollectTargetFrameMeta(storyboardFrames, targetId, category) {
    const relatedFrames = (Array.isArray(storyboardFrames) ? storyboardFrames : []).filter((frame) => {
      if (category === "scenes") return String((frame == null ? void 0 : frame.scene_id) || "") === String(targetId || "");
      const ids = Array.isArray(frame == null ? void 0 : frame.characters_involved) ? frame.characters_involved : Array.isArray(frame == null ? void 0 : frame.characters) ? frame.characters : [];
      return ids.includes(targetId);
    });
    const chapters = [];
    const chapterSeen = /* @__PURE__ */ new Set();
    const frameSeqs = [];
    const frameIds = [];
    relatedFrames.forEach((frame) => {
      const chapterLabel = String((frame == null ? void 0 : frame.chapter) || "").trim();
      if (chapterLabel && !chapterSeen.has(chapterLabel)) {
        chapterSeen.add(chapterLabel);
        chapters.push(chapterLabel);
      }
      const seq = Number((frame == null ? void 0 : frame.sequence) || 0);
      if (seq > 0) frameSeqs.push(seq);
      const fid = String((frame == null ? void 0 : frame.id) || "").trim();
      if (fid) frameIds.push(fid);
    });
    frameSeqs.sort((a, b) => a - b);
    const firstChapter = chapters.length ? Math.min(...chapters.map(assetsParseChapterIndex)) : Number.MAX_SAFE_INTEGER;
    const firstFrame = frameSeqs.length ? frameSeqs[0] : Number.MAX_SAFE_INTEGER;
    return { chapters, frameSeqs, frameIds, firstChapter, firstFrame };
  }
  function assetsFormatFrameFolderTitle(seq, chapter) {
    const num = Number(seq || 0);
    if (num <= 0) return "\u672A\u7ED1\u5B9A\u5206\u955C";
    return chapter ? `#${num} \xB7 ${chapter}` : `#${num}`;
  }
  function assetsNormalizeSeqs(values) {
    return Array.from(
      new Set(
        (Array.isArray(values) ? values : []).map((x) => Number(x || 0)).filter((x) => x > 0)
      )
    ).sort((a, b) => a - b);
  }
  function assetsNormalizeChapters(values) {
    return Array.from(
      new Set(
        (Array.isArray(values) ? values : []).map((x) => String(x || "").trim()).filter(Boolean)
      )
    ).sort((a, b) => assetsParseChapterIndex(a) - assetsParseChapterIndex(b));
  }
  function assetsBuildScopedGoal(goal, seqScope, chapterScope, frameMetaBySeq) {
    const scopedSeqs = assetsNormalizeSeqs(seqScope);
    const chaptersFromSeq = scopedSeqs.map((seq) => {
      var _a;
      return String(((_a = frameMetaBySeq.get(seq)) == null ? void 0 : _a.chapter) || "").trim();
    }).filter(Boolean);
    const scopedChapters = assetsNormalizeChapters([
      ...Array.isArray(chapterScope) ? chapterScope : [],
      ...chaptersFromSeq
    ]);
    return {
      ...goal,
      frameSeqs: scopedSeqs,
      chapters: scopedChapters,
      firstFrame: scopedSeqs.length ? scopedSeqs[0] : Number(goal.firstFrame || Number.MAX_SAFE_INTEGER),
      firstChapter: scopedChapters.length ? Math.min(...scopedChapters.map(assetsParseChapterIndex)) : Number(goal.firstChapter || Number.MAX_SAFE_INTEGER)
    };
  }
  function buildAssetsFrameMetaBySeq(storyboardFrames) {
    const map = /* @__PURE__ */ new Map();
    (Array.isArray(storyboardFrames) ? storyboardFrames : []).forEach((frame) => {
      const seq = Number((frame == null ? void 0 : frame.sequence) || 0);
      if (seq <= 0) return;
      const chapter = String((frame == null ? void 0 : frame.chapter) || "").trim();
      if (!map.has(seq)) {
        map.set(seq, { seq, chapter });
      } else if (!map.get(seq).chapter && chapter) {
        map.get(seq).chapter = chapter;
      }
    });
    return map;
  }
  function buildAssetsGoalCards({ assetLibrary, filteredChars, filteredScenes, storyboardFrames }) {
    const charEntityMap = new Map(((assetLibrary == null ? void 0 : assetLibrary.characters) || []).map((x) => [String((x == null ? void 0 : x.id) || ""), x]));
    const sceneEntityMap = new Map(((assetLibrary == null ? void 0 : assetLibrary.scenes) || []).map((x) => [String((x == null ? void 0 : x.id) || ""), x]));
    const charGoalMap = /* @__PURE__ */ new Map();
    (Array.isArray(storyboardFrames) ? storyboardFrames : []).slice().sort((a, b) => Number((a == null ? void 0 : a.sequence) || 0) - Number((b == null ? void 0 : b.sequence) || 0)).forEach((frame) => {
      const charIds = Array.isArray(frame == null ? void 0 : frame.characters_involved) ? frame.characters_involved : Array.isArray(frame == null ? void 0 : frame.characters) ? frame.characters : [];
      const lookHint = assetsInferCharacterLookHint(frame);
      charIds.forEach((charId) => {
        const cid = String(charId || "").trim();
        if (!cid) return;
        const char = (Array.isArray(filteredChars) ? filteredChars : []).find((x) => String((x == null ? void 0 : x.id) || "") === cid);
        if (!char) return;
        const key = `char-goal:${cid}:${lookHint}`;
        if (!charGoalMap.has(key)) {
          const entity = charEntityMap.get(cid) || char;
          const stats = assetsBuildGoalStats(entity, lookHint);
          charGoalMap.set(key, {
            id: key,
            category: "characters",
            entityId: cid,
            name: char.name || cid,
            role: char.role || "\u89D2\u8272",
            requiredLook: lookHint,
            typeLabel: lookHint,
            chapters: [],
            frameSeqs: [],
            frameIds: [],
            firstChapter: Number.MAX_SAFE_INTEGER,
            firstFrame: Number.MAX_SAFE_INTEGER,
            approved: stats.approved,
            draft: stats.draft
          });
        }
        const goal = charGoalMap.get(key);
        const chapter = String((frame == null ? void 0 : frame.chapter) || "").trim();
        if (chapter && !goal.chapters.includes(chapter)) goal.chapters.push(chapter);
        const seq = Number((frame == null ? void 0 : frame.sequence) || 0);
        if (seq > 0 && !goal.frameSeqs.includes(seq)) goal.frameSeqs.push(seq);
        const fid = String((frame == null ? void 0 : frame.id) || "").trim();
        if (fid && !goal.frameIds.includes(fid)) goal.frameIds.push(fid);
        goal.firstChapter = Math.min(goal.firstChapter, assetsParseChapterIndex(chapter));
        if (seq > 0) goal.firstFrame = Math.min(goal.firstFrame, seq);
      });
    });
    (Array.isArray(filteredChars) ? filteredChars : []).forEach((char) => {
      const cid = String((char == null ? void 0 : char.id) || "").trim();
      if (!cid) return;
      const hasGoal = Array.from(charGoalMap.values()).some((g) => g.entityId === cid);
      if (hasGoal) return;
      const fallbackChapter = String((char == null ? void 0 : char.first_appears) || "").trim();
      const lookHint = "\u57FA\u7840\u5F62\u8C61";
      const key = `char-goal:${cid}:${lookHint}`;
      const entity = charEntityMap.get(cid) || char;
      const stats = assetsBuildGoalStats(entity, lookHint);
      charGoalMap.set(key, {
        id: key,
        category: "characters",
        entityId: cid,
        name: char.name || cid,
        role: char.role || "\u89D2\u8272",
        requiredLook: lookHint,
        typeLabel: lookHint,
        chapters: fallbackChapter ? [fallbackChapter] : [],
        frameSeqs: [],
        frameIds: [],
        firstChapter: fallbackChapter ? assetsParseChapterIndex(fallbackChapter) : Number.MAX_SAFE_INTEGER,
        firstFrame: Number.MAX_SAFE_INTEGER,
        approved: stats.approved,
        draft: stats.draft
      });
    });
    const sceneCards = (Array.isArray(filteredScenes) ? filteredScenes : []).map((scene) => {
      const meta = assetsCollectTargetFrameMeta(storyboardFrames, scene.id, "scenes");
      const frameBound = meta.frameSeqs.length > 0;
      const hint = frameBound ? assetsInferSceneHint(
        (Array.isArray(storyboardFrames) ? storyboardFrames : []).find((f) => String((f == null ? void 0 : f.scene_id) || "") === String(scene.id || "")) || {}
      ) : "\u57FA\u7840\u573A\u666F";
      const fallbackChapters = [];
      if (!meta.chapters.length && Array.isArray(scene == null ? void 0 : scene.appears_in)) {
        scene.appears_in.forEach((item) => {
          const text = String(item || "").trim();
          if (text) fallbackChapters.push(text);
        });
      }
      const mergedChapters = meta.chapters.length ? meta.chapters : fallbackChapters;
      const entity = sceneEntityMap.get(String((scene == null ? void 0 : scene.id) || "")) || scene;
      const stats = assetsBuildGoalStats(entity, hint);
      return {
        id: `scene-goal:${scene.id}:${hint}`,
        category: "scenes",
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
        draft: stats.draft
      };
    });
    const charCards = Array.from(charGoalMap.values()).map((g) => ({
      ...g,
      frameSeqs: g.frameSeqs.slice().sort((a, b) => a - b),
      chapters: g.chapters.slice().sort((a, b) => assetsParseChapterIndex(a) - assetsParseChapterIndex(b))
    }));
    const all = [...charCards, ...sceneCards];
    all.sort((a, b) => {
      if (a.firstChapter !== b.firstChapter) return a.firstChapter - b.firstChapter;
      if (a.firstFrame !== b.firstFrame) return a.firstFrame - b.firstFrame;
      if (a.category !== b.category) return a.category === "characters" ? -1 : 1;
      if (String(a.name) !== String(b.name)) return String(a.name).localeCompare(String(b.name), "zh-Hans-CN");
      return String(a.typeLabel || "").localeCompare(String(b.typeLabel || ""), "zh-Hans-CN");
    });
    return all;
  }
  function buildAssetsCharacterHierarchyRoots({ characterGoalCards, frameMetaBySeq, goalParentMode }) {
    if (!Array.isArray(characterGoalCards) || !characterGoalCards.length) return [];
    if (goalParentMode === "character") {
      const rootMap2 = /* @__PURE__ */ new Map();
      characterGoalCards.forEach((goal) => {
        const rootKey = `char:${goal.entityId}`;
        if (!rootMap2.has(rootKey)) {
          rootMap2.set(rootKey, {
            key: rootKey,
            icon: "\u{1F464}",
            title: goal.name || goal.entityId || "\u672A\u547D\u540D\u89D2\u8272",
            subtitle: goal.role || "\u89D2\u8272",
            firstChapter: Number(goal.firstChapter || Number.MAX_SAFE_INTEGER),
            firstFrame: Number(goal.firstFrame || Number.MAX_SAFE_INTEGER),
            childMap: /* @__PURE__ */ new Map()
          });
        }
        const root = rootMap2.get(rootKey);
        root.firstChapter = Math.min(root.firstChapter, Number(goal.firstChapter || Number.MAX_SAFE_INTEGER));
        root.firstFrame = Math.min(root.firstFrame, Number(goal.firstFrame || Number.MAX_SAFE_INTEGER));
        const frameSeqs = assetsNormalizeSeqs(goal.frameSeqs);
        const chapterBuckets = /* @__PURE__ */ new Map();
        if (frameSeqs.length) {
          frameSeqs.forEach((seq) => {
            const frameMeta = frameMetaBySeq.get(seq);
            const chapterLabel = String((frameMeta == null ? void 0 : frameMeta.chapter) || "").trim() || "\u672A\u6807\u6CE8\u7AE0\u8282";
            const bucketKey = `chapter:${chapterLabel}`;
            if (!chapterBuckets.has(bucketKey)) {
              chapterBuckets.set(bucketKey, {
                localKey: bucketKey,
                chapterLabel,
                sortChapter: assetsParseChapterIndex(chapterLabel),
                sortSeq: seq,
                seqs: []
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
                seqs: []
              });
            });
          } else {
            chapterBuckets.set("chapter:unbound", {
              localKey: "chapter:unbound",
              chapterLabel: "\u672A\u7ED1\u5B9A\u7AE0\u8282",
              sortChapter: Number.MAX_SAFE_INTEGER,
              sortSeq: Number.MAX_SAFE_INTEGER,
              seqs: []
            });
          }
        }
        chapterBuckets.forEach((bucket) => {
          const childKey = `${rootKey}:${bucket.localKey}`;
          if (!root.childMap.has(childKey)) {
            root.childMap.set(childKey, {
              key: childKey,
              icon: "\u{1F5C2}\uFE0F",
              title: bucket.chapterLabel,
              subtitle: "",
              sortSeq: bucket.sortSeq,
              sortChapter: bucket.sortChapter,
              seqSet: /* @__PURE__ */ new Set(),
              lookMap: /* @__PURE__ */ new Map()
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
            bucket.chapterLabel === "\u672A\u7ED1\u5B9A\u7AE0\u8282" ? [] : [bucket.chapterLabel],
            frameMetaBySeq
          );
          if (!child.lookMap.has(lookKey)) {
            child.lookMap.set(lookKey, {
              ...scopedGoal,
              folderKey: `${rootKey}:${childKey}:${lookKey}`
            });
            return;
          }
          const prev = child.lookMap.get(lookKey);
          const mergedSeqs = assetsNormalizeSeqs([...prev.frameSeqs || [], ...scopedGoal.frameSeqs || []]);
          const mergedChapters = assetsNormalizeChapters([...prev.chapters || [], ...scopedGoal.chapters || []]);
          const mergedGoal = assetsBuildScopedGoal({ ...goal, ...prev }, mergedSeqs, mergedChapters, frameMetaBySeq);
          child.lookMap.set(lookKey, {
            ...mergedGoal,
            folderKey: prev.folderKey || `${rootKey}:${childKey}:${lookKey}`
          });
        });
      });
      return Array.from(rootMap2.values()).map((root) => {
        const children = Array.from(root.childMap.values()).map((child) => {
          const childSeqs = Array.from(child.seqSet || []).sort((a, b) => a - b);
          const looks = Array.from(child.lookMap.values()).sort((a, b) => {
            if (a.firstChapter !== b.firstChapter) return a.firstChapter - b.firstChapter;
            if (a.firstFrame !== b.firstFrame) return a.firstFrame - b.firstFrame;
            return String(a.requiredLook || "").localeCompare(String(b.requiredLook || ""), "zh-Hans-CN");
          });
          return {
            ...child,
            subtitle: childSeqs.length ? `\u5305\u542B\u5206\u955C\uFF1A${childSeqs.map((x) => `#${x}`).join("\u3001")}` : "\u8BE5\u7AE0\u8282\u6682\u65E0\u660E\u786E\u5206\u955C\u53F7",
            looks,
            lookCount: looks.length
          };
        }).sort((a, b) => {
          if (a.sortChapter !== b.sortChapter) return a.sortChapter - b.sortChapter;
          if (a.sortSeq !== b.sortSeq) return a.sortSeq - b.sortSeq;
          return String(a.title || "").localeCompare(String(b.title || ""), "zh-Hans-CN");
        });
        return {
          key: root.key,
          icon: root.icon,
          title: root.title,
          subtitle: root.subtitle,
          firstChapter: root.firstChapter,
          firstFrame: root.firstFrame,
          children,
          lookCount: children.reduce((sum, child) => sum + Number(child.lookCount || 0), 0)
        };
      }).sort((a, b) => {
        if (a.firstChapter !== b.firstChapter) return a.firstChapter - b.firstChapter;
        if (a.firstFrame !== b.firstFrame) return a.firstFrame - b.firstFrame;
        return String(a.title || "").localeCompare(String(b.title || ""), "zh-Hans-CN");
      });
    }
    const rootMap = /* @__PURE__ */ new Map();
    characterGoalCards.forEach((goal) => {
      const frameSeqs = Array.isArray(goal.frameSeqs) && goal.frameSeqs.length ? goal.frameSeqs : [0];
      frameSeqs.forEach((seqRaw) => {
        const seq = Number(seqRaw || 0);
        const frameMeta = seq > 0 ? frameMetaBySeq.get(seq) : null;
        const frameChapter = String((frameMeta == null ? void 0 : frameMeta.chapter) || "").trim();
        const rootKey = seq > 0 ? `frame:${seq}` : "frame:unbound";
        if (!rootMap.has(rootKey)) {
          rootMap.set(rootKey, {
            key: rootKey,
            icon: "\u{1F3AC}",
            title: assetsFormatFrameFolderTitle(seq, frameChapter),
            subtitle: seq > 0 ? frameChapter || "\u672A\u6807\u6CE8\u7AE0\u8282" : "\u672A\u7ED1\u5B9A\u5206\u955C",
            sortSeq: seq > 0 ? seq : Number.MAX_SAFE_INTEGER,
            sortChapter: frameChapter ? assetsParseChapterIndex(frameChapter) : Number.MAX_SAFE_INTEGER,
            childMap: /* @__PURE__ */ new Map()
          });
        }
        const root = rootMap.get(rootKey);
        const childLocalKey = `char:${goal.entityId}`;
        const childKey = `${rootKey}:${childLocalKey}`;
        if (!root.childMap.has(childKey)) {
          root.childMap.set(childKey, {
            key: childKey,
            icon: "\u{1F464}",
            title: goal.name || goal.entityId || "\u672A\u547D\u540D\u89D2\u8272",
            subtitle: goal.role || "\u89D2\u8272",
            firstChapter: Number(goal.firstChapter || Number.MAX_SAFE_INTEGER),
            firstFrame: Number(goal.firstFrame || Number.MAX_SAFE_INTEGER),
            lookMap: /* @__PURE__ */ new Map()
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
            folderKey: `${rootKey}:${childKey}:${lookKey}`
          });
          return;
        }
        const prev = child.lookMap.get(lookKey);
        const mergedSeqs = assetsNormalizeSeqs([...prev.frameSeqs || [], ...scopedGoal.frameSeqs || []]);
        const mergedChapters = assetsNormalizeChapters([...prev.chapters || [], ...scopedGoal.chapters || []]);
        const mergedGoal = assetsBuildScopedGoal({ ...goal, ...prev }, mergedSeqs, mergedChapters, frameMetaBySeq);
        child.lookMap.set(lookKey, {
          ...mergedGoal,
          folderKey: prev.folderKey || `${rootKey}:${childKey}:${lookKey}`
        });
      });
    });
    return Array.from(rootMap.values()).map((root) => {
      const children = Array.from(root.childMap.values()).map((child) => {
        const looks = Array.from(child.lookMap.values()).sort((a, b) => {
          if (a.firstChapter !== b.firstChapter) return a.firstChapter - b.firstChapter;
          if (a.firstFrame !== b.firstFrame) return a.firstFrame - b.firstFrame;
          return String(a.requiredLook || "").localeCompare(String(b.requiredLook || ""), "zh-Hans-CN");
        });
        return {
          ...child,
          looks,
          lookCount: looks.length
        };
      }).sort((a, b) => {
        if (a.firstChapter !== b.firstChapter) return a.firstChapter - b.firstChapter;
        if (a.firstFrame !== b.firstFrame) return a.firstFrame - b.firstFrame;
        return String(a.title || "").localeCompare(String(b.title || ""), "zh-Hans-CN");
      });
      return {
        key: root.key,
        icon: root.icon,
        title: root.title,
        subtitle: root.subtitle,
        sortSeq: root.sortSeq,
        sortChapter: root.sortChapter,
        children,
        lookCount: children.reduce((sum, child) => sum + Number(child.lookCount || 0), 0)
      };
    }).sort((a, b) => {
      if (a.sortChapter !== b.sortChapter) return a.sortChapter - b.sortChapter;
      if (a.sortSeq !== b.sortSeq) return a.sortSeq - b.sortSeq;
      return String(a.title || "").localeCompare(String(b.title || ""), "zh-Hans-CN");
    });
  }
  function AssetsPage({ project, apiKey, imgApiKey, toast, onUpdated, onOpenApiSettings, onOpenTargetStudio }) {
    var _a, _b, _c, _d, _e, _f, _g, _h, _i, _j, _k, _l, _m, _n, _o, _p, _q, _r;
    const [loading, setLoading] = useState(false);
    const [assets, setAssets] = useState((project == null ? void 0 : project.assets) || null);
    const [assetLibrary, setAssetLibrary] = useState(null);
    const [regenLoading, setRegenLoading] = useState({});
    const [filterText, setFilterText] = useState("");
    const [tab, setTab] = useState("all");
    const [images, setImages] = useState({ characters: {}, scenes: {} });
    const [imageLocks, setImageLocks] = useState((project == null ? void 0 : project.image_locks) || { characters: {}, scenes: {} });
    const [lockPickers, setLockPickers] = useState({});
    const [genLoading, setGenLoading] = useState({});
    const [sheetPromptExpanded, setSheetPromptExpanded] = useState({});
    const [outputAspect, setOutputAspect] = useState(
      normalizeOutputAspect(((_a = project == null ? void 0 : project.storyboard_settings) == null ? void 0 : _a.output_aspect) || ((_b = project == null ? void 0 : project.storyboard) == null ? void 0 : _b.output_aspect) || "16:9")
    );
    const [savingAspect, setSavingAspect] = useState(false);
    const [imageQuality, setImageQuality] = useState(
      String(((_d = (_c = project == null ? void 0 : project.global_settings) == null ? void 0 : _c.default_params) == null ? void 0 : _d.image_quality) || "").trim().toLowerCase() === "4k" ? "4k" : "2k"
    );
    const [savingImageQuality, setSavingImageQuality] = useState(false);
    const [wbEntityId, setWbEntityId] = useState("");
    const [wbAssetType, setWbAssetType] = useState("R");
    const [wbWorkflowType, setWbWorkflowType] = useState("text_driven");
    const [wbOutfit, setWbOutfit] = useState("");
    const [wbPrompt, setWbPrompt] = useState("");
    const [wbBatchSize, setWbBatchSize] = useState(4);
    const [wbGenLoading, setWbGenLoading] = useState(false);
    const [wbContinueLoading, setWbContinueLoading] = useState({});
    const [wbRefImages, setWbRefImages] = useState([]);
    const [wbRefUploading, setWbRefUploading] = useState(false);
    const [wbSeed, setWbSeed] = useState("");
    const [wbCfgScale, setWbCfgScale] = useState(7.5);
    const [wbStrength, setWbStrength] = useState(0.75);
    const [wbNegativePrompt, setWbNegativePrompt] = useState("");
    const [wbConstraintPrompt, setWbConstraintPrompt] = useState("");
    const [wbAdvancedOpen, setWbAdvancedOpen] = useState(false);
    const [wbHistoryOpen, setWbHistoryOpen] = useState(false);
    const [wbRegenTarget, setWbRegenTarget] = useState(null);
    const [wbRegenModalOpen, setWbRegenModalOpen] = useState(false);
    const [wbRegenNewPrompt, setWbRegenNewPrompt] = useState("");
    const [wbAiAsk, setWbAiAsk] = useState("");
    const [wbAiLoading, setWbAiLoading] = useState(false);
    const [wbAiSuggestedPrompt, setWbAiSuggestedPrompt] = useState("");
    const [extractMode, setExtractMode] = useState("all");
    const [extractChapterFrom, setExtractChapterFrom] = useState(1);
    const [extractChapterTo, setExtractChapterTo] = useState(1);
    const [goalParentMode, setGoalParentMode] = useState("character");
    const [goalExplorerPath, setGoalExplorerPath] = useState([]);
    useEffect(() => {
      var _a2, _b2, _c2, _d2, _e2;
      setAssets((project == null ? void 0 : project.assets) || null);
      setImageLocks((project == null ? void 0 : project.image_locks) || { characters: {}, scenes: {} });
      setAssetLibrary((project == null ? void 0 : project.assets) || null);
      setLockPickers({});
      setOutputAspect(
        normalizeOutputAspect(((_a2 = project == null ? void 0 : project.storyboard_settings) == null ? void 0 : _a2.output_aspect) || ((_b2 = project == null ? void 0 : project.storyboard) == null ? void 0 : _b2.output_aspect) || "16:9")
      );
      setImageQuality(
        String(((_d2 = (_c2 = project == null ? void 0 : project.global_settings) == null ? void 0 : _c2.default_params) == null ? void 0 : _d2.image_quality) || "").trim().toLowerCase() === "4k" ? "4k" : "2k"
      );
      setFilterText("");
      setTab("all");
      setGoalParentMode("character");
      setGoalExplorerPath([]);
      setWbEntityId("");
      setWbRefImages([]);
      setWbPrompt("");
      const chLen = Math.max(1, Array.isArray((_e2 = project == null ? void 0 : project.story) == null ? void 0 : _e2.chapters) ? project.story.chapters.length : 1);
      setExtractChapterFrom(1);
      setExtractChapterTo(chLen);
      if (project) {
        loadImages();
        loadAssetLibrary();
      }
    }, [project == null ? void 0 : project.id, project == null ? void 0 : project.assets, project == null ? void 0 : project.image_locks, (_e = project == null ? void 0 : project.storyboard_settings) == null ? void 0 : _e.output_aspect, (_f = project == null ? void 0 : project.storyboard) == null ? void 0 : _f.output_aspect, (_g = project == null ? void 0 : project.story) == null ? void 0 : _g.chapters, (_i = (_h = project == null ? void 0 : project.global_settings) == null ? void 0 : _h.default_params) == null ? void 0 : _i.image_quality]);
    useEffect(() => {
      setGoalExplorerPath([]);
    }, [goalParentMode, tab, filterText]);
    useEffect(() => {
      var _a2, _b2;
      const firstEntity = ((_a2 = ((assetLibrary == null ? void 0 : assetLibrary.characters) || [])[0]) == null ? void 0 : _a2.id) || ((_b2 = ((assetLibrary == null ? void 0 : assetLibrary.scenes) || [])[0]) == null ? void 0 : _b2.id) || "";
      if (!wbEntityId && firstEntity) setWbEntityId(firstEntity);
    }, [assetLibrary]);
    useEffect(() => {
      if (!wbEntityId) return;
      if (wbEntityId.startsWith("scene_") && !["M", "R"].includes(wbAssetType)) {
        setWbAssetType("M");
      }
      if (wbEntityId.startsWith("char_") && wbAssetType === "M") {
        setWbAssetType("R");
      }
    }, [wbEntityId, wbAssetType]);
    async function loadImages() {
      try {
        const res = await fetch(`${API}/api/images/${project.id}`);
        setImages(await res.json());
      } catch (e) {
      }
    }
    async function loadAssetLibrary() {
      if (!(project == null ? void 0 : project.id)) return;
      try {
        const res = await fetch(`${API}/api/assets/library/${project.id}`);
        if (!res.ok) return;
        const data = await res.json();
        setAssetLibrary({
          characters: data.characters || [],
          scenes: data.scenes || []
        });
      } catch (_) {
      }
    }
    function getWorkbenchEntities() {
      const chars2 = ((assetLibrary == null ? void 0 : assetLibrary.characters) || []).map((c) => ({
        id: c.id,
        name: c.name || c.id,
        label: `\u89D2\u8272 \xB7 ${c.name || c.id}`,
        sessions: c.generation_sessions || []
      }));
      const scenes2 = ((assetLibrary == null ? void 0 : assetLibrary.scenes) || []).map((s) => ({
        id: s.id,
        name: s.name || s.id,
        label: `\u573A\u666F \xB7 ${s.name || s.id}`,
        sessions: s.generation_sessions || []
      }));
      return [...chars2, ...scenes2];
    }
    function getWorkbenchTypeOptions(entityId) {
      if (!entityId) return [];
      if (entityId.startsWith("scene_")) {
        return [
          { value: "M", label: "\u573A\u666F\u4E3B\u56FE(M)" },
          { value: "R", label: "\u53C2\u8003\u56FE(R)" }
        ];
      }
      return [
        { value: "T", label: "\u4E09\u89C6\u56FE(T)" },
        { value: "S", label: "\u8BBE\u5B9A\u9875(S)" },
        { value: "O", label: "\u88C5\u626E(O)" },
        { value: "R", label: "\u53C2\u8003\u56FE(R)" }
      ];
    }
    async function uploadImage(category, itemId, view, file) {
      const formData = new FormData();
      formData.append("file", file);
      const url = `${API}/api/images/upload?project_id=${project.id}&category=${category}&item_id=${itemId}${view ? `&view=${view}` : ""}`;
      try {
        await fetch(url, { method: "POST", body: formData });
        await loadImages();
        await loadAssetLibrary();
        toast("\u56FE\u7247\u4E0A\u4F20\u6210\u529F", "success");
      } catch (e) {
        toast("\u4E0A\u4F20\u5931\u8D25", "error");
      }
    }
    async function lockReferenceImage(category, itemId, { slot = "", assetId = "" } = {}) {
      if (!(project == null ? void 0 : project.id)) return;
      const hasImage = slot ? !!getImageSlotUrl(images, category, itemId, slot) : true;
      if (slot && !hasImage) {
        toast("\u8BE5\u69FD\u4F4D\u6682\u65E0\u56FE\u7247\uFF0C\u65E0\u6CD5\u9501\u5B9A", "error");
        return;
      }
      try {
        const res = await fetch(`${API}/api/image-locks/reference`, {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            project_id: project.id,
            category,
            item_id: itemId,
            slot,
            asset_id: assetId
          })
        });
        let data = {};
        try {
          data = await res.json();
        } catch (_) {
        }
        if (!res.ok) {
          if (res.status === 404 || String(data.detail || "").includes("Not Found")) {
            throw new Error("\u540E\u7AEF\u7248\u672C\u8FC7\u65E7\uFF0C\u8BF7\u91CD\u542F\u542F\u52A8\u5668\u540E\u518D\u8BD5");
          }
          if (res.status === 405 || String(data.detail || "").includes("Method Not Allowed")) {
            throw new Error("\u540E\u7AEF\u63A5\u53E3\u5F02\u5E38\uFF08405\uFF09\uFF0C\u8BF7\u91CD\u542F\u540E\u7AEF\u540E\u518D\u8BD5");
          }
          throw new Error(data.detail || "\u9501\u5B9A\u5931\u8D25");
        }
        setImageLocks(data.image_locks || { characters: {}, scenes: {} });
        await loadAssetLibrary();
        if (!slot && !assetId) toast("\u5DF2\u53D6\u6D88\u9501\u5B9A", "success");
        else toast("\u5DF2\u9501\u5B9A\u4E3A\u5206\u955C\u5F15\u7528\u56FE", "success");
        onUpdated && onUpdated();
      } catch (e) {
        toast("\u9501\u5B9A\u5931\u8D25\uFF1A" + e.message, "error");
      }
    }
    async function saveOutputAspect(nextAspect) {
      var _a2;
      if (!(project == null ? void 0 : project.id)) return;
      setSavingAspect(true);
      try {
        const model = (project == null ? void 0 : project.video_model) || ((_a2 = project == null ? void 0 : project.storyboard) == null ? void 0 : _a2.video_model) || "seedance2.0";
        const res = await fetch(`${API}/api/video-model-config`, {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            project_id: project.id,
            video_model: model,
            output_aspect: nextAspect
          })
        });
        let data = {};
        try {
          data = await res.json();
        } catch (_) {
        }
        if (!res.ok) {
          if (res.status === 404 || String(data.detail || "").includes("Not Found")) {
            throw new Error("\u540E\u7AEF\u7248\u672C\u8FC7\u65E7\uFF0C\u8BF7\u91CD\u542F\u542F\u52A8\u5668\u540E\u518D\u8BD5");
          }
          throw new Error(data.detail || "\u4FDD\u5B58\u5931\u8D25");
        }
        const normalizedAspect = normalizeOutputAspect(data.output_aspect || nextAspect);
        setOutputAspect(normalizedAspect);
        toast("\u9879\u76EE\u753B\u5E45\u5DF2\u66F4\u65B0\uFF0C\u540E\u7EED\u751F\u56FE\u4E0E\u751F\u89C6\u9891\u5C06\u7EDF\u4E00\u6B64\u6BD4\u4F8B\uFF1B\u5DF2\u751F\u6210\u56FE\u7247\u9700\u6309\u65B0\u753B\u5E45\u91CD\u65B0\u751F\u6210", "success");
        onUpdated && onUpdated();
      } catch (e) {
        toast("\u8BBE\u7F6E\u5931\u8D25\uFF1A" + e.message, "error");
      }
      setSavingAspect(false);
    }
    async function saveImageQuality(nextQuality) {
      if (!(project == null ? void 0 : project.id)) return;
      const normalized = String(nextQuality || "").trim().toLowerCase() === "4k" ? "4k" : "2k";
      setSavingImageQuality(true);
      try {
        const outputQuality = normalized === "4k" ? "high" : "medium";
        const res = await fetch(`${API}/api/settings/${project.id}`, {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            global_settings: {
              default_params: {
                image_quality: normalized,
                output_quality: outputQuality,
                aspect_ratio: outputAspect
              }
            }
          })
        });
        const data = await res.json().catch(() => ({}));
        if (!res.ok) throw new Error(data.detail || "\u4FDD\u5B58\u5931\u8D25");
        setImageQuality(normalized);
        toast(normalized === "4k" ? "\u56FE\u7247\u8D28\u91CF\u5DF2\u5207\u5230 4K\uFF08\u5931\u8D25\u81EA\u52A8\u964D\u7EA72K\uFF09" : "\u56FE\u7247\u8D28\u91CF\u5DF2\u5207\u5230 2K", "success");
        onUpdated && onUpdated();
      } catch (e) {
        toast("\u8BBE\u7F6E\u5931\u8D25\uFF1A" + e.message, "error");
      }
      setSavingImageQuality(false);
    }
    function pickAndUpload(category, itemId, view) {
      const input = document.createElement("input");
      input.type = "file";
      input.accept = "image/*";
      input.onchange = (e) => {
        if (e.target.files[0]) uploadImage(category, itemId, view, e.target.files[0]);
      };
      input.click();
    }
    async function copyText(text, okMsg = "\u5DF2\u590D\u5236") {
      try {
        await navigator.clipboard.writeText(String(text || ""));
        toast(okMsg, "success");
      } catch (_) {
        toast("\u590D\u5236\u5931\u8D25", "error");
      }
    }
    async function askImagePromptAssistant() {
      if (!apiKey) return toast("\u8BF7\u5148\u586B\u5199 API Key", "error");
      if (!(project == null ? void 0 : project.id)) return toast("\u8BF7\u5148\u9009\u62E9\u9879\u76EE", "error");
      if (!wbEntityId) return toast("\u8BF7\u5148\u9009\u62E9\u76EE\u6807\u5B9E\u4F53", "error");
      setWbAiLoading(true);
      try {
        const res = await fetch(`${API}/api/assets/prompt-assistant`, {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            project_id: project.id,
            api_key: apiKey,
            entity_id: wbEntityId,
            workflow_type: wbWorkflowType,
            current_prompt: wbPrompt,
            user_message: wbAiAsk,
            ref_count: wbRefImages.length
          })
        });
        const data = await res.json().catch(() => ({}));
        if (!res.ok) throw new Error(data.detail || "AI \u63D0\u793A\u8BCD\u5EFA\u8BAE\u5931\u8D25");
        const suggestion = String(data.suggested_prompt || "").trim();
        if (!suggestion) throw new Error("AI \u672A\u8FD4\u56DE\u6709\u6548\u63D0\u793A\u8BCD");
        setWbAiSuggestedPrompt(suggestion);
        toast("\u5DF2\u751F\u6210\u63D0\u793A\u8BCD\u5EFA\u8BAE\uFF0C\u53EF\u4E00\u952E\u586B\u5145", "success");
      } catch (e) {
        toast(`AI \u5EFA\u8BAE\u5931\u8D25\uFF1A${e.message || e}`, "error");
      }
      setWbAiLoading(false);
    }
    async function extract() {
      var _a2;
      if (!apiKey) return toast("\u8BF7\u5148\u586B\u5199 API Key", "error");
      if (!(project == null ? void 0 : project.story)) return toast("\u8BF7\u5148\u5728\u5267\u672C\u9875\u9762\u751F\u6210\u5267\u672C", "error");
      if (extractMode === "all" && assets && Array.isArray(assets == null ? void 0 : assets.characters) && assets.characters.length > 0) {
        const ok = window.confirm("\u5168\u91CF\u63D0\u53D6\u4F1A\u91CD\u65B0\u5206\u6790\u5168\u90E8\u7AE0\u8282\u5E76\u5237\u65B0\u76EE\u6807\u6E05\u5355\uFF0C\u662F\u5426\u7EE7\u7EED\uFF1F");
        if (!ok) return;
      }
      const chapterCount = Array.isArray((_a2 = project == null ? void 0 : project.story) == null ? void 0 : _a2.chapters) ? project.story.chapters.length : 0;
      const from = Math.max(1, Number(extractChapterFrom) || 1);
      const to = Math.max(from, Number(extractChapterTo) || from);
      if (extractMode === "chapter-range" && chapterCount > 0) {
        if (from > chapterCount || to > chapterCount) {
          return toast(`\u7AE0\u8282\u8303\u56F4\u8D85\u51FA\u4E0A\u9650\uFF08\u5F53\u524D\u5171 ${chapterCount} \u7AE0\uFF09`, "error");
        }
      }
      setLoading(true);
      try {
        const res = await fetch(`${API}/api/assets/extract`, {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            project_id: project.id,
            api_key: apiKey,
            mode: extractMode,
            chapter_from: extractMode === "chapter-range" ? from : null,
            chapter_to: extractMode === "chapter-range" ? to : null
          })
        });
        if (!res.ok) throw new Error(await res.text());
        const data = await res.json();
        setAssets(data);
        await loadAssetLibrary();
        if (extractMode === "chapter-range") {
          toast(`\u7D20\u6750\u63D0\u53D6\u5B8C\u6210\uFF08\u7B2C${from}-${to}\u7AE0\uFF09`, "success");
        } else {
          toast("\u7D20\u6750\u63D0\u53D6\u5B8C\u6210\uFF08\u5168\u91CF\uFF09", "success");
        }
      } catch (e) {
        toast("\u63D0\u53D6\u5931\u8D25\uFF1A" + e.message, "error");
      }
      setLoading(false);
    }
    async function regenPrompt(assetType, assetId, view) {
      const key = `${assetType}_${assetId}_${view || ""}`;
      setRegenLoading((r) => ({ ...r, [key]: true }));
      try {
        const res = await fetch(`${API}/api/assets/regenerate-prompt`, {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ project_id: project.id, asset_type: assetType, asset_id: assetId, view, api_key: apiKey })
        });
        if (!res.ok) throw new Error(await res.text());
        const data = await res.json();
        setAssets((prev) => {
          const next = JSON.parse(JSON.stringify(prev));
          if (assetType === "character") {
            const cp = next.prompts.characters.find((c) => c.character_id === assetId);
            if (cp && view) cp.views[view] = data.prompt;
          } else {
            const sp = next.prompts.scenes.find((s) => s.scene_id === assetId);
            if (sp) sp.prompt = data.prompt;
          }
          return next;
        });
        await loadAssetLibrary();
        toast("\u63D0\u793A\u8BCD\u5DF2\u91CD\u65B0\u751F\u6210", "success");
      } catch (e) {
        toast("\u91CD\u65B0\u751F\u6210\u5931\u8D25", "error");
      }
      setRegenLoading((r) => ({ ...r, [key]: false }));
    }
    async function generateSceneImg(sceneId) {
      var _a2;
      if (!imgApiKey) return toast("\u8BF7\u5148\u586B\u5199\u5373\u68A6 API Key", "error");
      setGenLoading((g) => ({ ...g, [`scene_${sceneId}`]: true }));
      try {
        const res = await fetch(`${API}/api/images/generate-scene`, {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            project_id: project.id,
            scene_id: sceneId,
            img_api_key: imgApiKey,
            style_extra: ((_a2 = project == null ? void 0 : project.style) == null ? void 0 : _a2.base) || ""
          })
        });
        if (!res.ok) throw new Error((await res.json().catch(() => ({}))).detail || "\u751F\u56FE\u5931\u8D25");
        await loadImages();
        await loadAssetLibrary();
        toast("\u573A\u666F\u56FE\u751F\u6210\u6210\u529F\uFF01", "success");
      } catch (e) {
        toast("\u751F\u56FE\u5931\u8D25\uFF1A" + e.message, "error");
      }
      setGenLoading((g) => ({ ...g, [`scene_${sceneId}`]: false }));
    }
    async function generateCharacterThreeView(char, charPrompt, mainRefUrl) {
      if (!imgApiKey) return toast("\u8BF7\u5148\u586B\u5199\u56FE\u7247 API Key", "error");
      if (!mainRefUrl) return toast("\u8BF7\u5148\u4E0A\u4F20\u4E3B\u53C2\u8003\u56FE\uFF0C\u518D\u751F\u6210\u4E09\u89C6\u56FE", "error");
      const templatePrompt = buildCharacterSheetPrompt(char, charPrompt, outputAspect);
      if (!templatePrompt.trim()) return toast("\u4E09\u89C6\u56FE\u63D0\u793A\u8BCD\u4E3A\u7A7A\uFF0C\u65E0\u6CD5\u751F\u6210", "error");
      const key = `char_threeview_${char.id}`;
      setGenLoading((g) => ({ ...g, [key]: true }));
      try {
        const res = await fetch(`${API}/api/assets/generate`, {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            project_id: project.id,
            entity_id: char.id,
            asset_type: "T",
            outfit_label: "",
            img_api_key: imgApiKey,
            batch_size: 1,
            source_note: "three_view_from_main_reference",
            recipe: {
              workflow_type: "img2img",
              ref_images: [{ url: mainRefUrl, role: "reference", weight: 1 }],
              prompt: templatePrompt,
              constraint_prompt: "",
              negative_prompt: "",
              seed: null,
              cfg_scale: wbCfgScale,
              strength: wbStrength
            }
          })
        });
        const data = await res.json().catch(() => ({}));
        if (!res.ok) throw new Error(data.detail || "\u4E09\u89C6\u56FE\u751F\u6210\u5931\u8D25");
        setWbEntityId(char.id);
        setWbAssetType("T");
        setWbWorkflowType("img2img");
        setWbPrompt(templatePrompt);
        setWbRefImages([{ url: mainRefUrl, role: "reference", weight: 1 }]);
        setWbHistoryOpen(true);
        await loadAssetLibrary();
        onUpdated && onUpdated();
        toast(`\u4E09\u89C6\u56FE\u5019\u9009\u5DF2\u751F\u6210\uFF08${(data.results || []).length || 0} \u5F20\uFF09`, "success");
      } catch (e) {
        toast("\u4E09\u89C6\u56FE\u751F\u6210\u5931\u8D25\uFF1A" + (e.message || e), "error");
      }
      setGenLoading((g) => ({ ...g, [key]: false }));
    }
    async function generateWorkbenchSession() {
      var _a2;
      if (!imgApiKey) return toast("\u8BF7\u5148\u586B\u5199\u56FE\u7247 API Key", "error");
      if (!wbEntityId) return toast("\u8BF7\u5148\u9009\u62E9\u5B9E\u4F53", "error");
      if (!wbPrompt.trim()) return toast("\u8BF7\u586B\u5199\u751F\u56FE\u63D0\u793A\u8BCD", "error");
      setWbGenLoading(true);
      try {
        const res = await fetch(`${API}/api/assets/generate`, {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            project_id: project.id,
            entity_id: wbEntityId,
            asset_type: wbAssetType,
            outfit_label: wbOutfit || "",
            img_api_key: imgApiKey,
            batch_size: Math.max(1, Math.min(12, Number(wbBatchSize) || 1)),
            recipe: {
              workflow_type: wbWorkflowType,
              prompt: wbPrompt.trim(),
              constraint_prompt: wbConstraintPrompt,
              negative_prompt: wbNegativePrompt,
              ref_images: wbRefImages.slice(0, 1).map((img) => ({
                url: img.url,
                role: "reference",
                weight: 1
              })),
              seed: wbSeed ? parseInt(wbSeed) : null,
              cfg_scale: wbCfgScale,
              strength: wbStrength
            }
          })
        });
        const data = await res.json().catch(() => ({}));
        if (!res.ok) throw new Error(data.detail || "\u751F\u6210\u5931\u8D25");
        toast(`\u5DF2\u751F\u6210 ${((_a2 = data.results) == null ? void 0 : _a2.length) || 0} \u5F20\u5019\u9009`, "success");
        await loadAssetLibrary();
        onUpdated && onUpdated();
      } catch (e) {
        toast(`\u751F\u6210\u5931\u8D25\uFF1A${e.message || e}`, "error");
      }
      setWbGenLoading(false);
    }
    async function updateWorkbenchResultStatus(entityId, sessionId, resultId, status) {
      try {
        const res = await fetch(`${API}/api/assets/result-status`, {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            project_id: project.id,
            entity_id: entityId,
            session_id: sessionId,
            result_id: resultId,
            status,
            note: ""
          })
        });
        const data = await res.json().catch(() => ({}));
        if (!res.ok) throw new Error(data.detail || "\u72B6\u6001\u66F4\u65B0\u5931\u8D25");
        if (status === "approved") {
          toast("\u5DF2\u6279\u51C6\u5E76\u5165\u5E93", "success");
        } else {
          const unlockedCount = Array.isArray(data.unlocked_refs) ? data.unlocked_refs.length : 0;
          const msg = unlockedCount > 0 ? `\u5DF2\u53D6\u6D88\u9009\u5B9A\uFF0C\u5E76\u81EA\u52A8\u89E3\u9664 ${unlockedCount} \u5904\u5206\u955C\u9501\u5B9A` : status === "rejected" ? "\u5DF2\u6807\u8BB0\u6DD8\u6C70" : "\u5DF2\u53D6\u6D88\u9009\u5B9A";
          toast(msg, "success");
        }
        await loadAssetLibrary();
        onUpdated && onUpdated();
      } catch (e) {
        toast(`\u72B6\u6001\u66F4\u65B0\u5931\u8D25\uFF1A${e.message || e}`, "error");
      }
    }
    async function continueWorkbenchResult(entityId, sessionId, resultId) {
      var _a2;
      if (!imgApiKey) return toast("\u8BF7\u5148\u586B\u5199\u56FE\u7247 API Key", "error");
      const key = `${sessionId}:${resultId}`;
      setWbContinueLoading((prev) => ({ ...prev, [key]: true }));
      try {
        const res = await fetch(`${API}/api/images/continue-from-result`, {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            project_id: project.id,
            entity_id: entityId,
            session_id: sessionId,
            result_id: resultId,
            img_api_key: imgApiKey,
            batch_size: Math.max(1, Math.min(12, Number(wbBatchSize) || 1)),
            prompt_override: wbPrompt.trim() || "",
            asset_type: wbAssetType,
            outfit_label: wbOutfit || ""
          })
        });
        const data = await res.json().catch(() => ({}));
        if (!res.ok) throw new Error(data.detail || "\u7EE7\u7EED\u751F\u6210\u5931\u8D25");
        toast(`\u7EE7\u7EED\u751F\u6210\u6210\u529F\uFF1A${((_a2 = data.results) == null ? void 0 : _a2.length) || 0} \u5F20`, "success");
        await loadAssetLibrary();
        onUpdated && onUpdated();
      } catch (e) {
        toast(`\u7EE7\u7EED\u751F\u6210\u5931\u8D25\uFF1A${e.message || e}`, "error");
      }
      setWbContinueLoading((prev) => ({ ...prev, [key]: false }));
    }
    async function uploadReferenceImage(file) {
      setWbRefUploading(true);
      try {
        const formData = new FormData();
        formData.append("file", file);
        formData.append("project_id", project.id);
        const res = await fetch(`${API}/api/images/upload-ref`, {
          method: "POST",
          body: formData
        });
        const data = await res.json().catch(() => ({}));
        if (!res.ok) throw new Error(data.detail || "\u4E0A\u4F20\u5931\u8D25");
        const newImage = {
          id: Date.now().toString(),
          url: data.url,
          weight: 1,
          role: "reference"
        };
        setWbRefImages([newImage]);
        toast("\u53C2\u8003\u56FE\u4E0A\u4F20\u6210\u529F", "success");
        return newImage;
      } catch (e) {
        toast(`\u53C2\u8003\u56FE\u4E0A\u4F20\u5931\u8D25\uFF1A${e.message || e}`, "error");
        return null;
      } finally {
        setWbRefUploading(false);
      }
    }
    async function regenerateWithModifiedPrompt(sessionId, resultId, newPrompt) {
      var _a2;
      if (!imgApiKey) return toast("\u8BF7\u5148\u586B\u5199\u56FE\u7247 API Key", "error");
      if (!newPrompt.trim()) return toast("\u8BF7\u8F93\u5165\u65B0\u7684\u63D0\u793A\u8BCD", "error");
      if (!wbEntityId) return toast("\u8BF7\u5148\u9009\u62E9\u5B9E\u4F53", "error");
      try {
        const res = await fetch(`${API}/api/images/regenerate-with-prompt`, {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            project_id: project.id,
            entity_id: wbEntityId,
            session_id: sessionId,
            result_id: resultId,
            img_api_key: imgApiKey,
            new_prompt: newPrompt.trim(),
            batch_size: Math.max(1, Math.min(12, Number(wbBatchSize) || 1)),
            asset_type: wbAssetType || "R",
            outfit_label: wbOutfit || ""
          })
        });
        const data = await res.json().catch(() => ({}));
        if (!res.ok) throw new Error(data.detail || "\u8C03\u6574\u63D0\u793A\u8BCD\u518D\u751F\u6210\u5931\u8D25");
        toast(`\u8C03\u6574\u63D0\u793A\u8BCD\u518D\u751F\u6210\u6210\u529F\uFF0C\u5171 ${((_a2 = data.results) == null ? void 0 : _a2.length) || 0} \u5F20`, "success");
        await loadAssetLibrary();
        onUpdated && onUpdated();
      } catch (e) {
        toast(`\u8C03\u6574\u63D0\u793A\u8BCD\u518D\u751F\u6210\u5931\u8D25\uFF1A${e.message || e}`, "error");
      }
    }
    function triggerRegenerateWithPrompt(sessionId, resultId, currentPrompt) {
      setWbRegenTarget({ sessionId, resultId, currentPrompt });
      setWbRegenNewPrompt(currentPrompt);
      setWbRegenModalOpen(true);
    }
    async function executeRegenerateWithPrompt() {
      if (!wbRegenTarget || !wbRegenNewPrompt.trim()) {
        toast("\u8BF7\u8F93\u5165\u65B0\u7684\u63D0\u793A\u8BCD", "error");
        return;
      }
      const { sessionId, resultId } = wbRegenTarget;
      try {
        await regenerateWithModifiedPrompt(sessionId, resultId, wbRegenNewPrompt);
        setWbRegenModalOpen(false);
        setWbRegenTarget(null);
        setWbRegenNewPrompt("");
      } catch (e) {
      }
    }
    const chars = (assets == null ? void 0 : assets.characters) || [];
    const scenes = (assets == null ? void 0 : assets.scenes) || [];
    const charPrompts = ((_j = assets == null ? void 0 : assets.prompts) == null ? void 0 : _j.characters) || [];
    const scenePrompts = ((_k = assets == null ? void 0 : assets.prompts) == null ? void 0 : _k.scenes) || [];
    const lockAssets = assetLibrary || assets || { characters: [], scenes: [] };
    const aspectMeta = getAspectMeta(outputAspect);
    const wbEntities = getWorkbenchEntities();
    const wbCurrentEntity = wbEntities.find((e) => e.id === wbEntityId) || null;
    const wbSessions = (wbCurrentEntity == null ? void 0 : wbCurrentEntity.sessions) || [];
    const filteredChars = chars.filter((c) => c.name.includes(filterText) || (c.appearance || "").includes(filterText));
    const filteredScenes = scenes.filter((s) => s.name.includes(filterText) || (s.description || "").includes(filterText));
    const storyboardFrames = Array.isArray((_l = project == null ? void 0 : project.storyboard) == null ? void 0 : _l.frames) ? project.storyboard.frames : [];
    const allGoalCards = useMemo(
      () => buildAssetsGoalCards({
        assetLibrary,
        filteredChars,
        filteredScenes,
        storyboardFrames
      }),
      [assetLibrary, filteredChars, filteredScenes, storyboardFrames]
    );
    const goalCards = useMemo(() => {
      if (tab === "characters") return allGoalCards.filter((x) => x.category === "characters");
      if (tab === "scenes") return allGoalCards.filter((x) => x.category === "scenes");
      return allGoalCards;
    }, [allGoalCards, tab]);
    const goalCategoryCounts = useMemo(() => {
      const result = { all: allGoalCards.length, characters: 0, scenes: 0 };
      allGoalCards.forEach((item) => {
        if (item.category === "characters") result.characters += 1;
        if (item.category === "scenes") result.scenes += 1;
      });
      return result;
    }, [allGoalCards]);
    const characterGoalCards = useMemo(
      () => goalCards.filter((item) => item.category === "characters"),
      [goalCards]
    );
    const sceneGoalCards = useMemo(
      () => goalCards.filter((item) => item.category === "scenes"),
      [goalCards]
    );
    const frameMetaBySeq = useMemo(
      () => buildAssetsFrameMetaBySeq(storyboardFrames),
      [storyboardFrames]
    );
    const characterHierarchyRoots = useMemo(
      () => buildAssetsCharacterHierarchyRoots({ characterGoalCards, frameMetaBySeq, goalParentMode }),
      [characterGoalCards, frameMetaBySeq, goalParentMode]
    );
    const goalExplorerContext = useMemo(() => {
      const breadcrumb = [{ level: 0, key: "root", label: "\u6839\u76EE\u5F55" }];
      if (tab === "scenes") {
        return { level: 0, breadcrumb, folders: [], looks: [], root: null, child: null };
      }
      const roots = Array.isArray(characterHierarchyRoots) ? characterHierarchyRoots : [];
      const root = roots.find((x) => x.key === goalExplorerPath[0]);
      if (!root) {
        return {
          level: 0,
          breadcrumb,
          root: null,
          child: null,
          looks: [],
          folders: roots.map((item) => ({
            kind: "root",
            key: item.key,
            icon: item.icon || "\u{1F4C2}",
            title: item.title || "\u672A\u547D\u540D",
            subtitle: item.subtitle || "",
            count: Number(item.lookCount || 0)
          }))
        };
      }
      breadcrumb.push({ level: 1, key: root.key, label: root.title || "\u672A\u547D\u540D" });
      const child = (root.children || []).find((x) => x.key === goalExplorerPath[1]);
      if (!child) {
        return {
          level: 1,
          breadcrumb,
          root,
          child: null,
          looks: [],
          folders: (root.children || []).map((item) => ({
            kind: "child",
            key: item.key,
            icon: item.icon || "\u{1F4C2}",
            title: item.title || "\u672A\u547D\u540D",
            subtitle: item.subtitle || "",
            count: Number(item.lookCount || 0)
          }))
        };
      }
      breadcrumb.push({ level: 2, key: child.key, label: child.title || "\u672A\u547D\u540D" });
      return {
        level: 2,
        breadcrumb,
        root,
        child,
        folders: [],
        looks: Array.isArray(child.looks) ? child.looks : []
      };
    }, [characterHierarchyRoots, goalExplorerPath, tab]);
    function openGoalFolder(folder) {
      if (!folder) return;
      if (folder.kind === "root") {
        setGoalExplorerPath([folder.key]);
        return;
      }
      const rootKey = goalExplorerPath[0];
      if (!rootKey) return;
      setGoalExplorerPath([rootKey, folder.key]);
    }
    function goGoalExplorerBack() {
      setGoalExplorerPath((prev) => {
        if (!Array.isArray(prev) || !prev.length) return [];
        return prev.slice(0, -1);
      });
    }
    function jumpGoalExplorer(level) {
      if (level <= 0) {
        setGoalExplorerPath([]);
        return;
      }
      if (level === 1) {
        setGoalExplorerPath((prev) => prev[0] ? [prev[0]] : []);
        return;
      }
      setGoalExplorerPath((prev) => prev.slice(0, 2));
    }
    return /* @__PURE__ */ React.createElement("div", null, /* @__PURE__ */ React.createElement("div", { className: "section-header" }, /* @__PURE__ */ React.createElement("h2", null, "\u{1F3A8} \u751F\u56FE\u5DE5\u4F5C\u53F0"), /* @__PURE__ */ React.createElement("div", { className: "section-divider" }), assets && /* @__PURE__ */ React.createElement("span", { className: "status-badge status-done" }, "\u2713 ", chars.length, "\u4E2A\u89D2\u8272 \xB7 ", scenes.length, "\u4E2A\u573A\u666F")), /* @__PURE__ */ React.createElement("div", { className: "card" }, /* @__PURE__ */ React.createElement("div", { className: "card-header" }, /* @__PURE__ */ React.createElement("span", { className: "step-num" }, "1"), "\u4ECE\u5267\u672C\u63D0\u53D6\u89D2\u8272\u4E0E\u573A\u666F"), /* @__PURE__ */ React.createElement("div", { className: "card-body" }, /* @__PURE__ */ React.createElement("p", { style: { fontSize: "13px", color: "var(--muted)", marginBottom: "12px" } }, "\u7CFB\u7EDF\u5C06\u81EA\u52A8\u5206\u6790\u5267\u672C\uFF0C\u63D0\u53D6\u6240\u6709\u89D2\u8272\u7684\u5916\u8C8C\u63CF\u8FF0\u3001\u573A\u666F\u8BBE\u5B9A\uFF0C\u5E76\u751F\u6210\u6587\u751F\u56FE\u63D0\u793A\u8BCD\u3002"), /* @__PURE__ */ React.createElement("div", { style: { display: "flex", gap: "8px", alignItems: "center", flexWrap: "wrap", marginBottom: "10px" } }, /* @__PURE__ */ React.createElement("select", { value: extractMode, onChange: (e) => setExtractMode(e.target.value), style: { minWidth: "160px" } }, /* @__PURE__ */ React.createElement("option", { value: "all" }, "\u5168\u91CF\u63D0\u53D6\uFF08\u5168\u7AE0\u8282\uFF09"), /* @__PURE__ */ React.createElement("option", { value: "chapter-range" }, "\u6309\u7AE0\u8282\u8303\u56F4\u63D0\u53D6")), extractMode === "chapter-range" && /* @__PURE__ */ React.createElement(React.Fragment, null, /* @__PURE__ */ React.createElement("span", { style: { fontSize: "12px", color: "var(--muted)" } }, "\u7AE0\u8282"), /* @__PURE__ */ React.createElement(
      "input",
      {
        type: "number",
        min: "1",
        max: Math.max(1, Array.isArray((_m = project == null ? void 0 : project.story) == null ? void 0 : _m.chapters) ? project.story.chapters.length : 1),
        value: extractChapterFrom,
        onChange: (e) => setExtractChapterFrom(e.target.value),
        style: { width: "80px" }
      }
    ), /* @__PURE__ */ React.createElement("span", { style: { fontSize: "12px", color: "var(--muted)" } }, "\u5230"), /* @__PURE__ */ React.createElement(
      "input",
      {
        type: "number",
        min: extractChapterFrom || 1,
        max: Math.max(1, Array.isArray((_n = project == null ? void 0 : project.story) == null ? void 0 : _n.chapters) ? project.story.chapters.length : 1),
        value: extractChapterTo,
        onChange: (e) => setExtractChapterTo(e.target.value),
        style: { width: "80px" }
      }
    ))), /* @__PURE__ */ React.createElement("div", { style: { fontSize: "11px", color: "var(--muted)", marginBottom: "8px" } }, extractMode === "all" ? "\u5168\u91CF\u63D0\u53D6\u4F1A\u91CD\u65B0\u5206\u6790\u5168\u7AE0\u8282\uFF0C\u5E76\u5237\u65B0\u76EE\u6807\u6E05\u5355\u3002" : "\u6309\u7AE0\u8282\u63D0\u53D6\u4F1A\u589E\u91CF\u5408\u5E76\u5230\u73B0\u6709\u7D20\u6750\u5E93\uFF1B\u5DF2\u5B58\u5728\u89D2\u8272/\u573A\u666F\u4E0D\u4F1A\u91CD\u590D\u5165\u5E93\u3002"), (assets == null ? void 0 : assets.last_extract_mode) && /* @__PURE__ */ React.createElement("div", { style: { fontSize: "11px", color: "var(--muted)", marginBottom: "8px" } }, "\u4E0A\u6B21\u63D0\u53D6\uFF1A", assets.last_extract_mode === "chapter-range" ? `\u6309\u7AE0\u8282\uFF08\u7B2C${((_o = assets == null ? void 0 : assets.last_extract_range) == null ? void 0 : _o.from) || "-"}-${((_p = assets == null ? void 0 : assets.last_extract_range) == null ? void 0 : _p.to) || "-"}\u7AE0\uFF09` : "\u5168\u91CF\u7AE0\u8282", Array.isArray(assets == null ? void 0 : assets.extracted_chapter_indices) && assets.extracted_chapter_indices.length > 0 ? ` \xB7 \u5DF2\u8986\u76D6\u7AE0\u8282\uFF1A${assets.extracted_chapter_indices.join("\u3001")}` : "", (assets == null ? void 0 : assets.last_extract_added) && typeof assets.last_extract_added === "object" ? ` \xB7 \u672C\u6B21\u65B0\u589E\uFF1A\u89D2\u8272${Number(assets.last_extract_added.characters || 0)}\uFF0C\u573A\u666F${Number(assets.last_extract_added.scenes || 0)}` : ""), loading && /* @__PURE__ */ React.createElement("div", { className: "loading-bar" }), /* @__PURE__ */ React.createElement("div", { style: { display: "flex", gap: "8px" } }, /* @__PURE__ */ React.createElement("button", { className: "btn btn-primary", onClick: extract, disabled: loading || !(project == null ? void 0 : project.story) }, loading ? "\u23F3 \u5206\u6790\u4E2D..." : "\u{1F50D} \u63D0\u53D6\u7D20\u6750"), assets && /* @__PURE__ */ React.createElement("button", { className: "btn btn-ghost", onClick: extract, disabled: loading }, "\u{1F504} \u91CD\u65B0\u63D0\u53D6")))), assets && onOpenTargetStudio && /* @__PURE__ */ React.createElement("div", { className: "card" }, /* @__PURE__ */ React.createElement("div", { className: "card-header" }, /* @__PURE__ */ React.createElement("span", { className: "step-num" }, "2"), "\u751F\u56FE\u76EE\u6807\u770B\u677F\uFF08\u6309\u5267\u60C5\u987A\u5E8F\uFF09"), /* @__PURE__ */ React.createElement("div", { className: "card-body" }, /* @__PURE__ */ React.createElement("div", { className: "model-config-hint", style: { marginBottom: "10px" } }, /* @__PURE__ */ React.createElement("div", { className: "left" }, /* @__PURE__ */ React.createElement("span", null, "\u{1F4D0}"), /* @__PURE__ */ React.createElement("span", null, "\u7EDF\u4E00\u753B\u5E45\uFF1A", aspectMeta.label, "\uFF08", aspectMeta.resolution, "\uFF09 \xB7 \u56FE\u7247\u8D28\u91CF\uFF1A", imageQuality.toUpperCase())), /* @__PURE__ */ React.createElement("div", { style: { display: "flex", gap: "8px", flexWrap: "wrap" } }, /* @__PURE__ */ React.createElement(
      "select",
      {
        value: outputAspect,
        disabled: savingAspect,
        onChange: (e) => saveOutputAspect(e.target.value),
        style: { minWidth: "140px", background: "var(--paper2)", border: "1px solid var(--border)", color: "var(--ink)", borderRadius: "6px", padding: "6px 10px", fontSize: "12px" }
      },
      OUTPUT_ASPECT_OPTIONS.map((opt) => /* @__PURE__ */ React.createElement("option", { key: opt.value, value: opt.value }, opt.label))
    ), /* @__PURE__ */ React.createElement(
      "select",
      {
        value: imageQuality,
        disabled: savingImageQuality,
        onChange: (e) => saveImageQuality(e.target.value),
        style: { minWidth: "160px", background: "var(--paper2)", border: "1px solid var(--border)", color: "var(--ink)", borderRadius: "6px", padding: "6px 10px", fontSize: "12px" }
      },
      /* @__PURE__ */ React.createElement("option", { value: "2k" }, "\u56FE\u7247\u8D28\u91CF\uFF1A2K"),
      /* @__PURE__ */ React.createElement("option", { value: "4k" }, "\u56FE\u7247\u8D28\u91CF\uFF1A4K\uFF08\u5931\u8D25\u81EA\u52A8\u964D\u7EA72K\uFF09")
    ), /* @__PURE__ */ React.createElement("button", { className: "btn btn-ghost btn-sm", onClick: onOpenApiSettings }, "\u6253\u5F00 API \u914D\u7F6E\u4E2D\u5FC3"))), /* @__PURE__ */ React.createElement("div", { className: "filter-bar" }, /* @__PURE__ */ React.createElement(
      "input",
      {
        placeholder: "\u641C\u7D22\u76EE\u6807\uFF08\u89D2\u8272/\u573A\u666F\uFF09...",
        value: filterText,
        onChange: (e) => setFilterText(e.target.value)
      }
    )), /* @__PURE__ */ React.createElement("div", { className: "tabs", style: { marginBottom: "12px" } }, /* @__PURE__ */ React.createElement("button", { className: `tab ${tab === "all" ? "active" : ""}`, onClick: () => setTab("all") }, "\u{1F4CB} \u5168\u90E8 (", goalCategoryCounts.all, ")"), /* @__PURE__ */ React.createElement("button", { className: `tab ${tab === "characters" ? "active" : ""}`, onClick: () => setTab("characters") }, "\u{1F464} \u89D2\u8272 (", goalCategoryCounts.characters, ")"), /* @__PURE__ */ React.createElement("button", { className: `tab ${tab === "scenes" ? "active" : ""}`, onClick: () => setTab("scenes") }, "\u{1F3DE}\uFE0F \u573A\u666F (", goalCategoryCounts.scenes, ")")), /* @__PURE__ */ React.createElement("div", { className: "goal-folder-explain" }, "\u4E09\u5C42\u56FA\u5B9A\uFF1A\u4EBA\u7269 / \u7AE0\u8282\uFF08\u542B\u5206\u955C\uFF09 / \u5F62\u8C61\uFF1B\u5207\u6362\u540E\u53EF\u7528\u201C\u7AE0\u8282\u5206\u955C / \u4EBA\u7269 / \u5F62\u8C61\u201D\u89C6\u56FE\u3002"), tab !== "scenes" && /* @__PURE__ */ React.createElement("div", { className: "goal-parent-switch" }, /* @__PURE__ */ React.createElement(
      "button",
      {
        className: `asset-filter-pill ${goalParentMode === "character" ? "active" : ""}`,
        onClick: () => setGoalParentMode("character")
      },
      "\u{1F464} \u4EBA\u7269\u4E3A\u7236"
    ), /* @__PURE__ */ React.createElement(
      "button",
      {
        className: `asset-filter-pill ${goalParentMode === "frame" ? "active" : ""}`,
        onClick: () => setGoalParentMode("frame")
      },
      "\u{1F3AC} \u7AE0\u8282/\u5206\u955C\u4E3A\u7236"
    )), tab !== "scenes" && /* @__PURE__ */ React.createElement("div", { className: "goal-explorer-shell" }, /* @__PURE__ */ React.createElement("div", { className: "goal-explorer-toolbar" }, /* @__PURE__ */ React.createElement("div", { className: "goal-explorer-breadcrumb" }, goalExplorerContext.breadcrumb.map((item) => /* @__PURE__ */ React.createElement(
      "button",
      {
        key: item.key,
        className: "goal-explorer-crumb",
        onClick: () => jumpGoalExplorer(item.level)
      },
      item.label
    ))), /* @__PURE__ */ React.createElement("div", { className: "goal-explorer-actions" }, /* @__PURE__ */ React.createElement("button", { className: "btn btn-ghost btn-sm", onClick: goGoalExplorerBack, disabled: !goalExplorerPath.length }, "\u4E0A\u4E00\u7EA7"), /* @__PURE__ */ React.createElement("button", { className: "btn btn-ghost btn-sm", onClick: () => setGoalExplorerPath([]), disabled: !goalExplorerPath.length }, "\u56DE\u5230\u6839\u76EE\u5F55"))), goalExplorerContext.level < 2 && /* @__PURE__ */ React.createElement("div", { className: "goal-explorer-folder-grid goal-os-folder-grid" }, goalExplorerContext.folders.map((folder) => /* @__PURE__ */ React.createElement(
      "div",
      {
        key: folder.key,
        className: "goal-explorer-folder-card goal-os-folder-card",
        onDoubleClick: () => openGoalFolder(folder),
        onClick: () => openGoalFolder(folder)
      },
      /* @__PURE__ */ React.createElement("div", { className: "os-folder-visual" }),
      /* @__PURE__ */ React.createElement("div", { className: "os-folder-title" }, folder.title),
      /* @__PURE__ */ React.createElement("div", { className: "os-folder-meta" }, folder.count, "\u4E2A\u5F62\u8C61"),
      !!folder.subtitle && /* @__PURE__ */ React.createElement("div", { className: "os-folder-subtitle" }, folder.subtitle)
    )), !goalExplorerContext.folders.length && /* @__PURE__ */ React.createElement("div", { style: { padding: "20px", border: "1px dashed var(--border)", borderRadius: "10px", textAlign: "center", color: "var(--muted)", fontSize: "12px" } }, "\u5F53\u524D\u76EE\u5F55\u6CA1\u6709\u53EF\u663E\u793A\u5185\u5BB9\u3002")), goalExplorerContext.level === 2 && /* @__PURE__ */ React.createElement("div", { className: "goal-folder-look-grid" }, goalExplorerContext.looks.map((goal) => /* @__PURE__ */ React.createElement(
      "div",
      {
        className: "goal-folder-look-card",
        key: goal.folderKey || goal.id,
        onDoubleClick: () => onOpenTargetStudio && onOpenTargetStudio(goal)
      },
      /* @__PURE__ */ React.createElement("div", { className: "goal-folder-look-body" }, /* @__PURE__ */ React.createElement("div", { className: "goal-folder-look-meta" }, /* @__PURE__ */ React.createElement("div", null, /* @__PURE__ */ React.createElement("span", { className: "goal-folder-look-label" }, "\u5F62\u8C61\uFF1A"), /* @__PURE__ */ React.createElement("span", null, goal.requiredLook || "\u57FA\u7840\u5F62\u8C61")), /* @__PURE__ */ React.createElement("div", null, /* @__PURE__ */ React.createElement("span", { className: "goal-folder-look-label" }, "\u53EF\u7528\u5206\u955C\uFF1A"), /* @__PURE__ */ React.createElement("span", null, goal.frameSeqs.length ? goal.frameSeqs.map((x) => `#${x}`).join("\u3001") : "\u672A\u7ED1\u5B9A\u5206\u955C")), /* @__PURE__ */ React.createElement("div", null, /* @__PURE__ */ React.createElement("span", { className: "goal-folder-look-label" }, "\u7AE0\u8282\uFF1A"), /* @__PURE__ */ React.createElement("span", null, goal.chapters.length ? goal.chapters.join("\u3001") : "\u672A\u5173\u8054")), /* @__PURE__ */ React.createElement("div", null, /* @__PURE__ */ React.createElement("span", { className: "goal-folder-look-label" }, "\u72B6\u6001\uFF1A"), /* @__PURE__ */ React.createElement("span", null, "\u5165\u5E93 ", goal.approved, " \xB7 \u5F85\u5B9A ", goal.draft))), /* @__PURE__ */ React.createElement("div", { className: "goal-folder-look-actions" }, goal.frameSeqs.length > 1 && /* @__PURE__ */ React.createElement("span", { className: "goal-folder-reuse-tag" }, "\u53EF\u590D\u7528"), /* @__PURE__ */ React.createElement("button", { className: "btn btn-primary btn-sm", onClick: () => onOpenTargetStudio && onOpenTargetStudio(goal) }, "\u8FDB\u5165\u521B\u4F5C\u9875")))
    )), !goalExplorerContext.looks.length && /* @__PURE__ */ React.createElement("div", { style: { padding: "20px", border: "1px dashed var(--border)", borderRadius: "10px", textAlign: "center", color: "var(--muted)", fontSize: "12px" } }, "\u5F53\u524D\u76EE\u5F55\u6CA1\u6709\u5F62\u8C61\u4EFB\u52A1\u3002"))), tab !== "characters" && !!sceneGoalCards.length && /* @__PURE__ */ React.createElement("div", { className: "goal-scene-board" }, /* @__PURE__ */ React.createElement("div", { className: "goal-scene-title" }, "\u573A\u666F\u76EE\u6807"), /* @__PURE__ */ React.createElement("div", { className: "goal-folder-look-grid" }, sceneGoalCards.map((goal) => /* @__PURE__ */ React.createElement("div", { className: "goal-folder-look-card", key: goal.id }, /* @__PURE__ */ React.createElement("div", { className: "goal-folder-look-body" }, /* @__PURE__ */ React.createElement("div", { className: "goal-folder-look-meta" }, /* @__PURE__ */ React.createElement("div", null, /* @__PURE__ */ React.createElement("span", { className: "goal-folder-look-label" }, "\u573A\u666F\uFF1A"), /* @__PURE__ */ React.createElement("span", null, goal.name)), /* @__PURE__ */ React.createElement("div", null, /* @__PURE__ */ React.createElement("span", { className: "goal-folder-look-label" }, "\u5206\u955C\uFF1A"), /* @__PURE__ */ React.createElement("span", null, goal.frameSeqs.length ? goal.frameSeqs.map((x) => `#${x}`).join("\u3001") : "\u672A\u5173\u8054")), /* @__PURE__ */ React.createElement("div", null, /* @__PURE__ */ React.createElement("span", { className: "goal-folder-look-label" }, "\u63CF\u8FF0\uFF1A"), /* @__PURE__ */ React.createElement("span", null, goal.requiredLook || "\u57FA\u7840\u573A\u666F"))), /* @__PURE__ */ React.createElement("div", { className: "goal-folder-look-actions" }, /* @__PURE__ */ React.createElement("button", { className: "btn btn-primary btn-sm", onClick: () => onOpenTargetStudio && onOpenTargetStudio(goal) }, "\u8FDB\u5165\u521B\u4F5C\u9875"))))))), tab !== "scenes" && !characterHierarchyRoots.length && /* @__PURE__ */ React.createElement("div", { style: { padding: "20px", border: "1px dashed var(--border)", borderRadius: "10px", textAlign: "center", color: "var(--muted)", fontSize: "12px" } }, "\u5F53\u524D\u7B5B\u9009\u4E0B\u6CA1\u6709\u89D2\u8272\u76EE\u6807\uFF0C\u8BF7\u5148\u63D0\u53D6\u7D20\u6750\u6216\u6E05\u7A7A\u641C\u7D22\u6761\u4EF6\u3002"), tab === "scenes" && !sceneGoalCards.length && /* @__PURE__ */ React.createElement("div", { style: { padding: "20px", border: "1px dashed var(--border)", borderRadius: "10px", textAlign: "center", color: "var(--muted)", fontSize: "12px" } }, "\u5F53\u524D\u7B5B\u9009\u4E0B\u6CA1\u6709\u573A\u666F\u76EE\u6807\uFF0C\u8BF7\u5148\u63D0\u53D6\u7D20\u6750\u6216\u6E05\u7A7A\u641C\u7D22\u6761\u4EF6\u3002"))), assets && !onOpenTargetStudio && /* @__PURE__ */ React.createElement("div", { className: "card" }, /* @__PURE__ */ React.createElement("div", { className: "card-header" }, /* @__PURE__ */ React.createElement("span", { className: "step-num" }, "2"), "\u63D0\u793A\u8BCD & \u56FE\u7247\u7BA1\u7406"), /* @__PURE__ */ React.createElement("div", { className: "card-body" }, /* @__PURE__ */ React.createElement("div", { className: "model-config-hint" }, /* @__PURE__ */ React.createElement("div", { className: "left" }, /* @__PURE__ */ React.createElement("span", null, imgApiKey ? "\u2705" : "\u26A0\uFE0F"), /* @__PURE__ */ React.createElement("span", null, imgApiKey ? "\u56FE\u7247\u6A21\u578B\u5DF2\u914D\u7F6E\uFF0C\u53EF\u76F4\u63A5\u751F\u56FE" : "\u56FE\u7247\u6A21\u578B\u672A\u914D\u7F6E\uFF0C\u751F\u56FE\u6309\u94AE\u5C06\u4E0D\u53EF\u7528")), /* @__PURE__ */ React.createElement("button", { className: "btn btn-ghost btn-sm", onClick: onOpenApiSettings }, "\u6253\u5F00 API \u914D\u7F6E\u4E2D\u5FC3")), /* @__PURE__ */ React.createElement("div", { className: "model-config-hint", style: { marginTop: "8px", marginBottom: "12px" } }, /* @__PURE__ */ React.createElement("div", { className: "left" }, /* @__PURE__ */ React.createElement("span", null, "\u{1F4D0}"), /* @__PURE__ */ React.createElement("span", null, "\u9879\u76EE\u7EDF\u4E00\u753B\u5E45\uFF1A", aspectMeta.label, "\uFF08", aspectMeta.resolution, "\uFF09 \xB7 \u56FE\u7247\u8D28\u91CF\uFF1A", imageQuality.toUpperCase())), /* @__PURE__ */ React.createElement("div", { style: { display: "flex", gap: "8px", flexWrap: "wrap" } }, /* @__PURE__ */ React.createElement(
      "select",
      {
        value: outputAspect,
        disabled: savingAspect,
        onChange: (e) => saveOutputAspect(e.target.value),
        style: {
          minWidth: "140px",
          background: "var(--paper2)",
          border: "1px solid var(--border)",
          color: "var(--ink)",
          borderRadius: "6px",
          padding: "6px 10px",
          fontSize: "12px"
        }
      },
      OUTPUT_ASPECT_OPTIONS.map((opt) => /* @__PURE__ */ React.createElement("option", { key: opt.value, value: opt.value }, opt.label))
    ), /* @__PURE__ */ React.createElement(
      "select",
      {
        value: imageQuality,
        disabled: savingImageQuality,
        onChange: (e) => saveImageQuality(e.target.value),
        style: {
          minWidth: "160px",
          background: "var(--paper2)",
          border: "1px solid var(--border)",
          color: "var(--ink)",
          borderRadius: "6px",
          padding: "6px 10px",
          fontSize: "12px"
        }
      },
      /* @__PURE__ */ React.createElement("option", { value: "2k" }, "\u56FE\u7247\u8D28\u91CF\uFF1A2K"),
      /* @__PURE__ */ React.createElement("option", { value: "4k" }, "\u56FE\u7247\u8D28\u91CF\uFF1A4K\uFF08\u5931\u8D25\u81EA\u52A8\u964D\u7EA72K\uFF09")
    ))), /* @__PURE__ */ React.createElement("div", { style: { fontSize: "12px", color: "var(--muted)", marginBottom: "10px" } }, "\u751F\u56FE\u9636\u6BB5\u786E\u5B9A\u753B\u5E45\u540E\uFF0C\u89D2\u8272\u56FE\u3001\u573A\u666F\u56FE\u3001\u540E\u7EED\u89C6\u9891\u63D0\u793A\u8BCD\u90FD\u4F1A\u6CBF\u7528\u540C\u4E00\u6BD4\u4F8B\uFF0C\u907F\u514D\u540E\u88C1\u5207\u548C\u8865\u8FB9\u3002"), /* @__PURE__ */ React.createElement("div", { className: "workbench-container" }, /* @__PURE__ */ React.createElement("div", { className: "workbench-config-panel" }, /* @__PURE__ */ React.createElement("h4", null, "\u2699\uFE0F \u914D\u7F6E"), /* @__PURE__ */ React.createElement("div", { style: { display: "grid", gridTemplateColumns: "repeat(auto-fit,minmax(160px,1fr))", gap: "8px", marginBottom: "12px" } }, /* @__PURE__ */ React.createElement("div", null, /* @__PURE__ */ React.createElement("div", { className: "vp-label" }, "\u5B9E\u4F53"), /* @__PURE__ */ React.createElement("select", { value: wbEntityId, onChange: (e) => setWbEntityId(e.target.value), style: { width: "100%" } }, wbEntities.map((e) => /* @__PURE__ */ React.createElement("option", { key: e.id, value: e.id }, e.label)))), /* @__PURE__ */ React.createElement("div", null, /* @__PURE__ */ React.createElement("div", { className: "vp-label" }, "\u5DE5\u4F5C\u6D41"), /* @__PURE__ */ React.createElement("select", { value: wbWorkflowType, onChange: (e) => setWbWorkflowType(e.target.value), style: { width: "100%" } }, /* @__PURE__ */ React.createElement("option", { value: "text_driven" }, "\u6587\u5B57\u9A71\u52A8"), /* @__PURE__ */ React.createElement("option", { value: "img2img" }, "\u56FE\u751F\u56FE"))), /* @__PURE__ */ React.createElement("div", null, /* @__PURE__ */ React.createElement("div", { className: "vp-label" }, "\u7D20\u6750\u7C7B\u578B"), /* @__PURE__ */ React.createElement("select", { value: wbAssetType, onChange: (e) => setWbAssetType(e.target.value), style: { width: "100%" } }, getWorkbenchTypeOptions(wbEntityId).map((opt) => /* @__PURE__ */ React.createElement("option", { key: opt.value, value: opt.value }, opt.label)))), /* @__PURE__ */ React.createElement("div", null, /* @__PURE__ */ React.createElement("div", { className: "vp-label" }, "\u6279\u91CF\u5F20\u6570"), /* @__PURE__ */ React.createElement("input", { type: "number", min: "1", max: "12", value: wbBatchSize, onChange: (e) => setWbBatchSize(e.target.value), style: { width: "100%" } }))), /* @__PURE__ */ React.createElement("div", { style: { fontSize: "12px", color: "var(--muted)" } }, "\u5F53\u524D\u5B9E\u4F53\uFF1A", (wbCurrentEntity == null ? void 0 : wbCurrentEntity.name) || wbEntityId || "\u672A\u9009\u62E9", " \xB7 \u6700\u8FD1\u4F1A\u8BDD ", (wbSessions || []).length, " \u6761")), /* @__PURE__ */ React.createElement("div", { className: "workbench-params-panel" }, /* @__PURE__ */ React.createElement("h4", null, "\u{1F39B}\uFE0F \u53C2\u6570"), /* @__PURE__ */ React.createElement("div", { style: { marginBottom: "12px" } }, /* @__PURE__ */ React.createElement("div", { style: { fontSize: "12px", fontWeight: 600, marginBottom: "6px", color: "var(--ink)" } }, "\u53C2\u8003\u56FE\uFF08\u5355\u56FE\uFF09"), /* @__PURE__ */ React.createElement("div", { style: { border: "1px dashed var(--border)", borderRadius: "8px", padding: "8px", background: "var(--paper2)" } }, !!((_q = wbRefImages[0]) == null ? void 0 : _q.url) && /* @__PURE__ */ React.createElement(
      "img",
      {
        src: wbRefImages[0].url.startsWith("http") || wbRefImages[0].url.startsWith("data:") ? wbRefImages[0].url : `${API}${wbRefImages[0].url}`,
        alt: "workbench-reference",
        style: { width: "100%", aspectRatio: "16 / 9", objectFit: "cover", borderRadius: "6px", marginBottom: "8px" }
      }
    ), /* @__PURE__ */ React.createElement("div", { style: { display: "flex", gap: "6px", flexWrap: "wrap" } }, /* @__PURE__ */ React.createElement(
      "button",
      {
        className: "btn btn-ghost btn-sm",
        onClick: () => {
          const input = document.createElement("input");
          input.type = "file";
          input.accept = "image/*";
          input.onchange = async (e) => {
            var _a2;
            const file = (_a2 = e.target.files) == null ? void 0 : _a2[0];
            if (!file) return;
            const result = await uploadReferenceImage(file);
            if (result) {
              setWbRefImages([result]);
              toast("\u53C2\u8003\u56FE\u5DF2\u8BBE\u7F6E\u4E3A\u5355\u56FE\u6A21\u5F0F", "success");
            }
          };
          input.click();
        },
        disabled: wbRefUploading
      },
      wbRefUploading ? "\u4E0A\u4F20\u4E2D..." : wbRefImages[0] ? "\u66F4\u6362\u53C2\u8003\u56FE" : "\u4E0A\u4F20\u53C2\u8003\u56FE"
    ), /* @__PURE__ */ React.createElement(
      "button",
      {
        className: "btn btn-ghost btn-sm",
        onClick: () => setWbRefImages([]),
        disabled: !wbRefImages[0]
      },
      "\u6E05\u9664\u53C2\u8003\u56FE"
    )), /* @__PURE__ */ React.createElement("div", { style: { fontSize: "11px", color: "var(--muted)", marginTop: "6px" } }, "\u5F53\u524D\u9636\u6BB5\u4EC5\u652F\u6301\u5355\u56FE\u53C2\u8003\uFF0C\u907F\u514D\u591A\u56FE\u6A21\u5F0F\u5F15\u5165\u4E0D\u7A33\u5B9A\u6D41\u7A0B\u3002"))), /* @__PURE__ */ React.createElement("div", { style: { marginBottom: "12px" } }, /* @__PURE__ */ React.createElement("div", { style: { display: "flex", justifyContent: "space-between", alignItems: "center", marginBottom: "6px" } }, /* @__PURE__ */ React.createElement(
      "button",
      {
        className: "btn btn-ghost btn-sm",
        onClick: () => setWbAdvancedOpen((v) => !v)
      },
      wbAdvancedOpen ? "\u25BE \u6536\u8D77\u9AD8\u7EA7\u53C2\u6570" : "\u25B8 \u5C55\u5F00\u9AD8\u7EA7\u53C2\u6570"
    ), /* @__PURE__ */ React.createElement(
      "button",
      {
        className: "btn btn-ghost btn-xs",
        onClick: () => {
          setWbSeed("");
          setWbCfgScale(7.5);
          setWbStrength(0.75);
          setWbNegativePrompt("");
        },
        style: { padding: "2px 8px", fontSize: "10px" }
      },
      "\u91CD\u7F6E"
    )), wbAdvancedOpen && /* @__PURE__ */ React.createElement("div", { className: "advanced-params-grid" }, /* @__PURE__ */ React.createElement("div", { className: "advanced-param-item" }, /* @__PURE__ */ React.createElement("div", { className: "advanced-param-label" }, /* @__PURE__ */ React.createElement("span", null, "\u79CD\u5B50"), /* @__PURE__ */ React.createElement("div", { className: "advanced-param-tip" }, "\u7559\u7A7A\u4E3A\u968F\u673A")), /* @__PURE__ */ React.createElement(
      "input",
      {
        type: "text",
        value: wbSeed,
        onChange: (e) => setWbSeed(e.target.value),
        placeholder: "\u968F\u673A\u79CD\u5B50",
        style: { width: "100%", fontSize: "12px" }
      }
    ), /* @__PURE__ */ React.createElement("div", { style: { display: "flex", gap: "4px", marginTop: "4px" } }, /* @__PURE__ */ React.createElement(
      "button",
      {
        className: "btn btn-ghost btn-xs",
        onClick: () => setWbSeed(""),
        style: { flex: 1, padding: "2px 4px", fontSize: "9px" }
      },
      "\u968F\u673A"
    ), /* @__PURE__ */ React.createElement(
      "button",
      {
        className: "btn btn-ghost btn-xs",
        onClick: () => setWbSeed(String(Math.floor(Math.random() * 1e9))),
        style: { flex: 1, padding: "2px 4px", fontSize: "9px" }
      },
      "\u751F\u6210"
    ))), /* @__PURE__ */ React.createElement("div", { className: "advanced-param-item" }, /* @__PURE__ */ React.createElement("div", { className: "advanced-param-label" }, /* @__PURE__ */ React.createElement("span", null, "CFG Scale"), /* @__PURE__ */ React.createElement("div", { className: "advanced-param-tip" }, "\u63D0\u793A\u8BCD\u6743\u91CD ", wbCfgScale)), /* @__PURE__ */ React.createElement(
      "input",
      {
        type: "range",
        min: "1",
        max: "20",
        step: "0.5",
        value: wbCfgScale,
        onChange: (e) => setWbCfgScale(parseFloat(e.target.value)),
        style: { width: "100%" }
      }
    ), /* @__PURE__ */ React.createElement("div", { style: { display: "flex", justifyContent: "space-between", fontSize: "10px", marginTop: "2px" } }, /* @__PURE__ */ React.createElement("span", null, "1.0"), /* @__PURE__ */ React.createElement("span", null, "\u9ED8\u8BA4 7.5"), /* @__PURE__ */ React.createElement("span", null, "20.0"))), /* @__PURE__ */ React.createElement("div", { className: "advanced-param-item" }, /* @__PURE__ */ React.createElement("div", { className: "advanced-param-label" }, /* @__PURE__ */ React.createElement("span", null, "\u5F3A\u5EA6"), /* @__PURE__ */ React.createElement("div", { className: "advanced-param-tip" }, "\u53C2\u8003\u56FE\u5F3A\u5EA6 ", wbStrength)), /* @__PURE__ */ React.createElement(
      "input",
      {
        type: "range",
        min: "0",
        max: "1",
        step: "0.05",
        value: wbStrength,
        onChange: (e) => setWbStrength(parseFloat(e.target.value)),
        style: { width: "100%" }
      }
    ), /* @__PURE__ */ React.createElement("div", { style: { display: "flex", justifyContent: "space-between", fontSize: "10px", marginTop: "2px" } }, /* @__PURE__ */ React.createElement("span", null, "0.0"), /* @__PURE__ */ React.createElement("span", null, "\u9ED8\u8BA4 0.75"), /* @__PURE__ */ React.createElement("span", null, "1.0")), /* @__PURE__ */ React.createElement("div", { style: { fontSize: "9px", color: "var(--muted)", textAlign: "center", marginTop: "2px" } }, wbStrength <= 0.3 ? "\u5F3A\u53D8\u5316" : wbStrength <= 0.7 ? "\u5E73\u8861" : "\u4FDD\u771F")), /* @__PURE__ */ React.createElement("div", { className: "advanced-param-item" }, /* @__PURE__ */ React.createElement("div", { className: "advanced-param-label" }, /* @__PURE__ */ React.createElement("span", null, "\u8D1F\u9762\u63D0\u793A\u8BCD"), /* @__PURE__ */ React.createElement("div", { className: "advanced-param-tip" }, "\u907F\u514D\u51FA\u73B0\u7684\u5185\u5BB9")), /* @__PURE__ */ React.createElement(
      "textarea",
      {
        value: wbNegativePrompt,
        onChange: (e) => setWbNegativePrompt(e.target.value),
        rows: 3,
        placeholder: "\u4F8B\u5982\uFF1A\u4E11\u964B\u3001\u7578\u5F62\u3001\u6A21\u7CCA...",
        style: { width: "100%", fontSize: "11px", resize: "vertical" }
      }
    )))), /* @__PURE__ */ React.createElement("div", { className: "workflow-specific-config" }, /* @__PURE__ */ React.createElement("div", { className: "vp-label" }, "\u989D\u5916\u7EA6\u675F\u63D0\u793A\u8BCD\uFF08\u53EF\u9009\uFF09"), /* @__PURE__ */ React.createElement(
      "textarea",
      {
        value: wbConstraintPrompt,
        onChange: (e) => setWbConstraintPrompt(e.target.value),
        placeholder: "\u4F8B\u5982\uFF1A\u4FDD\u6301\u53D1\u578B\u4E00\u81F4\u3001\u4E0D\u8981\u9053\u5177\u3001\u4FDD\u7559\u670D\u88C5\u4E3B\u8272...",
        rows: 3,
        style: { width: "100%", fontSize: "11px", resize: "vertical" }
      }
    ), /* @__PURE__ */ React.createElement("div", { style: { fontSize: "11px", color: "var(--muted)", marginTop: "6px" } }, "`img2img` \u6A21\u5F0F\u4F1A\u81EA\u52A8\u8BFB\u53D6\u4E0A\u9762\u7684\u5355\u53C2\u8003\u56FE\uFF1B`text_driven` \u6A21\u5F0F\u4E0D\u5F3A\u5236\u53C2\u8003\u56FE\u3002"))), /* @__PURE__ */ React.createElement("div", { className: "workbench-actions-panel" }, /* @__PURE__ */ React.createElement("h4", null, "\u{1F3AF} \u64CD\u4F5C"), /* @__PURE__ */ React.createElement("div", { style: { marginBottom: "12px" } }, /* @__PURE__ */ React.createElement("div", { className: "vp-label" }, "\u751F\u56FE\u63D0\u793A\u8BCD"), /* @__PURE__ */ React.createElement(
      "textarea",
      {
        value: wbPrompt,
        onChange: (e) => setWbPrompt(e.target.value),
        placeholder: "\u5728\u8FD9\u91CC\u5199\u672C\u8F6E\u62BD\u5361\u63D0\u793A\u8BCD\uFF08\u4E2D\u6587\uFF09...",
        rows: 3,
        style: { width: "100%", resize: "vertical", fontSize: "13px", lineHeight: "1.4" }
      }
    )), /* @__PURE__ */ React.createElement("div", { style: { marginBottom: "12px" } }, /* @__PURE__ */ React.createElement("div", { className: "vp-label" }, "AI \u5BF9\u8BDD\u751F\u6210\u63D0\u793A\u8BCD"), /* @__PURE__ */ React.createElement(
      "textarea",
      {
        value: wbAiAsk,
        onChange: (e) => setWbAiAsk(e.target.value),
        placeholder: "\u544A\u8BC9 AI \u4F60\u60F3\u6539\u6210\u4EC0\u4E48\u6548\u679C\uFF0C\u4F8B\u5982\uFF1A\u89D2\u8272\u7AD9\u5728\u96E8\u591C\u8DEF\u706F\u4E0B\uFF0C\u795E\u60C5\u575A\u5B9A\uFF0C\u955C\u5934\u8F7B\u5FAE\u63A8\u8FD1",
        rows: 3,
        style: { width: "100%", resize: "vertical", fontSize: "12px", lineHeight: "1.6" }
      }
    ), /* @__PURE__ */ React.createElement("div", { style: { display: "flex", gap: "8px", marginTop: "6px", flexWrap: "wrap" } }, /* @__PURE__ */ React.createElement("button", { className: "btn btn-ghost btn-sm", onClick: askImagePromptAssistant, disabled: wbAiLoading || !wbEntityId }, wbAiLoading ? "\u23F3 \u751F\u6210\u4E2D..." : "\u{1F916} \u8BA9 AI \u751F\u6210\u63D0\u793A\u8BCD"), wbAiSuggestedPrompt && /* @__PURE__ */ React.createElement(
      "button",
      {
        className: "btn btn-ghost btn-sm",
        onClick: () => {
          setWbPrompt(wbAiSuggestedPrompt);
          toast("\u5DF2\u81EA\u52A8\u586B\u5145\u5230\u751F\u56FE\u63D0\u793A\u8BCD", "success");
        }
      },
      "\u2935\uFE0F \u91C7\u7528\u5E76\u81EA\u52A8\u586B\u5145"
    )), wbAiSuggestedPrompt && /* @__PURE__ */ React.createElement(
      "textarea",
      {
        value: wbAiSuggestedPrompt,
        readOnly: true,
        rows: 4,
        style: { width: "100%", resize: "vertical", fontSize: "12px", lineHeight: "1.6", marginTop: "6px", background: "var(--paper2)" }
      }
    )), /* @__PURE__ */ React.createElement("div", { style: { display: "flex", gap: "8px", marginBottom: "16px", flexWrap: "wrap" } }, /* @__PURE__ */ React.createElement("button", { className: "btn btn-primary", disabled: wbGenLoading || !imgApiKey, onClick: generateWorkbenchSession }, wbGenLoading ? "\u23F3 \u751F\u6210\u4E2D..." : "\u{1F3AF} \u751F\u6210\u5019\u9009\u56FE"), /* @__PURE__ */ React.createElement("button", { className: "btn btn-ghost", onClick: () => toast('\u8BF7\u5728\u4E0B\u65B9\u4F1A\u8BDD\u5386\u53F2\u4E2D\u9009\u62E9\u4E00\u4E2A\u7ED3\u679C\uFF0C\u70B9\u51FB"\u8C03\u6574"\u6309\u94AE', "info") }, "\u270F\uFE0F \u8C03\u6574\u63D0\u793A\u8BCD\u518D\u751F\u6210"), /* @__PURE__ */ React.createElement("button", { className: "btn btn-ghost", onClick: () => {
      setWbSeed("");
      setWbCfgScale(7.5);
      setWbStrength(0.75);
      setWbNegativePrompt("");
      setWbConstraintPrompt("");
      toast("\u9AD8\u7EA7\u53C2\u6570\u5DF2\u91CD\u7F6E", "success");
    } }, "\u{1F9F9} \u6E05\u7A7A\u9AD8\u7EA7\u53C2\u6570")), /* @__PURE__ */ React.createElement("div", null, /* @__PURE__ */ React.createElement("div", { style: { display: "flex", justifyContent: "space-between", alignItems: "center", marginBottom: "8px" } }, /* @__PURE__ */ React.createElement("button", { className: "btn btn-ghost btn-sm", onClick: () => setWbHistoryOpen((v) => !v) }, wbHistoryOpen ? "\u25BE \u6536\u8D77\u4F1A\u8BDD\u5386\u53F2" : "\u25B8 \u5C55\u5F00\u4F1A\u8BDD\u5386\u53F2"), /* @__PURE__ */ React.createElement("div", { style: { fontSize: "11px", color: "var(--muted)" } }, "\u6700\u8FD1 ", (wbSessions || []).length, " \u6761")), !!wbSessions.length && wbHistoryOpen && /* @__PURE__ */ React.createElement("div", { style: { maxHeight: "300px", overflow: "auto", paddingRight: "4px" } }, wbSessions.slice(0, 4).map((sess) => /* @__PURE__ */ React.createElement("div", { key: sess.session_id, style: { border: "1px solid var(--border)", borderRadius: "8px", padding: "8px", marginBottom: "8px", background: "white" } }, /* @__PURE__ */ React.createElement("div", { style: { display: "flex", gap: "8px", flexWrap: "wrap", marginBottom: "6px", fontSize: "11px", color: "var(--muted)" } }, /* @__PURE__ */ React.createElement("span", { style: { fontFamily: "JetBrains Mono, monospace" } }, sess.session_id.slice(0, 8), "..."), /* @__PURE__ */ React.createElement("span", null, sess.workflow_type || "text_driven"), sess.asset_type && /* @__PURE__ */ React.createElement("span", null, "\u7C7B\u578B ", sess.asset_type), sess.outfit_label && /* @__PURE__ */ React.createElement("span", null, "\u88C5\u626E ", sess.outfit_label)), /* @__PURE__ */ React.createElement("div", { style: { display: "grid", gridTemplateColumns: "repeat(auto-fill,minmax(150px,1fr))", gap: "8px" } }, (sess.results || []).map((r) => {
      const rUrl = (r == null ? void 0 : r.url) ? String(r.url).startsWith("http") ? r.url : `${API}${r.url}` : "";
      const rk = `${sess.session_id}:${r.id}`;
      return /* @__PURE__ */ React.createElement("div", { key: r.id, style: { border: "1px solid var(--border)", borderRadius: "6px", overflow: "hidden", background: "var(--paper2)" } }, rUrl ? /* @__PURE__ */ React.createElement("img", { src: rUrl, alt: r.asset_id || r.id, style: { width: "100%", aspectRatio: "16 / 9", objectFit: "cover" } }) : /* @__PURE__ */ React.createElement("div", { style: { height: "90px", display: "grid", placeItems: "center", color: "var(--muted)" } }, "\u5931\u8D25"), /* @__PURE__ */ React.createElement("div", { style: { padding: "6px" } }, /* @__PURE__ */ React.createElement("div", { style: { fontSize: "10px", fontFamily: "JetBrains Mono, monospace" } }, r.asset_id || r.id), /* @__PURE__ */ React.createElement("div", { style: { fontSize: "10px", color: "var(--muted)", marginBottom: "4px" } }, "\u72B6\u6001\uFF1A", r.status || "draft"), /* @__PURE__ */ React.createElement("div", { style: { display: "flex", gap: "4px", flexWrap: "wrap" } }, /* @__PURE__ */ React.createElement("button", { className: "btn btn-ghost btn-sm", disabled: !rUrl, onClick: () => updateWorkbenchResultStatus(wbEntityId, sess.session_id, r.id, "approved") }, "\u6279\u51C6"), /* @__PURE__ */ React.createElement("button", { className: "btn btn-ghost btn-sm", disabled: !rUrl, onClick: () => updateWorkbenchResultStatus(wbEntityId, sess.session_id, r.id, "rejected") }, "\u6DD8\u6C70"), /* @__PURE__ */ React.createElement("button", { className: "btn btn-ghost btn-sm", disabled: !rUrl || wbContinueLoading[rk], onClick: () => continueWorkbenchResult(wbEntityId, sess.session_id, r.id) }, wbContinueLoading[rk] ? "\u7EE7\u7EED\u4E2D..." : "\u57FA\u4E8E\u6B64\u7EE7\u7EED"), /* @__PURE__ */ React.createElement("button", { className: "btn btn-ghost btn-sm", disabled: !rUrl, onClick: () => {
        var _a2;
        return triggerRegenerateWithPrompt(sess.session_id, r.id, r.prompt || ((_a2 = sess.recipe) == null ? void 0 : _a2.prompt) || "");
      } }, "\u8C03\u6574"))));
    }))))), !wbSessions.length && /* @__PURE__ */ React.createElement("div", { style: { padding: "12px", border: "1px dashed var(--border)", borderRadius: "8px", fontSize: "12px", color: "var(--muted)", textAlign: "center" } }, '\u8BE5\u5B9E\u4F53\u6682\u65E0\u4F1A\u8BDD\u8BB0\u5F55\u3002\u586B\u5199\u63D0\u793A\u8BCD\u540E\u70B9\u51FB"\u751F\u6210\u5019\u9009\u56FE"\u5F00\u59CB\u8FED\u4EE3\u3002'), !!wbSessions.length && !wbHistoryOpen && /* @__PURE__ */ React.createElement("div", { style: { padding: "8px 10px", border: "1px dashed var(--border)", borderRadius: "8px", fontSize: "12px", color: "var(--muted)", textAlign: "center" } }, "\u5DF2\u6298\u53E0\u4F1A\u8BDD\u5386\u53F2\uFF0C\u53EF\u968F\u65F6\u5C55\u5F00\u67E5\u770B\u548C\u7EE7\u7EED\u8FED\u4EE3\u3002")))), wbRegenModalOpen && wbRegenTarget && /* @__PURE__ */ React.createElement("div", { style: {
      position: "fixed",
      top: 0,
      left: 0,
      right: 0,
      bottom: 0,
      background: "rgba(0,0,0,0.5)",
      display: "grid",
      placeItems: "center",
      zIndex: 1e3
    } }, /* @__PURE__ */ React.createElement("div", { style: {
      background: "white",
      borderRadius: "12px",
      padding: "20px",
      width: "90%",
      maxWidth: "500px",
      boxShadow: "0 10px 30px rgba(0,0,0,0.2)"
    } }, /* @__PURE__ */ React.createElement("div", { style: { display: "flex", justifyContent: "space-between", alignItems: "center", marginBottom: "12px" } }, /* @__PURE__ */ React.createElement("h3", { style: { margin: 0 } }, "\u270F\uFE0F \u8C03\u6574\u63D0\u793A\u8BCD\u518D\u751F\u6210"), /* @__PURE__ */ React.createElement(
      "button",
      {
        className: "btn btn-ghost btn-sm",
        onClick: () => {
          setWbRegenModalOpen(false);
          setWbRegenTarget(null);
          setWbRegenNewPrompt("");
        }
      },
      "\xD7"
    )), /* @__PURE__ */ React.createElement("div", { style: { marginBottom: "12px" } }, /* @__PURE__ */ React.createElement("div", { style: { fontSize: "12px", color: "var(--muted)", marginBottom: "4px" } }, "\u4F1A\u8BDDID"), /* @__PURE__ */ React.createElement("div", { style: { fontFamily: "monospace", fontSize: "11px", background: "var(--paper)", padding: "8px", borderRadius: "6px" } }, (_r = wbRegenTarget.sessionId) == null ? void 0 : _r.slice(0, 16), "...")), /* @__PURE__ */ React.createElement("div", { style: { marginBottom: "16px" } }, /* @__PURE__ */ React.createElement("div", { style: { fontSize: "12px", color: "var(--muted)", marginBottom: "4px" } }, "\u5F53\u524D\u63D0\u793A\u8BCD"), /* @__PURE__ */ React.createElement("div", { style: { fontSize: "13px", padding: "8px", background: "var(--paper2)", borderRadius: "6px", marginBottom: "8px" } }, wbRegenTarget.currentPrompt || "(\u65E0)"), /* @__PURE__ */ React.createElement("div", { style: { fontSize: "12px", color: "var(--muted)", marginBottom: "4px" } }, "\u65B0\u63D0\u793A\u8BCD"), /* @__PURE__ */ React.createElement(
      "textarea",
      {
        value: wbRegenNewPrompt,
        onChange: (e) => setWbRegenNewPrompt(e.target.value),
        placeholder: "\u8F93\u5165\u65B0\u7684\u63D0\u793A\u8BCD...",
        rows: 4,
        style: { width: "100%", fontSize: "13px", padding: "10px", borderRadius: "8px", border: "1px solid var(--border)", resize: "vertical" },
        autoFocus: true
      }
    )), /* @__PURE__ */ React.createElement("div", { style: { display: "flex", gap: "8px", justifyContent: "flex-end" } }, /* @__PURE__ */ React.createElement(
      "button",
      {
        className: "btn btn-ghost",
        onClick: () => {
          setWbRegenModalOpen(false);
          setWbRegenTarget(null);
          setWbRegenNewPrompt("");
        }
      },
      "\u53D6\u6D88"
    ), /* @__PURE__ */ React.createElement(
      "button",
      {
        className: "btn btn-primary",
        onClick: executeRegenerateWithPrompt,
        disabled: !wbRegenNewPrompt.trim()
      },
      "\u786E\u8BA4\u8C03\u6574\u5E76\u751F\u6210"
    )))), /* @__PURE__ */ React.createElement("div", { className: "filter-bar" }, /* @__PURE__ */ React.createElement(
      "input",
      {
        placeholder: "\u641C\u7D22\u89D2\u8272/\u573A\u666F...",
        value: filterText,
        onChange: (e) => setFilterText(e.target.value)
      }
    )), /* @__PURE__ */ React.createElement("div", { className: "tabs" }, /* @__PURE__ */ React.createElement("button", { className: `tab ${tab === "all" ? "active" : ""}`, onClick: () => setTab("all") }, "\u{1F4CB} \u5168\u90E8"), /* @__PURE__ */ React.createElement("button", { className: `tab ${tab === "characters" ? "active" : ""}`, onClick: () => setTab("characters") }, "\u{1F464} \u89D2\u8272 (", chars.length, ")"), /* @__PURE__ */ React.createElement("button", { className: `tab ${tab === "scenes" ? "active" : ""}`, onClick: () => setTab("scenes") }, "\u{1F3DE}\uFE0F \u573A\u666F (", scenes.length, ")")), tab !== "scenes" && /* @__PURE__ */ React.createElement(React.Fragment, null, /* @__PURE__ */ React.createElement("div", { className: "asset-workflow-board" }, /* @__PURE__ */ React.createElement("div", { className: "workflow-item" }, /* @__PURE__ */ React.createElement("b", null, "1. \u4E0A\u4F20\u521D\u59CB\u4EBA\u7269\u56FE"), /* @__PURE__ */ React.createElement("p", null, "\u5148\u628A\u4F60\u6EE1\u610F\u7684\u89D2\u8272\u56FE\u653E\u5165\u4E3B\u53C2\u8003\u69FD\u4F4D\uFF0C\u4F5C\u4E3A\u540E\u7EED\u8FED\u4EE3\u951A\u70B9\u3002")), /* @__PURE__ */ React.createElement("div", { className: "workflow-item" }, /* @__PURE__ */ React.createElement("b", null, "2. \u5BF9\u7167\u89D2\u8272\u8BBE\u5B9A\u6807\u51C6"), /* @__PURE__ */ React.createElement("p", null, "\u8BBE\u5B9A\u9875\u63D0\u793A\u8BCD\u7528\u4E8E\u5224\u5B9A\u5019\u9009\u56FE\u662F\u5426\u7B26\u5408\u89D2\u8272\u5F62\u8C61\uFF0C\u800C\u4E0D\u662F\u5F3A\u5236\u9010\u5B57\u7167\u6284\u3002")), /* @__PURE__ */ React.createElement("div", { className: "workflow-item" }, /* @__PURE__ */ React.createElement("b", null, "3. \u5355\u56FE\u8FED\u4EE3\u62BD\u5361"), /* @__PURE__ */ React.createElement("p", null, "\u57FA\u4E8E\u63D0\u793A\u8BCD\u4E0E\u5355\u53C2\u8003\u56FE\u6301\u7EED\u8FED\u4EE3\uFF0C\u6EE1\u610F\u540E\u6279\u51C6\u5E76\u81EA\u52A8\u5199\u5165\u8D44\u4EA7\u5E93\u3002")), /* @__PURE__ */ React.createElement("div", { className: "workflow-item" }, /* @__PURE__ */ React.createElement("b", null, "4. \u518D\u505A\u5206\u955C\u9501\u5B9A"), /* @__PURE__ */ React.createElement("p", null, "\u4ECE\u8D44\u4EA7\u5E93\u9501\u5B9A\u5355\u5F20\u4E3B\u53C2\u8003\uFF0C\u540E\u7EED\u5206\u955C\u548C\u89C6\u9891\u751F\u6210\u7EDF\u4E00\u5F15\u7528\u3002"))), /* @__PURE__ */ React.createElement("div", { style: { fontSize: "11px", color: "var(--muted)", marginBottom: "10px" } }, "\u8BF4\u660E\uFF1A\u5F53\u524D\u9636\u6BB5\u5173\u95ED\u591A\u56FE\u53C2\u8003\u6A21\u5F0F\uFF0C\u907F\u514D 9/16 \u5BAB\u683C\u6D41\u7A0B\u5F71\u54CD\u5355\u5411\u6D41\u6C34\u7EBF\u7A33\u5B9A\u6027\u3002"), /* @__PURE__ */ React.createElement("div", { className: "assets-grid" }, filteredChars.map((char) => {
      var _a2, _b2, _c2, _d2;
      const cp = charPrompts.find((p) => p.character_id === char.id);
      const charNameSafe = char.name.replace(/\//g, "_").replace(/\\/g, "_").replace(/ /g, "_");
      const sheetPrompt = buildCharacterSheetPrompt(char, cp, outputAspect);
      const sheetPromptBrief = String(sheetPrompt || "").replace(/\s+/g, " ").trim().slice(0, 110);
      const charMainUrl = getImageSlotUrl(images, "characters", char.id, "main");
      const charApprovedAssets = getApprovedAssets(lockAssets, "characters", char.id);
      const charLockPickerKey = `characters:${char.id}`;
      const charCurrentLock = ((_a2 = imageLocks == null ? void 0 : imageLocks.characters) == null ? void 0 : _a2[char.id]) || "";
      const charSlotValues = ["main", "front", "side", "back"];
      const charPickerValue = (_b2 = lockPickers[charLockPickerKey]) != null ? _b2 : charCurrentLock && !charSlotValues.includes(charCurrentLock) ? charCurrentLock : "";
      return /* @__PURE__ */ React.createElement("div", { className: "asset-card", key: char.id }, /* @__PURE__ */ React.createElement("div", { className: "asset-card-head" }, /* @__PURE__ */ React.createElement("span", { style: { fontSize: "18px" } }, "\u{1F464}"), /* @__PURE__ */ React.createElement("h4", null, char.name), /* @__PURE__ */ React.createElement("span", { className: "asset-type-tag tag-char" }, char.role)), /* @__PURE__ */ React.createElement("div", { className: "asset-card-body" }, /* @__PURE__ */ React.createElement("div", { className: "asset-card-layout" }, /* @__PURE__ */ React.createElement("div", null, /* @__PURE__ */ React.createElement("div", { className: "asset-desc" }, char.appearance), /* @__PURE__ */ React.createElement("div", { className: "sheet-prompt-wrap" }, /* @__PURE__ */ React.createElement("div", { className: "label" }, "\u89D2\u8272\u8BBE\u5B9A\u9875\u63D0\u793A\u8BCD\uFF08\u4F5C\u4E3A\u5224\u5B9A\u6807\u51C6\uFF09"), /* @__PURE__ */ React.createElement("div", { style: { fontSize: "11px", color: "var(--muted)", marginBottom: "6px" } }, "\u7528\u5B83\u6765\u5224\u65AD\u5019\u9009\u56FE\u662F\u5426\u7B26\u5408\u5267\u672C\u4EBA\u7269\u8BBE\u5B9A\uFF0C\u4E0D\u8981\u6C42\u9010\u5B57\u5F53\u4F5C\u751F\u56FE\u6307\u4EE4\u3002"), /* @__PURE__ */ React.createElement("div", { style: { fontSize: "12px", lineHeight: "1.5", color: "var(--ink)", background: "var(--paper2)", border: "1px solid var(--border)", borderRadius: "6px", padding: "8px 10px" } }, sheetPromptBrief, sheetPrompt.length > 110 ? " ..." : ""), /* @__PURE__ */ React.createElement("div", { className: "compact-actions" }, /* @__PURE__ */ React.createElement(
        "button",
        {
          className: "btn btn-ghost btn-sm",
          onClick: () => copyText(sheetPrompt, "\u8BBE\u5B9A\u9875\u63D0\u793A\u8BCD\u5DF2\u590D\u5236")
        },
        "\u{1F4CB} \u590D\u5236\u8BBE\u5B9A\u9875\u63D0\u793A\u8BCD"
      ), /* @__PURE__ */ React.createElement(
        "button",
        {
          className: "btn btn-sm",
          disabled: genLoading[`char_threeview_${char.id}`] || !imgApiKey || !charMainUrl,
          onClick: () => generateCharacterThreeView(char, cp, charMainUrl),
          title: charMainUrl ? "\u57FA\u4E8E\u4E3B\u53C2\u8003\u56FE + \u4E09\u89C6\u56FE\u6A21\u677F\u751F\u6210\u5019\u9009\u56FE" : "\u8BF7\u5148\u4E0A\u4F20\u4E3B\u53C2\u8003\u56FE"
        },
        genLoading[`char_threeview_${char.id}`] ? "\u23F3" : "\u{1F9E9}",
        " \u751F\u6210\u4E09\u89C6\u56FE"
      ), /* @__PURE__ */ React.createElement(
        "button",
        {
          className: "btn btn-ghost btn-sm",
          onClick: () => setSheetPromptExpanded((prev) => ({ ...prev, [char.id]: !prev[char.id] }))
        },
        sheetPromptExpanded[char.id] ? "\u6536\u8D77\u6807\u51C6" : "\u5C55\u5F00\u6807\u51C6"
      )), sheetPromptExpanded[char.id] && /* @__PURE__ */ React.createElement("div", { style: { marginTop: "6px" } }, /* @__PURE__ */ React.createElement(
        CopyBox,
        {
          text: sheetPrompt,
          compact: true,
          hint: "\u70B9\u51FB\u590D\u5236\uFF08\u6846\u5185\u53EF\u6EDA\u52A8\uFF09"
        }
      )))), /* @__PURE__ */ React.createElement("div", { className: "img-slots" }, /* @__PURE__ */ React.createElement(
        CharImgSlot,
        {
          charId: char.id,
          charName: charNameSafe,
          view: "main",
          viewLabel: "\u4E3B\u53C2\u8003",
          imgUrl: charMainUrl,
          onUpload: () => pickAndUpload("characters", char.id, "main"),
          isMain: true,
          isLocked: isSlotLocked({
            images,
            assets: lockAssets,
            category: "characters",
            itemId: char.id,
            slot: "main",
            lockValue: (_c2 = imageLocks == null ? void 0 : imageLocks.characters) == null ? void 0 : _c2[char.id]
          }),
          onLock: () => lockReferenceImage("characters", char.id, { slot: "main" }),
          outputAspect
        }
      ), /* @__PURE__ */ React.createElement("div", { style: { fontSize: "11px", color: "var(--muted)", textAlign: "center", marginTop: "2px" } }, "\u5F53\u524D\u9501\u5B9A\uFF1A", getLockDisplayText({
        assets: lockAssets,
        category: "characters",
        itemId: char.id,
        lockValue: (_d2 = imageLocks == null ? void 0 : imageLocks.characters) == null ? void 0 : _d2[char.id]
      })), /* @__PURE__ */ React.createElement("div", { style: { marginTop: "8px", borderTop: "1px dashed var(--border)", paddingTop: "8px" } }, /* @__PURE__ */ React.createElement("div", { style: { fontSize: "11px", color: "var(--muted)", marginBottom: "4px" } }, "\u4ECE\u8D44\u4EA7\u5E93\u9501\u5B9A\uFF08\u5355\u56FE\uFF09"), /* @__PURE__ */ React.createElement("div", { style: { display: "flex", gap: "6px", alignItems: "center" } }, /* @__PURE__ */ React.createElement(
        "select",
        {
          value: charPickerValue,
          onChange: (e) => setLockPickers((prev) => ({ ...prev, [charLockPickerKey]: e.target.value })),
          style: {
            flex: 1,
            minWidth: "0",
            background: "var(--paper2)",
            border: "1px solid var(--border)",
            color: "var(--ink)",
            borderRadius: "6px",
            padding: "6px 8px",
            fontSize: "11px"
          }
        },
        /* @__PURE__ */ React.createElement("option", { value: "" }, "\u9009\u62E9\u5DF2\u6279\u51C6\u7D20\u6750"),
        charApprovedAssets.map((item) => /* @__PURE__ */ React.createElement("option", { key: item.asset_id, value: item.asset_id }, formatApprovedAssetLabel(item)))
      ), /* @__PURE__ */ React.createElement(
        "button",
        {
          className: "btn btn-ghost btn-sm",
          disabled: !charPickerValue,
          onClick: () => lockReferenceImage("characters", char.id, { assetId: charPickerValue })
        },
        "\u{1F512}\u9501\u5B9A"
      ), /* @__PURE__ */ React.createElement(
        "button",
        {
          className: "btn btn-ghost btn-sm",
          disabled: !charCurrentLock,
          onClick: () => lockReferenceImage("characters", char.id, {})
        },
        "\u53D6\u6D88"
      )))))));
    }))), tab !== "characters" && /* @__PURE__ */ React.createElement("div", { className: "assets-grid" }, filteredScenes.map((scene) => {
      var _a2, _b2, _c2, _d2;
      const sp = scenePrompts.find((p) => p.scene_id === scene.id);
      const imgUrl = getImageSlotUrl(images, "scenes", scene.id, "main");
      const sceneNameSafe = scene.name.replace(/\//g, "_").replace(/\\/g, "_").replace(/ /g, "_");
      const sceneApprovedAssets = getApprovedAssets(lockAssets, "scenes", scene.id);
      const sceneLockPickerKey = `scenes:${scene.id}`;
      const sceneCurrentLock = ((_a2 = imageLocks == null ? void 0 : imageLocks.scenes) == null ? void 0 : _a2[scene.id]) || "";
      const scenePickerValue = (_b2 = lockPickers[sceneLockPickerKey]) != null ? _b2 : sceneCurrentLock && sceneCurrentLock !== "main" ? sceneCurrentLock : "";
      return /* @__PURE__ */ React.createElement("div", { className: "asset-card", key: scene.id }, /* @__PURE__ */ React.createElement("div", { className: "asset-card-head" }, /* @__PURE__ */ React.createElement("span", { style: { fontSize: "18px" } }, "\u{1F3DE}\uFE0F"), /* @__PURE__ */ React.createElement("h4", null, scene.name), /* @__PURE__ */ React.createElement("span", { className: "asset-type-tag tag-scene" }, scene.type)), /* @__PURE__ */ React.createElement("div", { className: "asset-card-body" }, /* @__PURE__ */ React.createElement("div", { className: "asset-desc" }, scene.description), scene.mood && /* @__PURE__ */ React.createElement("div", { style: { fontSize: "11px", color: "var(--muted)", marginBottom: "8px" } }, "\u6C1B\u56F4\uFF1A", scene.mood), sp && /* @__PURE__ */ React.createElement(React.Fragment, null, /* @__PURE__ */ React.createElement(CopyBox, { text: sp.prompt }), sp.composition_note && /* @__PURE__ */ React.createElement("div", { style: { fontSize: "11px", color: "var(--muted)", marginTop: "6px" } }, "\u{1F4A1} ", sp.composition_note), /* @__PURE__ */ React.createElement("div", { style: { marginTop: "6px", display: "flex", gap: "5px", flexWrap: "wrap" } }, /* @__PURE__ */ React.createElement(
        "button",
        {
          className: "btn btn-ghost btn-sm",
          disabled: regenLoading[`scene_${scene.id}_`],
          onClick: () => regenPrompt("scene", scene.id, null)
        },
        regenLoading[`scene_${scene.id}_`] ? "\u23F3" : "\u{1F504}",
        " \u91CD\u65B0\u751F\u6210"
      ), imgApiKey && /* @__PURE__ */ React.createElement(
        "button",
        {
          className: "btn btn-sm",
          disabled: genLoading[`scene_${scene.id}`],
          onClick: () => generateSceneImg(scene.id),
          style: { background: "linear-gradient(135deg,#6a1b9a,#1565c0)", color: "white", border: "none" }
        },
        genLoading[`scene_${scene.id}`] ? "\u23F3" : "\u{1F3A8}",
        " \u751F\u6210\u573A\u666F\u56FE"
      ))), /* @__PURE__ */ React.createElement(
        SceneImgSlot,
        {
          sceneId: scene.id,
          sceneName: sceneNameSafe,
          imgUrl,
          onUpload: () => pickAndUpload("scenes", scene.id, null),
          isLocked: isSlotLocked({
            images,
            assets: lockAssets,
            category: "scenes",
            itemId: scene.id,
            slot: "main",
            lockValue: (_c2 = imageLocks == null ? void 0 : imageLocks.scenes) == null ? void 0 : _c2[scene.id]
          }),
          onLock: () => lockReferenceImage("scenes", scene.id, { slot: "main" }),
          outputAspect
        }
      ), /* @__PURE__ */ React.createElement("div", { style: { fontSize: "11px", color: "var(--muted)", marginTop: "4px" } }, "\u5F53\u524D\u9501\u5B9A\uFF1A", getLockDisplayText({
        assets: lockAssets,
        category: "scenes",
        itemId: scene.id,
        lockValue: (_d2 = imageLocks == null ? void 0 : imageLocks.scenes) == null ? void 0 : _d2[scene.id]
      })), /* @__PURE__ */ React.createElement("div", { style: { marginTop: "8px", borderTop: "1px dashed var(--border)", paddingTop: "8px" } }, /* @__PURE__ */ React.createElement("div", { style: { fontSize: "11px", color: "var(--muted)", marginBottom: "4px" } }, "\u4ECE\u8D44\u4EA7\u5E93\u9501\u5B9A\uFF08\u63A8\u8350\uFF09"), /* @__PURE__ */ React.createElement("div", { style: { display: "flex", gap: "6px", alignItems: "center" } }, /* @__PURE__ */ React.createElement(
        "select",
        {
          value: scenePickerValue,
          onChange: (e) => setLockPickers((prev) => ({ ...prev, [sceneLockPickerKey]: e.target.value })),
          style: {
            flex: 1,
            minWidth: "0",
            background: "var(--paper2)",
            border: "1px solid var(--border)",
            color: "var(--ink)",
            borderRadius: "6px",
            padding: "6px 8px",
            fontSize: "11px"
          }
        },
        /* @__PURE__ */ React.createElement("option", { value: "" }, "\u9009\u62E9\u5DF2\u6279\u51C6\u7D20\u6750"),
        sceneApprovedAssets.map((item) => /* @__PURE__ */ React.createElement("option", { key: item.asset_id, value: item.asset_id }, formatApprovedAssetLabel(item)))
      ), /* @__PURE__ */ React.createElement(
        "button",
        {
          className: "btn btn-ghost btn-sm",
          disabled: !scenePickerValue,
          onClick: () => lockReferenceImage("scenes", scene.id, { assetId: scenePickerValue })
        },
        "\u{1F512}\u9501\u5B9A"
      ), /* @__PURE__ */ React.createElement(
        "button",
        {
          className: "btn btn-ghost btn-sm",
          disabled: !sceneCurrentLock,
          onClick: () => lockReferenceImage("scenes", scene.id, {})
        },
        "\u53D6\u6D88"
      )))));
    })))));
  }
  function targetStudioParseChapterIndex(value) {
    const raw = String(value || "");
    const match = raw.match(/第\s*(\d+)\s*章/);
    if (match) return Number(match[1] || 0) || Number.MAX_SAFE_INTEGER;
    const num = raw.match(/\d+/);
    if (num) return Number(num[0] || 0) || Number.MAX_SAFE_INTEGER;
    return Number.MAX_SAFE_INTEGER;
  }
  function targetStudioNormalizeAssetUrl(url, apiBase) {
    const u = String(url || "").trim();
    if (!u) return "";
    return u.startsWith("http") || u.startsWith("data:") ? u : `${apiBase}${u}`;
  }
  function targetStudioGetFrameText(frame) {
    const promptObj = frame == null ? void 0 : frame.video_prompt;
    const fullPrompt = typeof promptObj === "string" ? promptObj : String((promptObj == null ? void 0 : promptObj.full_prompt) || "");
    return `${String((frame == null ? void 0 : frame.scene_description) || "")} ${fullPrompt}`.replace(/\s+/g, " ").trim();
  }
  function targetStudioExtractFrameLookCue(frame) {
    const text = targetStudioGetFrameText(frame);
    if (!text) return "";
    const cues = [];
    const seen = /* @__PURE__ */ new Set();
    const addCue = (value) => {
      const t = String(value || "").trim();
      if (!t || seen.has(t)) return;
      seen.add(t);
      cues.push(t);
    };
    const wearPatterns = [
      /穿着([^，。；,.]{1,16})/,
      /身穿([^，。；,.]{1,16})/,
      /换上([^，。；,.]{1,16})/,
      /穿着?了([^，。；,.]{1,16})/
    ];
    wearPatterns.forEach((rule) => {
      const m = text.match(rule);
      if (m == null ? void 0 : m[1]) addCue(m[1]);
    });
    const keywordList = [
      "\u665A\u793C\u670D",
      "\u767D\u8272\u88D9\u5B50",
      "\u8FDE\u8863\u88D9",
      "\u77ED\u88D9",
      "\u957F\u88D9",
      "\u6821\u670D",
      "\u8FD0\u52A8\u670D",
      "\u897F\u88C5",
      "\u4FBF\u88C5",
      "\u7761\u8863",
      "\u65D7\u888D",
      "\u5236\u670D",
      "\u5927\u8863",
      "\u5916\u5957",
      "\u886C\u886B",
      "\u725B\u4ED4\u88E4",
      "\u7BEE\u7403\u978B",
      "\u8FD0\u52A8\u978B",
      "\u9AD8\u8DDF\u978B",
      "\u76AE\u978B",
      "\u5E3D\u5B50",
      "\u56F4\u5DFE",
      "\u624B\u5957",
      "\u62AB\u98CE",
      "\u80CC\u5305",
      "\u516C\u6587\u5305",
      "\u96E8\u4F1E",
      "\u8033\u673A"
    ];
    keywordList.forEach((word) => {
      if (text.includes(word)) addCue(word);
    });
    const propPatterns = [
      /拿着([^，。；,.]{1,12})/,
      /手持([^，。；,.]{1,12})/,
      /背着([^，。；,.]{1,12})/
    ];
    propPatterns.forEach((rule) => {
      const m = text.match(rule);
      if (m == null ? void 0 : m[1]) addCue(`\u62FF\u7740${m[1]}`);
    });
    return cues.slice(0, 2).join("\u3001");
  }
  function targetStudioParseFrameIdsFromSourceNote(sourceNote) {
    const text = String(sourceNote || "");
    if (!text.includes("frames=")) return [];
    const match = text.match(/frames=([^;]+)/);
    if (!(match == null ? void 0 : match[1])) return [];
    return String(match[1]).split(",").map((x) => String(x || "").trim()).filter(Boolean);
  }
  function targetStudioHasFrameIntersection(frameIds, goalFrameSet) {
    if (!goalFrameSet || !goalFrameSet.size || !Array.isArray(frameIds) || !frameIds.length) return false;
    return frameIds.some((id) => goalFrameSet.has(String(id || "").trim()));
  }
  function targetStudioIncludesRequiredLook(text, normalizedRequiredLook) {
    if (!normalizedRequiredLook) return false;
    return String(text || "").includes(normalizedRequiredLook);
  }
  function targetStudioRowResultKey(row) {
    var _a;
    return `${(row == null ? void 0 : row.session_id) || ""}:${((_a = row == null ? void 0 : row.result) == null ? void 0 : _a.id) || ""}`;
  }
  function targetStudioAssetMatchesGoal(asset, { boundFrameSet, normalizedRequiredLook }) {
    if (!asset) return false;
    const outfit = String((asset == null ? void 0 : asset.outfit_label) || "").trim();
    const source = String((asset == null ? void 0 : asset.source_note) || "").trim();
    const usedInFrames = Array.isArray(asset == null ? void 0 : asset.used_in_frames) ? asset.used_in_frames.map((x) => String(x || "").trim()).filter(Boolean) : [];
    const sourceFrames = targetStudioParseFrameIdsFromSourceNote(source);
    if (boundFrameSet.size > 0) {
      const hitBoundFrames = targetStudioHasFrameIntersection(usedInFrames, boundFrameSet) || targetStudioHasFrameIntersection(sourceFrames, boundFrameSet);
      if (hitBoundFrames) return true;
    }
    if (normalizedRequiredLook) {
      return targetStudioIncludesRequiredLook(outfit, normalizedRequiredLook) || targetStudioIncludesRequiredLook(source, normalizedRequiredLook);
    }
    if (outfit) return false;
    if (source.includes("look=")) {
      return source.includes("look=\u57FA\u7840\u5F62\u8C61") || source.includes("look=\u57FA\u7840\u573A\u666F");
    }
    return true;
  }
  function targetStudioResultMatchesGoal(session, result, { boundFrameSet, normalizedRequiredLook }) {
    const sess = session || {};
    const row = result || {};
    const outfit = String((row == null ? void 0 : row.outfit_label) || (sess == null ? void 0 : sess.outfit_label) || "").trim();
    const prompt = String((row == null ? void 0 : row.prompt) || (sess == null ? void 0 : sess.prompt_used) || "").trim();
    const source = String((row == null ? void 0 : row.source_note) || (sess == null ? void 0 : sess.source_note) || "").trim();
    const usedInFrames = Array.isArray(row == null ? void 0 : row.used_in_frames) ? row.used_in_frames.map((x) => String(x || "").trim()).filter(Boolean) : [];
    const sourceFrames = targetStudioParseFrameIdsFromSourceNote(source);
    if (boundFrameSet.size > 0) {
      const hitBoundFrames = targetStudioHasFrameIntersection(usedInFrames, boundFrameSet) || targetStudioHasFrameIntersection(sourceFrames, boundFrameSet);
      if (hitBoundFrames) return true;
    }
    if (normalizedRequiredLook) {
      return targetStudioIncludesRequiredLook(outfit, normalizedRequiredLook) || targetStudioIncludesRequiredLook(prompt, normalizedRequiredLook) || targetStudioIncludesRequiredLook(source, normalizedRequiredLook);
    }
    if (outfit) return false;
    if (source.includes("look=")) {
      return source.includes("look=\u57FA\u7840\u5F62\u8C61") || source.includes("look=\u57FA\u7840\u573A\u666F");
    }
    return true;
  }
  function targetStudioBuildPromptWithRequiredLook(basePrompt, normalizedRequiredLook) {
    const raw = String(basePrompt || "").trim();
    if (!raw) return "";
    if (!normalizedRequiredLook) return raw;
    if (raw.includes(normalizedRequiredLook)) return raw;
    return `\u3010\u5206\u955C\u6307\u5B9A\u5F62\u8C61\u8981\u6C42\u3011${normalizedRequiredLook}\u3002${raw}`;
  }
  function AssetTargetStudioPage({
    project,
    target,
    apiKey,
    imgApiKey,
    toast,
    onBack,
    onUpdated,
    onOpenApiSettings
  }) {
    var _a, _b, _c, _d, _e, _f, _g;
    const [assetLibrary, setAssetLibrary] = useState({ characters: [], scenes: [] });
    const [loadingLibrary, setLoadingLibrary] = useState(false);
    const [imageWorkflowType, setImageWorkflowType] = useState("img2img");
    const [promptText, setPromptText] = useState("");
    const [imgPromptText, setImgPromptText] = useState("");
    const [textAiAsk, setTextAiAsk] = useState("");
    const [textAiLoading, setTextAiLoading] = useState(false);
    const [textAiSuggestedPrompt, setTextAiSuggestedPrompt] = useState("");
    const [imageAiAsk, setImageAiAsk] = useState("");
    const [imageAiLoading, setImageAiLoading] = useState(false);
    const [imageAiSuggestedPrompt, setImageAiSuggestedPrompt] = useState("");
    const [generatingText, setGeneratingText] = useState(false);
    const [generatingImage, setGeneratingImage] = useState(false);
    const [slotTextImage, setSlotTextImage] = useState(null);
    const [slotUploadA, setSlotUploadA] = useState(null);
    const [slotUploadB, setSlotUploadB] = useState(null);
    const [uploadingSlot, setUploadingSlot] = useState("");
    const [uploadSourceSlot, setUploadSourceSlot] = useState("");
    const [assetPickerSlot, setAssetPickerSlot] = useState("");
    const [assetPickerConfirming, setAssetPickerConfirming] = useState(false);
    const [selectedTextResultKey, setSelectedTextResultKey] = useState("");
    const [selectedImageResultKey, setSelectedImageResultKey] = useState("");
    const [statusLoading, setStatusLoading] = useState({});
    const [continueLoading, setContinueLoading] = useState({});
    const [lockingAssetId, setLockingAssetId] = useState("");
    const [deletingAssetId, setDeletingAssetId] = useState("");
    const isScene = (target == null ? void 0 : target.category) === "scenes";
    const category = isScene ? "scenes" : "characters";
    const goalId = String((target == null ? void 0 : target.id) || "").trim();
    const targetId = String((target == null ? void 0 : target.entityId) || (target == null ? void 0 : target.id) || "").trim();
    const targetName = String((target == null ? void 0 : target.name) || targetId || "").trim();
    const requiredLook = String((target == null ? void 0 : target.requiredLook) || "").trim() || (isScene ? "\u57FA\u7840\u573A\u666F" : "\u57FA\u7840\u5F62\u8C61");
    const normalizedRequiredLook = requiredLook === "\u57FA\u7840\u5F62\u8C61" || requiredLook === "\u57FA\u7840\u573A\u666F" ? "" : requiredLook;
    const boundFrameIds = Array.isArray(target == null ? void 0 : target.frameIds) ? target.frameIds.map((x) => String(x || "").trim()).filter(Boolean) : [];
    const fixedAssetType = isScene ? "M" : "R";
    const fixedBatchSize = 4;
    const storyboardFrames = Array.isArray((_a = project == null ? void 0 : project.storyboard) == null ? void 0 : _a.frames) ? project.storyboard.frames : [];
    const parseChapterIndex = targetStudioParseChapterIndex;
    const normalizeAssetUrl = (url) => targetStudioNormalizeAssetUrl(url, API);
    const extractFrameLookCue = targetStudioExtractFrameLookCue;
    const rowResultKey = targetStudioRowResultKey;
    const boundFrameSignature = boundFrameIds.join("|");
    const boundFrameSet = useMemo(() => new Set(boundFrameIds), [boundFrameSignature]);
    const relatedFrames = useMemo(() => {
      if (!targetId) return [];
      return storyboardFrames.filter((frame) => {
        const frameId = String((frame == null ? void 0 : frame.id) || "").trim();
        if (boundFrameSet.size > 0 && !boundFrameSet.has(frameId)) return false;
        if (isScene) return String((frame == null ? void 0 : frame.scene_id) || "") === targetId;
        const ids = Array.isArray(frame == null ? void 0 : frame.characters_involved) ? frame.characters_involved : Array.isArray(frame == null ? void 0 : frame.characters) ? frame.characters : [];
        return ids.includes(targetId);
      }).sort((a, b) => {
        const chapterDiff = parseChapterIndex(a == null ? void 0 : a.chapter) - parseChapterIndex(b == null ? void 0 : b.chapter);
        if (chapterDiff !== 0) return chapterDiff;
        return Number((a == null ? void 0 : a.sequence) || 0) - Number((b == null ? void 0 : b.sequence) || 0);
      });
    }, [storyboardFrames, targetId, isScene, boundFrameSet, boundFrameSignature]);
    const chapterLabels = useMemo(() => {
      const seen = /* @__PURE__ */ new Set();
      const rows = [];
      relatedFrames.forEach((frame) => {
        const chapter = String((frame == null ? void 0 : frame.chapter) || "").trim();
        if (!chapter || seen.has(chapter)) return;
        seen.add(chapter);
        rows.push(chapter);
      });
      rows.sort((a, b) => parseChapterIndex(a) - parseChapterIndex(b));
      return rows;
    }, [relatedFrames]);
    const frameSeqs = useMemo(
      () => relatedFrames.map((x) => Number((x == null ? void 0 : x.sequence) || 0)).filter((x) => x > 0),
      [relatedFrames]
    );
    const lookCueLine = useMemo(() => {
      const cueRows = relatedFrames.map((frame) => {
        const seq = Number((frame == null ? void 0 : frame.sequence) || 0);
        const cue = extractFrameLookCue(frame);
        return { seq, cue };
      }).filter((x) => x.seq > 0 && x.cue);
      if (cueRows.length > 0) {
        return cueRows.map((x) => `#${x.seq} ${x.cue}`).join("\uFF1B");
      }
      if (normalizedRequiredLook) {
        return `\u5F53\u524D\u76EE\u6807\u5F62\u8C61\uFF1A${normalizedRequiredLook}\uFF08\u5267\u60C5\u4E2D\u672A\u81EA\u52A8\u8BC6\u522B\u5230\u66F4\u7EC6\u7684\u7A7F\u7740/\u9053\u5177\u53D8\u5316\uFF09`;
      }
      return "\u672A\u8BC6\u522B\u5230\u660E\u786E\u7A7F\u7740/\u9053\u5177\u53D8\u5316\uFF0C\u9ED8\u8BA4\u6CBF\u7528\u57FA\u7840\u5F62\u8C61\uFF08\u50CF #6 \u8FD9\u7C7B\u7EAF\u5BF9\u8BDD\u5206\u955C\u901A\u5E38\u4E0D\u9700\u8981\u5355\u72EC\u65B0\u9020\u578B\uFF09";
    }, [relatedFrames, normalizedRequiredLook]);
    const currentLockValue = String(((_c = (_b = project == null ? void 0 : project.image_locks) == null ? void 0 : _b[category]) == null ? void 0 : _c[targetId]) || "").trim();
    const currentEntity = useMemo(() => {
      var _a2, _b2;
      const list = isScene ? (assetLibrary == null ? void 0 : assetLibrary.scenes) || [] : (assetLibrary == null ? void 0 : assetLibrary.characters) || [];
      const inLib = list.find((x) => String((x == null ? void 0 : x.id) || "") === targetId);
      if (inLib) return inLib;
      const fallback = isScene ? (((_a2 = project == null ? void 0 : project.assets) == null ? void 0 : _a2.scenes) || []).find((x) => String((x == null ? void 0 : x.id) || "") === targetId) || null : (((_b2 = project == null ? void 0 : project.assets) == null ? void 0 : _b2.characters) || []).find((x) => String((x == null ? void 0 : x.id) || "") === targetId) || null;
      return fallback;
    }, [assetLibrary, isScene, targetId, project == null ? void 0 : project.assets]);
    const allApprovedAssets = Array.isArray(currentEntity == null ? void 0 : currentEntity.approved_assets) ? currentEntity.approved_assets : [];
    const sessions = Array.isArray(currentEntity == null ? void 0 : currentEntity.generation_sessions) ? currentEntity.generation_sessions : [];
    function assetMatchesGoal(asset) {
      return targetStudioAssetMatchesGoal(asset, { boundFrameSet, normalizedRequiredLook });
    }
    function resultMatchesGoal(session, result) {
      return targetStudioResultMatchesGoal(session, result, { boundFrameSet, normalizedRequiredLook });
    }
    const approvedAssets = useMemo(
      () => allApprovedAssets.filter((item) => assetMatchesGoal(item)),
      [allApprovedAssets, normalizedRequiredLook, boundFrameSet, boundFrameSignature]
    );
    const latestSessionResults = useMemo(() => {
      const rows = [];
      sessions.forEach((sess) => {
        const results = Array.isArray(sess == null ? void 0 : sess.results) ? sess.results : [];
        results.forEach((result) => {
          if (!resultMatchesGoal(sess, result)) return;
          rows.push({
            session_id: sess.session_id,
            created_at: sess.created_at,
            workflow_type: String((result == null ? void 0 : result.workflow_type) || (sess == null ? void 0 : sess.workflow_type) || "text_driven"),
            prompt_used: sess.prompt_used,
            source_note: sess.source_note,
            result
          });
        });
      });
      rows.sort((a, b) => String(b.created_at || "").localeCompare(String(a.created_at || "")));
      return rows;
    }, [sessions, normalizedRequiredLook, boundFrameSet, boundFrameSignature]);
    const textResultRows = useMemo(
      () => latestSessionResults.filter((row) => String(row.workflow_type || "text_driven") === "text_driven"),
      [latestSessionResults]
    );
    const imageResultRows = useMemo(
      () => latestSessionResults.filter((row) => String(row.workflow_type || "text_driven") !== "text_driven"),
      [latestSessionResults]
    );
    const selectedTextRow = useMemo(
      () => textResultRows.find((row) => rowResultKey(row) === selectedTextResultKey) || null,
      [textResultRows, selectedTextResultKey]
    );
    const selectedImageRow = useMemo(
      () => imageResultRows.find((row) => rowResultKey(row) === selectedImageResultKey) || null,
      [imageResultRows, selectedImageResultKey]
    );
    useEffect(() => {
      var _a2, _b2, _c2, _d2;
      if (!targetId) return;
      const prompts = ((_a2 = project == null ? void 0 : project.assets) == null ? void 0 : _a2.prompts) || {};
      let basePrompt = "";
      if (isScene) {
        const row = (prompts.scenes || []).find((x) => String((x == null ? void 0 : x.scene_id) || "") === targetId);
        basePrompt = String((row == null ? void 0 : row.prompt) || "").trim();
      } else {
        const row = (prompts.characters || []).find((x) => String((x == null ? void 0 : x.character_id) || "") === targetId);
        basePrompt = String(((_b2 = row == null ? void 0 : row.views) == null ? void 0 : _b2.front) || ((_c2 = row == null ? void 0 : row.views) == null ? void 0 : _c2.side) || ((_d2 = row == null ? void 0 : row.views) == null ? void 0 : _d2.back) || "").trim();
      }
      setPromptText(basePrompt || "");
      setImgPromptText(basePrompt || "");
    }, [targetId, isScene, project == null ? void 0 : project.assets, goalId]);
    useEffect(() => {
      setImageWorkflowType("img2img");
      setTextAiAsk("");
      setTextAiSuggestedPrompt("");
      setImageAiAsk("");
      setImageAiSuggestedPrompt("");
      setSlotTextImage(null);
      setSlotUploadA(null);
      setSlotUploadB(null);
      setSelectedTextResultKey("");
      setSelectedImageResultKey("");
      setUploadSourceSlot("");
      setAssetPickerSlot("");
    }, [targetId, goalId]);
    useEffect(() => {
      loadAssetLibrary();
    }, [project == null ? void 0 : project.id, targetId, goalId]);
    useEffect(() => {
      if (selectedTextResultKey && !selectedTextRow) setSelectedTextResultKey("");
    }, [selectedTextResultKey, selectedTextRow]);
    useEffect(() => {
      if (selectedImageResultKey && !selectedImageRow) setSelectedImageResultKey("");
    }, [selectedImageResultKey, selectedImageRow]);
    async function loadAssetLibrary() {
      if (!(project == null ? void 0 : project.id)) return;
      setLoadingLibrary(true);
      try {
        const res = await fetch(`${API}/api/assets/library/${project.id}`);
        const data = await res.json().catch(() => ({}));
        if (!res.ok) throw new Error(data.detail || "\u8BFB\u53D6\u8D44\u4EA7\u5E93\u5931\u8D25");
        setAssetLibrary({
          characters: data.characters || [],
          scenes: data.scenes || []
        });
      } catch (e) {
        toast(`\u8BFB\u53D6\u8D44\u4EA7\u5E93\u5931\u8D25\uFF1A${e.message || e}`, "error");
      }
      setLoadingLibrary(false);
    }
    function getPromptWithRequiredLook(basePrompt) {
      return targetStudioBuildPromptWithRequiredLook(basePrompt, normalizedRequiredLook);
    }
    function applyImageToSlot(slotKey, payload) {
      if (!(payload == null ? void 0 : payload.url)) return;
      const normalized = {
        url: payload.url,
        label: payload.label || "\u5F15\u7528\u56FE"
      };
      if (slotKey === "A") setSlotUploadA(normalized);
      if (slotKey === "B") setSlotUploadB(normalized);
    }
    function clearSlot(slotKey) {
      const ok = window.confirm(`\u786E\u8BA4\u5220\u9664\u69FD\u4F4D${slotKey}\u91CC\u7684\u56FE\u7247\u5417\uFF1F`);
      if (!ok) return;
      if (slotKey === "A") setSlotUploadA(null);
      if (slotKey === "B") setSlotUploadB(null);
      if (slotKey === "T") setSlotTextImage(null);
    }
    function openUploadSource(slotKey) {
      setUploadSourceSlot(slotKey);
    }
    function findAssetById(assetId) {
      const targetAssetId = String(assetId || "").trim();
      if (!targetAssetId) return null;
      const chars = Array.isArray(assetLibrary == null ? void 0 : assetLibrary.characters) ? assetLibrary.characters : [];
      const scenes = Array.isArray(assetLibrary == null ? void 0 : assetLibrary.scenes) ? assetLibrary.scenes : [];
      for (const entity of [...chars, ...scenes]) {
        const found = ((entity == null ? void 0 : entity.approved_assets) || []).find((x) => String((x == null ? void 0 : x.asset_id) || "") === targetAssetId);
        if (found) return found;
      }
      return null;
    }
    async function uploadReferenceSlotLocal(slotKey) {
      const input = document.createElement("input");
      input.type = "file";
      input.accept = "image/*";
      input.onchange = async (e) => {
        var _a2;
        const file = (_a2 = e.target.files) == null ? void 0 : _a2[0];
        if (!file || !(project == null ? void 0 : project.id)) return;
        setUploadingSlot(slotKey);
        try {
          const formData = new FormData();
          formData.append("file", file);
          formData.append("project_id", project.id);
          const res = await fetch(`${API}/api/images/upload-ref`, {
            method: "POST",
            body: formData
          });
          const data = await res.json().catch(() => ({}));
          if (!res.ok) throw new Error(data.detail || "\u4E0A\u4F20\u5931\u8D25");
          applyImageToSlot(slotKey, { url: data.url, label: file.name });
          toast(`\u4E0A\u4F20\u6210\u529F\uFF1A\u69FD\u4F4D${slotKey}`, "success");
        } catch (err) {
          toast(`\u4E0A\u4F20\u5931\u8D25\uFF1A${err.message || err}`, "error");
        }
        setUploadingSlot("");
      };
      input.click();
    }
    async function chooseUploadSource(type) {
      const slotKey = uploadSourceSlot;
      if (!slotKey) return;
      setUploadSourceSlot("");
      if (type === "local") {
        await uploadReferenceSlotLocal(slotKey);
        return;
      }
      if (type === "library") {
        setAssetPickerSlot(slotKey);
      }
    }
    function applySelectedResultToSlot(slotKey) {
      var _a2;
      const row = selectedImageRow || selectedTextRow;
      if ((_a2 = row == null ? void 0 : row.result) == null ? void 0 : _a2.url) {
        applyImageToSlot(slotKey, {
          url: row.result.url,
          label: row.result.asset_id || row.result.id || "\u5019\u9009\u56FE"
        });
        toast(`\u5DF2\u5F15\u7528\u9009\u4E2D\u7ED3\u679C\u5230\u69FD\u4F4D${slotKey}`, "success");
        return;
      }
      if (slotTextImage == null ? void 0 : slotTextImage.url) {
        applyImageToSlot(slotKey, slotTextImage);
        toast(`\u5DF2\u5F15\u7528\u57FA\u7840\u56FE\u5230\u69FD\u4F4D${slotKey}`, "success");
        return;
      }
      toast("\u8BF7\u5148\u5728\u201C\u6587\u751F\u56FE\u7ED3\u679C\u201D\u6216\u201C\u56FE\u751F\u56FE\u7ED3\u679C\u201D\u5217\u9009\u4E2D\u4E00\u5F20\u56FE\uFF0C\u518D\u70B9\u51FB\u5F15\u7528", "error");
    }
    function putResultAsTextBase(row) {
      const result = (row == null ? void 0 : row.result) || {};
      if (!(result == null ? void 0 : result.url)) {
        toast("\u8BF7\u5148\u9009\u4E2D\u53EF\u7528\u7ED3\u679C\u56FE", "error");
        return;
      }
      setSlotTextImage({
        url: result.url,
        label: result.asset_id || result.id || "\u5019\u9009\u56FE"
      });
      toast("\u5DF2\u5F15\u7528\u4E3A\u56FE\u751F\u56FE\u57FA\u7840\u56FE", "success");
    }
    function buildRefImagesForRecipe(forWorkflow) {
      const workflow = String(forWorkflow || "").trim();
      if (workflow === "text_driven") return [];
      if (workflow === "img2img") {
        const base = slotTextImage || slotUploadA || slotUploadB;
        if (!(base == null ? void 0 : base.url)) throw new Error("img2img \u9700\u8981\u81F3\u5C11\u4E00\u5F20\u53C2\u8003\u56FE\uFF08\u5148\u505A\u5F15\u7528\uFF09");
        return [{ url: base.url, role: "reference", weight: 1 }];
      }
      if (workflow === "outfit_swap") {
        if (!(slotUploadA == null ? void 0 : slotUploadA.url) || !(slotUploadB == null ? void 0 : slotUploadB.url)) {
          throw new Error("outfit_swap \u9700\u8981\u4E24\u5F20\u56FE\uFF1A\u69FD\u4F4DA\u4EBA\u7269\u56FE + \u69FD\u4F4DB\u670D\u88C5/\u9053\u5177\u56FE");
        }
        return [
          { url: slotUploadA.url, role: "reference", weight: 1 },
          { url: slotUploadB.url, role: "reference", weight: 1 }
        ];
      }
      throw new Error(`\u4E0D\u652F\u6301\u7684\u5DE5\u4F5C\u6D41\uFF1A${workflow}`);
    }
    async function askPromptAssistant(mode) {
      const promptMode = mode === "image" ? "image" : "text";
      if (!apiKey) return toast("\u8BF7\u5148\u586B\u5199\u6587\u672C API Key", "error");
      if (!(project == null ? void 0 : project.id) || !targetId) return toast("\u7F3A\u5C11\u76EE\u6807\u4FE1\u606F", "error");
      const currentPrompt = promptMode === "image" ? imgPromptText : promptText;
      const userMessage = promptMode === "image" ? imageAiAsk : textAiAsk;
      const workflowType = promptMode === "image" ? imageWorkflowType : "text_driven";
      if (promptMode === "image") setImageAiLoading(true);
      else setTextAiLoading(true);
      try {
        const refCount = [slotTextImage, slotUploadA, slotUploadB].filter(Boolean).length;
        const res = await fetch(`${API}/api/assets/prompt-assistant`, {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            project_id: project.id,
            api_key: apiKey,
            entity_id: targetId,
            workflow_type: workflowType,
            current_prompt: currentPrompt,
            user_message: userMessage,
            ref_count: refCount
          })
        });
        const data = await res.json().catch(() => ({}));
        if (!res.ok) throw new Error(data.detail || "AI \u5EFA\u8BAE\u5931\u8D25");
        const suggestion = String(data.suggested_prompt || "").trim();
        if (!suggestion) throw new Error("AI \u672A\u8FD4\u56DE\u6709\u6548\u63D0\u793A\u8BCD");
        if (promptMode === "image") setImageAiSuggestedPrompt(suggestion);
        else setTextAiSuggestedPrompt(suggestion);
        toast("\u5DF2\u751F\u6210\u5EFA\u8BAE\u63D0\u793A\u8BCD\uFF0C\u53EF\u4E00\u952E\u586B\u5145", "success");
      } catch (e) {
        toast(`AI \u5EFA\u8BAE\u5931\u8D25\uFF1A${e.message || e}`, "error");
      }
      if (promptMode === "image") setImageAiLoading(false);
      else setTextAiLoading(false);
    }
    async function runGenerate(workflowType, basePrompt, setter) {
      if (!imgApiKey) return toast("\u8BF7\u5148\u5728 API \u914D\u7F6E\u4E2D\u5FC3\u586B\u5199\u56FE\u7247 API Key", "error");
      if (!targetId) return toast("\u7F3A\u5C11\u76EE\u6807", "error");
      if (!String(basePrompt || "").trim()) return toast("\u8BF7\u586B\u5199\u63D0\u793A\u8BCD", "error");
      setter(true);
      try {
        const refs = buildRefImagesForRecipe(workflowType);
        const promptForGenerate = getPromptWithRequiredLook(basePrompt);
        const sourceNote = [
          "target_studio_storyboard_goal",
          `goal=${goalId || targetId}`,
          `look=${requiredLook}`,
          boundFrameIds.length ? `frames=${boundFrameIds.join(",")}` : ""
        ].filter(Boolean).join("; ");
        const res = await fetch(`${API}/api/assets/generate`, {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            project_id: project.id,
            entity_id: targetId,
            asset_type: fixedAssetType,
            outfit_label: normalizedRequiredLook || "",
            img_api_key: imgApiKey,
            batch_size: fixedBatchSize,
            source_note: sourceNote,
            recipe: {
              workflow_type: workflowType,
              ref_images: refs,
              prompt: promptForGenerate,
              constraint_prompt: "",
              negative_prompt: "",
              seed: null,
              cfg_scale: 7.5,
              strength: 0.75
            }
          })
        });
        const data = await res.json().catch(() => ({}));
        if (!res.ok) throw new Error(data.detail || "\u751F\u6210\u5931\u8D25");
        await loadAssetLibrary();
        onUpdated && onUpdated();
        toast(`\u5DF2\u751F\u6210 ${(data.results || []).length || 0} \u5F20\u5019\u9009\u56FE`, "success");
      } catch (e) {
        toast(`\u751F\u6210\u5931\u8D25\uFF1A${e.message || e}`, "error");
      }
      setter(false);
    }
    async function generateTextImages() {
      await runGenerate("text_driven", promptText, setGeneratingText);
    }
    async function generateImageImages() {
      await runGenerate(imageWorkflowType, imgPromptText, setGeneratingImage);
    }
    async function updateResultStatus(sessionId, resultId, status) {
      const key = `${sessionId}:${resultId}:${status}`;
      setStatusLoading((prev) => ({ ...prev, [key]: true }));
      try {
        if (status === "rejected") {
          const ok = window.confirm("\u786E\u8BA4\u5220\u9664/\u6DD8\u6C70\u8BE5\u56FE\u7247\u5417\uFF1F");
          if (!ok) return;
        }
        const res = await fetch(`${API}/api/assets/result-status`, {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            project_id: project.id,
            entity_id: targetId,
            session_id: sessionId,
            result_id: resultId,
            status,
            note: "",
            used_in_frames: status === "approved" ? boundFrameIds : []
          })
        });
        const data = await res.json().catch(() => ({}));
        if (!res.ok) throw new Error(data.detail || "\u66F4\u65B0\u72B6\u6001\u5931\u8D25");
        await loadAssetLibrary();
        onUpdated && onUpdated();
        if (status === "approved") toast("\u5DF2\u5165\u8D44\u4EA7\u5E93\uFF0C\u5E76\u7ED1\u5B9A\u5F53\u524D\u5206\u955C\u76EE\u6807", "success");
        else if (status === "rejected") toast("\u5DF2\u5220\u9664/\u6DD8\u6C70", "success");
        else toast("\u72B6\u6001\u5DF2\u66F4\u65B0", "success");
      } catch (e) {
        toast(`\u72B6\u6001\u66F4\u65B0\u5931\u8D25\uFF1A${e.message || e}`, "error");
      }
      setStatusLoading((prev) => {
        const next = { ...prev };
        delete next[key];
        return next;
      });
    }
    async function continueFromResult(sessionId, resultId, promptOverride = "") {
      const key = `${sessionId}:${resultId}`;
      setContinueLoading((prev) => ({ ...prev, [key]: true }));
      try {
        const res = await fetch(`${API}/api/images/continue-from-result`, {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            project_id: project.id,
            entity_id: targetId,
            session_id: sessionId,
            result_id: resultId,
            img_api_key: imgApiKey,
            batch_size: fixedBatchSize,
            prompt_override: getPromptWithRequiredLook(promptOverride || imgPromptText || promptText) || "",
            asset_type: fixedAssetType,
            outfit_label: normalizedRequiredLook || ""
          })
        });
        const data = await res.json().catch(() => ({}));
        if (!res.ok) throw new Error(data.detail || "\u7EE7\u7EED\u751F\u6210\u5931\u8D25");
        await loadAssetLibrary();
        onUpdated && onUpdated();
        toast(`\u7EE7\u7EED\u751F\u6210\u6210\u529F\uFF1A${(data.results || []).length || 0} \u5F20`, "success");
      } catch (e) {
        toast(`\u7EE7\u7EED\u751F\u6210\u5931\u8D25\uFF1A${e.message || e}`, "error");
      }
      setContinueLoading((prev) => ({ ...prev, [key]: false }));
    }
    async function lockApprovedAsset(assetId) {
      if (!assetId) return;
      setLockingAssetId(assetId);
      try {
        const res = await fetch(`${API}/api/image-locks/reference`, {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            project_id: project.id,
            category,
            item_id: targetId,
            slot: "",
            asset_id: assetId
          })
        });
        const data = await res.json().catch(() => ({}));
        if (!res.ok) throw new Error(data.detail || "\u9501\u5B9A\u5931\u8D25");
        onUpdated && onUpdated();
        toast("\u5DF2\u9501\u5B9A\u5230\u5206\u955C\u5F15\u7528", "success");
      } catch (e) {
        toast(`\u9501\u5B9A\u5931\u8D25\uFF1A${e.message || e}`, "error");
      }
      setLockingAssetId("");
    }
    async function deleteApprovedAsset(assetId) {
      if (!assetId) return;
      const ok = window.confirm("\u786E\u8BA4\u5220\u9664\u8BE5\u8D44\u4EA7\u5417\uFF1F\u5220\u9664\u540E\u4E0D\u53EF\u6062\u590D\u3002");
      if (!ok) return;
      setDeletingAssetId(assetId);
      try {
        const res = await fetch(`${API}/api/assets/delete`, {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            project_id: project.id,
            asset_ids: [assetId]
          })
        });
        const data = await res.json().catch(() => ({}));
        if (!res.ok) throw new Error(data.detail || "\u5220\u9664\u5931\u8D25");
        await loadAssetLibrary();
        onUpdated && onUpdated();
        toast("\u8D44\u4EA7\u5DF2\u5220\u9664", "success");
      } catch (e) {
        toast(`\u5220\u9664\u5931\u8D25\uFF1A${e.message || e}`, "error");
      }
      setDeletingAssetId("");
    }
    async function approveSelected(mode) {
      const row = mode === "text" ? selectedTextRow : selectedImageRow;
      if (!row) return toast("\u8BF7\u5148\u9009\u4E2D\u4E00\u5F20\u7ED3\u679C\u56FE", "error");
      await updateResultStatus(row.session_id, row.result.id, "approved");
    }
    async function rejectSelected(mode) {
      const row = mode === "text" ? selectedTextRow : selectedImageRow;
      if (!row) return toast("\u8BF7\u5148\u9009\u4E2D\u4E00\u5F20\u7ED3\u679C\u56FE", "error");
      await updateResultStatus(row.session_id, row.result.id, "rejected");
    }
    async function regenerateSelected(mode) {
      const row = mode === "text" ? selectedTextRow : selectedImageRow;
      if (!row) return toast("\u8BF7\u5148\u9009\u4E2D\u4E00\u5F20\u7ED3\u679C\u56FE\u518D\u91CD\u65B0\u751F\u6210", "error");
      const prompt = mode === "text" ? promptText : imgPromptText;
      await continueFromResult(row.session_id, row.result.id, prompt);
    }
    function referenceSelectedResult(mode) {
      const row = mode === "text" ? selectedTextRow : selectedImageRow;
      if (!row) return toast("\u8BF7\u5148\u9009\u4E2D\u4E00\u5F20\u7ED3\u679C\u56FE", "error");
      putResultAsTextBase(row);
    }
    function renderResultCards(rows, mode, selectedKey, setSelectedKey) {
      if (!rows.length) {
        return /* @__PURE__ */ React.createElement("div", { className: "slot-empty", style: { gridColumn: "1 / -1" } }, "\u6682\u65E0\u7ED3\u679C");
      }
      return rows.slice(0, 24).map((row) => {
        const result = row.result || {};
        const key = rowResultKey(row);
        const assetUrl = normalizeAssetUrl(result.url || "");
        const status = String(result.status || "draft");
        const isSelected = key === selectedKey;
        return /* @__PURE__ */ React.createElement(
          "div",
          {
            className: `studio-result-card studio-result-card-selectable ${isSelected ? "is-selected" : ""}`,
            key,
            onClick: () => setSelectedKey(key)
          },
          assetUrl ? /* @__PURE__ */ React.createElement("img", { src: assetUrl, alt: result.asset_id || result.id, className: "studio-result-image" }) : /* @__PURE__ */ React.createElement("div", { className: "slot-empty" }, "\u5931\u8D25/\u65E0\u56FE"),
          /* @__PURE__ */ React.createElement("div", { className: "studio-result-meta" }, /* @__PURE__ */ React.createElement("div", { className: "studio-result-id" }, result.asset_id || result.id), /* @__PURE__ */ React.createElement("div", { style: { fontSize: "11px", color: "var(--muted)" } }, "\u72B6\u6001\uFF1A", status, " \xB7 ", mode === "text" ? "\u6587\u751F\u56FE" : "\u56FE\u751F\u56FE"))
        );
      });
    }
    if (!targetId) {
      return /* @__PURE__ */ React.createElement("div", { className: "card" }, /* @__PURE__ */ React.createElement("div", { className: "card-body", style: { padding: "20px" } }, /* @__PURE__ */ React.createElement("div", { style: { marginBottom: "10px", color: "var(--muted)" } }, "\u672A\u9009\u62E9\u751F\u56FE\u76EE\u6807"), /* @__PURE__ */ React.createElement("button", { className: "btn btn-primary", onClick: onBack }, "\u8FD4\u56DE\u76EE\u6807\u770B\u677F")));
    }
    const frameLabelText = frameSeqs.length ? frameSeqs.map((x) => `#${x}`).join(" ") : "\u672A\u5173\u8054\u5206\u955C";
    const selectedRefText = [
      (slotTextImage == null ? void 0 : slotTextImage.label) ? `\u57FA\u7840\u56FE\uFF1A${slotTextImage.label}` : "\u57FA\u7840\u56FE\uFF1A\u672A\u9009",
      (slotUploadA == null ? void 0 : slotUploadA.label) ? `\u4EBA\u7269\u53C2\u8003\uFF1A${slotUploadA.label}` : "\u4EBA\u7269\u53C2\u8003\uFF1A\u672A\u9009",
      (slotUploadB == null ? void 0 : slotUploadB.label) ? `\u670D\u88C5/\u9053\u5177\uFF1A${slotUploadB.label}` : "\u670D\u88C5/\u9053\u5177\uFF1A\u672A\u9009"
    ].join("  \uFF5C  ");
    return /* @__PURE__ */ React.createElement("div", null, /* @__PURE__ */ React.createElement(
      AssetSelectorModal,
      {
        isOpen: !!assetPickerSlot,
        title: assetPickerSlot ? `\u4ECE\u8D44\u4EA7\u5E93\u9009\u62E9\u56FE\u7247\uFF08\u69FD\u4F4D${assetPickerSlot}\uFF09` : "\u4ECE\u8D44\u4EA7\u5E93\u9009\u62E9\u56FE\u7247",
        projectId: (project == null ? void 0 : project.id) || "",
        category: "all",
        confirmLoading: assetPickerConfirming,
        onClose: () => {
          if (assetPickerConfirming) return;
          setAssetPickerSlot("");
        },
        onSelect: async (assetId, assetObj) => {
          const slotKey = assetPickerSlot;
          if (!slotKey) return;
          setAssetPickerConfirming(true);
          try {
            const picked = assetObj || findAssetById(assetId);
            if (!(picked == null ? void 0 : picked.url)) throw new Error("\u8BE5\u8D44\u4EA7\u6CA1\u6709\u53EF\u7528\u56FE\u7247");
            applyImageToSlot(slotKey, {
              url: picked.url,
              label: picked.asset_id || picked.filename || assetId
            });
            toast(`\u5DF2\u4ECE\u8D44\u4EA7\u5E93\u5F15\u7528\u5230\u69FD\u4F4D${slotKey}`, "success");
            setAssetPickerSlot("");
          } catch (e) {
            toast(`\u5F15\u7528\u5931\u8D25\uFF1A${e.message || e}`, "error");
          }
          setAssetPickerConfirming(false);
        }
      }
    ), uploadSourceSlot && /* @__PURE__ */ React.createElement("div", { className: "modal-overlay", onClick: () => setUploadSourceSlot("") }, /* @__PURE__ */ React.createElement("div", { className: "modal", style: { maxWidth: "420px" }, onClick: (e) => e.stopPropagation() }, /* @__PURE__ */ React.createElement("div", { className: "modal-head" }, "\u9009\u62E9\u56FE\u7247\u6765\u6E90\uFF08\u69FD\u4F4D", uploadSourceSlot, "\uFF09"), /* @__PURE__ */ React.createElement("div", { className: "modal-body" }, /* @__PURE__ */ React.createElement("div", { style: { fontSize: "13px", color: "var(--muted)", marginBottom: "10px" } }, "\u4F60\u53EF\u4EE5\u4ECE\u672C\u5730\u4E0A\u4F20\uFF0C\u6216\u8005\u4ECE\u8D44\u4EA7\u5E93\u4E2D\u9009\u62E9\u5DF2\u6709\u56FE\u7247\u3002"), /* @__PURE__ */ React.createElement("div", { style: { display: "grid", gap: "8px" } }, /* @__PURE__ */ React.createElement("button", { className: "btn btn-ghost", onClick: () => chooseUploadSource("local") }, "\u672C\u5730\u56FE\u7247"), /* @__PURE__ */ React.createElement("button", { className: "btn btn-ghost", onClick: () => chooseUploadSource("library") }, "\u8D44\u4EA7\u5E93\u56FE\u7247"))), /* @__PURE__ */ React.createElement("div", { className: "modal-foot" }, /* @__PURE__ */ React.createElement("button", { className: "btn btn-primary", onClick: () => setUploadSourceSlot("") }, "\u53D6\u6D88")))), /* @__PURE__ */ React.createElement("div", { className: "section-header" }, /* @__PURE__ */ React.createElement("h2", null, "\u{1F9EA} \u76EE\u6807\u521B\u4F5C\u9875"), /* @__PURE__ */ React.createElement("div", { className: "section-divider" }), /* @__PURE__ */ React.createElement("span", { className: "status-badge status-done" }, isScene ? "\u573A\u666F" : "\u89D2\u8272", " \xB7 ", targetName)), /* @__PURE__ */ React.createElement("div", { className: "card target-studio-brief" }, /* @__PURE__ */ React.createElement("div", { className: "target-studio-brief-row target-studio-brief-main" }, /* @__PURE__ */ React.createElement("div", null, "\u76EE\u6807\u521B\u4F5C\u9875"), /* @__PURE__ */ React.createElement("div", null, isScene ? `\u573A\u666F*${targetName}` : `\u89D2\u8272*${targetName}`)), /* @__PURE__ */ React.createElement("div", { className: "target-studio-brief-row" }, isScene ? `\u573A\u666F*${targetName}` : `\u89D2\u8272*${targetName}`, " \u5206\u955C ", frameLabelText, "  \uFF08\u4E0D\u540C\u5206\u955C\u53EF\u7528\u76F8\u540C\u7D20\u6750\uFF0C\u5DF2\u6309\u76EE\u6807\u5F52\u5E76\uFF09"), /* @__PURE__ */ React.createElement("div", { className: "target-studio-brief-row target-studio-brief-lock" }, "\u5F62\u8C61\u63D0\u9192\uFF08\u53EA\u8BFB\uFF09\uFF1A", /* @__PURE__ */ React.createElement("strong", null, lookCueLine)), /* @__PURE__ */ React.createElement("div", { className: "target-studio-brief-row", style: { fontSize: "12px", color: "var(--muted)" } }, "\u7CFB\u7EDF\u76EE\u6807\u6807\u7B7E\uFF1A", requiredLook, "  \uFF5C  ", "\u7AE0\u8282\uFF1A", chapterLabels.length ? chapterLabels.join("\u3001") : "\u672A\u5173\u8054", "  \uFF5C  ", "\u5F53\u524D\u9501\u5B9A\uFF1A", currentLockValue || "\u672A\u9501\u5B9A"), /* @__PURE__ */ React.createElement("div", { className: "target-studio-brief-actions" }, /* @__PURE__ */ React.createElement("button", { className: "btn btn-ghost btn-sm", onClick: onOpenApiSettings }, "API \u914D\u7F6E\u4E2D\u5FC3"), /* @__PURE__ */ React.createElement("button", { className: "btn btn-ghost btn-sm", onClick: loadAssetLibrary, disabled: loadingLibrary }, loadingLibrary ? "\u23F3 \u5237\u65B0\u4E2D..." : "\u5237\u65B0\u8D44\u4EA7\u6570\u636E"), /* @__PURE__ */ React.createElement("button", { className: "btn btn-primary btn-sm", onClick: onBack }, "\u8FD4\u56DE\u76EE\u6807\u770B\u677F"))), /* @__PURE__ */ React.createElement("div", { className: "card target-studio-selected-strip" }, /* @__PURE__ */ React.createElement("div", { className: "card-body", style: { padding: "8px 12px" } }, "\u5DF2\u9009\u4E2D\u56FE\u751F\u56FE\uFF1A", selectedRefText)), /* @__PURE__ */ React.createElement("div", { className: "card target-studio-table-wrap" }, /* @__PURE__ */ React.createElement("div", { className: "target-studio-table-scroll" }, /* @__PURE__ */ React.createElement("div", { className: "target-studio-grid6" }, /* @__PURE__ */ React.createElement("div", { className: "target-studio-block" }, /* @__PURE__ */ React.createElement("div", { className: "target-studio-block-head" }, "\u6587\u751F\u56FE\u63D0\u793A\u8BCD"), /* @__PURE__ */ React.createElement("div", { className: "target-studio-block-body" }, /* @__PURE__ */ React.createElement("div", { className: "vp-label" }, "\u63D0\u793A\u8BCD\uFF08\u6587\u751F\u56FE\uFF09"), /* @__PURE__ */ React.createElement(
      "textarea",
      {
        value: promptText,
        onChange: (e) => setPromptText(e.target.value),
        rows: 11,
        placeholder: "\u8F93\u5165\u6587\u751F\u56FE\u63D0\u793A\u8BCD",
        style: { width: "100%", resize: "vertical", lineHeight: "1.6" }
      }
    ), /* @__PURE__ */ React.createElement("div", { className: "vp-label", style: { marginTop: "8px" } }, "\u5BF9\u8BDD\u4FEE\u6539\uFF08AI\uFF09"), /* @__PURE__ */ React.createElement(
      "textarea",
      {
        value: textAiAsk,
        onChange: (e) => setTextAiAsk(e.target.value),
        rows: 4,
        placeholder: "\u8BF4\u4F60\u60F3\u6539\u6210\u4EC0\u4E48\u6837\uFF0C\u4F8B\u5982\uFF1A\u4FDD\u6301\u89D2\u8272\u8EAB\u4EFD\uFF0C\u6539\u6210\u8FD0\u52A8\u670D+\u7BEE\u7403\u978B",
        style: { width: "100%", resize: "vertical" }
      }
    ), textAiSuggestedPrompt && /* @__PURE__ */ React.createElement("textarea", { value: textAiSuggestedPrompt, readOnly: true, rows: 4, style: { width: "100%", marginTop: "6px", background: "var(--paper2)", resize: "vertical" } })), /* @__PURE__ */ React.createElement("div", { className: "target-studio-block-foot" }, /* @__PURE__ */ React.createElement("button", { className: "btn btn-ghost", onClick: generateTextImages, disabled: generatingText || !imgApiKey }, generatingText ? "\u23F3 \u91CD\u65B0\u751F\u6210\u4E2D..." : "\u91CD\u65B0\u751F\u6210"), /* @__PURE__ */ React.createElement("button", { className: "btn btn-ghost", onClick: () => askPromptAssistant("text"), disabled: textAiLoading }, textAiLoading ? "\u23F3 \u5BF9\u8BDD\u4E2D..." : "\u5BF9\u8BDD\u4FEE\u6539"), /* @__PURE__ */ React.createElement("button", { className: "btn btn-ghost", onClick: () => {
      if (!textAiSuggestedPrompt) return toast("\u6CA1\u6709\u53EF\u91C7\u7528\u7684\u5EFA\u8BAE", "error");
      setPromptText(textAiSuggestedPrompt);
      toast("\u5DF2\u91C7\u7528 AI \u5EFA\u8BAE", "success");
    } }, "\u91C7\u7528\u5EFA\u8BAE"))), /* @__PURE__ */ React.createElement("div", { className: "target-studio-block" }, /* @__PURE__ */ React.createElement("div", { className: "target-studio-block-head" }, /* @__PURE__ */ React.createElement("div", { style: { display: "flex", justifyContent: "space-between", alignItems: "center", gap: "8px", flexWrap: "wrap" } }, /* @__PURE__ */ React.createElement("span", null, "\u6587\u751F\u56FE\u7ED3\u679C"), /* @__PURE__ */ React.createElement("div", { className: "target-studio-sub-actions" }, /* @__PURE__ */ React.createElement("button", { className: "btn btn-ghost btn-sm", onClick: generateTextImages, disabled: generatingText || !imgApiKey }, generatingText ? "\u751F\u6210\u4E2D..." : "\u751F\u6210"), /* @__PURE__ */ React.createElement("button", { className: "btn btn-ghost btn-sm", onClick: () => regenerateSelected("text"), disabled: !selectedTextRow || continueLoading[rowResultKey(selectedTextRow)] }, "\u91CD\u65B0\u751F\u6210")))), /* @__PURE__ */ React.createElement("div", { className: "target-studio-block-body studio-scroll-body" }, /* @__PURE__ */ React.createElement("div", { className: "studio-results-grid" }, renderResultCards(textResultRows, "text", selectedTextResultKey, setSelectedTextResultKey))), /* @__PURE__ */ React.createElement("div", { className: "target-studio-block-foot" }, /* @__PURE__ */ React.createElement("button", { className: "btn btn-ghost", disabled: !selectedTextRow || statusLoading[`${selectedTextRow == null ? void 0 : selectedTextRow.session_id}:${(_d = selectedTextRow == null ? void 0 : selectedTextRow.result) == null ? void 0 : _d.id}:approved`], onClick: () => approveSelected("text") }, "\u653E\u5165\u8D44\u4EA7\u5E93\uFF08\u5DF2\u653E\u5165\uFF09"), /* @__PURE__ */ React.createElement("button", { className: "btn btn-ghost", disabled: !selectedTextRow || statusLoading[`${selectedTextRow == null ? void 0 : selectedTextRow.session_id}:${(_e = selectedTextRow == null ? void 0 : selectedTextRow.result) == null ? void 0 : _e.id}:rejected`], onClick: () => rejectSelected("text") }, "\u5220\u9664"), /* @__PURE__ */ React.createElement("button", { className: "btn btn-ghost", disabled: !selectedTextRow, onClick: () => referenceSelectedResult("text") }, "\u5F15\u7528\uFF08\u5DF2\u9009\u4E2D\u56FE\u751F\u56FE\uFF09"))), /* @__PURE__ */ React.createElement("div", { className: "target-studio-block" }, /* @__PURE__ */ React.createElement("div", { className: "target-studio-block-head" }, "\u4EBA\u7269\u53C2\u8003\u56FE"), /* @__PURE__ */ React.createElement("div", { className: "target-studio-block-body" }, /* @__PURE__ */ React.createElement("div", { className: "slot-card" }, /* @__PURE__ */ React.createElement("div", { className: "slot-card-head" }, /* @__PURE__ */ React.createElement("span", null, "\u69FD\u4F4DA\uFF08\u4EBA\u7269\uFF09"), /* @__PURE__ */ React.createElement("button", { className: "btn btn-ghost btn-sm", onClick: () => openUploadSource("A"), disabled: uploadingSlot === "A" }, uploadingSlot === "A" ? "\u4E0A\u4F20\u4E2D..." : "\u4E0A\u4F20")), (slotUploadA == null ? void 0 : slotUploadA.url) ? /* @__PURE__ */ React.createElement("img", { src: normalizeAssetUrl(slotUploadA.url), alt: "slot-a", className: "slot-preview" }) : /* @__PURE__ */ React.createElement("div", { className: "slot-empty" }, "\u70B9\u51FB\u4E0A\u4F20\u540E\uFF0C\u53EF\u9009\u672C\u5730\u56FE\u7247\u6216\u8D44\u4EA7\u5E93\u56FE\u7247"))), /* @__PURE__ */ React.createElement("div", { className: "target-studio-block-foot" }, /* @__PURE__ */ React.createElement("button", { className: "btn btn-ghost", disabled: true }, "\u653E\u5165\u8D44\u4EA7\u5E93\uFF08\u5DF2\u653E\u5165\uFF09"), /* @__PURE__ */ React.createElement("button", { className: "btn btn-ghost", onClick: () => clearSlot("A"), disabled: !slotUploadA }, "\u5220\u9664"), /* @__PURE__ */ React.createElement("button", { className: "btn btn-ghost", onClick: () => applySelectedResultToSlot("A") }, "\u5F15\u7528\uFF08\u5DF2\u9009\u4E2D\u56FE\u751F\u56FE\uFF09"))), /* @__PURE__ */ React.createElement("div", { className: "target-studio-block" }, /* @__PURE__ */ React.createElement("div", { className: "target-studio-block-head" }, "\u670D\u88C5/\u9053\u5177\u53C2\u8003\u56FE"), /* @__PURE__ */ React.createElement("div", { className: "target-studio-block-body" }, /* @__PURE__ */ React.createElement("div", { className: "slot-card" }, /* @__PURE__ */ React.createElement("div", { className: "slot-card-head" }, /* @__PURE__ */ React.createElement("span", null, "\u69FD\u4F4DB\uFF08\u670D\u88C5/\u9053\u5177\uFF09"), /* @__PURE__ */ React.createElement("button", { className: "btn btn-ghost btn-sm", onClick: () => openUploadSource("B"), disabled: uploadingSlot === "B" }, uploadingSlot === "B" ? "\u4E0A\u4F20\u4E2D..." : "\u4E0A\u4F20")), (slotUploadB == null ? void 0 : slotUploadB.url) ? /* @__PURE__ */ React.createElement("img", { src: normalizeAssetUrl(slotUploadB.url), alt: "slot-b", className: "slot-preview" }) : /* @__PURE__ */ React.createElement("div", { className: "slot-empty" }, "\u70B9\u51FB\u4E0A\u4F20\u540E\uFF0C\u53EF\u9009\u672C\u5730\u56FE\u7247\u6216\u8D44\u4EA7\u5E93\u56FE\u7247"))), /* @__PURE__ */ React.createElement("div", { className: "target-studio-block-foot" }, /* @__PURE__ */ React.createElement("button", { className: "btn btn-ghost", disabled: true }, "\u653E\u5165\u8D44\u4EA7\u5E93\uFF08\u5DF2\u653E\u5165\uFF09"), /* @__PURE__ */ React.createElement("button", { className: "btn btn-ghost", onClick: () => clearSlot("B"), disabled: !slotUploadB }, "\u5220\u9664"), /* @__PURE__ */ React.createElement("button", { className: "btn btn-ghost", onClick: () => applySelectedResultToSlot("B") }, "\u5F15\u7528\uFF08\u5DF2\u9009\u4E2D\u56FE\u751F\u56FE\uFF09"))), /* @__PURE__ */ React.createElement("div", { className: "target-studio-block" }, /* @__PURE__ */ React.createElement("div", { className: "target-studio-block-head" }, "\u56FE\u751F\u56FE\u63D0\u793A\u8BCD"), /* @__PURE__ */ React.createElement("div", { className: "target-studio-block-body" }, /* @__PURE__ */ React.createElement("div", null, /* @__PURE__ */ React.createElement("div", { className: "vp-label" }, "\u56FE\u751F\u56FE\u6D41\u7A0B"), /* @__PURE__ */ React.createElement("select", { value: imageWorkflowType, onChange: (e) => setImageWorkflowType(e.target.value), style: { width: "100%" } }, /* @__PURE__ */ React.createElement("option", { value: "img2img" }, "img2img\uFF08\u5355\u56FE\u4E8C\u521B\uFF09"), /* @__PURE__ */ React.createElement("option", { value: "outfit_swap" }, "outfit_swap\uFF08\u4EBA\u7269+\u670D\u88C5\uFF09"))), /* @__PURE__ */ React.createElement("div", { className: "vp-label", style: { marginTop: "8px" } }, "\u56FE\u751F\u56FE\u63D0\u793A\u8BCD"), /* @__PURE__ */ React.createElement(
      "textarea",
      {
        value: imgPromptText,
        onChange: (e) => setImgPromptText(e.target.value),
        rows: 10,
        placeholder: "\u8F93\u5165\u56FE\u751F\u56FE\u63D0\u793A\u8BCD",
        style: { width: "100%", resize: "vertical", lineHeight: "1.6" }
      }
    ), /* @__PURE__ */ React.createElement("div", { className: "vp-label", style: { marginTop: "8px" } }, "\u5BF9\u8BDD\u4FEE\u6539\uFF08AI\uFF09"), /* @__PURE__ */ React.createElement(
      "textarea",
      {
        value: imageAiAsk,
        onChange: (e) => setImageAiAsk(e.target.value),
        rows: 4,
        placeholder: "\u8BF4\u4F60\u5E0C\u671B\u56FE\u751F\u56FE\u6539\u6210\u4EC0\u4E48\u6837",
        style: { width: "100%", resize: "vertical" }
      }
    ), imageAiSuggestedPrompt && /* @__PURE__ */ React.createElement("textarea", { value: imageAiSuggestedPrompt, readOnly: true, rows: 4, style: { width: "100%", marginTop: "6px", background: "var(--paper2)", resize: "vertical" } })), /* @__PURE__ */ React.createElement("div", { className: "target-studio-block-foot" }, /* @__PURE__ */ React.createElement("button", { className: "btn btn-ghost", onClick: () => askPromptAssistant("image"), disabled: imageAiLoading }, imageAiLoading ? "\u23F3 \u751F\u6210\u63D0\u793A\u8BCD\u4E2D..." : "\u751F\u6210\u63D0\u793A\u8BCD"), /* @__PURE__ */ React.createElement("button", { className: "btn btn-ghost", onClick: () => {
      if (!imageAiSuggestedPrompt) return toast("\u6CA1\u6709\u53EF\u91C7\u7528\u7684\u5EFA\u8BAE", "error");
      setImgPromptText(imageAiSuggestedPrompt);
      toast("\u5DF2\u91C7\u7528 AI \u5EFA\u8BAE", "success");
    } }, "\u5BF9\u8BDD\u4FEE\u6539"))), /* @__PURE__ */ React.createElement("div", { className: "target-studio-block" }, /* @__PURE__ */ React.createElement("div", { className: "target-studio-block-head" }, /* @__PURE__ */ React.createElement("div", { style: { display: "flex", justifyContent: "space-between", alignItems: "center", gap: "8px", flexWrap: "wrap" } }, /* @__PURE__ */ React.createElement("span", null, "\u56FE\u751F\u56FE\u7ED3\u679C"), /* @__PURE__ */ React.createElement("div", { className: "target-studio-sub-actions" }, /* @__PURE__ */ React.createElement("button", { className: "btn btn-ghost btn-sm", onClick: generateImageImages, disabled: generatingImage || !imgApiKey }, generatingImage ? "\u751F\u6210\u4E2D..." : "\u751F\u6210"), /* @__PURE__ */ React.createElement("button", { className: "btn btn-ghost btn-sm", onClick: () => regenerateSelected("image"), disabled: !selectedImageRow || continueLoading[rowResultKey(selectedImageRow)] }, "\u91CD\u65B0\u751F\u6210")))), /* @__PURE__ */ React.createElement("div", { className: "target-studio-block-body studio-scroll-body" }, /* @__PURE__ */ React.createElement("div", { className: "studio-results-grid" }, renderResultCards(imageResultRows, "image", selectedImageResultKey, setSelectedImageResultKey))), /* @__PURE__ */ React.createElement("div", { className: "target-studio-block-foot" }, /* @__PURE__ */ React.createElement("button", { className: "btn btn-ghost", disabled: !selectedImageRow || statusLoading[`${selectedImageRow == null ? void 0 : selectedImageRow.session_id}:${(_f = selectedImageRow == null ? void 0 : selectedImageRow.result) == null ? void 0 : _f.id}:approved`], onClick: () => approveSelected("image") }, "\u653E\u5165\u8D44\u4EA7\u5E93\uFF08\u5DF2\u653E\u5165\uFF09"), /* @__PURE__ */ React.createElement("button", { className: "btn btn-ghost", disabled: !selectedImageRow || statusLoading[`${selectedImageRow == null ? void 0 : selectedImageRow.session_id}:${(_g = selectedImageRow == null ? void 0 : selectedImageRow.result) == null ? void 0 : _g.id}:rejected`], onClick: () => rejectSelected("image") }, "\u5220\u9664"), /* @__PURE__ */ React.createElement("button", { className: "btn btn-ghost", disabled: !selectedImageRow, onClick: () => referenceSelectedResult("image") }, "\u5F15\u7528\uFF08\u5DF2\u9009\u4E2D\u56FE\u751F\u56FE\uFF09")))))), /* @__PURE__ */ React.createElement("div", { className: "card", style: { marginTop: "12px" } }, /* @__PURE__ */ React.createElement("div", { className: "card-header" }, "\u5F53\u524D\u76EE\u6807\u8D44\u4EA7\u5E93\uFF08\u4EC5\u672C\u76EE\u6807\u5206\u955C/\u5F62\u8C61\uFF09"), /* @__PURE__ */ React.createElement("div", { className: "card-body" }, /* @__PURE__ */ React.createElement("div", { style: { fontSize: "11px", color: "var(--muted)", marginBottom: "8px" } }, "\u8FD9\u91CC\u662F\u5DF2\u7ECF\u653E\u5165\u8D44\u4EA7\u5E93\u7684\u56FE\u7247\uFF0C\u53EF\u7EE7\u7EED\u9501\u5B9A\u5206\u955C\u5F15\u7528\u6216\u5220\u9664\u3002"), /* @__PURE__ */ React.createElement("div", { className: "studio-assets-grid" }, approvedAssets.map((asset) => {
      const assetUrl = normalizeAssetUrl(asset.url || "");
      const aid = String(asset.asset_id || "");
      const usedInFrames = Array.isArray(asset == null ? void 0 : asset.used_in_frames) ? asset.used_in_frames : [];
      return /* @__PURE__ */ React.createElement("div", { className: "studio-asset-card", key: aid || asset.url }, assetUrl ? /* @__PURE__ */ React.createElement("img", { src: assetUrl, alt: aid, className: "studio-asset-image" }) : /* @__PURE__ */ React.createElement("div", { className: "slot-empty" }, "\u65E0\u56FE"), /* @__PURE__ */ React.createElement("div", { className: "studio-asset-meta" }, /* @__PURE__ */ React.createElement("div", { className: "studio-asset-id" }, aid), /* @__PURE__ */ React.createElement("div", { style: { fontSize: "11px", color: "var(--muted)" } }, formatApprovedAssetLabel(asset)), /* @__PURE__ */ React.createElement("div", { style: { fontSize: "11px", color: "var(--muted)" } }, "\u7ED1\u5B9A\u5206\u955C\uFF1A", usedInFrames.length ? usedInFrames.join("\u3001") : "\u672A\u7ED1\u5B9A")), /* @__PURE__ */ React.createElement("div", { className: "studio-asset-actions" }, /* @__PURE__ */ React.createElement("button", { className: "btn btn-ghost btn-sm", disabled: lockingAssetId === aid, onClick: () => lockApprovedAsset(aid) }, lockingAssetId === aid ? "\u9501\u5B9A\u4E2D..." : "\u9501\u5B9A\u5206\u955C\u5F15\u7528"), /* @__PURE__ */ React.createElement("button", { className: "btn btn-ghost btn-sm", disabled: deletingAssetId === aid, onClick: () => deleteApprovedAsset(aid) }, deletingAssetId === aid ? "\u5220\u9664\u4E2D..." : "\u5220\u9664\u8D44\u4EA7")));
    }), !approvedAssets.length && /* @__PURE__ */ React.createElement("div", { className: "slot-empty", style: { gridColumn: "1 / -1" } }, "\u8BE5\u76EE\u6807\u8FD8\u6CA1\u6709\u5165\u5E93\u7D20\u6750\u3002")))));
  }
  const DEFAULT_GLOBAL_SETTINGS_UI = {
    ai_model: {
      story_model: "deepseek-chat",
      image_model: "wan-2.2",
      video_model: "seedance-2.0"
    },
    default_params: {
      aspect_ratio: "16:9",
      output_quality: "high",
      image_quality: "2k",
      video_quality: "1080p"
    },
    api_keys: {
      deepseek: "",
      openai: "",
      claude: "",
      seedance: "",
      text: "",
      image: "",
      video: ""
    }
  };
  function GlobalSettingsPage({ project, toast, onUpdated, runtimeApi = {}, onSyncRuntime = null }) {
    const [loading, setLoading] = useState(false);
    const [saving, setSaving] = useState(false);
    const [settings, setSettings] = useState(DEFAULT_GLOBAL_SETTINGS_UI);
    const [lastUpdated, setLastUpdated] = useState("");
    const [validationErrors, setValidationErrors] = useState([]);
    const [baselineSnapshot, setBaselineSnapshot] = useState("");
    useEffect(() => {
      if (!(project == null ? void 0 : project.id)) return;
      loadSettings();
    }, [project == null ? void 0 : project.id]);
    useEffect(() => {
      setSettings((prev) => {
        const next = JSON.parse(JSON.stringify(prev || DEFAULT_GLOBAL_SETTINGS_UI));
        const apiKeys = next.api_keys || {};
        if (runtimeApi.textApiKey && !apiKeys.text) apiKeys.text = runtimeApi.textApiKey;
        if (runtimeApi.imageApiKey && !apiKeys.image) apiKeys.image = runtimeApi.imageApiKey;
        if (runtimeApi.videoApiKey && !apiKeys.video) apiKeys.video = runtimeApi.videoApiKey;
        next.api_keys = apiKeys;
        return next;
      });
    }, [runtimeApi == null ? void 0 : runtimeApi.textApiKey, runtimeApi == null ? void 0 : runtimeApi.imageApiKey, runtimeApi == null ? void 0 : runtimeApi.videoApiKey]);
    function mergeDeep(base, patch) {
      const out = JSON.parse(JSON.stringify(base || {}));
      const walk = (dst, src) => {
        Object.entries(src || {}).forEach(([k, v]) => {
          if (dst[k] && typeof dst[k] === "object" && !Array.isArray(dst[k]) && v && typeof v === "object" && !Array.isArray(v)) {
            walk(dst[k], v);
          } else {
            dst[k] = v;
          }
        });
      };
      walk(out, patch || {});
      return out;
    }
    function ensureSettingsShape(raw) {
      var _a, _b, _c, _d, _e, _f;
      const merged = mergeDeep(DEFAULT_GLOBAL_SETTINGS_UI, raw || {});
      merged.ai_model.story_model = String(((_a = merged == null ? void 0 : merged.ai_model) == null ? void 0 : _a.story_model) || "").trim();
      merged.ai_model.image_model = String(((_b = merged == null ? void 0 : merged.ai_model) == null ? void 0 : _b.image_model) || "").trim();
      merged.ai_model.video_model = String(((_c = merged == null ? void 0 : merged.ai_model) == null ? void 0 : _c.video_model) || "").trim();
      if (!merged.default_params || typeof merged.default_params !== "object") {
        merged.default_params = {};
      }
      const validAspect = OUTPUT_ASPECT_OPTIONS.some((opt) => {
        var _a2;
        return opt.value === ((_a2 = merged == null ? void 0 : merged.default_params) == null ? void 0 : _a2.aspect_ratio);
      });
      if (!validAspect) merged.default_params.aspect_ratio = "16:9";
      const validQuality = ["high", "medium", "low"].includes(String(((_d = merged == null ? void 0 : merged.default_params) == null ? void 0 : _d.output_quality) || "").toLowerCase());
      if (!validQuality) merged.default_params.output_quality = "high";
      const validImageQuality = ["2k", "4k"].includes(String(((_e = merged == null ? void 0 : merged.default_params) == null ? void 0 : _e.image_quality) || "").toLowerCase());
      if (!validImageQuality) merged.default_params.image_quality = "2k";
      const validVideoQuality = ["720p", "1080p"].includes(String(((_f = merged == null ? void 0 : merged.default_params) == null ? void 0 : _f.video_quality) || "").toLowerCase());
      if (!validVideoQuality) merged.default_params.video_quality = "1080p";
      Object.keys(merged.api_keys || {}).forEach((k) => {
        merged.api_keys[k] = String(merged.api_keys[k] || "");
      });
      if (runtimeApi.textApiKey && !merged.api_keys.text) merged.api_keys.text = runtimeApi.textApiKey;
      if (runtimeApi.imageApiKey && !merged.api_keys.image) merged.api_keys.image = runtimeApi.imageApiKey;
      if (runtimeApi.videoApiKey && !merged.api_keys.video) merged.api_keys.video = runtimeApi.videoApiKey;
      return merged;
    }
    const currentSnapshot = useMemo(
      () => JSON.stringify(ensureSettingsShape(settings)),
      [settings, runtimeApi == null ? void 0 : runtimeApi.textApiKey, runtimeApi == null ? void 0 : runtimeApi.imageApiKey, runtimeApi == null ? void 0 : runtimeApi.videoApiKey]
    );
    const isDirty = !!baselineSnapshot && currentSnapshot !== baselineSnapshot;
    function validateSettings(nextSettings) {
      const errors = [];
      const aiModel = (nextSettings == null ? void 0 : nextSettings.ai_model) || {};
      if (!String(aiModel.story_model || "").trim()) errors.push("\u6587\u5B57\u6A21\u578B\u4E0D\u80FD\u4E3A\u7A7A");
      if (!String(aiModel.image_model || "").trim()) errors.push("\u56FE\u7247\u6A21\u578B\u4E0D\u80FD\u4E3A\u7A7A");
      if (!String(aiModel.video_model || "").trim()) errors.push("\u89C6\u9891\u6A21\u578B\u4E0D\u80FD\u4E3A\u7A7A");
      const defaultParams = (nextSettings == null ? void 0 : nextSettings.default_params) || {};
      if (!OUTPUT_ASPECT_OPTIONS.some((opt) => opt.value === defaultParams.aspect_ratio)) {
        errors.push("\u5BBD\u9AD8\u6BD4\u4EC5\u652F\u6301 16:9 \u6216 9:16");
      }
      if (!["high", "medium", "low"].includes(String(defaultParams.output_quality || "").toLowerCase())) {
        errors.push("\u8F93\u51FA\u8D28\u91CF\u4EC5\u652F\u6301 high / medium / low");
      }
      if (!["2k", "4k"].includes(String(defaultParams.image_quality || "").toLowerCase())) {
        errors.push("\u56FE\u7247\u8D28\u91CF\u4EC5\u652F\u6301 2k / 4k");
      }
      if (!["720p", "1080p"].includes(String(defaultParams.video_quality || "").toLowerCase())) {
        errors.push("\u89C6\u9891\u8D28\u91CF\u4EC5\u652F\u6301 720p / 1080p");
      }
      return errors;
    }
    async function loadSettings() {
      setLoading(true);
      setValidationErrors([]);
      try {
        const res = await fetch(`${API}/api/settings/${project.id}`);
        const data = await res.json().catch(() => ({}));
        if (!res.ok) throw new Error(data.detail || "\u8BFB\u53D6\u8BBE\u7F6E\u5931\u8D25");
        const merged = ensureSettingsShape(data.global_settings || {});
        setSettings(merged);
        setBaselineSnapshot(JSON.stringify(merged));
        setLastUpdated(data.last_updated || "");
      } catch (e) {
        toast(`\u8BFB\u53D6\u5168\u5C40\u8BBE\u5B9A\u5931\u8D25\uFF1A${e.message || e}`, "error");
      }
      setLoading(false);
    }
    function update(path, value) {
      setValidationErrors([]);
      setSettings((prev) => {
        const next = JSON.parse(JSON.stringify(prev || {}));
        const parts = path.split(".");
        let cursor = next;
        for (let i = 0; i < parts.length - 1; i++) {
          const key = parts[i];
          if (!cursor[key] || typeof cursor[key] !== "object") cursor[key] = {};
          cursor = cursor[key];
        }
        cursor[parts[parts.length - 1]] = value;
        return next;
      });
    }
    async function save() {
      if (!(project == null ? void 0 : project.id)) return;
      const normalized = ensureSettingsShape(settings);
      const errors = validateSettings(normalized);
      setValidationErrors(errors);
      if (errors.length) {
        toast(errors[0], "error");
        return;
      }
      setSaving(true);
      try {
        const res = await fetch(`${API}/api/settings/${project.id}`, {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ global_settings: normalized })
        });
        const data = await res.json().catch(() => ({}));
        if (!res.ok) throw new Error(data.detail || "\u4FDD\u5B58\u5931\u8D25");
        const merged = ensureSettingsShape(data.global_settings || {});
        setSettings(merged);
        setBaselineSnapshot(JSON.stringify(merged));
        setLastUpdated(data.last_updated || "");
        onSyncRuntime && onSyncRuntime(merged);
        toast("\u5168\u5C40\u8BBE\u5B9A\u5DF2\u4FDD\u5B58", "success");
        onUpdated && onUpdated();
      } catch (e) {
        toast(`\u4FDD\u5B58\u5931\u8D25\uFF1A${e.message || e}`, "error");
      }
      setSaving(false);
    }
    function resetToDefaults() {
      const confirmed = window.confirm("\u786E\u5B9A\u6062\u590D\u9ED8\u8BA4\u5168\u5C40\u8BBE\u5B9A\u5417\uFF1F\u5F53\u524D\u672A\u4FDD\u5B58\u4FEE\u6539\u5C06\u4E22\u5931\u3002");
      if (!confirmed) return;
      setValidationErrors([]);
      setSettings(ensureSettingsShape(DEFAULT_GLOBAL_SETTINGS_UI));
      toast("\u5DF2\u6062\u590D\u9ED8\u8BA4\u8BBE\u5B9A\uFF08\u672A\u4FDD\u5B58\uFF09", "info");
    }
    return /* @__PURE__ */ React.createElement("div", null, /* @__PURE__ */ React.createElement("div", { className: "section-header" }, /* @__PURE__ */ React.createElement("h2", null, "\u2699\uFE0F \u5168\u5C40\u8BBE\u5B9A"), /* @__PURE__ */ React.createElement("div", { className: "section-divider" }), isDirty && /* @__PURE__ */ React.createElement("span", { className: "status-badge status-pending" }, "\u6709\u672A\u4FDD\u5B58\u4FEE\u6539"), lastUpdated && /* @__PURE__ */ React.createElement("span", { className: "status-badge status-done" }, "\u6700\u8FD1\u66F4\u65B0\uFF1A", new Date(lastUpdated).toLocaleString())), validationErrors.length > 0 && /* @__PURE__ */ React.createElement("div", { className: "global-settings-alert" }, /* @__PURE__ */ React.createElement("strong", null, "\u8BF7\u5148\u4FEE\u6B63\u4EE5\u4E0B\u95EE\u9898\uFF1A"), /* @__PURE__ */ React.createElement("ul", null, validationErrors.map((msg, idx) => /* @__PURE__ */ React.createElement("li", { key: `gse_${idx}` }, msg)))), loading && /* @__PURE__ */ React.createElement("div", { className: "loading-bar" }), /* @__PURE__ */ React.createElement("div", { className: "card" }, /* @__PURE__ */ React.createElement("div", { className: "card-header" }, /* @__PURE__ */ React.createElement("span", { className: "step-num" }, "1"), "AI \u6A21\u578B\u914D\u7F6E"), /* @__PURE__ */ React.createElement("div", { className: "card-body" }, /* @__PURE__ */ React.createElement("div", { className: "global-settings-grid" }, /* @__PURE__ */ React.createElement("div", null, /* @__PURE__ */ React.createElement("div", { className: "vp-label" }, "\u6587\u5B57\u6A21\u578B"), /* @__PURE__ */ React.createElement(
      "input",
      {
        "data-testid": "global-settings-story-model",
        value: settings.ai_model.story_model || "",
        onChange: (e) => update("ai_model.story_model", e.target.value)
      }
    )), /* @__PURE__ */ React.createElement("div", null, /* @__PURE__ */ React.createElement("div", { className: "vp-label" }, "\u56FE\u7247\u6A21\u578B"), /* @__PURE__ */ React.createElement("input", { value: settings.ai_model.image_model || "", onChange: (e) => update("ai_model.image_model", e.target.value) })), /* @__PURE__ */ React.createElement("div", null, /* @__PURE__ */ React.createElement("div", { className: "vp-label" }, "\u89C6\u9891\u6A21\u578B"), /* @__PURE__ */ React.createElement("input", { value: settings.ai_model.video_model || "", onChange: (e) => update("ai_model.video_model", e.target.value) }))))), /* @__PURE__ */ React.createElement("div", { className: "card" }, /* @__PURE__ */ React.createElement("div", { className: "card-header" }, /* @__PURE__ */ React.createElement("span", { className: "step-num" }, "2"), "\u9ED8\u8BA4\u53C2\u6570"), /* @__PURE__ */ React.createElement("div", { className: "card-body" }, /* @__PURE__ */ React.createElement("div", { className: "global-settings-grid compact" }, /* @__PURE__ */ React.createElement("div", null, /* @__PURE__ */ React.createElement("div", { className: "vp-label" }, "\u5BBD\u9AD8\u6BD4"), /* @__PURE__ */ React.createElement("select", { value: settings.default_params.aspect_ratio || "16:9", onChange: (e) => update("default_params.aspect_ratio", e.target.value) }, OUTPUT_ASPECT_OPTIONS.map((opt) => /* @__PURE__ */ React.createElement("option", { key: opt.value, value: opt.value }, opt.label))))), /* @__PURE__ */ React.createElement("div", { className: "global-settings-meta", style: { marginTop: "10px" } }, "\u56FE\u7247\u8D28\u91CF\u4E0E\u89C6\u9891\u8D28\u91CF\u5DF2\u8FC1\u79FB\u5230\u5DE6\u4FA7\u300C\u9879\u76EE\u57FA\u7EBF\u8BBE\u7F6E\u300D\uFF0C\u8FD9\u91CC\u4EC5\u4FDD\u7559\u753B\u5E45\u53C2\u6570\u3002"))), /* @__PURE__ */ React.createElement("div", { className: "card" }, /* @__PURE__ */ React.createElement("div", { className: "card-header" }, /* @__PURE__ */ React.createElement("span", { className: "step-num" }, "3"), "\u4FDD\u5B58\u4E0E\u540C\u6B65"), /* @__PURE__ */ React.createElement("div", { className: "card-body" }, /* @__PURE__ */ React.createElement("div", { className: "global-settings-actions" }, /* @__PURE__ */ React.createElement(
      "button",
      {
        "data-testid": "global-settings-save",
        className: "btn btn-primary",
        onClick: save,
        disabled: saving || loading || !isDirty
      },
      saving ? "\u23F3 \u4FDD\u5B58\u4E2D..." : isDirty ? "\u{1F4BE} \u4FDD\u5B58\u8BBE\u5B9A" : "\u2705 \u5DF2\u4FDD\u5B58"
    ), /* @__PURE__ */ React.createElement(
      "button",
      {
        "data-testid": "global-settings-reload",
        className: "btn btn-ghost",
        onClick: loadSettings,
        disabled: loading
      },
      "\u21BB \u91CD\u65B0\u52A0\u8F7D"
    ), /* @__PURE__ */ React.createElement("button", { className: "btn btn-ghost", onClick: resetToDefaults, disabled: loading || saving }, "\u6062\u590D\u9ED8\u8BA4"), /* @__PURE__ */ React.createElement("span", { className: "global-settings-meta" }, "\u4FDD\u5B58\u540E\u4F1A\u81EA\u52A8\u540C\u6B65\u5230\u8FD0\u884C\u65F6 API \u914D\u7F6E")))));
  }
  function assetLibraryGetAllEntities(library) {
    const chars = ((library == null ? void 0 : library.characters) || []).map((c) => ({
      id: c.id,
      name: c.name || c.id,
      category: "characters",
      label: `\u89D2\u8272 \xB7 ${c.name || c.id}`,
      approved: c.approved_assets || [],
      sessions: c.generation_sessions || []
    }));
    const scenes = ((library == null ? void 0 : library.scenes) || []).map((s) => ({
      id: s.id,
      name: s.name || s.id,
      category: "scenes",
      label: `\u573A\u666F \xB7 ${s.name || s.id}`,
      approved: s.approved_assets || [],
      sessions: s.generation_sessions || []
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
          category: e.category
        });
      }
    }
    return rows;
  }
  function assetLibraryBuildSearchTokens(searchTextRaw) {
    return String(searchTextRaw || "").trim().toLowerCase().split(/\s+/).map((token) => token.trim()).filter(Boolean);
  }
  function assetLibraryBuildCategoryCounts(allAssets) {
    const list = Array.isArray(allAssets) ? allAssets : [];
    return {
      all: list.length,
      characters: list.filter((asset) => asset.category === "characters").length,
      scenes: list.filter((asset) => asset.category === "scenes").length
    };
  }
  function assetLibraryFilterAssets(allAssets, categoryFilter, searchTokens) {
    const list = Array.isArray(allAssets) ? allAssets : [];
    const tokens = Array.isArray(searchTokens) ? searchTokens : [];
    return list.filter((asset) => {
      if (categoryFilter !== "all" && asset.category !== categoryFilter) return false;
      if (!tokens.length) return true;
      const haystack = [
        asset.entity_name,
        asset.entity_id,
        asset.asset_id,
        asset.filename,
        asset.asset_type,
        asset.outfit_label,
        asset.source,
        asset.source_note
      ].map((v) => String(v || "").toLowerCase()).join(" ");
      return tokens.every((token) => haystack.includes(token));
    });
  }
  function assetLibraryBuildFrameSeqById(storyboardFrames) {
    const map = /* @__PURE__ */ new Map();
    const rows = Array.isArray(storyboardFrames) ? storyboardFrames : [];
    rows.forEach((frame) => {
      const fid = String((frame == null ? void 0 : frame.id) || "").trim();
      const seq = Number((frame == null ? void 0 : frame.sequence) || 0);
      if (!fid) return;
      map.set(fid, seq > 0 ? seq : null);
    });
    return map;
  }
  function assetLibraryParseFrameIdsFromSourceNote(sourceNote) {
    const text = String(sourceNote || "");
    if (!text.includes("frames=")) return [];
    const match = text.match(/frames=([^;]+)/);
    if (!(match == null ? void 0 : match[1])) return [];
    return String(match[1]).split(",").map((x) => String(x || "").trim()).filter(Boolean);
  }
  function assetLibraryGetFrameHints(asset, frameSeqById) {
    const seqSet = /* @__PURE__ */ new Set();
    const rawSet = /* @__PURE__ */ new Set();
    const sourceFrames = assetLibraryParseFrameIdsFromSourceNote(asset == null ? void 0 : asset.source_note);
    const usedFrames = Array.isArray(asset == null ? void 0 : asset.used_in_frames) ? asset.used_in_frames : [];
    [...sourceFrames, ...usedFrames].forEach((frameIdRaw) => {
      const frameId = String(frameIdRaw || "").trim();
      if (!frameId) return;
      const seq = Number(frameSeqById.get(frameId) || 0);
      if (seq > 0) seqSet.add(seq);
      else rawSet.add(frameId);
    });
    const seqList = Array.from(seqSet).sort((a, b) => a - b).map((x) => `#${x}`);
    const rawList = Array.from(rawSet);
    return [...seqList, ...rawList];
  }
  function assetLibraryBuildEntityFolders(filteredAssets) {
    const entityMap = /* @__PURE__ */ new Map();
    (Array.isArray(filteredAssets) ? filteredAssets : []).forEach((asset) => {
      const entityKey = String(asset.entity_id || "");
      if (!entityKey) return;
      if (!entityMap.has(entityKey)) {
        entityMap.set(entityKey, {
          key: entityKey,
          entityId: asset.entity_id,
          entityName: asset.entity_name || asset.entity_id || "\u672A\u547D\u540D\u5B9E\u4F53",
          category: asset.category === "scenes" ? "scenes" : "characters",
          firstApprovedAt: String(asset.approved_at || ""),
          assets: []
        });
      }
      const entity = entityMap.get(entityKey);
      if (String(asset.approved_at || "") > String(entity.firstApprovedAt || "")) {
        entity.firstApprovedAt = String(asset.approved_at || "");
      }
      entity.assets.push(asset);
    });
    return Array.from(entityMap.values()).map((entity) => ({
      ...entity,
      count: entity.assets.length,
      assets: entity.assets.slice().sort((a, b) => String((b == null ? void 0 : b.approved_at) || "").localeCompare(String((a == null ? void 0 : a.approved_at) || "")))
    })).sort((a, b) => {
      if (a.category !== b.category) return a.category === "characters" ? -1 : 1;
      if (String(a.firstApprovedAt || "") !== String(b.firstApprovedAt || "")) {
        return String(b.firstApprovedAt || "").localeCompare(String(a.firstApprovedAt || ""));
      }
      return String(a.entityName || "").localeCompare(String(b.entityName || ""), "zh-Hans-CN");
    });
  }
  function assetLibraryBuildCategoryFolders(entityFolders) {
    const groups = {
      characters: { key: "characters", label: "\u89D2\u8272", subtitle: "\u89D2\u8272\u6587\u4EF6\u5939", entities: [], assetCount: 0 },
      scenes: { key: "scenes", label: "\u573A\u666F", subtitle: "\u573A\u666F\u6587\u4EF6\u5939", entities: [], assetCount: 0 }
    };
    (Array.isArray(entityFolders) ? entityFolders : []).forEach((entity) => {
      const target = groups[entity.category === "scenes" ? "scenes" : "characters"];
      target.entities.push(entity);
      target.assetCount += Number(entity.count || 0);
    });
    return Object.values(groups).filter((x) => x.entities.length > 0);
  }
  function assetLibraryGetVisibleEntityFolders(entityFolders, categoryKey) {
    if (!categoryKey) return [];
    return (Array.isArray(entityFolders) ? entityFolders : []).filter((x) => x.category === categoryKey);
  }
  function AssetLibraryPage({ project, toast, onUpdated, onGoWorkbench }) {
    var _a, _b, _c, _d, _e;
    const [library, setLibrary] = useState(null);
    const [loading, setLoading] = useState(false);
    const [search, setSearch] = useState("");
    const [categoryFilter, setCategoryFilter] = useState("all");
    const [selectedMap, setSelectedMap] = useState({});
    const [batchBusy, setBatchBusy] = useState(false);
    const [batchGroupLabel, setBatchGroupLabel] = useState("");
    const [uploading, setUploading] = useState(false);
    const [entityFrameHintsOpen, setEntityFrameHintsOpen] = useState({});
    const [assetFrameHintsOpen, setAssetFrameHintsOpen] = useState({});
    const [assetExplorerCategory, setAssetExplorerCategory] = useState("");
    const [assetExplorerEntityKey, setAssetExplorerEntityKey] = useState("");
    useEffect(() => {
      if (!(project == null ? void 0 : project.id)) return;
      setEntityFrameHintsOpen({});
      setAssetFrameHintsOpen({});
      setAssetExplorerCategory("");
      setAssetExplorerEntityKey("");
      loadLibrary();
    }, [project == null ? void 0 : project.id]);
    async function loadLibrary() {
      if (!(project == null ? void 0 : project.id)) return;
      setLoading(true);
      try {
        const res = await fetch(`${API}/api/assets/library/${project.id}`);
        if (!res.ok) throw new Error("\u8BFB\u53D6\u8D44\u4EA7\u5E93\u5931\u8D25");
        const data = await res.json();
        setLibrary(data);
      } catch (e) {
        toast(`\u8D44\u4EA7\u5E93\u52A0\u8F7D\u5931\u8D25\uFF1A${e.message || e}`, "error");
      }
      setLoading(false);
    }
    function toggleSelect(assetId, checked) {
      setSelectedMap((prev) => ({ ...prev, [assetId]: !!checked }));
    }
    function clearSelection() {
      setSelectedMap({});
    }
    function selectedAssetRows() {
      const selected = new Set(Object.entries(selectedMap).filter(([, v]) => !!v).map(([k]) => k));
      return allAssets.filter((r) => selected.has(r.asset_id));
    }
    async function batchDeleteSelected() {
      var _a2;
      const rows = selectedAssetRows();
      if (!rows.length) return toast("\u8BF7\u5148\u9009\u62E9\u8D44\u4EA7", "error");
      const ok = window.confirm(`\u786E\u8BA4\u5220\u9664\u5DF2\u9009\u7684 ${rows.length} \u4E2A\u8D44\u4EA7\u5417\uFF1F\u8BE5\u64CD\u4F5C\u4E0D\u53EF\u64A4\u9500\u3002`);
      if (!ok) return;
      setBatchBusy(true);
      try {
        const res = await fetch(`${API}/api/assets/delete`, {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ project_id: project.id, asset_ids: rows.map((r) => r.asset_id) })
        });
        const data = await res.json().catch(() => ({}));
        if (!res.ok) throw new Error(data.detail || "\u5220\u9664\u5931\u8D25");
        toast(`\u5DF2\u5220\u9664 ${((_a2 = data.removed) == null ? void 0 : _a2.length) || 0} \u4E2A\u8D44\u4EA7`, "success");
        clearSelection();
        await loadLibrary();
        onUpdated && onUpdated();
      } catch (e) {
        toast(`\u6279\u91CF\u5220\u9664\u5931\u8D25\uFF1A${e.message || e}`, "error");
      }
      setBatchBusy(false);
    }
    async function batchCreateGroup() {
      var _a2;
      const rows = selectedAssetRows();
      if (!rows.length) return toast("\u8BF7\u5148\u9009\u62E9\u8D44\u4EA7", "error");
      const label = (batchGroupLabel || "").trim() || `\u6279\u91CF\u7EC4_${Date.now().toString().slice(-4)}`;
      setBatchBusy(true);
      try {
        const payload = {
          project_id: project.id,
          label,
          layout: rows.length >= 16 ? "grid_4x4" : rows.length >= 9 ? "grid_3x3" : "horizontal",
          frames: rows.map((r, idx) => ({ order: idx + 1, asset_id: r.asset_id, note: "" })),
          used_in_frames: []
        };
        const res = await fetch(`${API}/api/assets/groups/upsert`, {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify(payload)
        });
        const data = await res.json().catch(() => ({}));
        if (!res.ok) throw new Error(data.detail || "\u5EFA\u7EC4\u5931\u8D25");
        toast(`\u8D44\u4EA7\u7EC4\u5DF2\u521B\u5EFA\uFF1A${((_a2 = data.group) == null ? void 0 : _a2.label) || label}`, "success");
        setBatchGroupLabel("");
        await loadLibrary();
      } catch (e) {
        toast(`\u6279\u91CF\u5EFA\u7EC4\u5931\u8D25\uFF1A${e.message || e}`, "error");
      }
      setBatchBusy(false);
    }
    async function uploadExternalAsset(file, targetFolder) {
      if (!file) return;
      if (!(targetFolder == null ? void 0 : targetFolder.entityId)) return toast("\u8BF7\u5148\u8FDB\u5165\u76EE\u6807\u6587\u4EF6\u5939", "error");
      setUploading(true);
      try {
        const assetType = targetFolder.category === "scenes" ? "M" : "R";
        const form = new FormData();
        form.append("project_id", project.id);
        form.append("entity_id", targetFolder.entityId);
        form.append("asset_type", assetType);
        form.append("outfit_label", "");
        form.append("source_note", `folder_upload:${targetFolder.entityName || targetFolder.entityId}`);
        form.append("source", "external_upload");
        form.append("file", file);
        const res = await fetch(`${API}/api/assets/upload`, { method: "POST", body: form });
        const data = await res.json().catch(() => ({}));
        if (!res.ok) throw new Error(data.detail || "\u4E0A\u4F20\u5931\u8D25");
        toast(`\u4E0A\u4F20\u6210\u529F\uFF1A${data.asset_id || data.filename || ""}`, "success");
        await loadLibrary();
        setAssetExplorerCategory(targetFolder.category);
        setAssetExplorerEntityKey(targetFolder.key);
        onUpdated && onUpdated();
      } catch (e) {
        toast(`\u4E0A\u4F20\u5931\u8D25\uFF1A${e.message || e}`, "error");
      }
      setUploading(false);
    }
    const allAssets = useMemo(() => assetLibraryGetApprovedFlatList(library), [library]);
    const approvedTotal = (_b = (_a = library == null ? void 0 : library.stats) == null ? void 0 : _a.approved_total) != null ? _b : allAssets.length;
    const draftTotal = (_d = (_c = library == null ? void 0 : library.stats) == null ? void 0 : _c.draft_total) != null ? _d : 0;
    const searchTokens = useMemo(() => assetLibraryBuildSearchTokens(search), [search]);
    const categoryCounts = useMemo(() => assetLibraryBuildCategoryCounts(allAssets), [allAssets]);
    const filteredAssets = useMemo(
      () => assetLibraryFilterAssets(allAssets, categoryFilter, searchTokens),
      [allAssets, categoryFilter, searchTokens]
    );
    const frameSeqById = useMemo(() => {
      var _a2;
      return assetLibraryBuildFrameSeqById((_a2 = project == null ? void 0 : project.storyboard) == null ? void 0 : _a2.frames);
    }, [(_e = project == null ? void 0 : project.storyboard) == null ? void 0 : _e.frames]);
    function getAssetFrameHints(asset) {
      return assetLibraryGetFrameHints(asset, frameSeqById);
    }
    const entityFolders = useMemo(() => {
      return assetLibraryBuildEntityFolders(filteredAssets);
    }, [filteredAssets]);
    const categoryFolders = useMemo(() => {
      return assetLibraryBuildCategoryFolders(entityFolders);
    }, [entityFolders]);
    const visibleEntityFolders = useMemo(() => {
      return assetLibraryGetVisibleEntityFolders(entityFolders, assetExplorerCategory);
    }, [assetExplorerCategory, entityFolders]);
    useEffect(() => {
      if (!assetExplorerCategory) return;
      const stillExists = categoryFolders.some((x) => x.key === assetExplorerCategory);
      if (!stillExists) {
        setAssetExplorerCategory("");
        setAssetExplorerEntityKey("");
      }
    }, [assetExplorerCategory, categoryFolders]);
    useEffect(() => {
      if (!assetExplorerEntityKey) return;
      const stillExists = visibleEntityFolders.some((x) => x.key === assetExplorerEntityKey);
      if (!stillExists) setAssetExplorerEntityKey("");
    }, [assetExplorerEntityKey, visibleEntityFolders]);
    const activeCategoryFolder = useMemo(
      () => categoryFolders.find((x) => x.key === assetExplorerCategory) || null,
      [assetExplorerCategory, categoryFolders]
    );
    const activeEntityFolder = useMemo(() => {
      if (!assetExplorerCategory || !assetExplorerEntityKey) return null;
      return entityFolders.find((x) => x.category === assetExplorerCategory && x.key === assetExplorerEntityKey) || null;
    }, [assetExplorerCategory, assetExplorerEntityKey, entityFolders]);
    function openCategoryFolder(categoryKey) {
      setAssetExplorerCategory(categoryKey);
      setAssetExplorerEntityKey("");
    }
    function openEntityFolder(entity) {
      if (!(entity == null ? void 0 : entity.key)) return;
      setAssetExplorerCategory(entity.category);
      setAssetExplorerEntityKey(entity.key);
    }
    function resetExplorer() {
      setAssetExplorerCategory("");
      setAssetExplorerEntityKey("");
    }
    function goExplorerBack() {
      if (assetExplorerEntityKey) {
        setAssetExplorerEntityKey("");
        return;
      }
      if (assetExplorerCategory) {
        setAssetExplorerCategory("");
      }
    }
    function toggleEntityFrameHints(key) {
      setEntityFrameHintsOpen((prev) => {
        var _a2;
        return { ...prev, [key]: !((_a2 = prev[key]) != null ? _a2 : false) };
      });
    }
    function isFrameHintsVisible(entityKey, assetId) {
      const scopedAssetKey = `${entityKey}:${assetId}`;
      if (Object.prototype.hasOwnProperty.call(assetFrameHintsOpen, scopedAssetKey)) {
        return !!assetFrameHintsOpen[scopedAssetKey];
      }
      return !!entityFrameHintsOpen[entityKey];
    }
    function toggleAssetFrameHints(entityKey, assetId) {
      const scopedAssetKey = `${entityKey}:${assetId}`;
      setAssetFrameHintsOpen((prev) => {
        const current = Object.prototype.hasOwnProperty.call(prev, scopedAssetKey) ? !!prev[scopedAssetKey] : !!entityFrameHintsOpen[entityKey];
        return { ...prev, [scopedAssetKey]: !current };
      });
    }
    const selectedCount = selectedAssetRows().length;
    function selectAllFiltered() {
      setSelectedMap((prev) => {
        const next = { ...prev };
        filteredAssets.forEach((asset) => {
          if (asset == null ? void 0 : asset.asset_id) next[asset.asset_id] = true;
        });
        return next;
      });
    }
    return /* @__PURE__ */ React.createElement("div", null, /* @__PURE__ */ React.createElement("div", { className: "section-header" }, /* @__PURE__ */ React.createElement("h2", null, "\u{1F5C2}\uFE0F \u8D44\u4EA7\u5E93"), /* @__PURE__ */ React.createElement("div", { className: "section-divider" }), /* @__PURE__ */ React.createElement("span", { className: `status-badge ${hasAllCharacterAssets(project) ? "status-done" : "status-pending"}` }, hasAllCharacterAssets(project) ? "\u2713 \u89D2\u8272\u7D20\u6750\u9F50\u5907" : "\u25CB \u4ECD\u6709\u89D2\u8272\u7F3A\u7D20\u6750")), /* @__PURE__ */ React.createElement("div", { className: "card" }, /* @__PURE__ */ React.createElement("div", { className: "card-header" }, /* @__PURE__ */ React.createElement("span", { className: "step-num" }, "1"), "\u8D44\u4EA7\u6982\u89C8\u4E0E\u7B5B\u9009"), /* @__PURE__ */ React.createElement("div", { className: "card-body" }, /* @__PURE__ */ React.createElement("div", { className: "asset-library-overview" }, /* @__PURE__ */ React.createElement("div", { className: "config-item" }, /* @__PURE__ */ React.createElement("div", { className: "config-label" }, "\u5DF2\u6279\u51C6\u8D44\u4EA7"), /* @__PURE__ */ React.createElement("div", { className: "config-value" }, approvedTotal)), /* @__PURE__ */ React.createElement("div", { className: "config-item" }, /* @__PURE__ */ React.createElement("div", { className: "config-label" }, "\u5F85\u7B5B\u9009\u8349\u7A3F"), /* @__PURE__ */ React.createElement("div", { className: "config-value" }, draftTotal))), /* @__PURE__ */ React.createElement("div", { className: "asset-library-controls" }, /* @__PURE__ */ React.createElement("div", { className: "asset-library-filter-pills" }, /* @__PURE__ */ React.createElement(
      "button",
      {
        className: `asset-filter-pill ${categoryFilter === "all" ? "active" : ""}`,
        "data-testid": "asset-filter-all",
        onClick: () => setCategoryFilter("all")
      },
      "\u5168\u90E8 ",
      categoryCounts.all
    ), /* @__PURE__ */ React.createElement(
      "button",
      {
        className: `asset-filter-pill ${categoryFilter === "characters" ? "active" : ""}`,
        "data-testid": "asset-filter-characters",
        onClick: () => setCategoryFilter("characters")
      },
      "\u{1F464} \u89D2\u8272 ",
      categoryCounts.characters
    ), /* @__PURE__ */ React.createElement(
      "button",
      {
        className: `asset-filter-pill ${categoryFilter === "scenes" ? "active" : ""}`,
        "data-testid": "asset-filter-scenes",
        onClick: () => setCategoryFilter("scenes")
      },
      "\u{1F3DE}\uFE0F \u573A\u666F ",
      categoryCounts.scenes
    )), /* @__PURE__ */ React.createElement(
      "input",
      {
        className: "asset-library-search",
        "data-testid": "asset-library-search",
        value: search,
        onChange: (e) => setSearch(e.target.value),
        placeholder: "\u641C\u7D22\uFF1Aasset_id / \u6587\u4EF6\u540D / \u5B9E\u4F53\u540D / \u6765\u6E90\uFF08\u652F\u6301\u591A\u5173\u952E\u8BCD\uFF09"
      }
    )), loading && /* @__PURE__ */ React.createElement("div", { className: "loading-bar" }))), /* @__PURE__ */ React.createElement("div", { className: "card" }, /* @__PURE__ */ React.createElement("div", { className: "card-header" }, /* @__PURE__ */ React.createElement("span", { className: "step-num" }, "2"), "\u5355\u5F20\u8D44\u4EA7\u7BA1\u7406"), /* @__PURE__ */ React.createElement("div", { className: "card-body" }, /* @__PURE__ */ React.createElement("div", { className: "asset-library-batch-toolbar" }, /* @__PURE__ */ React.createElement("button", { className: "btn btn-ghost btn-sm", disabled: batchBusy, onClick: batchDeleteSelected }, "\u{1F5D1}\uFE0F \u6279\u91CF\u5220\u9664"), /* @__PURE__ */ React.createElement("button", { className: "btn btn-ghost btn-sm", disabled: batchBusy, onClick: batchCreateGroup }, "\u{1F9E9} \u6279\u91CF\u5EFA\u7EC4"), /* @__PURE__ */ React.createElement("button", { className: "btn btn-ghost btn-sm", onClick: selectAllFiltered }, "\u2611\uFE0F \u5168\u9009\u5F53\u524D\u7B5B\u9009"), /* @__PURE__ */ React.createElement(
      "input",
      {
        className: "asset-library-batch-input",
        value: batchGroupLabel,
        onChange: (e) => setBatchGroupLabel(e.target.value),
        placeholder: "\u8D44\u4EA7\u7EC4\u540D\u79F0\uFF08\u53EF\u9009\uFF09"
      }
    ), /* @__PURE__ */ React.createElement("button", { className: "btn btn-ghost btn-sm", onClick: clearSelection }, "\u53D6\u6D88\u9009\u62E9"), /* @__PURE__ */ React.createElement("span", { className: "asset-library-selection-meta" }, "\u5DF2\u9009 ", selectedCount, " \u9879 / \u5F53\u524D\u7B5B\u9009 ", filteredAssets.length, " \u9879")), !filteredAssets.length && /* @__PURE__ */ React.createElement("div", { className: "empty-state asset-library-empty" }, searchTokens.length || categoryFilter !== "all" ? "\u6CA1\u6709\u5339\u914D\u7ED3\u679C\uFF0C\u8BD5\u8BD5\u66F4\u6362\u5173\u952E\u8BCD\u6216\u5206\u7C7B" : "\u6682\u65E0\u53EF\u5C55\u793A\u8D44\u4EA7"), !!filteredAssets.length && /* @__PURE__ */ React.createElement("div", { className: "asset-folder-root-grid" }, /* @__PURE__ */ React.createElement("div", { className: "asset-folder-explain" }, "\u8D44\u6E90\u7BA1\u7406\u5668\u6A21\u5F0F\uFF1A\u6839\u76EE\u5F55 \u2192 \u5206\u7C7B\u6587\u4EF6\u5939 \u2192 \u5B9E\u4F53\u6587\u4EF6\u5939 \u2192 \u56FE\u7247\u3002\u4E0A\u4F20\u4F1A\u5199\u5165\u5F53\u524D\u6253\u5F00\u7684\u5B9E\u4F53\u6587\u4EF6\u5939\u3002"), /* @__PURE__ */ React.createElement("div", { className: "asset-explorer-toolbar" }, /* @__PURE__ */ React.createElement("div", { className: "asset-explorer-breadcrumb" }, /* @__PURE__ */ React.createElement("button", { className: "asset-explorer-crumb", onClick: resetExplorer }, "\u8D44\u4EA7\u5E93"), !!activeCategoryFolder && /* @__PURE__ */ React.createElement("span", { className: "asset-explorer-sep" }, "/"), !!activeCategoryFolder && /* @__PURE__ */ React.createElement("button", { className: "asset-explorer-crumb", onClick: () => openCategoryFolder(activeCategoryFolder.key) }, activeCategoryFolder.label), !!activeEntityFolder && /* @__PURE__ */ React.createElement("span", { className: "asset-explorer-sep" }, "/"), !!activeEntityFolder && /* @__PURE__ */ React.createElement("button", { className: "asset-explorer-crumb", onClick: () => openEntityFolder(activeEntityFolder) }, activeEntityFolder.entityName)), /* @__PURE__ */ React.createElement("div", { className: "asset-explorer-actions" }, !!activeEntityFolder && /* @__PURE__ */ React.createElement(
      "button",
      {
        className: "btn btn-primary btn-sm",
        disabled: uploading,
        onClick: () => {
          const input = document.createElement("input");
          input.type = "file";
          input.accept = "image/*";
          input.onchange = (e) => {
            var _a2;
            return uploadExternalAsset((_a2 = e.target.files) == null ? void 0 : _a2[0], activeEntityFolder);
          };
          input.click();
        }
      },
      uploading ? "\u23F3 \u4E0A\u4F20\u4E2D..." : `\u{1F4E4} \u4E0A\u4F20\u5230\u201C${activeEntityFolder.entityName}\u201D`
    ), /* @__PURE__ */ React.createElement("button", { className: "btn btn-ghost btn-sm", onClick: goExplorerBack, disabled: !activeCategoryFolder && !activeEntityFolder }, "\u4E0A\u4E00\u7EA7"), /* @__PURE__ */ React.createElement("button", { className: "btn btn-ghost btn-sm", onClick: onGoWorkbench }, "\u53BB\u7D20\u6750\u5DE5\u4F5C\u53F0\u7EE7\u7EED\u751F\u56FE"))), /* @__PURE__ */ React.createElement("div", { className: "asset-explorer-current-path" }, `\u5F53\u524D\u8DEF\u5F84\uFF1A\u8D44\u4EA7\u5E93${activeCategoryFolder ? ` / ${activeCategoryFolder.label}` : ""}${activeEntityFolder ? ` / ${activeEntityFolder.entityName}` : ""}`), !activeCategoryFolder && /* @__PURE__ */ React.createElement("div", { className: "asset-explorer-folder-grid asset-os-folder-grid" }, categoryFolders.map((category) => /* @__PURE__ */ React.createElement(
      "div",
      {
        key: category.key,
        className: "asset-explorer-folder-card asset-os-folder-card",
        onDoubleClick: () => openCategoryFolder(category.key),
        onClick: () => openCategoryFolder(category.key)
      },
      /* @__PURE__ */ React.createElement("div", { className: "os-folder-visual" }),
      /* @__PURE__ */ React.createElement("div", { className: "os-folder-title" }, category.label),
      /* @__PURE__ */ React.createElement("div", { className: "os-folder-meta" }, category.entities.length, "\u4E2A\u6587\u4EF6\u5939"),
      /* @__PURE__ */ React.createElement("div", { className: "os-folder-subtitle" }, category.assetCount, "\u5F20\u56FE \xB7 ", category.subtitle)
    ))), !!activeCategoryFolder && !activeEntityFolder && /* @__PURE__ */ React.createElement("div", { className: "asset-explorer-folder-grid asset-os-folder-grid" }, visibleEntityFolders.map((entity) => /* @__PURE__ */ React.createElement(
      "div",
      {
        key: entity.key,
        className: "asset-explorer-folder-card asset-os-folder-card",
        onDoubleClick: () => openEntityFolder(entity),
        onClick: () => openEntityFolder(entity)
      },
      /* @__PURE__ */ React.createElement("div", { className: "os-folder-visual" }),
      /* @__PURE__ */ React.createElement("div", { className: "os-folder-title" }, entity.entityName),
      /* @__PURE__ */ React.createElement("div", { className: "os-folder-meta" }, entity.count, "\u5F20"),
      /* @__PURE__ */ React.createElement("div", { className: "os-folder-subtitle" }, entity.category === "characters" ? "\u89D2\u8272\u5B9E\u4F53\u6587\u4EF6\u5939" : "\u573A\u666F\u5B9E\u4F53\u6587\u4EF6\u5939")
    ))), !!activeEntityFolder && /* @__PURE__ */ React.createElement(React.Fragment, null, /* @__PURE__ */ React.createElement("div", { className: "asset-folder-folder-actions" }, /* @__PURE__ */ React.createElement(
      "button",
      {
        className: "btn btn-ghost btn-sm",
        onClick: (e) => {
          e.stopPropagation();
          toggleEntityFrameHints(activeEntityFolder.key);
        }
      },
      !!entityFrameHintsOpen[activeEntityFolder.key] ? "\u9690\u85CF\u672C\u6587\u4EF6\u5939\u5206\u955C\u6807\u6CE8" : "\u663E\u793A\u672C\u6587\u4EF6\u5939\u5206\u955C\u6807\u6CE8"
    )), /* @__PURE__ */ React.createElement("div", { className: "asset-folder-leaf-grid" }, activeEntityFolder.assets.map((asset) => {
      var _a2;
      const imgSrc = String(asset.url || "").startsWith("http") ? asset.url : `${API}${asset.url || ""}`;
      const selected = !!selectedMap[asset.asset_id];
      const aspectRatio = getAspectRatioStyle(((_a2 = project == null ? void 0 : project.storyboard_settings) == null ? void 0 : _a2.output_aspect) || "16:9");
      const useCount = (asset.used_in_frames || []).length;
      const frameHints = getAssetFrameHints(asset);
      const frameHintVisible = isFrameHintsVisible(activeEntityFolder.key, asset.asset_id);
      return /* @__PURE__ */ React.createElement(
        "div",
        {
          key: asset.asset_id,
          "data-testid": `asset-card-${asset.asset_id}`,
          className: `asset-card-grid ${selected ? "selected" : ""}`,
          onClick: () => toggleSelect(asset.asset_id, !selected)
        },
        /* @__PURE__ */ React.createElement("div", { className: "asset-card-media" }, asset.url ? /* @__PURE__ */ React.createElement(
          "img",
          {
            src: imgSrc,
            alt: asset.asset_id,
            className: "asset-card-image",
            style: { aspectRatio },
            loading: "lazy",
            decoding: "async"
          }
        ) : /* @__PURE__ */ React.createElement("div", { className: "asset-card-empty" }, "\u{1F4C4} \u65E0\u56FE"), /* @__PURE__ */ React.createElement("div", { className: "asset-card-check" }, /* @__PURE__ */ React.createElement(
          "input",
          {
            type: "checkbox",
            checked: selected,
            onChange: (e) => {
              e.stopPropagation();
              toggleSelect(asset.asset_id, e.target.checked);
            }
          }
        )), useCount > 0 && /* @__PURE__ */ React.createElement("div", { className: "asset-card-use-tag", title: `\u5DF2\u5728 ${useCount} \u4E2A\u5206\u955C\u4F4D\u7F6E\u4E2D\u88AB\u5F15\u7528` }, "\u{1F517} ", useCount, "\u6B21"), /* @__PURE__ */ React.createElement("div", { className: "asset-card-type-tags" }, /* @__PURE__ */ React.createElement("span", { className: `asset-card-type-tag ${asset.category === "characters" ? "character" : "scene"}` }, asset.category === "characters" ? "\u{1F464} \u89D2\u8272" : "\u{1F3DE}\uFE0F \u573A\u666F"), /* @__PURE__ */ React.createElement("span", { className: "asset-card-type-tag asset-type" }, asset.asset_type))),
        /* @__PURE__ */ React.createElement("div", { className: "asset-card-meta" }, /* @__PURE__ */ React.createElement("div", { className: "asset-card-id" }, asset.asset_id), /* @__PURE__ */ React.createElement("div", { className: "asset-card-label" }, formatApprovedAssetLabel(asset)), /* @__PURE__ */ React.createElement("div", { className: "asset-card-entity" }, asset.entity_name), !!frameHints.length && /* @__PURE__ */ React.createElement("div", { className: "asset-card-frame-hints-wrap" }, /* @__PURE__ */ React.createElement(
          "button",
          {
            className: "asset-card-hints-toggle",
            onClick: (e) => {
              e.stopPropagation();
              toggleAssetFrameHints(activeEntityFolder.key, asset.asset_id);
            }
          },
          frameHintVisible ? "\u9690\u85CF\u5206\u955C\u6807\u6CE8" : "\u663E\u793A\u5206\u955C\u6807\u6CE8"
        ), frameHintVisible && /* @__PURE__ */ React.createElement("div", { className: "asset-card-frame-hints" }, "\u53EF\u7528\u5206\u955C\uFF1A", frameHints.join("\u3001"))), /* @__PURE__ */ React.createElement("div", { className: "asset-card-actions" }, /* @__PURE__ */ React.createElement(
          "button",
          {
            className: "btn btn-ghost btn-sm",
            onClick: (e) => {
              e.stopPropagation();
              navigator.clipboard.writeText(asset.url || "");
              toast("URL\u5DF2\u590D\u5236", "success");
            },
            style: { padding: "4px 8px", fontSize: "10px" }
          },
          "\u590D\u5236URL"
        ), /* @__PURE__ */ React.createElement("span", { className: "asset-card-source" }, asset.source ? `\u6765\u6E90: ${asset.source}` : "")))
      );
    })))))));
  }
  function CopyBox({ text, label, compact = false, hint = "\u70B9\u51FB\u590D\u5236" }) {
    const [copied, setCopied] = useState(false);
    function copy() {
      navigator.clipboard.writeText(text).then(() => {
        setCopied(true);
        setTimeout(() => setCopied(false), 1200);
      });
    }
    return /* @__PURE__ */ React.createElement("div", null, label && /* @__PURE__ */ React.createElement("div", { className: "vp-label" }, label), /* @__PURE__ */ React.createElement("div", { className: `prompt-box ${compact ? "compact" : ""}`, onClick: copy, style: { position: "relative" } }, text, copied && /* @__PURE__ */ React.createElement("div", { className: "copied-flash" }, "\u2713 \u5DF2\u590D\u5236")), /* @__PURE__ */ React.createElement("div", { className: "copy-hint" }, hint));
  }
  function Toasts({ toasts }) {
    return /* @__PURE__ */ React.createElement("div", { className: "toast-wrap" }, toasts.map((t) => /* @__PURE__ */ React.createElement("div", { key: t.id, className: `toast ${t.type}` }, t.msg)));
  }
  function Sidebar({
    activeWorkflowStep,
    onNavigateStep,
    projects,
    currentProject,
    projectData,
    setCurrentProject,
    onNewProject,
    onUploadScript,
    onOpenApiSettings,
    onOpenStory,
    outputAspectOptions = [],
    onProjectConfigChanged = null,
    stageStatus = {},
    workflowStatus = {}
  }) {
    var _a;
    const [baselineOpen, setBaselineOpen] = useState(false);
    const [baselineAspect, setBaselineAspect] = useState("16:9");
    const [baselineImageQuality, setBaselineImageQuality] = useState("2k");
    const [baselineVideoQuality, setBaselineVideoQuality] = useState("1080p");
    const [baselineStyle, setBaselineStyle] = useState("");
    const [baselineSaving, setBaselineSaving] = useState(false);
    useEffect(() => {
      var _a2;
      const gs = (projectData == null ? void 0 : projectData.global_settings) || {};
      const dp = (gs == null ? void 0 : gs.default_params) || {};
      const sb = (projectData == null ? void 0 : projectData.storyboard_settings) || {};
      const rawAspect = String((sb == null ? void 0 : sb.output_aspect) || (dp == null ? void 0 : dp.aspect_ratio) || "16:9").trim();
      const rawImageQuality = String((dp == null ? void 0 : dp.image_quality) || "").trim().toLowerCase();
      const rawVideoQuality = String(
        (dp == null ? void 0 : dp.video_quality) || String((sb == null ? void 0 : sb.video_resolution) || "").trim().toLowerCase() || "1080p"
      ).trim().toLowerCase();
      setBaselineAspect(rawAspect === "9:16" ? "9:16" : "16:9");
      setBaselineImageQuality(rawImageQuality === "4k" ? "4k" : "2k");
      setBaselineVideoQuality(rawVideoQuality === "720p" ? "720p" : "1080p");
      setBaselineStyle(String(((_a2 = projectData == null ? void 0 : projectData.style) == null ? void 0 : _a2.base) || "").trim());
    }, [currentProject == null ? void 0 : currentProject.id, projectData == null ? void 0 : projectData.global_settings, projectData == null ? void 0 : projectData.storyboard_settings, (_a = projectData == null ? void 0 : projectData.style) == null ? void 0 : _a.base]);
    async function saveBaseline() {
      var _a2;
      if (!(currentProject == null ? void 0 : currentProject.id)) return;
      setBaselineSaving(true);
      try {
        const pid = currentProject.id;
        const model = (projectData == null ? void 0 : projectData.video_model) || ((_a2 = projectData == null ? void 0 : projectData.storyboard) == null ? void 0 : _a2.video_model) || "seedance2.0";
        const vmRes = await fetch(`${API}/api/video-model-config`, {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            project_id: pid,
            video_model: model,
            output_aspect: baselineAspect,
            output_resolution: baselineVideoQuality.toUpperCase()
          })
        });
        const vmData = await vmRes.json().catch(() => ({}));
        if (!vmRes.ok) throw new Error(vmData.detail || "\u753B\u5E45/\u89C6\u9891\u8D28\u91CF\u4FDD\u5B58\u5931\u8D25");
        const outputQuality = baselineImageQuality === "4k" ? "high" : "medium";
        const gsRes = await fetch(`${API}/api/settings/${pid}`, {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            global_settings: {
              default_params: {
                aspect_ratio: baselineAspect,
                image_quality: baselineImageQuality,
                video_quality: baselineVideoQuality,
                output_quality: outputQuality
              }
            }
          })
        });
        const gsData = await gsRes.json().catch(() => ({}));
        if (!gsRes.ok) throw new Error(gsData.detail || "\u56FE\u7247\u8D28\u91CF\u4FDD\u5B58\u5931\u8D25");
        const styleRes = await fetch(`${API}/api/style/update`, {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            project_id: pid,
            layer: "base",
            rule: baselineStyle
          })
        });
        const styleData = await styleRes.json().catch(() => ({}));
        if (!styleRes.ok) throw new Error(styleData.detail || "\u98CE\u683C\u57FA\u7EBF\u4FDD\u5B58\u5931\u8D25");
        const ps = (projectData == null ? void 0 : projectData.project_settings) || {};
        const psRes = await fetch(`${API}/api/project-settings`, {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            project_id: pid,
            world_setting: baselineStyle,
            visual_style: (ps == null ? void 0 : ps.visual_style) || "",
            sound_style: (ps == null ? void 0 : ps.sound_style) || "",
            character_setting: (ps == null ? void 0 : ps.character_setting) || ""
          })
        });
        const psData = await psRes.json().catch(() => ({}));
        if (!psRes.ok) throw new Error(psData.detail || "\u9879\u76EE\u57FA\u7EBF\u5199\u5165\u5931\u8D25");
        onProjectConfigChanged && onProjectConfigChanged();
      } catch (err) {
        console.error("\u4FDD\u5B58\u9879\u76EE\u57FA\u7EBF\u5931\u8D25:", err);
        alert(`\u4FDD\u5B58\u5931\u8D25\uFF1A${err.message || err}`);
      } finally {
        setBaselineSaving(false);
      }
    }
    return /* @__PURE__ */ React.createElement("div", { className: "sidebar" }, /* @__PURE__ */ React.createElement("div", { className: "sidebar-logo" }, /* @__PURE__ */ React.createElement("h1", null, "\u6F2B\u5267", /* @__PURE__ */ React.createElement("br", null), "AI\u5DE5\u4F5C\u5BA4"), /* @__PURE__ */ React.createElement("span", null, "Manga AI Studio")), /* @__PURE__ */ React.createElement("div", { className: "sidebar-project" }, /* @__PURE__ */ React.createElement(
      "select",
      {
        "data-testid": "project-select",
        value: (currentProject == null ? void 0 : currentProject.id) || "",
        onChange: (e) => {
          const p = projects.find((x) => x.id === e.target.value);
          if (p) setCurrentProject(p);
        }
      },
      /* @__PURE__ */ React.createElement("option", { value: "" }, "-- \u9009\u62E9\u9879\u76EE --"),
      projects.map((p) => /* @__PURE__ */ React.createElement("option", { key: p.id, value: p.id }, p.name))
    ), /* @__PURE__ */ React.createElement("button", { className: "btn-new-project", onClick: onNewProject }, "\uFF0B \u65B0\u5EFA\u9879\u76EE"), /* @__PURE__ */ React.createElement("button", { className: "btn-upload-script", onClick: onUploadScript }, "\u{1F4C4} \u4E0A\u4F20\u5267\u672C"), /* @__PURE__ */ React.createElement("button", { className: "btn-upload-script", onClick: onOpenStory }, "\u270D\uFE0F \u5267\u672C\u521B\u4F5C"), /* @__PURE__ */ React.createElement("button", { className: "btn-upload-script", onClick: onOpenApiSettings }, "\u2699\uFE0F \u6A21\u578B\u914D\u7F6E"), !!(currentProject == null ? void 0 : currentProject.id) && /* @__PURE__ */ React.createElement("div", { style: { marginTop: "8px", borderTop: "1px dashed var(--color-border-sidebar-input)", paddingTop: "8px" } }, /* @__PURE__ */ React.createElement(
      "button",
      {
        className: "btn-upload-script",
        onClick: () => setBaselineOpen((v) => !v),
        style: { marginTop: 0 }
      },
      baselineOpen ? "\u25BE" : "\u25B8",
      " \u9879\u76EE\u57FA\u7EBF\u8BBE\u7F6E"
    ), baselineOpen && /* @__PURE__ */ React.createElement("div", { style: { marginTop: "8px", display: "grid", gap: "6px" } }, /* @__PURE__ */ React.createElement("div", { style: { fontSize: "11px", color: "var(--color-text-sidebar-muted)" } }, "\u753B\u5E45"), /* @__PURE__ */ React.createElement("select", { value: baselineAspect, onChange: (e) => setBaselineAspect(e.target.value) }, (outputAspectOptions.length ? outputAspectOptions : [{ value: "16:9", label: "16:9 \u6A2A\u5C4F" }, { value: "9:16", label: "9:16 \u7AD6\u5C4F" }]).map((opt) => /* @__PURE__ */ React.createElement("option", { key: opt.value, value: opt.value }, opt.label || opt.value))), /* @__PURE__ */ React.createElement("div", { style: { fontSize: "11px", color: "var(--color-text-sidebar-muted)" } }, "\u56FE\u7247\u8D28\u91CF"), /* @__PURE__ */ React.createElement("select", { value: baselineImageQuality, onChange: (e) => setBaselineImageQuality(e.target.value) }, /* @__PURE__ */ React.createElement("option", { value: "2k" }, "2K"), /* @__PURE__ */ React.createElement("option", { value: "4k" }, "4K\uFF08\u5931\u8D25\u81EA\u52A8\u964D\u7EA72K\uFF09")), /* @__PURE__ */ React.createElement("div", { style: { fontSize: "11px", color: "var(--color-text-sidebar-muted)" } }, "\u89C6\u9891\u8D28\u91CF"), /* @__PURE__ */ React.createElement("select", { value: baselineVideoQuality, onChange: (e) => setBaselineVideoQuality(e.target.value) }, /* @__PURE__ */ React.createElement("option", { value: "720p" }, "720P"), /* @__PURE__ */ React.createElement("option", { value: "1080p" }, "1080P")), /* @__PURE__ */ React.createElement("div", { style: { fontSize: "11px", color: "var(--color-text-sidebar-muted)" } }, "\u98CE\u683C\u57FA\u7EBF\uFF08\u5267\u672C/\u63D0\u53D6/\u751F\u56FE\u5171\u7528\uFF09"), /* @__PURE__ */ React.createElement(
      "textarea",
      {
        rows: 3,
        value: baselineStyle,
        onChange: (e) => setBaselineStyle(e.target.value),
        placeholder: "\u5982\uFF1A\u5199\u5B9E\u56FD\u98CE\u3001\u6696\u8272\u7535\u5F71\u5149\u3001\u4F4E\u9971\u548C\u51B7\u7070\u80CC\u666F",
        style: {
          width: "100%",
          borderRadius: "6px",
          border: "1px solid var(--color-border-sidebar-input)",
          background: "var(--color-bg-sidebar-input)",
          color: "var(--color-text-sidebar-input)",
          padding: "6px 8px",
          fontSize: "12px",
          resize: "vertical"
        }
      }
    ), /* @__PURE__ */ React.createElement("button", { className: "btn-new-project", onClick: saveBaseline, disabled: baselineSaving }, baselineSaving ? "\u4FDD\u5B58\u4E2D..." : "\u{1F4BE} \u4FDD\u5B58\u9879\u76EE\u57FA\u7EBF")))), /* @__PURE__ */ React.createElement("nav", { className: "sidebar-nav" }, /* @__PURE__ */ React.createElement("div", { className: "sidebar-nav-title" }, "Pipeline"), NAV.map((n) => {
      const isActive = activeWorkflowStep === n.id;
      return /* @__PURE__ */ React.createElement(
        "button",
        {
          key: n.id,
          "data-testid": `sidebar-nav-${n.id}`,
          className: `nav-item ${isActive ? "active" : ""}`,
          onClick: () => onNavigateStep(n.id)
        },
        /* @__PURE__ */ React.createElement("span", { className: "nav-icon" }, n.icon),
        n.label,
        /* @__PURE__ */ React.createElement(
          "span",
          {
            className: `nav-status ${workflowStatus[n.id] || stageStatus[n.id] || "pending"}`,
            "data-testid": `sidebar-nav-status-${n.id}`,
            "data-status": workflowStatus[n.id] || stageStatus[n.id] || "pending"
          },
          getWorkflowStatusIcon(workflowStatus[n.id] || stageStatus[n.id] || "pending")
        )
      );
    })));
  }
  function MobileProjectBar({ projects, currentProject, setCurrentProject, onNewProject, onUploadScript, onOpenStory }) {
    return /* @__PURE__ */ React.createElement("div", { className: "mobile-project" }, /* @__PURE__ */ React.createElement(
      "select",
      {
        value: (currentProject == null ? void 0 : currentProject.id) || "",
        onChange: (e) => {
          const p = projects.find((x) => x.id === e.target.value);
          if (p) setCurrentProject(p);
        }
      },
      /* @__PURE__ */ React.createElement("option", { value: "" }, "-- \u9009\u62E9\u9879\u76EE --"),
      projects.map((p) => /* @__PURE__ */ React.createElement("option", { key: p.id, value: p.id }, p.name))
    ), /* @__PURE__ */ React.createElement("div", { className: "mobile-project-actions" }, /* @__PURE__ */ React.createElement("button", { className: "btn btn-ghost btn-sm", onClick: onUploadScript }, "\u4E0A\u4F20\u5267\u672C"), /* @__PURE__ */ React.createElement("button", { className: "btn btn-ghost btn-sm", onClick: onOpenStory }, "\u5267\u672C\u521B\u4F5C"), /* @__PURE__ */ React.createElement("button", { className: "btn btn-primary btn-sm", onClick: onNewProject }, "\u65B0\u5EFA\u9879\u76EE")));
  }
  function MobileNav({ activeWorkflowStep, onNavigateStep, stageStatus = {}, workflowStatus = {} }) {
    return /* @__PURE__ */ React.createElement("div", { className: "mobile-nav" }, NAV.map((n) => {
      const isActive = activeWorkflowStep === n.id;
      const status = workflowStatus[n.id] || stageStatus[n.id] || "pending";
      return /* @__PURE__ */ React.createElement(
        "button",
        {
          key: n.id,
          "data-testid": `mobile-nav-${n.id}`,
          className: `mobile-nav-item ${isActive ? "active" : ""}`,
          onClick: () => onNavigateStep(n.id)
        },
        /* @__PURE__ */ React.createElement("span", { className: "icon" }, n.icon),
        /* @__PURE__ */ React.createElement("span", null, n.label),
        /* @__PURE__ */ React.createElement(
          "span",
          {
            className: `mobile-nav-state ${status}`,
            "data-testid": `mobile-nav-status-${n.id}`,
            "data-status": status
          },
          getWorkflowStatusIcon(status)
        )
      );
    }));
  }
  function ApiSettingsModal({
    onClose,
    projectId = "",
    providersConfig = {},
    currentModelConfig = null,
    currentGlobalSettings = null,
    onConfigSaved = null,
    toast = null,
    textApiKey,
    setTextApiKey,
    imageApiKey,
    setImageApiKey,
    videoApiKey,
    setVideoApiKey,
    videoApiEndpoint,
    setVideoApiEndpoint,
    videoStatusEndpoint,
    setVideoStatusEndpoint,
    seedanceModelId,
    setSeedanceModelId,
    wanModelId,
    setWanModelId
  }) {
    const providerItems = useMemo(() => {
      const raw = providersConfig && typeof providersConfig === "object" ? Object.entries(providersConfig) : [];
      return raw.map(([key, cfg]) => ({
        key,
        label: (cfg == null ? void 0 : cfg.label) || key,
        models: Array.isArray(cfg == null ? void 0 : cfg.models) ? cfg.models : [],
        defaultModel: String((cfg == null ? void 0 : cfg.default_model) || "").trim()
      })).filter((item) => !!item.key);
    }, [providersConfig]);
    const fallbackProvider = useMemo(() => {
      if (providerItems.some((item) => item.key === "deepseek")) return "deepseek";
      if (providerItems.length > 0) return providerItems[0].key;
      return "deepseek";
    }, [providerItems]);
    const [textProvider, setTextProvider] = useState(fallbackProvider);
    const [textModelName, setTextModelName] = useState("");
    const [imageModelName, setImageModelName] = useState("");
    const [saving, setSaving] = useState(false);
    const activeProvider = useMemo(
      () => providerItems.find((item) => item.key === textProvider) || null,
      [providerItems, textProvider]
    );
    const textModelCandidates = (activeProvider == null ? void 0 : activeProvider.models) || [];
    useEffect(() => {
      const mc = currentModelConfig && typeof currentModelConfig === "object" ? currentModelConfig : {};
      const aiModel = (currentGlobalSettings == null ? void 0 : currentGlobalSettings.ai_model) && typeof currentGlobalSettings.ai_model === "object" ? currentGlobalSettings.ai_model : {};
      const providerFromConfig = String(mc.provider || "").trim();
      const hasProvider = providerItems.some((item) => item.key === providerFromConfig);
      const nextProvider = providerFromConfig && hasProvider ? providerFromConfig : fallbackProvider;
      const meta = providerItems.find((item) => item.key === nextProvider) || null;
      const defaultTextModel = (meta == null ? void 0 : meta.defaultModel) || "deepseek-chat";
      const nextTextModel = String(mc.model_name || aiModel.story_model || defaultTextModel || "").trim() || defaultTextModel;
      const nextImageModel = String(aiModel.image_model || "wan-2.2").trim() || "wan-2.2";
      setTextProvider(nextProvider);
      setTextModelName(nextTextModel);
      setImageModelName(nextImageModel);
    }, [currentModelConfig, currentGlobalSettings, providerItems, fallbackProvider]);
    function handleTextProviderChange(nextProvider) {
      setTextProvider(nextProvider);
      const meta = providerItems.find((item) => item.key === nextProvider) || null;
      const defaultTextModel = String((meta == null ? void 0 : meta.defaultModel) || "").trim();
      if (defaultTextModel) {
        setTextModelName(defaultTextModel);
      }
    }
    async function saveAndClose() {
      const pid = String(projectId || "").trim();
      if (!pid) {
        toast && toast("\u8BF7\u5148\u9009\u62E9\u9879\u76EE\uFF0C\u518D\u4FDD\u5B58\u6A21\u578B\u914D\u7F6E", "error");
        return;
      }
      const normalizedTextModel = String(textModelName || "").trim();
      const normalizedImageModel = String(imageModelName || "").trim() || "wan-2.2";
      if (!normalizedTextModel) {
        toast && toast("\u8BF7\u586B\u5199\u6587\u5B57\u6A21\u578B\u540D\u79F0", "error");
        return;
      }
      if (!textProvider) {
        toast && toast("\u8BF7\u5148\u9009\u62E9\u6587\u5B57\u6A21\u578B\u63D0\u4F9B\u5546", "error");
        return;
      }
      setSaving(true);
      try {
        const modelRes = await fetch(`${API}/api/model-config`, {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            project_id: pid,
            provider: textProvider,
            model_name: normalizedTextModel,
            api_key: String(textApiKey || ""),
            img_provider: "",
            img_api_key: String(imageApiKey || "")
          })
        });
        const modelData = await modelRes.json().catch(() => ({}));
        if (!modelRes.ok) {
          throw new Error(modelData.detail || "\u6A21\u578B\u914D\u7F6E\u4FDD\u5B58\u5931\u8D25");
        }
        const currentGlobal = currentGlobalSettings && typeof currentGlobalSettings === "object" ? JSON.parse(JSON.stringify(currentGlobalSettings)) : {};
        if (!currentGlobal.ai_model || typeof currentGlobal.ai_model !== "object") currentGlobal.ai_model = {};
        if (!currentGlobal.api_keys || typeof currentGlobal.api_keys !== "object") currentGlobal.api_keys = {};
        currentGlobal.ai_model.story_model = normalizedTextModel;
        currentGlobal.ai_model.image_model = normalizedImageModel;
        currentGlobal.api_keys.text = String(textApiKey || "");
        currentGlobal.api_keys.image = String(imageApiKey || "");
        currentGlobal.api_keys.video = String(videoApiKey || "");
        const settingsRes = await fetch(`${API}/api/settings/${pid}`, {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ global_settings: currentGlobal })
        });
        const settingsData = await settingsRes.json().catch(() => ({}));
        if (!settingsRes.ok) {
          throw new Error(settingsData.detail || "\u5168\u5C40\u8BBE\u5B9A\u4FDD\u5B58\u5931\u8D25");
        }
        toast && toast("\u6A21\u578B\u914D\u7F6E\u5DF2\u4FDD\u5B58", "success");
        onConfigSaved && onConfigSaved();
        onClose();
      } catch (e) {
        toast && toast(`\u4FDD\u5B58\u5931\u8D25\uFF1A${e.message || e}`, "error");
      }
      setSaving(false);
    }
    const imageModelSuggestions = ["wan-2.2", "wan-2.2-plus", "flux-dev", "sdxl"];
    return /* @__PURE__ */ React.createElement("div", { className: "modal-overlay", onClick: onClose }, /* @__PURE__ */ React.createElement("div", { className: "modal", style: { maxWidth: "680px" }, onClick: (e) => e.stopPropagation() }, /* @__PURE__ */ React.createElement("div", { className: "modal-head" }, "\u6A21\u578B API \u914D\u7F6E\u4E2D\u5FC3"), /* @__PURE__ */ React.createElement("div", { className: "modal-body" }, /* @__PURE__ */ React.createElement("div", { className: "api-settings-grid" }, /* @__PURE__ */ React.createElement("div", { className: "api-setting-card" }, /* @__PURE__ */ React.createElement("h4", null, "1. \u6587\u672C\u6A21\u578B\uFF08\u5C0F\u8BF4\u521B\u4F5C / \u5267\u672C\u63D0\u70BC / \u63D0\u793A\u8BCD\u751F\u6210\uFF09"), /* @__PURE__ */ React.createElement(
      "input",
      {
        type: "password",
        value: textApiKey,
        onChange: (e) => setTextApiKey(e.target.value),
        placeholder: "\u8F93\u5165\u6587\u672C\u6A21\u578B API Key"
      }
    ), /* @__PURE__ */ React.createElement("div", { className: "api-setting-label" }, "\u63D0\u4F9B\u5546"), /* @__PURE__ */ React.createElement("select", { value: textProvider, onChange: (e) => handleTextProviderChange(e.target.value) }, providerItems.map((item) => /* @__PURE__ */ React.createElement("option", { key: item.key, value: item.key }, item.label))), /* @__PURE__ */ React.createElement("div", { className: "api-setting-label" }, "\u6A21\u578B\u540D\u79F0"), /* @__PURE__ */ React.createElement(
      "input",
      {
        value: textModelName,
        onChange: (e) => setTextModelName(e.target.value),
        placeholder: "\u4F8B\u5982\uFF1Adeepseek-chat"
      }
    ), textModelCandidates.length > 0 && /* @__PURE__ */ React.createElement("div", { className: "api-model-chip-row" }, textModelCandidates.map((model) => /* @__PURE__ */ React.createElement(
      "button",
      {
        key: model,
        className: `api-model-chip ${textModelName === model ? "active" : ""}`,
        type: "button",
        onClick: () => setTextModelName(model)
      },
      model
    ))), /* @__PURE__ */ React.createElement("p", null, "\u7528\u4E8E\u6587\u5B57\u76F8\u5173 AI \u80FD\u529B\uFF0C\u5EFA\u8BAE\u957F\u671F\u56FA\u5B9A\u4E00\u4E2A\u53EF\u7528 key\u3002")), /* @__PURE__ */ React.createElement("div", { className: "api-setting-card" }, /* @__PURE__ */ React.createElement("h4", null, "2. \u56FE\u7247\u6A21\u578B\uFF08\u89D2\u8272\u56FE / \u573A\u666F\u56FE\uFF09"), /* @__PURE__ */ React.createElement(
      "input",
      {
        type: "password",
        value: imageApiKey,
        onChange: (e) => setImageApiKey(e.target.value),
        placeholder: "\u8F93\u5165\u56FE\u7247\u6A21\u578B API Key"
      }
    ), /* @__PURE__ */ React.createElement("div", { className: "api-setting-label" }, "\u6A21\u578B\u540D\u79F0"), /* @__PURE__ */ React.createElement(
      "input",
      {
        value: imageModelName,
        onChange: (e) => setImageModelName(e.target.value),
        placeholder: "\u4F8B\u5982\uFF1Awan-2.2"
      }
    ), /* @__PURE__ */ React.createElement("div", { className: "api-model-chip-row" }, imageModelSuggestions.map((model) => /* @__PURE__ */ React.createElement(
      "button",
      {
        key: model,
        className: `api-model-chip ${imageModelName === model ? "active" : ""}`,
        type: "button",
        onClick: () => setImageModelName(model)
      },
      model
    ))), /* @__PURE__ */ React.createElement("p", null, "\u7D20\u6750\u9875\u751F\u56FE\u4F1A\u81EA\u52A8\u4F7F\u7528\u6B64 key \u4E0E\u6A21\u578B\u540D\u79F0\u3002")), /* @__PURE__ */ React.createElement("div", { className: "api-setting-card" }, /* @__PURE__ */ React.createElement("h4", null, "3. \u89C6\u9891\u6A21\u578B\uFF08\u76F4\u8FDE\u751F\u6210\uFF09"), /* @__PURE__ */ React.createElement(
      "input",
      {
        type: "password",
        value: videoApiKey,
        onChange: (e) => setVideoApiKey(e.target.value),
        placeholder: "\u8F93\u5165\u4E91\u89C6\u9891\u670D\u52A1 Token\uFF08CLOUD_VIDEO_API_TOKEN\uFF09"
      }
    ), /* @__PURE__ */ React.createElement(
      "input",
      {
        value: videoApiEndpoint,
        onChange: (e) => setVideoApiEndpoint(e.target.value),
        placeholder: "\u89C6\u9891\u63D0\u4EA4\u63A5\u53E3 URL\uFF08\u4F8B\u5982: http://\u670D\u52A1\u5668IP:8788/v1/videos/submit\uFF09",
        style: { marginTop: "8px" }
      }
    ), /* @__PURE__ */ React.createElement(
      "input",
      {
        value: videoStatusEndpoint,
        onChange: (e) => setVideoStatusEndpoint(e.target.value),
        placeholder: "\u89C6\u9891\u72B6\u6001\u63A5\u53E3 URL\uFF08\u4F8B\u5982: http://\u670D\u52A1\u5668IP:8788/v1/videos/tasks/{task_id}\uFF09",
        style: { marginTop: "8px" }
      }
    ), /* @__PURE__ */ React.createElement(
      "input",
      {
        value: seedanceModelId,
        onChange: (e) => setSeedanceModelId(e.target.value),
        placeholder: "Seedance \u6A21\u578BID\uFF08\u53EF\u9009\uFF09",
        style: { marginTop: "8px" }
      }
    ), /* @__PURE__ */ React.createElement(
      "input",
      {
        value: wanModelId,
        onChange: (e) => setWanModelId(e.target.value),
        placeholder: "Wan \u6A21\u578BID\uFF08\u53EF\u9009\uFF09",
        style: { marginTop: "8px" }
      }
    ), /* @__PURE__ */ React.createElement("p", null, '\u5206\u955C\u9875\u70B9\u51FB\u201C\u751F\u6210\u89C6\u9891"\u4F1A\u76F4\u63A5\u8C03\u7528\u4EE5\u4E0A\u63A5\u53E3\u5E76\u81EA\u52A8\u56DE\u586B\u9884\u89C8\u3002'))), !projectId && /* @__PURE__ */ React.createElement("div", { className: "api-setting-project-hint" }, "\u8BF7\u5148\u5728\u5DE6\u4FA7\u9009\u62E9\u9879\u76EE\uFF0C\u518D\u4FDD\u5B58\u6A21\u578B\u914D\u7F6E\u3002")), /* @__PURE__ */ React.createElement("div", { className: "modal-foot" }, /* @__PURE__ */ React.createElement("button", { className: "btn btn-ghost", onClick: onClose, disabled: saving }, "\u53D6\u6D88"), /* @__PURE__ */ React.createElement("button", { className: "btn btn-primary", onClick: saveAndClose, disabled: saving || !projectId }, saving ? "\u4FDD\u5B58\u4E2D..." : "\u4FDD\u5B58\u5E76\u5173\u95ED"))));
  }
  function NewProjectModal({ onClose, onCreate }) {
    const [name, setName] = useState("");
    async function submit() {
      if (!name.trim()) return;
      const res = await fetch(`${API}/api/projects`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ name })
      });
      const data = await res.json();
      onCreate(data);
      onClose();
    }
    return /* @__PURE__ */ React.createElement("div", { className: "modal-overlay", onClick: onClose }, /* @__PURE__ */ React.createElement("div", { className: "modal", onClick: (e) => e.stopPropagation() }, /* @__PURE__ */ React.createElement("div", { className: "modal-head" }, "\u65B0\u5EFA\u9879\u76EE"), /* @__PURE__ */ React.createElement("div", { className: "modal-body" }, /* @__PURE__ */ React.createElement("div", { className: "form-group" }, /* @__PURE__ */ React.createElement("label", null, "\u9879\u76EE\u540D\u79F0"), /* @__PURE__ */ React.createElement(
      "input",
      {
        value: name,
        onChange: (e) => setName(e.target.value),
        placeholder: "\u5982\uFF1A\u661F\u8FB0\u5927\u6D77\xB7\u7B2C\u4E00\u5377",
        onKeyDown: (e) => e.key === "Enter" && submit(),
        autoFocus: true
      }
    ))), /* @__PURE__ */ React.createElement("div", { className: "modal-foot" }, /* @__PURE__ */ React.createElement("button", { className: "btn btn-ghost", onClick: onClose }, "\u53D6\u6D88"), /* @__PURE__ */ React.createElement("button", { className: "btn btn-primary", onClick: submit }, "\u521B\u5EFA"))));
  }
  function UploadScriptModal({ onClose, onCreate, apiKey, toast }) {
    const [step, setStep] = useState("pick");
    const [file, setFile] = useState(null);
    const [projectName, setProjectName] = useState("");
    const [dragOver, setDragOver] = useState(false);
    const [stepText, setStepText] = useState("");
    const [result, setResult] = useState(null);
    const fileInputRef = useRef(null);
    const ACCEPT = ".txt,.docx,.pdf";
    function handleFile(f) {
      if (!f) return;
      const ext = f.name.split(".").pop().toLowerCase();
      if (!["txt", "docx", "pdf"].includes(ext)) {
        toast("\u53EA\u652F\u6301 txt / docx / pdf \u683C\u5F0F", "error");
        return;
      }
      setFile(f);
      setProjectName(f.name.replace(/\.[^.]+$/, "").slice(0, 40));
      setStep("naming");
    }
    function onDrop(e) {
      e.preventDefault();
      setDragOver(false);
      handleFile(e.dataTransfer.files[0]);
    }
    async function startParsing() {
      if (!file) return;
      if (!apiKey) {
        toast("\u8BF7\u5148\u5728\u9876\u90E8\u586B\u5199 API Key", "error");
        return;
      }
      setStep("parsing");
      const steps = [
        "\u6B63\u5728\u8BFB\u53D6\u6587\u4EF6\u5185\u5BB9...",
        "AI \u6B63\u5728\u8BC6\u522B\u7AE0\u8282\u7ED3\u6784...",
        "\u6B63\u5728\u6574\u7406\u5267\u672C\u6570\u636E...",
        "\u6B63\u5728\u521B\u5EFA\u9879\u76EE..."
      ];
      let si = 0;
      setStepText(steps[0]);
      const timer = setInterval(() => {
        si = Math.min(si + 1, steps.length - 1);
        setStepText(steps[si]);
      }, 3e3);
      try {
        const formData = new FormData();
        formData.append("file", file);
        formData.append("project_name", projectName.trim() || file.name.replace(/\.[^.]+$/, ""));
        formData.append("api_key", apiKey);
        const res = await fetch(`${API}/api/story/upload-script`, {
          method: "POST",
          body: formData
        });
        clearInterval(timer);
        if (!res.ok) {
          const err = await res.json().catch(() => ({}));
          throw new Error(err.detail || "\u89E3\u6790\u5931\u8D25");
        }
        const data = await res.json();
        setResult(data);
        setStep("done");
      } catch (e) {
        clearInterval(timer);
        toast("\u4E0A\u4F20\u5931\u8D25\uFF1A" + e.message, "error");
        setStep("naming");
      }
    }
    function confirm() {
      if (result) {
        onCreate(result.project);
        onClose();
      }
    }
    return /* @__PURE__ */ React.createElement("div", { className: "modal-overlay", onClick: onClose }, /* @__PURE__ */ React.createElement("div", { className: "modal", style: { maxWidth: "480px" }, onClick: (e) => e.stopPropagation() }, /* @__PURE__ */ React.createElement("div", { className: "modal-head" }, "\u{1F4C4} \u4E0A\u4F20\u5267\u672C"), /* @__PURE__ */ React.createElement("div", { className: "modal-body" }, step === "pick" && /* @__PURE__ */ React.createElement(React.Fragment, null, /* @__PURE__ */ React.createElement(
      "div",
      {
        className: `upload-drop-zone ${dragOver ? "drag-over" : ""}`,
        onDragOver: (e) => {
          e.preventDefault();
          setDragOver(true);
        },
        onDragLeave: () => setDragOver(false),
        onDrop,
        onClick: () => {
          var _a;
          return (_a = fileInputRef.current) == null ? void 0 : _a.click();
        }
      },
      /* @__PURE__ */ React.createElement("div", { className: "drop-icon" }, "\u{1F4C4}"),
      /* @__PURE__ */ React.createElement("p", null, /* @__PURE__ */ React.createElement("strong", null, "\u70B9\u51FB\u9009\u62E9\u6587\u4EF6"), "\u6216\u62D6\u62FD\u5230\u6B64\u5904"),
      /* @__PURE__ */ React.createElement("p", null, "\u652F\u6301 txt \xB7 docx \xB7 pdf")
    ), /* @__PURE__ */ React.createElement(
      "input",
      {
        ref: fileInputRef,
        type: "file",
        accept: ACCEPT,
        style: { display: "none" },
        onChange: (e) => handleFile(e.target.files[0])
      }
    )), step === "naming" && /* @__PURE__ */ React.createElement(React.Fragment, null, /* @__PURE__ */ React.createElement("div", { style: {
      background: "var(--paper2)",
      borderRadius: "6px",
      padding: "10px 12px",
      marginBottom: "14px",
      fontSize: "12px",
      color: "var(--muted)",
      display: "flex",
      alignItems: "center",
      gap: "8px"
    } }, /* @__PURE__ */ React.createElement("span", { style: { fontSize: "20px" } }, "\u{1F4C4}"), /* @__PURE__ */ React.createElement("div", null, /* @__PURE__ */ React.createElement("div", { style: { fontWeight: 600, color: "var(--ink)" } }, file == null ? void 0 : file.name), /* @__PURE__ */ React.createElement("div", null, ((file == null ? void 0 : file.size) / 1024).toFixed(1), " KB")), /* @__PURE__ */ React.createElement(
      "button",
      {
        className: "btn btn-ghost btn-sm",
        style: { marginLeft: "auto" },
        onClick: () => {
          setFile(null);
          setStep("pick");
        }
      },
      "\u6362\u6587\u4EF6"
    )), /* @__PURE__ */ React.createElement("div", { className: "form-group" }, /* @__PURE__ */ React.createElement("label", null, "\u9879\u76EE\u540D\u79F0"), /* @__PURE__ */ React.createElement(
      "input",
      {
        value: projectName,
        onChange: (e) => setProjectName(e.target.value),
        placeholder: "\u5982\uFF1A\u661F\u8FB0\u5927\u6D77\xB7\u7B2C\u4E00\u5377",
        onKeyDown: (e) => e.key === "Enter" && startParsing(),
        autoFocus: true
      }
    )), /* @__PURE__ */ React.createElement("div", { style: { fontSize: "12px", color: "var(--muted)", marginTop: "8px" } }, "AI \u5C06\u81EA\u52A8\u8BC6\u522B\u5267\u672C\u7AE0\u8282\u7ED3\u6784\uFF08\u652F\u6301\u683C\u5F0F\u4E0D\u89C4\u8303\u7684\u5267\u672C\uFF09")), step === "parsing" && /* @__PURE__ */ React.createElement("div", { className: "upload-progress" }, /* @__PURE__ */ React.createElement("div", { className: "loading-bar", style: { marginBottom: "16px" } }), /* @__PURE__ */ React.createElement("div", { className: "step-text" }, stepText), /* @__PURE__ */ React.createElement("div", { style: { fontSize: "11px", color: "#666", marginTop: "8px" } }, "\u6839\u636E\u5267\u672C\u957F\u5EA6\uFF0C\u901A\u5E38\u9700\u8981 15-60 \u79D2")), step === "done" && result && /* @__PURE__ */ React.createElement("div", null, /* @__PURE__ */ React.createElement("div", { style: {
      background: "#d4edda",
      borderRadius: "6px",
      padding: "12px 14px",
      marginBottom: "14px",
      color: "#155724"
    } }, /* @__PURE__ */ React.createElement("div", { style: { fontWeight: 600, marginBottom: "4px" } }, "\u2713 \u5267\u672C\u89E3\u6790\u5B8C\u6210"), /* @__PURE__ */ React.createElement("div", { style: { fontSize: "12px" } }, "\u5171\u8BC6\u522B ", /* @__PURE__ */ React.createElement("strong", null, result.chapter_count), " \u4E2A\u7AE0\u8282", result.truncated && "\uFF08\u6587\u4EF6\u8F83\u957F\uFF0C\u5DF2\u5904\u7406\u524D\u6BB5\uFF0C\u53EF\u540E\u7EED\u8FFD\u52A0\uFF09")), /* @__PURE__ */ React.createElement("div", { className: "story-meta", style: { marginBottom: "0" } }, /* @__PURE__ */ React.createElement("div", { className: "story-meta-item" }, /* @__PURE__ */ React.createElement("div", { className: "label" }, "\u4F5C\u54C1\u540D\u79F0"), /* @__PURE__ */ React.createElement("div", { className: "value" }, result.story.title)), /* @__PURE__ */ React.createElement("div", { className: "story-meta-item" }, /* @__PURE__ */ React.createElement("div", { className: "label" }, "\u9898\u6750"), /* @__PURE__ */ React.createElement("div", { className: "value" }, result.story.genre))), result.story.synopsis && /* @__PURE__ */ React.createElement("div", { style: {
      fontSize: "12px",
      color: "var(--muted)",
      lineHeight: "1.7",
      marginTop: "10px",
      padding: "8px 10px",
      background: "var(--paper2)",
      borderRadius: "4px"
    } }, result.story.synopsis))), /* @__PURE__ */ React.createElement("div", { className: "modal-foot" }, /* @__PURE__ */ React.createElement("button", { className: "btn btn-ghost", onClick: onClose }, step === "done" ? "\u5173\u95ED" : "\u53D6\u6D88"), step === "naming" && /* @__PURE__ */ React.createElement("button", { className: "btn btn-primary", onClick: startParsing }, "\u{1F916} AI \u89E3\u6790\u7AE0\u8282"), step === "done" && /* @__PURE__ */ React.createElement("button", { className: "btn btn-primary", onClick: confirm }, "\u8FDB\u5165\u9879\u76EE \u2192"))));
  }
  function useAppController(toast) {
    const [page, setPage] = useState("assets");
    const [projects, setProjects] = useState([]);
    const [currentProjectMeta, setCurrentProjectMeta] = useState(null);
    const [projectData, setProjectData] = useState(null);
    const [apiKey, setApiKey] = useState("");
    const [imgApiKey, setImgApiKey] = useState("");
    const [videoApiKey, setVideoApiKey] = useState("");
    const [videoApiEndpoint, setVideoApiEndpoint] = useState(() => localStorage.getItem("manga_video_api_endpoint") || "");
    const [videoStatusEndpoint, setVideoStatusEndpoint] = useState(() => localStorage.getItem("manga_video_status_endpoint") || "");
    const [seedanceModelId, setSeedanceModelId] = useState(() => localStorage.getItem("manga_video_seedance_model_id") || "");
    const [wanModelId, setWanModelId] = useState(() => localStorage.getItem("manga_video_wan_model_id") || "");
    const [videoModelOptions, setVideoModelOptions] = useState(() => [...DEFAULT_VIDEO_MODEL_OPTIONS]);
    const [outputAspectOptions, setOutputAspectOptions] = useState(() => [...DEFAULT_OUTPUT_ASPECT_OPTIONS]);
    const [providersConfig, setProvidersConfig] = useState({});
    const [showNewProject, setShowNewProject] = useState(false);
    const [showUploadScript, setShowUploadScript] = useState(false);
    const [showApiSettings, setShowApiSettings] = useState(false);
    const [assetStudioTarget, setAssetStudioTarget] = useState(null);
    const [stageStatus, setStageStatus] = useState(() => computeWorkflowStatus(null));
    const pipelineEsRef = useRef(null);
    const loadProjects = useCallback(async () => {
      try {
        const res = await fetch(`${API}/api/projects`);
        const data = await res.json();
        setProjects(data.projects || []);
      } catch (_) {
      }
    }, []);
    const loadRuntimeConfig = useCallback(async () => {
      try {
        const res = await fetch(`${API}/api/config/all`);
        if (!res.ok) return;
        const data = await res.json();
        const vmOptions = mapVideoModelOptions(data == null ? void 0 : data.video_models);
        const aspectOptions = mapAspectOptions(data == null ? void 0 : data.output_aspects);
        setProvidersConfig((data == null ? void 0 : data.providers) || {});
        VIDEO_MODEL_OPTIONS = [...vmOptions];
        OUTPUT_ASPECT_OPTIONS = [...aspectOptions];
        setVideoModelOptions(vmOptions);
        setOutputAspectOptions(aspectOptions);
      } catch (_) {
      }
    }, []);
    const loadProjectData = useCallback(async (projectId) => {
      if (!projectId) return;
      try {
        const res = await fetch(`${API}/api/projects/${projectId}`);
        const data = await res.json();
        setProjectData(data);
      } catch (_) {
      }
    }, []);
    const loadWorkflowStatus = useCallback(async (projectId) => {
      if (!projectId) return;
      try {
        const res = await fetch(`${API}/api/workflow/status/${projectId}`);
        if (!res.ok) return;
        const data = await res.json().catch(() => ({}));
        const ws = (data == null ? void 0 : data.workflow_status) || {};
        const normalized = {};
        Object.entries(ws).forEach(([stageId, status]) => {
          normalized[normalizeWorkflowStageId(stageId)] = status;
        });
        setStageStatus((prev) => ({ ...prev, ...normalized }));
      } catch (_) {
      }
    }, []);
    function syncRuntimeApiFromGlobalSettings(globalSettings) {
      const keys = (globalSettings == null ? void 0 : globalSettings.api_keys) || {};
      const textKey = keys.text || keys.deepseek || keys.openai || keys.claude || "";
      const imageKey = keys.image || "";
      const videoKey = keys.video || keys.seedance || "";
      if (typeof textKey === "string") setApiKey(textKey);
      if (typeof imageKey === "string") setImgApiKey(imageKey);
      if (typeof videoKey === "string") setVideoApiKey(videoKey);
    }
    const refreshProject = useCallback(() => {
      if (!(currentProjectMeta == null ? void 0 : currentProjectMeta.id)) return;
      loadProjectData(currentProjectMeta.id);
      loadWorkflowStatus(currentProjectMeta.id);
    }, [currentProjectMeta == null ? void 0 : currentProjectMeta.id, loadProjectData, loadWorkflowStatus]);
    const mergedProject = useMemo(() => {
      if (!currentProjectMeta) return null;
      return { ...currentProjectMeta, ...projectData || {} };
    }, [currentProjectMeta, projectData]);
    const workflowStatus = useMemo(
      () => computeWorkflowStatus(mergedProject, stageStatus),
      [mergedProject, stageStatus]
    );
    const activeWorkflowStep = useMemo(
      () => getWorkflowActiveStep(page, workflowStatus),
      [page, workflowStatus]
    );
    const handleProjectCreated = useCallback((meta, jumpTo) => {
      setProjects((prev) => [...prev, meta]);
      setCurrentProjectMeta(meta);
      setProjectData(null);
      if (jumpTo) setPage(jumpTo);
      toast("\u9879\u76EE\u5DF2\u521B\u5EFA", "success");
    }, [toast]);
    const handleWorkflowStepNavigation = useCallback((stepId) => {
      const target = WORKFLOW_STEPS.find((step) => step.id === stepId);
      if (!target) return;
      if (!currentProjectMeta) {
        toast("\u8BF7\u5148\u9009\u62E9\u6216\u521B\u5EFA\u9879\u76EE", "info");
        return;
      }
      const blockedStep = getBlockedWorkflowStep(stepId, workflowStatus);
      if (blockedStep) {
        toast(`\u8BF7\u5148\u5B8C\u6210\u300C${blockedStep.label}\u300D`, "info");
        return;
      }
      if (page !== target.page) {
        setPage(target.page);
      }
    }, [currentProjectMeta, workflowStatus, page, toast]);
    const openAssetStudioTarget = useCallback((target) => {
      if (!target || !target.id || !target.category) return;
      const next = { ...target };
      next.id = String(target.id);
      next.category = String(target.category);
      next.name = String(target.name || target.id);
      setAssetStudioTarget(next);
      setPage("asset-target");
    }, []);
    const closeAssetStudioTarget = useCallback(() => {
      setPage("assets");
    }, []);
    useEffect(() => {
      loadProjects();
    }, [loadProjects]);
    useEffect(() => {
      loadRuntimeConfig();
    }, [loadRuntimeConfig]);
    useEffect(() => {
      if (currentProjectMeta == null ? void 0 : currentProjectMeta.id) loadProjectData(currentProjectMeta.id);
    }, [currentProjectMeta == null ? void 0 : currentProjectMeta.id, loadProjectData]);
    useEffect(() => {
      setAssetStudioTarget(null);
    }, [currentProjectMeta == null ? void 0 : currentProjectMeta.id]);
    useEffect(() => {
      if (currentProjectMeta == null ? void 0 : currentProjectMeta.id) loadWorkflowStatus(currentProjectMeta.id);
    }, [currentProjectMeta == null ? void 0 : currentProjectMeta.id, loadWorkflowStatus]);
    useEffect(() => {
      localStorage.setItem("manga_video_api_endpoint", videoApiEndpoint);
    }, [videoApiEndpoint]);
    useEffect(() => {
      localStorage.setItem("manga_video_status_endpoint", videoStatusEndpoint);
    }, [videoStatusEndpoint]);
    useEffect(() => {
      localStorage.setItem("manga_video_seedance_model_id", seedanceModelId);
    }, [seedanceModelId]);
    useEffect(() => {
      localStorage.setItem("manga_video_wan_model_id", wanModelId);
    }, [wanModelId]);
    useEffect(() => {
      if (!(mergedProject == null ? void 0 : mergedProject.id)) return;
      const globalSettings = (mergedProject == null ? void 0 : mergedProject.global_settings) || {};
      syncRuntimeApiFromGlobalSettings(globalSettings);
      const modelConfig = (mergedProject == null ? void 0 : mergedProject.model_config) || {};
      const textFromModelConfig = String(modelConfig.api_key || "").trim();
      const imageFromModelConfig = String(modelConfig.img_api_key || "").trim();
      if (textFromModelConfig) setApiKey(textFromModelConfig);
      if (imageFromModelConfig) setImgApiKey(imageFromModelConfig);
    }, [mergedProject == null ? void 0 : mergedProject.id, mergedProject == null ? void 0 : mergedProject.global_settings, mergedProject == null ? void 0 : mergedProject.model_config]);
    useEffect(() => {
      const computed = computeWorkflowStatus(mergedProject);
      setStageStatus((prev) => {
        const next = { ...prev };
        Object.keys(computed).forEach((k) => {
          if (prev[k] !== "running" && prev[k] !== "failed") {
            next[k] = computed[k];
          }
        });
        return next;
      });
    }, [mergedProject]);
    useEffect(() => {
      if (pipelineEsRef.current) {
        try {
          pipelineEsRef.current.close();
        } catch (_) {
        }
        pipelineEsRef.current = null;
      }
      const projectId = currentProjectMeta == null ? void 0 : currentProjectMeta.id;
      if (!projectId) return;
      const es = new EventSource(`${API}/api/projects/${projectId}/pipeline-events`);
      pipelineEsRef.current = es;
      es.onmessage = (e) => {
        try {
          const data = JSON.parse(e.data);
          if (data.type !== "stage_update") return;
          const normalizedStage = normalizeWorkflowStageId(data.stage);
          if (!normalizedStage) return;
          setStageStatus((prev) => ({ ...prev, [normalizedStage]: data.status }));
        } catch (err) {
          console.error("\u89E3\u6790 SSE \u4E8B\u4EF6\u5931\u8D25:", err);
        }
      };
      es.onerror = (err) => {
        console.error("SSE \u8FDE\u63A5\u9519\u8BEF:", err);
        es.close();
        if (pipelineEsRef.current === es) {
          pipelineEsRef.current = null;
        }
      };
      return () => {
        try {
          es.close();
        } catch (_) {
        }
        if (pipelineEsRef.current === es) {
          pipelineEsRef.current = null;
        }
      };
    }, [currentProjectMeta == null ? void 0 : currentProjectMeta.id]);
    return {
      page,
      setPage,
      projects,
      currentProjectMeta,
      setCurrentProjectMeta,
      projectData,
      setProjectData,
      mergedProject,
      stageStatus,
      workflowStatus,
      activeWorkflowStep,
      apiKey,
      setApiKey,
      imgApiKey,
      setImgApiKey,
      videoApiKey,
      setVideoApiKey,
      videoApiEndpoint,
      setVideoApiEndpoint,
      videoStatusEndpoint,
      setVideoStatusEndpoint,
      seedanceModelId,
      setSeedanceModelId,
      wanModelId,
      setWanModelId,
      videoModelOptions,
      outputAspectOptions,
      providersConfig,
      showNewProject,
      setShowNewProject,
      showUploadScript,
      setShowUploadScript,
      showApiSettings,
      setShowApiSettings,
      assetStudioTarget,
      setAssetStudioTarget,
      openAssetStudioTarget,
      closeAssetStudioTarget,
      syncRuntimeApiFromGlobalSettings,
      handleProjectCreated,
      handleWorkflowStepNavigation,
      refreshProject
    };
  }
  function renderAppPage({
    page,
    mergedProject,
    commonProps,
    toast,
    refreshProject,
    setPage,
    setShowApiSettings,
    assetStudioTarget,
    openAssetStudioTarget,
    closeAssetStudioTarget,
    syncRuntimeApiFromGlobalSettings,
    apiKey,
    imgApiKey,
    videoApiKey,
    videoApiEndpoint,
    videoStatusEndpoint,
    seedanceModelId,
    wanModelId
  }) {
    if (page === "global-settings") {
      return /* @__PURE__ */ React.createElement(
        GlobalSettingsPage,
        {
          project: mergedProject,
          toast,
          onUpdated: refreshProject,
          runtimeApi: {
            textApiKey: apiKey,
            imageApiKey: imgApiKey,
            videoApiKey
          },
          onSyncRuntime: syncRuntimeApiFromGlobalSettings
        }
      );
    }
    if (page === "text-import") {
      return /* @__PURE__ */ React.createElement(
        TextImportPage,
        {
          ...commonProps,
          onUpdated: refreshProject,
          onGoStory: () => setPage("story")
        }
      );
    }
    if (page === "story") {
      return /* @__PURE__ */ React.createElement(
        StoryPage,
        {
          ...commonProps,
          onUpdated: refreshProject
        }
      );
    }
    if (page === "assets") {
      return /* @__PURE__ */ React.createElement(
        AssetsPage,
        {
          ...commonProps,
          imgApiKey,
          onOpenTargetStudio: openAssetStudioTarget,
          onOpenApiSettings: () => setShowApiSettings(true),
          onUpdated: refreshProject
        }
      );
    }
    if (page === "asset-target") {
      return /* @__PURE__ */ React.createElement(
        AssetTargetStudioPage,
        {
          project: mergedProject,
          target: assetStudioTarget,
          apiKey,
          imgApiKey,
          toast,
          onBack: closeAssetStudioTarget,
          onUpdated: refreshProject,
          onOpenApiSettings: () => setShowApiSettings(true)
        }
      );
    }
    if (page === "asset-library") {
      return /* @__PURE__ */ React.createElement(
        AssetLibraryPage,
        {
          project: mergedProject,
          imgApiKey,
          toast,
          onUpdated: refreshProject,
          onGoWorkbench: () => setPage("assets"),
          onOpenApiSettings: () => setShowApiSettings(true)
        }
      );
    }
    if (page === "storyboard") {
      return /* @__PURE__ */ React.createElement(
        StoryboardPage,
        {
          ...commonProps,
          videoApiKey,
          videoApiEndpoint,
          videoStatusEndpoint,
          seedanceModelId,
          wanModelId,
          onUpdated: refreshProject
        }
      );
    }
    if (page === "preview") {
      return /* @__PURE__ */ React.createElement(
        VideoPreviewPage,
        {
          project: mergedProject,
          toast
        }
      );
    }
    return null;
  }
  const PAGE_TITLES = {
    "global-settings": "\u5168\u5C40\u8BBE\u5B9A",
    "text-import": "\u6587\u672C\u5BFC\u5165",
    story: "\u6545\u4E8B\u5267\u672C",
    assets: "\u751F\u56FE\u5DE5\u4F5C\u53F0",
    "asset-target": "\u76EE\u6807\u521B\u4F5C\u9875",
    "asset-library": "\u8D44\u4EA7\u5E93",
    storyboard: "\u5206\u955C\u811A\u672C",
    video: "\u5206\u955C\u89C6\u9891",
    preview: "\u89C6\u9891\u9884\u89C8"
  };
  function AppShell({ controller, toast }) {
    const {
      page,
      setPage,
      projects,
      currentProjectMeta,
      setCurrentProjectMeta,
      setProjectData,
      mergedProject,
      stageStatus,
      workflowStatus,
      activeWorkflowStep,
      apiKey,
      setApiKey,
      imgApiKey,
      setImgApiKey,
      videoApiKey,
      setVideoApiKey,
      videoApiEndpoint,
      setVideoApiEndpoint,
      videoStatusEndpoint,
      setVideoStatusEndpoint,
      seedanceModelId,
      setSeedanceModelId,
      wanModelId,
      setWanModelId,
      outputAspectOptions,
      providersConfig,
      showNewProject,
      setShowNewProject,
      showUploadScript,
      setShowUploadScript,
      showApiSettings,
      setShowApiSettings,
      assetStudioTarget,
      openAssetStudioTarget,
      closeAssetStudioTarget,
      syncRuntimeApiFromGlobalSettings,
      handleProjectCreated,
      handleWorkflowStepNavigation,
      refreshProject
    } = controller;
    const commonProps = {
      project: mergedProject,
      apiKey,
      toast
    };
    const onSelectProject = (meta) => {
      setCurrentProjectMeta(meta);
      setProjectData(null);
    };
    return /* @__PURE__ */ React.createElement(React.Fragment, null, /* @__PURE__ */ React.createElement(
      Sidebar,
      {
        activeWorkflowStep,
        onNavigateStep: handleWorkflowStepNavigation,
        projects,
        currentProject: currentProjectMeta,
        projectData: mergedProject,
        stageStatus,
        workflowStatus,
        outputAspectOptions,
        onProjectConfigChanged: refreshProject,
        setCurrentProject: onSelectProject,
        onNewProject: () => setShowNewProject(true),
        onUploadScript: () => setShowUploadScript(true),
        onOpenApiSettings: () => setShowApiSettings(true),
        onOpenStory: () => setPage("story")
      }
    ), /* @__PURE__ */ React.createElement("div", { className: "main" }, /* @__PURE__ */ React.createElement(
      MobileProjectBar,
      {
        projects,
        currentProject: currentProjectMeta,
        setCurrentProject: onSelectProject,
        onNewProject: () => setShowNewProject(true),
        onUploadScript: () => setShowUploadScript(true),
        onOpenStory: () => setPage("story")
      }
    ), currentProjectMeta && /* @__PURE__ */ React.createElement("div", { className: "workspace-page-title" }, /* @__PURE__ */ React.createElement("div", { className: "workspace-page-title-main" }, PAGE_TITLES[page]), /* @__PURE__ */ React.createElement("div", { className: "workspace-page-title-sub" }, "\u9879\u76EE\uFF1A", currentProjectMeta.name)), /* @__PURE__ */ React.createElement("div", { className: "workspace-shell" }, /* @__PURE__ */ React.createElement("div", { className: "workspace-main" }, /* @__PURE__ */ React.createElement("div", { className: "content" }, !currentProjectMeta ? /* @__PURE__ */ React.createElement("div", { className: "empty-state", style: { paddingTop: "120px" } }, /* @__PURE__ */ React.createElement("div", { className: "empty-icon" }, "\u{1F4C1}"), /* @__PURE__ */ React.createElement("h3", null, "\u5148\u9009\u62E9\u6216\u65B0\u5EFA\u4E00\u4E2A\u9879\u76EE"), /* @__PURE__ */ React.createElement("p", { style: { marginBottom: "20px" } }, "\u6240\u6709\u521B\u4F5C\u5185\u5BB9\u5C06\u6309\u9879\u76EE\u4FDD\u5B58\u5728\u672C\u5730"), /* @__PURE__ */ React.createElement("button", { className: "btn btn-primary", onClick: () => setShowNewProject(true) }, "\uFF0B \u65B0\u5EFA\u9879\u76EE")) : renderAppPage({
      page,
      mergedProject,
      commonProps,
      toast,
      refreshProject,
      setPage,
      setShowApiSettings,
      assetStudioTarget,
      openAssetStudioTarget,
      closeAssetStudioTarget,
      syncRuntimeApiFromGlobalSettings,
      apiKey,
      imgApiKey,
      videoApiKey,
      videoApiEndpoint,
      videoStatusEndpoint,
      seedanceModelId,
      wanModelId
    }))))), /* @__PURE__ */ React.createElement(
      MobileNav,
      {
        activeWorkflowStep,
        onNavigateStep: handleWorkflowStepNavigation,
        stageStatus,
        workflowStatus
      }
    ), showNewProject && /* @__PURE__ */ React.createElement(
      NewProjectModal,
      {
        onClose: () => setShowNewProject(false),
        onCreate: handleProjectCreated
      }
    ), showUploadScript && /* @__PURE__ */ React.createElement(
      UploadScriptModal,
      {
        onClose: () => setShowUploadScript(false),
        onCreate: (meta) => handleProjectCreated(meta, "assets"),
        apiKey,
        toast
      }
    ), showApiSettings && /* @__PURE__ */ React.createElement(
      ApiSettingsModal,
      {
        onClose: () => setShowApiSettings(false),
        projectId: (currentProjectMeta == null ? void 0 : currentProjectMeta.id) || "",
        providersConfig,
        currentModelConfig: (mergedProject == null ? void 0 : mergedProject.model_config) || null,
        currentGlobalSettings: (mergedProject == null ? void 0 : mergedProject.global_settings) || null,
        onConfigSaved: refreshProject,
        toast,
        textApiKey: apiKey,
        setTextApiKey: setApiKey,
        imageApiKey: imgApiKey,
        setImageApiKey: setImgApiKey,
        videoApiKey,
        setVideoApiKey,
        videoApiEndpoint,
        setVideoApiEndpoint,
        videoStatusEndpoint,
        setVideoStatusEndpoint,
        seedanceModelId,
        setSeedanceModelId,
        wanModelId,
        setWanModelId
      }
    ));
  }
  function App() {
    const { toasts, show: toast } = useToast();
    const controller = useAppController(toast);
    return /* @__PURE__ */ React.createElement(React.Fragment, null, /* @__PURE__ */ React.createElement(AppShell, { controller, toast }), /* @__PURE__ */ React.createElement(Toasts, { toasts }));
  }
  ReactDOM.createRoot(document.getElementById("root")).render(/* @__PURE__ */ React.createElement(App, null));
})();
