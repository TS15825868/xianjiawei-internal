import { readFileSync } from "node:fs";
import { pathToFileURL } from "node:url";

const repo = "TS15825868/xianjiawei-internal";
const worker = "xianjiawei-internal";
const service = "TS-LINE";
const renderOrigin = "https://ts-line.onrender.com";
const credentialNames = Object.freeze([
  "CLOUDFLARE_ACCOUNT_ID", "CLOUDFLARE_API_TOKEN", "XJW_RENDER_BRIDGE_API_TOKEN"
]);
const cfBindings = Object.freeze(["LINE_SUPPORT_BRIDGE_SECRET", "LINE_SUPPORT_RENDER_URL"]);
const renderBindings = Object.freeze(["LINE_SUPPORT_BRIDGE_SECRET"]);
const isBool = value => typeof value === "boolean";
const validVersionId = value => typeof value === "string" &&
  /^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/.test(value);

function assert(ok) {
  if (!ok) throw new Error("Invalid bridge readiness evidence; only the documented metadata is accepted.");
}

function exactRecord(obj, keys) {
  assert(obj && Object.getPrototypeOf(obj) === Object.prototype);
  const got = Object.keys(obj).sort();
  assert(got.length === keys.length && [...keys].sort().every((k, i) => k === got[i]));
}

function exactNameSubset(list, allowed) {
  assert(Array.isArray(list) && list.every(name => allowed.includes(name)) &&
    new Set(list).size === list.length);
}

export function reviewBridgeReadiness(evidence) {
  exactRecord(evidence, ["github", "cloudflare", "render"]);
  const { github, cloudflare, render } = evidence;
  exactRecord(github, ["repository", "verifiedSecretNames"]);
  exactRecord(cloudflare, ["worker", "activeVersionId", "latestUploadedVersionId", "activePercentage", "remainingBindingsPreserved", "plannedBridgeBindings"]);
  exactRecord(render, ["service", "origin", "productionTargetVerified", "credentialRoute", "protectedCredentialScopeVerified", "plannedBridgeBindings"]);
  exactNameSubset(github.verifiedSecretNames, credentialNames);
  exactNameSubset(cloudflare.plannedBridgeBindings, cfBindings);
  exactNameSubset(render.plannedBridgeBindings, renderBindings);
  assert(typeof github.repository === "string" && typeof cloudflare.worker === "string" &&
    typeof render.service === "string" && typeof render.origin === "string");
  assert(cloudflare.activeVersionId === null || validVersionId(cloudflare.activeVersionId));
  assert(cloudflare.latestUploadedVersionId === null || validVersionId(cloudflare.latestUploadedVersionId));
  assert(cloudflare.activePercentage === null || (Number.isInteger(cloudflare.activePercentage) &&
    cloudflare.activePercentage >= 0 && cloudflare.activePercentage <= 100));
  assert(["unverified", "protected-github-action", "protected-operator"].includes(render.credentialRoute));
  assert(isBool(cloudflare.remainingBindingsPreserved) && isBool(render.productionTargetVerified) &&
    isBool(render.protectedCredentialScopeVerified));

  // All output labels are fixed. Never echo arbitrary input, identifiers or values.
  const blockers = [];
  if (github.repository !== repo) blockers.push("wrong-github-repository");
  const requiredNames = render.credentialRoute === "protected-operator" ?
    credentialNames.filter(name => name !== "XJW_RENDER_BRIDGE_API_TOKEN") : credentialNames;
  for (const name of requiredNames) {
    if (!github.verifiedSecretNames.includes(name)) blockers.push("unverified-secret-name:" + name);
  }
  if (cloudflare.worker !== worker) blockers.push("wrong-cloudflare-worker");
  if (!cloudflare.activeVersionId || cloudflare.activePercentage !== 100)
    blockers.push("single-live-cloudflare-version-not-confirmed");
  // Wrangler 4.0.0 bulk stages a copy of the newest upload, not of the live deployment.
  if (!cloudflare.latestUploadedVersionId) blockers.push("latest-cloudflare-upload-not-confirmed");
  else if (cloudflare.activeVersionId && cloudflare.latestUploadedVersionId !== cloudflare.activeVersionId)
    blockers.push("latest-cloudflare-upload-differs-from-live");
  if (!cloudflare.remainingBindingsPreserved) blockers.push("existing-cloudflare-bindings-not-corroborated");
  if (cloudflare.plannedBridgeBindings.length !== cfBindings.length)
    blockers.push("cloudflare-bridge-binding-plan-incomplete");
  if (render.service !== service || render.origin !== renderOrigin || !render.productionTargetVerified)
    blockers.push("production-render-target-not-confirmed");
  if (render.credentialRoute === "unverified" || !render.protectedCredentialScopeVerified) blockers.push("render-credential-scope-not-confirmed");
  if (render.plannedBridgeBindings.length !== renderBindings.length)
    blockers.push("render-bridge-binding-plan-incomplete");

  return { status: blockers.length ? "hold" : "manual-review-only", blockers,
    networkAccessed: false, secretsRead: false, provisioned: false, deployAuthorized: false };
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  try {
    // Explicit manual use; metadata-only JSON is read from stdin, never the environment.
    if (process.argv.length !== 2) throw new Error("unexpected arguments");
    const result = reviewBridgeReadiness(JSON.parse(readFileSync(0, "utf8")));
    console.log(JSON.stringify(result, null, 2));
    if (result.status === "hold") process.exitCode = 2;
  } catch {
    console.error("Bridge preflight not run: supply only the documented metadata JSON on stdin.");
    process.exitCode = 2;
  }
}
