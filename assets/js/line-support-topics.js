(async () => {
  const status = document.getElementById('support-status');
  const table = document.getElementById('support-topics');
  const labels = { pending: '待處理', pending_review: '待確認', approved: '已核准', published: '已納入知識庫' };
  try {
    const response = await fetch('/api/line-support-topics', { cache: 'no-store' });
    if (response.status === 401 || response.status === 403) {
      status.textContent = '請以有權限的管理員帳號登入 ERP。';
      return;
    }
    if (!response.ok) throw new Error();
    const { topics } = await response.json();
    if (!Array.isArray(topics)) throw new Error();
    const search = document.getElementById('support-search');
    const emptyHelp = document.getElementById('support-empty-help');
    const filterHelp = document.getElementById('support-filter-help');
    const clear = document.getElementById('support-clear');
    const filter = document.getElementById('support-filter');
    for (const state of [...new Set(topics.map(topic => topic.review_state))]) {
      filter.add(new Option(labels[state] || state, state));
    }

    const editor = document.getElementById('knowledge-editor');
    const heading = document.getElementById('knowledge-category');
    const question = document.getElementById('knowledge-question');
    const answer = document.getElementById('knowledge-answer');
    const editorStatus = document.getElementById('knowledge-status');
    const history = document.getElementById('knowledge-history');
    const buttons = ['save', 'approve', 'return'].map(action =>
      document.getElementById('knowledge-' + action));
    const states = { draft: '待審核', approved: '已核准', returned: '已退回' };
    const preview = document.getElementById('knowledge-preview');
    const previewStatus = document.getElementById('knowledge-preview-status');
    const previewResult = document.getElementById('knowledge-preview-result');
    const previewQuestion = document.getElementById('knowledge-preview-question');
    const previewAnswer = document.getElementById('knowledge-preview-answer');
    let busy = false;

    function clearPreview() {
      previewResult.hidden = true;
      previewQuestion.textContent = '';
      previewAnswer.textContent = '';
      previewStatus.textContent = '';
    }

    async function showApproved(category, endpoint) {
      if (busy) return;
      busy = true;
      clearPreview();
      preview.disabled = true;
      previewStatus.textContent = '正在讀取核准答案…';
      try {
        const response = await fetch(endpoint + '&view=approved', { cache: 'no-store' });
        if (!response.ok) throw new Error();
        const { approved } = await response.json();
        if (approved === null) {
          previewStatus.textContent = '目前沒有有效的核准答案。';
          return;
        }
        if (approved?.category !== category || !Number.isSafeInteger(approved.revision) ||
            typeof approved.question !== 'string' || typeof approved.answer !== 'string') throw new Error();
        previewQuestion.textContent = approved.question;
        previewAnswer.textContent = approved.answer;
        previewStatus.textContent = '目前有效：第 ' + approved.revision + ' 版';
        previewResult.hidden = false;
      } catch {
        previewStatus.textContent = '暫時無法讀取核准答案，請再試一次。';
      } finally {
        preview.disabled = false;
        busy = false;
      }
    }

    async function edit(category, action, revision) {
      if (busy) return;
      busy = true;
      editor.hidden = false;
      heading.textContent = category;
      clearPreview();
      preview.disabled = true;
      preview.onclick = null;
      editorStatus.textContent = '處理中…';
      buttons.forEach(button => { button.disabled = true; });
      const endpoint = '/api/line-support-knowledge?category=' + encodeURIComponent(category);
      try {
        if (action) {
          const saved = await fetch(endpoint, {
            method: 'POST',
            headers: { 'content-type': 'application/json' },
            body: JSON.stringify({ action, revision, question: question.value, answer: answer.value })
          });
          if (saved.status === 409) {
            editorStatus.textContent = '版本已更新，請重新選擇分類再檢查內容。';
            return;
          }
          if (!saved.ok) throw new Error();
        }
        const response = await fetch(endpoint, { cache: 'no-store' });
        if (!response.ok) throw new Error();
        const { versions } = await response.json();
        const latest = versions[0];
        question.value = latest?.question || '';
        answer.value = latest?.answer || '';
        history.replaceChildren(...versions.map(version => {
          const item = document.createElement('li');
          item.textContent = [version.revision, states[version.state], version.actor, version.changed_at].join(' · ');
          return item;
        }));
        buttons.forEach((button, index) => {
          button.disabled = index > 0 && latest?.state !== 'draft';
          const operation = ['save', 'approve', 'return'][index];
          button.onclick = () => edit(category, operation, latest?.revision || 0);
        });
        preview.disabled = false;
        preview.onclick = () => showApproved(category, endpoint);
        editorStatus.textContent = latest ? states[latest.state] : '尚無草稿。';
      } catch {
        editorStatus.textContent = '暫時無法處理，請重新選擇分類確認最新狀態。';
      } finally {
        busy = false;
      }
    }

    function render() {
      const term = search.value.trim().toLowerCase();
      const matches = topics.filter(topic =>
        topic.category.toLowerCase().includes(term) &&
        (!filter.value || topic.review_state === filter.value));
      table.replaceChildren();
      for (const topic of matches) {
        const row = table.insertRow();
        const timestamp = new Date(topic.last_seen);
        const date = Number.isNaN(timestamp.getTime()) ? '—' :
          timestamp.toLocaleString('zh-TW', { timeZone: 'Asia/Taipei', hour12: false });
        for (const value of [topic.category, topic.occurrences, date, labels[topic.review_state] || topic.review_state]) {
          row.insertCell().textContent = value;
        }
        const button = document.createElement('button');
        button.type = 'button';
        button.textContent = '編輯與審核';
        button.onclick = () => edit(topic.category);
        row.insertCell().append(button);
      }
      emptyHelp.hidden = topics.length !== 0;
      filterHelp.hidden = topics.length === 0 || matches.length !== 0;
      status.textContent = matches.length
        ? `顯示 ${matches.length} 筆分類（最近 100 筆內）`
        : topics.length === 0 ? '目前沒有未解答分類。' : '沒有符合條件的分類紀錄。';
    }

    clear.onclick = () => {
      search.value = '';
      filter.value = '';
      render();
      search.focus();
    };
    search.addEventListener('input', render);
    filter.addEventListener('change', render);
    render();
  } catch {
    status.textContent = '暫時無法讀取分類資料。';
  }
})();
