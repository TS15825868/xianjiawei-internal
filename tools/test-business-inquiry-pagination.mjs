import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import vm from "node:vm";

const source = fs.readFileSync(new URL("../assets/js/business-inquiry-management.js", import.meta.url), "utf8");
const pending = () => { let resolve; const promise = new Promise(r => { resolve = r; }); return { promise, resolve }; };
const ready = (inquiries, nextOffset) => ({ ok: true, json: async () => ({ inquiries, nextOffset }) });
const fail = status => ({ ok: false, status });
const items = (...ids) => ids.map(id => ({ id, category: "測試", notification_status: "pending" }));
const flush = () => new Promise(resolve => setImmediate(resolve));

function build() {
  class Node {
    constructor() { this.children = []; this.handlers = {}; this.attrs = {}; this.hidden = false; this.value = ""; }
    get childElementCount() { return this.children.length; }
    add(option) { this.children.push(option); }
    append(...nodes) { this.children.push(...nodes); }
    replaceChildren(...nodes) { this.children = nodes; }
    setAttribute(name, value) { this.attrs[name] = value; }
    addEventListener(name, callback) { this.handlers[name] = callback; }
    fire(name) { this.handlers[name]({ preventDefault() {} }); }
  }
  const nodes = Object.fromEntries(["search", "status", "keyword", "results", "message", "more"].map(n => [n, new Node()]));
  const requests = [];
  const fetch = (url, options) => {
    assert.equal(options, undefined);
    const response = pending();
    requests.push({ url: new URL(url, "https://crm.test"), ...response });
    return response.promise;
  };
  vm.runInNewContext(source, {
    document: { querySelector: selector => nodes[selector.slice(1)], createElement: () => new Node() },
    fetch, URLSearchParams, Option: class {},
  });
  return { ...nodes, requests };
}

test("keeps visible records when pagination fails and retries the same offset once", async () => {
  const h = build();
  assert.equal(h.results.attrs["aria-busy"], "true");
  h.requests[0].resolve(ready(items("A"), 50));
  await flush();
  const savedCard = h.results.children[0];
  assert.equal(h.more.hidden, false);
  h.more.fire("click");
  h.more.fire("click");
  assert.equal(h.requests.length, 2);
  assert.equal(h.requests[1].url.searchParams.get("offset"), "50");
  h.requests[1].resolve(fail(503));
  await flush();
  assert.equal(h.results.children[0], savedCard);
  assert.equal(h.more.textContent, "重試載入");
  assert.equal(h.more.hidden, false);
  assert.match(h.message.textContent, /保留/);
  h.more.fire("click");
  assert.equal(h.requests[2].url.searchParams.get("offset"), "50");
  h.requests[2].resolve(ready(items("B"), null));
  await flush();
  assert.equal(h.results.childElementCount, 2);
  assert.equal(h.results.children[0], savedCard);
  assert.match(h.message.textContent, /2 筆/);
  assert.equal(h.more.hidden, true);
  assert.equal(h.results.attrs["aria-busy"], "false");
});

test("does not show prior records after a permission response", async () => {
  const h = build();
  h.requests[0].resolve(ready(items("A"), 50));
  await flush();
  h.more.fire("click");
  h.requests[1].resolve(fail(403));
  await flush();
  assert.equal(h.results.childElementCount, 0);
  assert.equal(h.more.hidden, true);
  assert.match(h.message.textContent, /請登入/);
});

test("ignores an older page after the user submits a new search", async () => {
  const h = build();
  h.requests[0].resolve(ready(items("A"), 50));
  await flush();
  h.more.fire("click");
  h.keyword.value = "  新查詢  ";
  h.search.fire("submit");
  assert.equal(h.results.childElementCount, 0);
  assert.equal(h.requests[2].url.searchParams.get("q"), "新查詢");
  assert.equal(h.requests[2].url.searchParams.get("offset"), "0");
  h.requests[1].resolve(ready(items("舊頁"), null));
  await flush();
  assert.equal(h.results.childElementCount, 0);
  assert.equal(h.results.attrs["aria-busy"], "true");
  h.requests[2].resolve(ready(items("新頁"), null));
  await flush();
  assert.equal(h.results.childElementCount, 1);
  assert.match(h.results.children[0].children[0].textContent, /新頁/);
});

test("rejects a malformed page before appending any record", async () => {
  const h = build();
  h.requests[0].resolve(ready(items("A"), 50));
  await flush();
  h.more.fire("click");
  h.requests[1].resolve(ready(items("重複"), 50));
  await flush();
  assert.equal(h.results.childElementCount, 1);
  assert.equal(h.more.textContent, "重試載入");
  assert.equal(h.more.hidden, false);
});

test("does not retain private cards when Access redirects a page request", async () => {
  const h = build();
  h.requests[0].resolve(ready(items("A"), 50));
  await flush();
  h.more.fire("click");
  h.requests[1].resolve({ ok: true, redirected: true, json: async () => { throw Error("Access login page"); } });
  await flush();
  assert.equal(h.results.childElementCount, 0);
  assert.equal(h.more.hidden, true);
  assert.match(h.message.textContent, /請登入/);
});
