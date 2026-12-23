import assert from "node:assert/strict";
import { createServer } from "node:http";
import { once } from "node:events";
import test from "node:test";
import { REVIEW_OBJECT_PREFIX } from "../lib/hair-salon-asset.mjs";
import { digest, ensureEditedUpload, verifyHostedEdit } from "../lib/mobile-cut.mjs";

const missing = {statusCode:"404", error:"not_found", message:"Object not found", code:"NoSuchKey"};
const bytes = new TextEncoder().encode("edited MP4 fixture");
const hash = await digest(bytes);
const url = REVIEW_OBJECT_PREFIX + "media/review/sha256-" + hash + ".mp4";

test("provider HEAD 400 plus exact missing-object GET permits one non-overwriting upload", async t => {
  let stored = false;
  const calls = [];
  const server = createServer((req, res) => {
    calls.push(req.method);
    assert.equal(req.url, new URL(url).pathname);
    assert.equal(req.headers.authorization, undefined);
    assert.equal(req.headers.cookie, undefined);
    if (req.method === "HEAD") return res.writeHead(stored ? 200 : 400).end();
    if (req.method === "GET" && !stored) {
      assert.equal(req.headers.range, "bytes=0-0");
      return res.writeHead(404, {"Content-Type":"application/json"}).end(JSON.stringify(missing));
    }
    if (req.method === "PUT") {
      if (stored) return res.writeHead(409).end();
      stored = true;
      return res.writeHead(200).end();
    }
    res.writeHead(200, {"Content-Type":"video/mp4", "Content-Length":bytes.length}).end(bytes);
  });
  server.listen(0, "127.0.0.1");
  await once(server, "listening");
  t.after(() => new Promise(resolve => server.close(resolve)));
  const local = "http://127.0.0.1:" + server.address().port + new URL(url).pathname;
  const fetchImpl = (target, options) => {
    assert.equal(target,url);
    assert.equal(options.credentials,"omit");
    assert.equal(options.redirect,"error");
    assert.equal(options.cache,"no-store");
    assert.equal(options.referrerPolicy,"no-referrer");
    assert.ok(options.signal instanceof AbortSignal);
    return fetch(local, options);
  };
  const put = async () => {
    assert.equal((await fetch(local,{method:"PUT"})).status,200);
  };
  await ensureEditedUpload({url,put,fetchImpl});
  await ensureEditedUpload({url,put,fetchImpl});
  await verifyHostedEdit(await fetch(local),hash,bytes.length);
  assert.deepEqual(calls,["HEAD","GET","PUT","HEAD","GET"]);
});

test("ambiguous or untrusted storage responses never authorize PUT", async () => {
  const json = (value, status=404) => new Response(JSON.stringify(value), {
    status,headers:{"Content-Type":"application/json"}
  });
  for (const [target, response, expectedCalls] of [
    [url,()=>json({...missing, code:"AccessDenied"}),2],
    [url,()=>json({...missing, message:"Bucket not found"}),2],
    [url,()=>json(missing,403),2],
    [url,()=>json(missing,200),2],
    [url,()=>json({...missing, extra:"x".repeat(3000)}),2],
    [url,()=>new Response(JSON.stringify(missing),{status:404,headers:{"Content-Type":"text/html"}}),2],
    [url,()=>new Response("{bad",{status:404,headers:{"Content-Type":"application/json"}}),2],
    [url,()=>({status:404,redirected:true,body:null}),2],
    [url+"?token=untrusted",()=>json(missing),1],
    [url+"#fragment",()=>json(missing),1],
    [url+"\n",()=>json(missing),1],
    [url,()=>new Response(null,{status:206}),2],
    [url.replace("https://","https://user@"),()=>json(missing),1],
    [url.replace("lazzdoadoqzrzlarerfx.supabase.co","fixture.invalid"),()=>json(missing),1],
    [url.replace("sha256-"+hash,"clip"),()=>json(missing),1],
  ]) {
    let calls=0, puts=0;
    await assert.rejects(ensureEditedUpload({
      url:target,put:async()=>{puts++;},
      fetchImpl:async()=>++calls===1?new Response(null,{status:400}):response()
    }),/Storage state unavailable/);
    assert.equal(calls,expectedCalls);
    assert.equal(puts,0);
  }
});

test("legacy 400 missing-object envelope is supported, but lost PUT is not repeated", async () => {
  let calls=0, puts=0;
  const fetchImpl=async()=>++calls%2===1
    ?new Response(null,{status:400})
    :new Response(JSON.stringify(missing),{status:400,headers:{"Content-Type":"application/json"}});
  await assert.rejects(ensureEditedUpload({
    url,fetchImpl,put:async()=>{puts++;throw Error("PUT response lost");}
  }),/PUT response lost/);
  assert.equal(puts,1);
  assert.equal(calls,4);
});


test("legacy missing-object GET aborts at its configured deadline without permitting PUT", async t => {
  const timeout = AbortSignal.timeout.bind(AbortSignal);
  const deadlines = [];
  t.mock.method(AbortSignal, "timeout", ms => {
    deadlines.push(ms);
    return timeout(10);
  });
  let calls = 0, puts = 0, aborted = false;
  let observedSignal;
  const fetchImpl = async (target, options) => {
    assert.equal(target, url);
    if (++calls === 1) return new Response(null, {status:400});
    assert.equal(options.method, "GET");
    assert.ok(options.signal instanceof AbortSignal);
    observedSignal = options.signal;
    return new Promise((resolve, reject) => {
      const fallback = setTimeout(() => reject(Error("probe did not abort")), 1000);
      const onAbort = () => {
        clearTimeout(fallback);
        aborted = true;
        reject(observedSignal.reason);
      };
      if (observedSignal.aborted) onAbort();
      else observedSignal.addEventListener("abort", onAbort, {once:true});
    });
  };
  await assert.rejects(ensureEditedUpload({
    url,fetchImpl,put:async()=>{puts++;}
  }),/Storage state unavailable/);
  assert.deepEqual(deadlines,[15000,15000]);
  assert.equal(calls,2);
  assert.equal(puts,0);
  assert.equal(aborted,true);
  assert.equal(observedSignal.reason.name,"TimeoutError");
});
