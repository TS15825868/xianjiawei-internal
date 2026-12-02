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
    const search = document.getElementById('support-search');
    const filter = document.getElementById('support-filter');
    for (const state of [...new Set(topics.map(topic => topic.review_state))]) {
      filter.add(new Option(labels[state] || state, state));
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
      }
      status.textContent = matches.length
        ? `顯示 ${matches.length} 筆分類（最近 100 筆內）`
        : '沒有符合條件的分類紀錄。';
    }

    search.addEventListener('input', render);
    filter.addEventListener('change', render);
    render();
  } catch {
    status.textContent = '暫時無法讀取分類資料。';
  }
})();
