import fs from "node:fs";

const file = "config/ecosystem-authority-v20260910.json";
const data = JSON.parse(fs.readFileSync(file, "utf8"));
const must = (ok, message) => { if (!ok) throw new Error(message); };

must(data.authority === "user-confirmed-current", "ecosystem authority 必須是 user-confirmed-current");
must(data.brand?.publicName === "仙加味", "公開主品牌必須是仙加味");

must(data.brandNaming?.publicBrandName === "仙加味", "品牌命名權威必須是仙加味");
must(data.googleBusiness?.latestTarget?.displayName === data.brand.publicName, "Google 商家最新目標名稱應與正式品牌一致；實際名稱另行核對");
must(data.brandNaming?.googleBusiness?.doNotTreatAsMainBrand === true, "Google 商家例外名稱不得取代一般主品牌");
must(data.brandNaming?.guiluRole === "龜鹿只作為產品／系列名稱，不再綁在品牌名稱後面", "龜鹿不得重新綁回品牌名稱");
must(data.funnel?.lineCommunity?.name === "仙加味｜日常交流", "LINE 社群名稱不得再使用仙加味・龜鹿");

const hours = data.serviceHours || {};
must(hours.publicMode === "line_individual_confirmation" && hours.publicStorefrontHours === false && hours.storefront === null, "未確認的固定門市營業時間不得公開");
must(hours.closed === null, "未確認的固定公休日不得公開");
must(hours.website === "24 小時可瀏覽", "官網24小時可瀏覽規則缺失");
must(String(hours.lineOA || "").includes("官方 LINE") && String(hours.lineOA || "").includes("依序回覆"), "LINE 個別服務與非即時回覆規則缺失");

const funnel = data.funnel || {};
must(funnel.lineOA?.id === "@762jybnm", "LINE OA ID 回退");
must(funnel.lineOA?.url === "https://lin.ee/sHZW7NkR", "LINE OA URL 回退");
must(funnel.lineOA?.primary === true && funnel.lineOA?.defaultCta === true, "LINE OA 必須維持主要預設CTA");
must(funnel.lineCommunity?.notTransactionCenter === true, "LINE 社群不得成為交易中心");
must(funnel.lineCommunity?.defaultCta === false && funnel.lineCommunity?.optionalOnly === true, "LINE 社群只能選擇性提及，不得成為預設CTA");
must(funnel.lineCommunity?.noPersonalOrTransactionData === true, "LINE 社群不得承接個資或交易資料");
must(data.socialAutomation?.allCommercialHandoff === "LINE OA", "商業需求必須統一交給 LINE OA");
must(data.socialAutomation?.neverRouteTransactionsToCommunity === true, "不得把交易需求導向 LINE 社群");

const gb = data.googleBusiness || {};
const allowed = new Set(["verification_processing","verified","verification_failed","suspended","unknown"]);
must(allowed.has(gb.managementStatus), "Google 商家狀態不在允許集合");
must(gb.desiredAfterVerification?.regularHours === null && gb.desiredAfterVerification?.pickupHours === null, "不可重新設定未確認的固定營業或自取時段");
must(gb.desiredFinalPublicName === data.brand.publicName && gb.historicalObservationOnly === true, "歷史商家名稱不可取代現行品牌目標");
const links=data.currentSocialProfileAuthority?.publicLinkFields || [];
must(links.some(l=>l.label==="仙加味｜連結入口" && l.url===funnel.bioHub?.url), "缺少正式連結入口");
must(links.some(l=>l.label==="官方 LINE｜@762jybnm" && l.url===funnel.lineOA?.url), "缺少官方 LINE 可點擊入口");
if (gb.managementStatus === "verification_processing") {
  must(gb.mutationPolicy === "freeze_until_verification_complete", "Google 驗證處理中必須凍結商家變更");
  must(data.systemRules?.googleBusinessPendingNoMutation === true, "Google 驗證處理中防寫入規則未啟用");
  must(Array.isArray(gb.pendingTasks) && gb.pendingTasks.length >= 3, "Google 驗證後待辦未完整保存");
}

console.log("PASS：仙加味主品牌、LINE OA導流、社群非交易、服務時間與Google最終名稱權威一致。");

const contact=JSON.parse(fs.readFileSync("config/social-profile-authority-current.json","utf8")).publicContactPolicy;
must(JSON.stringify(contact)===JSON.stringify(data.currentSocialProfileAuthority.publicContactPolicy),"聯絡政策母本不同步");
must(contact.publicCompanyPhonePromotion===false&&contact.publicPersonalMobile===false,"一般公開客服不得顯示公司或私人電話");
must(contact.retainLegallyRequiredContactInformation===true&&contact.retainInternalAndCustomerDeliveryContacts===true&&contact.preserveOriginalProductPackaging===true,"法定及內部聯絡資料不可刪除");
must(contact.lineId===funnel.lineOA.id&&contact.lineUrl===funnel.lineOA.url,"官方LINE聯絡入口不一致");
const googleContact=JSON.parse(fs.readFileSync("config/social-profile-authority-current.json","utf8")).googleBusinessVerification;
must(JSON.stringify(googleContact)===JSON.stringify(data.currentSocialProfileAuthority.googleBusinessVerification),"Google商家證據鏡像不一致");
must(gb.latestTarget.phoneVisibilityVerification===googleContact.phoneVisibility,"Google商家電話驗證狀態不同步");
if(googleContact.phoneVisibility==="manager_hidden_public_pending"){must(googleContact.contactEvidence?.phoneDisplay==="不公開顯示"&&googleContact.contactEvidence?.publicIndependentReadback===false,"不得將管理畫面冒稱公開驗收");}
