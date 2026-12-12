import assert from "node:assert/strict";
import { createServer } from "node:http";
import { spawn } from "node:child_process";
import { once } from "node:events";
import { mkdtemp, rm } from "node:fs/promises";
import net from "node:net";
import os from "node:os";
import path from "node:path";
import { randomUUID } from "node:crypto";
import { fileURLToPath } from "node:url";
import { DatabaseSync } from "node:sqlite";
import { after, before, describe, it } from "node:test";

const projectRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const nextBin = path.join(projectRoot, "node_modules", "next", "dist", "bin", "next");
const temporaryRoot = await mkdtemp(path.join(os.tmpdir(), "student-os-api-"));
const databasePath = path.join(temporaryRoot, "student-os-test.sqlite");
let server;
let baseUrl;
let serverOutput = "";
let studentA;
let studentB;
let adminAccount;
let cookieA;
let cookieB;
let adminCookie;
let taskId;
let libraryId;
let emailServer;
let aiServer;
let emailUrl;
let aiUrl;
const sentEmails = [];
const aiRequests = [];

async function listen(handler) {
  const local = createServer(handler);
  await new Promise((resolve, reject) => local.listen(0, "127.0.0.1", (error) => error ? reject(error) : resolve()));
  return { server: local, url: `http://127.0.0.1:${local.address().port}` };
}

async function readBody(request) {
  const chunks = [];
  for await (const chunk of request) chunks.push(chunk);
  return Buffer.concat(chunks).toString("utf8");
}

async function freePort() {
  const listener = net.createServer();
  await new Promise((resolve, reject) => listener.listen(0, "127.0.0.1", (error) => error ? reject(error) : resolve()));
  const address = listener.address();
  await new Promise((resolve) => listener.close(resolve));
  return address.port;
}

async function waitUntilReady() {
  const end = Date.now() + 30_000;
  while (Date.now() < end) {
    if (server.exitCode !== null) throw new Error(`Next server exited early:\n${serverOutput}`);
    try {
      const response = await fetch(`${baseUrl}/api/auth`);
      if (response.status === 200) return;
    } catch { /* wait for the local server to start */ }
    await new Promise((resolve) => setTimeout(resolve, 200));
  }
  throw new Error(`Next server did not become ready:\n${serverOutput}`);
}

async function requestJson(route, { method = "GET", body, cookie } = {}) {
  const headers = {};
  if (body !== undefined) headers["content-type"] = "application/json";
  if (cookie) headers.cookie = cookie;
  const response = await fetch(`${baseUrl}${route}`, { method, headers, body: body === undefined ? undefined : JSON.stringify(body) });
  return { response, data: await response.json() };
}

function verificationLink(email) {
  const message = sentEmails.findLast((item) => item.to.includes(email));
  assert.ok(message, `verification email was sent to ${email}`);
  const match = message.text.match(/https?:\/\/[^\s]+\/api\/auth\/verify\?token=[A-Za-z0-9_-]+/);
  assert.ok(match, "verification message contains a one-time link");
  return match[0];
}

async function verifyLink(link) {
  const response = await fetch(link, { redirect: "manual" });
  assert.equal(response.status, 307);
  assert.match(response.headers.get("location") || "", /verified=1/);
  const cookie = response.headers.get("set-cookie")?.split(";", 1)[0];
  assert.ok(cookie, "verified email creates an authenticated session");
  return cookie;
}

async function createAccount(name, requestedEmail) {
  const email = requestedEmail || `${name.toLowerCase().replace(/\s+/g, "-")}-${randomUUID()}@example.invalid`;
  const { response, data } = await requestJson("/api/auth", {
    method: "POST", body: { action: "signup", name, email, password: "CorrectHorseBattery9!" },
  });
  assert.equal(response.status, 200, data.error);
  assert.equal(data.verificationRequired, true);
  assert.equal(response.headers.get("set-cookie"), null, "unverified signup must not create a session");
  const cookie = await verifyLink(verificationLink(email));
  const user = (await requestJson("/api/auth", { cookie })).data.user;
  return { email, cookie, user };
}

describe("Student OS API", () => {
  before(async () => {
    const emailMock = await listen(async (request, response) => {
      const payload = JSON.parse(await readBody(request));
      sentEmails.push(payload);
      response.writeHead(200, { "content-type": "application/json" });
      response.end(JSON.stringify({ id: `mock-${sentEmails.length}` }));
    });
    emailServer = emailMock.server;
    emailUrl = `${emailMock.url}/emails`;
    const aiMock = await listen(async (request, response) => {
      const payload = JSON.parse(await readBody(request));
      aiRequests.push(payload);
      response.writeHead(200, { "content-type": "application/json" });
      response.end(JSON.stringify({
        id: `test-${aiRequests.length}`, model: payload.model,
        output: [{ type: "message", content: [{ type: "output_text", text: "Test provider contract response." }] }],
        usage: { input_tokens: 40, output_tokens: 20 },
      }));
    });
    aiServer = aiMock.server;
    aiUrl = `${aiMock.url}/api/v1/responses`;
    const port = await freePort();
    baseUrl = `http://127.0.0.1:${port}`;
    server = spawn(process.execPath, [nextBin, "start", "--hostname", "127.0.0.1", "--port", String(port)], {
      cwd: projectRoot,
      windowsHide: true,
      stdio: ["ignore", "pipe", "pipe"],
      env: {
        ...process.env,
        NODE_ENV: "production",
        STUDENT_DB_PATH: databasePath,
        APP_URL: baseUrl,
        RESEND_API_KEY: "test-email-key",
        EMAIL_FROM: "Student OS <no-reply@example.invalid>",
        RESEND_API_URL: emailUrl,
        GEMINI_API_KEY: "",
        OPENROUTER_API_KEY: "test-provider-key",
        OPENROUTER_MODEL: "openrouter/free",
        OPENROUTER_API_URL: aiUrl,
        ADMIN_EMAILS: "admin@example.invalid",
        AI_DISABLED: "false",
        MAX_DAILY_AI_REQUESTS: "10",
        MAX_MONTHLY_AI_REQUESTS: "100",
        MAX_DAILY_OPENROUTER_REQUESTS: "50",
        MAX_GLOBAL_DAILY_AI_REQUESTS: "100",
      },
    });
    server.stdout.setEncoding("utf8").on("data", (text) => { serverOutput = (serverOutput + text).slice(-6000); });
    server.stderr.setEncoding("utf8").on("data", (text) => { serverOutput = (serverOutput + text).slice(-6000); });
    await waitUntilReady();
  });

  after(async () => {
    if (server && server.exitCode === null) {
      const exited = once(server, "exit");
      server.kill();
      await Promise.race([exited, new Promise((resolve) => setTimeout(resolve, 5000))]);
    }
    for (const local of [emailServer, aiServer]) if (local) await new Promise((resolve) => local.close(resolve));
    await rm(temporaryRoot, { recursive: true, force: true });
  });

  it("requires email verification before creating a session and supports sign-in", async () => {
    const email = `study-${randomUUID()}@example.invalid`;
    let result = await requestJson("/api/auth", { method: "POST", body: { action: "signup", name: "Study Student", email, password: "CorrectHorseBattery9!" } });
    assert.equal(result.response.status, 200, result.data.error);
    assert.equal(result.data.verificationRequired, true);
    assert.equal(result.response.headers.get("set-cookie"), null);
    const blockedBeforeVerification = await fetch(`${baseUrl}/api/ai`, { method: "POST", body: new FormData() });
    assert.equal(blockedBeforeVerification.status, 401, "AI is unavailable before email verification and sign-in");
    result = await requestJson("/api/auth", { method: "POST", body: { action: "login", email, password: "CorrectHorseBattery9!" } });
    assert.equal(result.response.status, 403);
    assert.equal(result.data.code, "EMAIL_NOT_VERIFIED");
    const originalLink = verificationLink(email);
    const resend = await requestJson("/api/auth/verify", { method: "POST", body: { email } });
    assert.equal(resend.response.status, 200);
    assert.equal(sentEmails.length, 1, "resend throttle prevents repeated verification mail");
    cookieA = await verifyLink(originalLink);
    const invalid = await fetch(originalLink, { redirect: "manual" });
    assert.match(invalid.headers.get("location") || "", /verification=invalid/);
    studentA = (await requestJson("/api/auth", { cookie: cookieA })).data.user;
    assert.ok(studentA);
    result = await requestJson("/api/auth", { method: "POST", body: { action: "login", email, password: "CorrectHorseBattery9!" } });
    assert.equal(result.response.status, 200, result.data.error);
    cookieA = result.response.headers.get("set-cookie")?.split(";", 1)[0];
    assert.ok(cookieA);
    result = await requestJson("/api/auth", { method: "POST", body: { action: "login", email, password: "not-the-password" } });
    assert.equal(result.response.status, 401);
  });

  it("saves tasks and private study notes through the core workflow", async () => {
    let result = await requestJson("/api/tasks", { method: "POST", cookie: cookieA, body: { title: "Review cell biology", subject: "Biology", priority: "High" } });
    assert.equal(result.response.status, 201, result.data.error);
    taskId = result.data.task.id;
    result = await requestJson("/api/tasks", { cookie: cookieA });
    assert.equal(result.data.tasks.length, 1);
    assert.equal(result.data.tasks[0].title, "Review cell biology");
    result = await requestJson("/api/tasks", { method: "PATCH", cookie: cookieA, body: { id: taskId, completed: true } });
    assert.equal(result.response.status, 200);
    result = await requestJson("/api/library", { method: "POST", cookie: cookieA, body: { title: "Cell biology summary", kind: "summarize", content: "Cells are the basic units of life." } });
    assert.equal(result.response.status, 201, result.data.error);
    libraryId = result.data.id;
  });

  it("keeps one student's tasks and notes inaccessible to another", async () => {
    studentB = await createAccount("Second Student");
    cookieB = studentB.cookie;
    let result = await requestJson("/api/tasks", { cookie: cookieB });
    assert.equal(result.data.tasks.length, 0);
    result = await requestJson("/api/library", { cookie: cookieB });
    assert.equal(result.data.items.length, 0);
    result = await requestJson("/api/tasks", { method: "PATCH", cookie: cookieB, body: { id: taskId, completed: false } });
    assert.equal(result.response.status, 404);
    result = await requestJson(`/api/library?id=${encodeURIComponent(libraryId)}`, { method: "DELETE", cookie: cookieB });
    assert.equal(result.data.ok, false);
    result = await requestJson("/api/library", { cookie: cookieA });
    assert.equal(result.data.items.length, 1);
  });

  it("routes image and PDF study requests through the selected provider", async () => {
    const options = await requestJson("/api/ai", { cookie: cookieA });
    assert.equal(options.response.status, 200);
    assert.deepEqual(options.data.providers.map((provider) => provider.id), ["openrouter"]);
    assert.equal(JSON.stringify(options.data).includes("test-provider-key"), false, "provider keys never reach the browser");
    for (const [feature, name, type, bytes] of [
      ["questions", "worksheet.png", "image/png", Buffer.from([137, 80, 78, 71, 13, 10, 26, 10])],
      ["summarize", "chapter.pdf", "application/pdf", Buffer.from("%PDF-1.4\n")],
    ]) {
      const form = new FormData();
      form.set("feature", feature);
      form.set("provider", "openrouter");
      form.set("prompt", feature === "questions" ? "Generate questions from this material." : "Summarize this chapter.");
      form.set("file", new Blob([bytes], { type }), name);
      const response = await fetch(`${baseUrl}/api/ai`, { method: "POST", headers: { cookie: cookieA }, body: form });
      const data = await response.json();
      assert.equal(response.status, 200, data.error);
      assert.equal(data.answer, "Test provider contract response.");
      assert.equal(data.provider, "openrouter");
      assert.ok(data.remaining >= 0);
    }
    assert.equal(aiRequests.length, 2);
    assert.ok(aiRequests[0].input[0].content.some((part) => part.type === "input_image"));
    assert.ok(aiRequests[1].input[0].content.some((part) => part.type === "input_file"));
    assert.equal(aiRequests[1].plugins[0].pdf.engine, "cloudflare-ai");
    const database = new DatabaseSync(databasePath);
    const usage = database.prepare("SELECT provider,input_tokens,output_tokens,status FROM ai_usage WHERE user_id=? ORDER BY created_at").all(studentA.id);
    database.close();
    assert.equal(usage.length, 2);
    assert.equal(usage[0].provider, "openrouter");
    assert.equal(usage[0].input_tokens, 40);
    assert.equal(usage[0].status, "complete");
  });

  it("enforces admin-only account limits, monthly allowance, and continues non-AI features", async () => {
    adminAccount = await createAccount("OS Admin", "admin@example.invalid");
    adminCookie = adminAccount.cookie;
    let result = await requestJson("/api/admin/limits", { cookie: cookieA });
    assert.equal(result.response.status, 403);
    result = await requestJson("/api/admin/limits", { cookie: adminCookie });
    assert.equal(result.response.status, 200);
    assert.ok(result.data.users.some((account) => account.id === studentA.id));
    result = await requestJson("/api/admin/limits", { method: "PUT", cookie: adminCookie, body: { userId: studentA.id, dailyLimit: 10, monthlyLimit: 2 } });
    assert.equal(result.response.status, 200, result.data.error);

    const makeForm = () => {
      const form = new FormData();
      form.set("feature", "explain"); form.set("provider", "openrouter"); form.set("prompt", "Explain this page.");
      form.set("file", new Blob([Buffer.from([137, 80, 78, 71, 13, 10, 26, 10])], { type: "image/png" }), "page.png");
      return form;
    };
    let capped = await fetch(`${baseUrl}/api/ai`, { method: "POST", headers: { cookie: cookieA }, body: makeForm() });
    let cappedData = await capped.json();
    assert.equal(capped.status, 429);
    assert.match(cappedData.error, /this month’s AI limit/);
    result = await requestJson("/api/admin/limits", { method: "PUT", cookie: adminCookie, body: { userId: studentA.id, dailyLimit: 2, monthlyLimit: 10 } });
    assert.equal(result.response.status, 200, result.data.error);
    capped = await fetch(`${baseUrl}/api/ai`, { method: "POST", headers: { cookie: cookieA }, body: makeForm() });
    cappedData = await capped.json();
    assert.equal(capped.status, 429);
    assert.match(cappedData.error, /today’s AI limit/);

    result = await requestJson("/api/admin/limits", { method: "PUT", cookie: adminCookie, body: { userId: studentB.user.id, dailyLimit: 0, monthlyLimit: 2 } });
    assert.equal(result.response.status, 200, result.data.error);
    const blockedForm = new FormData();
    blockedForm.set("feature", "tutor"); blockedForm.set("provider", "openrouter"); blockedForm.set("prompt", "Help me study.");
    const blocked = await fetch(`${baseUrl}/api/ai`, { method: "POST", headers: { cookie: cookieB }, body: blockedForm });
    assert.equal(blocked.status, 429);
    result = await requestJson("/api/tasks", { cookie: cookieB });
    assert.equal(result.response.status, 200, "non-AI features remain available when AI quota is zero");
  });

  it("validates upload signatures and rejects an unconfigured provider", async () => {
    const invalidForm = new FormData();
    invalidForm.set("feature", "questions"); invalidForm.set("provider", "openrouter"); invalidForm.set("prompt", "Generate questions.");
    invalidForm.set("file", new Blob(["not an image"], { type: "image/png" }), "bad.png");
    let response = await fetch(`${baseUrl}/api/ai`, { method: "POST", headers: { cookie: cookieB }, body: invalidForm });
    assert.equal(response.status, 415);

    const unconfigured = new FormData();
    unconfigured.set("feature", "tutor"); unconfigured.set("provider", "gemini"); unconfigured.set("prompt", "Explain this idea.");
    response = await fetch(`${baseUrl}/api/ai`, { method: "POST", headers: { cookie: cookieA }, body: unconfigured });
    assert.equal(response.status, 503);
  });

  it("deletes a student's account and associated session", async () => {
    const result = await requestJson("/api/export", { method: "DELETE", cookie: cookieA });
    assert.equal(result.response.status, 200);
    const session = await requestJson("/api/auth", { cookie: cookieA });
    assert.equal(session.data.user, null);
  });
});

