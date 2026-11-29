import {test} from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
const policy=fs.readFileSync(new URL('../assets/js/post-regenerate-policy-v1.js',import.meta.url),'utf8');
const queueSource=fs.readFileSync(new URL('./build-post-image-rework-queue.mjs',import.meta.url),'utf8');
const config=JSON.parse(fs.readFileSync(new URL('../config/visual-production-spec.json',import.meta.url),'utf8'));
const identity=config.generationRouting.characterReferencePrecondition;
test('owner-approved same-person and independent companions must be attached before any image generation',()=>{
 assert.equal(identity.requiresOriginalOwnerApprovedMascotReferenceImage,true);
 assert.equal(identity.requiresOriginalOwnerApprovedDeerImageWhenVisible,true);
 assert.equal(identity.requiresOriginalOwnerApprovedTurtleImageWhenVisible,true);
 assert.equal(identity.chatTextOnlyNotIdentityProof,true);
 assert.equal(identity.failedOrMissingReferenceBehavior,'stop_generation_keep_draft');
 assert.equal(identity.autoApprove,false);assert.equal(identity.autoPublish,false);
 const required=[
  'CHARACTER_REFERENCE_LOCK','沒有看見正式原圖附件，立即停止生圖',
  '小鹿或小烏龜入鏡','各自正式核准的獨立原圖參考',
  '絕不自由想像另一隻鹿或龜','禁止長大','不能用其他AI候選',
  '只有確認並能逐項對照正式原圖時','新對話不會自動附上角色原圖',
  'mode===\'copy\''
 ];
 for(const v of required)assert.ok(policy.includes(v),'Missing identity lock '+v);
 assert.match(policy,/const common=.+mode==='copy'/);
 assert.match(policy,/if\(mode==='all'\)return.*尚未附上則只重寫文案並列出缺少的參考圖/);
 assert.match(policy,/return.*沒有正式原圖就停止生圖/);
});
test('pending image queue never claims mascot or partner image identity has already been visually verified',()=>{
 for(const value of ['approvedMascotReferenceRequired:true',
 'approvedPartnerReferenceRequiredIfVisible:true',
 'approvedMascotReferenceAttachedAndVerified:false',
 'approvedPartnerReferenceAttachedAndVerified:false',
 'textOnlyCharacterGenerationAllowed:false',
 "generatedCharacterIdentityReview:'not_yet_verified'"])
  assert.ok(queueSource.includes(value),'Missing candidate safeguard '+value);
});

test('contextual clothing is permitted without weakening character identity or publishing gates',()=>{assert.match(config.rules.mascot,/可依情境穿便服/);assert.match(config.rules.mascot,/不強制圍裙或胸章/);assert.match(policy,/缺圍裙或胸章不構成退件/);assert.match(queueSource,/生活情境可穿便服/);assert.equal(identity.requiresOriginalOwnerApprovedMascotReferenceImage,true);assert.equal(config.rules.humanApprovalRequired,true);assert.equal(config.culturalCalendar.events.length,5);assert.equal(config.culturalCalendar.autoPublish,false);assert.equal(config.culturalCalendar.autoSchedule,false);assert.equal(config.culturalCalendar.autoApprove,false);assert.deepEqual(config.culturalCalendar.preparationLeadDays,{topic:30,candidate:14,review:7});});

test('current approved illustration governs contextual wardrobe and optional partners',()=>{
 const authority=JSON.parse(fs.readFileSync(new URL('../config/mascot-authority-current.json',import.meta.url),'utf8'));
 const gate=fs.readFileSync(new URL('../assets/js/publishing-review-gate.js',import.meta.url),'utf8');
 assert.equal(authority.uniformRequired,false);
 assert.equal(authority.partnersRequiredEveryImage,false);
 assert.equal(authority.identityRequired,true);
 assert.equal(authority.referenceAttachmentRequired,true);
 assert.equal(authority.reference.sha256,identity.expectedMascotSha256);
 assert.equal(authority.publication.changedImagesReturnToReview,true);
 assert.equal(authority.publication.autoPublish,false);
 assert.match(gate,/不強制圍裙或胸章/);
 assert.match(gate,/不強制同框/);
 assert.match(policy,/2026-11-30新版單人Q版主圖/);
});
