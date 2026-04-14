function resolveVideoUrl(item) {
  // 修复问题5：优先用本地文件，下载失败（local_url 为空）时降级到 source_url
  const local = item?.local_url || '';
  if (local) {
    return String(local).startsWith('http') ? local : `${API}${local}`;
  }
  // 降级：使用原始视频 URL（CDN 链接，可能有时效性）
  return item?.source_url || '';
}
