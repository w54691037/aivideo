// ── Streaming Hooks ──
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
      api_key: params.api_key,
    });
    const es = new EventSource(`${API}/api/story/generate-stream?${qs}`);
    esRef.current = es;

    es.onmessage = (e) => {
      let data;
      try { data = JSON.parse(e.data); } catch (_) { return; }
      switch (data.type) {
        case 'chapter_start':
          callbacks.onChapterStart && callbacks.onChapterStart(data.index);
          break;
        case 'chunk':
          callbacks.onChunk && callbacks.onChunk(data.text);
          break;
        case 'chapter_done':
          callbacks.onChapterDone && callbacks.onChapterDone(data.chapter);
          break;
        case 'done':
          callbacks.onDone && callbacks.onDone(data.story);
          es.close();
          break;
        case 'error':
          callbacks.onError && callbacks.onError(data.message || '生成失败');
          es.close();
          break;
        default:
          break;
      }
    };

    es.onerror = () => {
      callbacks.onError && callbacks.onError('SSE 连接异常，请重试');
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
    if (!taskId) return () => {};
    if (esMapRef.current[taskId]) esMapRef.current[taskId].close();

    const es = new EventSource(`${API}/api/tasks/${taskId}/stream`);
    esMapRef.current[taskId] = es;

    es.onmessage = (e) => {
      let data;
      try { data = JSON.parse(e.data); } catch (_) { return; }
      onProgress && onProgress(data);
      if (data.status === 'done') {
        onDone && onDone(data);
        es.close();
        delete esMapRef.current[taskId];
      } else if (data.status === 'failed') {
        onFailed && onFailed(data);
        es.close();
        delete esMapRef.current[taskId];
      }
    };

    es.onerror = () => {
      onFailed && onFailed({ status: 'failed', error: 'SSE 连接异常' });
      es.close();
      delete esMapRef.current[taskId];
    };

    return () => {
      es.close();
      delete esMapRef.current[taskId];
    };
  }

  React.useEffect(() => () => {
    Object.values(esMapRef.current).forEach(es => es.close());
  }, []);

  return { subscribeTask };
}

function useVideoPoll() {
  const timersRef = React.useRef({});

  function startVideoPoll(taskId, callbacks = {}, intervalMs = 5000) {
    if (!taskId) return () => {};
    if (timersRef.current[taskId]) clearInterval(timersRef.current[taskId]);

    const timer = setInterval(async () => {
      try {
        const res = await fetch(`${API}/api/videos/poll/${taskId}`);
        if (!res.ok) {
          clearInterval(timer);
          delete timersRef.current[taskId];
          callbacks.onFailed && callbacks.onFailed({ status: 'failed', error: '任务不存在或已过期' });
          return;
        }
        const data = await res.json();
        const status = data.status;
        const record = data.record;

        if (status === 'done') {
          clearInterval(timer);
          delete timersRef.current[taskId];
          callbacks.onDone && callbacks.onDone(record);
        } else if (status === 'failed' || status === 'timeout') {
          clearInterval(timer);
          delete timersRef.current[taskId];
          callbacks.onFailed && callbacks.onFailed(record || { status });
        } else {
          callbacks.onPolling && callbacks.onPolling(record);
        }
      } catch (_) {
        // 网络异常时保留轮询，下一轮继续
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

// ── Utils ──
function useToast() {
  const [toasts, setToasts] = useState([]);
  const show = useCallback((msg, type = 'info') => {
    const id = Date.now();
    setToasts(t => [...t, { id, msg, type }]);
    setTimeout(() => setToasts(t => t.filter(x => x.id !== id)), 3000);
  }, []);
  return { toasts, show };
}

