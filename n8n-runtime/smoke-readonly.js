// Keep independent checks bounded even if Render cold starts or becomes unreachable.
const TIMEOUT_MS = 25000;
const LINE_SLOW_MS = 8000;
const RECENT_WEBHOOK_MS = 2 * 60 * 60 * 1000;

async function fetchResource(url, headers = {}, timeoutMs = TIMEOUT_MS) {
  const startedAt = Date.now();
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const res = await fetch(url, { headers, signal: controller.signal });
    const text = await res.text();
    let body;
    try { body = JSON.parse(text); } catch { body = text; }
    return { status: res.status, ok: res.ok, body,
      latencyMs: Math.max(0,Date.now()-startedAt) };
  } finally {
    clearTimeout(timer);
  }
}

// Transport failures must not prevent checks of independently hosted backups.
// Return only a generic reason; raw TLS/network errors can include private data.
async function observeResource(url, headers = {}, timeoutMs = TIMEOUT_MS) {
  const startedAt = Date.now();
  try { return await fetchResource(url, headers, timeoutMs); }
  catch { return { status: 0, ok: false, body: null, transportFailure: true,
    latencyMs: Math.max(0,Date.now()-startedAt) }; }
}

(async () => {
  const errors = [], warnings = [];
  const lineUrl = process.env.XJW_LINE_HEALTH_URL || 'https://ts-line.onrender.com/healthz';

  const receiptEndpoints = [
    { key: 'supabase', label: 'Supabase Meta 收件備援',
      url: 'https://iphexhvjhsmelbgwzhhr.supabase.co/functions/v1/xjw-social-receipt',
      allowed: [{ status: 503, code: 'receipt_disabled' }, { status: 503, code: 'verification_required' },
        { status: 400, code: 'verification_rejected' }] },
    { key: 'cloudflare', label: 'Cloudflare Meta 收件備援',
      url: 'https://xianjiawei-social-receipt-fallback.tung314069.workers.dev/',
      allowed: [{ status: 503, code: 'disabled' }, { status: 503, code: 'verification_required' },
        { status: 400, code: 'invalid_event' }] }
  ];

  // Start all eight read-only GETs together. A Render cold-start or endpoint
  // timeout cannot hide the Supabase/Cloudflare fail-closed status. The maximum
  // wait is bounded by the slowest GET, not the sum of eight independent waits.
  const [line, master, ai, geo, pages, publicPolicy, ...receiptChecks] = await Promise.all([
    observeResource(lineUrl,{},20000),
    observeResource('https://ts15825868.github.io/xianjiawei/public-product-master.json'),
    observeResource('https://ts15825868.github.io/xianjiawei/ai-answers.json'),
    observeResource('https://ts15825868.github.io/xianjiawei/geo-data.json'),
    observeResource('https://ts15825868.github.io/xianjiawei/sitemap.xml'),
    observeResource('https://ts15825868.github.io/xianjiawei/config/public-content-policy.json'),
    ...receiptEndpoints.map(item => observeResource(item.url, {}, 25000))
  ]);
  // A 200 HTML/login page or missing ok flag is NOT a healthy LINE API.
  if (!(line.status >= 200 && line.status < 300) || line.body?.ok !== true) {
    errors.push(`LINE healthz 異常：HTTP ${line.status}，ok 未明確為 true`);
  }
  if (line.body?.credentialsConfigured !== true) {
    errors.push('LINE OA 已配置憑證狀態未通過');
  }
  if (line.body?.orderOpen !== true) {
    errors.push('LINE OA 接單功能未開啟');
  }
  // This is the latest TS-LINE main, independently read from the public repo
  // by the scheduled GitHub Actions job; NEVER use this ERP job's GITHUB_SHA.
  // A 200 /healthz can still be an older Render build.
  const expectedLineCommit = String(process.env.XJW_LINE_EXPECTED_SHA||'').trim().toLowerCase();
  const deployedLineCommit = String(line.body?.deploymentCommit||'').trim().toLowerCase();
  const validCommit = sha=>/^[a-f0-9]{40}$/.test(sha);
  const bothCommitsKnown = validCommit(expectedLineCommit)&&validCommit(deployedLineCommit);
  const deploymentCurrentVerified = bothCommitsKnown && expectedLineCommit===deployedLineCommit;
  const deploymentDriftDetected = bothCommitsKnown && expectedLineCommit!==deployedLineCommit;
  if(deploymentDriftDetected)
    warnings.push('LINE Render 線上版本落後於正式 GitHub main；程式 CI 通過不代表已部署。');
  else if(validCommit(expectedLineCommit)&&!validCommit(deployedLineCommit))
    warnings.push('LINE Render 未提供有效正式部署 SHA，無法確認是否已套用最新版。');
  // Independently read current public service authority, not an old timetable.
  // Compare only public health fields; never echo addresses or internal configuration.
  const service = publicPolicy.body?.serviceHours;
  const supportedServicePolicy = publicPolicy.ok === true &&
    publicPolicy.body?.authority === 'user-confirmed-current' &&
    publicPolicy.body?.brandNaming?.publicBrandName === '仙加味' &&
    service?.publicMode === 'line_individual_confirmation' &&
    service.publicStorefrontHours === false && service.storefront === null && service.closed === null &&
    typeof service.lineOA === 'string' && service.lineOA.trim().length > 0 &&
    typeof service.weekendFulfillment === 'string' && service.weekendFulfillment.trim().length > 0;
  const servicePolicyMatches = supportedServicePolicy &&
    line.ok === true && line.body?.ok === true &&
    line.body.storeHours === service.lineOA &&
    line.body.storeHolidayNote === service.weekendFulfillment;
  const servicePolicyState = !supportedServicePolicy ? 'authority_unverified' :
    servicePolicyMatches ? 'verified_readonly' : 'runtime_mismatch';
  if (!supportedServicePolicy)
    errors.push('官網目前公開服務政策無法驗證；不得宣稱跨系統服務資訊一致。');
  else if (!servicePolicyMatches)
    errors.push('LINE 線上公開服務資訊與官網最新權威不一致。');
  // A successful HTTP 200 can still mean users waited for a full Render
  // cold start. The read-only heartbeat is a proxy, not a real LINE reply test.
  const lineHealthLatencyMs = Number(line.latencyMs);
  const lineHealthSlow = Number.isFinite(lineHealthLatencyMs) && lineHealthLatencyMs > LINE_SLOW_MS;
  if(lineHealthSlow)
    errors.push('LINE OA 健康檢查超過 8 秒：疑似 Render 冷啟動或網路壅塞，請優先查核即時客服。');
  const now=Date.now();
  // Reuse the existing LINE GET. This is transport readiness, not actual CRM writes.
  const b2b = line.body?.b2bTransport;
  const b2bCheckedAt = Date.parse(String(b2b?.checkedAt || ''));
  const b2bFresh = Number.isFinite(b2bCheckedAt) && b2bCheckedAt <= now + 60000
    && now - b2bCheckedAt <= 20 * 60 * 1000;
  const b2bEnabled = line.body?.b2bPersistenceEnabled === true && b2b?.intakeEnabled === true;
  const b2bTransportReady = line.ok === true && line.body?.ok === true
    && deploymentCurrentVerified && line.body?.credentialsConfigured === true
    && line.body?.orderOpen === true && b2b?.verified === true && b2bFresh && b2bEnabled;
  // A cached/missing probe after cold start is not evidence of an outage or successful writes.
  const b2bState = b2bTransportReady ? 'verified_readonly' :
    !b2b || !b2bFresh ? 'unverified_or_stale' :
    !deploymentCurrentVerified ? 'deployment_unverified' :
    !b2bEnabled ? 'intake_not_confirmed_enabled' : 'transport_unverified';

  const lastWebhookAt=Date.parse(String(line.body?.lastWebhookAt||''));
  const lastReplySuccessAt=Date.parse(String(line.body?.lastReplySuccessAt||''));
  const recentWebhook=Number.isFinite(lastWebhookAt)&&lastWebhookAt<=now+60000
    &&now-lastWebhookAt<=RECENT_WEBHOOK_MS;
  // Deployed LINE vNext exposes only a boolean, never raw SDK errors.
  // Backward compatibility: current Render live can still expose the legacy
  // error text. Read it only to classify, never echo its content to logs.
  const errorFlag=line.body?.lastReplyErrorPresent===true||
    (line.body?.lastReplyErrorPresent!==false&&Boolean(String(line.body?.lastReplyError||'').trim()));
  const legacyReplyFailureUnresolved=recentWebhook&&errorFlag
    &&(!Number.isFinite(lastReplySuccessAt)||lastReplySuccessAt<lastWebhookAt);
  // Prefer explicit disposition from new LINE builds. Legacy telemetry is
  // still readable during rollout but cannot establish actual SDK acceptance:
  // old builds marked successful silent routes as responseAccepted.
  const body=line.body || {};
  const hasDisposition=Object.prototype.hasOwnProperty.call(body,'lastCustomerReplyDisposition');
  const disposition=body.lastCustomerReplyDisposition;
  const recognized=['acknowledged','silent','failed','no_evidence'].includes(disposition);
  const recentTimestamp=at=>Number.isFinite(at)&&at<=now+60000&&now-at<=RECENT_WEBHOOK_MS;
  const dispositionAt=Date.parse(String(body.lastCustomerReplyDispositionAt||''));
  const acknowledgedAt=Date.parse(String(body.lastCustomerReplyAcknowledgedAt||''));
  const dispositionRecent=hasDisposition&&recognized&&disposition!=='no_evidence'&&recentTimestamp(dispositionAt);
  const explicitAck=hasDisposition&&disposition==='acknowledged'&&dispositionRecent
    &&recentTimestamp(acknowledgedAt)&&acknowledgedAt<=dispositionAt;
  const recordedAckMs=body.lastCustomerReplyAckApproxMs;
  const customerAckTimingAvailable=explicitAck&&typeof recordedAckMs==='number'
    &&Number.isFinite(recordedAckMs)&&recordedAckMs>=0;
  const slowRecentCustomerReply=customerAckTimingAvailable&&recordedAckMs>LINE_SLOW_MS;
  const lastCustomerEventProcessedAt=Date.parse(String(body.lastCustomerEventProcessedAt||''));
  const recentCustomerEvent=recentTimestamp(lastCustomerEventProcessedAt);
  const recentReplyUnconfirmed=hasDisposition
    ? disposition==='failed'&&dispositionRecent
    : recentCustomerEvent&&body.lastCustomerResponseAccepted===false;
  // Latest event disposition and latest actual SDK send outcome are independent.
  // A silent event cannot clear an earlier SDK failure. Conversely an old
  // failure timestamp must never be made fresh by a new silent webhook.
  const failureAt=Date.parse(String(body.lastCustomerReplyFailureAt||''));
  const successAt=Date.parse(String(body.lastCustomerReplySuccessAt||''));
  const validFailure=Number.isFinite(failureAt)&&failureAt<=now+60000;
  const validSuccess=Number.isFinite(successAt)&&successAt<=now+60000;
  const sdkHistoryValid=typeof body.lastCustomerReplyFailureUnresolved==='boolean'
    && (body.lastCustomerReplyFailureAt===''||validFailure)
    && (body.lastCustomerReplySuccessAt===''||validSuccess)
    && (body.lastCustomerReplyFailureUnresolved
      ? validFailure&&(!validSuccess||failureAt>=successAt)
      : !validFailure||(validSuccess&&successAt>=failureAt));
  const replyFailureUnresolved=sdkHistoryValid
    ? body.lastCustomerReplyFailureUnresolved&&recentTimestamp(failureAt)
    : legacyReplyFailureUnresolved;
  const replyFailureEvidence=sdkHistoryValid?'explicit_sdk_history':'legacy_unverified';
  const replyDispositionState=!hasDisposition?'legacy_unverified':
    !recognized?'invalid':disposition==='no_evidence'?'no_evidence':
    !dispositionRecent?'stale_or_invalid':
    disposition==='acknowledged'&&!explicitAck?'invalid_ack':disposition;
  if(hasDisposition&&['invalid','invalid_ack'].includes(replyDispositionState))
    warnings.push('LINE 回覆狀態格式或接受時間無法驗證，不計入成功回覆。');
  if(slowRecentCustomerReply)
    errors.push('LINE 最近客戶事件至回覆 API 接受超過 8 秒，包含可能的 Render 冷啟動。');
  if(recentReplyUnconfirmed)
    errors.push('LINE 最近一次客戶事件沒有回覆 API 成功確認，請優先檢查官方聊天室。');
  // This operational health warning is not the latest silent event's failure
  // and a later ACK is not proof the earlier individual customer was served.
  if(replyFailureUnresolved)
    warnings.push(sdkHistoryValid
      ? 'LINE 近期 SDK 回覆失敗紀錄尚無較新 API 接受證據；請比對官方聊天室，不能確認個別顧客收訊。'
      : 'LINE 舊版回覆失敗紀錄仍存在，但無實際失敗時間；請比對官方聊天室，不得視為最新靜默事件失敗。');

  const m = master.body || {};
  // Only the current user-approved public master determines which products
  // are public. Never freeze old item IDs, counts or daily usage as gatekeeper
  // constants. A future approved addition/removal must not be called an error.
  const approvedProducts = Array.isArray(m.products) ? m.products : [];
  const ids = approvedProducts.map(p => String(p?.id || '').trim());
  const liveProducts = Array.isArray(line.body?.publicProductAuthority?.products)
    ? line.body.publicProductAuthority.products : null;
  const normalizeText = value => String(value || '').replace(/\s+/g,'').trim();
  if (!master.ok) errors.push(`產品母資料 HTTP ${master.status}`);
  if (m.brand?.name !== '仙加味') errors.push('公開產品母資料品牌錯誤');
  if (m.authority !== 'user-confirmed-current') errors.push('產品母資料 authority 錯誤');
  if (!ids.length || Number(m.productCount) !== ids.length || new Set(ids).size !== ids.length || ids.some(id => !id))
    errors.push('產品母資料 productCount／ID 不一致');
  if (Number(line.body?.productCount) !== ids.length)
    errors.push('LINE 產品筆數與最新公開母資料不一致');
  if (!liveProducts) {
    errors.push('LINE 未提供可比對的正式公開商品明細');
  } else {
    const liveIds = liveProducts.map(p => String(p?.id || '').trim());
    if (liveIds.length !== ids.length || new Set(liveIds).size !== liveIds.length ||
        [...liveIds].sort().join('|') !== [...ids].sort().join('|'))
      errors.push('LINE 公開商品 ID 與最新母資料不一致');
    const liveById = new Map(liveProducts.map(p => [String(p?.id || '').trim(),p]));
    for (const product of approvedProducts) {
      const live = liveById.get(String(product?.id || '').trim());
      if (!live) continue;
      const masterName = normalizeText(product?.name);
      const liveName = normalizeText(live?.name);
      const masterSpec = normalizeText(product?.specification || product?.spec || product?.size);
      const liveSpec = normalizeText(live?.specification || live?.spec || live?.size);
      if (masterName && liveName !== masterName)
        errors.push('LINE 公開商品名稱與最新母資料不一致');
      if (masterSpec && liveSpec !== masterSpec)
        errors.push('LINE 公開商品規格與最新母資料不一致');
      // Check only explicitly approved "每日..." guidance. Do not invent
      // legacy dosage rules when the authoritative product copy changes.
      const masterDaily = (Array.isArray(product?.usage) ? product.usage : [])
        .map(normalizeText).filter(text => text.includes('每日'));
      const liveDaily = new Set((Array.isArray(live?.usage) ? live.usage : [])
        .map(normalizeText).filter(text => text.includes('每日')));
      if (masterDaily.some(text => !liveDaily.has(text)))
        errors.push('LINE 商品每日使用文案與最新母資料不一致');
    }
  }

  if (!ai.ok) errors.push(`AI answers HTTP ${ai.status}`);
  if (ai.body?.sourceOfTruth !== 'public-product-master.json') errors.push('AI answers 未指向產品母資料');

  if (!geo.ok) errors.push(`GEO data HTTP ${geo.status}`);
  const graph = Array.isArray(geo.body?.['@graph']) ? geo.body['@graph'] : [];
  const org = graph.find((x) => x?.['@type'] === 'Organization');
  const list = graph.find((x) => x?.['@type'] === 'ItemList');
  if (org?.name !== '仙加味') errors.push('GEO Organization 品牌錯誤');
  if (Number(list?.numberOfItems) !== ids.length) errors.push('GEO ItemList 與最新公開產品數不一致');

  // 直接驗證 GitHub Pages 正式公開站，不依賴匿名 GitHub Actions API，避免 rate-limit 403。
  if (!pages.ok || typeof pages.body !== 'string' || !pages.body.includes('<urlset')) {
    errors.push(`官網 GitHub Pages sitemap 異常：HTTP ${pages.status}`);
  }

  // A disabled Meta receiver is intentionally NOT customer-response-ready.
  // The safety check only proves uncredentialed GET cannot be accepted or sent.
  // Both endpoints are public; this probe never carries tokens, user payloads
  // or invokes any POST, and does not depend on Render's wake-up cycle.
  const receipts = {};
  for (const [index, item] of receiptEndpoints.entries()) {
    const observation = receiptChecks[index];
    const safe = observation.body?.sent === false && observation.body?.accepted !== true &&
      item.allowed.some(expected => observation.status === expected.status && observation.body?.code === expected.code);
    receipts[item.key] = {
      status: observation.status, code: typeof observation.body?.code === 'string' ? observation.body.code : null,
      safelyBlocked: safe, transportFailure: observation.transportFailure === true, liveSendingVerified: false
    };
    if (!safe) errors.push(`${item.label} 未通過無憑證唯讀拒絕驗證：HTTP ${observation.status}`);
  }

  const result = {
    ok: errors.length === 0,
    checkedAt: new Date().toISOString(),
    line: {
      status:line.status,bodyOk:line.body?.ok,
      transportFailure:line.transportFailure===true,
      healthLatencyMs:Number.isFinite(lineHealthLatencyMs)?lineHealthLatencyMs:null,
      slowHealth:lineHealthSlow,replyFailureUnresolved,replyFailureEvidence,
      recentCustomerReplyAckMs:customerAckTimingAvailable?recordedAckMs:null,
      slowRecentCustomerReply:slowRecentCustomerReply===true,
      recentReplyUnconfirmed:recentReplyUnconfirmed===true,
      // Absence of a webhook/reply sample since restart means "unverified",
      // NOT a successful customer conversation or zero-millisecond latency.
      webhookObservedSinceRestart:Number.isFinite(lastWebhookAt),
      recentReplyAckObserved:explicitAck,
      replyDispositionState,
      replyDispositionRecent:dispositionRecent,
      customerReplyE2EVerified:false,
      deployedCommit:validCommit(deployedLineCommit)?deployedLineCommit.slice(0,7):null,
      latestMainCommit:validCommit(expectedLineCommit)?expectedLineCommit.slice(0,7):null,
      deploymentCurrentVerified,
      deploymentDriftDetected,
      publicServicePolicy:{state:servicePolicyState,readOnlyVerified:servicePolicyMatches,authorityVersion:supportedServicePolicy?publicPolicy.body.version||null:null},
      // Live customer acceptance AND current production code must both pass
      // independent acceptance before anyone can certify a LINE release.
      lineReleaseReady:false,
      b2bTransport:{state:b2bState,readOnlyReady:b2bTransportReady,checkedAtFresh:b2bFresh,
        persistenceEnabled:line.body?.b2bPersistenceEnabled===true,intakeEnabled:b2b?.intakeEnabled===true,
        actualOrderWriteVerified:false,googleCrmWriteVerified:false}
    },
    master: { status: master.status, version: m.version, productCount: m.productCount },
    ai: { status: ai.status, version: ai.body?.version },
    geo: { status: geo.status, dateModified: graph.find((x) => x?.['@type'] === 'Dataset')?.dateModified || null },
    githubPages: { status: pages.status, sitemapOk: pages.ok && typeof pages.body === 'string' && pages.body.includes('<urlset'), transportFailure: pages.transportFailure === true },
    metaReceipts: receipts,
    errors,warnings,
  };

  console.log('[readonly-smoke]', JSON.stringify(result));
  if (errors.length) process.exit(1);
})().catch((error) => {
  console.error('[readonly-smoke] fatal', error?.stack || error);
  process.exit(1);
});

