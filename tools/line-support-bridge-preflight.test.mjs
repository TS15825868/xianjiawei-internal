import test from "node:test";
import assert from "node:assert/strict";
import { reviewBridgeReadiness } from "./line-support-bridge-preflight.mjs";

const valid = () => ({
  github: { repository: "TS15825868/xianjiawei-internal",
    verifiedSecretNames: ["CLOUDFLARE_ACCOUNT_ID", "CLOUDFLARE_API_TOKEN", "XJW_RENDER_BRIDGE_API_TOKEN"] },
  cloudflare: { worker: "xianjiawei-internal", activeVersionId: "00000000-0000-0000-0000-000000000001",
    latestUploadedVersionId: "00000000-0000-0000-0000-000000000001",
    activePercentage: 100, remainingBindingsPreserved: true,
    plannedBridgeBindings: ["LINE_SUPPORT_BRIDGE_SECRET", "LINE_SUPPORT_RENDER_URL"] },
  render: { service: "TS-LINE", origin: "https://ts-line.onrender.com",
    productionTargetVerified: true, credentialRoute: "protected-github-action", protectedCredentialScopeVerified: true,
    plannedBridgeBindings: ["LINE_SUPPORT_BRIDGE_SECRET"] }
});

test("complete metadata can only pass to manual review, never provisioning or deployment", () => {
  assert.deepEqual(reviewBridgeReadiness(valid()), { status: "manual-review-only", blockers: [],
    networkAccessed: false, secretsRead: false, provisioned: false, deployAuthorized: false });
});

test("known token names alone cannot imply Render access", () => {
  const e=valid();
  e.github.verifiedSecretNames.pop();
  e.render.protectedCredentialScopeVerified=false;
  assert.deepEqual(reviewBridgeReadiness(e).blockers, [
    "unverified-secret-name:XJW_RENDER_BRIDGE_API_TOKEN", "render-credential-scope-not-confirmed"
  ]);
});

test("a corroborated operator-only route does not require a GitHub Render token", () => {
  const e=valid();
  e.github.verifiedSecretNames.pop();
  e.render.credentialRoute="protected-operator";
  assert.equal(reviewBridgeReadiness(e).status,"manual-review-only");
  e.render.credentialRoute="unverified";
  assert.equal(reviewBridgeReadiness(e).status,"hold");
});

test("preserving production bindings and the known active target is mandatory", () => {
  const e=valid();
  e.cloudflare.activePercentage=50;
  e.cloudflare.remainingBindingsPreserved=false;
  e.cloudflare.plannedBridgeBindings.pop();
  e.render.productionTargetVerified=false;
  e.render.plannedBridgeBindings=[];
  assert.deepEqual(reviewBridgeReadiness(e).blockers, [
    "single-live-cloudflare-version-not-confirmed","existing-cloudflare-bindings-not-corroborated",
    "cloudflare-bridge-binding-plan-incomplete","production-render-target-not-confirmed",
    "render-bridge-binding-plan-incomplete"
  ]);
});

test("a missing or different newest upload holds the versioned bulk route", () => {
  const e=valid();
  e.cloudflare.latestUploadedVersionId="00000000-0000-0000-0000-000000000002";
  assert.deepEqual(reviewBridgeReadiness(e).blockers,["latest-cloudflare-upload-differs-from-live"]);
  e.cloudflare.latestUploadedVersionId=null;
  assert.deepEqual(reviewBridgeReadiness(e).blockers,["latest-cloudflare-upload-not-confirmed"]);
});

test("wrong resource or non-canonical origin is held without echoing input", () => {
  const e=valid();
  e.github.repository="different/repository";
  e.cloudflare.worker="wrong-worker";
  e.render.origin="https://ts-line.onrender.com/another/path";
  const r=reviewBridgeReadiness(e);
  assert.deepEqual(r.blockers,["wrong-github-repository","wrong-cloudflare-worker","production-render-target-not-confirmed"]);
  assert.ok(!JSON.stringify(r).includes("another/path"));
});

test("unexpected fields, duplicate names and attempted values are rejected without reflection", () => {
  for (const mutate of [
    e=>{e.render.token="fake-value-not-to-echo"},
    e=>{e.github.verifiedSecretNames[0]="fake-value-not-to-echo"},
    e=>{e.cloudflare.plannedBridgeBindings.push(e.cloudflare.plannedBridgeBindings[0])},
    e=>{e.cloudflare.activeVersionId="fake-value-not-to-echo"},
    e=>{e.cloudflare.latestUploadedVersionId="fake-value-not-to-echo"},
    e=>{e.render.protectedCredentialScopeVerified="true"}
  ]) {
    const e=valid(); mutate(e);
    assert.throws(()=>reviewBridgeReadiness(e),x=>x instanceof Error && !x.message.includes("fake-value"));
  }
});
