(() => {
  'use strict';
  const panel = document.getElementById('videoPreflightPanel');
  if (!panel) return;
  const fileInput = panel.querySelector('#videoPreflightFile');
  const preview = panel.querySelector('#videoPreflightPreview');
  const check = panel.querySelector('#videoPreflightCheck');
  const status = panel.querySelector('#videoPreflightStatus');
  const maxBytes = 8 * 1024 * 1024;
  let file = null;
  let url = '';
  let pending = null;

  function releasePreview() {
    preview.pause();
    preview.removeAttribute('src');
    preview.load();
    preview.hidden = true;
    if (url) URL.revokeObjectURL(url);
    url = '';
  }

  fileInput.disabled = false;
  fileInput.addEventListener('change', () => {
    pending?.abort();
    pending = null;
    releasePreview();
    const selected = fileInput.files?.[0];
    file = null;
    check.disabled = true;
    status.textContent = '尚未選擇檔案。';
    if (!selected) return;
    if (!/\.mp4$/i.test(selected.name) || (selected.type && selected.type !== 'video/mp4') ||
        selected.size <= 0 || selected.size > maxBytes) {
      status.textContent = '請選擇 8 MiB 以內、內容不為空的 MP4 影片。';
      return;
    }
    file = selected;
    url = URL.createObjectURL(file);
    preview.src = url;
    preview.hidden = false;
    check.disabled = false;
    status.textContent = '可先預覽；尚未送出檢查。';
  });
  preview.addEventListener('error', () => {
    if (file && url && !pending) status.textContent = '這台裝置無法播放；仍可按「檢查 MP4 格式」。';
  });
  check.addEventListener('click', async () => {
    if (!file || pending) return;
    const expectedBytes = file.size;
    const request = new AbortController();
    pending = request;
    check.disabled = true;
    status.textContent = '正在檢查 MP4 格式，不會儲存或發布…';
    const timer = setTimeout(() => request.abort(), 18000);
    try {
      const response = await fetch('/api/media-upload?preflight=mp4', {
        method: 'POST', credentials: 'same-origin', redirect: 'error', cache: 'no-store',
        headers: {'content-type': 'video/mp4'}, body: file, signal: request.signal,
      });
      let metadata;
      try { metadata = await response.json(); } catch { throw Error('未收到有效檢查結果，請確認登入後再試。'); }
      if (!response.ok) {
        const reason = typeof metadata?.error === 'string' ? metadata.error.slice(0, 180) : '暫時無法檢查影片。';
        throw Error(reason);
      }
      if (metadata?.ok !== true || metadata.stored !== false || metadata.publishable !== false ||
          metadata.mime_type !== 'video/mp4' || metadata.codec !== 'h264' || metadata.bytes !== expectedBytes ||
          !['720x1280', '1080x1920'].includes(metadata.width + 'x' + metadata.height) ||
          !Number.isFinite(metadata.seconds) || metadata.seconds <= 0 || !/^[a-f0-9]{64}$/.test(metadata.sha256)) {
        throw Error('未取得完整的無儲存預審回執，請勿視為已通過。');
      }
      if (pending === request) status.textContent = '格式檢查通過｜H.264｜' + metadata.width + ' × ' +
        metadata.height + '｜' + metadata.seconds.toFixed(2) + ' 秒。未儲存、未核准、未發布。SHA-256：' + metadata.sha256;
    } catch (error) {
      if (pending === request) status.textContent = request.signal.aborted
        ? '檢查逾時，未取得結果。可稍後再試。'
        : '檢查未完成：' + error.message;
    } finally {
      clearTimeout(timer);
      if (pending === request) {
        pending = null;
        check.disabled = !file;
      }
    }
  });
  window.addEventListener('pagehide', () => {
    pending?.abort();
    pending = null;
    releasePreview();
    file = null;
    fileInput.value = '';
    check.disabled = true;
    status.textContent = '尚未選擇檔案。';
  });
})();
