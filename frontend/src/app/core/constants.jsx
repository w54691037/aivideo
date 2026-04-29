const { useState, useEffect, useCallback, useRef, useMemo } = React;
function resolveApiBase() {
  try {
    if (typeof window !== 'undefined' && typeof window.__MANGA_API__ === 'string') {
      const custom = window.__MANGA_API__.trim();
      if (custom) return custom;
    }
    if (typeof localStorage !== 'undefined') {
      const saved = String(localStorage.getItem('manga_api_base') || '').trim();
      if (saved) return saved;
    }
  } catch (_) {}
  if (typeof window !== 'undefined' && window.location) {
    return window.location.origin;
  }
  return 'http://localhost:8000';
}

const API = resolveApiBase();
const WAN_IMAGE_DATAURI_CACHE = new Map();
const DEFAULT_VIDEO_MODEL_OPTIONS = [
  {
    value: 'seedance2.0',
    label: 'Seedance 2.0（@图片锁定）',
    copyHint: '复制结果为提示词 + @素材名，适合 Seedance 工作流。'
  },
  {
    value: 'wan2.2',
    label: 'Wan 2.2（img_url 首帧）',
    copyHint: '复制结果为结构化 JSON（input.prompt + input.img_url）。'
  }
];

const VIDEO_PROVIDERS = [
  { value: 'generic',     label: '中转 API（Grok Video）',     type: 'proxy' },
  { value: 'seedance2.0', label: 'Seedance 2.0',               type: 'direct' },
  { value: 'wan2.2',      label: 'Wan 2.2',                    type: 'direct' },
  { value: 'ltx2.3',      label: 'LTX 2.3（自建）',            type: 'direct' },
  { value: 'volcengine',  label: '小云雀（即梦AI Agent 2.0）', type: 'volcengine' },
];

const VIDEO_PROVIDER_DEFAULTS = {
  volcengine: {
    endpoint: 'https://visual.volcengineapi.com',
    modelId: 'pippit_iv2v_v20_cvtob_with_vinput',
  },
};

const DEFAULT_OUTPUT_ASPECT_OPTIONS = [
  {
    value: '16:9',
    label: '16:9 横屏',
    resolution: '1920x1080',
    wanResolution: '1080P',
    promptLine: '统一横屏构图，画幅固定为16:9（1920x1080）'
  },
  {
    value: '9:16',
    label: '9:16 竖屏',
    resolution: '1080x1920',
    wanResolution: '1080P',
    promptLine: '统一竖屏构图，画幅固定为9:16（1080x1920）'
  }
];
function normalizeOutputAspect(value) {
  const v = String(value || '').trim();
  if (v === '9:16' || v === '9：16' || v === '9 / 16') return '9:16';
  return '16:9';
}

function getAspectMeta(value) {
  const normalized = normalizeOutputAspect(value);
  return DEFAULT_OUTPUT_ASPECT_OPTIONS.find(x => x.value === normalized) || DEFAULT_OUTPUT_ASPECT_OPTIONS[0];
}

function getAspectRatioStyle(value) {
  const normalized = normalizeOutputAspect(value);
  return normalized === '9:16' ? '9 / 16' : '16 / 9';
}

function mapVideoModelOptions(videoModels) {
  if (!videoModels || typeof videoModels !== 'object') return [...DEFAULT_VIDEO_MODEL_OPTIONS];
  const options = Object.entries(videoModels).map(([key, meta]) => {
    const label = meta?.label || key;
    const copyHint = meta?.copy_hint || (
      key === 'wan2.2'
        ? '复制结果为结构化 JSON（input.prompt + input.img_url）。'
        : '复制结果为提示词 + @素材名，适合 Seedance 工作流。'
    );
    return { value: key, label, copyHint };
  });
  return options.length ? options : [...DEFAULT_VIDEO_MODEL_OPTIONS];
}

function mapAspectOptions(aspects) {
  if (!Array.isArray(aspects) || aspects.length === 0) return [...DEFAULT_OUTPUT_ASPECT_OPTIONS];
  const mapped = aspects.map(item => {
    const value = normalizeOutputAspect(item?.value || item?.key || item?.id || item?.aspect || '16:9');
    const label = item?.label || (value === '9:16' ? '9:16 竖屏' : '16:9 横屏');
    const resolution = item?.resolution || (value === '9:16' ? '1080x1920' : '1920x1080');
    const wanResolution = item?.wan_resolution || '1080P';
    const promptLine = item?.prompt_line || (
      value === '9:16'
        ? '统一竖屏构图，画幅固定为9:16（1080x1920）'
        : '统一横屏构图，画幅固定为16:9（1920x1080）'
    );
    return { value, label, resolution, wanResolution, promptLine };
  });
  const uniq = [];
  const seen = new Set();
  for (const opt of mapped) {
    if (seen.has(opt.value)) continue;
    seen.add(opt.value);
    uniq.push(opt);
  }
  return uniq.length ? uniq : [...DEFAULT_OUTPUT_ASPECT_OPTIONS];
}

function appendAspectConstraint(promptText, outputAspect) {
  const meta = getAspectMeta(outputAspect);
  const base = String(promptText || '').trim();
  const normalized = base
    .replace(/(?:^|\n)\s*画幅要求[:：].*(?=\n|$)/g, '')
    .replace(/(?:^|\n)\s*统一输出画幅[:：].*(?=\n|$)/g, '')
    .replace(/\b(?:16[:：]\s*9|9[:：]\s*16)\b/g, '')
    .replace(/[ \t]{2,}/g, ' ')
    .replace(/\n{3,}/g, '\n\n')
    .trim();
  const aspectLine = `画幅要求：${meta.promptLine}`;
  if (!normalized) return aspectLine;
  return `${normalized}\n${aspectLine}`;
}

async function toDataUriFromUrl(url) {
  if (!url) throw new Error('缺少图片 URL');
  if (WAN_IMAGE_DATAURI_CACHE.has(url)) return WAN_IMAGE_DATAURI_CACHE.get(url);

  const res = await fetch(url);
  if (!res.ok) throw new Error(`图片读取失败（HTTP ${res.status}）`);
  const blob = await res.blob();
  const dataUri = await new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(reader.result);
    reader.onerror = () => reject(new Error('图片转 Base64 失败'));
    reader.readAsDataURL(blob);
  });
  WAN_IMAGE_DATAURI_CACHE.set(url, dataUri);
  return dataUri;
}
