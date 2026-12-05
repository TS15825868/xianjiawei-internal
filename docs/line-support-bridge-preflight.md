# ERP ↔ LINE Support 安全橋接：手動配置前檢查

此工具只整理操作員已從正式服務核對的**非機密證據**，不能驗證憑證本身或授權部署。未核實一律保持 `false`、`null`，或從已核對名稱清單省略。本工具不讀取環境變數、不碰網路，也不執行部署、密鑰更新、D1、CRM 或對客發送。沒有新增 GitHub Actions 或排程。

## 操作員核對來源

- GitHub：`TS15825868/xianjiawei-internal` 現有 `.github/workflows/deploy-cloudflare-publishing.yml` 僅能佐證引用的 Cloudflare 密鑰**名稱**。在授權設定中核對名稱是否存在及可用於受保護工作流程，再記入 `verifiedSecretNames`。如採一條經覆核的 Render 自動配置路徑，`XJW_RENDER_BRIDGE_API_TOKEN` 是本清單預定的新名稱，並非既有密鑰，也不要在無法驗證最小必要權限時建立它。
- Cloudflare：確認正式 Worker 為 `xianjiawei-internal`；在同一作業窗口分別從 Deployments 與 Versions 核對 100% 正式流量版和最新上傳版本，再比對版本綁定名單與準備中的配置清單。Wrangler 4.0.0 的版本化批次更新會複製[最新上傳版本](https://github.com/cloudflare/workers-sdk/blob/wrangler%404.0.0/packages/wrangler/src/versions/secrets/bulk.ts)，不一定是承接正式流量的版本，兩者不一致或核對後有並行部署就暫停。不要把尚未承接流量的版本當成現版，也不要用舊的綁定數字判定保留成功。計畫配置的是 `LINE_SUPPORT_BRIDGE_SECRET` 與 `LINE_SUPPORT_RENDER_URL`。
- Render：確認服務 `TS-LINE` 與正式來源 `https://ts-line.onrender.com` 對應。只在受保護配置路徑及預期資源範圍均得到證實後填 `protectedCredentialScopeVerified`。`credentialRoute` 用 `unverified`（尚未確認）、`protected-github-action`（受保護自動配置）或 `protected-operator`（個別受保護的人工作業；不需 GitHub Render 金鑰）。若 Render API 金鑰只能授權更廣的工作區環境，不得以全域金鑰遷就工具。Render 只規劃配置 `LINE_SUPPORT_BRIDGE_SECRET`。

### 不須 Render API 金鑰的操作員路徑

在業主已登入的原生 Render Dashboard，確認是正式 `TS-LINE` 後，業主可在 Environment 畫面私下輸入密鑰並選 [Save only](https://render.com/docs/configure-environment-variables)，不觸發部署；已運行執行個體不會因此取得新值。Cloudflare 另一端仍須由受保護的 Wrangler／既有授權工作流程以[只建立新版本的路徑](https://developers.cloudflare.com/workers/configuration/secrets/)處理，不可用會立即切流量的普通密鑰更新代替。在核對最新／正式版本時避免任何其他版本上傳；無法保證同一作業窗口就暫停，勿部署其他版本來湊一致。存好後只記錄名稱、版本及操作回執，不取回密鑰來比對。

手動執行 `node tools/line-support-bridge-preflight.mjs < metadata-only.json`。下列是**保守範例**，不是即時讀回或正式已核准證據：

```json
{
  "github": {
    "repository": "TS15825868/xianjiawei-internal",
    "verifiedSecretNames": []
  },
  "cloudflare": {
    "worker": "xianjiawei-internal",
    "activeVersionId": null,
    "latestUploadedVersionId": null,
    "activePercentage": null,
    "remainingBindingsPreserved": false,
    "plannedBridgeBindings": ["LINE_SUPPORT_BRIDGE_SECRET", "LINE_SUPPORT_RENDER_URL"]
  },
  "render": {
    "service": "TS-LINE",
    "origin": "https://ts-line.onrender.com",
    "productionTargetVerified": false,
    "credentialRoute": "unverified",
    "protectedCredentialScopeVerified": false,
    "plannedBridgeBindings": ["LINE_SUPPORT_BRIDGE_SECRET"]
  }
}
```

即使結果是 `manual-review-only`，仍須獨立確認受保護的兩端同步、現有設定保留、零正式流量的候選版本和回復路徑。#28／#160 既有門檻不變；不能據此解除草稿、合併、部署或開啟問題收集。**不得把任何金鑰值、憑證內容、環境變數匯出或客戶資料填進 JSON、Git、聊天、命令列或紀錄。**
