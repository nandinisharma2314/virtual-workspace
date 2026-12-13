// Browser checks with real Chrome against the production builds: two people chatting and
// calling, phone screens, time zones, the API going down, and revoked sessions.
import fs from "node:fs";
import { createHmac } from "node:crypto";
import os from "node:os";
import path from "node:path";
import { chromium, firefox, webkit } from "playwright-core";
import {
  api, check, config, connect, describe, join, PASSWORD, register, roleIdOf, run, scenario, section, sleep, tokenFromLink, waitForLink,
} from "./lib.mjs";

const PHONE = { width: 390, height: 844 };
const SCREENSHOTS = path.join(config.resultsDir, "screens");
const general = (u) => `c-general-ws-${u.workspaceId}`;
const dmId = (a, b) => `dm-${Math.min(a.id, b.id)}-${Math.max(a.id, b.id)}`;

let browser;
let mediaPermissions;
const contexts = [];

/** A separate browser profile; signed in as `user` when given. */
async function profile(user, options = {}) {
  const context = await browser.newContext({ viewport: { width: 1440, height: 900 }, permissions: mediaPermissions, ...options });
  contexts.push(context);
  if (user) await signIn(context, user);
  return context;
}

async function signIn(context, user) {
  const url = config.appUrl;
  await context.addCookies([
    { name: "token", value: user.token, url },
    ...(user.workspaceId ? [{ name: "active_workspace_id", value: String(user.workspaceId), url }] : []),
  ]);
  await context.addInitScript(
    ([token, ws]) => {
      localStorage.setItem("token", token);
      if (ws) localStorage.setItem("active_workspace_id", String(ws));
    },
    [user.token, user.workspaceId],
  );
}

async function open(context, pathname, origin = config.appUrl) {
  const page = await context.newPage();
  page.errors = [];
  page.on("pageerror", (err) => page.errors.push(err.message));
  await page.goto(origin + pathname, { waitUntil: "domcontentloaded" });
  return page;
}

const visible = (page, text, ms = 8000) =>
  page
    .getByText(text)
    .first()
    .waitFor({ state: "visible", timeout: ms })
    .then(() => true)
    .catch(() => false);

const gone = (locator, ms = 8000) =>
  locator
    .first()
    .waitFor({ state: "hidden", timeout: ms })
    .then(() => true)
    .catch(() => false);

async function scanProjectAccessibility(page, label) {
  if (!(await page.evaluate(() => Boolean(window.axe)))) {
    await page.addScriptTag({ path: path.resolve("frontend/node_modules/axe-core/axe.min.js") });
  }
  const violations = await page.evaluate(async () => {
    const root = document.querySelector("[data-project-detail-view]");
    if (!root || !window.axe) return [{ id: "scan-root-missing", impact: "critical", targets: [] }];
    const results = await window.axe.run(root, {
      runOnly: { type: "tag", values: ["wcag2a", "wcag2aa", "wcag21a", "wcag21aa", "wcag22aa"] },
    });
    return results.violations.map((violation) => ({
      id: violation.id,
      impact: violation.impact,
      help: violation.help,
      targets: violation.nodes.map((node) => ({ target: node.target, html: node.html, summary: node.failureSummary })),
    }));
  });
  if (violations.length > 0) console.log(`${label} accessibility details: ${JSON.stringify(violations)}`);
  check(`${label} has no automated WCAG 2.2 A/AA violations`, violations.length === 0, JSON.stringify(violations));
}

/**
 * Controls and headings cut off at the side of the screen. The app clips overflow at the root,
 * so the page itself never scrolls sideways; what matters is what can't be reached. Anything
 * inside a container that scrolls sideways can still be reached.
 */
const cutOffElements = (page) =>
  page.evaluate(() => {
    const scrollsSideways = (el) => {
      for (let node = el.parentElement; node; node = node.parentElement) {
        const overflow = getComputedStyle(node).overflowX;
        if ((overflow === "auto" || overflow === "scroll") && node.scrollWidth > node.clientWidth) return true;
      }
      return false;
    };
    const out = [];
    for (const el of document.querySelectorAll("button, a, input, select, textarea, h1, h2, h3")) {
      const box = el.getBoundingClientRect();
      const style = getComputedStyle(el);
      if (box.width === 0 || box.height === 0 || style.visibility === "hidden" || style.opacity === "0") continue;
      if (box.right <= 0 || box.left >= window.innerWidth + 400) continue; // closed drawers
      if (box.right > window.innerWidth + 1 && !scrollsSideways(el)) {
        out.push(`${el.tagName.toLowerCase()} "${(el.innerText || el.getAttribute("aria-label") || el.getAttribute("placeholder") || "").trim().slice(0, 30)}" ends at ${Math.round(box.right)}px`);
      }
    }
    return out;
  });

async function signUpAndVerify() {
  section("Browser: signing up and signing in");
  await scenario("sign-up page", async () => {
    const context = await profile();
    const page = await open(context, "/register");
    check("sign-up page has no invented numbers", !(await visible(page, /94\.2|1,420 runs|thousands of teams/i, 1500)));
    const email = `qa_ui_signup_${run}@qa.test`;
    await page.getByPlaceholder("Alex Morgan").fill("   ");
    await page.getByPlaceholder("alex@company.com").fill(email);
    const passwords = page.locator('input[placeholder="••••••••••••"]');
    await passwords.nth(0).fill(PASSWORD);
    await passwords.nth(1).fill(PASSWORD);
    await page.getByRole("checkbox").first().check();
    await page.locator('button[type="submit"]').click();
    check("blank name is refused in the form", page.url().includes("/register") && !(await page.waitForURL(`${config.appUrl}/`, { timeout: 1500 }).then(() => true).catch(() => false)));

    await page.getByPlaceholder("Alex Morgan").fill("Riley Tester");
    await page.locator('button[type="submit"]').click();
    await page.waitForURL(`${config.appUrl}/`, { timeout: 15_000 });
    check("sign-up lands on the dashboard", await visible(page, /Riley!/));
    check("asks to verify the address", await visible(page, /Please verify/));

    const link = await waitForLink(email, "/verify-email");
    const verify = await context.newPage();
    await verify.goto(`${config.appUrl}/verify-email?token=${encodeURIComponent(tokenFromLink(link))}`);
    check("the emailed link confirms the address", await visible(verify, "All set"));
    await page.reload();
    await page.waitForLoadState("domcontentloaded");
    await visible(page, /Riley!/);
    check("the reminder goes away", !(await visible(page, /Please verify/, 2000)));
    const bad = await context.newPage();
    await bad.goto(`${config.appUrl}/verify-email?token=nope`);
    check("a bad link says so", await visible(bad, /couldn't confirm/));
    await context.close();
  });

  await scenario("sign-in page", async () => {
    const u = await register("uilogin");
    const context = await profile();
    const page = await open(context, "/login");
    await page.getByPlaceholder("you@company.com").fill(u.email);
    await page.getByPlaceholder("••••••••").fill("wrong-password");
    await page.locator('button[type="submit"]').click();
    check("wrong password shows a message", await visible(page, /Invalid email or password/));
    await page.getByPlaceholder("••••••••").fill(PASSWORD);
    await page.locator('button[type="submit"]').click();
    await page.waitForURL(`${config.appUrl}/`, { timeout: 15_000 });
    check("signs in", true);
    const returnContext = await profile();
    const returnPage = await open(returnContext, "/login?next=%2Ffiles");
    await returnPage.getByPlaceholder("you@company.com").fill(u.email);
    await returnPage.getByPlaceholder("••••••••").fill(PASSWORD);
    await returnPage.locator('button[type="submit"]').click();
    await returnPage.waitForURL(`${config.appUrl}/files`, { timeout: 15_000 });
    check("sign-in restores a same-site destination", true);
    await returnContext.close();
    await context.close();
  });

  await scenario("server-side logout", async () => {
    const user = await register("uilogout");
    const context = await profile();
    const page = await open(context, "/login");
    await page.getByPlaceholder("you@company.com").fill(user.email);
    await page.getByPlaceholder("••••••••").fill(PASSWORD);
    await page.locator('button[type="submit"]').click();
    await page.waitForURL(`${config.appUrl}/`, { timeout: 15_000 });
    await page.reload();
    await page.getByRole("button", { name: "Your profile" }).waitFor();
    check("session restores after refreshing the dashboard", page.url() === `${config.appUrl}/`);
    const tab = await open(context, "/boards");
    await tab.getByRole("button", { name: "Your profile" }).waitFor();
    // Keep a protected page in this tab's history before replacing the current entry on logout.
    await page.goto(`${config.appUrl}/boards`);
    await page.getByRole("button", { name: "Your profile" }).waitFor();
    const browserToken = (await context.cookies(config.appUrl)).find(({ name }) => name === "token")?.value;
    if (!browserToken) throw new Error("Sign-in did not set the session cookie");
    let fail = true;
    await page.route("**/auth/logout", (route) => {
      if (!fail || route.request().method() !== "POST") return route.continue();
      fail = false;
      return route.fulfill({ status: 503, headers: { "Access-Control-Allow-Origin": config.appUrl } });
    });
    const logout = async () => {
      await page.getByRole("button", { name: "Your profile" }).click();
      await page.getByRole("button", { name: "Log out" }).click();
    };
    await logout();
    check("logout failure offers retry without claiming success", await visible(page, /Could not sign out/) &&
      (await api("GET", "/auth/me", { as: { ...user, token: decodeURIComponent(browserToken) } })).status === 200);
    await logout();
    await page.waitForURL(`${config.appUrl}/login`, { timeout: 15_000 });
    check("logout clears the browser and revokes its previous bearer",
      !(await context.cookies(config.appUrl)).some(({ name }) => name === "token") &&
      (await api("GET", "/auth/me", { as: { ...user, token: decodeURIComponent(browserToken) } })).status === 401);
    check("logout leaves the other session signed in", (await api("GET", "/auth/me", { as: user })).status === 200);
    await tab.reload();
    await tab.waitForURL(/\/login(?:\?|$)/, { timeout: 15_000 });
    check("another tab is blocked on refresh after logout", tab.url().includes("/login"));
    await page.goBack({ waitUntil: "domcontentloaded" });
    await page.waitForURL(/\/login(?:\?|$)/, { timeout: 15_000 });
    check("browser back after logout shows sign-in", page.url().includes("/login"));
    await context.close();
  });

  await scenario("revoked sessions", async () => {
    const u = await register("uirevoked");
    const context = await profile(u);
    const page = await open(context, "/boards");
    await visible(page, /No boards yet|Create/);
    await sleep(1100);
    await api("PUT", "/auth/password", { as: u, body: { currentPassword: PASSWORD, newPassword: "Changed-pass-456!" } });
    await sleep(1100);
    await page.reload();
    check("a revoked session goes to sign-in", await page.waitForURL(/\/login/, { timeout: 15_000 }).then(() => true).catch(() => false), page.url());
    await context.close();

    const forged = await profile({ token: "aaa.bbb.ccc" });
    const forgedPage = await open(forged, "/boards");
    check("a forged session goes to sign-in", await forgedPage.waitForURL(/\/login/, { timeout: 15_000 }).then(() => true).catch(() => false), forgedPage.url());
    await forged.close();
  });
}

async function activeSessionExpiry({ jwtSecret, databaseUrl }) {
  section("Browser: active session expiry");
  await scenario("signed access token expires on an open page", async () => {
    const user = await register("ui-access-expiry");
    const claims = JSON.parse(Buffer.from(user.token.split(".")[1], "base64url").toString("utf8"));
    const encoded = Buffer.from(JSON.stringify({ ...claims, exp: Math.floor(Date.now() / 1000) + 12 })).toString("base64url");
    const signingInput = `${user.token.split(".")[0]}.${encoded}`;
    const token = `${signingInput}.${createHmac("sha256", jwtSecret).update(signingInput).digest("base64url")}`;
    const context = await browser.newContext();
    contexts.push(context);
    try {
      await context.addCookies([
        { name: "token", value: token, url: config.appUrl },
        { name: "active_workspace_id", value: String(user.workspaceId), url: config.appUrl },
      ]);
      const page = await open(context, "/boards");
      await page.getByRole("button", { name: "Your profile" }).waitFor();
      await page.waitForURL(/\/login(?:\?|$)/, { timeout: 17_000 });
      check("access expiry clears a live page without reload", !(await context.cookies(config.appUrl)).some(({ name }) => name === "token"));
      check("expired bearer cannot refresh", (await api("POST", "/auth/refresh", { as: { ...user, token } })).status === 401);
    } finally {
      await context.close();
    }
  });

  await scenario("durable session expires while its bearer is still current", async () => {
    const user = await register("ui-durable-expiry");
    const { sid } = JSON.parse(Buffer.from(user.token.split(".")[1], "base64url").toString("utf8"));
    if (typeof sid !== "string" || !/^[0-9a-f-]{36}$/.test(sid)) throw new Error("Invalid fixture session");
    const context = await browser.newContext();
    contexts.push(context);
    try {
      await context.addCookies([
        { name: "token", value: user.token, url: config.appUrl },
        { name: "active_workspace_id", value: String(user.workspaceId), url: config.appUrl },
      ]);
      const page = await context.newPage();
      const live = page.waitForEvent("websocket", { predicate: (socket) => socket.url().includes("/socket.io/") });
      await page.goto(config.appUrl + "/boards");
      await page.getByRole("button", { name: "Your profile" }).waitFor();
      await live;
      const { execFileSync } = await import("node:child_process");
      execFileSync("psql", [databaseUrl, "-q", "-v", "ON_ERROR_STOP=1", "-c",
        `UPDATE auth_sessions SET expires_at = clock_timestamp() WHERE id = '${sid}'`],
        { stdio: "ignore" });
      await page.waitForURL(/\/login(?:\?|$)/, { timeout: 15_000 });
      check("durable expiry clears a live page after socket revalidation",
        !(await context.cookies(config.appUrl)).some(({ name }) => name === "token") &&
        (await api("GET", "/auth/me", { as: user })).status === 401 &&
        (await api("POST", "/auth/refresh", { as: user })).status === 401);
    } finally {
      await context.close();
    }
  });
}

async function loginControls() {
  section("Browser: login controls");
  await scenario("login labels, interrupted submission and session-only sign-in", async () => {
    const user = await register("uilogincontrols");
    const context = await profile(undefined, { viewport: { width: 320, height: 640 } });
    try {
      const page = await open(context, "/login?next=/boards");
      await page.waitForLoadState("load");
      const email = page.getByRole("textbox", { name: "Work email" });
      const password = page.getByLabel("Password", { exact: true });
      await email.fill(user.email);
      await password.fill(PASSWORD);
      await page.getByRole("button", { name: "Show password" }).press("Enter");
      check("keyboard password reveal exposes the input and updates its accessible name",
        await password.getAttribute("type") === "text" &&
        await page.getByRole("button", { name: "Hide password" }).isVisible());
      await page.getByRole("button", { name: "Hide password" }).press("Enter");
      check("the sign-in form fits at 320 px and can hide the password again",
        await password.getAttribute("type") === "password" && (await cutOffElements(page)).length === 0);
      const remember = page.getByRole("checkbox", { name: "Remember me" });
      await remember.press("Space");
      check("remember-me can be cleared by keyboard", !(await remember.isChecked()));

      let release;
      const hold = new Promise((resolve) => { release = resolve; });
      let requests = 0;
      page.on("request", (request) => {
        if (request.method() === "POST" && new URL(request.url()).pathname === "/auth/login") requests++;
      });
      await page.route("**/auth/login", async (route) => {
        await hold;
        await route.abort("internetdisconnected");
      }, { times: 1 });
      await password.press("Enter");
      try {
        const signingIn = page.getByRole("button", { name: "Signing in..." });
        await signingIn.waitFor();
        check("the in-flight sign-in locks the submitted values",
          !(await signingIn.isEnabled()) && !(await email.isEditable()) && !(await password.isEditable()));
        await password.press("Enter");
      } finally {
        release();
      }
      await page.getByRole("alert").filter({ hasText: /Network error/ }).waitFor();
      check("an interrupted sign-in announces retry without a duplicate request", requests === 1);
      await password.press("Enter");
      await page.waitForURL(/\/boards$/);
      await page.getByRole("button", { name: "Your profile" }).waitFor();
      const session = (await context.cookies(config.appUrl)).find(({ name }) => name === "token");
      check("session-only sign-in restores the destination and avoids persistent browser credentials",
        session?.expires === -1 && await page.evaluate(() => localStorage.getItem("token") === null));
    } finally {
      await context.close();
    }
  });
  await scenario("login navigation, persistent sign-in and held invitation", async () => {
    const owner = await register("logininviteowner");
    const invitee = await register("logininvitee");
    const ws = owner.workspaceId;
    const invite = await api("POST", `/workspaces/${ws}/invites`, {
      as: owner, body: { email: invitee.email, roleId: await roleIdOf(owner, "Normal Employee") },
    });
    if (invite.status !== 201) throw new Error("Could not issue the invitation fixture");
    const token = invite.body.token;
    const context = await profile();
    try {
      const page = await open(context, "/login?next=%2Fboards");
      await page.getByRole("link", { name: "nannex", exact: true }).press("Enter");
      await page.waitForURL(config.appUrl + "/login");
      check("the logo sends a signed-out visitor through the home guard", new URL(page.url()).pathname === "/login");
      await page.getByRole("link", { name: /Forgot password/ }).press("Enter");
      await page.waitForURL(/\/forgot-password$/);
      await page.goto(config.appUrl + "/login?next=%2Fboards");
      await page.getByRole("link", { name: /Sign up/ }).press("Enter");
      await page.waitForURL(/\/register\?/);
      check("login links reach recovery and registration with the requested destination",
        new URL(page.url()).searchParams.get("next") === "/boards");

      await page.goto(config.appUrl + `/login?invite=${encodeURIComponent(token)}&next=%2Fboards`);
      const email = page.getByRole("textbox", { name: "Work email" });
      const password = page.getByLabel("Password", { exact: true });
      const signIn = page.getByRole("button", { name: "Sign In", exact: true });
      await email.fill(invitee.email);
      await password.fill(PASSWORD);

      await page.route("**/auth/login", (route) => route.fulfill({
        status: 429, json: { message: "Too many attempts. Please wait a minute and try again." },
        headers: { "Access-Control-Allow-Origin": config.appUrl },
      }), { times: 1 });
      await signIn.press("Enter");
      await page.getByRole("alert").filter({ hasText: /Too many attempts/ }).waitFor();
      check("rate-limit feedback stays on login and keeps the address for retry", await email.inputValue() === invitee.email);

      await page.route("**/auth/login", () => undefined, { times: 1 });
      await signIn.press("Enter");
      await page.getByRole("status", { name: "Sign-in progress" }).filter({ hasText: /Signing in/ }).waitFor();
      await page.getByRole("alert").filter({ hasText: /Sign-in timed out/ }).waitFor({ timeout: 24_000 });
      check("a stalled sign-in times out and unlocks the form",
        await signIn.isEnabled() && await password.inputValue() === PASSWORD);

      let release;
      const hold = new Promise((resolve) => { release = resolve; });
      let loginRequests = 0;
      page.on("request", (req) => {
        if (req.method() === "POST" && new URL(req.url()).pathname === "/auth/login") loginRequests++;
      });
      const seen = page.waitForRequest((req) => new URL(req.url()).pathname === "/workspaces/invites/accept" && req.method() === "POST");
      await page.route("**/workspaces/invites/accept", async (route) => {
        await hold;
        await route.continue();
      }, { times: 1 });
      await signIn.press("Enter");
      try {
        await seen;
        const busy = page.getByRole("button", { name: "Signing in..." });
        check("the sign-in form stays locked until invitation acceptance settles",
          !(await busy.isEnabled()) && !(await password.isEditable()) &&
          !(await page.getByRole("checkbox", { name: "Remember me" }).isEnabled()));
        await password.press("Enter");
        check("a held invitation prevents duplicate sign-in and defers browser session publication",
          loginRequests === 1 && !(await context.cookies(config.appUrl)).some((cookie) => cookie.name === "token"));
      } finally {
        release();
      }
      await page.waitForURL(/\/boards$/);
      await page.getByRole("button", { name: "Your profile" }).waitFor();
      const memberships = await api("GET", "/workspaces", { as: invitee });
      const cookies = await context.cookies(config.appUrl);
      check("the accepted invitation persists membership and selects the invited workspace",
        Array.isArray(memberships.body) && memberships.body.some(({ id }) => id === ws) &&
        cookies.some(({ name, value }) => name === "active_workspace_id" && value === String(ws)));
      const reopened = await open(context, "/boards");
      await reopened.getByRole("button", { name: "Your profile" }).waitFor();
      check("remembered login persists across pages",
        cookies.some(({ name, expires }) => name === "token" && expires > Date.now() / 1000) &&
        await reopened.evaluate(() => Boolean(localStorage.getItem("token"))));
    } finally {
      await context.close();
    }
  });

  await scenario("an interrupted invitation returns a signed-in user to the invitation", async () => {
    const owner = await register("logininvitefallbackowner");
    const invitee = await register("logininvitefallbackmember");
    const ws = owner.workspaceId;
    const invite = await api("POST", `/workspaces/${ws}/invites`, {
      as: owner, body: { email: invitee.email, roleId: await roleIdOf(owner, "Normal Employee") },
    });
    if (invite.status !== 201) throw new Error("Could not issue the fallback fixture");
    const context = await profile();
    try {
      const page = await open(context, `/login?invite=${encodeURIComponent(invite.body.token)}`);
      await page.getByRole("textbox", { name: "Work email" }).fill(invitee.email);
      await page.getByLabel("Password", { exact: true }).fill(PASSWORD);
      await page.route("**/workspaces/invites/accept", (route) => route.abort("internetdisconnected"), { times: 1 });
      await page.getByRole("button", { name: "Sign In", exact: true }).press("Enter");
      await page.waitForURL(/\/invite\//);
      check("an interrupted automatic invitation reaches the signed-in retry control",
        await page.getByRole("button", { name: /Accept/ }).waitFor().then(() => true));
    } finally {
      await context.close();
    }
  });

}

async function registrationControls() {
  section("Browser: registration controls");
  await scenario("the registration form waits for the invitation and submits once", async () => {
    const owner = await register("registrationowner");
    const ws = owner.workspaceId;
    const invitedEmail = `registration_${run}@qa.test`;
    const invited = await api("POST", `/workspaces/${ws}/invites`, {
      as: owner, body: { email: invitedEmail, roleId: await roleIdOf(owner, "Normal Employee") },
    });
    if (invited.status !== 201) throw new Error("Could not create the registration invitation");
    const context = await profile(undefined, { viewport: { width: 320, height: 640 } });
    try {
      const page = await context.newPage();
      const invitationUrl = `/register?invite=${encodeURIComponent(invited.body.token)}`;
      let releaseSummary;
      const summary = new Promise((resolve) => { releaseSummary = resolve; });
      await page.route("**/summary", async (route) => {
        await summary;
        await route.continue();
      }, { times: 1 });
      await page.goto(config.appUrl + invitationUrl, { waitUntil: "domcontentloaded" });
      const send = page.getByRole("button", { name: "Create account" });
      const email = page.getByRole("textbox", { name: "Work Email" });
      const name = page.getByRole("textbox", { name: "Full Name" });
      try {
        await page.getByRole("status", { name: "Registration progress" }).filter({ hasText: /Checking invitation/ }).waitFor();
        check("the pending invitation locks the form submission and address",
          !(await send.isEnabled()) && !(await email.isEditable()));
      } finally {
        releaseSummary();
      }

      await page.getByText(/invited you to join/i).first().waitFor();
      check("the resolved invitation supplies its exact email",
        await email.inputValue() === invitedEmail && !(await email.isEditable()));
      const password = page.getByLabel("Password", { exact: true });
      const confirm = page.getByLabel("Confirm Password", { exact: true });
      await password.fill("😀".repeat(19));
      await confirm.fill("😀".repeat(19));
      await name.fill("  ");
      await send.press("Enter");
      await page.getByRole("alert").filter({ hasText: /72 bytes/ }).waitFor();
      check("inline errors identify the byte limit, blank name and missing terms",
        await name.getAttribute("aria-invalid") === "true" &&
        await page.getByRole("alert").filter({ hasText: /must agree/ }).isVisible());

      await page.getByRole("button", { name: "Show password", exact: true }).press("Enter");
      await page.getByRole("button", { name: "Show confirmation password", exact: true }).press("Enter");
      check("both reveal controls are keyboard operable",
        await password.getAttribute("type") === "text" && await confirm.getAttribute("type") === "text");
      await page.getByRole("button", { name: "Hide password", exact: true }).press("Enter");
      await page.getByRole("button", { name: "Hide confirmation password", exact: true }).press("Enter");
      await name.fill("Invited Registration");
      await password.fill(PASSWORD);
      await confirm.fill(PASSWORD);
      await page.getByRole("checkbox").press("Space");
      check("the registration form fits at 320 px and terms can be selected by keyboard",
        await page.getByRole("checkbox").isChecked() && (await cutOffElements(page)).length === 0);

      let release;
      const held = new Promise((resolve) => { release = resolve; });
      let attempts = 0;
      page.on("request", (request) => {
        if (request.method() === "POST" && new URL(request.url()).pathname === "/auth/register") attempts++;
      });
      await page.route("**/auth/register", async (route) => {
        await held;
        await route.abort("internetdisconnected");
      }, { times: 1 });
      await send.press("Enter");
      try {
        await page.getByRole("status", { name: "Registration progress" }).filter({ hasText: /Creating account/ }).waitFor();
        await confirm.press("Enter");
        check("a pending registration locks the account values and rejects duplicate submission",
          !(await name.isEditable()) && !(await password.isEditable()) && attempts === 1);
      } finally {
        release();
      }
      await page.getByRole("alert").filter({ hasText: /Unable to connect/ }).waitFor();
      check("an interrupted registration preserves the form for retry",
        await name.inputValue() === "Invited Registration" && await send.isEnabled());
      await send.press("Enter");
      await page.waitForURL(config.appUrl + "/");
      await page.getByRole("button", { name: "Your profile" }).waitFor();
      const members = await api("GET", `/workspaces/${ws}/members`, { as: owner });
      check("the account joins the invited workspace once and selects it",
        Array.isArray(members.body) && members.body.filter((member) => member.email === invitedEmail).length === 1 &&
        (await context.cookies(config.appUrl)).some(({ name, value }) => name === "active_workspace_id" && value === String(ws)));

      const signedOut = await profile();
      const navigation = await open(signedOut, "/register?next=%2Fboards");
      await navigation.getByRole("link", { name: "Sign in", exact: true }).press("Enter");
      await navigation.waitForURL(/\/login\?/);
      check("registration sign-in link preserves the requested destination",
        new URL(navigation.url()).searchParams.get("next") === "/boards");
      await navigation.goto(config.appUrl + "/register");
      await navigation.getByRole("link", { name: "nannex", exact: true }).press("Enter");
      await navigation.waitForURL(config.appUrl + "/login");
      check("the registration logo returns a signed-out user through the home guard", true);
    } finally {
      await context.close();
    }
  });
  await scenario("ordinary registration validates email and recovers from a duplicate account", async () => {
    const existing = await register("existingregistration");
    const emailAddress = `ordinary_registration_${run}@qa.test`;
    const context = await profile();
    try {
      const page = await open(context, "/register");
      await page.waitForLoadState("load");
      const name = page.getByRole("textbox", { name: "Full Name" });
      const email = page.getByRole("textbox", { name: "Work Email" });
      const password = page.getByLabel("Password", { exact: true });
      const confirm = page.getByLabel("Confirm Password", { exact: true });
      const send = page.getByRole("button", { name: "Create account" });
      await name.fill("Ordinary Registration");
      await email.fill("invalid-address");
      await password.fill(PASSWORD);
      await confirm.fill("Mismatch-Password-123!");
      await page.getByRole("checkbox").press("Space");
      await send.press("Enter");
      check("invalid email and confirmation errors are associated with their fields",
        await email.getAttribute("aria-invalid") === "true" &&
        await confirm.getAttribute("aria-invalid") === "true" &&
        await page.getByRole("alert").filter({ hasText: /Passwords do not match/ }).isVisible());
      await email.fill(existing.email);
      await confirm.fill(PASSWORD);
      await send.press("Enter");
      await page.getByRole("alert").filter({ hasText: /Email already registered/ }).waitFor();
      check("a duplicate address keeps the registration form available",
        await name.inputValue() === "Ordinary Registration" && await send.isEnabled());
      await email.fill(emailAddress);
      await send.press("Enter");
      await page.waitForURL(config.appUrl + "/");
      await page.getByText(/Please verify/).first().waitFor();
      check("ordinary registration signs in and sends the verification link",
        Boolean(await waitForLink(emailAddress, "/verify-email")));
    } finally {
      await context.close();
    }
  });

}

async function settingsPassword() {
  section("Browser: settings password change");
  await scenario("keyboard password validation, retry and session revocation", async () => {
    const user = await register("settingspassword");
    const context = await profile(undefined, { viewport: { width: 320, height: 640 } });
    await context.addCookies([
      { name: "token", value: user.token, url: config.appUrl },
      { name: "active_workspace_id", value: String(user.workspaceId), url: config.appUrl },
    ]);
    try {
      const page = await open(context, "/settings?tab=security");
      const previous = page.getByLabel("Current Password", { exact: true });
      const next = page.getByLabel("New Password", { exact: true });
      const confirmation = page.getByLabel("Confirm New Password", { exact: true });
      const submit = page.getByRole("button", { name: "Update Password" });
      await previous.focus();
      check("password controls fit the narrow view and indicate keyboard focus",
        (await cutOffElements(page)).length === 0 &&
        await previous.evaluate((element) => element.matches(":focus-visible") && getComputedStyle(element).boxShadow !== "none"));
      await confirmation.press("Enter");
      await page.getByRole("alert").filter({ hasText: /Enter your current password/ }).waitFor();
      await previous.fill(PASSWORD);
      await next.fill("short");
      await confirmation.fill("mismatch");
      await confirmation.press("Enter");
      await page.getByRole("alert").filter({ hasText: /passwords do not match/i }).waitFor();
      await confirmation.fill("short");
      await confirmation.press("Enter");
      await page.getByRole("alert").filter({ hasText: /at least 8 characters/i }).waitFor();
      check("empty, mismatched and short passwords keep the security form ready",
        await submit.isEnabled() && await previous.isEditable());
      await next.fill("😀".repeat(19));
      await confirmation.fill("😀".repeat(19));
      await confirmation.press("Enter");
      await page.getByRole("alert").filter({ hasText: /72 bytes/ }).waitFor();
      check("keyboard submission announces accented and multibyte password limits",
        await submit.isEnabled() && await confirmation.isEditable());
      const newPassword = "😀".repeat(18);
      await next.fill(newPassword);
      await confirmation.fill(newPassword);

      let release;
      const hold = new Promise((resolve) => { release = resolve; });
      let requests = 0;
      page.on("request", (req) => {
        if (req.method() === "PUT" && new URL(req.url()).pathname === "/auth/password") requests++;
      });
      await page.route("**/auth/password", async (route) => {
        await hold;
        await route.abort("internetdisconnected");
      }, { times: 1 });
      await confirmation.press("Enter");
      try {
        await page.locator("#settings-new-password[readonly]").waitFor();
        await page.getByRole("status").filter({ hasText: /Updating password/ }).waitFor();
        await confirmation.press("Enter");
        check("pending password change locks the form and blocks another submission",
          !(await submit.isEnabled()) && requests === 1);
      } finally {
        release();
      }
      await page.getByRole("alert").filter({ hasText: /could not be updated/ }).waitFor();
      check("network failure keeps the submitted values available for retry",
        await submit.isEnabled() && await confirmation.inputValue() === newPassword);
      const secondTab = await open(context, "/settings?tab=security");
      await secondTab.getByLabel("Current Password", { exact: true }).waitFor();
      let committed;
      let deliver;
      const committedResponse = new Promise((resolve) => { committed = resolve; });
      const deliverResponse = new Promise((resolve) => { deliver = resolve; });
      await page.route("**/auth/password", async (route) => {
        try {
          const response = await route.fetch();
          const body = await response.body();
          committed(response.status());
          await deliverResponse;
          await route.fulfill({ status: response.status(), headers: response.headers(), body });
        } catch {
          committed(0);
        }
      }, { times: 1 });
      await confirmation.press("Enter");
      try {
        const result = await Promise.race([committedResponse, page.waitForEvent("close").then(() => 0)]);
        if (result !== 200) throw new Error("Password change did not commit in the fixture");
        const rejected = page.waitForResponse((response) => new URL(response.url()).pathname === "/auth/me" && response.status() === 401);
        await page.evaluate((apiUrl) => { void fetch(`${apiUrl}/auth/me`); }, config.apiUrl);
        await rejected;
        check("the old credential is denied while the initiating browser waits for its new session",
          new URL(page.url()).pathname === "/settings");
        const secondRequest = secondTab.waitForResponse((response) =>
          new URL(response.url()).pathname === "/auth/me" && response.status() === 401);
        await secondTab.evaluate((apiUrl) => { void fetch(`${apiUrl}/auth/me`); }, config.apiUrl);
        await secondRequest;
        await secondTab.evaluate(() => new Promise((resolve) => requestAnimationFrame(resolve)));
        check("another tab cannot clear the shared session before its replacement arrives",
          new URL(secondTab.url()).pathname === "/settings" &&
          await secondTab.evaluate(() => document.cookie.split("; ").some((cookie) => cookie.startsWith("token="))));
        await secondTab.getByLabel("Current Password", { exact: true }).fill(PASSWORD);
        await secondTab.getByLabel("New Password", { exact: true }).fill(newPassword);
        const secondConfirmation = secondTab.getByLabel("Confirm New Password", { exact: true });
        await secondConfirmation.fill(newPassword);
        await secondConfirmation.press("Enter");
        await secondTab.getByRole("alert").filter({ hasText: /already running in another tab/ }).waitFor();
        check("a second tab is told to wait before trying to change the same password",
          await secondConfirmation.isEditable());
      } finally {
        deliver();
      }
      await page.getByRole("button", { name: "Saved", exact: true }).waitFor();
      const old = await api("GET", "/auth/me", { as: user });
      const login = await api("POST", "/auth/login", { body: { email: user.email, password: newPassword }, ip: user.ip });
      check("the accepted password persists and revokes the previous credential",
        old.status === 401 && login.status === 200);
      await page.reload();
      await previous.waitFor();
      await secondTab.reload();
      await secondTab.getByLabel("Current Password", { exact: true }).waitFor();
      const replacement = (await context.cookies(config.appUrl)).find((cookie) => cookie.name === "token");
      check("settings remains accessible with the replacement browser session",
        [page, secondTab].every((tab) => new URL(tab.url()).pathname === "/settings") &&
        Boolean(replacement?.value) && replacement.value !== user.token && replacement.expires === -1);
    } finally {
      await context.close();
    }
  });
}

async function settingsEmail() {
  section("Browser: settings email change");
  await scenario("email change input, retry and confirmation", async () => {
    const user = await register("settingsemail");
    const context = await profile(user, { viewport: { width: 320, height: 640 } });
    try {
      const page = await open(context, "/settings?tab=account");
      const email = page.getByLabel("Sign-in email", { exact: true });
      const password = page.getByLabel("Current password", { exact: true });
      const submit = page.getByRole("button", { name: "Change email", exact: true });
      await email.focus();
      check("email controls fit at 320 px and have visible keyboard focus",
        (await cutOffElements(page)).length === 0 &&
        await email.evaluate((element) => element.matches(":focus-visible") && getComputedStyle(element).boxShadow !== "none"));
      let requests = 0;
      page.on("request", (request) => {
        if (request.method() === "PUT" && new URL(request.url()).pathname === "/auth/email") requests++;
      });
      await email.fill("invalid-email");
      await password.fill(PASSWORD);
      await password.press("Enter");
      check("malformed email is rejected before making a request",
        await email.evaluate((field) => !field.validity.valid) && requests === 0);
      const newEmail = `qa_email_changed_${run}@qa.test`.toLowerCase();
      await email.fill(newEmail);
      await password.fill("different-password");
      await password.press("Enter");
      await page.getByRole("alert").filter({ hasText: /invalid current password/i }).waitFor();
      check("wrong password is announced and keeps the session and form open",
        new URL(page.url()).pathname === "/settings" && await email.inputValue() === newEmail && await submit.isEnabled());
      await password.fill(PASSWORD);

      let abort;
      const stalled = new Promise((resolve) => { abort = resolve; });
      await page.route("**/auth/email", async (route) => {
        await stalled;
        await route.abort("internetdisconnected");
      }, { times: 1 });
      await email.fill(`  ${newEmail.toUpperCase()}  `);
      await password.press("Enter");
      try {
        await page.getByRole("status").filter({ hasText: /Sending confirmation/ }).waitFor();
        await password.press("Enter");
        check("the pending form locks both inputs and suppresses duplicate requests",
          !(await email.isEditable()) && !(await password.isEditable()) && !(await submit.isEnabled()) && requests === 2);
      } finally {
        abort();
      }
      await page.getByRole("alert").filter({ hasText: /could not be changed/ }).waitFor();
      check("interruption leaves the email and password available for retry",
        await submit.isEnabled() && await password.inputValue() === PASSWORD);
      await password.press("Enter");
      const pending = page.getByText(/Waiting for confirmation/);
      await pending.waitFor();
      const before = await api("GET", "/auth/me", { as: user });
      check("the normalized address is pending and the original sign-in address still persists",
        (await pending.innerText()).includes(newEmail) && before.body.email === user.email && before.body.pendingEmail === newEmail);
      const link = await waitForLink(newEmail, "/verify-email");
      if (!link) throw new Error("The local mail fixture did not capture the new address confirmation");
      const verify = await open(context, `/verify-email?token=${encodeURIComponent(tokenFromLink(link))}`);
      await verify.getByText("All set", { exact: true }).waitFor();
      await page.reload();
      await page.getByText(`${newEmail} is verified.`).waitFor();
      const after = await api("GET", "/auth/me", { as: user });
      check("confirmation persists the new address and clears pending status after reload",
        after.body.email === newEmail && after.body.pendingEmail === null && !(await pending.isVisible()));
    } finally {
      await context.close();
    }
  });
}

async function settingsDeletion() {
  section("Browser: settings account deletion");
  await scenario("delete confirmation, ownership protection and interruption", async () => {
    const owner = await register("settingsowner");
    const member = await register("settingsmember");
    await join(owner, member);
    const protectedContext = await profile(owner);
    try {
      const page = await open(protectedContext, "/settings?tab=account");
      const opener = page.getByRole("button", { name: "Delete Account", exact: true });
      const dialog = page.getByRole("alertdialog", { name: "Delete Account", exact: true });
      const cancel = dialog.getByRole("button", { name: "Cancel", exact: true });
      const confirm = dialog.getByRole("button", { name: "Delete Account", exact: true });
      await opener.press("Enter");
      await dialog.waitFor();
      const initial = await cancel.evaluate((element) => element === document.activeElement);
      await page.keyboard.press("Shift+Tab");
      const wrapped = await confirm.evaluate((element) => element === document.activeElement);
      await page.keyboard.press("Tab");
      const wrappedBack = await cancel.evaluate((element) => element === document.activeElement);
      await page.keyboard.press("Escape");
      await dialog.waitFor({ state: "hidden" });
      check("destructive confirmation traps focus, defaults to cancel and restores focus",
        initial && wrapped && wrappedBack && await opener.evaluate((element) => element === document.activeElement));
      await opener.press("Enter");
      await cancel.press("Enter");
      await dialog.waitFor({ state: "hidden" });
      const kept = await api("GET", "/auth/me", { as: owner });
      check("keyboard cancellation keeps the account", kept.status === 200);
      await opener.press("Enter");
      const refused = page.waitForResponse((response) =>
        response.request().method() === "DELETE" && new URL(response.url()).pathname === "/auth/me");
      await confirm.press("Enter");
      await page.getByRole("alert").filter({ hasText: /owns workspaces that still have other members/ }).waitFor();
      const unchanged = await api("GET", "/auth/me", { as: owner });
      check("an owner of a shared workspace is blocked and remains signed in",
        (await refused).status() === 409 && unchanged.status === 200 && new URL(page.url()).pathname === "/settings");
    } finally {
      await protectedContext.close();
    }

    // The member owns a personal workspace and can delete their account.
    const context = await profile();
    await context.addCookies([
      { name: "token", value: member.token, url: config.appUrl },
      { name: "active_workspace_id", value: String(member.workspaceId), url: config.appUrl },
    ]);
    try {
      const page = await open(context, "/settings?tab=account");
      const opener = page.getByRole("button", { name: "Delete Account", exact: true });
      const dialog = page.getByRole("alertdialog", { name: "Delete Account", exact: true });
      const confirm = dialog.getByRole("button", { name: "Delete Account", exact: true });
      await page.route("**/auth/me", async (route) => {
        if (route.request().method() === "DELETE") {
          await route.abort("internetdisconnected");
          return;
        }
        await route.fallback();
      });
      await opener.press("Enter");
      await confirm.press("Enter");
      await page.getByRole("alert").filter({ hasText: /deletion could not be confirmed/ }).waitFor();
      await dialog.waitFor({ state: "hidden" });
      const before = await api("GET", "/auth/me", { as: member });
      check("an interrupted deletion keeps the active session and permits retry", before.status === 200 && await opener.isEnabled());
      await page.unroute("**/auth/me");
      await opener.press("Enter");
      await confirm.press("Enter");
      await page.waitForURL(`${config.appUrl}/login`);
      const after = await api("GET", "/auth/me", { as: member });
      const login = await api("POST", "/auth/login", { body: { email: member.email, password: PASSWORD }, ip: member.ip });
      const cookies = await context.cookies(config.appUrl);
      check("confirmed deletion removes account access and clears the browser session",
        after.status === 401 && login.status === 401 && !cookies.some((cookie) => cookie.name === "token"));
    } finally {
      await context.close();
    }
  });
}

async function settingsPreferences() {
  section("Browser: settings profile, notifications and verification");
  await scenario("profile photo and preferences persist across tabs and reload", async () => {
    const user = await register("settingspreferences");
    const context = await profile(user, { viewport: { width: 390, height: 844 } });
    try {
      const page = await open(context, "/settings");
      const sections = page.getByRole("navigation", { name: "Settings sections" });
      const fullName = page.getByLabel("Full name", { exact: true });
      const bio = page.getByLabel("Bio", { exact: true });
      const save = page.getByRole("button", { name: "Save Changes", exact: true });
      await fullName.fill("   ");
      await save.press("Enter");
      await page.getByRole("alert").filter({ hasText: /name can't be empty/ }).waitFor();
      check("blank profile names are announced without saving",
        (await api("GET", "/auth/me", { as: user })).body.name === user.name);
      await fullName.fill("   QA profile Á   ");
      await bio.fill("  Profile description ✨  ");
      const picker = page.getByRole("button", { name: "Change avatar" });
      let chooser = page.waitForEvent("filechooser");
      await picker.press("Enter");
      await (await chooser).setFiles({ name: "avatar.txt", mimeType: "text/plain", buffer: Buffer.from("text") });
      await page.getByRole("status").filter({ hasText: /choose a PNG/ }).waitFor();
      check("non-image files are rejected before updating the profile", !(await page.getByRole("button", { name: "Remove", exact: true }).isVisible()));
      const data = await page.evaluate(() => {
        const canvas = document.createElement("canvas");
        canvas.width = 2;
        canvas.height = 2;
        const paint = canvas.getContext("2d");
        paint.fillStyle = "#123456";
        paint.fillRect(0, 0, 2, 2);
        return canvas.toDataURL().split(",")[1];
      });
      chooser = page.waitForEvent("filechooser");
      await picker.press("Enter");
      await (await chooser).setFiles({ name: "avatar.png", mimeType: "image/png", buffer: Buffer.from(data, "base64") });
      const remove = page.getByRole("button", { name: "Remove", exact: true });
      await remove.waitFor();
      await page.route("**/auth/me", (route) => route.request().method() === "PUT"
        ? route.abort("internetdisconnected")
        : route.fallback(), { times: 1 });
      await save.press("Enter");
      await page.getByRole("alert").filter({ hasText: /changes could not be saved/ }).waitFor();
      check("interrupted profile save preserves unsaved fields and the avatar preview",
        await fullName.inputValue() === "   QA profile Á   " && await remove.isVisible() && await save.isEnabled());
      await save.press("Enter");
      await page.getByRole("button", { name: "Saved", exact: true }).waitFor();
      const profileSaved = await api("GET", "/auth/me", { as: user });
      check("profile changes and a real resized avatar persist",
        profileSaved.body.name === "QA profile Á" && profileSaved.body.bio === "Profile description ✨" && Boolean(profileSaved.body.avatar));
      await page.reload();
      await remove.press("Enter");
      await save.press("Enter");
      await page.getByRole("button", { name: "Saved", exact: true }).waitFor();
      check("the Remove control clears the stored avatar", !(await api("GET", "/auth/me", { as: user })).body.avatar);
      await page.getByRole("button", { name: "Change", exact: true }).press("Enter");
      await page.getByRole("heading", { name: "Account", exact: true }).waitFor();
      check("the profile email shortcut opens the Account section",
        await sections.getByRole("button", { name: "Account" }).getAttribute("aria-current") === "page");
      const previous = await waitForLink(user.email, "/verify-email");
      const resend = page.getByRole("button", { name: "Resend verification email" });
      let releaseResend;
      const interruptedResend = new Promise((resolve) => { releaseResend = resolve; });
      await page.route("**/auth/resend-verification", async (route) => {
        await interruptedResend;
        await route.abort("internetdisconnected");
      }, { times: 1 });
      await resend.press("Enter");
      try {
        await page.getByRole("status").filter({ hasText: /Sending verification email/ }).waitFor();
        check("the pending resend is announced and its button is disabled",
          !(await page.getByRole("button", { name: "Sending verification email…" }).isEnabled()));
      } finally {
        releaseResend();
      }
      await page.getByRole("alert").filter({ hasText: /verification email could not be sent/i }).waitFor();
      await resend.press("Enter");
      await page.getByRole("status").filter({ hasText: /sent a new verification link/i }).waitFor();
      check("resend issues a fresh verification message",
        Boolean(previous && await waitForLink(user.email, "/verify-email", 5000, previous)));
      await api("POST", "/auth/resend-verification", { as: user });
      await api("POST", "/auth/resend-verification", { as: user });
      const limited = page.waitForResponse((response) =>
        new URL(response.url()).pathname === "/auth/resend-verification" && response.status() === 429);
      await resend.press("Enter");
      await limited;
      await page.getByRole("alert").filter({ hasText: /too many attempts/i }).waitFor();
      check("the actual resend limit is announced and the user can navigate away",
        await sections.getByRole("button", { name: "Notifications" }).isEnabled());
      await sections.getByRole("button", { name: "Notifications" }).press("Enter");
      const desktop = page.getByRole("switch", { name: "Desktop alerts" });
      const badge = page.getByRole("switch", { name: "Unread badge" });
      const desiredDesktop = (await desktop.getAttribute("aria-checked")) !== "true";
      const desiredBadge = (await badge.getAttribute("aria-checked")) !== "true";
      await desktop.press("Space");
      await badge.press("Space");
      await page.route("**/auth/me", (route) => route.request().method() === "PUT"
        ? route.abort("internetdisconnected")
        : route.fallback(), { times: 1 });
      await save.press("Enter");
      await page.getByRole("alert").filter({ hasText: /changes could not be saved/ }).waitFor();
      check("interrupted preference save preserves the intended switch values",
        (await desktop.getAttribute("aria-checked")) === String(desiredDesktop) &&
        (await badge.getAttribute("aria-checked")) === String(desiredBadge) && await save.isEnabled());
      await save.press("Enter");
      await page.getByRole("button", { name: "Saved", exact: true }).waitFor();
      await page.reload();
      await desktop.waitFor();
      const preferences = await api("GET", "/auth/me", { as: user });
      check("keyboard toggles save desktop and badge preferences through reload",
        preferences.body.pushNotifications === desiredDesktop && preferences.body.inAppNotifications === desiredBadge &&
        (await desktop.getAttribute("aria-checked")) === String(desiredDesktop) &&
        (await badge.getAttribute("aria-checked")) === String(desiredBadge));
      await sections.getByRole("button", { name: "My Profile" }).press("Enter");
      await fullName.waitFor();
      check("the profile tab shows the persisted name and description",
        await fullName.inputValue() === "QA profile Á" && await bio.inputValue() === "Profile description ✨");
    } finally {
      await context.close();
    }
  });
}

async function accountNotices() {
  section("Browser: shared account notices");
  await scenario("reminder retry and account-scoped dismissal in a reused tab", async () => {
    const first = await register("noticefirst");
    const second = await register("noticesecond");
    const context = await profile();
    await context.addCookies([
      { name: "token", value: first.token, url: config.appUrl },
      { name: "active_workspace_id", value: String(first.workspaceId), url: config.appUrl },
    ]);
    try {
      const page = await open(context, "/");
      const reminder = page.getByRole("region", { name: "Email verification reminder" });
      const resend = reminder.getByRole("button", { name: "Resend email" });
      const original = await waitForLink(first.email, "/verify-email");
      let release;
      const held = new Promise((resolve) => { release = resolve; });
      await page.route("**/auth/resend-verification", async (route) => {
        await held;
        await route.abort("internetdisconnected");
      }, { times: 1 });
      await resend.press("Enter");
      try {
        await reminder.getByRole("status").filter({ hasText: /Sending verification/ }).waitFor();
        check("the reminder announces resend and disables repeated submission",
          !(await reminder.getByRole("button", { name: "Sending email…" }).isEnabled()));
      } finally {
        release();
      }
      await page.getByRole("alert").filter({ hasText: /email could not be sent/ }).waitFor();
      await resend.press("Enter");
      await page.getByRole("status").filter({ hasText: /sent a new verification link/i }).waitFor();
      check("the reminder can resend after interruption",
        Boolean(original && await waitForLink(first.email, "/verify-email", 5000, original)));
      await reminder.getByRole("button", { name: "Dismiss", exact: true }).press("Enter");
      await reminder.waitFor({ state: "hidden" });
      await page.reload();
      check("dismissal survives reload for the same account", !(await reminder.isVisible()));
      const profileButton = page.getByRole("button", { name: "Your profile" });
      await profileButton.press("Enter");
      await page.keyboard.press("Tab");
      const reached = await page.getByRole("button", { name: "My Profile", exact: true })
        .evaluate((button) => button === document.activeElement);
      await page.keyboard.press("Escape");
      check("keyboard focus enters the profile disclosure and Escape returns to its trigger",
        reached && await profileButton.getAttribute("aria-expanded") === "false" &&
        await profileButton.evaluate((button) => button === document.activeElement));
      await profileButton.press("Enter");
      await page.getByRole("button", { name: "My Profile", exact: true }).press("Enter");
      await page.waitForURL(`${config.appUrl}/settings?tab=profile`);
      await page.getByRole("heading", { name: "Profile Information" }).waitFor();
      await profileButton.press("Enter");
      await page.getByRole("button", { name: "Account Settings", exact: true }).press("Enter");
      await page.waitForURL(`${config.appUrl}/settings`);
      check("profile shortcuts open the intended settings destinations",
        await page.getByRole("heading", { name: "Profile Information" }).isVisible());
      await profileButton.press("Enter");
      await page.getByRole("button", { name: "Log out" }).click();
      await page.waitForURL(`${config.appUrl}/login`);
      await page.getByRole("textbox", { name: "Work email" }).fill(second.email);
      const password = page.getByLabel("Password", { exact: true });
      await password.fill(PASSWORD);
      await password.press("Enter");
      await page.waitForURL(`${config.appUrl}/`);
      await reminder.waitFor();
      check("a different account in the same tab receives its own reminder",
        (await reminder.innerText()).includes(second.email) && !(await reminder.innerText()).includes(first.email));
      const link = await waitForLink(second.email, "/verify-email");
      if (!link) throw new Error("The second account did not receive a verification link");
      const verified = await api("POST", "/auth/verify-email", { body: { token: tokenFromLink(link) } });
      if (verified.status !== 200) throw new Error(describe(verified));
      const inviterA = await register("noticeinvitea");
      const inviterB = await register("noticeinviteb");
      for (const inviter of [inviterA, inviterB]) {
        const sent = await api("POST", `/workspaces/${inviter.workspaceId}/invites`, {
          as: inviter,
          body: { email: second.email, roleId: await roleIdOf(inviter, "Normal Employee") },
        });
        if (sent.status !== 201) throw new Error(describe(sent));
      }
      await page.reload();
      await reminder.waitFor({ state: "hidden" });
      const invite = (owner) => page.locator("div").filter({ hasText: `invited you to join` })
        .filter({ hasText: owner.name }).filter({ has: page.getByRole("button", { name: "Join", exact: true }) })
        .last();
      const firstInvite = invite(inviterA);
      const secondInvite = invite(inviterB);
      const decline = secondInvite.getByRole("button", { name: "Decline", exact: true });
      await page.route("**/workspaces/invites/decline", (route) => route.abort("internetdisconnected"), { times: 1 });
      await decline.press("Enter");
      await page.getByRole("alert").filter({ hasText: /invitation response could not be confirmed/ }).waitFor();
      await decline.press("Enter");
      await secondInvite.waitFor({ state: "hidden" });
      const joinButton = firstInvite.getByRole("button", { name: "Join", exact: true });
      await joinButton.press("Enter");
      await page.getByRole("status").filter({ hasText: /you joined/i }).waitFor();
      const workspaces = await api("GET", "/workspaces", { as: second });
      check("shared Join and Decline controls persist only the accepted membership",
        workspaces.body.some((workspace) => workspace.id === inviterA.workspaceId) &&
        !workspaces.body.some((workspace) => workspace.id === inviterB.workspaceId));
    } finally {
      await context.close();
    }
  });
}

async function recoveryPage() {
  section("Browser: password recovery acceptance");
  await scenario("recovery reflow, timeout, throttling and privacy", async () => {
    const user = await register("uifinishrecovery");
    const context = await profile(undefined, { viewport: { width: 320, height: 640 } });
    try {
      const page = await open(context, "/forgot-password");
      await page.waitForLoadState("load");
      const email = page.getByRole("textbox", { name: "Work Email" });
      const progress = page.getByRole("status", { name: "Recovery request progress" });
      const notice = page.getByRole("status").filter({ hasText: /Connection problem|Too many|Check your inbox/ });
      await email.focus();
      check("the email has a keyboard focus indicator",
        await email.evaluate((element) => element.matches(":focus-visible") && getComputedStyle(element).boxShadow !== "none"));
      check("the recovery form fits at 320 px", (await cutOffElements(page)).length === 0);

      let recoveryRequests = 0;
      page.on("request", (request) => {
        if (request.method() === "POST" && new URL(request.url()).pathname === "/auth/forgot-password") recoveryRequests++;
      });
      await email.press("Enter");
      check("an empty submitted address remains invalid",
        !(await email.evaluate((field) => field.validity.valid)) && recoveryRequests === 0);
      await email.fill("invalid-address");
      await email.press("Enter");
      await page.keyboard.press("Escape");
      check("a malformed submitted address remains invalid",
        !(await email.evaluate((field) => field.validity.valid)) && recoveryRequests === 0);

      let stalled = 0;
      let sentEmail;
      const stall = async (route) => {
        stalled++;
        sentEmail = route.request().postDataJSON().email;
      };
      await page.route("**/auth/forgot-password", stall);
      await email.fill(`  ${user.email}  `);
      await email.press("Enter");
      await progress.filter({ hasText: /Sending link/ }).waitFor();
      check("the pending request announces progress and locks the address and submit button",
        await email.evaluate((element) => element.readOnly) &&
        !(await page.getByRole("button", { name: "Sending link..." }).isEnabled()));
      await email.press("Enter");
      await notice.filter({ hasText: /Connection problem/ }).waitFor({ timeout: 24_000 });
      check("the timed-out request stops loading, preserves the address and prevents duplicate submission",
        stalled === 1 && await email.inputValue() === user.email &&
        await page.getByRole("button", { name: "Send reset link" }).isEnabled());
      check("submitting with surrounding whitespace sends the normalized address", sentEmail === user.email);
      await page.unroute("**/auth/forgot-password", stall);

      await page.route("**/auth/forgot-password", (route) => route.fulfill({
        status: 429, headers: { "Access-Control-Allow-Origin": config.appUrl },
        json: { message: "Too many requests. Try again later." },
      }), { times: 1 });
      await email.press("Enter");
      await notice.filter({ hasText: /Too many requests/ }).waitFor();
      check("the rate-limit response is announced and keeps the address editable",
        await email.inputValue() === user.email && await email.isEditable());
      const feedbackContrast = await notice.getByText("Too many requests. Try again later.").evaluate((text) => {
        const luminance = (color) => {
          const channels = color.match(/\d+(?:\.\d+)?/g)?.slice(0, 3).map(Number);
          if (channels?.length !== 3) return NaN;
          const linear = channels.map((channel) => {
            const value = channel / 255;
            return value <= 0.04045 ? value / 12.92 : ((value + 0.055) / 1.055) ** 2.4;
          });
          return 0.2126 * linear[0] + 0.7152 * linear[1] + 0.0722 * linear[2];
        };
        const paint = document.createElement("canvas").getContext("2d");
        const rgb = (color) => {
          paint.fillStyle = color;
          paint.fillRect(0, 0, 1, 1);
          return Array.from(paint.getImageData(0, 0, 1, 1).data).slice(0, 3).join(",");
        };
        const foreground = luminance(rgb(getComputedStyle(text).color));
        const background = luminance(rgb(getComputedStyle(text.closest('[role="status"]')).backgroundColor));
        return (Math.max(foreground, background) + 0.05) / (Math.min(foreground, background) + 0.05);
      });
      check("recovery feedback text meets 4.5:1 contrast", feedbackContrast >= 4.5, String(feedbackContrast));

      await page.route("**/auth/forgot-password", (route) => route.abort("internetdisconnected"), { times: 1 });
      await email.press("Enter");
      check("an interrupted request offers retry",
        await notice.filter({ hasText: /Connection problem/ }).waitFor().then(() => true));

      const responseFor = () => page.waitForResponse((response) =>
        new URL(response.url()).pathname === "/auth/forgot-password" && response.request().method() === "POST");
      const existing = responseFor();
      await email.press("Enter");
      const knownResponse = await existing;
      const heading = page.getByRole("heading", { name: "Check your inbox", level: 2 });
      await heading.waitFor();
      const captured = await waitForLink(user.email, "/reset-password");
      check("retry issues a real recovery link and moves focus to the confirmation",
        !!captured && await heading.evaluate((element) => element === document.activeElement));
      check("the confirmation and visible feedback fit at 320 px", (await cutOffElements(page)).length === 0);
      let resumeResend;
      const heldResend = new Promise((resolve) => { resumeResend = resolve; });
      await page.route("**/auth/forgot-password", async (route) => {
        await heldResend;
        await route.continue();
      }, { times: 1 });
      await page.getByRole("button", { name: "Resend email" }).press("Enter");
      try {
        await progress.filter({ hasText: /Resending link/ }).waitFor();
        check("changing the address is disabled while a resend is pending",
          !(await page.getByRole("button", { name: "Enter a different email" }).isEnabled()));
      } finally {
        resumeResend();
      }
      await waitForLink(user.email, "/reset-password", 5000, captured);
      await progress.filter({ hasText: /Resending link/ }).waitFor({ state: "hidden" });
      await page.getByRole("button", { name: "Enter a different email" }).press("Enter");
      check("changing the address returns focus to the email field",
        await email.evaluate((element) => element === document.activeElement));
      const missing = responseFor();
      await email.fill(`nobody_${run}@qa.test`);
      await email.press("Enter");
      const unknownResponse = await missing;
      await heading.waitFor();
      check("an unknown address receives the same response and confirmation",
        knownResponse.status() === 200 && unknownResponse.status() === 200 &&
        JSON.stringify(await knownResponse.json()) === JSON.stringify(await unknownResponse.json()));
    } finally {
      await context.close();
    }
  });
}

async function resetPage() {
  section("Browser: reset password acceptance");
  await scenario("reset byte boundaries, interrupted submission and recovery", async () => {
    const user = await register("uifinishreset");
    const recovery = await api("POST", "/auth/forgot-password", { body: { email: user.email }, ip: user.ip });
    if (recovery.status !== 200) throw new Error("Could not issue the reset fixture");
    const link = await waitForLink(user.email, "/reset-password");
    const context = await profile(undefined, { viewport: { width: 320, height: 640 } });
    try {
      const page = await open(context, `/reset-password?token=${encodeURIComponent(tokenFromLink(link))}`);
      const form = page.locator("form").filter({ has: page.getByLabel("New password", { exact: true }) });
      const password = page.getByLabel("New password", { exact: true });
      const confirmation = page.getByLabel("Confirm new password", { exact: true });
      const notice = page.getByRole("alert");
      let requests = 0;
      page.on("request", (request) => {
        if (request.method() === "POST" && new URL(request.url()).pathname === "/auth/reset-password") requests++;
      });
      await password.focus();
      check("the reset form fits at 320 px and the password field shows keyboard focus",
        (await cutOffElements(page)).length === 0 &&
        await password.evaluate((field) => field.matches(":focus-visible") && getComputedStyle(field).boxShadow !== "none"));
      await confirmation.press("Enter");
      check("the empty reset form cannot submit",
        !(await form.evaluate((element) => element.checkValidity())) && requests === 0);
      await password.fill("😀😀😀😀");
      await confirmation.fill("😀😀😀😀");
      await confirmation.press("Enter");
      await notice.filter({ hasText: /at least 8 characters/ }).waitFor();
      check("the browser counts Unicode characters rather than UTF-16 code units", requests === 0);
      const oversized = "😀".repeat(19);
      await password.fill(oversized);
      await confirmation.fill(oversized);
      await confirmation.press("Enter");
      await notice.filter({ hasText: /at most 72 bytes/ }).waitFor();
      check("a password above the byte limit is rejected before an API request", requests === 0);

      const boundary = "😀".repeat(18);
      await password.fill(boundary);
      await confirmation.fill(boundary);
      let release;
      const hold = new Promise((resolve) => { release = resolve; });
      await page.route("**/auth/reset-password", async (route) => {
        await hold;
        await route.abort("internetdisconnected");
      }, { times: 1 });
      await confirmation.press("Enter");
      try {
        await page.getByRole("status", { name: "Password reset progress" }).filter({ hasText: /Resetting password/ }).waitFor();
        check("a reset in progress is announced and prevents changing submitted values",
          !(await password.isEditable()) && !(await confirmation.isEditable()) &&
          !(await page.getByRole("button", { name: "Resetting password..." }).isEnabled()));
        await confirmation.press("Enter");
      } finally {
        release();
      }
      await notice.filter({ hasText: /Network error/ }).waitFor();
      check("the interrupted request preserves input for a single retry",
        requests === 1 && await password.inputValue() === boundary && await confirmation.inputValue() === boundary);
      await confirmation.press("Enter");
      const heading = page.getByRole("heading", { name: "Password Reset!" });
      await heading.waitFor();
      check("the byte-limit password succeeds and the reset confirmation takes focus",
        await heading.evaluate((element) => element === document.activeElement));
      await page.waitForURL(/\/login(?:\?|$)/, { timeout: 10_000 });
      const signedIn = await api("POST", "/auth/login", {
        body: { email: user.email, password: boundary }, ip: user.ip,
      });
      check("automatic redirect follows a persisted password change and revokes the old session",
        signedIn.status === 200 && (await api("GET", "/auth/me", { as: user })).status === 401);
    } finally {
      await context.close();
    }
  });
}

async function passwordRecovery({ databaseUrl }) {
  section("Browser: password recovery and reset");
  await scenario("recovery controls and persisted password change", async () => {
    const user = await register("uirecovery");
    const context = await profile();
    try {
      const page = await open(context, "/forgot-password");
      const email = page.getByRole("textbox", { name: "Work Email" });
      const send = page.getByRole("button", { name: "Send reset link" });
      await email.press("Enter");
      check("empty recovery email cannot submit", !(await email.evaluate((field) => field.validity.valid)));
      await page.keyboard.press("Escape");
      await email.fill("invalid-email");
      await email.press("Enter");
      await page.keyboard.press("Escape");
      check("malformed recovery email cannot submit", !(await email.evaluate((field) => field.validity.valid)));
      await email.fill(user.email);
      let fail = true;
      await page.route("**/auth/forgot-password", (route) => {
        if (!fail || route.request().method() !== "POST") return route.continue();
        fail = false;
        return route.fulfill({ status: 503, headers: { "Access-Control-Allow-Origin": config.appUrl },
          json: { message: "Recovery test outage" } });
      });
      await email.press("Enter");
      check("keyboard submit announces failure and preserves email",
        await page.getByRole("status").getByText("Recovery test outage").waitFor().then(() => true) &&
        await email.inputValue() === user.email);
      await send.press("Enter");
      await page.getByRole("button", { name: "Resend email" }).waitFor();
      const original = await waitForLink(user.email, "/reset-password");
      if (!original) throw new Error("Recovery link not captured by the fixture");

      const resent = page.waitForResponse((response) =>
        response.url().endsWith("/auth/forgot-password") && response.request().method() === "POST");
      await page.getByRole("button", { name: "Resend email" }).press("Enter");
      if (!(await resent).ok()) throw new Error("Recovery resend failed");
      const newer = await waitForLink(user.email, "/reset-password", 5000, original);
      if (!newer) throw new Error("Resend did not issue a new fixture link");
      await page.getByRole("button", { name: "Enter a different email" }).press("Enter");
      check("the different-email control restores the form", await email.isVisible());

      const reset = await open(context, `/reset-password?token=${encodeURIComponent(tokenFromLink(original))}`);
      const passwordField = reset.getByLabel("New password", { exact: true });
      const confirmation = reset.getByLabel("Confirm new password", { exact: true });
      const newPassword = "Changed-By-Recovery-123!";
      await passwordField.fill(newPassword);
      await confirmation.fill("mismatch");
      await reset.getByRole("button", { name: "Show new password" }).press("Enter");
      check("password visibility is keyboard-operated and labelled",
        await passwordField.getAttribute("type") === "text" &&
        await reset.getByRole("button", { name: "Hide new password" }).isVisible());
      await reset.getByRole("button", { name: "Show confirmation password" }).press("Enter");
      check("confirmation visibility is keyboard-operated and labelled",
        await confirmation.getAttribute("type") === "text" &&
        await reset.getByRole("button", { name: "Hide confirmation password" }).isVisible());
      await reset.getByRole("button", { name: "Hide confirmation password" }).press("Enter");
      await confirmation.press("Enter");
      check("a mismatched password is announced", await reset.getByRole("alert").getByText("Passwords do not match.").waitFor().then(() => true));
      await confirmation.fill(newPassword);
      await confirmation.press("Enter");
      check("resending invalidates the old link", await reset.getByRole("alert").getByText(/Invalid or expired/).waitFor().then(() => true));

      await reset.goto(`${config.appUrl}/reset-password?token=${encodeURIComponent(tokenFromLink(newer))}`);
      await passwordField.fill(newPassword);
      await confirmation.fill(newPassword);
      await confirmation.press("Enter");
      await reset.getByRole("link", { name: "Sign in now" }).press("Enter");
      await reset.waitForURL(`${config.appUrl}/login`, { timeout: 15_000 });
      const current = await api("POST", "/auth/login", { body: { email: user.email, password: newPassword }, ip: user.ip });
      const invalidated = await api("GET", "/auth/me", { as: user });
      check("reset redirects to login, persists the new password and revokes the old session",
        current.status === 200 && invalidated.status === 401);
      const toSignIn = async (route, link, control) => {
        await reset.goto(config.appUrl + route, { waitUntil: "domcontentloaded" });
        await link.press("Enter");
        await reset.waitForURL(`${config.appUrl}/login`, { timeout: 15_000 });
        check(control, reset.url() === `${config.appUrl}/login`);
      };
      const logo = reset.getByRole("link", { name: "nannex", exact: true });
      const back = reset.getByRole("link", { name: /Back to sign in/ });
      await toSignIn("/forgot-password", logo, "recovery logo returns the signed-out viewer to login");
      await toSignIn("/forgot-password", back.nth(0), "first recovery sign-in link navigates");
      await toSignIn("/forgot-password", back.nth(1), "form recovery sign-in link navigates");
      await toSignIn("/reset-password", logo, "reset logo returns the signed-out viewer to login");
      await toSignIn("/reset-password", back, "reset back-to-sign-in link navigates");

      await reset.goto(`${config.appUrl}/reset-password`);
      await passwordField.fill(newPassword);
      await confirmation.fill(newPassword);
      await confirmation.press("Enter");
      check("a missing reset link is announced",
        await reset.getByRole("alert").getByText(/No reset token found/).waitFor().then(() => true));

      const requested = await api("POST", "/auth/forgot-password", {
        body: { email: user.email }, ip: user.ip,
      });
      if (!requested || requested.status !== 200) throw new Error("Could not issue an expiring fixture link");
      const expired = await waitForLink(user.email, "/reset-password", 5000, newer);
      if (!expired) throw new Error("Expiring fixture link not sent");
      const { execFileSync } = await import("node:child_process");
      if (!Number.isSafeInteger(user.id)) throw new Error("Invalid fixture user ID");
      execFileSync("psql", [databaseUrl, "-q", "-v", "ON_ERROR_STOP=1", "-c",
        `UPDATE users SET reset_password_expires = now() - interval '1 second' WHERE id = ${user.id}`],
        { stdio: "ignore" });
      await reset.goto(`${config.appUrl}/reset-password?token=${encodeURIComponent(tokenFromLink(expired))}`);
      await passwordField.fill(newPassword);
      await confirmation.fill(newPassword);
      await confirmation.press("Enter");
      check("an expired reset link is announced",
        await reset.getByRole("alert").getByText(/Reset token has expired/).waitFor().then(() => true));
    } finally {
      await context.close();
    }
  });
}

async function invites() {
  section("Browser: invitations");
  await scenario("invite link", async () => {
    const owner = await register("uiinviter", { name: "Morgan Owner" });
    const email = `qa_ui_invitee_${run}@qa.test`;
    const roles = await api("GET", `/workspaces/${owner.workspaceId}/roles`, { as: owner });
    const invite = await api("POST", `/workspaces/${owner.workspaceId}/invites`, {
      as: owner,
      body: { email, roleId: roles.body.find((r) => r.name === "Normal Employee").id },
    });
    const context = await profile();
    const page = await open(context, `/invite/${invite.body.token}`);
    check("signed-out page says who invited them", await visible(page, /Morgan Owner invited/));
    await page.getByRole("link", { name: "Create New Account" }).press("Enter");
    await page.waitForURL(/\/register/);
    const field = page.getByPlaceholder("alex@company.com");
    await field.waitFor();
    await page.waitForFunction((value) => {
      const input = document.querySelector('input[type="email"]');
      return input?.value === value && input.readOnly;
    }, email);
    check("email is filled in and locked", (await field.inputValue()) === email && (await field.getAttribute("readonly")) !== null);
    await context.close();

    const dead = await profile();
    const deadPage = await open(dead, "/invite/not-a-real-token");
    check("a bad invite link says so", await visible(deadPage, /not found|could not be found|isn't valid|no longer/i));
    await dead.close();
  });
}

async function inviteControls({ databaseUrl }) {
  await invites();
  await scenario("invitation sign-in, acceptance, decline and account boundaries", async () => {
    const owner = await register("acceptanceowner");
    const intended = await register("acceptancemember");
    const outsider = await register("acceptanceoutsider");
    const decliner = await register("acceptancedecliner");
    const ws = owner.workspaceId;
    const roleId = await roleIdOf(owner, "Normal Employee");
    const issue = async (email) => {
      const response = await api("POST", `/workspaces/${ws}/invites`, { as: owner, body: { email, roleId } });
      if (response.status !== 201) throw new Error("Could not create an invitation fixture");
      return response.body;
    };
    const { token } = await issue(intended.email);
    const context = await profile(undefined, { viewport: { width: 320, height: 640 } });
    const wrong = await profile(outsider);
    const declining = await profile(decliner);
    try {
      const wrongPage = await open(wrong, `/invite/${token}`);
      await wrongPage.getByText(/signed in with a different email/).waitFor();
      const denied = await api("POST", "/workspaces/invites/accept", { as: outsider, body: { token } });
      check("wrong-account invitation has no accept action and the API denies the mutation",
        denied.status === 403 && !(await wrongPage.getByRole("button", { name: /Accept & Join/ }).isVisible()));
      await wrongPage.getByRole("link", { name: "Return to home" }).press("Enter");
      await wrongPage.waitForURL(config.appUrl + "/");

      const page = await open(context, `/invite/${token}`);
      await page.getByRole("link", { name: "Sign In to Existing Account" }).press("Enter");
      await page.getByRole("textbox", { name: "Work email" }).fill(intended.email);
      await page.getByLabel("Password", { exact: true }).fill(PASSWORD);
      await page.getByRole("button", { name: "Sign In", exact: true }).press("Enter");
      await page.waitForURL(`${config.appUrl}/invite/${token}`);
      const accept = page.getByRole("button", { name: "Accept & Join Workspace" });
      await accept.waitFor();
      check("sign-in returns to the correct pending invitation and fits a narrow viewport",
        (await cutOffElements(page)).length === 0);
      const declineControl = page.getByRole("button", { name: "Decline invitation" });
      const homeControl = page.getByRole("link", { name: "Return to home" });
      const contrast = await Promise.all([declineControl, homeControl].map((control) => control.evaluate((element) => {
        const canvas = document.createElement("canvas");
        canvas.width = canvas.height = 1;
        const context = canvas.getContext("2d", { willReadFrequently: true });
        const luminosity = (color) => {
          context.fillStyle = color;
          context.fillRect(0, 0, 1, 1);
          const [r, g, b] = context.getImageData(0, 0, 1, 1).data;
          const linear = (channel) => {
            const value = channel / 255;
            return value <= 0.04045 ? value / 12.92 : ((value + 0.055) / 1.055) ** 2.4;
          };
          return 0.2126 * linear(r) + 0.7152 * linear(g) + 0.0722 * linear(b);
        };
        const foreground = luminosity(getComputedStyle(element).color);
        const background = luminosity(getComputedStyle(element.closest(".bg-white")).backgroundColor);
        return (Math.max(foreground, background) + 0.05) / (Math.min(foreground, background) + 0.05);
      })));
      check("the decline and return links meet 4.5:1 text contrast",
        contrast.every((ratio) => ratio >= 4.5), contrast.join(", "));
      let resume;
      const hold = new Promise((resolve) => { resume = resolve; });
      await page.route("**/workspaces/invites/accept", async (route) => {
        await hold;
        await route.abort("internetdisconnected");
      }, { times: 1 });
      await accept.press("Enter");
      try {
        await page.getByRole("status", { name: "Invitation progress" }).filter({ hasText: /Responding/ }).waitFor();
        check("pending acceptance announces progress and prevents a conflicting decline",
          !(await page.getByRole("button", { name: "Decline invitation" }).isEnabled()));
      } finally {
        resume();
      }
      await page.getByRole("alert").filter({ hasText: /Network error/ }).waitFor();
      check("a network interruption leaves accept available for retry", await accept.isEnabled());
      await accept.press("Enter");
      await page.waitForURL(config.appUrl + "/");
      const membership = await api("GET", "/workspaces", { as: intended });
      check("keyboard acceptance persists the intended membership and selects the workspace",
        membership.body.some(({ id }) => id === ws) &&
        (await context.cookies(config.appUrl)).some(({ name, value }) => name === "active_workspace_id" && value === String(ws)));

      const { token: declineToken } = await issue(decliner.email);
      const decline = await open(declining, `/invite/${declineToken}`);
      let releaseDecline;
      const heldDecline = new Promise((resolve) => { releaseDecline = resolve; });
      await decline.route("**/workspaces/invites/decline", async (route) => {
        await heldDecline;
        await route.continue();
      }, { times: 1 });
      await decline.getByRole("button", { name: "Decline invitation" }).press("Enter");
      try {
        await decline.getByRole("button", { name: "Declining…" }).waitFor();
        check("decline shows the correct pending action and locks acceptance",
          !(await decline.getByRole("button", { name: "Accept & Join Workspace" }).isEnabled()));
      } finally {
        releaseDecline();
      }
      await decline.getByText("You declined the invitation.").waitFor();
      const declined = await api("GET", `/workspaces/invites/${declineToken}/preview`, { as: decliner });
      const declinedMembership = await api("GET", "/workspaces", { as: decliner });
      check("declining persists the declined state without granting access",
        declined.body.status === "declined" && !declinedMembership.body.some(({ id }) => id === ws));
      await decline.getByRole("link", { name: "Go to your workspaces" }).press("Enter");
      await decline.waitForURL(config.appUrl + "/");
      check("the decline result link returns to the dashboard", true);

      const revoked = await issue(outsider.email);
      const cancellation = await api("DELETE", `/workspaces/${ws}/invites/${revoked.id}`, { as: owner });
      if (cancellation.status !== 200) throw new Error("Could not cancel the invitation fixture");
      const cancelled = await open(wrong, `/invite/${revoked.token}`);
      await cancelled.getByText(/invitation was cancelled/).waitFor();
      check("a cancelled invitation offers no accept action", !(await cancelled.getByRole("button", { name: /Accept & Join/ }).isVisible()));

      const expired = await issue(outsider.email);
      const { execFileSync } = await import("node:child_process");
      execFileSync("psql", [databaseUrl, "-q", "-v", "ON_ERROR_STOP=1", "-c",
        `UPDATE workspace_invites SET expires_at = clock_timestamp() - interval '1 minute' WHERE id = ${Number(expired.id)}`],
      { stdio: "ignore" });
      const expiredPage = await open(wrong, `/invite/${expired.token}`);
      await expiredPage.getByText(/invitation has expired/).waitFor();
      check("expiry blocks the action on the page and at the API",
        !(await expiredPage.getByRole("button", { name: /Accept & Join/ }).isVisible()) &&
        (await api("POST", "/workspaces/invites/accept", { as: outsider, body: { token: expired.token } })).status === 400);

      const guest = await profile();
      const invalid = await open(guest, "/invite/not-a-real-token");
      await invalid.getByRole("alert").filter({ hasText: /invitation not found|invitation could not be found/i }).waitFor();
      await invalid.getByRole("link", { name: "Go to sign in" }).press("Enter");
      await invalid.waitForURL(config.appUrl + "/login");
      check("the invalid invitation link returns to sign-in", true);
    } finally {
      await context.close();
      await wrong.close();
      await declining.close();
    }
  });
}

async function chat() {
  section("Browser: two people chatting");
  await scenario("direct messages", async () => {
    const a = await register("uialice", { name: "Alice Ng" });
    const b = await register("uibob", { name: "Bob Ito" });
    await join(a, b, "Manager");
    const bobUser = { ...b, workspaceId: a.workspaceId };
    const aCtx = await profile(a);
    const bCtx = await profile(bobUser);
    const aPage = await open(aCtx, "/chat");
    const bPage = await open(bCtx, "/chat");

    await aPage.getByRole("button", { name: "Bob Ito" }).first().click();
    const composer = aPage.getByLabel("Message", { exact: true });
    await composer.waitFor();
    await composer.fill("line one");
    await composer.press("Shift+Enter");
    await composer.pressSequentially("line two");
    check("Shift+Enter adds a new line", (await composer.inputValue()) === "line one\nline two", await composer.inputValue());
    await composer.press("Enter");
    check("Enter sends", await visible(aPage, "line one"));
    check("composer is cleared after sending", (await composer.inputValue()) === "");

    const bobRow = bPage.getByRole("button", { name: /Alice Ng/ }).first();
    check("recipient sees an unread badge", await bobRow.getByLabel("1 unread").waitFor({ timeout: 8000 }).then(() => true).catch(() => false));
    check("tab title shows the count", await bPage.waitForFunction(() => document.title.startsWith("(1)"), null, { timeout: 5000 }).then(() => true).catch(() => false));
    await bobRow.click();
    check("recipient reads the message", await visible(bPage, "line two"));
    check("badge clears when opened", await gone(bobRow.getByLabel("1 unread")));

    // The other person replies while Bob is elsewhere in the app.
    const boards = await open(bCtx, "/boards");
    await boards.waitForLoadState("networkidle").catch(() => {});
    await sleep(800);
    const socket = await connect(a);
    await socket.emitWithAck("send_message", { text: "are you on boards?", channelId: dmId(a, b) });
    check("direct messages show an alert on other pages", await visible(boards, /Alice Ng: are you on boards\?/));
    await boards.close();

    const xss = '<img src=x onerror="window.__xss=1">';
    await socket.emitWithAck("send_message", { text: xss, channelId: dmId(a, b) });
    check("markup shows as text", await visible(bPage, xss));
    check("markup never runs", (await bPage.evaluate(() => window.__xss)) === undefined);
    socket.disconnect();

    await aPage.getByRole("button", { name: "Common Group", exact: true }).first().click();
    const history = await open(aCtx, `/chat?channel=${general(a)}`);
    const historySocket = await connect(a);
    for (let i = 0; i < 55; i += 1) await historySocket.emitWithAck("send_message", { text: `history ${i}`, channelId: general(a) });
    historySocket.disconnect();
    await history.reload();
    const older = history.getByRole("button", { name: "Load older messages" });
    check("long history offers older messages", await older.waitFor({ timeout: 8000 }).then(() => true).catch(() => false));
    await older.click();
    check("older messages load", await visible(history, /^history 0$/));
    check("no page crashes in chat", aPage.errors.length === 0 && bPage.errors.length === 0, [...aPage.errors, ...bPage.errors].join(" | "));
    await aCtx.close();
    await bCtx.close();
  });

  await scenario("attachments", async () => {
    const u = await register("uiattach");
    const context = await profile(u);
    const page = await open(context, "/chat");
    const composer = page.getByLabel("Message", { exact: true });
    await composer.waitFor();
    const file = path.join(os.tmpdir(), `qa-${run}.pdf`);
    fs.writeFileSync(file, Buffer.alloc(2 * 1024 * 1024, "a"));
    await page.locator('input[type="file"]').first().setInputFiles(file);
    await composer.fill("see attached");
    await composer.press("Enter");
    check("a 2 MB attachment goes through without dropping the connection", await visible(page, path.basename(file), 15_000));
    fs.rmSync(file, { force: true });
    await context.close();
  });
}

async function calls() {
  section("Browser: calls");
  await scenario("call signalling is limited to authorized channel members", async () => {
    const owner = await register("callaccessowner", { name: "Call Access Owner" });
    const member = await register("callaccessmember", { name: "Call Access Member" });
    const outsider = await register("callaccessoutsider", { name: "Call Access Outsider" });
    await join(owner, member);
    const channelId = general(owner);
    const ownerSocket = await connect(owner);
    const memberSocket = await connect({ ...member, workspaceId: owner.workspaceId });
    const outsiderSocket = await connect(outsider);
    const outsiderEvents = [];
    const memberEvents = [];
    outsiderSocket.on("join_video_call", (payload) => outsiderEvents.push(payload));
    outsiderSocket.on("invite_video_call", (payload) => outsiderEvents.push(payload));
    memberSocket.on("invite_video_call", (payload) => memberEvents.push(payload));
    try {
      const outsiderChannel = await outsiderSocket.emitWithAck("join_channel", { channelId });
      const outsiderCall = await outsiderSocket.emitWithAck("join_video_call", { channelId });
      check("non-workspace member is denied channel and call room admission", outsiderChannel?.ok === false && outsiderCall?.ok === false);

      const ownerChannel = await ownerSocket.emitWithAck("join_channel", { channelId });
      const memberChannel = await memberSocket.emitWithAck("join_channel", { channelId });
      const ownerCall = await ownerSocket.emitWithAck("join_video_call", { channelId });
      const memberCall = await memberSocket.emitWithAck("join_video_call", { channelId });
      check("authorized channel members can join the call", ownerChannel?.ok === true && memberChannel?.ok === true && ownerCall?.ok === true && memberCall?.ok === true);
      const inviteAck = await ownerSocket.emitWithAck("invite_video_call", { channelId, channelName: "Authorized room" });
      check("channel call invitation is acknowledged", inviteAck?.ok === true);
      check("call event reaches the authorized member and no channel/call payload reaches the outsider", memberEvents.length > 0 && outsiderEvents.length === 0);

      const ownerContext = await profile(owner);
      const memberContext = await profile({ ...member, workspaceId: owner.workspaceId });
      try {
        const ownerPage = await open(ownerContext, `/chat?channel=${encodeURIComponent(channelId)}`);
        const memberPage = await open(memberContext, `/chat?channel=${encodeURIComponent(channelId)}`);
        const readinessMessage = `Call room ready ${run}`;
        const ownerComposer = ownerPage.getByRole("textbox", { name: "Message", exact: true });
        await ownerComposer.waitFor();
        await ownerComposer.fill(readinessMessage);
        await ownerComposer.press("Enter");
        await memberPage.getByText(readinessMessage, { exact: true }).waitFor();
        const ringControl = ownerPage.getByRole("button", { name: "Ring entire channel" });
        await ringControl.focus();
        await ringControl.press("Enter");
        await memberPage.getByRole("heading", { name: "Incoming Video Call" }).waitFor();
        check("keyboard ring action delivers the call invitation to an authorized member", await memberPage.getByText(/Call Access Owner is inviting you to a call/).isVisible());
        await memberPage.getByRole("button", { name: "Decline" }).focus();
        await memberPage.getByRole("button", { name: "Decline" }).press("Enter");
        check("authorized member can dismiss the call invitation with the keyboard", await memberPage.getByRole("heading", { name: "Incoming Video Call" }).count() === 0);
      } finally {
        await ownerContext.close();
        await memberContext.close();
      }
    } finally {
      ownerSocket.disconnect();
      memberSocket.disconnect();
      outsiderSocket.disconnect();
    }
  });

  await scenario("file shared in a call", async () => {
    const a = await register("uicaller", { name: "Cara Host" });
    const b = await register("uicallee", { name: "Dev Guest" });
    await join(a, b, "Manager");
    const media = {};
    const aCtx = await profile(a, media);
    const bCtx = await profile({ ...b, workspaceId: a.workspaceId }, media);
    const aPage = await open(aCtx, `/chat?channel=${general(a)}`);
    const bPage = await open(bCtx, `/chat?channel=${general(a)}`);
    for (const page of [aPage, bPage]) {
      await page.getByRole("button", { name: "Join call" }).click();
      await page.getByRole("button", { name: "In-call chat" }).click();
    }
    await sleep(1500);
    const file = path.join(os.tmpdir(), `qa-call-${run}.pdf`);
    fs.writeFileSync(file, Buffer.alloc(3 * 1024 * 1024, "a"));
    await aPage.locator('label[title="Share a file"] input[type="file"]').setInputFiles(file);
    const name = path.basename(file);
    check("sender sees the shared file", await visible(aPage, name, 15_000));
    check("the other person gets the file", await visible(bPage, name, 10_000));
    check("the sender stays connected", !(await visible(aPage, /Connection lost/, 1500)));
    const opened = bCtx.waitForEvent("page", { timeout: 8000 }).catch(() => null);
    await bPage.getByRole("button", { name: `Download ${name}` }).click();
    check("the other person can open it", Boolean(await opened));
    fs.rmSync(file, { force: true });
    await aCtx.close();
    await bCtx.close();
  });
}

/** Keeps every peer connection so a check can read what is really being sent and received. */
const trackPeerConnections = () => {
  const Native = window.RTCPeerConnection;
  window.__pcs = [];
  window.RTCPeerConnection = function (...args) {
    const pc = new Native(...args);
    window.__pcs.push(pc);
    return pc;
  };
  window.RTCPeerConnection.prototype = Native.prototype;
};

/** Keeps the camera and microphone tracks handed out, and the open WebSockets. */
const trackDevicesAndSockets = () => {
  window.__tracks = [];
  const media = navigator.mediaDevices;
  const getUserMedia = media.getUserMedia.bind(media);
  media.getUserMedia = async (...args) => {
    const stream = await getUserMedia(...args);
    window.__tracks.push(...stream.getTracks());
    return stream;
  };
  window.__sockets = [];
  window.WebSocket = new Proxy(window.WebSocket, {
    construct(Native, args) {
      const socket = new Native(...args);
      window.__sockets.push(socket);
      return socket;
    },
  });
};

/** True once at least one device was used and every one has been switched off. */
const devicesReleased = (page, ms = 5000) =>
  page
    .waitForFunction(() => window.__tracks.length > 0 && window.__tracks.every((t) => t.readyState === "ended"), null, { timeout: ms })
    .then(() => true)
    .catch(() => false);

/** Bytes received per live connection, by kind: [{ state, audio, video }]. */
const receivedMedia = (page) =>
  page.evaluate(async () => {
    const out = [];
    for (const pc of window.__pcs ?? []) {
      if (pc.connectionState === "closed") continue;
      const row = { state: pc.connectionState, audio: 0, video: 0 };
      (await pc.getStats()).forEach((stat) => {
        if (stat.type === "inbound-rtp") row[stat.kind] += stat.bytesReceived ?? 0;
      });
      out.push(row);
    }
    return out;
  });

/** Waits until `count` connections are connected and receiving both audio and video. */
async function receivingFrom(page, count, ms = 20_000) {
  const deadline = Date.now() + ms;
  let last = [];
  while (Date.now() < deadline) {
    last = await receivedMedia(page);
    const live = last.filter((r) => r.state === "connected" && r.audio > 0 && r.video > 0);
    if (live.length === count) return { ok: true, last };
    await sleep(500);
  }
  return { ok: false, last };
}

const remoteVideosPlaying = (page) =>
  page.evaluate(() => [...document.querySelectorAll("video")].filter((v) => !v.muted && v.videoWidth > 0 && !v.paused).length);

async function callMedia() {
  section("Browser: audio and video in a call");
  await scenario("three people in a call", async () => {
    const a = await register("uimediahost", { name: "Hana Host" });
    const b = await register("uimediab", { name: "Ben Guest" });
    const c = await register("uimediac", { name: "Cleo Phone" });
    await join(a, b, "Manager");
    await join(a, c, "Manager");
    const ws = a.workspaceId;
    const room = `/chat?channel=${general(a)}`;
    const aCtx = await profile(a);
    const bCtx = await profile({ ...b, workspaceId: ws });
    const cCtx = await profile({ ...c, workspaceId: ws }, { viewport: PHONE, isMobile: true, hasTouch: true });
    for (const ctx of [aCtx, bCtx, cCtx]) {
      await ctx.addInitScript(trackPeerConnections);
      await ctx.addInitScript(trackDevicesAndSockets);
    }
    const [aPage, bPage, cPage] = await Promise.all([open(aCtx, room), open(bCtx, room), open(cCtx, room)]);

    for (const page of [aPage, bPage, cPage]) {
      const joinControl = page.getByRole("button", { name: "Join call" });
      if (page === aPage) {
        await joinControl.focus();
        await joinControl.press("Enter");
        await page.getByRole("button", { name: "Leave call" }).waitFor();
        check("keyboard activation joins the call", await page.getByRole("button", { name: "Leave call" }).isVisible());
      } else {
        await joinControl.click();
      }
      await sleep(1500);
    }

    for (const [label, page] of [["host", aPage], ["second person", bPage], ["phone", cPage]]) {
      const { ok, last } = await receivingFrom(page, 2);
      check(`${label} receives audio and video from both others`, ok, JSON.stringify(last));
      const before = (await receivedMedia(page)).reduce((sum, r) => sum + r.video, 0);
      await sleep(1500);
      const after = (await receivedMedia(page)).reduce((sum, r) => sum + r.video, 0);
      check(`${label}: video keeps flowing`, after > before, `${before} -> ${after}`);
      const playing = await remoteVideosPlaying(page);
      check(`${label}: both others are on screen`, playing === 2, `${playing} playing`);
    }
    const cut = await cutOffElements(cPage);
    check("call controls fit a phone", cut.length === 0, cut.join("; "));

    // Mute and camera off stop what the others get.
    const senderSilent = (page, kind) =>
      page.evaluate((k) => window.__pcs.filter((pc) => pc.connectionState === "connected").every((pc) => pc.getSenders().filter((s) => s.track?.kind === k).every((s) => !s.track.enabled)), kind);
    const mute = bPage.getByRole("button", { name: "Mute", exact: true }).first();
    await mute.focus();
    await mute.press("Enter");
    check("mute stops the microphone", await senderSilent(bPage, "audio"));
    const unmute = bPage.getByRole("button", { name: "Unmute" }).first();
    await unmute.focus();
    await unmute.press("Enter");
    check("unmute turns it back on", !(await senderSilent(bPage, "audio")));
    await bPage.getByRole("button", { name: "Turn camera off" }).first().click();
    check("camera off stops the video", await senderSilent(bPage, "video"));
    await bPage.getByRole("button", { name: "Turn camera on" }).first().click();
    check("camera on turns it back on", !(await senderSilent(bPage, "video")));

    // Someone leaves; the others carry on.
    const leaveCall = cPage.getByRole("button", { name: "Leave call" }).last();
    await leaveCall.focus();
    await leaveCall.press("Enter");
    const left = await receivingFrom(aPage, 1, 10_000);
    check("when someone leaves, the rest stay connected", left.ok, JSON.stringify(left.last));
    check("leaving releases the phone's camera and mic", await devicesReleased(cPage));

    // Someone rejoins.
    await cPage.getByRole("button", { name: "Join call" }).click();
    const back = await receivingFrom(aPage, 2);
    check("someone can rejoin the call", back.ok, JSON.stringify(back.last));

    // The connection to the server drops mid-call and comes back.
    await bPage.evaluate(() => window.__sockets.forEach((socket) => socket.close()));
    check("a dropped connection is shown", await visible(bPage, /Connection lost/, 3000));
    check("the notice clears when it reconnects", await gone(bPage.getByText(/Connection lost/), 15_000));
    const recovered = await receivingFrom(bPage, 2);
    check("the call recovers after reconnecting", recovered.ok, JSON.stringify(recovered.last));
    const stillHearing = await receivingFrom(aPage, 2);
    check("the others get the person back", stillHearing.ok, JSON.stringify(stillHearing.last));

    // The host ends it for everybody.
    await aPage.getByRole("button", { name: "End for all" }).click();
    const confirm = aPage.getByRole("button", { name: /End|Confirm/ }).last();
    if (await confirm.isVisible().catch(() => false)) await confirm.click();
    check("host can end the call for everyone", await visible(bPage, /host ended the call/i));
    check("the call screen closes for the others", await gone(bPage.getByRole("button", { name: "Leave call" })));
    check("ending the call releases their camera and mic", await devicesReleased(bPage));
    check("no page crashes during the call", aPage.errors.length + bPage.errors.length + cPage.errors.length === 0, [...aPage.errors, ...bPage.errors, ...cPage.errors].join(" | "));
    for (const ctx of [aCtx, bCtx, cCtx]) await ctx.close();
  });
}

async function voiceNotes() {
  section("Browser: voice notes");
  await scenario("record, send and play", async () => {
    const a = await register("uivoicea", { name: "Vera Voice" });
    const b = await register("uivoiceb", { name: "Lee Listener" });
    await join(a, b, "Manager");
    const room = `/chat?channel=${general(a)}`;
    const aCtx = await profile(a);
    await aCtx.addInitScript(trackDevicesAndSockets);
    const bCtx = await profile({ ...b, workspaceId: a.workspaceId });
    await bCtx.addInitScript(() => {
      const Native = window.Audio;
      window.__audios = [];
      window.Audio = function (...args) {
        const audio = new Native(...args);
        window.__audios.push(audio);
        return audio;
      };
    });
    const aPage = await open(aCtx, room);
    const bPage = await open(bCtx, room);

    await aPage.getByTitle("Record voice").click();
    check("shows it is recording", await visible(aPage, /Recording audio/));
    await sleep(3200);
    await aPage.getByTitle("Stop recording").click();
    check("recording is ready to send", await visible(aPage, /Voice message \(\d+s\)\.(webm|m4a)/));
    check("microphone is released when recording stops", await devicesReleased(aPage));
    await aPage.getByRole("button", { name: "Send message" }).click();
    const play = bPage.getByRole("button", { name: "Play voice message" }).first();
    check("the other person gets a player", await play.waitFor({ timeout: 15_000 }).then(() => true).catch(() => false));
    check("the sender gets a player", await aPage.getByRole("button", { name: "Play voice message" }).first().waitFor({ timeout: 8000 }).then(() => true).catch(() => false));

    await play.click();
    const state = () => bPage.evaluate(() => {
      const audio = window.__audios.at(-1);
      return audio ? { time: audio.currentTime, error: audio.error?.message ?? null, paused: audio.paused, src: audio.src } : null;
    });
    const started = await bPage.waitForFunction(() => window.__audios.at(-1)?.currentTime > 0.2, null, { timeout: 8000 }).then(() => true).catch(() => false);
    check("it really plays", started, JSON.stringify(await state()));
    const bar = bPage.locator("div.bg-\\[\\#2563EB\\].transition-all.duration-100").first();
    const width = await bar.evaluate((el) => parseFloat(el.style.width)).catch(() => -1);
    check("the progress bar moves", width > 0, `${width}%`);
    const finished = await bPage.waitForFunction(() => window.__audios.at(-1)?.ended, null, { timeout: 12_000 }).then(() => true).catch(() => false);
    check("it plays to the end", finished, JSON.stringify(await state()));
    check("the player resets when it ends", await bPage.getByRole("button", { name: "Play voice message" }).first().waitFor({ timeout: 3000 }).then(() => true).catch(() => false));
    await aCtx.close();
    await bCtx.close();
  });
}

async function phone() {
  section("Browser: phone screens");
  await scenario("phone layout", async () => {
    const owner = await register("uiphone", { name: "Pat Phone" });
    const mate = await register("uiphonemate", { name: "Sam Mate" });
    await join(owner, mate, "Manager");
    const project = await api("POST", "/projects", { as: owner, ws: owner.workspaceId, body: { name: "Phone project" } });
    await api("POST", "/boards", { as: owner, ws: owner.workspaceId, body: { title: "Phone board" } });
    const context = await profile(owner, { viewport: PHONE, isMobile: true, hasTouch: true });

    const page = await open(context, "/chat");
    const composer = page.getByLabel("Message", { exact: true });
    const row = page.getByRole("button", { name: "Common Group", exact: true }).first();
    await row.waitFor();
    check("chat opens on the list alone", !(await composer.isVisible()));
    check("chat list fits the screen", (await cutOffElements(page)).length === 0, (await cutOffElements(page)).join("; "));
    await row.tap();
    await composer.waitFor();
    check("tapping opens the conversation", await composer.isVisible());
    check("the list gives way to it", !(await row.isVisible()));
    check("conversation fits the screen", (await cutOffElements(page)).length === 0, (await cutOffElements(page)).join("; "));
    const send = page.getByRole("button", { name: "Send message" });
    const box = await send.boundingBox();
    check("send button is on screen", box && box.x + box.width <= PHONE.width, JSON.stringify(box));
    const joinCall = page.getByRole("button", { name: "Join call" });
    const callBox = await joinCall.boundingBox();
    check("header actions are on screen", callBox && callBox.x + callBox.width <= PHONE.width, JSON.stringify(callBox));
    await page.getByRole("button", { name: "Back to conversations" }).tap();
    check("back returns to the list", await row.waitFor({ timeout: 4000 }).then(() => true).catch(() => false));

    const routes = ["/", "/boards", "/documents", "/files", "/meetings", "/projects", `/projects/${project.body.id}`, "/reports", "/teams", "/calendar", "/sprints", "/inbox", "/settings", "/workspaces", "/workspaces/settings", "/templates"];
    const checkRoutes = async (browserContext, label) => {
      for (const route of routes) {
        const screen = await open(browserContext, route);
        await screen.waitForLoadState("networkidle").catch(() => {});
        await screen.screenshot({ path: path.join(SCREENSHOTS, `${label}${route.replace(/\//g, "_") || "_"}.png`) });
        const cut = await cutOffElements(screen);
        check(`${label} ${route} has nothing cut off`, cut.length === 0, cut.join("; "));
        check(`${label} ${route} doesn't crash`, screen.errors.length === 0, screen.errors.join(" | "));
        await screen.close();
      }
    };
    await checkRoutes(context, "phone");
    const tablet = await profile(owner, { viewport: { width: 768, height: 1024 }, hasTouch: true });
    await checkRoutes(tablet, "tablet");
    await tablet.close();

    const dash = await open(context, "/");
    const label = dash.getByText("Tasks Due Today");
    check("dashboard KPI label is whole", await label.waitFor({ timeout: 8000 }).then(() => true).catch(() => false));
    const calendarReachable = await dash.evaluate(() => {
      const main = document.querySelector("main");
      return main.scrollHeight > main.clientHeight && getComputedStyle(main).overflowY !== "hidden";
    });
    check("dashboard scrolls so nothing is cut off", calendarReachable);
    await context.close();
  });
}

async function dashboardRoadmap() {
  section("Browser: paginated dashboard roadmap");
  await scenario("roadmap paging, filtering and realtime updates", async () => {
    const owner = await register("roadmap-owner");
    const manager = await register("roadmap-manager");
    await join(owner, manager, "Manager");
    const scope = { as: owner, ws: owner.workspaceId };
    const cards = [];
    const deadline = new Date(Date.now() + 2 * 86_400_000).toISOString().slice(0, 10);
    for (let i = 0; i < 22; i++) {
      const created = await api("POST", "/tasks", {
        ...scope,
        body: { title: `Roadmap verification ${i}`, assigneeId: owner.id, ...(i === 0 || i === 21 ? { dueDate: deadline } : {}) },
      });
      if (created.status !== 201) throw new Error(describe(created));
      cards.push(created.body.id);
    }
    for (let i = 0; i < 21; i++) {
      const created = await api("POST", "/tasks", {
        ...scope, body: { title: `Other column card ${i}`, status: "in_progress", assigneeId: owner.id },
      });
      if (created.status !== 201) throw new Error(describe(created));
    }
    const context = await profile(owner, { timezoneId: "UTC" });
    await context.addCookies([{ name: "tz_offset", value: "0", url: config.appUrl }]);
    const actor = await profile(manager);
    const actorPage = await open(actor, "/");
    const page = await open(context, "/");
    const more = page.getByRole("button", { name: "Load more cards in To Do" });
    check("first page has the full To Do total", await visible(page, "22") &&
      await page.getByText(/^Roadmap verification/).count() === 20);
    const views = page.getByRole("group", { name: "Roadmap view" });
    const chooseView = (name) => views.getByRole("button", { name, exact: true }).press("Enter");
    await chooseView("List");
    await page.getByRole("heading", { name: "To Do (22)" }).waitFor();
    const listContinuation = await more.isVisible();
    await chooseView("Timeline");
    await more.waitFor();
    const timeline = await page.getByText("Roadmap verification 0", { exact: true }).isVisible();
    await chooseView("Gantt");
    const scale = page.getByRole("group", { name: "Gantt time scale" });
    await scale.waitFor();
    const fullGanttCount = await page.getByText("To Do (22)", { exact: true }).isVisible();
    check("List, Timeline and Gantt can continue the roadmap and preserve its full totals",
      listContinuation && timeline && fullGanttCount && await more.isVisible());
    const range = page.getByRole("status", { name: "Displayed Gantt date range" });
    const initialRange = await range.innerText();
    await scale.getByRole("button", { name: "6 months" }).press("Enter");
    const sixMonths = await range.innerText();
    await page.getByRole("button", { name: "Later", exact: true }).press("Enter");
    const laterRange = await range.innerText();
    await page.getByRole("button", { name: "Earlier", exact: true }).press("Enter");
    check("the Gantt scale and range respond to the keyboard and mark the selected scale",
      initialRange !== sixMonths && sixMonths !== laterRange && await range.innerText() === sixMonths &&
      await scale.getByRole("button", { name: "6 months" }).getAttribute("aria-pressed") === "true");
    await page.getByRole("button", { name: "Later", exact: true }).press("Enter");
    await page.getByRole("region", { name: "Gantt roadmap" }).getByRole("button", { name: "Today", exact: true }).press("Enter");
    check("Gantt Today restores the current range using the active scale", await range.innerText() === sixMonths);
    check("the dashboard Gantt rows do not show inactive task buttons",
      await page.getByText("Roadmap verification 0", { exact: true }).first().isVisible() &&
      await page.getByRole("button", { name: "Roadmap verification 0", exact: true }).count() === 0);
    check("Gantt draws an assigned task with a persisted deadline and leaves undated tasks without a bar",
      await page.getByTitle(/^Roadmap verification 0 · due /).isVisible() &&
      await page.getByTitle(/^Roadmap verification 1 · due /).count() === 0);
    await page.setViewportSize({ width: 320, height: 700 });
    const tabsFit = await views.getByRole("button").evaluateAll((buttons) => buttons.every((button) => {
      const rect = button.getBoundingClientRect();
      return rect.left >= 0 && rect.right <= window.innerWidth;
    }));
    check("all four view controls fit at 320 pixels", tabsFit);
    await page.setViewportSize({ width: 1440, height: 900 });
    await chooseView("Board");
    let failedPage = false;
    await page.route("**/dashboard/roadmap?**", (route) => {
      if (failedPage || route.request().method() !== "GET") return route.continue();
      failedPage = true;
      return route.fulfill({
        status: 503,
        headers: { "Access-Control-Allow-Origin": config.appUrl },
        json: { message: "Test outage" },
      });
    });
    await more.focus();
    await page.keyboard.press("Enter");
    const failureVisible = await visible(page, "Test outage");
    const retained = await page.getByText(/^Roadmap verification/).count();
    check("keyboard loads a page and a failed read preserves cards",
      failedPage && failureVisible && retained === 20,
      `Intercepted: ${failedPage}, failure visible: ${failureVisible}, retained cards: ${retained}`);
    const resumed = page.waitForResponse((response) =>
      response.url().includes("/dashboard/roadmap?") && response.request().method() === "GET");
    await more.click();
    const result = await resumed;
    const todo = page.getByRole("group", { name: "To Do", exact: true });
    const lastVisible = await visible(page, "Roadmap verification 21");
    const cardsInColumn = await todo.getByText(/^Roadmap verification/).count();
    check("retry appends the final cards exactly once",
      result.ok() && lastVisible && cardsInColumn === 22,
      `HTTP ${result.status()}, last card visible: ${lastVisible}, cards in column: ${cardsInColumn}`);
    await chooseView("Gantt");
    check("continued pages retain a task deadline for the Gantt chart",
      await page.getByTitle(/^Roadmap verification 21 · due /).waitFor({ timeout: 8000 }).then(() => true).catch(() => false));
    await chooseView("Board");

    const inProgress = page.getByRole("group", { name: "In Progress", exact: true });
    const progressMore = inProgress.getByRole("button", { name: "Load more cards in In Progress" });
    let release;
    let secondPageStarted;
    let duplicateRequests = 0;
    const releasePage = new Promise((resolve) => { release = resolve; });
    const loaded = new Promise((resolve) => { secondPageStarted = resolve; });
    await page.route((url) => url.pathname === "/dashboard/roadmap" && url.searchParams.get("column") === "inprogress", async (route) => {
      duplicateRequests++;
      secondPageStarted();
      await releasePage;
      await route.continue();
    });
    await progressMore.evaluate((button) => {
      button.click();
      button.click();
    });
    try {
      await Promise.race([loaded, page.waitForEvent("close", { timeout: 8000 })]);
      check("rapid second-column activation starts one request and retains the first column",
        !(await progressMore.isEnabled()) && duplicateRequests === 1 && await todo.getByText(/^Roadmap verification/).count() === 22);
    } finally {
      release();
    }
    await inProgress.getByText("Other column card 20", { exact: true }).waitFor();
    check("the continuation appends the other column independently",
      duplicateRequests === 1 && await todo.getByText(/^Roadmap verification/).count() === 22 &&
      await inProgress.getByText(/^Other column card /).count() === 21);

    const filter = page.getByRole("button", { name: "Filter", exact: true });
    const search = page.getByRole("textbox", { name: "Search cards" });
    await page.route((url) => url.pathname === "/dashboard/roadmap" && url.searchParams.get("q") === "verification 21",
      (route) => route.fulfill({
        status: 503, headers: { "Access-Control-Allow-Origin": config.appUrl }, json: { message: "Search test outage" },
      }), { times: 1 });
    await filter.click();
    await search.fill("verification 21");
    await page.getByRole("alert").filter({ hasText: "Search test outage" }).waitFor();
    await page.getByRole("button", { name: "Retry", exact: true }).click();
    await page.waitForFunction(() => document.activeElement?.getAttribute("aria-label") === "Search cards");
    check("filter finds a card beyond the first page", await visible(page, "Roadmap verification 21") &&
      await gone(page.getByText("Roadmap verification 0", { exact: true })));
    check("retry after a failed search restores focus, clears feedback and preserves the query",
      await search.inputValue() === "verification 21" &&
      !(await page.getByRole("alert").filter({ hasText: "Search test outage" }).isVisible()));
    await search.press("Escape");
    check("Escape restores focus to the filter button", await page.getByRole("button", { name: "Filter", exact: true })
      .evaluate((button) => document.activeElement === button));

    const changed = await actorPage.evaluate(async ({ taskId, token, workspace, apiUrl }) => {
      const response = await fetch(`${apiUrl}/tasks/${taskId}`, {
        method: "PATCH",
        headers: { Authorization: `Bearer ${token}`, "x-workspace-id": String(workspace), "Content-Type": "application/json" },
        body: JSON.stringify({ status: "done" }),
      });
      return response.status;
    }, { taskId: cards[21], token: manager.token, workspace: owner.workspaceId, apiUrl: config.apiUrl });
    check("remote task change updates the filtered Done column", changed === 200 &&
      await page.getByRole("group", { name: "Done", exact: true })
        .getByText("Roadmap verification 21", { exact: true }).waitFor({ timeout: 10_000 }).then(() => true).catch(() => false));
    await filter.press("Enter");
    await search.fill("matches no roadmap task");
    await todo.getByText("0", { exact: true }).waitFor();
    check("a search with no matches shows zero totals and no loaded cards",
      await todo.getByText(/^Roadmap verification/).count() === 0 &&
      await inProgress.getByText(/^Other column card /).count() === 0);
    await page.getByRole("button", { name: "Clear filter", exact: true }).press("Enter");
    await todo.getByText("Roadmap verification 0", { exact: true }).waitFor();
    check("clearing the roadmap search restores the cards and returns keyboard focus",
      await filter.evaluate((button) => button === document.activeElement));
    await actor.close();
    await context.close();
  });
}

async function dashboardCalendar() {
  section("Browser: scoped dashboard calendar");
  await scenario("date selection, outage recovery and remote rescheduling", async () => {
    const owner = await register("calendar-owner");
    const manager = await register("calendar-manager");
    await join(owner, manager, "Manager");
    const now = new Date();
    const future = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth() + 1, 15));
    const day = future.toISOString().slice(0, 10);
    const label = new Intl.DateTimeFormat("en-US", { dateStyle: "full", timeZone: "UTC" }).format(future);
    const created = await api("POST", "/tasks", {
      as: owner, ws: owner.workspaceId,
      body: { title: "Calendar navigation verification", dueDate: day, assigneeId: owner.id },
    });
    if (created.status !== 201) throw new Error(describe(created));
    const dense = new Date(Date.UTC(future.getUTCFullYear(), future.getUTCMonth(), 18));
    for (let i = 1; i <= 21; i++) {
      const result = await api("POST", "/tasks", {
        as: owner, ws: owner.workspaceId,
        body: { title: `Dense dashboard event ${i}`, dueDate: dense.toISOString().slice(0, 10), assigneeId: owner.id },
      });
      if (result.status !== 201) throw new Error(describe(result));
    }
    const viewer = await profile(owner, { timezoneId: "UTC", locale: "en-US" });
    await viewer.addCookies([{ name: "tz_offset", value: "0", url: config.appUrl }]);
    const actor = await profile(manager);
    const actorPage = await open(actor, "/");
    const page = await open(viewer, "/");
    await page.getByRole("button", { name: "Next Month" }).click();
    let failed = false;
    await page.route("**/dashboard/calendar?**", (route) => {
      if (failed || route.request().method() !== "GET" || new URL(route.request().url()).searchParams.get("day") !== day) return route.continue();
      failed = true;
      return route.fulfill({
        status: 503, headers: { "Access-Control-Allow-Origin": config.appUrl },
        json: { message: "Calendar test outage" },
      });
    });
    const cell = page.getByRole("button", { name: label });
    await cell.focus();
    await page.keyboard.press("Enter");
    check("next-month date accepts keyboard selection and surfaces failures",
      await visible(page, "Calendar test outage") && (await cell.getAttribute("aria-pressed")) === "true");
    await page.getByRole("button", { name: "Retry schedule" }).click();
    check("calendar retry shows the chosen date's persisted task",
      await visible(page, "Due: Calendar navigation verification"));
    const changed = await actorPage.evaluate(async ({ taskId, token, workspace, apiUrl, dueDate }) => {
      const response = await fetch(`${apiUrl}/tasks/${taskId}`, {
        method: "PATCH",
        headers: { Authorization: `Bearer ${token}`, "x-workspace-id": String(workspace), "Content-Type": "application/json" },
        body: JSON.stringify({ dueDate }),
      });
      return response.status;
    }, {
      taskId: created.body.id, token: manager.token, workspace: owner.workspaceId, apiUrl: config.apiUrl,
      dueDate: new Date(future.getTime() + 86_400_000).toISOString().slice(0, 10),
    });
    check("remote rescheduling removes a task from the selected day",
      changed === 200 && await visible(page, "No events scheduled for this day"));
    const denseLabel = new Intl.DateTimeFormat("en-US", { dateStyle: "full", timeZone: "UTC" }).format(dense);
    await page.getByRole("button", { name: denseLabel, exact: true }).press("Enter");
    const moreEvents = page.getByRole("button", { name: "Load more events", exact: true });
    const calendar = page.getByRole("region", { name: "Dashboard calendar" });
    const events = calendar.getByText(/^Due: Dense dashboard event /);
    await moreEvents.waitFor();
    const initialEvents = await events.count();
    check("a dense selected day displays one bounded page", initialEvents === 20, String(initialEvents));
    const continuation = page.waitForResponse((response) => {
      const url = new URL(response.url());
      return url.pathname === "/dashboard/calendar" && url.searchParams.has("cursor");
    });
    await moreEvents.press("Enter");
    const continuationResponse = await continuation;
    const lastPage = await continuationResponse.json();
    await calendar.getByText(lastPage.events[0].title, { exact: true }).waitFor();
    const visibleEvents = await events.allTextContents();
    check("keyboard continuation displays every dense-day event exactly once",
      visibleEvents.length === 21 && new Set(visibleEvents).size === 21, JSON.stringify({ count: visibleEvents.length, returned: lastPage.events.length }));
    const rescheduledKey = new Date(future.getTime() + 86_400_000).toISOString().slice(0, 10);
    const rescheduledLabel = new Intl.DateTimeFormat("en-US", { dateStyle: "full", timeZone: "UTC" })
      .format(new Date(future.getTime() + 86_400_000));
    let release;
    let responseCaptured;
    let responseSettled;
    const waitForRelease = new Promise((resolve) => { release = resolve; });
    const held = new Promise((resolve) => { responseCaptured = resolve; });
    const settled = new Promise((resolve) => { responseSettled = resolve; });
    const pattern = `**/dashboard/calendar?day=${rescheduledKey}&**`;
    await page.route(pattern, async (route) => {
      const response = await route.fetch();
      responseCaptured(response.status());
      await waitForRelease;
      await route.fulfill({ response }).catch(() => {
        // Changing days aborts requests for the old selection.
      });
      responseSettled();
    }, { times: 1 });
    await calendar.getByRole("button", { name: rescheduledLabel, exact: true }).press("Enter");
    try {
      const fetchedPriorDay = await Promise.race([held, page.waitForEvent("close", { timeout: 8000 }).then(() => 0)]);
      const expected = page.waitForRequest((request) => new URL(request.url()).searchParams.get("day") === dense.toISOString().slice(0, 10));
      await calendar.getByRole("button", { name: denseLabel, exact: true }).press("Enter");
      await expected;
      await moreEvents.waitFor();
      check("rapid date selection starts a separate request while the previous result is held", fetchedPriorDay === 200);
    } finally {
      release();
    }
    await settled;
    check("an obsolete calendar response cannot restore another day's task",
      await calendar.getByRole("button", { name: denseLabel, exact: true }).getAttribute("aria-pressed") === "true" &&
      await calendar.getByText("Due: Calendar navigation verification", { exact: true }).count() === 0 &&
      await events.count() === 20);
    await page.getByRole("button", { name: "Previous Month" }).click();
    await page.getByRole("button", { name: "Today", exact: true }).click();
    const todayLabel = new Intl.DateTimeFormat("en-US", { dateStyle: "full", timeZone: "UTC" }).format(now);
    check("Today restores date selection",
      (await page.getByRole("button", { name: todayLabel }).getAttribute("aria-pressed")) === "true");
    const first = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), 1));
    const adjacent = first.getUTCDay() === 1
      ? new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth() + 1, 1))
      : new Date(first.getTime() - 86_400_000);
    const adjacentLabel = new Intl.DateTimeFormat("en-US", { dateStyle: "full", timeZone: "UTC" }).format(adjacent);
    const adjacentDate = page.getByRole("button", { name: adjacentLabel, exact: true });
    const contrast = await adjacentDate.evaluate((button) => {
      const canvas = document.createElement("canvas");
      canvas.width = 1;
      canvas.height = 1;
      const paint = canvas.getContext("2d");
      paint.fillStyle = getComputedStyle(button).color;
      paint.fillRect(0, 0, 1, 1);
      const [r, g, b] = [...paint.getImageData(0, 0, 1, 1).data].map((channel) => {
        const value = channel / 255;
        return value <= 0.04045 ? value / 12.92 : ((value + 0.055) / 1.055) ** 2.4;
      });
      return 1.05 / (0.2126 * r + 0.7152 * g + 0.0722 * b + 0.05);
    });
    await adjacentDate.press("Enter");
    check("adjacent-month dates meet text contrast and accept keyboard selection",
      contrast >= 4.5 && await adjacentDate.getAttribute("aria-pressed") === "true", String(contrast));
    const fullCalendar = calendar.getByRole("link", { name: "View full calendar" });
    await calendar.getByRole("table").getByRole("button").last().focus();
    await page.keyboard.press("Tab");
    check("the full calendar shortcut indicates keyboard focus",
      await fullCalendar.evaluate((link) => link.matches(":focus-visible") && getComputedStyle(link).outlineStyle !== "none"));
    await fullCalendar.press("Enter");
    await page.waitForURL(`${config.appUrl}/calendar`);
    check("the Dashboard shortcut opens the full calendar", new URL(page.url()).pathname === "/calendar");
    await viewer.close();
    await actor.close();
  });
}

async function dashboardVisibility() {
  section("Browser: Dashboard metrics and assignment visibility");
  await scenario("owner and member see accurate data through task reassignment", async () => {
    const owner = await register("dashboardmetricowner", { name: "Dashboard Owner" });
    const member = await register("dashboardmetricmember", { name: "Dashboard Member" });
    await join(owner, member);
    const ws = owner.workspaceId;
    const today = new Date().toISOString().slice(0, 10);
    const create = async (title, assigneeId) => {
      const result = await api("POST", "/tasks", { as: owner, ws, body: { title, status: "in_progress", assigneeId, dueDate: today } });
      if (result.status !== 201) throw new Error(describe(result));
      return result.body.id;
    };
    const moved = await create("Assigned dashboard task", member.id);
    await create("Owner-only dashboard task", owner.id);
    const ownerContext = await profile(owner, { timezoneId: "UTC" });
    const memberContext = await profile({ ...member, workspaceId: ws }, { timezoneId: "UTC" });
    for (const context of [ownerContext, memberContext]) {
      await context.addCookies([{ name: "tz_offset", value: "0", url: config.appUrl }]);
    }
    try {
      const ownerPage = await open(ownerContext, "/");
      const memberPage = await open(memberContext, "/");
      const task = "Assigned dashboard task";
      const metric = (page, label, value) => page.getByText(label, { exact: true })
        .locator("..").filter({ has: page.getByText(String(value), { exact: true }) }).first();
      const ownerLoad = ownerPage.getByRole("listitem").filter({ hasText: "Dashboard Owner" });
      const memberLoad = memberPage.getByRole("listitem").filter({ hasText: "Dashboard Member" });
      const memberCard = memberPage.getByRole("group", { name: "In Progress", exact: true }).getByText(task, { exact: true });
      await memberCard.waitFor();
      await metric(ownerPage, "Tasks Due Today", 1).waitFor();
      await metric(memberPage, "Tasks Due Today", 1).waitFor();
      const ownerRoadmap = ownerPage.getByRole("group", { name: "In Progress", exact: true });
      const initial = {
        ownerProgress: await metric(ownerPage, "In Progress", 1).isVisible(),
        memberProgress: await metric(memberPage, "In Progress", 1).isVisible(),
        ownerLoad: await ownerLoad.filter({ hasText: "1 open" }).isVisible(),
        memberLoad: await memberLoad.filter({ hasText: "1 open" }).isVisible(),
        ownerTeamWorkload: await ownerPage.getByRole("listitem").filter({ hasText: "Dashboard Member" })
          .filter({ hasText: "1 open" }).isVisible(),
        ownerRoadmapIsPersonal: (await ownerRoadmap.getByText(task, { exact: true }).count()) === 0,
        ownerSeesOwn: await ownerRoadmap.getByText("Owner-only dashboard task", { exact: true }).isVisible(),
        memberHidesOwnerTask: (await memberPage.getByText("Owner-only dashboard task", { exact: true }).count()) === 0,
      };
      check("both roadmaps and summaries reflect personal assignments while owner workload covers the team",
        Object.values(initial).every(Boolean), JSON.stringify(initial));

      const mutation = await ownerPage.evaluate(async ({ apiUrl, ws, taskId, assigneeId }) => {
        const result = await fetch(`${apiUrl}/tasks/${taskId}`, {
          method: "PATCH",
          headers: { "Content-Type": "application/json", "x-workspace-id": String(ws) },
          body: JSON.stringify({ assigneeId }),
        });
        return result.status;
      }, { apiUrl: config.apiUrl, ws, taskId: moved, assigneeId: owner.id });
      const persisted = await api("GET", `/tasks/${moved}`, { as: owner, ws });
      const denied = await api("GET", `/tasks/${moved}`, { as: member, ws });
      await memberCard.waitFor({ state: "hidden" });
      await metric(memberPage, "Tasks Due Today", 0).waitFor();
      await ownerLoad.filter({ hasText: "2 open" }).waitFor();
      await ownerRoadmap.getByText(task, { exact: true }).waitFor();
      check("reassignment refreshes workload and removes the previous assignee's records",
        mutation === 200 && persisted.status === 200 && persisted.body.assigneeId === owner.id && denied.status === 404 &&
        await metric(ownerPage, "Tasks Due Today", 2).isVisible() && await memberLoad.filter({ hasText: "0 open" }).isVisible());
      const completed = await api("PATCH", `/tasks/${moved}`, { as: owner, ws, body: { status: "done" } });
      const done = ownerPage.getByRole("group", { name: "Done", exact: true }).getByText(task, { exact: true });
      await done.waitFor();
      await metric(ownerPage, "Completed", 1).waitFor();
      await ownerLoad.filter({ hasText: "1 open" }).waitFor();
      const report = await api("GET", "/reports/dashboard?range=Today&tzOffset=0", { as: owner, ws });
      check("completion agrees across Dashboard totals, workload, roadmap and Reports",
        completed.status === 200 && completed.body.status === "done" && report.status === 200 &&
        report.body.kpis.completionRate === 50 &&
        await metric(ownerPage, "Tasks Due Today", 1).isVisible() &&
        await ownerPage.getByText(`completed task "${task}"`, { exact: false }).first().isVisible());
      const accessibleActivity = ownerPage.getByRole("table", { name: "Task activity by day" });
      const counts = await accessibleActivity.getByRole("row").last().getByRole("cell").allTextContents();
      check("the activity chart exposes exact completion and in-progress counts as a table",
        await accessibleActivity.getByRole("row").count() === 8 &&
        counts.join(",") === "1,1,0");
      const removed = await api("DELETE", `/tasks/${moved}`, { as: owner, ws });
      await done.waitFor({ state: "hidden" });
      await metric(ownerPage, "Completed", 0).waitFor();
      const reportAfterDelete = await api("GET", "/reports/dashboard?range=Today&tzOffset=0", { as: owner, ws });
      check("deletion removes the card, its live activity and the completed count",
        removed.status === 200 && reportAfterDelete.status === 200 && reportAfterDelete.body.kpis.completionRate === 0 &&
        await ownerPage.getByText(`completed task "${task}"`, { exact: false }).count() === 0);
    } finally {
      await ownerContext.close();
      await memberContext.close();
    }
  });
}

async function dashboardWorkspaceSwitch() {
  section("Browser: Dashboard workspace isolation");
  await scenario("a held workspace refresh leaves no dashboard values from the previous workspace", async () => {
    const user = await register("dashboardworkspaces");
    const other = await api("POST", "/workspaces", { as: user, body: { name: "Dashboard Destination" } });
    if (other.status !== 201) throw new Error(describe(other));
    const home = await api("GET", "/workspaces", { as: user });
    const previous = home.body.find((workspace) => workspace.id === user.workspaceId);
    if (!previous) throw new Error("The starting workspace was not present");
    const today = new Date().toISOString().slice(0, 10);
    for (const [ws, title] of [[user.workspaceId, "Starting workspace task"], [other.body.id, "Destination workspace task"]]) {
      const created = await api("POST", "/tasks", { as: user, ws, body: { title, assigneeId: user.id, dueDate: today } });
      if (created.status !== 201) throw new Error(describe(created));
    }
    const context = await profile(user, { timezoneId: "UTC" });
    await context.addCookies([{ name: "tz_offset", value: "0", url: config.appUrl }]);
    try {
      const page = await open(context, "/");
      const main = page.getByRole("main");
      const summary = main.getByText("Tasks Due Today", { exact: true });
      const oldTask = main.getByRole("group", { name: "To Do", exact: true }).getByText("Starting workspace task", { exact: true });
      await oldTask.waitFor();
      await summary.waitFor();
      let release;
      let started;
      const hold = new Promise((resolve) => { release = resolve; });
      const firstRefresh = new Promise((resolve) => { started = resolve; });
      await page.route((url) => url.origin === config.appUrl && url.pathname === "/", async (route) => {
        if (route.request().headers().rsc !== "1") return route.fallback();
        started();
        const response = await route.fetch();
        await hold;
        await route.fulfill({ response });
      });
      const target = page.waitForRequest((request) => {
        const url = new URL(request.url());
        return url.origin === config.appUrl && url.pathname === "/" && request.headers().rsc === "1";
      });
      await page.getByRole("button", { name: new RegExp(previous.name.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")) }).first().click();
      await page.getByRole("button", { name: /Dashboard Destination/ }).click();
      try {
        await target;
        await firstRefresh;
        await main.getByRole("status").filter({ hasText: "Loading dashboard" }).waitFor();
        check("a slow switch hides the previous roadmap and summary immediately",
          await oldTask.count() === 0 && await summary.count() === 0);
      } finally {
        release();
      }
      await main.getByRole("group", { name: "To Do", exact: true }).getByText("Destination workspace task", { exact: true }).waitFor();
      check("the new workspace view contains only the destination task",
        await oldTask.count() === 0 && await summary.isVisible());
    } finally {
      await context.close();
    }
  });
}

async function dashboardNavigation() {
  section("Browser: Dashboard navigation and empty widgets");
  await scenario("owner shortcuts and preview links lead to their existing destinations", async () => {
    const owner = await register("dashboardnavigation");
    const context = await profile(owner, { viewport: { width: 390, height: 844 }, timezoneId: "UTC" });
    await context.addCookies([{ name: "tz_offset", value: "0", url: config.appUrl }]);
    try {
      const page = await open(context, "/");
      const main = page.getByRole("main");
      await main.getByText("No task activity recorded this week", { exact: true }).waitFor();
      const emptyWidgets = [
        "No task activity recorded this week",
        "No project progress data",
        "No recent activity",
        "No upcoming events",
      ];
      for (const text of emptyWidgets) await main.getByText(text, { exact: true }).first().waitFor();
      const summary = main.getByText("Tasks Due Today", { exact: true }).locator("..");
      check("an empty workspace shows a zero and useful widget states", await summary.getByText("0", { exact: true }).isVisible());
      const destinations = [
        ["Open team chat", "/chat"],
        ["Schedule a meeting", "/meetings"],
        ["Go to boards", "/boards"],
        ["Browse files", "/files"],
        ["Calendar", "/calendar"],
        ["View all", "/calendar"],
        ["View all", "/files"],
        ["View all", "/reports"],
      ];
      for (const [label, destination] of destinations) {
        const link = main.getByRole("link", { name: label, exact: true })
          .and(main.locator(`a[href="${destination}"]`));
        await link.press("Enter");
        await page.waitForURL(config.appUrl + destination);
        check(`keyboard activation opens ${destination} from ${label}`, new URL(page.url()).pathname === destination);
        await page.goto(config.appUrl + "/", { waitUntil: "domcontentloaded" });
      }
    } finally {
      await context.close();
    }
  });
}

async function dashboardPreviews() {
  section("Browser: Dashboard preview scope");
  await scenario("upcoming meetings and workspace files reflect persisted visibility", async () => {
    const owner = await register("dashboardpreviewowner");
    const member = await register("dashboardpreviewmember");
    await join(owner, member);
    const scope = { as: owner, ws: owner.workspaceId };
    const now = Date.now();
    const meeting = await api("POST", "/meetings", {
      ...scope,
      body: { title: "Owner Dashboard meeting", startTime: new Date(now + 3_600_000).toISOString(), endTime: new Date(now + 7_200_000).toISOString() },
    });
    if (meeting.status !== 201) throw new Error(describe(meeting));
    const content = Buffer.from("%PDF-1.4\nDashboard preview fixture\n");
    const upload = await api("GET", `/files/upload-url?${new URLSearchParams({
      filename: "dashboard-preview.pdf", contentType: "application/pdf", size: String(content.length),
    })}`, scope);
    if (upload.status !== 200) throw new Error(describe(upload));
    const stored = await fetch(upload.body.uploadUrl, {
      method: "PUT", body: content, headers: { "Content-Type": "application/pdf" },
    });
    if (!stored.ok) throw new Error(`Local preview file upload failed (${stored.status})`);
    const file = await api("POST", "/files", {
      ...scope, body: { name: "dashboard-preview.pdf", storageKey: upload.body.storageKey },
    });
    if (file.status !== 201) throw new Error(describe(file));
    const ownerContext = await profile(owner, { timezoneId: "UTC" });
    const memberContext = await profile({ ...member, workspaceId: owner.workspaceId }, { timezoneId: "UTC" });
    try {
      const ownerPage = await open(ownerContext, "/");
      const memberPage = await open(memberContext, "/");
      const name = "dashboard-preview.pdf";
      await ownerPage.getByText(name, { exact: true }).waitFor();
      await memberPage.getByText(name, { exact: true }).waitFor();
      const privateTitle = "Owner Dashboard meeting";
      const ownerPreview = ownerPage.getByText(privateTitle, { exact: true });
      const denied = await api("GET", `/meetings/${meeting.body.id}`, { as: member, ws: owner.workspaceId });
      check("both members see workspace files while only the organizer sees the private meeting preview",
        await ownerPreview.count() >= 2 && (denied.status === 403 || denied.status === 404) &&
        await memberPage.getByText(privateTitle, { exact: true }).count() === 0);
      const deletedFile = await api("DELETE", `/files/${file.body.id}`, scope);
      const deletedMeeting = await api("DELETE", `/meetings/${meeting.body.id}`, scope);
      await ownerPage.reload();
      await ownerPage.getByText("No recent files", { exact: true }).waitFor();
      check("Dashboard previews reflect persisted file and meeting deletion after reload",
        deletedFile.status === 200 && deletedMeeting.status === 200 && await ownerPreview.count() === 0);
    } finally {
      await ownerContext.close();
      await memberContext.close();
    }
  });
}

async function work() {
  section("Browser: boards, documents and permissions");
  await scenario("live boards", async () => {
    const owner = await register("uiboard");
    const longTitle = `A very long board title that keeps going ${"and going ".repeat(12)}`.trim().slice(0, 150);
    const board = await api("POST", "/boards", { as: owner, ws: owner.workspaceId, body: { title: longTitle } });
    const context = await profile(owner);
    const page = await open(context, `/boards?id=${board.body.id}`);
    const tab = page.getByRole("button", { name: "Board", exact: true }).first();
    check("board loads", await tab.waitFor({ timeout: 8000 }).then(() => true).catch(() => false));
    const cut = await cutOffElements(page);
    check("a long title doesn't push things off screen", cut.length === 0 && ((await tab.boundingBox())?.x ?? 9999) < 1440, cut.join("; "));
    await sleep(800);
    const added = await api("POST", "/tasks", {
      as: owner,
      ws: owner.workspaceId,
      body: { title: "Card added by a teammate", boardId: board.body.id, boardListId: board.body.lists[0].id },
    });
    check("a teammate's card appears without reloading", added.status === 201 && (await visible(page, "Card added by a teammate")), describe(added));
    await api("POST", `/boards/${board.body.id}/lists`, { as: owner, ws: owner.workspaceId, body: { title: "Parking lot" } });
    check("a teammate's column appears without reloading", await visible(page, "Parking lot"));
    await api("DELETE", `/tasks/${added.body.id}`, { as: owner, ws: owner.workspaceId });
    check("a deleted card disappears", await gone(page.getByText("Card added by a teammate")));
    await context.close();
  });

  await scenario("project task changes reach an open page", async () => {
    const owner = await register("uiprojectlive");
    const workspaceId = owner.workspaceId;
    const project = await api("POST", "/projects", { as: owner, ws: workspaceId, body: { name: "Live project" } });
    const context = await profile(owner);
    const page = await open(context, `/projects/${project.body.id}`);
    try {
      await page.getByRole("button", { name: "List", exact: true }).click();
      await page.waitForFunction(() => document.body.textContent?.includes("No tasks"));
      const created = await api("POST", "/tasks", {
        as: owner, ws: workspaceId, body: { title: "Live project task", projectId: project.body.id },
      });
      check("open project list shows a remotely created task", created.status === 201 && await visible(page, "Live project task"), describe(created));
      await api("PATCH", `/tasks/${created.body.id}`, {
        as: owner, ws: workspaceId, body: { title: "Updated live task", status: "done" },
      });
      check("open project list shows a remote edit", await visible(page, "Updated live task"));
      await api("DELETE", `/tasks/${created.body.id}`, { as: owner, ws: workspaceId });
      check("open project list removes a deleted task", await gone(page.getByText("Updated live task")));
    } finally {
      await context.close();
    }
  });

  await scenario("documents", async () => {
    const owner = await register("uidocs");
    const doc = await api("POST", "/documents", { as: owner, ws: owner.workspaceId, body: { title: "Shared plan", content: "first version" } });
    const context = await profile(owner);
    const page = await open(context, "/documents");
    const editor = page.locator("textarea").first();
    await editor.waitFor();
    await sleep(300);
    // Someone else saves while this editor still has the old version.
    await api("PATCH", `/documents/${doc.body.id}`, { as: owner, ws: owner.workspaceId, body: { content: "their version" } });
    await editor.fill("my version");
    check("edit conflict is reported", await visible(page, /Someone else saved this document/));
    check("nothing was overwritten", (await api("GET", `/documents/${doc.body.id}`, { as: owner, ws: owner.workspaceId })).body.content === "their version");
    await page.getByRole("button", { name: "Save mine over it" }).click();
    check("the user can keep their text", await page.waitForFunction(() => document.body.innerText.includes("Saved"), null, { timeout: 8000 }).then(() => true).catch(() => false));
    check("…and it is saved", (await api("GET", `/documents/${doc.body.id}`, { as: owner, ws: owner.workspaceId })).body.content === "my version");

    // Connection lost mid-edit, then the tab closes.
    await sleep(300);
    await page.route(`${config.apiUrl}/documents/**`, (route) => route.abort());
    await editor.fill("written while offline");
    check("failed save says so", await visible(page, /Not saved/));
    await page.unroute(`${config.apiUrl}/documents/**`);
    page.on("dialog", (d) => d.accept());
    await page.reload();
    const restore = page.getByRole("button", { name: "Restore my changes" });
    check("unsaved text is offered back", await restore.waitFor({ timeout: 8000 }).then(() => true).catch(() => false));
    await restore.click();
    await editor.waitFor();
    check("restored text is in the editor", (await editor.inputValue()) === "written while offline", await editor.inputValue());
    const saved = await page
      .waitForFunction(() => document.body.innerText.includes("Saved"), null, { timeout: 8000 })
      .then(() => true)
      .catch(() => false);
    check("restored text saves", saved && (await api("GET", `/documents/${doc.body.id}`, { as: owner, ws: owner.workspaceId })).body.content === "written while offline");
    await context.close();
  });

  await scenario("what each role sees", async () => {
    const owner = await register("uirole");
    const employee = await register("uiemployee", { name: "Eve Employee" });
    await join(owner, employee);
    const ws = owner.workspaceId;
    await api("POST", "/documents", { as: owner, ws, body: { title: "Owner's doc", content: "x" } });
    const context = await profile({ ...employee, workspaceId: ws });

    const meetings = await open(context, "/meetings");
    check("employees can schedule meetings", await meetings.getByRole("button", { name: /Schedule/ }).first().waitFor({ timeout: 8000 }).then(() => true).catch(() => false));
    const docs = await open(context, "/documents");
    await visible(docs, "Owner's doc");
    check("no delete button on someone else's document", !(await docs.getByRole("button", { name: "Delete document" }).isVisible()));

    const home = await open(context, "/");
    await home.getByRole("button", { name: /Normal Employee/ }).first().click();
    check("members can leave from the workspace menu", await visible(home, "Leave this workspace"));
    await context.close();

    const ownerCtx = await profile(owner);
    const settings = await open(ownerCtx, "/workspaces/settings");
    await settings.getByRole("button", { name: "General" }).click();
    check("owners can transfer ownership", await visible(settings, "Transfer ownership"));
    check("the new owner can be chosen", await settings.getByLabel("New owner").getByRole("option", { name: /Eve Employee/ }).count().then((n) => n === 1));
    await ownerCtx.close();
  });
}

async function outages() {
  section("Browser: when the API fails");
  await scenario("page requests failing", async () => {
    const owner = await register("uioutage");
    const context = await profile(owner);
    const pages = [
      ["/boards", "/boards"],
      ["/documents", "/documents"],
      ["/files", "/files"],
      ["/meetings", "/meetings"],
      ["/projects", "/projects"],
      ["/sprints", "/sprints"],
      ["/teams", `/workspaces/${owner.workspaceId}/members`],
      ["/reports", "/reports/dashboard"],
    ];
    for (const [route, endpoint] of pages) {
      const page = await context.newPage();
      const pattern = (url) => url.origin === config.apiUrl && url.pathname === endpoint;
      await page.route(pattern, (r) => r.fulfill({ status: 500, contentType: "application/json", body: JSON.stringify({ statusCode: 500, message: "Internal server error" }) }));
      await page.goto(config.appUrl + route);
      const retry = page.getByRole("button", { name: "Try again" });
      const shown = await retry.first().waitFor({ timeout: 8000 }).then(() => true).catch(() => false);
      check(`${route} shows an error with a retry, not an empty list`, shown);
      if (shown) {
        await page.unroute(pattern);
        await retry.first().click();
        check(`${route} recovers on retry`, await gone(retry));
      }
      await page.close();
    }
  });

  await scenario("API unreachable", async () => {
    const owner = await register("uidown");
    const context = await profile(owner);
    const page = await context.newPage();
    const pattern = (url) => url.origin === config.apiUrl;
    await page.route(pattern, (r) => r.abort());
    await page.goto(`${config.appUrl}/boards`);
    check("says the server can't be reached", await visible(page, /couldn't reach the server/));
    const retry = page.getByRole("button", { name: "Retry" });
    check("offers a retry", await retry.waitFor({ timeout: 5000 }).then(() => true).catch(() => false));
    await page.unroute(pattern);
    await retry.click();
    check("recovers when the server is back", await gone(page.getByText(/couldn't reach the server/)));
    check("the page finishes loading", await visible(page, /No boards yet/));
    await context.close();
  });
}

async function serverRendered(fixture) {
  section("Browser: server-rendered dashboard");
  await scenario("API down during server rendering", async () => {
    const u = await register("uissr");
    const context = await profile(u);
    const page = await context.newPage();
    const errors = [];
    page.on("pageerror", (error) => errors.push(error.message));
    const hydrated = page.waitForRequest((request) => new URL(request.url()).pathname === "/workspaces");
    await page.goto(config.outageAppUrl + "/", { waitUntil: "domcontentloaded" });
    await hydrated;
    const retry = page.getByRole("button", { name: "Try again" });
    check("the dashboard says it couldn't load, with a retry", await retry.waitFor({ timeout: 10_000 }).then(() => true).catch(() => false));
    check("a signed-in person isn't sent to sign-in during an outage", !page.url().includes("/login"), page.url());
    check("it doesn't show empty widgets as if there were no data", !(await visible(page, /No task activity recorded/, 1000)));
    check("no page crash", errors.length === 0, errors.join(" | "));
    const reloadFailedDashboard = page.waitForRequest((request) => request.headers().rsc === "1" &&
      new URL(request.url()).origin === config.outageAppUrl);
    await retry.press("Enter");
    await reloadFailedDashboard;
    check("keyboard retry reloads the failed Dashboard without showing fabricated data",
      await retry.isVisible() && !(await page.getByText("Tasks Due Today", { exact: true }).isVisible()));
    const created = await api("POST", "/tasks", {
      as: u, ws: u.workspaceId, body: { title: "Dashboard outage recovery task", assigneeId: u.id },
    });
    if (created.status !== 201) throw new Error(describe(created));
    if (!fixture.setDashboardUpstreamAvailable) throw new Error("Dashboard upstream fixture is missing");
    fixture.setDashboardUpstreamAvailable(true);
    try {
      await retry.press("Enter");
      await page.getByRole("group", { name: "To Do", exact: true })
        .getByText("Dashboard outage recovery task", { exact: true }).waitFor();
      check("restoring the upstream and retrying shows the saved task",
        !(await retry.isVisible()) && new URL(page.url()).origin === config.outageAppUrl);
    } finally {
      fixture.setDashboardUpstreamAvailable(false);
    }
    await context.close();
  });

  await scenario("workspace they no longer belong to", async () => {
    const owner = await register("uistaleowner");
    const member = await register("uistalemember", { name: "Rae Removed" });
    await join(owner, member);
    await api("DELETE", `/workspaces/${owner.workspaceId}/members/${member.id}`, { as: owner });
    const context = await profile({ ...member, workspaceId: owner.workspaceId });
    const page = await open(context, "/");
    check("the page moves them to a workspace they're in", await visible(page, /Tasks Due Today/, 15_000));
    check("nothing from the old workspace is left selected", await page.waitForFunction((id) => localStorage.getItem("active_workspace_id") === String(id), member.workspaceId, { timeout: 8000 }).then(() => true).catch(() => false));
    check("no error is left on screen", !(await visible(page, /could not be loaded/, 1000)));
    check("no page crash", page.errors.length === 0, page.errors.join(" | "));
    await context.close();
  });
}

async function timeZones() {
  section("Browser: time zones");
  await scenario("same meeting in two zones", async () => {
    const owner = await register("uitz");
    const created = await api("POST", "/meetings", {
      as: owner,
      ws: owner.workspaceId,
      body: { title: "Across zones", startTime: "2026-12-15T04:30:00Z", endTime: "2026-12-15T05:30:00Z" },
    });
    check("meeting created", created.status === 201, describe(created));
    for (const [timezoneId, expected] of [["Asia/Kolkata", /10:00\s*AM/i], ["America/Los_Angeles", /8:30\s*PM/i]]) {
      const context = await profile(owner, { timezoneId, locale: "en-US" });
      const page = await open(context, "/meetings");
      check(`${timezoneId}: meeting at the local time`, await visible(page, expected));

      const home = await context.newPage();
      let renders = 0;
      home.on("request", (r) => {
        if (new URL(r.url()).pathname === "/" && r.url().startsWith(config.appUrl)) renders += 1;
      });
      await home.goto(config.appUrl + "/");
      await home.waitForLoadState("networkidle").catch(() => {});
      await sleep(1500);
      const offset = (await context.cookies(config.appUrl)).find((c) => c.name === "tz_offset")?.value;
      const expectedOffset = await home.evaluate(() => String(-new Date().getTimezoneOffset()));
      check(`${timezoneId}: browser's offset reaches the server`, offset === expectedOffset, `${offset} vs ${expectedOffset}`);
      check(`${timezoneId}: first visit re-renders at most once`, renders <= 3, `${renders} renders`);
      await context.close();
    }
  });
}

async function boardAccessLoss({ databaseUrl }) {
  section("Browser: live board privacy");
  await scenario("an open board is cleared when its viewer loses access", async () => {
    const owner = await register("uiprivacyowner");
    const viewer = await register("uiprivacyviewer");
    await join(owner, viewer);
    const ws = owner.workspaceId;
    const role = await roleIdOf(owner, "Normal Employee", ws);
    const { execFileSync } = await import("node:child_process");
    execFileSync("psql", [databaseUrl, "-q", "-v", "ON_ERROR_STOP=1", "-c",
      `UPDATE workspace_roles SET permissions = permissions - 'boards:read_all' WHERE id = ${Number(role)}`],
    { stdio: "ignore" });
    const title = "Board whose privacy changes";
    const created = await api("POST", "/boards", { as: owner, ws, body: { title } });
    if (created.status !== 201) throw new Error("Could not create the privacy fixture");
    const boardId = created.body.id;
    const context = await profile({ ...viewer, workspaceId: ws });
    try {
      const page = await context.newPage();
      const subscribe = new Promise((resolve) => {
        const seeAdmission = (payload) => {
          if (String(payload).includes('"presence_snapshot"')) resolve(true);
        };
        page.on("websocket", (socket) => {
          if (socket.url().includes("/socket.io/")) {
            socket.on("framereceived", ({ payload }) => seeAdmission(payload));
          }
        });
        page.on("response", (response) => {
          const url = new URL(response.url());
          if (url.pathname.startsWith("/socket.io/") && url.searchParams.get("transport") === "polling") {
            void response.text().then(seeAdmission, () => undefined);
          }
        });
      });
      await page.goto(`${config.appUrl}/boards?id=${boardId}`);
      const boardTitle = page.getByRole("button", { name: title, exact: true });
      await boardTitle.waitFor();
      check("the restricted viewer initially sees the public board",
        (await api("GET", `/boards/${boardId}`, { as: viewer, ws })).status === 200);
      let admissionTimeout;
      try {
        await Promise.race([subscribe, new Promise((_, reject) => {
          admissionTimeout = setTimeout(() => reject(new Error("Socket admission was not observed")), 10_000);
        })]);
      } finally {
        clearTimeout(admissionTimeout);
      }
      const invalidated = page.waitForResponse((response) => new URL(response.url()).pathname === "/boards");
      const updated = await api("PATCH", `/boards/${boardId}`, { as: owner, ws, body: { isPrivate: true } });
      if (updated.status !== 200) throw new Error("Could not change board privacy");
      await invalidated;
      await boardTitle.waitFor({ state: "hidden" });
      check("the open board disappears after privacy changes without a reload",
        (await api("GET", `/boards/${boardId}`, { as: viewer, ws })).status === 404 &&
        (await api("GET", `/boards/${boardId}`, { as: owner, ws })).status === 200);
    } finally {
      await context.close();
    }
  });
}

async function verifyEmailPage({ databaseUrl }) {
  section("Browser: verification page");
  await scenario("verification announcements, recovery and navigation", async () => {
    const user = await register("uiverificationpage");
    const link = await waitForLink(user.email, "/verify-email");
    const pathname = `/verify-email?token=${encodeURIComponent(tokenFromLink(link))}`;
    const context = await profile(undefined, { viewport: { width: 320, height: 640 } });
    try {
      const page = await open(context, "/verify-email");
      await page.getByRole("alert").filter({ hasText: /link is incomplete/ }).waitFor();
      let requests = 0;
      let failure;
      const failureSent = new Promise((resolve) => { failure = resolve; });
      await page.route("**/auth/verify-email", async (route) => {
        requests++;
        await page.getByRole("status").filter({ hasText: /Confirming your email address/ }).waitFor();
        const contained = (await cutOffElements(page)).length === 0;
        await route.abort("internetdisconnected");
        failure(contained);
      }, { times: 1 });
      await page.goto(config.appUrl + pathname);
      await page.getByRole("alert").filter({ hasText: /couldn't reach the server/ }).waitFor();
      check("verification reports an interrupted request and fits a narrow screen",
        await failureSent && requests === 1);
      await page.reload();
      await page.getByRole("status").filter({ hasText: /email address is verified/ }).waitFor();
      check("retrying the same link after interruption verifies the account",
        (await api("GET", "/auth/me", { as: user })).body?.emailVerified === true);
      check("the verified page fits a narrow viewport", (await cutOffElements(page)).length === 0);
      const signIn = page.getByRole("link", { name: "Sign in", exact: true });
      const contrast = await signIn.evaluate((element) => {
        const canvas = document.createElement("canvas");
        canvas.width = canvas.height = 1;
        const color = canvas.getContext("2d", { willReadFrequently: true });
        const luminance = (paint) => {
          color.clearRect(0, 0, 1, 1);
          color.fillStyle = paint;
          color.fillRect(0, 0, 1, 1);
          const [r, g, b] = color.getImageData(0, 0, 1, 1).data;
          const linear = (channel) => channel <= 10.31475 ? channel / 3294.6 : ((channel / 255 + 0.055) / 1.055) ** 2.4;
          return 0.2126 * linear(r) + 0.7152 * linear(g) + 0.0722 * linear(b);
        };
        const style = getComputedStyle(element);
        const gradient = [style.getPropertyValue("--tw-gradient-from"), style.getPropertyValue("--tw-gradient-to")];
        if (!gradient.every((stop) => stop && CSS.supports("color", stop))) return 0;
        const foreground = luminance(style.color);
        return Math.min(...gradient.map((stop) => {
          const background = luminance(stop);
          return (Math.max(foreground, background) + 0.05) / (Math.min(foreground, background) + 0.05);
        }));
      });
      check("the call-to-action text meets 4.5:1 against both gradient endpoints",
        contrast >= 4.5, String(contrast));
      const logo = page.getByRole("link", { name: "nannex", exact: true });
      await page.keyboard.press("Tab");
      check("the logo is first in the keyboard order",
        await logo.evaluate((element) => element.matches(":focus-visible") &&
          getComputedStyle(element).outlineStyle !== "none"));
      await page.keyboard.press("Tab");
      check("the signed-out verification link receives keyboard focus",
        await signIn.evaluate((element) => element.matches(":focus-visible") &&
          getComputedStyle(element).outlineStyle !== "none"));
      await page.keyboard.press("Enter");
      await page.waitForURL(/\/login(?:\?|$)/);

      const signedIn = await profile(user);
      try {
        const replay = await open(signedIn, pathname);
        await replay.getByRole("alert").filter({ hasText: /already been used/ }).waitFor();
        const continueLink = replay.getByRole("link", { name: "Continue to nannex" });
        await continueLink.press("Enter");
        await replay.waitForURL(config.appUrl + "/");
        check("a used link is announced and the signed-in action returns to the workspace",
          await replay.getByRole("button", { name: "Your profile" }).waitFor().then(() => true));
        await replay.goto(config.appUrl + "/verify-email");
        await replay.getByRole("alert").filter({ hasText: /link is incomplete/ }).waitFor();
        await replay.getByRole("link", { name: "nannex", exact: true }).press("Enter");
        await replay.waitForURL(config.appUrl + "/");
        check("the logo returns a signed-in user to the workspace",
          await replay.getByRole("button", { name: "Your profile" }).waitFor().then(() => true));
      } finally {
        await signedIn.close();
      }

      await page.route("**/auth/verify-email", () => undefined, { times: 1 });
      await page.goto(config.appUrl + "/verify-email?token=stall-test");
      await page.getByRole("status").filter({ hasText: /Confirming your email/ }).waitFor();
      check("the verification request times out and announces a recoverable failure",
        await page.getByRole("alert").filter({ hasText: /couldn't reach the server/ }).waitFor({ timeout: 12_000 }).then(() => true));

      const expired = await register("uiverifyexpired");
      const expiredLink = await waitForLink(expired.email, "/verify-email");
      const { execFileSync } = await import("node:child_process");
      execFileSync("psql", [databaseUrl, "-q", "-v", "ON_ERROR_STOP=1", "-c",
        `UPDATE users SET email_verification_expires = clock_timestamp() - interval '1 minute' WHERE id = ${Number(expired.id)}`], { stdio: "ignore" });
      await page.goto(config.appUrl + `/verify-email?token=${encodeURIComponent(tokenFromLink(expiredLink))}`);
      await page.getByRole("alert").filter({ hasText: /has expired/ }).waitFor();
      check("an expired link leaves the address unverified",
        (await api("GET", "/auth/me", { as: expired })).body?.emailVerified === false);
    } finally {
      await context.close();
    }
  });
}

async function adminConsole({ databaseUrl }) {
  section("Browser: admin console");
  await scenario("admin console", async () => {
    const favicon = await fetch(`${config.adminUrl}/favicon.ico`);
    check("has a favicon", favicon.status === 200, `${favicon.status}`);

    if (process.env.QA_UI_GROUP === "operator") await register("uioperatorbootstrap");
    const member = await register("uinotadmin");
    const blocked = await browser.newContext();
    contexts.push(blocked);
    await blocked.addInitScript((t) => localStorage.setItem("token", t), member.token);
    const blockedPage = await open(blocked, "/users", config.adminUrl);
    check("members are refused", !(await blockedPage.getByPlaceholder(/Search by name/).waitFor({ timeout: 4000 }).then(() => true).catch(() => false)));
    await blocked.close();

    const { execFileSync } = await import("node:child_process");
    const admin = await register("uiadmin");
    execFileSync("psql", [databaseUrl, "-q", "-c", `UPDATE users SET role = 'Admin' WHERE id = ${Number(admin.id)}`], { stdio: "ignore" });
    const needle = await register("uineedle", { name: "Needle Person" });
    const context = await browser.newContext({ viewport: { width: 1440, height: 900 } });
    contexts.push(context);
    const page = await open(context, "/users", config.adminUrl);
    await page.getByPlaceholder("Admin email").fill(admin.email);
    await page.getByPlaceholder("Password", { exact: true }).fill(PASSWORD);
    await page.getByRole("button", { name: "Sign In", exact: true }).press("Enter");
    await page.getByPlaceholder(/Search by name/).waitFor();
    const operatorToken = await page.evaluate(() => localStorage.getItem("token"));
    if (!operatorToken) throw new Error("Operator sign-in did not create a browser session");
    await page.goto(config.adminUrl + "/");
    await page.getByRole("button", { name: "Sign out", exact: true }).waitFor();
    await page.goto(config.adminUrl + "/users");
    const search = page.getByPlaceholder(/Search by name/);
    await search.waitFor({ timeout: 10_000 });
    check("shows how many users there are", await visible(page, /of \d+ users/));
    await search.fill(needle.email);
    check("searches on the server", await visible(page, "Needle Person"));
    check("search narrows to one person", await visible(page, /1–1 of 1 users/));
    await search.fill("");
    await page.getByPlaceholder(/Search by name/).fill("zzz-nobody");
    check("no results says so", await visible(page, "No users found"));
    const secondTab = await open(context, "/users", config.adminUrl);
    await secondTab.getByPlaceholder(/Search by name/).waitFor();
    const offlineTab = await open(context, "/users", config.adminUrl);
    await offlineTab.getByPlaceholder(/Search by name/).waitFor();
    const mutationTab = await open(context, "/users", config.adminUrl);
    const blockNetwork = (route) => route.abort("internetdisconnected");
    const makeGate = () => {
      let resolve;
      const promise = new Promise((done) => { resolve = done; });
      return { promise, resolve };
    };
    async function waitForGate(gate, description) {
      let timer;
      try {
        return await Promise.race([
          gate.promise,
          new Promise((_, reject) => {
            timer = setTimeout(() => reject(new Error(description)), 10_000);
          }),
        ]);
      } finally {
        clearTimeout(timer);
      }
    }
    async function holdResponse(tab, matches) {
      const ready = makeGate();
      const release = makeGate();
      const delivered = makeGate();
      await tab.route(matches, async (route) => {
        try {
          const response = await route.fetch();
          const status = response.status();
          const headers = response.headers();
          const body = await response.body();
          ready.resolve(status);
          await release.promise;
          await route.fulfill({ status, headers, body });
          delivered.resolve(true);
        } catch (error) {
          ready.resolve(error);
          delivered.resolve(error instanceof Error ? error.message : String(error));
        }
      }, { times: 1 });
      return { ready, release, delivered };
    }
    const heldSearch = await holdResponse(secondTab,
      (url) => url.pathname === "/admin/users" && url.searchParams.get("search") === needle.email,
    );
    await secondTab.getByPlaceholder(/Search by name/).fill(needle.email);
    check("the protected search completed on the server before logout", await waitForGate(heldSearch.ready, "The protected search did not complete") === 200);

    const replacementTab = await open(context, "/users", config.adminUrl);
    const previousSearch = await holdResponse(replacementTab,
      (url) => url.pathname === "/admin/users" && url.searchParams.get("search") === needle.email,
    );
    await replacementTab.getByPlaceholder(/Search by name/).fill(needle.email);
    check("another protected search is held until the next sign-in",
      await waitForGate(previousSearch.ready, "The previous session's search did not complete") === 200);

    await mutationTab.getByPlaceholder(/Search by name/).fill(needle.email);
    const target = mutationTab.getByRole("row").filter({ hasText: "Needle Person" });
    await target.getByRole("button", { name: "Suspend", exact: true }).click();
    const heldWrite = await holdResponse(mutationTab, (url) => url.pathname === `/admin/users/${needle.id}`);
    await mutationTab.getByRole("button", { name: "Suspend", exact: true }).last().click();
    check("the operator mutation committed before logout", await waitForGate(heldWrite.ready, "The protected write did not complete") === 200);
    await offlineTab.route("**/*", blockNetwork);
    check("the second tab's connection is blocked while the logout tab stays online",
      await offlineTab.evaluate((url) => fetch(`${url}/health`).then(() => false, () => true), config.apiUrl));
    let fail = true;
    await page.route("**/auth/logout", (route) => {
      if (!fail || route.request().method() !== "POST") return route.continue();
      fail = false;
      return route.fulfill({ status: 503, headers: { "Access-Control-Allow-Origin": config.adminUrl } });
    });
    const signOut = page.getByRole("button", { name: "Sign out", exact: true });
    await signOut.press("Enter");
    check("operator logout announces a retryable failure",
      await page.getByRole("alert").getByText(/Could not sign out/).waitFor().then(() => true));
    await signOut.press("Enter");
    await page.getByText(/Sign in with a platform administrator account/).waitFor();
    const signIn = /Sign in with a platform administrator account/;
    await secondTab.getByText(signIn).waitFor();
    check("operator logout unmounts protected data in another tab without reload",
      !(await secondTab.getByPlaceholder(/Search by name/).isVisible()));
    await offlineTab.getByText(signIn).waitFor();
    check("the offline tab clears protected state through local logout synchronization",
      !(await offlineTab.getByPlaceholder(/Search by name/).isVisible()));
    await offlineTab.unroute("**/*", blockNetwork);
    await mutationTab.getByText(signIn).waitFor();
    heldWrite.release.resolve();
    const writeDelivery = await waitForGate(heldWrite.delivered, "The held write was not released");
    check("the delayed mutation response reaches the browser after sign-out", writeDelivery === true, String(writeDelivery));
    check("the signed-out tab shows no mutation toast or confirmation",
      !(await mutationTab.getByText(/has been suspended|Suspend account/).isVisible()));
    await offlineTab.reload();
    await offlineTab.getByText(signIn).waitFor();
    const oldSession = { ...admin, token: operatorToken };
    const rejectedWrite = await api("PATCH", `/admin/users/${needle.id}`, {
      as: oldSession, body: { status: "Active" },
    });
    const stillSuspended = await api("GET", `/admin/users?search=${encodeURIComponent(needle.email)}`, { as: admin });
    check("a mutation after revocation is denied and the pre-logout write persists",
      rejectedWrite.status === 401 && stillSuspended.status === 200 &&
      stillSuspended.body?.items?.some((user) => user.id === needle.id && user.status === "Suspended"));
    check("refresh after reconnect cannot restore the revoked session",
      (await api("POST", "/auth/refresh", { as: oldSession })).status === 401);

    await page.goBack({ waitUntil: "domcontentloaded" });
    await page.getByText(signIn).waitFor();
    check("operator Back does not restore a protected screen", !(await page.getByRole("button", { name: "Sign out", exact: true }).isVisible()));
    await page.goForward({ waitUntil: "domcontentloaded" });
    await page.getByText(signIn).waitFor();
    check("operator Forward keeps the console signed out", !(await page.getByPlaceholder(/Search by name/).isVisible()));
    heldSearch.release.resolve();
    const searchDelivery = await waitForGate(heldSearch.delivered, "The held search was not released");
    check("the held response reaches the browser interceptor after revocation", searchDelivery === true, String(searchDelivery));
    await secondTab.getByText(signIn).waitFor();
    check("held search data cannot restore the revoked view",
      !(await secondTab.getByText("Needle Person", { exact: true }).isVisible()));
    await secondTab.reload();
    await secondTab.getByText(signIn).waitFor();
    check("operator logout revokes the credential and clears browser state",
      (await api("GET", "/auth/me", { as: { ...admin, token: operatorToken } })).status === 401 &&
      await secondTab.evaluate(() => localStorage.getItem("token") === null) &&
      !(await context.cookies(config.adminUrl)).some(({ name }) => name === "token"));
    check("operator logout preserves the independent session", (await api("GET", "/auth/me", { as: admin })).status === 200);

    const replacement = await register("uiadminreplacement");
    execFileSync("psql", [databaseUrl, "-q", "-v", "ON_ERROR_STOP=1", "-c",
      `UPDATE users SET role = 'Admin' WHERE id = ${Number(replacement.id)}`], { stdio: "ignore" });
    const heldLogin = await holdResponse(secondTab, (url) => url.pathname === "/auth/login");
    async function submitOperatorLogin(tab, email) {
      await tab.getByPlaceholder("Admin email").fill(email);
      await tab.getByPlaceholder("Password", { exact: true }).fill(PASSWORD);
      await tab.getByRole("button", { name: "Sign In", exact: true }).press("Enter");
    }
    await submitOperatorLogin(secondTab, admin.email);
    check("the first operator's login response is held before client processing", await waitForGate(heldLogin.ready, "The earlier login did not complete") === 200);
    await submitOperatorLogin(page, replacement.email);
    await secondTab.getByPlaceholder(/Search by name/).waitFor();
    const replacementToken = await page.evaluate(() => localStorage.getItem("token"));
    const lateLogin = secondTab.waitForResponse((response) => new URL(response.url()).pathname === "/auth/login");
    heldLogin.release.resolve();
    await (await lateLogin).finished();
    const currentIdentity = await secondTab.evaluate(async (url) => {
      const token = localStorage.getItem("token");
      const response = await fetch(`${url}/auth/me`, { headers: { Authorization: `Bearer ${token}` } });
      return { token, email: (await response.json()).email };
    }, config.apiUrl);
    check("a delayed login cannot overwrite a different operator's newer session",
      !!replacementToken && currentIdentity.token === replacementToken && currentIdentity.email === replacement.email);
    await replacementTab.getByText(/of (?:[2-9]|[1-9]\d+) users/).waitFor();
    previousSearch.release.resolve();
    const previousDelivery = await waitForGate(previousSearch.delivered, "The previous session's search was not released");
    check("a delayed directory response leaves the newer operator's directory intact",
      previousDelivery === true &&
      (await replacementTab.getByPlaceholder(/Search by name/).inputValue()) === "" &&
      await replacementTab.getByText(/of (?:[2-9]|[1-9]\d+) users/).isVisible(),
      String(previousDelivery));
    await context.close();
  });
}

async function workspacesOverview() {
  section("Browser: workspace overview controls");
  await scenario("workspace overview navigation, channel creation, quick reply and invitation", async () => {
    const owner = await register("workspaceoverviewowner", { name: "Workspace Overview Owner" });
    const member = await register("workspaceoverviewmember", { name: "Workspace Overview Member" });
    await join(owner, member);
    const destination = await api("POST", "/workspaces", {
      as: owner,
      body: { name: `Overview destination ${run}` },
    });
    if (destination.status !== 201) throw new Error(`Could not create destination workspace: ${destination.status}`);
    const boardTitle = `Overview board ${run}`;
    const privateBoardTitle = `Private overview board ${run}`;
    const channelName = `overview-${run}`.slice(0, 48);
    const board = await api("POST", "/boards", { as: owner, ws: owner.workspaceId, body: { title: boardTitle } });
    if (board.status !== 201) throw new Error(`Could not create board fixture: ${board.status}`);

    const context = await profile(owner);
    try {
      const page = await context.newPage();
      page.errors = [];
      page.on("pageerror", (err) => page.errors.push(err.message));
      let failChannelReads = true;
      let failedChannelReads = 0;
      await page.route("**/chat/channels", async (route) => {
        if (!failChannelReads) return route.continue();
        failedChannelReads += 1;
        await route.fulfill({
          status: 503,
          contentType: "application/json",
          body: JSON.stringify({ message: "Temporary overview failure" }),
        });
      });
      await page.goto(`${config.appUrl}/workspaces`, { waitUntil: "domcontentloaded" });
      console.log("  Workspace overview loaded");
      await page.getByRole("alert").filter({ hasText: "Some workspace overview data could not be loaded." }).waitFor({ state: "visible" });
      check("failed overview request is announced instead of rendered as empty data", !(await page.getByText("No active channel notifications").isVisible()));
      failChannelReads = false;
      await page.getByRole("button", { name: "Retry overview" }).click();
      await page.getByRole("alert").filter({ hasText: "Some workspace overview data could not be loaded." }).waitFor({ state: "hidden" });
      await page.getByRole("button", { name: "Open #general channel" }).first().waitFor({ state: "visible" });
      check("overview retry recovers real channel data", failedChannelReads > 0);
      const collapseWorkspace = page.getByRole("button", { name: /Collapse .* workspace navigation/ });
      check("workspace navigation exposes its expanded state and controlled content", await collapseWorkspace.getAttribute("aria-expanded") === "true" && Boolean(await collapseWorkspace.getAttribute("aria-controls")));
      await collapseWorkspace.click();
      const expandWorkspace = page.getByRole("button", { name: /Expand .* workspace navigation/ });
      await expandWorkspace.waitFor({ state: "visible" });
      check("workspace navigation can be collapsed and expanded by keyboard users", await expandWorkspace.getAttribute("aria-expanded") === "false");
      await expandWorkspace.press("Enter");
      await page.getByRole("button", { name: /Collapse .* workspace navigation/ }).waitFor({ state: "visible" });
      const localNavigation = page.locator("main nav");
      await localNavigation.getByRole("button", { name: "Boards", exact: true }).click();
      await page.waitForURL(/\/boards(?:\?.*)?$/);
      check("primary Boards navigation opens the board directory", new URL(page.url()).pathname === "/boards");
      await page.goBack();
      await page.getByRole("button", { name: "Open #general channel" }).first().waitFor({ state: "visible" });
      await localNavigation.getByRole("button", { name: "Templates", exact: true }).click();
      await page.waitForURL(/\/templates$/);
      check("primary Templates navigation opens the template gallery", new URL(page.url()).pathname === "/templates");
      await page.goBack();
      await page.getByRole("button", { name: "Open #general channel" }).first().waitFor({ state: "visible" });
      await localNavigation.getByRole("button", { name: "Home", exact: true }).click();
      check("Home navigation returns to the workspace overview", new URL(page.url()).pathname === "/workspaces");
      const workspaceNavigation = page.locator("#workspace-navigation-content");
      await workspaceNavigation.getByRole("button", { name: "Settings", exact: true }).click();
      await page.waitForURL(/\/settings$/);
      check("workspace Settings navigation opens account settings", new URL(page.url()).pathname === "/settings");
      await page.goBack();
      await page.getByRole("button", { name: "Open #general channel" }).first().waitFor({ state: "visible" });
      await page.locator("#workspace-navigation-content").getByRole("button", { name: "Linked projects", exact: true }).click();
      await page.waitForURL(/\/projects$/);
      check("Linked projects navigation opens the project directory", new URL(page.url()).pathname === "/projects");
      await page.goBack();
      await page.getByRole("button", { name: "Open #general channel" }).first().waitFor({ state: "visible" });
      await page.getByRole("button", { name: "Dismiss Up next banner" }).click();
      check("icon dismissal control hides the Up next banner", !(await page.getByText("Keep track of upcoming due dates, mentions, and tasks across your channels.").isVisible()));
      await page.reload();
      await page.getByText("Keep track of upcoming due dates, mentions, and tasks across your channels.").waitFor();
      const boardPreview = page.getByRole("button", { name: `Open board ${boardTitle}` });
      await boardPreview.waitFor({ state: "visible" });
      await boardPreview.focus();
      await boardPreview.press("Enter");
      await page.waitForURL(/\/boards\?id=/);
      check("recent board preview is keyboard accessible and opens its board", new URL(page.url()).searchParams.get("id") === String(board.body.id));
      await page.goBack();
      await page.getByText("Keep track of upcoming due dates, mentions, and tasks across your channels.").waitFor();
      await page.getByRole("button", { name: "Got it! Dismiss this." }).click();
      check("the Up next banner dismiss control removes the banner", !(await page.getByText("Keep track of upcoming due dates, mentions, and tasks across your channels.").isVisible()));
      console.log("  Board preview navigation passed");

      await page.getByRole("button", { name: "Create new channel" }).click();
      console.log("  Channel dialog opened");
      let createDialog = page.getByRole("dialog", { name: "Create New Channel" });
      await createDialog.waitFor({ state: "visible" });
      check("create-channel dialog receives keyboard focus", await createDialog.getByLabel("Channel Name").evaluate((input) => input === document.activeElement));
      await createDialog.getByLabel("Channel Name").press("Escape");
      await createDialog.waitFor({ state: "hidden" });
      check("Escape closes the create dialog and restores focus to its opener", await page.getByRole("button", { name: "Create new channel" }).evaluate((button) => button === document.activeElement));
      await page.getByRole("button", { name: "Create new channel" }).click();
      createDialog = page.getByRole("dialog", { name: "Create New Channel" });
      await createDialog.waitFor({ state: "visible" });
      await createDialog.getByRole("button", { name: "Close create channel dialog" }).click();
      await createDialog.waitFor({ state: "hidden" });
      check("channel dialog close control restores focus to its opener", await page.getByRole("button", { name: "Create new channel" }).evaluate((button) => button === document.activeElement));
      await page.getByRole("button", { name: "Create new channel" }).click();
      createDialog = page.getByRole("dialog", { name: "Create New Channel" });
      await createDialog.waitFor({ state: "visible" });
      const nameField = createDialog.getByLabel("Channel Name");
      const descriptionField = createDialog.getByLabel("Description");
      check("create-channel fields have associated accessible labels", await nameField.count() === 1 && await descriptionField.count() === 1);
      check("empty channel name cannot be submitted", await createDialog.getByRole("button", { name: "Create Channel", exact: true }).isDisabled());
      await nameField.fill(channelName);
      await descriptionField.fill("Created from the workspace overview");
      await page.route("**/chat/channels", (route) => route.fulfill({
        status: 503,
        contentType: "application/json",
        body: JSON.stringify({ message: "Temporary channel service failure" }),
      }), { times: 1 });
      await createDialog.getByRole("button", { name: "Create Channel", exact: true }).click();
      await page.getByRole("alert").filter({ hasText: /Temporary channel service failure/ }).waitFor({ state: "visible" });
      check("channel creation failure preserves the entered form for retry", await nameField.inputValue() === channelName && await createDialog.isVisible());
      await createDialog.getByRole("button", { name: "Create Channel", exact: true }).click();
      await createDialog.waitFor({ state: "hidden" });
      console.log("  Channel creation completed");
      const channels = await api("GET", "/chat/channels", { as: owner, ws: owner.workspaceId });
      const createdChannel = channels.body.find((channel) => channel.name === channelName);
      check("channel creation persists and updates the overview", Boolean(createdChannel) && await page.getByRole("button", { name: `Open #${channelName} channel` }).first().isVisible());
      if (!createdChannel) throw new Error("Created channel was not returned by the authorized channel list");

      await page.getByRole("button", { name: `Reply in #${channelName}` }).click();
      console.log("  Quick reply opened");
      const replyInput = page.getByRole("textbox", { name: `Quick reply in #${channelName}` });
      await replyInput.fill(`Persisted quick reply ${run}`);
      await replyInput.press("Enter");
      console.log("  Quick reply request submitted");
      await page.getByRole("status").filter({ hasText: "Reply sent!" }).waitFor({ state: "visible" });
      const history = await api("GET", `/chat/messages/${encodeURIComponent(createdChannel.id)}`, { as: owner });
      check("quick reply persists as a channel message", Array.isArray(history.body) && history.body.some((message) => message.text === `Persisted quick reply ${run}`));
      await page.getByRole("button", { name: `Cancel quick reply in #${channelName}` }).click();
      check("quick reply Cancel closes the editor and clears its pending success state", !(await page.getByRole("textbox", { name: `Quick reply in #${channelName}` }).isVisible()));
      await page.getByRole("button", { name: `Reply in #${channelName}` }).click();
      const clickReply = page.getByRole("textbox", { name: `Quick reply in #${channelName}` });
      await clickReply.fill(`Button quick reply ${run}`);
      await page.getByRole("button", { name: "Send", exact: true }).click();
      await page.getByRole("status").filter({ hasText: "Reply sent!" }).waitFor({ state: "visible" });
      const repliesAfterClick = await api("GET", `/chat/messages/${encodeURIComponent(createdChannel.id)}`, { as: owner });
      check("Send button persists the same business operation as keyboard submission", Array.isArray(repliesAfterClick.body) && repliesAfterClick.body.some((message) => message.text === `Button quick reply ${run}`));

      await page.getByRole("button", { name: "Members", exact: true }).click();
      console.log("  Invite dialog opened");
      let inviteDialog = page.getByRole("dialog", { name: "Add Member to Channel" });
      await inviteDialog.waitFor({ state: "visible" });
      check("invite dialog moves focus to its first field", await inviteDialog.getByLabel("Select Channel").evaluate((select) => select === document.activeElement));
      await inviteDialog.getByLabel("Select Channel").press("Escape");
      await inviteDialog.waitFor({ state: "hidden" });
      check("Escape closes the invite dialog and restores focus to Members", await page.getByRole("button", { name: "Members", exact: true }).evaluate((button) => button === document.activeElement));
      await page.getByRole("button", { name: "Members", exact: true }).click();
      inviteDialog = page.getByRole("dialog", { name: "Add Member to Channel" });
      await inviteDialog.waitFor({ state: "visible" });
      await inviteDialog.getByRole("button", { name: "Close invite member dialog" }).click();
      await inviteDialog.waitFor({ state: "hidden" });
      check("invite dialog close control restores focus to Members", await page.getByRole("button", { name: "Members", exact: true }).evaluate((button) => button === document.activeElement));
      await page.getByRole("button", { name: "Members", exact: true }).click();
      inviteDialog = page.getByRole("dialog", { name: "Add Member to Channel" });
      await inviteDialog.waitFor({ state: "visible" });
      await inviteDialog.getByLabel("Select Channel").selectOption(String(createdChannel.id));
      const inviteEmail = inviteDialog.getByLabel("User Email");
      await inviteEmail.fill("not-an-email");
      check("malformed invitation email is rejected by native validation", await inviteEmail.evaluate((input) => !input.validity.valid && input.validity.typeMismatch));
      await inviteEmail.fill(member.email);
      await page.route(`**/chat/members/${encodeURIComponent(createdChannel.id)}`, (route) => route.abort("internetdisconnected"), { times: 1 });
      await inviteDialog.locator('button[type="submit"]').click();
      await inviteDialog.getByRole("alert").filter({ hasText: "Error sending invite." }).waitFor({ state: "visible" });
      check("a failed invitation keeps the entered email and permits retry", await inviteEmail.inputValue() === member.email && await inviteDialog.locator('button[type="submit"]').isEnabled());
      let releaseRequest;
      let reachedRequest;
      const reached = new Promise((resolve) => { reachedRequest = resolve; });
      const held = new Promise((resolve) => { releaseRequest = resolve; });
      let requestCount = 0;
      await page.route(`**/chat/members/${encodeURIComponent(createdChannel.id)}`, async (route) => {
        requestCount += 1;
        reachedRequest();
        await held;
        await route.continue();
      }, { times: 1 });
      const submit = inviteDialog.locator('button[type="submit"]');
      await submit.click();
      await reached;
      console.log("  Invite request reached controlled gate");
      check("invite submit locks while its request is pending", await submit.isDisabled());
      await submit.click({ force: true });
      check("a rapid repeat does not create a second invite request", requestCount === 1, String(requestCount));
      releaseRequest();
      console.log("  Invite request released");
      await inviteDialog.getByRole("status").filter({ hasText: /Invitation sent to/ }).waitFor({ state: "visible" });
      const pending = await api("GET", "/chat/invitations", { as: member });
      check("invited workspace member receives a persisted channel invitation", Array.isArray(pending.body) && pending.body.some((invitation) => invitation.channelId === createdChannel.id));
      await inviteDialog.getByRole("button", { name: "Close", exact: true }).click();

      await page.setViewportSize({ width: 320, height: 640 });
      const clipped = await cutOffElements(page);
      check("workspace overview controls fit a narrow mobile viewport", clipped.length === 0, clipped.join("; "));
      for (const width of [375, 390, 430, 768, 1024, 1280, 1440, 1920]) {
        await page.setViewportSize({ width, height: 900 });
        const overflow = await cutOffElements(page);
        check(`workspace overview has no clipped controls at ${width}px`, overflow.length === 0, overflow.join("; "));
      }
      await page.setViewportSize({ width: 1440, height: 900 });
      await page.getByRole("button", { name: `Dismiss #${channelName} preview` }).click();
      check("dismissing a channel activity card hides only its preview", !(await page.getByRole("button", { name: `Reply in #${channelName}` }).isVisible()) && await page.getByRole("button", { name: `Open #${channelName} channel` }).isVisible());

      await page.setViewportSize({ width: 1440, height: 900 });
      await page.getByRole("button", { name: "Create new board" }).click();
      let boardDialog = page.getByRole("dialog", { name: "Create board" });
      await boardDialog.waitFor({ state: "visible" });
      let boardTitleInput = boardDialog.getByLabel("Board title");
      const boardVisibility = boardDialog.getByLabel("Visibility");
      const boardTemplate = boardDialog.getByLabel("Starter Template (Optional)");
      check("board dialog fields have correct accessible labels and receive focus", await boardTitleInput.evaluate((input) => input === document.activeElement) && await boardVisibility.count() === 1 && await boardTemplate.count() === 1);
      await boardTitleInput.press("Escape");
      await boardDialog.waitFor({ state: "hidden" });
      check("Escape closes the board dialog and restores focus to its opener", await page.getByRole("button", { name: "Create new board" }).evaluate((button) => button === document.activeElement));
      await page.getByRole("button", { name: "Create new board" }).click();
      boardDialog = page.getByRole("dialog", { name: "Create board" });
      await boardDialog.waitFor({ state: "visible" });
      boardTitleInput = boardDialog.getByLabel("Board title");
      await boardDialog.getByRole("button", { name: "Cancel", exact: true }).click();
      await boardDialog.waitFor({ state: "hidden" });
      check("board dialog Cancel restores focus to its opener", await page.getByRole("button", { name: "Create new board" }).evaluate((button) => button === document.activeElement));
      await page.getByRole("button", { name: "Create new board" }).click();
      boardDialog = page.getByRole("dialog", { name: "Create board" });
      await boardDialog.waitFor({ state: "visible" });
      boardTitleInput = boardDialog.getByLabel("Board title");
      const restoredVisibility = boardDialog.getByLabel("Visibility");
      check("board dialog refocuses and resets when opened again", await boardTitleInput.evaluate((input) => input === document.activeElement) && await boardTitleInput.inputValue() === "");
      check("empty board title cannot be submitted", await boardDialog.getByRole("button", { name: "Create", exact: true }).isDisabled());
      const backgrounds = boardDialog.getByRole("button", { name: /^Choose .* background$/ });
      check("board background choices expose names and selected state", await backgrounds.count() > 0 && await backgrounds.first().getAttribute("aria-pressed") !== null);
      if (await backgrounds.count() > 1) {
        await backgrounds.nth(1).click();
        check("board background selection updates its accessible pressed state", await backgrounds.nth(1).getAttribute("aria-pressed") === "true");
      }
      await boardTitleInput.fill(privateBoardTitle);
      await restoredVisibility.selectOption("private");
      await page.route("**/boards", (route) => route.fulfill({
        status: 503,
        contentType: "application/json",
        body: JSON.stringify({ message: "Temporary board service failure" }),
      }), { times: 1 });
      await boardDialog.getByRole("button", { name: "Create", exact: true }).click();
      await boardDialog.getByRole("alert").waitFor({ state: "visible" });
      check("failed board creation preserves title and visibility for retry", await boardTitleInput.inputValue() === privateBoardTitle && await restoredVisibility.inputValue() === "private");
      await boardDialog.getByRole("button", { name: "Create", exact: true }).click();
      await page.waitForURL(/\/boards\?id=/);
      const privateBoardId = new URL(page.url()).searchParams.get("id");
      const persistedBoards = await api("GET", "/boards", { as: owner, ws: owner.workspaceId });
      const persistedPrivateBoard = persistedBoards.body.find((item) => String(item.id) === privateBoardId);
      check("private board creation persists with its visibility setting", Boolean(persistedPrivateBoard) && persistedPrivateBoard.title === privateBoardTitle && persistedPrivateBoard.isPrivate === true);
      await page.goBack();
      await page.getByRole("button", { name: `Open #${channelName} channel` }).first().waitFor({ state: "visible" });

      const workspaceList = await api("GET", "/workspaces", { as: owner });
      const previousWorkspace = workspaceList.body.find((workspace) => workspace.id === owner.workspaceId);
      const workspacePattern = new RegExp(previousWorkspace.name.replace(/[.*+?^${}()|[\]\\]/g, "\\$&"));
      let releaseRefresh;
      const refreshGate = new Promise((resolve) => { releaseRefresh = resolve; });
      const refreshRequest = page.waitForRequest((request) =>
        new URL(request.url()).pathname === "/chat/channels" &&
        request.headers()["x-workspace-id"] === String(destination.body.id), { timeout: 10_000 });
      await page.route("**/chat/channels", async (route) => {
        if (route.request().headers()["x-workspace-id"] !== String(destination.body.id)) return route.fallback();
        const response = await route.fetch();
        await refreshGate;
        await route.fulfill({ response });
      }, { times: 1 });
      await page.getByRole("button", { name: workspacePattern }).first().click();
      await page.getByRole("button", { name: new RegExp(destination.body.name.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")) }).click();
      try {
        await refreshRequest;
        check("workspace switch clears the previous channel and board previews before the destination response", !(await page.getByRole("button", { name: `Open #${channelName} channel` }).first().isVisible()) && !(await page.getByRole("button", { name: `Open board ${boardTitle}` }).isVisible()));
      } finally {
        releaseRefresh();
      }
      await page.getByRole("button", { name: "Open #general channel" }).first().waitFor({ state: "visible" });
      check("destination workspace data replaces previous scoped previews", !(await page.getByRole("button", { name: `Open #${channelName} channel` }).first().isVisible()) && await page.getByRole("button", { name: "Open #general channel" }).first().isVisible());

      const destinationChannel = (await api("GET", "/chat/channels", { as: owner, ws: destination.body.id })).body.find((channel) => channel.name === "general");
      if (!destinationChannel) throw new Error("The destination workspace's general channel was not visible");
      const channelPreview = page.getByRole("button", { name: "Open #general channel" }).first();
      await channelPreview.focus();
      await channelPreview.press("Enter");
      console.log("  Channel preview navigation passed");
      await page.waitForURL(new RegExp(`/chat\\?channel=${encodeURIComponent(destinationChannel.id)}`));
      check("destination channel preview is keyboard accessible and preserves its channel id", new URL(page.url()).searchParams.get("channel") === destinationChannel.id);
      check("workspace overview has no uncaught page errors", page.errors.length === 0, page.errors.join(" | "));
    } finally {
      await context.close();
    }

    const memberContext = await profile({ ...member, workspaceId: owner.workspaceId });
    try {
      const memberPage = await memberContext.newPage();
      await memberPage.goto(`${config.appUrl}/workspaces`, { waitUntil: "domcontentloaded" });
      await memberPage.getByRole("button", { name: "Open #general channel" }).first().waitFor({ state: "visible" });
      check("member with boards:read_all sees the private board as defined by the server permission policy", await memberPage.getByRole("button", { name: `Open board ${privateBoardTitle}` }).isVisible());
      check("ordinary member cannot create workspace channels", !(await memberPage.getByRole("button", { name: "Create new channel" }).isVisible()));
      check("ordinary member is not shown the owner's newly created channel", !(await memberPage.getByRole("button", { name: `Open #${channelName} channel` }).isVisible()));
      await memberPage.getByRole("button", { name: "Members", exact: true }).click();
      await memberPage.getByRole("status").filter({ hasText: /Members can view their assigned channels/ }).waitFor({ state: "visible" });
      check("member invite action reports its permission boundary without opening a dialog", await memberPage.getByRole("dialog", { name: "Add Member to Channel" }).count() === 0);
    } finally {
      await memberContext.close();
    }
  });
}

async function workspaceSettings() {
  section("Browser: workspace settings controls");
  await scenario("role and member administration persists through the settings page", async () => {
    const owner = await register("workspacesettingsowner", { name: "Settings Owner" });
    const member = await register("workspacesettingsmember", { name: "Settings Member" });
    const removableMember = await register("workspacesettingsremovable", { name: "Settings Removable" });
    const restrictedMember = await register("workspacesettingsrestricted", { name: "Settings Restricted" });
    await join(owner, member);
    await join(owner, removableMember);
    await join(owner, restrictedMember);
    const ownerWorkspaces = await api("GET", "/workspaces", { as: owner });
    const currentWorkspace = ownerWorkspaces.body.find((workspace) => workspace.id === owner.workspaceId);
    if (!currentWorkspace) throw new Error("Owner workspace fixture could not be loaded");
    const renamedWorkspace = `${currentWorkspace.name} Updated`;
    const roleName = `QA Role ${run}`;
    const invitationEmail = `settings-invite-${run}@qa.test`;
    const failedInvitationEmail = `settings-retry-invite-${run}@qa.test`;
    const context = await profile(owner);
    await context.grantPermissions(["clipboard-read", "clipboard-write"], { origin: config.appUrl });
    try {
      const page = await open(context, "/workspaces/settings");
      await page.getByRole("heading", { name: currentWorkspace.name, exact: true }).waitFor();
      await page.getByRole("button", { name: "Create Custom Role" }).waitFor();
      await page.route(`${config.apiUrl}/workspaces/${owner.workspaceId}/roles`, (route) =>
        route.fulfill({ status: 503, contentType: "application/json", body: JSON.stringify({ message: "QA temporary settings outage" }) }), { times: 1 });
      await page.reload({ waitUntil: "domcontentloaded" });
      await page.getByRole("alert").getByText("Workspace settings could not be loaded. Your previous workspace data is hidden.").waitFor();
      check("settings load failure hides role data from the incomplete response", await page.getByRole("heading", { name: "Normal Employee", exact: true }).count() === 0);
      await page.getByRole("button", { name: "Retry" }).click();
      await page.getByRole("heading", { name: "Normal Employee", exact: true }).waitFor();
      check("settings retry restores data after the service recovers", await page.getByRole("heading", { name: "Workspace Roles & Permission Matrices" }).isVisible());

      const viewportChecks = [];
      for (const width of [320, 375, 390, 430, 768, 1024, 1280, 1440, 1920]) {
        await page.setViewportSize({ width, height: 900 });
        viewportChecks.push(await page.evaluate(async () => {
          await new Promise((resolve) => requestAnimationFrame(() => resolve()));
          return { viewport: document.documentElement.clientWidth, content: document.documentElement.scrollWidth };
        }));
      }
      check("workspace settings reflows without page-level horizontal overflow at nine viewport widths",
        viewportChecks.every(({ viewport, content }) => content <= viewport), JSON.stringify(viewportChecks));
      await page.setViewportSize({ width: 1440, height: 900 });
      const systemRoleCard = page.getByRole("heading", { name: "Normal Employee", exact: true }).locator("../..");
      await systemRoleCard.getByRole("button", { name: "View Matrix" }).click();
      await page.getByRole("heading", { name: "View Role Matrix: Normal Employee" }).waitFor();
      const roleDialog = page.getByRole("dialog", { name: "View Role Matrix: Normal Employee" });
      check("built-in role matrix is read-only for workspace owners",
        await page.getByLabel("Role Name *").isDisabled() &&
        await page.getByLabel(/Description/).isDisabled() &&
        await page.locator('input[type="checkbox"]').evaluateAll((items) => items.length > 0 && items.every((item) => item.disabled)) &&
        await page.getByRole("button", { name: "Save Role Matrix" }).count() === 0 &&
        await page.getByRole("button", { name: "Manager Template" }).count() === 0);
      await roleDialog.getByRole("button", { name: "Close", exact: true }).focus();
      await page.keyboard.press("Tab");
      check("role dialog traps Tab focus within its controls", await page.evaluate(() => {
        const dialog = document.querySelector('[role="dialog"][aria-labelledby="workspace-role-dialog-title"]');
        return Boolean(dialog?.contains(document.activeElement));
      }));
      await page.keyboard.press("Escape");
      check("Escape closes the role dialog and restores focus to its opener",
        await roleDialog.count() === 0 && await systemRoleCard.getByRole("button", { name: "View Matrix" }).evaluate((element) => element === document.activeElement));
      await page.getByRole("button", { name: "Create Custom Role" }).click();
      const createRoleDialog = page.getByRole("dialog", { name: "Create Custom Role" });
      await createRoleDialog.getByRole("button", { name: "Tasks", exact: true }).click();
      check("role permission category filter scopes the matrix",
        await createRoleDialog.getByText("Tasks Permissions", { exact: true }).isVisible() &&
        await createRoleDialog.getByText("Workspace Permissions", { exact: true }).count() === 0);
      await createRoleDialog.getByRole("button", { name: "All", exact: true }).click();
      check("role permission category filter restores all groups",
        await createRoleDialog.getByText("Tasks Permissions", { exact: true }).isVisible() &&
        await createRoleDialog.getByText("Workspace Permissions", { exact: true }).isVisible());
      await page.getByLabel(/Role Name/).fill(roleName);
      await page.getByRole("button", { name: "Manager Template" }).click();
      await page.getByRole("button", { name: "Save Role Matrix" }).click();
      await page.getByRole("heading", { name: roleName }).waitFor();
      const rolesAfterCreate = await api("GET", `/workspaces/${owner.workspaceId}/roles`, { as: owner });
      const createdRole = rolesAfterCreate.body.find((role) => role.name === roleName);
      check("custom role creation persists its name and selected capabilities", rolesAfterCreate.status === 200 && createdRole?.permissions.includes("projects:create"));
      await page.getByRole("button", { name: "Edit Role", exact: true }).click();
      await page.getByLabel(/Description/).fill("discarded role description");
      await page.getByRole("button", { name: "Cancel", exact: true }).click();
      const roleAfterCancel = await api("GET", `/workspaces/${owner.workspaceId}/roles`, { as: owner });
      check("canceling a role edit discards the draft", !roleAfterCancel.body.find((role) => role.id === createdRole.id)?.description);
      await page.getByRole("button", { name: "Edit Role", exact: true }).click();
      await page.getByLabel(/Description/).fill("QA role description updated");
      await page.getByRole("button", { name: "Save Role Matrix" }).click();
      await page.getByRole("heading", { name: roleName, exact: true }).waitFor();
      const editedRoles = await api("GET", `/workspaces/${owner.workspaceId}/roles`, { as: owner });
      check("custom role edits persist", editedRoles.body.find((role) => role.id === createdRole.id)?.description === "QA role description updated");

      const destination = await api("POST", "/workspaces", { as: owner, body: { name: `Settings destination ${run}` } });
      if (destination.status !== 201) throw new Error(`Could not create settings destination: ${describe(destination)}`);
      let releaseOldRoles;
      let resolveOldRolesRequest;
      let resolveOldRolesResponse;
      const oldRolesStarted = new Promise((resolve) => { resolveOldRolesRequest = resolve; });
      const oldRolesSettled = new Promise((resolve) => { resolveOldRolesResponse = resolve; });
      const oldRolesGate = new Promise((resolve) => { releaseOldRoles = resolve; });
      await page.route(`${config.apiUrl}/workspaces/${owner.workspaceId}/roles`, async (route) => {
        const response = await route.fetch();
        resolveOldRolesRequest();
        await oldRolesGate;
        try {
          await route.fulfill({ response });
        } catch {
          // The workspace switch aborts this old-context request; completion is still observed below.
        } finally {
          resolveOldRolesResponse();
        }
      }, { times: 1 });
      await page.reload({ waitUntil: "domcontentloaded" });
      await oldRolesStarted;
      await page.getByRole("button").filter({ hasText: currentWorkspace.name }).first().click();
      await page.getByRole("button", { name: destination.body.name, exact: false }).click();
      await page.getByRole("heading", { name: destination.body.name, exact: true }).waitFor();
      await page.getByRole("heading", { name: "Workspace Roles & Permission Matrices" }).waitFor();
      releaseOldRoles();
      await oldRolesSettled;
      check("an out-of-order roles response cannot restore data from the previous workspace", await page.getByRole("heading", { name: roleName, exact: true }).count() === 0);
      await page.getByRole("button").filter({ hasText: destination.body.name }).first().click();
      await page.getByRole("button", { name: currentWorkspace.name, exact: false }).click();
      await page.getByRole("heading", { name: roleName, exact: true }).waitFor();

      await page.getByRole("button", { name: "Members" }).click();
      const memberRow = page.getByRole("row").filter({ hasText: member.email });
      await memberRow.waitFor();
      await page.getByRole("textbox", { name: "Search members by name or email" }).fill("no matching member");
      check("member search filters without changing persisted membership", await page.getByRole("row").filter({ hasText: member.email }).count() === 0);
      await page.getByRole("textbox", { name: "Search members by name or email" }).fill(member.email);
      const visibleMember = page.getByRole("row").filter({ hasText: member.email });
      await visibleMember.waitFor();
      await visibleMember.getByRole("combobox", { name: `Role for ${member.name}` }).selectOption(String(createdRole.id));
      await page.getByText("Member role updated!", { exact: true }).waitFor();
      const memberRecords = await api("GET", `/workspaces/${owner.workspaceId}/members`, { as: owner });
      check("role assignment is persisted for the selected member", memberRecords.status === 200 && memberRecords.body.find((record) => record.userId === member.id)?.roleId === createdRole.id);
      await page.getByRole("textbox", { name: "Search members by name or email" }).fill("");
      await page.getByLabel("Filter members by role").selectOption(String(createdRole.id));
      check("member role filter includes matching members and excludes other roles",
        await page.getByRole("row").filter({ hasText: member.email }).count() === 1 &&
        await page.getByRole("row").filter({ hasText: removableMember.email }).count() === 0);
      await page.getByLabel("Filter members by role").selectOption("all");
      await page.getByRole("textbox", { name: "Search members by name or email" }).fill(member.email);

      await visibleMember.getByTitle("Edit custom title").click();
      await page.getByPlaceholder("e.g. Lead Mobile Dev").fill("QA Lead");
      await visibleMember.getByTitle("Save label").click();
      await page.getByText("Custom role label updated!", { exact: true }).waitFor();
      const labeledMembers = await api("GET", `/workspaces/${owner.workspaceId}/members`, { as: owner });
      check("custom member label is persisted", labeledMembers.body.find((record) => record.userId === member.id)?.customRoleLabel === "QA Lead");
      await visibleMember.getByTitle("Edit custom title").click();
      await page.getByPlaceholder("e.g. Lead Mobile Dev").fill("discarded title");
      await visibleMember.getByTitle("Cancel").click();
      check("canceling a custom member title edit discards its draft",
        await visibleMember.getByText("QA Lead", { exact: true }).isVisible() &&
        (await api("GET", `/workspaces/${owner.workspaceId}/members`, { as: owner })).body.find((record) => record.userId === member.id)?.customRoleLabel === "QA Lead");

      await visibleMember.getByRole("button", { name: "Suspend" }).click();
      await visibleMember.getByText("Suspended").waitFor();
      const suspendedMembers = await api("GET", `/workspaces/${owner.workspaceId}/members`, { as: owner });
      check("suspension updates the member record", suspendedMembers.body.find((record) => record.userId === member.id)?.status === "suspended");
      await visibleMember.getByRole("button", { name: "Reactivate" }).click();
      await visibleMember.getByRole("button", { name: "Suspend" }).waitFor();
      const activeMembers = await api("GET", `/workspaces/${owner.workspaceId}/members`, { as: owner });
      check("reactivation restores the member record", activeMembers.body.find((record) => record.userId === member.id)?.status === "active");

      await page.getByRole("button", { name: "Invitations" }).click();
      await page.getByRole("button", { name: "Send New Invitation" }).click();
      await page.getByRole("button", { name: "Cancel", exact: true }).click();
      check("canceling the invitation form closes without creating an invite",
        await page.getByRole("dialog", { name: "Invite to Workspace" }).count() === 0 &&
        !(await api("GET", `/workspaces/${owner.workspaceId}/invites`, { as: owner })).body.some((record) => record.email === invitationEmail));
      await page.getByRole("button", { name: "Send New Invitation" }).click();
      const inviteDialog = page.getByRole("dialog", { name: "Invite to Workspace" });
      await inviteDialog.waitFor();
      await page.keyboard.press("Escape");
      check("Escape closes the invitation dialog and restores focus to its opener",
        await inviteDialog.count() === 0 && await page.getByRole("button", { name: "Send New Invitation" }).evaluate((element) => element === document.activeElement));
      await page.getByRole("button", { name: "Send New Invitation" }).click();
      await page.getByLabel(/Colleague Email/).fill(invitationEmail);
      await page.getByLabel(/Colleague Email/).fill("not-an-email");
      check("invitation form rejects malformed email natively",
        await page.getByLabel(/Colleague Email/).evaluate((input) => !input.validity.valid && input.validity.typeMismatch));
      await page.getByLabel(/Colleague Email/).fill(invitationEmail);
      await page.getByLabel(/Assigned Workspace Role/).selectOption(String(createdRole.id));
      await page.getByRole("button", { name: "Send Invitation" }).click();
      await page.getByText(invitationEmail, { exact: true }).waitFor();
      const invites = await api("GET", `/workspaces/${owner.workspaceId}/invites`, { as: owner });
      const invitation = invites.body.find((record) => record.email === invitationEmail);
      check("invitation creation persists its address and selected role", invites.status === 200 && invitation?.roleId === createdRole.id);

      await page.getByRole("button", { name: "Send New Invitation" }).click();
      await page.getByLabel(/Colleague Email/).fill(failedInvitationEmail);
      await page.getByLabel(/Assigned Workspace Role/).selectOption(String(createdRole.id));
      await page.route(`${config.apiUrl}/workspaces/${owner.workspaceId}/invites`, (route) =>
        route.request().method() === "POST"
          ? route.fulfill({ status: 503, contentType: "application/json", body: JSON.stringify({ message: "QA invitation provider unavailable" }) })
          : route.continue(), { times: 1 });
      await page.getByRole("button", { name: "Send Invitation" }).click();
      await page.getByText("QA invitation provider unavailable", { exact: true }).waitFor();
      check("failed invitation preserves its draft and remains retryable",
        await page.getByLabel(/Colleague Email/).inputValue() === failedInvitationEmail &&
        await page.getByLabel(/Assigned Workspace Role/).inputValue() === String(createdRole.id) &&
        await page.getByRole("button", { name: "Send Invitation" }).isEnabled());
      await page.getByRole("button", { name: "Send Invitation" }).click();
      await page.getByText(failedInvitationEmail, { exact: true }).waitFor();
      const retriedInvites = await api("GET", `/workspaces/${owner.workspaceId}/invites`, { as: owner });
      check("retry after provider failure creates one pending invitation",
        retriedInvites.body.filter((record) => record.email === failedInvitationEmail && record.status === "pending").length === 1);

      const invitationRow = page.getByRole("row").filter({ hasText: invitationEmail });
      await invitationRow.getByRole("button", { name: "Copy Link" }).click();
      await page.getByText("Invite link copied — it only works for the invited email", { exact: true }).waitFor();
      const copiedInviteLink = await page.evaluate(() => navigator.clipboard.readText());
      check("copy invitation writes the correct invite URL to the clipboard",
        copiedInviteLink === `${config.appUrl}/invite/${invitation.token}`);
      await invitationRow.getByRole("button", { name: "Revoke" }).click();
      await page.getByRole("alertdialog", { name: "Revoke invitation" }).getByRole("button", { name: "Cancel" }).click();
      const inviteAfterCancel = await api("GET", `/workspaces/${owner.workspaceId}/invites`, { as: owner });
      check("canceling invitation revocation preserves the pending invite", inviteAfterCancel.body.find((record) => record.id === invitation.id)?.status === "pending");
      await page.getByRole("row").filter({ hasText: invitationEmail }).getByRole("button", { name: "Revoke" }).click();
      await page.getByRole("alertdialog", { name: "Revoke invitation" }).getByRole("button", { name: "Revoke" }).click();
      await page.getByText("Invitation revoked", { exact: true }).waitFor();
      const revokedInvite = await api("GET", `/workspaces/${owner.workspaceId}/invites`, { as: owner });
      check("revocation makes the invitation unusable", revokedInvite.body.find((record) => record.id === invitation.id)?.status === "revoked");

      const removableRow = page.getByRole("row").filter({ hasText: removableMember.email });
      await page.getByRole("button", { name: "Members" }).click();
      await page.getByRole("textbox", { name: "Search members by name or email" }).fill("");
      await removableRow.getByTitle("Remove member").click();
      await page.getByRole("alertdialog", { name: "Remove member" }).getByRole("button", { name: "Cancel" }).click();
      let currentMembers = await api("GET", `/workspaces/${owner.workspaceId}/members`, { as: owner });
      check("canceling member removal preserves membership", currentMembers.body.some((record) => record.userId === removableMember.id));
      await removableRow.getByTitle("Remove member").click();
      await page.getByRole("alertdialog", { name: "Remove member" }).getByRole("button", { name: "Remove", exact: true }).click();
      await page.getByText("Member removed from workspace", { exact: true }).waitFor();
      currentMembers = await api("GET", `/workspaces/${owner.workspaceId}/members`, { as: owner });
      check("confirmed member removal revokes workspace membership", !currentMembers.body.some((record) => record.userId === removableMember.id));

      await page.getByRole("row").filter({ hasText: member.email }).getByRole("combobox", { name: `Role for ${member.name}` }).selectOption({ label: "Normal Employee" });
      await page.getByText("Member role updated!", { exact: true }).waitFor();
      await page.getByRole("button", { name: "Roles & Permissions" }).click();
      page.once("dialog", (dialog) => dialog.accept());
      await page.getByTitle("Delete custom role").click();
      await page.getByText("Role deleted successfully", { exact: true }).waitFor();
      const rolesAfterDelete = await api("GET", `/workspaces/${owner.workspaceId}/roles`, { as: owner });
      check("custom role deletion is persisted and built-in roles remain", rolesAfterDelete.status === 200 && !rolesAfterDelete.body.some((role) => role.id === createdRole.id) && rolesAfterDelete.body.some((role) => role.isSystem), JSON.stringify({ status: rolesAfterDelete.status, customRoleStillPresent: rolesAfterDelete.body.some((role) => role.id === createdRole.id), systemRolesRemain: rolesAfterDelete.body.some((role) => role.isSystem) }));

      await page.getByRole("button", { name: "Teams" }).click();
      const teamName = `QA Team ${run}`;
      await page.getByRole("button", { name: "Create Team" }).click();
      const teamDialog = page.getByRole("dialog", { name: "Create Team" });
      await teamDialog.waitFor();
      await teamDialog.getByRole("button", { name: "Cancel", exact: true }).focus();
      await page.keyboard.press("Tab");
      check("team dialog traps keyboard focus and exposes a dialog name",
        await teamDialog.getByRole("button", { name: "Close" }).evaluate((element) => element === document.activeElement));
      await page.keyboard.press("Escape");
      check("Escape closes the team dialog and restores focus to its opener",
        await teamDialog.count() === 0 && await page.getByRole("button", { name: "Create Team" }).evaluate((element) => element === document.activeElement));
      await page.getByRole("button", { name: "Create Team" }).click();
      await page.getByLabel("Team Name *").fill(`${teamName} Cancelled`);
      await page.getByRole("button", { name: "Cancel", exact: true }).click();
      check("canceling team creation persists no team", !(await api("GET", "/teams", { as: owner, ws: owner.workspaceId })).body.some((team) => team.name === `${teamName} Cancelled`));
      await page.getByRole("button", { name: "Create Team" }).click();
      await page.getByLabel("Team Name *").fill(teamName);
      await page.getByLabel("Team Lead").selectOption(String(member.id));
      await page.getByRole("button", { name: "Save Team" }).click();
      await page.getByRole("heading", { name: teamName }).waitFor();
      const teamsAfterCreate = await api("GET", "/teams", { as: owner, ws: owner.workspaceId });
      check("team creation and lead assignment persist", teamsAfterCreate.status === 200 && teamsAfterCreate.body.some((team) => team.name === teamName && team.leadId === member.id));
      await page.getByRole("button", { name: "General" }).click();
      let releaseOldTeams;
      let resolveOldTeamsRequest;
      let resolveOldTeamsResponse;
      const oldTeamsStarted = new Promise((resolve) => { resolveOldTeamsRequest = resolve; });
      const oldTeamsSettled = new Promise((resolve) => { resolveOldTeamsResponse = resolve; });
      const oldTeamsGate = new Promise((resolve) => { releaseOldTeams = resolve; });
      await page.route(`${config.apiUrl}/teams`, async (route) => {
        const response = await route.fetch();
        resolveOldTeamsRequest();
        await oldTeamsGate;
        try {
          await route.fulfill({ response });
        } catch {
          // The context switch aborts this old workspace response.
        } finally {
          resolveOldTeamsResponse();
        }
      }, { times: 1 });
      await page.getByRole("button", { name: "Teams" }).click();
      await oldTeamsStarted;
      await page.getByRole("button").filter({ hasText: currentWorkspace.name }).first().click();
      await page.getByRole("button", { name: destination.body.name, exact: false }).click();
      await page.getByRole("heading", { name: destination.body.name, exact: true }).waitFor();
      await page.getByText("No teams yet.", { exact: true }).waitFor();
      releaseOldTeams();
      await oldTeamsSettled;
      check("Teams tab hides prior-workspace results after a workspace switch", await page.getByRole("heading", { name: teamName, exact: true }).count() === 0);
      await page.getByRole("button").filter({ hasText: destination.body.name }).first().click();
      await page.getByRole("button", { name: currentWorkspace.name, exact: false }).click();
      await page.getByRole("heading", { name: teamName, exact: true }).waitFor();

      const teamCard = page.getByRole("heading", { name: teamName, exact: true }).locator("../..");
      await teamCard.getByRole("button", { name: "Edit Team" }).click();
      await page.getByLabel("Reporting Manager").selectOption(String(member.id));
      await page.getByRole("button", { name: "Save Team" }).click();
      await page.getByRole("heading", { name: teamName, exact: true }).waitFor();
      await page.getByRole("heading", { name: teamName, exact: true }).locator("../..").getByRole("button", { name: "Edit Team" }).click();
      await page.getByLabel("Add a member").selectOption(String(member.id));
      await page.getByRole("button", { name: "Add", exact: true }).click();
      await page.getByRole("list").getByText(member.name, { exact: true }).waitFor();
      const updatedTeamResponse = await api("GET", "/teams", { as: owner, ws: owner.workspaceId });
      const updatedTeam = updatedTeamResponse.body.find((team) => team.name === teamName);
      check("team member addition and manager update persist", updatedTeam?.managerId === member.id && updatedTeam.members.some((teamMember) => teamMember.userId === member.id));
      await page.getByRole("button", { name: `Remove ${member.name} from the team` }).click();
      await page.getByRole("list").getByText(member.name, { exact: true }).waitFor({ state: "hidden" });
      const teamAfterMemberRemoval = await api("GET", "/teams", { as: owner, ws: owner.workspaceId });
      const remainingWorkspaceMember = await api("GET", `/workspaces/${owner.workspaceId}/members`, { as: owner });
      check("team member removal persists without deleting workspace membership", !teamAfterMemberRemoval.body.find((team) => team.name === teamName)?.members.some((teamMember) => teamMember.userId === member.id) && remainingWorkspaceMember.body.some((record) => record.userId === member.id));
      await page.getByRole("button", { name: "Save Team" }).click();
      await page.getByRole("heading", { name: teamName, exact: true }).waitFor();
      await page.getByRole("button", { name: `Delete ${teamName}` }).click();
      await page.getByRole("alertdialog", { name: "Delete team" }).getByRole("button", { name: "Delete team" }).click();
      await page.getByRole("heading", { name: teamName, exact: true }).waitFor({ state: "hidden" });
      const teamsAfterDelete = await api("GET", "/teams", { as: owner, ws: owner.workspaceId });
      check("team deletion removes only the selected team", !teamsAfterDelete.body.some((team) => team.name === teamName));

      await page.getByRole("button", { name: "General" }).click();
      const retriedWorkspaceName = `${renamedWorkspace} Retry`;
      await page.getByLabel(/Workspace Name/).fill(retriedWorkspaceName);
      await page.route(`${config.apiUrl}/workspaces/${owner.workspaceId}`, (route) =>
        route.request().method() === "PATCH"
          ? route.fulfill({ status: 503, contentType: "application/json", body: JSON.stringify({ message: "QA workspace service unavailable" }) })
          : route.continue(), { times: 1 });
      await page.getByRole("button", { name: "Save Changes" }).click();
      await page.getByText("QA workspace service unavailable", { exact: true }).waitFor();
      const workspaceAfterFailedSave = await api("GET", "/workspaces", { as: owner });
      check("failed general save keeps the draft and leaves persisted data unchanged",
        await page.getByLabel(/Workspace Name/).inputValue() === retriedWorkspaceName &&
        workspaceAfterFailedSave.body.find((workspace) => workspace.id === owner.workspaceId)?.name === currentWorkspace.name);
      await page.getByRole("button", { name: "Save Changes" }).click();
      await page.getByText("Workspace updated successfully!", { exact: true }).waitFor();
      const workspaceAfterSave = await api("GET", "/workspaces", { as: owner });
      check("retry after general-save failure persists the new name", workspaceAfterSave.body.find((workspace) => workspace.id === owner.workspaceId)?.name === retriedWorkspaceName);

      await page.getByLabel("New owner").selectOption(String(member.id));
      await page.getByRole("button", { name: "Transfer ownership" }).click();
      await page.getByRole("alertdialog", { name: "Transfer ownership?" }).getByRole("button", { name: "Transfer ownership" }).click();
      await page.getByText(`${member.name} now owns this workspace`, { exact: true }).waitFor();
      const workspacesAfterTransfer = await api("GET", "/workspaces", { as: member });
      check("ownership transfer persists and applies to the recipient", workspacesAfterTransfer.status === 200 && workspacesAfterTransfer.body.find((workspace) => workspace.id === owner.workspaceId)?.isOwner === true);

      const restrictedContext = await profile({ ...restrictedMember, workspaceId: owner.workspaceId });
      try {
        const restrictedPage = await open(restrictedContext, "/workspaces/settings");
        await restrictedPage.getByText("You do not have administrative permissions to manage roles, members, teams, or settings in this workspace.", { exact: true }).waitFor();
        check("restricted member sees no role or invitation administration controls", await restrictedPage.getByRole("button", { name: "Create Custom Role" }).count() === 0 && await restrictedPage.getByRole("button", { name: "Invite New Member" }).count() === 0);
        const normalRoleId = await roleIdOf(owner, "Normal Employee");
        const roleDenied = await api("POST", `/workspaces/${owner.workspaceId}/roles`, { as: restrictedMember, body: { name: `Forbidden ${run}`, permissions: [] } });
        const invitesDenied = await api("GET", `/workspaces/${owner.workspaceId}/invites`, { as: restrictedMember });
        const inviteMutationDenied = await api("POST", `/workspaces/${owner.workspaceId}/invites`, { as: restrictedMember, body: { email: `forbidden-${run}@qa.test`, roleId: normalRoleId } });
        check("server denies restricted role and invitation operations", roleDenied.status === 403 && invitesDenied.status === 403 && inviteMutationDenied.status === 403);
        check("restricted member cannot read another workspace's roles", (await api("GET", `/workspaces/${destination.body.id}/roles`, { as: restrictedMember })).status === 403);
      } finally {
        await restrictedContext.close();
      }

      const leavingContext = await profile(owner);
      try {
        const leavingPage = await open(leavingContext, "/workspaces/settings");
        await leavingPage.getByRole("button", { name: "General" }).click();
        await leavingPage.getByRole("button", { name: "Leave workspace", exact: true }).first().click();
        await leavingPage.getByRole("alertdialog", { name: "Leave workspace?" }).getByRole("button", { name: "Cancel" }).click();
        check("canceling leave-workspace confirmation preserves membership",
          (await api("GET", `/workspaces/${owner.workspaceId}/members`, { as: member })).body.some((record) => record.userId === owner.id));
        await leavingPage.getByRole("button", { name: "Leave workspace", exact: true }).first().click();
        await leavingPage.getByRole("alertdialog", { name: "Leave workspace?" }).getByRole("button", { name: "Leave workspace" }).click();
        await leavingPage.waitForURL(`${config.appUrl}/`, { timeout: 15_000 });
        check("confirmed leave removes the member while preserving the owner's workspace",
          !(await api("GET", `/workspaces/${owner.workspaceId}/members`, { as: member })).body.some((record) => record.userId === owner.id) &&
          (await api("GET", "/workspaces", { as: member })).body.some((workspace) => workspace.id === owner.workspaceId && workspace.isOwner));
      } finally {
        await leavingContext.close();
      }
      check("workspace settings page has no uncaught browser errors", page.errors.length === 0, page.errors.join(" | "));

      const deletingContext = await profile(member);
      try {
        const memberWorkspaceRecords = await api("GET", "/workspaces", { as: member });
        const workspaceToDelete = memberWorkspaceRecords.body.find((workspace) => workspace.id === member.workspaceId);
        if (!workspaceToDelete?.isOwner) throw new Error("Transferred owner could not load the workspace ownership fixture");
        const deletingPage = await open(deletingContext, "/workspaces/settings");
        await deletingPage.getByRole("button", { name: "General" }).waitFor();
        await deletingPage.getByRole("button", { name: "General" }).click();
        deletingPage.once("dialog", (dialog) => dialog.dismiss());
        await deletingPage.getByRole("button", { name: "Delete Workspace" }).click();
        check("canceling workspace deletion preserves the workspace",
          (await api("GET", "/workspaces", { as: member })).body.some((workspace) => workspace.id === member.workspaceId));
        deletingPage.once("dialog", (dialog) => dialog.accept(workspaceToDelete.name));
        await deletingPage.getByRole("button", { name: "Delete Workspace" }).click();
        await deletingPage.getByText("Workspace deleted successfully", { exact: true }).waitFor();
        await deletingPage.waitForURL(/\/workspaces(?:\?|$)/);
        check("confirmed deletion removes the selected workspace",
          !(await api("GET", "/workspaces", { as: member })).body.some((workspace) => workspace.id === member.workspaceId));
        check("workspace deletion flow has no uncaught browser errors", deletingPage.errors.length === 0, deletingPage.errors.join(" | "));
      } finally {
        await deletingContext.close();
      }
    } finally {
      await context.close();
    }
  });
}

async function teamsDirectory() {
  section("Browser: teams directory controls");
  await scenario("member directory filters, details, role updates, invitations and removal persist", async () => {
    const owner = await register("teamsdirectoryowner", { name: "Directory Owner" });
    const manager = await register("teamsdirectorymanager", { name: "Directory Manager" });
    const member = await register("teamsdirectorymember", { name: "Directory Member" });
    const removable = await register("teamsdirectoryremovable", { name: "Directory Removable" });
    const restricted = await register("teamsdirectoryrestricted", { name: "Directory Restricted" });
    await join(owner, manager, "Manager");
    await join(owner, member);
    await join(owner, removable);
    await join(owner, restricted);
    const workspaces = await api("GET", "/workspaces", { as: owner });
    const workspace = workspaces.body.find((item) => item.id === owner.workspaceId);
    if (!workspace) throw new Error("Teams directory workspace fixture could not be loaded");
    const context = await profile(owner);
    try {
      await context.grantPermissions(["clipboard-read", "clipboard-write"], { origin: config.appUrl });
      await context.route(`${config.apiUrl}/workspaces/${owner.workspaceId}/members`, (route) =>
        route.fulfill({ status: 503, contentType: "application/json", body: JSON.stringify({ message: "QA directory unavailable" }) }), { times: 1 });
      const page = await open(context, "/teams");
      await page.getByRole("alert").getByText("QA directory unavailable", { exact: true }).waitFor();
      check("failed member load reports a recoverable error without displaying incomplete records", await page.getByRole("heading", { name: member.name, exact: true }).count() === 0);
      await page.getByRole("button", { name: "Try again" }).click();
      await page.getByRole("heading", { name: "Directory Member" }).waitFor();
      const widths = [];
      for (const width of [320, 375, 390, 430, 768, 1024, 1280, 1440, 1920]) {
        await page.setViewportSize({ width, height: 850 });
        widths.push(await page.evaluate(() => ({ viewport: document.documentElement.clientWidth, content: document.documentElement.scrollWidth })));
      }
      check("teams directory fits supported viewport widths without page overflow", widths.every(({ viewport, content }) => content <= viewport), JSON.stringify(widths));
      await page.setViewportSize({ width: 1440, height: 900 });

      await page.getByRole("button", { name: "No department" }).click();
      check("department filter selects members without a profile department", await page.getByRole("heading", { name: "No department", exact: true }).isVisible() && await page.getByRole("heading", { name: member.name, exact: true }).isVisible());
      await page.getByRole("button", { name: "All members" }).click();
      await page.setViewportSize({ width: 320, height: 850 });
      await page.getByLabel("Department").selectOption("No department");
      check("mobile department selector applies the same directory filter", await page.getByRole("heading", { name: member.name, exact: true }).isVisible());
      await page.getByLabel("Department").selectOption("All members");
      await page.setViewportSize({ width: 1440, height: 900 });

      await page.getByRole("textbox", { name: "Search members" }).fill("no such person");
      check("member search returns an empty state without changing membership", await page.getByRole("heading", { name: "No members found" }).isVisible());
      await page.getByRole("textbox", { name: "Search members" }).fill(member.email);
      const memberCard = page.getByRole("heading", { name: member.name, exact: true }).locator("../..");
      await memberCard.waitFor();
      await memberCard.getByRole("link", { name: "Message" }).click();
      await page.waitForURL(/\/chat\?channel=dm-/);
      await page.goBack({ waitUntil: "domcontentloaded" });
      await page.getByRole("heading", { name: member.name, exact: true }).waitFor();
      await memberCard.getByRole("button", { name: `Actions for ${member.name}` }).click();
      await page.getByRole("button", { name: "View Profile" }).click();
      const profileDialog = page.getByRole("dialog", { name: "Member Profile" });
      await profileDialog.getByText(member.email, { exact: true }).waitFor();
      await page.keyboard.press("Tab");
      check("profile dialog keeps keyboard focus inside the dialog", await profileDialog.evaluate((dialog) => dialog.contains(document.activeElement)));
      await page.keyboard.press("Escape");
      check("profile modal exposes member details and Escape restores focus", await profileDialog.count() === 0 && await memberCard.getByRole("button", { name: `Actions for ${member.name}` }).evaluate((element) => element === document.activeElement));
      await memberCard.getByRole("button", { name: `Actions for ${member.name}` }).click();
      await page.getByRole("button", { name: "View Profile" }).click();
      await page.getByRole("dialog", { name: "Member Profile" }).getByRole("button", { name: "Close" }).click();
      check("profile close button closes its dialog", await page.getByRole("dialog", { name: "Member Profile" }).count() === 0);

      await page.getByRole("textbox", { name: "Search members" }).fill("");
      await page.getByLabel("Filter by status").selectOption("suspended");
      check("status filter shows no active members before suspension", await page.getByRole("heading", { name: member.name, exact: true }).count() === 0);
      await page.getByLabel("Filter by status").selectOption("all");
      await page.getByRole("textbox", { name: "Search members" }).fill(member.email);
      await memberCard.getByRole("button", { name: `Actions for ${member.name}` }).click();
      await page.getByRole("button", { name: "Edit Role & Access" }).click();
      const editDialog = page.getByRole("dialog", { name: `Edit ${member.name}` });
      const availableRoles = await api("GET", `/workspaces/${owner.workspaceId}/roles`, { as: owner });
      const elevatedRole = availableRoles.body.find((role) => /manager/i.test(role.name));
      const employeeRole = availableRoles.body.find((role) => /employee|member/i.test(role.name));
      if (!elevatedRole || !employeeRole) throw new Error("Workspace member role fixtures were not found");
      await editDialog.getByLabel("Workspace role").selectOption(String(elevatedRole.id));
      await editDialog.getByRole("button", { name: "Cancel" }).click();
      const canceledRoleRecords = await api("GET", `/workspaces/${owner.workspaceId}/members`, { as: owner });
      check("canceling a member role draft leaves the persisted role unchanged", canceledRoleRecords.body.find((record) => record.userId === member.id)?.roleId === employeeRole.id);
      await memberCard.getByRole("button", { name: `Actions for ${member.name}` }).click();
      await page.getByRole("button", { name: "Edit Role & Access" }).click();
      const roleDialog = page.getByRole("dialog", { name: `Edit ${member.name}` });
      await roleDialog.getByLabel("Workspace role").selectOption(String(elevatedRole.id));
      await roleDialog.getByRole("button", { name: "Save Changes" }).click();
      await page.getByText("Member updated", { exact: true }).waitFor();
      const roleRecords = await api("GET", `/workspaces/${owner.workspaceId}/members`, { as: owner });
      check("role assignment is persisted for the selected member", roleRecords.status === 200 && roleRecords.body.find((record) => record.userId === member.id)?.roleId === elevatedRole.id);
      await memberCard.getByRole("button", { name: `Actions for ${member.name}` }).click();
      await page.getByRole("button", { name: "Edit Role & Access" }).click();
      const statusDialog = page.getByRole("dialog", { name: `Edit ${member.name}` });
      await statusDialog.getByLabel("Workspace role").selectOption(String(employeeRole.id));
      await statusDialog.getByLabel("Title shown to others (optional)").fill("QA Support Lead");
      await statusDialog.getByLabel("Access").selectOption("suspended");
      await statusDialog.getByRole("button", { name: "Save Changes" }).click();
      await page.getByText("Member updated", { exact: true }).waitFor();
      const suspendedMembers = await api("GET", `/workspaces/${owner.workspaceId}/members`, { as: owner });
      const editedMember = suspendedMembers.body.find((record) => record.userId === member.id);
      check("member status and custom title edits are persisted", suspendedMembers.status === 200 && editedMember?.status === "suspended" && editedMember.customRoleLabel === "QA Support Lead");
      await page.getByLabel("Filter by status").selectOption("active");
      await page.getByRole("heading", { name: member.name, exact: true }).waitFor({ state: "hidden" });
      check("active filter excludes a suspended member", await page.getByRole("heading", { name: member.name, exact: true }).count() === 0);
      await page.getByLabel("Filter by status").selectOption("suspended");
      await page.getByRole("heading", { name: member.name, exact: true }).waitFor();
      await page.getByLabel("Filter by status").selectOption("all");

      await page.getByRole("button", { name: "Invite Member" }).click();
      const inviteDialog = page.getByRole("dialog", { name: "Invite Workspace Member" });
      await inviteDialog.getByLabel("Email Address").fill(`teams-directory-cancel-${run}@qa.test`);
      await inviteDialog.getByRole("button", { name: "Cancel" }).click();
      check("canceling an invitation closes the form and creates no invitation", await inviteDialog.count() === 0 && !(await api("GET", `/workspaces/${owner.workspaceId}/invites`, { as: owner })).body.some((invite) => invite.email === `teams-directory-cancel-${run}@qa.test`));
      await page.getByRole("button", { name: "Invite Member" }).click();
      await page.keyboard.press("Escape");
      check("Escape closes the invite dialog and restores focus", await inviteDialog.count() === 0 && await page.getByRole("button", { name: "Invite Member" }).evaluate((element) => element === document.activeElement));
      await page.getByRole("button", { name: "Invite Member" }).click();
      await inviteDialog.getByLabel("Email Address").fill(`teams-directory-${run}@qa.test`);
      const inviteRole = availableRoles.body.find((role) => /employee|member/i.test(role.name));
      if (!inviteRole) throw new Error("Least-privilege workspace role fixture was not found");
      await inviteDialog.getByLabel("Workspace Role").selectOption(String(inviteRole.id));
      const retryEmail = `teams-directory-retry-${run}@qa.test`;
      await inviteDialog.getByLabel("Email Address").fill(retryEmail);
      await page.route(`${config.apiUrl}/workspaces/${owner.workspaceId}/invites`, (route) =>
        route.request().method() === "POST"
          ? route.fulfill({ status: 503, contentType: "application/json", body: JSON.stringify({ message: "QA invite provider unavailable" }) })
          : route.continue(), { times: 1 });
      await inviteDialog.getByRole("button", { name: "Send Invite" }).click();
      await page.getByText("QA invite provider unavailable", { exact: true }).waitFor();
      check("invite failure preserves the entered address for retry", await inviteDialog.getByLabel("Email Address").inputValue() === retryEmail && await inviteDialog.getByRole("button", { name: "Send Invite" }).isEnabled());
      await inviteDialog.getByRole("button", { name: "Send Invite" }).click();
      await page.getByText("Invitation sent", { exact: true }).waitFor();
      const retryInvitations = await api("GET", `/workspaces/${owner.workspaceId}/invites`, { as: owner });
      check("retry after provider recovery creates exactly one invitation", retryInvitations.body.filter((invite) => invite.email === retryEmail && invite.status === "pending").length === 1);
      await page.getByRole("button", { name: "Done" }).click();
      await page.getByRole("button", { name: "Invite Member" }).click();
      await inviteDialog.getByLabel("Email Address").fill(`teams-directory-${run}@qa.test`);
      await inviteDialog.getByLabel("Workspace Role").selectOption(String(inviteRole.id));
      await inviteDialog.getByRole("button", { name: "Send Invite" }).click();
      await page.getByText("Invitation sent", { exact: true }).waitFor();
      const pendingInvites = await api("GET", `/workspaces/${owner.workspaceId}/invites`, { as: owner });
      const createdInvite = pendingInvites.body.find((invite) => invite.email === `teams-directory-${run}@qa.test`);
      check("invite control creates a pending invitation with the selected role", pendingInvites.status === 200 && createdInvite?.roleId === inviteRole.id && createdInvite.status === "pending");
      await inviteDialog.getByRole("button", { name: "Copy invitation link" }).click();
      check("invitation copy writes the matching token URL", await page.evaluate(() => navigator.clipboard.readText()) === `${config.appUrl}/invite/${createdInvite.token}`);
      await page.getByRole("button", { name: "Done" }).click();

      await page.getByRole("textbox", { name: "Search members" }).fill(removable.email);
      const removableCard = page.getByRole("heading", { name: removable.name, exact: true }).locator("../..");
      await removableCard.getByRole("button", { name: `Actions for ${removable.name}` }).click();
      await page.getByRole("button", { name: "Remove from workspace" }).click();
      const removeDialog = page.getByRole("dialog", { name: "Remove Member" });
      await removeDialog.getByRole("button", { name: "Cancel" }).click();
      check("canceling member removal preserves membership", (await api("GET", `/workspaces/${owner.workspaceId}/members`, { as: owner })).body.some((record) => record.userId === removable.id));
      await removableCard.getByRole("button", { name: `Actions for ${removable.name}` }).click();
      await page.getByRole("button", { name: "Remove from workspace" }).click();
      await page.getByRole("dialog", { name: "Remove Member" }).getByRole("button", { name: "Remove", exact: true }).click();
      await page.getByText(`${removable.name} was removed from the workspace`, { exact: true }).waitFor();
      check("confirmed removal revokes workspace membership", !(await api("GET", `/workspaces/${owner.workspaceId}/members`, { as: owner })).body.some((record) => record.userId === removable.id));

      const destination = await api("POST", "/workspaces", { as: owner, body: { name: `Teams switch ${run}` } });
      if (destination.status !== 201) throw new Error(`Could not create the second workspace: ${describe(destination)}`);
      await page.reload({ waitUntil: "domcontentloaded" });
      await page.getByRole("heading", { name: member.name, exact: true }).waitFor();
      let releaseMembers;
      let resolveMembersStarted;
      let resolveMembersSettled;
      const membersStarted = new Promise((resolve) => { resolveMembersStarted = resolve; });
      const membersSettled = new Promise((resolve) => { resolveMembersSettled = resolve; });
      const membersGate = new Promise((resolve) => { releaseMembers = resolve; });
      await page.route(`${config.apiUrl}/workspaces/${owner.workspaceId}/members`, async (route) => {
        const response = await route.fetch();
        resolveMembersStarted();
        await membersGate;
        try { await route.fulfill({ response }); } catch { /* Switching workspace aborts the stale response. */ }
        finally { resolveMembersSettled(); }
      }, { times: 1 });
      await page.reload({ waitUntil: "domcontentloaded" });
      await membersStarted;
      await page.getByRole("button").filter({ hasText: workspace.name }).first().click();
      const destinationMembersResponse = page.waitForResponse((response) => response.url().includes(`/workspaces/${destination.body.id}/members`) && response.ok());
      await page.getByRole("button", { name: destination.body.name, exact: false }).click();
      await destinationMembersResponse;
      check("old workspace members are hidden immediately after switching context", await page.getByRole("heading", { name: member.name, exact: true }).count() === 0);
      releaseMembers();
      await membersSettled;
      check("late member response cannot restore the previous workspace directory", await page.getByRole("heading", { name: member.name, exact: true }).count() === 0);
      check("teams directory journey has no uncaught browser errors", page.errors.length === 0, page.errors.join(" | "));

      const restrictedContext = await profile({ ...restricted, workspaceId: owner.workspaceId });
      try {
        const restrictedPage = await open(restrictedContext, "/teams");
        await restrictedPage.getByRole("heading", { name: member.name, exact: true }).waitFor();
        await restrictedPage.getByRole("button", { name: `Actions for ${member.name}` }).click();
        check("restricted directory member can view profiles but has no management actions", await restrictedPage.getByRole("button", { name: "Invite Member" }).count() === 0 && await restrictedPage.getByRole("button", { name: "View Profile" }).count() === 1 && await restrictedPage.getByRole("button", { name: "Edit Role & Access" }).count() === 0 && await restrictedPage.getByRole("button", { name: "Remove from workspace" }).count() === 0);
        const deniedUpdate = await api("PATCH", `/workspaces/${owner.workspaceId}/members/${member.id}`, { as: restricted, ws: owner.workspaceId, body: { status: "active" } });
        const deniedInvite = await api("POST", `/workspaces/${owner.workspaceId}/invites`, { as: restricted, ws: owner.workspaceId, body: { email: `denied-${run}@qa.test`, roleId: inviteRole.id } });
        check("server denies restricted member update and invite requests", deniedUpdate.status === 403 && deniedInvite.status === 403);
        check("restricted directory has no uncaught browser errors", restrictedPage.errors.length === 0, restrictedPage.errors.join(" | "));
      } finally {
        await restrictedContext.close();
      }
    } finally {
      await context.close();
    }

    const managerContext = await profile({ ...manager, workspaceId: owner.workspaceId });
    try {
      const managerPage = await open(managerContext, "/teams");
      await managerPage.getByRole("heading", { name: "Directory Member", exact: true }).waitFor();
      await managerPage.getByRole("button", { name: "Invite Member" }).click();
      const managerInviteDialog = managerPage.getByRole("dialog", { name: "Invite Workspace Member" });
      await managerInviteDialog.waitFor();
      check("Manager invite role choices do not offer built-in Admin",
        await managerInviteDialog.locator("#invite-role option").evaluateAll((options) =>
          options.every((option) => option.textContent?.trim() !== "Admin")));
      const adminRole = await roleIdOf(owner, "Admin");
      const attemptedAdminInvite = await api("POST", `/workspaces/${owner.workspaceId}/invites`, {
        as: manager,
        ws: owner.workspaceId,
        body: { email: `manager-admin-${run}@qa.test`, roleId: adminRole },
      });
      check("server denies Manager attempts to invite a member as workspace Admin", attemptedAdminInvite.status === 403);
      check("Manager invite dialog remains usable after denied escalation",
        await managerInviteDialog.getByLabel("Email Address").isVisible());
    } finally {
      await managerContext.close();
    }
  });
}

async function projectsDirectory() {
  section("Browser: projects directory controls");
  await scenario("project directory filters, views, creation and visibility follow workspace scope", async () => {
    const owner = await register("projectdirectoryowner", { name: "Projects Owner" });
    const member = await register("projectdirectorymember", { name: "Projects Member" });
    const restricted = await register("projectdirectoryrestricted", { name: "Projects Restricted" });
    await join(owner, member);
    await join(owner, restricted);
    const ownerWorkspace = (await api("GET", "/workspaces", { as: owner })).body.find((item) => item.id === owner.workspaceId);
    if (!ownerWorkspace) throw new Error("Project directory workspace fixture could not be loaded");
    const teamName = `Directory Team ${run}`;
    const team = await api("POST", "/teams", { as: owner, ws: owner.workspaceId, body: { name: teamName } });
    if (team.status !== 201) throw new Error(`Could not create project team fixture: ${describe(team)}`);
    const visibleProject = await api("POST", "/projects", {
      as: owner,
      ws: owner.workspaceId,
      body: { name: `Visible Project ${run}`, description: "Directory search description", teamId: team.body.id, assignedUserIds: [member.id] },
    });
    const secondProject = await api("POST", "/projects", { as: owner, ws: owner.workspaceId, body: { name: `Second Project ${run}` } });
    if (visibleProject.status !== 201 || secondProject.status !== 201) throw new Error("Could not create project directory records");
    const visibleProjectLink = (page) => page.locator(`a[href="/projects/${visibleProject.body.id}"]`);
    const secondProjectLink = (page) => page.locator(`a[href="/projects/${secondProject.body.id}"]`);
    const context = await profile(owner);
    try {
      await context.route(`${config.apiUrl}/projects`, (route) =>
        route.request().method() === "GET"
          ? route.fulfill({ status: 503, contentType: "application/json", body: JSON.stringify({ message: "QA projects unavailable" }) })
          : route.continue(), { times: 1 });
      const page = await open(context, "/projects");
      await page.getByRole("alert").getByText("QA projects unavailable", { exact: true }).waitFor();
      check("project load error is explicit and does not show an incomplete list", await visibleProjectLink(page).count() === 0);
      const retryProjectsResponse = page.waitForResponse((response) => response.url() === `${config.apiUrl}/projects` && response.request().method() === "GET" && response.ok());
      await page.getByRole("button", { name: "Try again" }).click();
      const retryProjects = await retryProjectsResponse.then((response) => response.json());
      check("project retry API returns the authorized workspace records", Array.isArray(retryProjects) && retryProjects.some((project) => project.id === visibleProject.body.id));
      await visibleProjectLink(page).waitFor();

      await page.getByRole("textbox", { name: "Search projects" }).fill("Directory search description");
      check("project search matches descriptions as well as names", await visibleProjectLink(page).count() === 1 && await secondProjectLink(page).count() === 0);
      await page.getByRole("textbox", { name: "Search projects" }).fill("no matching project");
      check("project search provides the empty state", await page.getByRole("heading", { name: "No projects found" }).isVisible());
      await page.getByRole("textbox", { name: "Search projects" }).fill("");

      await page.getByRole("button", { name: "List view" }).click();
      await page.getByRole("link", { name: visibleProject.body.name, exact: true }).waitFor();
      check("list view toggle updates its pressed state and preserves project links", await page.getByRole("button", { name: "List view" }).getAttribute("aria-pressed") === "true" && await page.getByRole("link", { name: secondProject.body.name, exact: true }).count() === 1);
      await page.getByRole("button", { name: "Grid view" }).click();
      await visibleProjectLink(page).focus();
      await page.keyboard.press("Enter");
      await page.waitForURL((url) => url.pathname === `/projects/${visibleProject.body.id}`, { waitUntil: "domcontentloaded" });
      await page.goBack({ waitUntil: "domcontentloaded" });
      await visibleProjectLink(page).waitFor();
      check("grid project cards navigate with keyboard activation", new URL(page.url()).pathname === "/projects");
      const widths = [];
      for (const width of [320, 375, 390, 430, 768, 1024, 1280, 1440, 1920]) {
        await page.setViewportSize({ width, height: 850 });
        widths.push(await page.evaluate(() => ({ viewport: document.documentElement.clientWidth, content: document.documentElement.scrollWidth })));
      }
      check("project directory has no page-level horizontal overflow at target widths", widths.every(({ viewport, content }) => content <= viewport), JSON.stringify(widths));
      await page.setViewportSize({ width: 1440, height: 900 });

      await page.getByRole("button", { name: "Create Project" }).first().click();
      const createDialog = page.getByRole("dialog", { name: "Create New Project" });
      await createDialog.waitFor();
      check("project form has associated fields and a disabled empty submit", await createDialog.getByLabel("Project Name").isVisible() && await createDialog.getByLabel("Description").isVisible() && await createDialog.getByLabel("Assign Team (Optional)").isVisible() && await createDialog.getByRole("button", { name: "Create Project" }).isDisabled());
      await createDialog.getByLabel("Project Name").fill("   ");
      check("whitespace-only project names cannot be submitted", await createDialog.getByRole("button", { name: "Create Project" }).isDisabled());
      await createDialog.getByLabel("Project Name").fill(`Canceled Project ${run}`);
      await createDialog.getByRole("button", { name: "Cancel" }).click();
      check("canceling project creation persists no project", !(await api("GET", "/projects", { as: owner, ws: owner.workspaceId })).body.some((project) => project.name === `Canceled Project ${run}`));

      await page.getByRole("button", { name: "Create Project" }).first().click();
      const realDialog = page.getByRole("dialog", { name: "Create New Project" });
      await page.keyboard.press("Tab");
      check("project dialog keeps keyboard focus within modal controls", await realDialog.evaluate((dialog) => dialog.contains(document.activeElement)));
      await page.keyboard.press("Escape");
      check("Escape closes the project dialog and restores its opener", await realDialog.count() === 0 && await page.getByRole("button", { name: "Create Project" }).first().evaluate((element) => element === document.activeElement));
      await page.getByRole("button", { name: "Create Project" }).first().click();
      const projectDialog = page.getByRole("dialog", { name: "Create New Project" });
      const createdName = `Created Project ${run}`;
      await projectDialog.getByLabel("Project Name").fill(createdName);
      await projectDialog.getByLabel("Description").fill("Persisted from the project directory");
      await projectDialog.getByLabel("Assign Team (Optional)").selectOption(String(team.body.id));
      await page.route(`${config.apiUrl}/projects`, (route) =>
        route.request().method() === "POST"
          ? route.fulfill({ status: 503, contentType: "application/json", body: JSON.stringify({ message: "QA project service unavailable" }) })
          : route.continue(), { times: 1 });
      await projectDialog.getByRole("button", { name: "Create Project" }).click();
      await page.getByText("QA project service unavailable", { exact: true }).waitFor();
      check("failed project creation retains its form values for retry", await projectDialog.getByLabel("Project Name").inputValue() === createdName && await projectDialog.getByLabel("Description").inputValue() === "Persisted from the project directory" && await projectDialog.getByLabel("Assign Team (Optional)").inputValue() === String(team.body.id));
      await projectDialog.getByRole("button", { name: "Create Project" }).click();
      await page.waitForURL(/\/projects\/\d+$/);
      const createdProject = await api("GET", "/projects", { as: owner, ws: owner.workspaceId });
      const persisted = createdProject.body.find((project) => project.name === createdName);
      check("retry creates a project once with description and selected team", createdProject.status === 200 && createdProject.body.filter((project) => project.name === createdName).length === 1 && persisted?.teamId === team.body.id && persisted.description === "Persisted from the project directory");
      check("project creation navigates to the persisted project", new URL(page.url()).pathname === `/projects/${persisted?.id}`);

      const restrictedContext = await profile({ ...restricted, workspaceId: owner.workspaceId });
      try {
        const restrictedPage = await open(restrictedContext, "/projects");
        await restrictedPage.getByRole("heading", { name: "Projects", exact: true }).waitFor();
        check("role without project creation permission cannot see create controls", await restrictedPage.getByRole("button", { name: "Create Project" }).count() === 0);
        const deniedCreate = await api("POST", "/projects", { as: restricted, ws: owner.workspaceId, body: { name: `Denied Project ${run}` } });
        check("server rejects direct project creation without permission", deniedCreate.status === 403);
        const unrelatedWorkspace = await api("POST", "/workspaces", { as: owner, body: { name: `Projects isolated ${run}` } });
        if (unrelatedWorkspace.status !== 201) throw new Error("Could not create project isolation fixture");
        const otherWorkspaceProject = await api("POST", "/projects", { as: owner, ws: unrelatedWorkspace.body.id, body: { name: `Private project ${run}` } });
        if (otherWorkspaceProject.status !== 201) throw new Error("Could not create cross-workspace project fixture");
        const visibleIds = (await api("GET", "/projects", { as: owner, ws: owner.workspaceId })).body.map((project) => project.id);
        check("project listing remains scoped to the selected workspace", !visibleIds.includes(otherWorkspaceProject.body.id));
        check("restricted project route has no uncaught browser errors", restrictedPage.errors.length === 0, restrictedPage.errors.join(" | "));
      } finally {
        await restrictedContext.close();
      }
      check("project creation journey has no uncaught browser errors", page.errors.length === 0, page.errors.join(" | "));

      const destinationWorkspace = await api("POST", "/workspaces", { as: owner, body: { name: `Project switch ${run}` } });
      if (destinationWorkspace.status !== 201) throw new Error("Could not create project workspace-switch fixture");
      await page.goto(`${config.appUrl}/projects`, { waitUntil: "domcontentloaded" });
      await visibleProjectLink(page).waitFor();
      let releaseOldProjects;
      let resolveOldProjectsStarted;
      let resolveOldProjectsSettled;
      const oldProjectsStarted = new Promise((resolve) => { resolveOldProjectsStarted = resolve; });
      const oldProjectsSettled = new Promise((resolve) => { resolveOldProjectsSettled = resolve; });
      const oldProjectsGate = new Promise((resolve) => { releaseOldProjects = resolve; });
      await page.route(`${config.apiUrl}/projects`, async (route) => {
        if (route.request().method() !== "GET" || route.request().headers()["x-workspace-id"] !== String(owner.workspaceId)) {
          await route.continue();
          return;
        }
        const response = await route.fetch();
        resolveOldProjectsStarted();
        await oldProjectsGate;
        try { await route.fulfill({ response }); } catch { /* The workspace change cancels this stale response. */ }
        finally { resolveOldProjectsSettled(); }
      }, { times: 1 });
      await page.reload({ waitUntil: "domcontentloaded" });
      await oldProjectsStarted;
      await page.getByRole("button").filter({ hasText: ownerWorkspace.name }).first().click();
      const destinationProjectsResponse = page.waitForResponse((response) =>
        response.url() === `${config.apiUrl}/projects` && response.request().method() === "GET" && response.request().headers()["x-workspace-id"] === String(destinationWorkspace.body.id) && response.ok(),
      );
      await page.getByRole("button", { name: destinationWorkspace.body.name, exact: false }).click();
      await destinationProjectsResponse;
      await page.getByRole("heading", { name: "No projects found" }).waitFor();
      check("previous workspace project cards are hidden immediately after switching", await visibleProjectLink(page).count() === 0);
      releaseOldProjects();
      await oldProjectsSettled;
      check("late project response cannot restore records from the previous workspace", await visibleProjectLink(page).count() === 0);
    } finally {
      await context.close();
    }
  });
}

async function projectDetail() {
  section("Browser: project detail permissions and persistence");
  await scenario("project assignment and settings persist under project access rules", async () => {
    const owner = await register("projectdetailowner", { name: "Detail Owner" });
    const member = await register("projectdetailmember", { name: "Detail Member" });
    const restricted = await register("projectdetailrestricted", { name: "Detail Restricted" });
    await join(owner, member);
    await join(owner, restricted);
    const created = await api("POST", "/projects", {
      as: owner,
      ws: owner.workspaceId,
      body: { name: `Detail Project ${run}`, description: "Initial project details" },
    });
    if (created.status !== 201) throw new Error(`Could not create project detail fixture: ${describe(created)}`);
    const dueDate = new Date();
    const dueDateKey = `${dueDate.getFullYear()}-${String(dueDate.getMonth() + 1).padStart(2, "0")}-${String(dueDate.getDate()).padStart(2, "0")}`;
    const taskTitle = `Project View Task ${run}`;
    const taskFixture = await api("POST", "/tasks", {
      as: owner,
      ws: owner.workspaceId,
      body: { title: taskTitle, projectId: created.body.id, status: "in_progress", priority: "low", dueDate: dueDateKey },
    });
    if (taskFixture.status !== 201) throw new Error(`Could not create project-view task fixture: ${describe(taskFixture)}`);

    const context = await profile(owner);
    try {
      await context.route(`${config.apiUrl}/projects/${created.body.id}`, (route) =>
        route.request().method() === "GET"
          ? route.fulfill({ status: 503, contentType: "application/json", body: JSON.stringify({ message: "QA project detail unavailable" }) })
          : route.continue(), { times: 1 });
      const page = await open(context, `/projects/${created.body.id}`);
      await page.getByRole("alert").getByText("QA project detail unavailable", { exact: true }).waitFor();
      check("project load failure is announced and offers recovery", await page.getByRole("button", { name: "Try again" }).isVisible());
      await page.getByRole("button", { name: "Try again" }).click();
      await page.getByRole("heading", { name: created.body.name, exact: true }).waitFor();
      check("project detail renders its persisted title and project view controls", await page.getByRole("button", { name: "Board" }).getAttribute("aria-pressed") === "true" && await page.getByRole("button", { name: "Settings" }).count() === 1);
      await scanProjectAccessibility(page, "project Board");
      const detailWidths = [];
      for (const width of [320, 375, 390, 430, 768, 1024, 1280, 1440, 1920]) {
        await page.setViewportSize({ width, height: 900 });
        detailWidths.push(await page.evaluate(() => ({
          viewport: window.innerWidth,
          document: document.documentElement.scrollWidth,
          body: document.body.scrollWidth,
        })));
      }
      check("project detail has no page-level horizontal overflow at nine viewport widths", detailWidths.every(({ viewport, document, body }) => document <= viewport && body <= viewport), JSON.stringify(detailWidths));
      await page.setViewportSize({ width: 1440, height: 900 });

      await page.getByRole("button", { name: "Assign team members to this project" }).click();
      const teamDialog = page.getByRole("dialog", { name: "Project Team & Assignments" });
      await teamDialog.waitFor();
      await page.waitForFunction(() => document.activeElement?.id === "project-team-member");
      check("assignment dialog moves focus to its first form control", await page.getByLabel("Select Member").evaluate((element) => element === document.activeElement));
      await page.getByLabel("Select Member").selectOption(String(member.id));
      await page.waitForFunction(() => {
        const submit = document.querySelector('[aria-labelledby="project-team-dialog-title"] button[type="submit"]');
        return submit instanceof HTMLButtonElement && !submit.disabled;
      });
      await teamDialog.getByRole("button", { name: "Close project team dialog" }).focus();
      await page.keyboard.press("Shift+Tab");
      const assignmentFocusState = await teamDialog.evaluate((dialog) => {
        const controls = dialog.querySelectorAll('button:not([disabled]), input:not([disabled]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"])');
        const orderedControls = Array.from(controls);
        return {
          isLast: orderedControls.at(-1) === document.activeElement,
          activeIndex: orderedControls.indexOf(document.activeElement),
          controls: orderedControls.map((control) => `${control.tagName}:${control.id || control.getAttribute("aria-label") || control.getAttribute("title") || control.textContent?.trim()}`),
          active: document.activeElement instanceof HTMLElement ? `${document.activeElement.tagName}:${document.activeElement.id || document.activeElement.getAttribute("aria-label") || document.activeElement.getAttribute("title") || document.activeElement.textContent?.trim()}` : null,
        };
      });
      check("assignment dialog wraps reverse focus to its last available control", assignmentFocusState.isLast, JSON.stringify(assignmentFocusState));
      await page.keyboard.press("Tab");
      check("assignment dialog wraps forward focus to its first control", await teamDialog.getByRole("button", { name: "Close project team dialog" }).evaluate((element) => element === document.activeElement));
      await page.keyboard.press("Escape");
      await teamDialog.waitFor({ state: "hidden" });
      check("Escape closes assignment dialog and restores trigger focus", await page.getByRole("button", { name: "Assign team members to this project" }).evaluate((element) => element === document.activeElement));
      await page.getByRole("button", { name: "Assign team members to this project" }).click();
      await teamDialog.waitFor();
      await teamDialog.getByLabel("Select Member").selectOption(String(member.id));
      await teamDialog.getByLabel("Project Role").selectOption("Developer");
      await teamDialog.getByRole("button", { name: "Assign to Project" }).click();
      await visible(page, "Member assigned to project");
      const afterAssignment = await api("GET", `/projects/${created.body.id}`, { as: owner, ws: owner.workspaceId });
      check("project assignment is persisted with its selected role", afterAssignment.status === 200 && afterAssignment.body.members?.some((entry) => entry.userId === member.id && entry.role === "Developer"));

      await teamDialog.getByTitle("Remove from project").last().click();
      const removeDialog = page.getByRole("alertdialog", { name: "Remove member" });
      await removeDialog.waitFor();
      await removeDialog.getByRole("button", { name: "Cancel" }).click();
      const afterCancelRemoval = await api("GET", `/projects/${created.body.id}`, { as: owner, ws: owner.workspaceId });
      check("canceling member removal preserves project membership", afterCancelRemoval.body.members?.some((entry) => entry.userId === member.id));

      await teamDialog.getByTitle("Remove from project").last().click();
      const confirmRemoval = page.getByRole("alertdialog", { name: "Remove member" });
      await confirmRemoval.getByRole("button", { name: "Remove", exact: true }).click();
      await visible(page, "Member removed from project");
      const afterRemoval = await api("GET", `/projects/${created.body.id}`, { as: owner, ws: owner.workspaceId });
      check("confirmed member removal is persisted", afterRemoval.status === 200 && !afterRemoval.body.members?.some((entry) => entry.userId === member.id));

      await teamDialog.getByRole("button", { name: "Close project team dialog" }).click();
      await teamDialog.waitFor({ state: "hidden" });
      const settingsTab = page.getByRole("button", { name: "Settings" });
      await settingsTab.focus();
      await page.keyboard.press("Enter");
      await page.getByLabel("Project Name").fill(`Updated Detail Project ${run}`);
      await page.getByLabel("Description").fill("Updated from the project detail settings page");
      await page.getByRole("button", { name: "Save Changes" }).click();
      await visible(page, "Project settings saved");
      const afterUpdate = await api("GET", `/projects/${created.body.id}`, { as: owner, ws: owner.workspaceId });
      check("project settings save persists the edited fields", afterUpdate.status === 200 && afterUpdate.body.name === `Updated Detail Project ${run}` && afterUpdate.body.description === "Updated from the project detail settings page");
      await scanProjectAccessibility(page, "project Settings");

      const boardTab = page.getByRole("button", { name: "Board" });
      await boardTab.focus();
      await page.keyboard.press("Enter");
      await page.getByText(taskTitle, { exact: true }).first().waitFor();
      check("project Board shows only its persisted task fixture", await page.getByText(taskTitle, { exact: true }).count() >= 1);
      await page.getByRole("button", { name: "Add Task", exact: true }).click();
      const addTaskDialog = page.getByRole("dialog", { name: "Add New Task" });
      await addTaskDialog.waitFor();
      const createdTaskTitle = `Board Created Task ${run}`;
      await page.waitForFunction(() => document.activeElement?.id === "project-task-title", { timeout: 3000 }).catch(() => undefined);
      check("Board task dialog labels fields and moves focus to its title", await page.evaluate(() => document.activeElement?.id === "project-task-title") && await addTaskDialog.getByLabel("Description").isVisible());
      await page.keyboard.press("Shift+Tab");
      check("Board task dialog preserves reverse tab order before its first control", await page.evaluate(() => document.activeElement?.getAttribute("aria-label") === "Close"));
      await page.keyboard.press("Shift+Tab");
      check("Board task dialog wraps reverse focus to the last enabled control", await addTaskDialog.getByRole("button", { name: "Cancel", exact: true }).evaluate((button) => button === document.activeElement));
      await page.keyboard.press("Tab");
      check("Board task dialog wraps forward keyboard focus at its last control", await page.evaluate(() => document.activeElement?.getAttribute("aria-label") === "Close"));
      await page.keyboard.press("Tab");
      check("Board task dialog keyboard order reaches the first form field", await page.evaluate(() => document.activeElement?.id === "project-task-title"));
      await page.keyboard.press("Escape");
      await addTaskDialog.waitFor({ state: "hidden" });
      check("Escape closes the Board task dialog and restores focus", await page.getByRole("button", { name: "Add Task", exact: true }).first().evaluate((button) => button === document.activeElement));
      await page.getByRole("button", { name: "Add Task", exact: true }).click();
      await addTaskDialog.waitFor();
      check("Board task form prevents empty and whitespace submissions", await addTaskDialog.getByRole("button", { name: "Add Task", exact: true }).isDisabled());
      await addTaskDialog.getByLabel("Task Title").fill("   ");
      check("Board task form keeps whitespace-only submission disabled", await addTaskDialog.getByRole("button", { name: "Add Task", exact: true }).isDisabled());
      await addTaskDialog.getByLabel("Task Title").fill(createdTaskTitle);
      await page.keyboard.press("Shift+Tab");
      await page.keyboard.press("Shift+Tab");
      check("enabled Board task submission is the dialog's last keyboard control", await addTaskDialog.getByRole("button", { name: "Add Task", exact: true }).evaluate((button) => button === document.activeElement));
      await page.keyboard.press("Tab");
      await page.keyboard.press("Tab");
      check("enabled Board task dialog returns keyboard focus to its title", await page.evaluate(() => document.activeElement?.id === "project-task-title"));
      const createTaskResponse = page.waitForResponse((response) => response.url() === `${config.apiUrl}/tasks` && response.request().method() === "POST");
      await addTaskDialog.getByRole("button", { name: "Add Task", exact: true }).click();
      const createdTaskResponse = await createTaskResponse;
      const createdTaskRows = await api("GET", `/tasks?projectId=${created.body.id}`, { as: owner, ws: owner.workspaceId });
      const createdThroughBoard = Array.isArray(createdTaskRows.body) ? createdTaskRows.body.find((entry) => entry.title === createdTaskTitle) : null;
      check("Board creates exactly one project task and persists it", createdTaskResponse.status() === 201 && createdTaskRows.status === 200 && createdTaskRows.body.filter((entry) => entry.title === createdTaskTitle).length === 1 && createdThroughBoard?.status === "todo");

      const updatedTaskTitle = `Board Edited Task ${run}`;
      await page.getByRole("button", { name: new RegExp(createdTaskTitle) }).click();
      const taskDialog = page.getByRole("dialog", { name: /Task details:/ });
      await taskDialog.waitFor();
      const taskTitleInput = taskDialog.getByRole("textbox", { name: "Task title" });
      await page.waitForFunction(() => document.activeElement?.getAttribute("aria-label") === "Task title");
      check("Board task detail opens as a named dialog with initial focus", await taskTitleInput.evaluate((element) => element === document.activeElement) && await taskDialog.getByRole("button", { name: "Close task details" }).isVisible());
      await taskTitleInput.fill(updatedTaskTitle);
      const titleUpdate = page.waitForResponse((response) => {
        if (response.url() !== `${config.apiUrl}/tasks/${createdThroughBoard.id}` || response.request().method() !== "PATCH") return false;
        try { return response.request().postDataJSON().title === updatedTaskTitle; } catch { return false; }
      });
      await taskTitleInput.press("Tab");
      const titleResult = await titleUpdate;
      let persistedEditedTask = await api("GET", `/tasks/${createdThroughBoard.id}`, { as: owner, ws: owner.workspaceId });
      check("Board task title edit is persisted after leaving the field", titleResult.ok() && persistedEditedTask.status === 200 && persistedEditedTask.body.title === updatedTaskTitle);
      const statusUpdate = page.waitForResponse((response) => {
        if (response.url() !== `${config.apiUrl}/tasks/${createdThroughBoard.id}` || response.request().method() !== "PATCH") return false;
        try { return response.request().postDataJSON().status === "in_progress"; } catch { return false; }
      });
      await taskDialog.getByLabel("Status").selectOption("in_progress");
      const statusResult = await statusUpdate;
      persistedEditedTask = await api("GET", `/tasks/${createdThroughBoard.id}`, { as: owner, ws: owner.workspaceId });
      check("Board status move persists and is reflected by the task API", statusResult.ok() && persistedEditedTask.status === 200 && persistedEditedTask.body.status === "in_progress");
      const assigneeSelect = taskDialog.getByLabel("Assignee");
      const assigneeUpdate = page.waitForResponse((response) => {
        if (response.url() !== `${config.apiUrl}/tasks/${createdThroughBoard.id}` || response.request().method() !== "PATCH") return false;
        try { return response.request().postDataJSON().assigneeId === member.id; } catch { return false; }
      });
      await assigneeSelect.selectOption(String(member.id));
      const assigneeResult = await assigneeUpdate;
      persistedEditedTask = await api("GET", `/tasks/${createdThroughBoard.id}`, { as: owner, ws: owner.workspaceId });
      check("Board task assignee selection is persisted", assigneeResult.ok() && persistedEditedTask.status === 200 && persistedEditedTask.body.assigneeId === member.id);
      const priorityUpdate = page.waitForResponse((response) => {
        if (response.url() !== `${config.apiUrl}/tasks/${createdThroughBoard.id}` || response.request().method() !== "PATCH") return false;
        try { return response.request().postDataJSON().priority === "high"; } catch { return false; }
      });
      await taskDialog.getByLabel("Priority").selectOption("high");
      const priorityResult = await priorityUpdate;
      const issueTypeUpdate = page.waitForResponse((response) => {
        if (response.url() !== `${config.apiUrl}/tasks/${createdThroughBoard.id}` || response.request().method() !== "PATCH") return false;
        try { return response.request().postDataJSON().issueType === "bug"; } catch { return false; }
      });
      await taskDialog.getByLabel("Issue Type").selectOption("bug");
      const issueTypeResult = await issueTypeUpdate;
      const dueDateUpdate = page.waitForResponse((response) => {
        if (response.url() !== `${config.apiUrl}/tasks/${createdThroughBoard.id}` || response.request().method() !== "PATCH") return false;
        try { return response.request().postDataJSON().dueDate === dueDateKey; } catch { return false; }
      });
      await taskDialog.getByLabel("Due Date").fill(dueDateKey);
      const dueDateResult = await dueDateUpdate;
      const storyPointsUpdate = page.waitForResponse((response) => {
        if (response.url() !== `${config.apiUrl}/tasks/${createdThroughBoard.id}` || response.request().method() !== "PATCH") return false;
        try { return response.request().postDataJSON().storyPoints === 5; } catch { return false; }
      });
      await taskDialog.getByRole("button", { name: "5", exact: true }).click();
      const storyPointsResult = await storyPointsUpdate;
      const coverUpdate = page.waitForResponse((response) => {
        if (response.url() !== `${config.apiUrl}/tasks/${createdThroughBoard.id}` || response.request().method() !== "PATCH") return false;
        try { return response.request().postDataJSON().coverColor === "bg-blue-600"; } catch { return false; }
      });
      await taskDialog.getByRole("button", { name: "Set blue cover" }).click();
      const coverResult = await coverUpdate;
      const persistedProperties = await api("GET", `/tasks/${createdThroughBoard.id}`, { as: owner, ws: owner.workspaceId });
      check("Board task priority, issue type, due date, story points and cover persist", priorityResult.ok() && issueTypeResult.ok() && dueDateResult.ok() && storyPointsResult.ok() && coverResult.ok() && persistedProperties.status === 200 && persistedProperties.body.priority === "high" && persistedProperties.body.issueType === "bug" && String(persistedProperties.body.dueDate).startsWith(dueDateKey) && persistedProperties.body.storyPoints === 5 && persistedProperties.body.coverColor === "bg-blue-600");

      const checklistTitle = `Project criteria ${run}`;
      await taskDialog.getByRole("button", { name: "Add Checklist" }).click();
      await taskDialog.getByLabel("Checklist title").fill(checklistTitle);
      const createChecklist = page.waitForResponse((response) => response.url() === `${config.apiUrl}/tasks/${createdThroughBoard.id}/checklists` && response.request().method() === "POST");
      await taskDialog.getByRole("button", { name: "Create Checklist" }).click();
      const checklistResponse = await createChecklist;
      const taskWithChecklist = await api("GET", `/tasks/${createdThroughBoard.id}/full`, { as: owner, ws: owner.workspaceId });
      const persistedChecklist = taskWithChecklist.body.checklists?.find((entry) => entry.title === checklistTitle);
      check("task checklist creation is persisted", checklistResponse.status() === 201 && persistedChecklist?.id != null);
      const checklistItemTitle = `Review criterion ${run}`;
      await taskDialog.getByLabel(`New item for ${checklistTitle}`).fill(checklistItemTitle);
      const createChecklistItem = page.waitForResponse((response) => response.url() === `${config.apiUrl}/tasks/${createdThroughBoard.id}/checklists/${persistedChecklist?.id}/items` && response.request().method() === "POST");
      await taskDialog.getByRole("button", { name: `Add item to ${checklistTitle}` }).click();
      const checklistItemResponse = await createChecklistItem;
      const taskWithItem = await api("GET", `/tasks/${createdThroughBoard.id}/full`, { as: owner, ws: owner.workspaceId });
      const persistedItem = taskWithItem.body.checklists?.find((entry) => entry.id === persistedChecklist.id)?.items?.find((entry) => entry.title === checklistItemTitle);
      check("task checklist item creation is persisted", checklistItemResponse.status() === 201 && persistedItem?.id != null && persistedItem.isCompleted === false);
      const toggleChecklistItem = page.waitForResponse((response) => response.url() === `${config.apiUrl}/tasks/${createdThroughBoard.id}/checklists/${persistedChecklist.id}/items/${persistedItem.id}` && response.request().method() === "PATCH");
      await taskDialog.getByRole("checkbox", { name: checklistItemTitle }).check();
      const toggleResult = await toggleChecklistItem;
      const toggledChecklist = await api("GET", `/tasks/${createdThroughBoard.id}/full`, { as: owner, ws: owner.workspaceId });
      check("checklist completion change persists", toggleResult.ok() && toggledChecklist.body.checklists?.find((entry) => entry.id === persistedChecklist.id)?.items?.find((entry) => entry.id === persistedItem.id)?.isCompleted === true);
      const deleteChecklistItem = page.waitForResponse((response) => response.url() === `${config.apiUrl}/tasks/${createdThroughBoard.id}/checklists/${persistedChecklist.id}/items/${persistedItem.id}` && response.request().method() === "DELETE");
      await taskDialog.getByRole("button", { name: `Delete checklist item ${checklistItemTitle}` }).click();
      const deleteItemResult = await deleteChecklistItem;
      const remainingChecklistItems = await api("GET", `/tasks/${createdThroughBoard.id}/full`, { as: owner, ws: owner.workspaceId });
      check("checklist item deletion is persisted", deleteItemResult.ok() && remainingChecklistItems.body.checklists?.find((entry) => entry.id === persistedChecklist.id)?.items?.length === 0);
      const deleteChecklist = page.waitForResponse((response) => response.url() === `${config.apiUrl}/tasks/${createdThroughBoard.id}/checklists/${persistedChecklist.id}` && response.request().method() === "DELETE");
      await taskDialog.getByRole("button", { name: `Delete checklist ${checklistTitle}` }).click();
      const deleteChecklistResult = await deleteChecklist;
      const checklistsAfterDelete = await api("GET", `/tasks/${createdThroughBoard.id}/full`, { as: owner, ws: owner.workspaceId });
      check("checklist deletion is persisted", deleteChecklistResult.ok() && !checklistsAfterDelete.body.checklists?.some((entry) => entry.id === persistedChecklist.id));

      const commentContent = `Project detail comment ${run}`;
      await taskDialog.getByLabel("Write a comment").fill(commentContent);
      const createComment = page.waitForResponse((response) => response.url() === `${config.apiUrl}/tasks/${createdThroughBoard.id}/comments` && response.request().method() === "POST");
      await taskDialog.getByRole("button", { name: "Post", exact: true }).click();
      const commentResponse = await createComment;
      const taskWithComment = await api("GET", `/tasks/${createdThroughBoard.id}/full`, { as: owner, ws: owner.workspaceId });
      check("task comment submission is persisted", commentResponse.status() === 201 && taskWithComment.body.comments?.some((comment) => comment.content === commentContent));
      await taskDialog.getByRole("button", { name: "Close task details" }).click();
      await taskDialog.waitFor({ state: "hidden" });
      check("closing task details restores focus to the corresponding Board card", await page.getByRole("button", { name: new RegExp(updatedTaskTitle) }).evaluate((element) => element === document.activeElement));

      await page.route(`${config.apiUrl}/tasks?projectId=${created.body.id}`, (route) => route.fulfill({
        status: 503,
        contentType: "application/json",
        body: JSON.stringify({ message: "QA project tasks temporarily unavailable" }),
      }), { times: 1 });
      const listTab = page.getByRole("button", { name: "List" });
      await listTab.focus();
      await page.keyboard.press("Enter");
      await page.getByRole("alert").filter({ hasText: "QA project tasks temporarily unavailable" }).waitFor();
      check("project List announces task loading failure and offers retry", await page.getByRole("button", { name: "Retry task loading" }).isVisible());
      await page.getByRole("button", { name: "Retry task loading" }).click();
      const taskRow = page.locator("tr").filter({ hasText: taskTitle });
      await taskRow.waitFor();
      check("project List shows the dated task with its current status", await taskRow.getByText("In Progress", { exact: true }).isVisible());
      await scanProjectAccessibility(page, "project List");
      await page.getByLabel("Filter by status").selectOption("review");
      check("project List status filter excludes nonmatching tasks", await page.getByText("No tasks found", { exact: true }).isVisible());
      await page.getByLabel("Filter by status").selectOption("all");
      const openListTask = page.getByRole("button", { name: `Open task details for ${taskTitle}` });
      await openListTask.focus();
      await page.keyboard.press("Enter");
      const listTaskDialog = page.getByRole("dialog", { name: new RegExp(`Task details:.*${taskTitle.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}`) });
      await listTaskDialog.waitFor();
      check("project List task details can be opened with keyboard activation", await listTaskDialog.getByLabel("Task title").inputValue() === taskTitle);
      await listTaskDialog.getByRole("button", { name: "Close task details" }).click();
      await listTaskDialog.waitFor({ state: "hidden" });
      const listSort = page.getByLabel("Sort tasks");
      const titlesInList = async () => page.locator('tbody tr td:first-child button[aria-label^="Open task details for "]').allTextContents();
      await listSort.selectOption("title");
      const titleSorted = await titlesInList();
      check("project List sorts task titles in ascending order", titleSorted.length === 2 && titleSorted[0].localeCompare(titleSorted[1]) <= 0, titleSorted.join(" | "));
      await listSort.selectOption("priority");
      const prioritySorted = await titlesInList();
      check("project List sorts higher-priority tasks before lower-priority tasks", prioritySorted[0] === updatedTaskTitle && prioritySorted[1] === taskTitle, prioritySorted.join(" | "));
      await listSort.selectOption("newest");
      const newestSorted = await titlesInList();
      check("project List sorts the more recently created task first", newestSorted[0] === updatedTaskTitle && newestSorted[1] === taskTitle, newestSorted.join(" | "));
      await listSort.selectOption("due");
      const completionResponse = page.waitForResponse((response) => response.url() === `${config.apiUrl}/tasks/${taskFixture.body.id}` && response.request().method() === "PATCH");
      const completeTask = taskRow.getByRole("button", { name: `Mark ${taskTitle} as done` });
      await completeTask.focus();
      await page.keyboard.press("Enter");
      const completionResult = await completionResponse;
      const completedTask = await api("GET", `/tasks/${taskFixture.body.id}`, { as: owner, ws: owner.workspaceId });
      check("List completion request succeeds and persists the project task", completionResult.ok() && completedTask.status === 200 && completedTask.body.status === "done", `PATCH ${completionResult.status()}; ${describe(completedTask)}`);
      await page.route(`${config.apiUrl}/tasks/${taskFixture.body.id}`, (route) => route.fulfill({
        status: 503,
        contentType: "application/json",
        body: JSON.stringify({ message: "QA task update temporarily unavailable" }),
      }), { times: 1 });
      await taskRow.getByRole("button", { name: `Mark ${taskTitle} as not done` }).click();
      await visible(page, "QA task update temporarily unavailable");
      const afterFailedToggle = await api("GET", `/tasks/${taskFixture.body.id}`, { as: owner, ws: owner.workspaceId });
      check("failed List status update rolls back its optimistic state", afterFailedToggle.status === 200 && afterFailedToggle.body.status === "done" && await taskRow.getByRole("button", { name: `Mark ${taskTitle} as not done` }).isVisible());

      const calendarTab = page.getByRole("button", { name: "Calendar" });
      await calendarTab.focus();
      await page.keyboard.press("Enter");
      const calendarTask = page.getByRole("button", { name: taskTitle, exact: true });
      await calendarTask.waitFor();
      check("project Calendar places the task on its date-only deadline", await calendarTask.isVisible());
      await scanProjectAccessibility(page, "project Calendar");
      const nextMonth = page.getByRole("button", { name: "Next month" });
      await nextMonth.focus();
      await page.keyboard.press("Enter");
      await page.keyboard.press("Enter");
      check("project Calendar month navigation excludes an event outside the visible month and adjacent days", await calendarTask.count() === 0);
      const previousMonth = page.getByRole("button", { name: "Previous month" });
      await previousMonth.focus();
      await page.keyboard.press("Enter");
      await page.keyboard.press("Enter");
      await calendarTask.waitFor();
      await calendarTask.focus();
      await page.keyboard.press("Enter");
      const calendarTaskDialog = page.getByRole("dialog", { name: new RegExp(`Task details:.*${taskTitle.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}`) });
      await calendarTaskDialog.waitFor();
      check("selecting a project Calendar event opens its task details", await calendarTaskDialog.getByLabel("Task title").inputValue() === taskTitle);
      const rescheduledDate = new Date();
      rescheduledDate.setDate(rescheduledDate.getDate() + 2);
      const rescheduledDateKey = `${rescheduledDate.getFullYear()}-${String(rescheduledDate.getMonth() + 1).padStart(2, "0")}-${String(rescheduledDate.getDate()).padStart(2, "0")}`;
      const rescheduleResponse = page.waitForResponse((response) => {
        if (response.url() !== `${config.apiUrl}/tasks/${taskFixture.body.id}` || response.request().method() !== "PATCH") return false;
        try { return response.request().postDataJSON().dueDate === rescheduledDateKey; } catch { return false; }
      });
      await calendarTaskDialog.getByLabel("Due Date").fill(rescheduledDateKey);
      const rescheduleResult = await rescheduleResponse;
      const persistedReschedule = await api("GET", `/tasks/${taskFixture.body.id}`, { as: owner, ws: owner.workspaceId });
      check("rescheduling a project Calendar task persists its date", rescheduleResult.ok() && persistedReschedule.status === 200 && String(persistedReschedule.body.dueDate).startsWith(rescheduledDateKey));
      await calendarTaskDialog.getByRole("button", { name: "Close task details" }).click();
      await calendarTaskDialog.waitFor({ state: "hidden" });
      await calendarTab.focus();
      await page.keyboard.press("Enter");
      const today = new Date();
      if (rescheduledDate.getFullYear() !== today.getFullYear() || rescheduledDate.getMonth() !== today.getMonth()) {
        await page.getByRole("button", { name: "Next month" }).click();
      }
      await page.getByRole("button", { name: taskTitle, exact: true }).waitFor();
      check("Calendar refresh moves the rescheduled task to its persisted date", await page.getByRole("button", { name: taskTitle, exact: true }).isVisible());

      const timelineTasksRead = page.waitForResponse((response) =>
        response.url() === `${config.apiUrl}/tasks?projectId=${created.body.id}` && response.request().method() === "GET" && response.ok(),
      );
      const timelineTab = page.getByRole("button", { name: "Timeline" });
      await timelineTab.focus();
      await page.keyboard.press("Enter");
      await timelineTasksRead;
      await page.getByTitle(taskTitle, { exact: true }).waitFor({ state: "visible" });
      check("project Timeline plots the task within its current date window", await page.getByTitle(taskTitle, { exact: true }).isVisible());
      await scanProjectAccessibility(page, "project Timeline");

      const reportsTab = page.getByRole("button", { name: "Reports" });
      await reportsTab.focus();
      await page.keyboard.press("Enter");
      const reportTotal = page.getByText("Total Tasks", { exact: true }).locator("..");
      const reportTotalText = await reportTotal.innerText();
      check("project report total matches both tasks persisted in this project", reportTotalText.trim().split(/\s+/).at(-1) === "2", reportTotalText);
      await scanProjectAccessibility(page, "project Reports");
      const reportDownload = page.waitForEvent("download");
      const exportReport = page.getByRole("button", { name: "Export CSV" });
      await exportReport.focus();
      await page.keyboard.press("Enter");
      const downloadedReport = await reportDownload;
      const csvPath = await downloadedReport.path();
      const reportCsv = csvPath ? fs.readFileSync(csvPath, "utf8") : "";
      check("project CSV export matches the persisted task rows", reportCsv.includes(`${taskTitle},Done,low`) && reportCsv.includes(`${updatedTaskTitle},In Progress,high`));

      await boardTab.focus();
      await page.keyboard.press("Enter");
      const boardTaskCard = page.getByRole("button", { name: new RegExp(updatedTaskTitle) });
      const dragStatusUpdate = page.waitForResponse((response) => {
        if (response.url() !== `${config.apiUrl}/tasks/${createdThroughBoard.id}` || response.request().method() !== "PATCH") return false;
        try { return response.request().postDataJSON().status === "done"; } catch { return false; }
      });
      await boardTaskCard.dragTo(page.getByRole("heading", { name: "Done", exact: true }));
      const dragResponse = await dragStatusUpdate;
      const draggedTask = await api("GET", `/tasks/${createdThroughBoard.id}`, { as: owner, ws: owner.workspaceId });
      check("Board drag and drop moves the task and persists its status", dragResponse.ok() && draggedTask.status === 200 && draggedTask.body.status === "done");

      const filesTab = page.getByRole("button", { name: "Files" });
      await filesTab.focus();
      await page.keyboard.press("Enter");
      await page.getByText("No files in this project yet.", { exact: true }).waitFor();
      check("project Files view scopes the empty state to this project", await page.getByRole("textbox", { name: "Search files" }).isVisible());
      await scanProjectAccessibility(page, "project Files");
      const failedUploadName = `detail-upload-retry-${run}.txt`;
      await page.route(`${config.apiUrl}/files/upload-url**`, (route) => route.fulfill({
        status: 503,
        contentType: "application/json",
        body: JSON.stringify({ message: "QA project upload temporarily unavailable" }),
      }), { times: 1 });
      const projectFileInput = page.locator('input[type="file"]');
      await projectFileInput.setInputFiles({
        name: failedUploadName,
        mimeType: "text/plain",
        buffer: Buffer.from("retry project file fixture\n", "utf8"),
      });
      await visible(page, "QA project upload temporarily unavailable");
      const afterFailedUpload = await api("GET", `/files?projectId=${created.body.id}`, { as: owner, ws: owner.workspaceId });
      check("failed project upload preserves the page and creates no file metadata", afterFailedUpload.status === 200 && !afterFailedUpload.body.some((entry) => entry.name === failedUploadName) && await page.getByRole("button", { name: "Upload", exact: true }).isEnabled());
      await projectFileInput.setInputFiles({
        name: failedUploadName,
        mimeType: "text/plain",
        buffer: Buffer.from("retry project file fixture\n", "utf8"),
      });
      await visible(page, "File uploaded");
      const retriedUpload = await api("GET", `/files?projectId=${created.body.id}`, { as: owner, ws: owner.workspaceId });
      check("retry after upload service recovery persists exactly one project file", retriedUpload.status === 200 && retriedUpload.body.filter((entry) => entry.name === failedUploadName).length === 1);
      const projectFileName = `detail-file-${run}.txt`;
      await page.locator('input[type="file"]').setInputFiles({
        name: projectFileName,
        mimeType: "text/plain",
        buffer: Buffer.from("project file persistence fixture\n", "utf8"),
      });
      await visible(page, "File uploaded");
      await page.getByText(projectFileName, { exact: true }).waitFor();
      const projectFilesAfterUpload = await api("GET", `/files?projectId=${created.body.id}`, { as: owner, ws: owner.workspaceId });
      const projectFile = Array.isArray(projectFilesAfterUpload.body) ? projectFilesAfterUpload.body.find((entry) => entry.name === projectFileName) : null;
      check("project file upload persists metadata scoped to this project", projectFilesAfterUpload.status === 200 && projectFile?.projectId === created.body.id);
      await page.route(`${config.apiUrl}/files/${projectFile?.id}/download-url`, (route) =>
        route.fulfill({ status: 503, contentType: "application/json", body: JSON.stringify({ message: "QA project file download unavailable" }) }), { times: 1 });
      const failedOpenPopupPromise = page.waitForEvent("popup");
      await page.getByRole("button", { name: `Open ${projectFileName}` }).click();
      const failedOpenPopup = await failedOpenPopupPromise;
      await visible(page, "QA project file download unavailable");
      check("file open failure closes the empty popup and leaves its row available for retry", failedOpenPopup.isClosed() && await page.getByRole("button", { name: `Open ${projectFileName}` }).isVisible());
      const retryOpenPopupPromise = page.waitForEvent("popup");
      await page.getByRole("button", { name: `Open ${projectFileName}` }).click();
      const retryOpenPopup = await retryOpenPopupPromise;
      const retryFileDownload = await retryOpenPopup.waitForEvent("download");
      check("retry after file service recovery downloads the same file", retryFileDownload.suggestedFilename() === projectFileName);
      await retryOpenPopup.close().catch(() => undefined);
      const openFileName = `detail-open-${run}.txt`;
      await page.locator('input[type="file"]').setInputFiles({
        name: openFileName,
        mimeType: "text/plain",
        buffer: Buffer.from("project file open fixture\n", "utf8"),
      });
      await visible(page, "File uploaded");
      await page.getByText(openFileName, { exact: true }).waitFor();
      const openFileList = await api("GET", `/files?projectId=${created.body.id}`, { as: owner, ws: owner.workspaceId });
      const openFileRecord = openFileList.body.find((entry) => entry.name === openFileName);
      const openFileButton = page.getByRole("button", { name: `Open ${openFileName}` });
      await openFileButton.focus();
      const openedFilePopup = page.waitForEvent("popup");
      await page.keyboard.press("Enter");
      const filePopup = await openedFilePopup;
      const openedFileDownload = await filePopup.waitForEvent("download");
      const openedFilePath = await openedFileDownload.path();
      const openedFileContents = openedFilePath === null ? null : fs.readFileSync(openedFilePath, "utf8");
      check("keyboard activation opens and downloads the selected project file", openFileRecord?.id != null && openedFileDownload.suggestedFilename() === openFileName && openedFileContents === "project file open fixture\n", `record=${openFileRecord?.id ?? "missing"}; downloaded=${openedFileDownload.suggestedFilename()}; contents=${JSON.stringify(openedFileContents)}`);
      await filePopup.close().catch(() => undefined);
      await page.getByRole("button", { name: `Delete ${openFileName}` }).click();
      const deleteFileDialog = page.getByRole("alertdialog", { name: "Delete file" });
      await deleteFileDialog.getByRole("button", { name: "Delete", exact: true }).click();
      await visible(page, "File deleted");
      const deletedFile = await api("GET", `/files/${openFileRecord?.id}`, { as: owner, ws: owner.workspaceId });
      check("project file deletion removes its persisted metadata", openFileRecord?.id != null && (deletedFile.status === 404 || deletedFile.status === 403), `HTTP ${deletedFile.status}; ${describe(deletedFile)}`);
      await page.getByRole("textbox", { name: "Search files" }).fill("no matching project file");
      check("project file search reports an empty filtered result", await page.getByText("No files match your search.", { exact: true }).isVisible());
      await page.getByRole("textbox", { name: "Search files" }).fill("");

      const restrictedContext = await profile({ ...restricted, workspaceId: owner.workspaceId });
      try {
        const deniedRead = await api("GET", `/projects/${created.body.id}`, { as: restricted, ws: owner.workspaceId });
        const restrictedPage = await restrictedContext.newPage();
        restrictedPage.errors = [];
        restrictedPage.on("pageerror", (err) => restrictedPage.errors.push(err.message));
        const browserRead = restrictedPage.waitForResponse((response) =>
          response.url() === `${config.apiUrl}/projects/${created.body.id}` && response.request().method() === "GET",
          { timeout: 8000 },
        ).catch(() => null);
        await restrictedPage.goto(`${config.appUrl}/projects/${created.body.id}`, { waitUntil: "domcontentloaded" });
        const browserProjectResponse = await browserRead;
        const deniedInApi = deniedRead.status === 403 || deniedRead.status === 404;
        check("API denies a workspace member who is not linked to the project", deniedInApi, `HTTP ${deniedRead.status}`);
        check("browser makes the authenticated project read", browserProjectResponse !== null && browserProjectResponse.status() === deniedRead.status, `Browser HTTP ${browserProjectResponse?.status() ?? "no request"}; API HTTP ${deniedRead.status}`);
        await restrictedPage.locator("body").waitFor();
        const restrictedBody = await restrictedPage.locator("body").innerText();
        if (deniedInApi) {
          const denialVisible = await restrictedPage.getByText("This project doesn't exist or you don't have access to it.", { exact: true }).isVisible().catch(() => false);
          check("denied direct navigation presents a visible recovery state", denialVisible && await restrictedPage.getByRole("link", { name: "Back to projects" }).isVisible() && await restrictedPage.getByRole("button", { name: "Try again" }).isVisible(), `URL ${restrictedPage.url()} body ${restrictedBody.slice(0, 300)}`);
          check("direct project URL does not reveal an inaccessible project", !restrictedBody.includes(created.body.name), `URL ${restrictedPage.url()} body ${restrictedBody.slice(0, 500)}`);
        }
      } finally {
        await restrictedContext.close();
      }

      const memberAssignment = await api("POST", `/projects/${created.body.id}/members`, {
        as: owner,
        ws: owner.workspaceId,
        body: { userId: member.id, role: "Contributor" },
      });
      const memberContext = await profile({ ...member, workspaceId: owner.workspaceId });
      try {
        const memberPage = await memberContext.newPage();
        memberPage.errors = [];
        memberPage.on("pageerror", (err) => memberPage.errors.push(err.message));
        const memberTasksResponse = memberPage.waitForResponse((response) =>
          response.url().startsWith(`${config.apiUrl}/tasks?projectId=${created.body.id}`) && response.ok(),
        );
        await memberPage.goto(`${config.appUrl}/projects/${created.body.id}`, { waitUntil: "domcontentloaded" });
        await memberPage.getByRole("heading", { name: afterUpdate.body.name, exact: true }).waitFor();
        await memberTasksResponse;
        const memberProject = await api("GET", `/projects/${created.body.id}`, { as: member, ws: owner.workspaceId });
        const assignedTaskForMember = await api("GET", `/tasks/${createdThroughBoard.id}`, { as: member, ws: owner.workspaceId });
        const deniedEdit = await api("PATCH", `/projects/${created.body.id}`, { as: member, ws: owner.workspaceId, body: { name: "Unauthorized project edit" } });
        const deniedTask = await api("GET", `/tasks/${taskFixture.body.id}`, { as: member, ws: owner.workspaceId });
        check("assigned member can read the project but cannot edit protected project settings", memberAssignment.status === 201 && memberProject.status === 200 && (deniedEdit.status === 403 || deniedEdit.status === 404));
        check("assigned member cannot see owner-created tasks outside their task scope", (deniedTask.status === 403 || deniedTask.status === 404) && await memberPage.getByText(taskTitle, { exact: true }).count() === 0);
        check("task assignee can read the newly assigned task in the project Board", assignedTaskForMember.status === 200 && await memberPage.getByText(updatedTaskTitle, { exact: true }).count() === 1);
        check("project Reports, Settings and assignment actions follow workspace role permissions", await memberPage.getByRole("button", { name: "Reports", exact: true }).count() === 0 && await memberPage.getByRole("button", { name: "Settings", exact: true }).count() === 0 && await memberPage.getByRole("button", { name: "Assign team members to this project" }).count() === 0);
        check("restricted project member browser journey has no uncaught errors", memberPage.errors.length === 0, memberPage.errors.join(" | "));
      } finally {
        await memberContext.close();
      }
      check("project detail interaction has no uncaught browser errors", page.errors.length === 0, page.errors.join(" | "));

      await page.getByRole("button", { name: "Board" }).click();
      await page.getByRole("button", { name: new RegExp(updatedTaskTitle) }).click();
      const deleteTaskDialog = page.getByRole("dialog", { name: `Task details: ${updatedTaskTitle}` });
      await deleteTaskDialog.waitFor();
      check("task creator can delete their task from the detail dialog", await deleteTaskDialog.getByRole("button", { name: "Delete task" }).isVisible());
      await deleteTaskDialog.getByRole("button", { name: "Delete task" }).click();
      const confirmTaskDelete = page.getByRole("alertdialog", { name: "Delete task" });
      await confirmTaskDelete.getByRole("button", { name: "Delete task", exact: true }).click();
      await visible(page, "Task deleted");
      await deleteTaskDialog.waitFor({ state: "hidden" });
      const deletedTask = await api("GET", `/tasks/${createdThroughBoard.id}`, { as: owner, ws: owner.workspaceId });
      const remainingProjectTasks = await api("GET", `/tasks?projectId=${created.body.id}`, { as: owner, ws: owner.workspaceId });
      check("confirmed Board task deletion is persisted and removes it from project lists", (deletedTask.status === 404 || deletedTask.status === 403) && remainingProjectTasks.status === 200 && !remainingProjectTasks.body.some((entry) => entry.id === createdThroughBoard.id));

      await page.getByRole("button", { name: "Settings" }).click();
      await page.getByRole("button", { name: "Delete this project" }).click();
      const deleteDialog = page.getByRole("alertdialog", { name: "Delete project" });
      await deleteDialog.waitFor();
      await deleteDialog.getByRole("button", { name: "Delete project", exact: true }).click();
      await page.waitForURL((url) => url.pathname === "/projects", { timeout: 10_000 });
      const deletedProject = await api("GET", `/projects/${created.body.id}`, { as: owner, ws: owner.workspaceId });
      const retainedTask = await api("GET", `/tasks/${taskFixture.body.id}`, { as: owner, ws: owner.workspaceId });
      const retainedFile = await api("GET", `/files/${projectFile?.id}`, { as: owner, ws: owner.workspaceId });
      check("project deletion removes only the project and retains linked task and file records", (deletedProject.status === 404 || deletedProject.status === 403) && retainedTask.status === 200 && retainedTask.body.projectId === null && retainedFile.status === 200 && retainedFile.body.projectId === null, `project ${deletedProject.status}; task ${describe(retainedTask)}; file ${describe(retainedFile)}`);
    } finally {
      await context.close();
    }
  });
}

async function reportsPage() {
  section("Browser: Reports controls, accuracy and permissions");
  await scenario("report views, date ranges, export and recovery reflect workspace data", async () => {
    const owner = await register("reportspageowner", { name: "Reports Owner" });
    const member = await register("reportspagemember", { name: "Reports Member" });
    await join(owner, member);
    const ws = owner.workspaceId;
    const today = new Date().toISOString().slice(0, 10);
    const project = await api("POST", "/projects", { as: owner, ws, body: { name: `Reports Project ${run}` } });
    if (project.status !== 201) throw new Error(`Could not create Reports project: ${describe(project)}`);
    const complete = await api("POST", "/tasks", { as: owner, ws, body: {
      title: `Completed report task ${run}`, projectId: project.body.id, status: "done", assigneeId: owner.id, dueDate: today,
    } });
    const activeTask = await api("POST", "/tasks", { as: owner, ws, body: {
      title: `Open report task ${run}`, projectId: project.body.id, status: "in_progress", assigneeId: owner.id, dueDate: today,
    } });
    if (complete.status !== 201 || activeTask.status !== 201) throw new Error(`Could not create Reports task fixtures: ${describe(complete)} ${describe(activeTask)}`);

    const expected = await api("GET", "/reports/dashboard?range=Last%2030%20Days&tzOffset=0", { as: owner, ws });
    const todayExpected = await api("GET", "/reports/dashboard?range=Today&tzOffset=0", { as: owner, ws });
    check("report fixtures produce exact persisted API totals", expected.status === 200 && todayExpected.status === 200 &&
      expected.body.kpis.tasksCompleted === 1 && expected.body.kpis.completionRate === 50 &&
      expected.body.projectPerformance.some((item) => item.id === project.body.id && item.tasksCount === "1/2 tasks" && item.progress === 50),
    JSON.stringify({ last30: expected.body?.kpis, today: todayExpected.body?.kpis, projects: expected.body?.projectPerformance }));

    const context = await profile(owner, { timezoneId: "UTC" });
    await context.addCookies([{ name: "tz_offset", value: "0", url: config.appUrl }]);
    try {
      const page = await open(context, "/reports");
      page.errors = [];
      page.on("pageerror", (error) => page.errors.push(error.message));
      const initialResponse = await page.waitForResponse((response) =>
        new URL(response.url()).pathname === "/reports/dashboard" && response.status() === 200,
      );
      await page.getByText("Project Performance", { exact: true }).waitFor();
      const reportProjectRow = page.getByRole("row").filter({ hasText: project.body.name });
      const completedCard = page.getByText("Tasks Completed", { exact: true }).first().locator("..");
      check("overview renders persisted KPI and project completion values", initialResponse.ok() &&
        (await completedCard.innerText()).includes("1") && await reportProjectRow.getByText("1/2 tasks", { exact: true }).isVisible() &&
        await reportProjectRow.getByText("50%", { exact: true }).isVisible());

      const accessibility = async (label) => {
        if (!(await page.evaluate(() => Boolean(window.axe)))) {
          await page.addScriptTag({ path: path.resolve("frontend/node_modules/axe-core/axe.min.js") });
        }
        const violations = await page.evaluate(async () => {
          const root = document.querySelector("[data-reports-view]");
          if (!root || !window.axe) return [{ id: "scan-root-missing", impact: "critical", nodes: [] }];
          const results = await window.axe.run(root, { runOnly: { type: "tag", values: ["wcag2a", "wcag2aa", "wcag21a", "wcag21aa", "wcag22aa"] } });
          return results.violations.map((issue) => ({ id: issue.id, impact: issue.impact, nodes: issue.nodes.map((node) => ({ target: node.target, summary: node.failureSummary })) }));
        });
        if (violations.length) console.log(`${label} Reports accessibility details: ${JSON.stringify(violations)}`);
        check(`${label} Reports has no automated WCAG 2.2 A/AA violations`, violations.length === 0, JSON.stringify(violations));
      };
      await accessibility("Overview");

      const openProjects = page.getByRole("link", { name: "Open projects", exact: true });
      await openProjects.focus();
      await page.keyboard.press("Enter");
      await page.waitForURL((url) => url.pathname === "/projects");
      check("keyboard Open projects link navigates to the project directory", new URL(page.url()).pathname === "/projects");
      await page.goBack({ waitUntil: "domcontentloaded" });
      await page.getByText("Project Performance", { exact: true }).waitFor();

      const teamTab = page.getByRole("button", { name: "Team", exact: true });
      await teamTab.focus();
      await page.keyboard.press("Enter");
      check("Team view exposes the owner's open and completed task totals", await teamTab.getAttribute("aria-pressed") === "true" &&
        await page.getByRole("row").filter({ hasText: owner.name }).getByText("1", { exact: true }).count() >= 1);
      await accessibility("Team");

      const timeTab = page.getByRole("button", { name: "Time Tracking", exact: true });
      await timeTab.focus();
      await page.keyboard.press("Enter");
      check("Time Tracking view clearly handles a period with no logs", await timeTab.getAttribute("aria-pressed") === "true" &&
        await page.getByText("No time was logged in this period.", { exact: true }).isVisible());
      await accessibility("Time Tracking");
      await page.getByRole("button", { name: "Export CSV", exact: true }).press("Enter");
      await page.getByRole("status").filter({ hasText: "There is no data to export for this view." }).waitFor();
      check("empty Time Tracking export gives a clear informational result", await page.getByRole("status").filter({ hasText: "There is no data to export for this view." }).isVisible());

      const overviewTab = page.getByRole("button", { name: "Overview", exact: true });
      await overviewTab.focus();
      await page.keyboard.press("Enter");

      const rangeButton = page.getByRole("button", { name: "Date range: Last 30 Days" });
      await rangeButton.focus();
      await page.keyboard.press("Enter");
      check("date range picker opens with its current value announced", await rangeButton.getAttribute("aria-expanded") === "true");
      const options = page.getByRole("group", { name: "Choose a reporting period" });
      await options.waitFor();
      await options.getByRole("button", { name: "Today", exact: true }).focus();
      await page.keyboard.press("Escape");
      check("Escape closes the date range picker and restores focus", await rangeButton.getAttribute("aria-expanded") === "false" &&
        await rangeButton.evaluate((button) => button === document.activeElement));
      await rangeButton.press("Enter");
      const todayResponse = page.waitForResponse((response) => {
        const url = new URL(response.url());
        return url.pathname === "/reports/dashboard" && url.searchParams.get("range") === "Today" && response.ok();
      });
      await options.getByRole("button", { name: "Today", exact: true }).focus();
      await page.keyboard.press("Enter");
      await todayResponse;
      await page.getByRole("button", { name: "Date range: Today" }).waitFor();
      check("Today range selection refetches and preserves exact report totals", await page.getByRole("button", { name: "Date range: Today" }).getAttribute("aria-expanded") === "false" &&
        (await page.getByText("Tasks Completed", { exact: true }).first().locator("..").innerText()).includes(String(todayExpected.body.kpis.tasksCompleted)));

      const verifyRange = async (range) => {
        const reportResponse = page.waitForResponse((response) => {
          const url = new URL(response.url());
          return url.pathname === "/reports/dashboard" && url.searchParams.get("range") === range && response.ok();
        });
        await page.getByRole("button", { name: /^Date range:/ }).click();
        await options.getByRole("button", { name: range, exact: true }).click();
        await reportResponse;
        const reference = await api("GET", `/reports/dashboard?range=${encodeURIComponent(range)}&tzOffset=0`, { as: owner, ws });
        const current = await page.getByRole("button", { name: `Date range: ${range}` }).count();
        const cardText = await page.getByText("Tasks Completed", { exact: true }).first().locator("..").innerText();
        const displayedCompleted = Number(cardText.match(/Tasks Completed\s+(\d+)/)?.[1]);
        check(`${range} period refetches and matches the report API`, reference.status === 200 && current === 1 && displayedCompleted === reference.body.kpis.tasksCompleted, JSON.stringify({ reference: reference.body?.kpis, displayedCompleted, current }));
      };
      await verifyRange("This Quarter");
      await verifyRange("This Year");
      await verifyRange("Today");

      await overviewTab.press("Enter");
      const overviewDownload = page.waitForEvent("download");
      const exportButton = page.getByRole("button", { name: "Export CSV", exact: true });
      await exportButton.focus();
      await page.keyboard.press("Enter");
      const download = await overviewDownload;
      const csvPath = await download.path();
      const csv = csvPath ? fs.readFileSync(csvPath, "utf8") : "";
      check("keyboard CSV export includes the persisted project row", download.suggestedFilename().includes("report-overview-today") && csv.includes(project.body.name) && csv.includes("1/2 tasks"));

      let failed = 0;
      await page.route((url) => url.origin === config.apiUrl && url.pathname === "/reports/dashboard" && url.searchParams.get("range") === "Last 7 Days", async (route) => {
        failed++;
        await route.fulfill({ status: 503, contentType: "application/json", body: JSON.stringify({ message: "QA report service temporarily unavailable" }) });
      }, { times: 1 });
      const sevenDaysResponse = page.waitForResponse((response) => new URL(response.url()).searchParams.get("range") === "Last 7 Days");
      await page.getByRole("button", { name: "Date range: Today" }).press("Enter");
      await options.getByRole("button", { name: "Last 7 Days", exact: true }).click();
      await sevenDaysResponse;
      await page.getByRole("alert").filter({ hasText: "QA report service temporarily unavailable" }).waitFor();
      check("report failure is announced and does not show stale report rows", failed === 1 && await reportProjectRow.count() === 0 &&
        await page.getByRole("button", { name: "Try again" }).isVisible());
      const recovery = page.waitForResponse((response) => new URL(response.url()).searchParams.get("range") === "Last 7 Days" && response.ok());
      await page.getByRole("button", { name: "Try again" }).click();
      await recovery;
      await page.getByText("Project Performance", { exact: true }).waitFor();
      const recoveredReport = await api("GET", "/reports/dashboard?range=Last%207%20Days&tzOffset=0", { as: owner, ws });
      const visibleRows = await page.getByRole("row").allInnerTexts();
      const recoveredRowVisible = await reportProjectRow.getByText("1/2 tasks", { exact: true }).isVisible().catch(() => false);
      const staleReportError = page.getByRole("alert").filter({ hasText: "QA report service temporarily unavailable" });
      check("report retry recovers with fresh report rows", await staleReportError.count() === 0 && recoveredRowVisible &&
        recoveredReport.status === 200 && recoveredReport.body.projectPerformance.some((item) => item.id === project.body.id && item.tasksCount === "1/2 tasks"),
      JSON.stringify({ staleError: await staleReportError.count(), recoveredRowVisible, visibleRows, api: recoveredReport.body?.projectPerformance }));

      for (const width of [320, 375, 390, 430, 768, 1024, 1280, 1440, 1920]) {
        await page.setViewportSize({ width, height: 900 });
        const clipped = await cutOffElements(page);
        check(`Reports controls fit at ${width}px`, clipped.length === 0, clipped.join("; "));
      }
      check("Reports page has no uncaught browser errors", page.errors.length === 0, page.errors.join(" | "));
    } finally {
      await context.close();
    }

    const deniedApi = await api("GET", "/reports/dashboard", { as: member, ws });
    const memberContext = await profile({ ...member, workspaceId: ws });
    try {
      const memberPage = await open(memberContext, "/reports");
      await memberPage.getByRole("heading", { name: "Access Restricted" }).waitFor();
      check("a member without reports:view receives API denial and no analytics UI", deniedApi.status === 403 &&
        await memberPage.getByRole("table").count() === 0 && await memberPage.getByRole("button", { name: "Export CSV" }).count() === 0);
    } finally {
      await memberContext.close();
    }
  });
}

async function boardsPage() {
  section("Browser: boards page controls, persistence and permissions");
  await scenario("board selection, roadmap controls and mutations are persisted", async () => {
    const owner = await register("boardspageowner", { name: "Boards Owner" });
    const member = await register("boardspagemember", { name: "Boards Member" });
    await join(owner, member);
    const ws = owner.workspaceId;
    const restrictedRole = await api("POST", `/workspaces/${ws}/roles`, {
      as: owner, ws, body: { name: `Boards restricted ${run}`, permissions: ["boards:read_assigned"] },
    });
    if (restrictedRole.status !== 201) throw new Error(`Could not create restricted board role: ${describe(restrictedRole)}`);
    const assignedRole = await api("PATCH", `/workspaces/${ws}/members/${member.id}`, { as: owner, ws, body: { roleId: restrictedRole.body.id } });
    if (assignedRole.status !== 200) throw new Error(`Could not scope member permissions for board test: ${describe(assignedRole)}`);
    const boardOne = await api("POST", "/boards", { as: owner, ws, body: { title: `Boards Alpha ${run}` } });
    const boardTwo = await api("POST", "/boards", { as: owner, ws, body: { title: `Boards Beta ${run}` } });
    if (boardOne.status !== 201 || boardTwo.status !== 201) throw new Error(`Could not create board fixtures: ${describe(boardOne)} ${describe(boardTwo)}`);
    const originalTask = await api("POST", "/tasks", { as: owner, ws, body: {
      title: `Board keyboard task ${run}`, boardId: boardOne.body.id, boardListId: boardOne.body.lists[0].id,
    } });
    if (originalTask.status !== 201) throw new Error(`Could not create board task fixture: ${describe(originalTask)}`);

    const context = await profile(owner);
    try {
      const page = await open(context, `/boards?id=${boardOne.body.id}`);
      page.errors = [];
      page.on("pageerror", (error) => page.errors.push(error.message));
      const picker = page.getByRole("button", { name: `Select board. Current board: Boards Alpha ${run}` });
      await picker.waitFor();
      await picker.press("Enter");
      const choices = page.getByRole("group", { name: "Workspace boards" });
      await choices.waitFor();
      await choices.getByRole("button", { name: `Boards Beta ${run}` }).press("Escape");
      check("board picker Escape closes and restores trigger focus", await choices.count() === 0 && await picker.evaluate((el) => document.activeElement === el));
      await picker.press("Enter");
      await choices.getByRole("button", { name: `Boards Beta ${run}` }).click();
      await page.waitForURL((url) => url.searchParams.get("id") === String(boardTwo.body.id));
      await page.getByRole("heading", { name: `Boards Beta ${run}` }).waitFor();
      check("selecting a board updates the URL and active board", new URL(page.url()).searchParams.get("id") === String(boardTwo.body.id));

      await page.getByRole("button", { name: `Select board. Current board: Boards Beta ${run}` }).press("Enter");
      await choices.getByRole("button", { name: `Boards Alpha ${run}` }).click();
      await page.waitForURL((url) => url.searchParams.get("id") === String(boardOne.body.id));
      await page.getByRole("heading", { name: `Boards Alpha ${run}` }).waitFor();

      const views = page.getByRole("group", { name: "Roadmap view" });
      const accessible = async (view) => {
        if (!(await page.evaluate(() => Boolean(window.axe)))) await page.addScriptTag({ path: path.resolve("frontend/node_modules/axe-core/axe.min.js") });
        const violations = await page.evaluate(async () => {
          const root = document.querySelector("[data-board-page]");
          if (!root || !window.axe) return [{ id: "scan-root-missing", impact: "critical", nodes: [] }];
          const result = await window.axe.run(root, { runOnly: { type: "tag", values: ["wcag2a", "wcag2aa", "wcag21a", "wcag21aa", "wcag22aa"] } });
          return result.violations.map(({ id, impact, nodes }) => ({ id, impact, targets: nodes.map(({ target }) => target) }));
        });
        if (violations.length) console.log(`${view} board accessibility violations: ${JSON.stringify(violations)}`);
        check(`${view} board view has no automated WCAG 2.2 A/AA violations`, violations.length === 0, JSON.stringify(violations));
      };
      await accessible("Board");

      const filter = page.getByRole("button", { name: "Filter", exact: true });
      await filter.press("Enter");
      const search = page.getByRole("textbox", { name: "Search cards" });
      await search.fill("keyboard task");
      await page.getByRole("button", { name: `Open task: Board keyboard task ${run}` }).waitFor();
      await search.press("Escape");
      check("board filter searches cards and Escape restores filter focus", await filter.evaluate((el) => document.activeElement === el));
      await filter.press("Enter");
      await page.getByRole("button", { name: "Clear filter" }).press("Enter");
      check("clearing board filter restores the complete card list", await page.getByRole("button", { name: `Open task: Board keyboard task ${run}` }).isVisible());

      for (const name of ["List", "Timeline", "Gantt"]) {
        const tab = views.getByRole("button", { name, exact: true });
        await tab.press("Enter");
        check(`${name} board view activates by keyboard`, await tab.getAttribute("aria-pressed") === "true");
        if (name === "List" || name === "Timeline") {
          const taskButton = page.getByRole("button", { name: `Open task: Board keyboard task ${run}` });
          await taskButton.press("Enter");
          const detail = page.getByRole("dialog");
          const opened = await detail.waitFor({ timeout: 5000 }).then(() => true).catch(() => false);
          check(`${name} task opens from the keyboard`, opened);
          if (opened) await page.getByRole("button", { name: /Close/ }).first().click().catch(async () => page.keyboard.press("Escape"));
        } else {
          await page.getByRole("region", { name: "Gantt roadmap" }).waitFor();
        }
        await accessible(name);
      }
      await views.getByRole("button", { name: "Board", exact: true }).press("Enter");

      const viewportResults = [];
      for (const width of [320, 375, 390, 430, 768, 1024, 1280, 1440, 1920]) {
        await page.setViewportSize({ width, height: 900 });
        const clipped = await cutOffElements(page);
        viewportResults.push({ width, clipped });
      }
      check("board route controls fit across supported viewport widths", viewportResults.every(({ clipped }) => clipped.length === 0), JSON.stringify(viewportResults.filter(({ clipped }) => clipped.length)));
      await page.setViewportSize({ width: 1440, height: 900 });

      await page.getByRole("button", { name: "Add Column", exact: true }).click();
      const columnInput = page.getByRole("textbox", { name: "New column title" });
      await columnInput.fill(`Persisted column ${run}`);
      let failColumn = true;
      await page.route((url) => url.pathname === `/boards/${boardOne.body.id}/lists` && url.searchParams.get("unused") === null,
        async (route) => {
          if (failColumn) {
            failColumn = false;
            await route.fulfill({ status: 503, headers: { "Access-Control-Allow-Origin": config.appUrl }, json: { message: "Column provider unavailable" } });
            return;
          }
          await route.continue();
        }, { times: 2 });
      const columnFailed = page.getByText("Column provider unavailable", { exact: true });
      await columnInput.press("Enter");
      await columnFailed.waitFor();
      check("column creation failure is announced and preserves the entered title", failColumn === false && await columnInput.inputValue() === `Persisted column ${run}`);
      await columnInput.press("Enter");
      await page.getByRole("group", { name: `Persisted column ${run}` }).waitFor();
      const persistedColumn = await api("GET", `/boards/${boardOne.body.id}`, { as: owner, ws });
      check("retry creates the column exactly once and persists it", persistedColumn.status === 200 && persistedColumn.body.lists.filter((list) => list.title === `Persisted column ${run}`).length === 1);
      await page.unrouteAll({ behavior: "wait" });

      await page.getByRole("button", { name: `Delete column Persisted column ${run}` }).click();
      const confirmation = page.getByRole("alertdialog", { name: "Delete column" });
      await confirmation.waitFor();
      await confirmation.getByRole("button", { name: /Cancel/i }).click();
      check("canceling column deletion leaves the persisted column intact",
        (await api("GET", `/boards/${boardOne.body.id}`, { as: owner, ws })).body.lists.some((list) => list.title === `Persisted column ${run}`));
      await page.getByRole("button", { name: `Delete column Persisted column ${run}` }).click();
      const deleteDialog = page.getByRole("alertdialog", { name: "Delete column" });
      await deleteDialog.getByRole("button", { name: "Delete column", exact: true }).click();
      await page.getByRole("group", { name: `Persisted column ${run}` }).waitFor({ state: "detached" });
      check("confirming column deletion persists the removal", !(await api("GET", `/boards/${boardOne.body.id}`, { as: owner, ws })).body.lists.some((list) => list.title === `Persisted column ${run}`));

      const todo = boardOne.body.lists[0];
      const addCard = page.getByRole("button", { name: `Add Card`, exact: true }).first();
      await addCard.click();
      const cardInput = page.getByRole("textbox", { name: `New card title in ${todo.title}` });
      await cardInput.fill(`Persisted board card ${run}`);
      await cardInput.press("Enter");
      await page.getByRole("button", { name: `Open task: Persisted board card ${run}` }).waitFor();
      const cards = await api("GET", `/boards/${boardOne.body.id}`, { as: owner, ws });
      const persistedCard = cards.body.lists.flatMap((list) => list.tasks).find((task) => task.title === `Persisted board card ${run}`);
      check("keyboard card creation persists in the selected board column", cards.status === 200 && persistedCard?.boardListId === todo.id);

      const modalButton = page.getByRole("button", { name: "New Board", exact: true });
      await modalButton.click();
      let dialog = page.getByRole("dialog", { name: "Create board" });
      await dialog.waitFor();
      await accessible("Create board dialog");
      await page.keyboard.press("Escape");
      check("Escape closes Create Board and restores focus to New Board", await dialog.count() === 0 && await modalButton.evaluate((el) => document.activeElement === el));
      await modalButton.press("Enter");
      dialog = page.getByRole("dialog", { name: "Create board" });
      await dialog.waitFor();
      const create = dialog.getByRole("button", { name: "Create", exact: true });
      check("blank board title cannot be submitted", !(await create.isEnabled()));
      await dialog.getByLabel("Board title").fill(`Private retry board ${run}`);
      await dialog.getByLabel("Visibility").selectOption("private");
      await dialog.getByRole("button", { name: "Choose Sunset Horizon background" }).click();
      let failBoard = true;
      await page.route((url) => url.pathname === "/boards" && url.origin === config.apiUrl,
        async (route) => {
          if (failBoard && route.request().method() === "POST") {
            failBoard = false;
            await route.fulfill({ status: 503, headers: { "Access-Control-Allow-Origin": config.appUrl }, json: { message: "Board provider unavailable" } });
            return;
          }
          await route.continue();
        });
      await create.click();
      await dialog.getByRole("alert").filter({ hasText: "Board provider unavailable" }).waitFor();
      check("board creation failure preserves the title and visibility selection", await dialog.getByLabel("Board title").inputValue() === `Private retry board ${run}` && await dialog.getByLabel("Visibility").inputValue() === "private");
      const createdResponse = page.waitForResponse((response) => new URL(response.url()).pathname === "/boards" && response.request().method() === "POST" && response.status() === 201);
      await create.click();
      const savedBoardResponse = await createdResponse;
      const savedBoard = await savedBoardResponse.json();
      const savedBoardRead = await api("GET", `/boards/${savedBoard.id}`, { as: owner, ws });
      check("board retry persists private visibility and the selected background", savedBoardRead.status === 200 && savedBoardRead.body.isPrivate === true && savedBoardRead.body.bgGradient?.includes("rose"));
      await page.unrouteAll({ behavior: "wait" });

      const restrictedContext = await profile({ ...member, workspaceId: ws });
      try {
        const restricted = await open(restrictedContext, `/boards?id=${boardOne.body.id}`);
        check("members without board-create permission do not see creation controls", await restricted.getByRole("button", { name: "New Board", exact: true }).count() === 0 && await restricted.getByRole("button", { name: "Create Board", exact: true }).count() === 0);
        const deniedCreate = await api("POST", "/boards", { as: member, ws, body: { title: "Unauthorized board" } });
        const deniedPrivateRead = await api("GET", `/boards/${savedBoard.id}`, { as: member, ws });
      const boardPicker = restricted.getByRole("button", { name: /^Select board\./ });
      await boardPicker.press("Enter");
      const privateListed = await restricted.getByRole("group", { name: "Workspace boards" }).getByRole("button", { name: `Private retry board ${run}`, exact: true }).count();
      check("server denies unauthorized board creation and private-board access", [401, 403].includes(deniedCreate.status) && [403, 404].includes(deniedPrivateRead.status) && privateListed === 0, `${deniedCreate.status}/${deniedPrivateRead.status}; listed=${privateListed}`);
        await restricted.setViewportSize({ width: 320, height: 720 });
        const overflow = await cutOffElements(restricted);
        check("board controls remain in viewport on a narrow mobile layout", overflow.length === 0, overflow.join("; "));
      } finally {
        await restrictedContext.close();
      }
      check("board page has no uncaught browser exceptions", page.errors.length === 0, page.errors.join(" | "));
    } finally {
      await context.close();
    }
  });

  await scenario("boards recover from a failed list request", async () => {
    const owner = await register("boardspageretry");
    const board = await api("POST", "/boards", { as: owner, ws: owner.workspaceId, body: { title: `Retry board ${run}` } });
    const context = await profile(owner);
    try {
      const page = await context.newPage();
      await page.route((url) => url.pathname === "/boards" && url.origin === config.apiUrl, (route) =>
        route.fulfill({ status: 503, headers: { "Access-Control-Allow-Origin": config.appUrl }, json: { message: "Board list unavailable" } }), { times: 1 });
      await page.goto(`${config.appUrl}/boards`);
      const retry = page.getByRole("button", { name: "Try again" });
      await retry.waitFor();
      check("board list failure is presented with retry rather than an empty state", await page.getByRole("alert").filter({ hasText: "Board list unavailable" }).isVisible());
      await retry.click();
      await page.getByRole("heading", { name: board.body.title }).waitFor();
      check("board list retry recovers from the persisted board", await page.getByRole("heading", { name: board.body.title }).isVisible());
      await context.close();
    } finally {
      await context.close();
    }
  });
}

async function documentsPage() {
  section("Browser: documents page controls, persistence and permissions");
  await scenario("document creation, search, editing, preview and deletion persist", async () => {
    const owner = await register("documentspageowner", { name: "Documents Page Owner" });
    const ws = owner.workspaceId;
    const seed = await api("POST", "/documents", {
      as: owner,
      ws,
      body: { title: `Searchable guide ${run}`, content: `Unique body phrase ${run}` },
    });
    if (seed.status !== 201) throw new Error(`Could not create document search fixture: ${describe(seed)}`);
    const context = await profile(owner);
    try {
      await context.grantPermissions(["clipboard-read", "clipboard-write"], { origin: config.appUrl });
      const page = await open(context, "/documents");
      const search = page.getByPlaceholder("Search documents...");
      await search.waitFor();
      const seedTitle = page.getByText(`Searchable guide ${run}`, { exact: true });
      await seedTitle.waitFor();
      await search.fill(`Unique body phrase ${run}`);
      check("document search matches content and hides unrelated titles", await seedTitle.isVisible());
      const newControl = page.getByRole("button", { name: "New", exact: true });
      await newControl.focus();
      await newControl.press("Enter");
      const title = page.getByRole("textbox", { name: "Document title" });
      const content = page.getByRole("textbox", { name: "Document content" });
      await content.waitFor();
      const createdList = await api("GET", "/documents", { as: owner, ws });
      const created = createdList.body.find((item) => item.id !== seed.body.id && item.title === "Untitled Document");
      check("new document list read returns its persisted collection", createdList.status === 200 && Array.isArray(createdList.body), describe(createdList));
      check("keyboard New creates a persisted document", Boolean(created), JSON.stringify(createdList.body?.map((item) => ({ id: item.id, title: item.title }))));
      check("keyboard New opens the editor for a document that can be saved", await title.inputValue() === "Untitled Document" && Boolean(created));

      const updatedTitle = `Persisted title ${run}`;
      const updatedContent = `# QA heading ${run}\ncontent line`;
      await title.fill(updatedTitle);
      await content.fill(updatedContent);
      const savedResponse = page.waitForResponse((response) => response.url().includes(`/documents/${created.id}`) && response.request().method() === "PATCH");
      await page.getByRole("button", { name: "Save", exact: true }).focus();
      await page.keyboard.press("Enter");
      const saveResponse = await savedResponse;
      const persisted = await api("GET", `/documents/${created.id}`, { as: owner, ws });
      check("Save persists title and Markdown content", saveResponse.ok() && persisted.status === 200 && persisted.body.title === updatedTitle && persisted.body.content === updatedContent);
      await page.getByTitle("Copy Raw Markdown").press("Enter");
      check("keyboard copy action writes the document's Markdown to the clipboard", await page.evaluate(() => navigator.clipboard.readText()) === updatedContent);

      await page.addScriptTag({ path: path.resolve("frontend/node_modules/axe-core/axe.min.js") });
      const documentViolations = await page.evaluate(async () => {
        const main = document.querySelector("main");
        if (!main || !window.axe) return [{ id: "document-scan-root-missing", nodes: [] }];
        const result = await window.axe.run(main, {
          runOnly: { type: "tag", values: ["wcag2a", "wcag2aa", "wcag21a", "wcag21aa", "wcag22aa"] },
        });
        return result.violations.map((violation) => ({ id: violation.id, nodes: violation.nodes.map((node) => node.target) }));
      });
      check("document editor passes automated WCAG 2.2 A/AA checks", documentViolations.length === 0, JSON.stringify(documentViolations));

      const editArea = page.getByRole("textbox", { name: "Document content" });
      const formatting = [
        ["Bold", "**", "**"],
        ["Italic", "*", "*"],
        ["Inline Code", "`", "`"],
        ["Heading 1", "# ", ""],
        ["Heading 2", "## ", ""],
        ["Bullet List", "- ", ""],
        ["Numbered List", "1. ", ""],
        ["Blockquote", "> ", ""],
      ];
      for (const [label, prefix, suffix] of formatting) {
        await editArea.fill("format me");
        await editArea.evaluate((element) => { element.focus(); element.setSelectionRange(0, element.value.length); });
        await page.getByTitle(label).press("Enter");
        const expected = `${prefix}format me${suffix}`;
        check(`keyboard ${label} formatting transforms selected text`, (await editArea.inputValue()) === expected, await editArea.inputValue());
        const formattedSave = page.waitForResponse((response) => response.url().includes(`/documents/${created.id}`) && response.request().method() === "PATCH");
        await page.getByRole("button", { name: "Save", exact: true }).press("Enter");
        await formattedSave;
      }

      await editArea.fill(updatedContent);
      const headingSave = page.waitForResponse((response) => response.url().includes(`/documents/${created.id}`) && response.request().method() === "PATCH");
      await page.getByRole("button", { name: "Save", exact: true }).press("Enter");
      await headingSave;
      const preview = page.getByRole("button", { name: "Preview" });
      await preview.focus();
      await page.keyboard.press("Enter");
      check("preview renders Markdown headings and exposes Edit Mode", await page.getByRole("heading", { name: `QA heading ${run}` }).isVisible() && await page.getByRole("button", { name: "Edit Mode" }).isVisible());
      await page.getByRole("button", { name: "Edit Mode" }).press("Enter");

      await search.fill("");
      await page.setViewportSize({ width: 320, height: 760 });
      const backToList = page.getByRole("button", { name: "Back to documents" });
      await backToList.focus();
      await page.keyboard.press("Enter");
      check("mobile Back to documents returns to the list", await search.isVisible() && !await editArea.isVisible());
      const createdRow = page.getByRole("button").filter({ hasText: updatedTitle });
      await createdRow.focus();
      await page.keyboard.press("Enter");
      check("keyboard selection reopens the document editor on mobile", await editArea.isVisible());
      await page.setViewportSize({ width: 1440, height: 900 });

      const deleteControl = page.getByRole("button", { name: "Delete document" });
      await deleteControl.focus();
      await page.keyboard.press("Enter");
      const deleteDialog = page.getByRole("alertdialog", { name: "Delete Document" });
      await deleteDialog.waitFor();
      const deleteResponsePromise = page.waitForResponse((response) => response.url().includes(`/documents/${created.id}`) && response.request().method() === "DELETE");
      await deleteDialog.getByRole("button", { name: "Delete", exact: true }).press("Enter");
      const deleteResponse = await deleteResponsePromise;
      const afterDelete = await api("GET", `/documents/${created.id}`, { as: owner, ws });
      check("keyboard delete confirmation removes the persisted document", deleteResponse.ok() && (afterDelete.status === 404 || afterDelete.status === 403));

      await search.fill("");
      const widths = [];
      for (const width of [320, 375, 390, 430, 768, 1024, 1280, 1440, 1920]) {
        await page.setViewportSize({ width, height: 900 });
        widths.push({ ...(await page.evaluate(() => ({ viewport: document.documentElement.clientWidth, page: document.documentElement.scrollWidth }))), clipped: await cutOffElements(page) });
      }
      check("document workspace reflows without horizontal page overflow at nine widths", widths.every(({ viewport, page: pageWidth }) => pageWidth <= viewport), JSON.stringify(widths));
      check("document workflow has no uncaught browser errors", page.errors.length === 0, page.errors.join(" | "));
    } finally {
      await context.close();
    }
  });

  await scenario("document list recovers and conflict resolution loads the current server version", async () => {
    const owner = await register("documentsconflictowner", { name: "Documents Conflict Owner" });
    const ws = owner.workspaceId;
    const created = await api("POST", "/documents", { as: owner, ws, body: { title: `Conflict guide ${run}`, content: "initial" } });
    if (created.status !== 201) throw new Error(`Could not create conflict document: ${describe(created)}`);
    const context = await profile(owner);
    try {
      const page = await context.newPage();
      page.errors = [];
      page.on("pageerror", (error) => page.errors.push(error.message));
      await page.route((url) => url.origin === config.apiUrl && url.pathname === "/documents" && url.searchParams.has("limit"), (route) =>
        route.fulfill({ status: 503, contentType: "application/json", body: JSON.stringify({ message: "Document list unavailable" }) }), { times: 1 });
      await page.goto(`${config.appUrl}/documents`, { waitUntil: "domcontentloaded" });
      await page.getByRole("alert").filter({ hasText: "Document list unavailable" }).waitFor();
      const retry = page.getByRole("button", { name: "Try again" });
      const recovered = page.getByRole("button", { name: new RegExp(`Conflict guide ${run}`) });
      await retry.focus();
      await retry.press("Enter");
      await recovered.waitFor();
      check("document list retry recovers the persisted row", await recovered.isVisible());

      const serverUpdate = await api("PATCH", `/documents/${created.body.id}`, { as: owner, ws, body: { content: "server version" } });
      if (serverUpdate.status !== 200) throw new Error(`Could not set document conflict version: ${describe(serverUpdate)}`);
      const editor = page.getByRole("textbox", { name: "Document content" });
      await editor.fill("local version that should not replace the server");
      await page.getByRole("alert").filter({ hasText: "Someone else saved this document" }).waitFor({ timeout: 8000 });
      await page.getByRole("button", { name: "Load their version", exact: true }).press("Enter");
      await page.waitForFunction(() => document.querySelector('textarea[aria-label="Document content"]')?.value === "server version");
      const final = await api("GET", `/documents/${created.body.id}`, { as: owner, ws });
      check("Load their version discards the stale draft without overwriting persisted content", final.status === 200 && final.body.content === "server version" && await editor.inputValue() === "server version");
      check("document recovery and conflict journey has no uncaught browser errors", page.errors.length === 0, page.errors.join(" | "));
    } finally {
      await context.close();
    }
  });

  await scenario("document draft can be discarded without changing the persisted version", async () => {
    const owner = await register("documentsdraftowner", { name: "Documents Draft Owner" });
    const ws = owner.workspaceId;
    const created = await api("POST", "/documents", { as: owner, ws, body: { title: `Draft guide ${run}`, content: "persisted document" } });
    if (created.status !== 201) throw new Error(`Could not create draft document: ${describe(created)}`);
    const context = await profile(owner);
    try {
      const page = await open(context, "/documents");
      const draft = {
        title: "Local draft title",
        content: "unpersisted local draft",
        baseUpdatedAt: created.body.updatedAt,
        savedAt: new Date().toISOString(),
      };
      await page.evaluate(({ id, value }) => localStorage.setItem(`doc_draft_${id}_${value.docId}`, JSON.stringify(value)), {
        id: owner.id,
        value: { ...draft, docId: created.body.id },
      });
      await page.reload({ waitUntil: "domcontentloaded" });
      await page.getByText(/You have unsaved changes from/).waitFor();
      await page.getByRole("button", { name: "Discard", exact: true }).press("Enter");
      const storedDraft = await page.evaluate(({ id, docId }) => localStorage.getItem(`doc_draft_${id}_${docId}`), { id: owner.id, docId: created.body.id });
      const current = await api("GET", `/documents/${created.body.id}`, { as: owner, ws });
      check("discard clears the local draft while preserving server content", storedDraft === null && current.status === 200 && current.body.content === "persisted document");
      check("discarded draft is no longer offered", await page.getByRole("button", { name: "Restore my changes" }).count() === 0);
      check("draft discard has no uncaught browser errors", page.errors.length === 0, page.errors.join(" | "));
    } finally {
      await context.close();
    }
  });

  await scenario("document creation retries and delete cancellation preserve user data", async () => {
    const owner = await register("documentsretryowner", { name: "Documents Retry Owner" });
    const context = await profile(owner);
    try {
      const page = await open(context, "/documents");
      let failCreate = true;
      await page.route((url) => url.origin === config.apiUrl && url.pathname === "/documents", (route) => {
        if (route.request().method() === "POST" && failCreate) {
          failCreate = false;
          return route.fulfill({ status: 503, contentType: "application/json", body: JSON.stringify({ message: "Document creation unavailable" }) });
        }
        return route.continue();
      });
      const create = page.getByRole("button", { name: "New", exact: true });
      await create.focus();
      const failedCreateResponse = page.waitForResponse((response) => response.url().split("?")[0] === `${config.apiUrl}/documents` && response.request().method() === "POST");
      await create.press("Enter");
      const failedCreate = await failedCreateResponse;
      await page.getByRole("alert").filter({ hasText: "Document creation unavailable" }).waitFor();
      check("create failure is an announced server error", failedCreate.status() === 503);
      const afterFailure = await api("GET", "/documents", { as: owner, ws: owner.workspaceId });
      check("failed document creation reports the provider error without persisting a row", afterFailure.status === 200 && afterFailure.body.length === 0);
      await create.press("Enter");
      const editor = page.getByRole("textbox", { name: "Document content" });
      await editor.waitFor();
      const list = await api("GET", "/documents", { as: owner, ws: owner.workspaceId });
      const created = list.body[0];
      check("retry creates exactly one document and opens its editor", list.status === 200 && list.body.length === 1 && Boolean(created));

      await page.getByRole("button", { name: "Delete document" }).press("Enter");
      const dialog = page.getByRole("alertdialog", { name: "Delete Document" });
      await dialog.waitFor();
      await dialog.getByRole("button", { name: "Cancel", exact: true }).press("Enter");
      await dialog.waitFor({ state: "detached" });
      const preserved = await api("GET", `/documents/${created.id}`, { as: owner, ws: owner.workspaceId });
      const remainingDialogs = await page.getByRole("alertdialog").count();
      check("canceling delete closes the dialog and preserves the document", preserved.status === 200 && preserved.body.id === created.id && remainingDialogs === 0, JSON.stringify({ status: preserved.status, foundId: preserved.body?.id, expectedId: created.id, remainingDialogs }));
      check("creation retry and delete cancellation have no uncaught browser errors", page.errors.length === 0, page.errors.join(" | "));
    } finally {
      await context.close();
    }
  });

  await scenario("read-only members can view but cannot mutate another author's document", async () => {
    const owner = await register("documentsroleowner", { name: "Documents Role Owner" });
    const member = await register("documentsrolemember", { name: "Documents Read Member" });
    await join(owner, member);
    const ws = owner.workspaceId;
    const role = await api("POST", `/workspaces/${ws}/roles`, { as: owner, ws, body: { name: `Documents read only ${run}`, permissions: [] } });
    if (role.status !== 201) throw new Error(`Could not create read-only role: ${describe(role)}`);
    const assigned = await api("PATCH", `/workspaces/${ws}/members/${member.id}`, { as: owner, ws, body: { roleId: role.body.id } });
    if (assigned.status !== 200) throw new Error(`Could not apply read-only role: ${describe(assigned)}`);
    const created = await api("POST", "/documents", { as: owner, ws, body: { title: `Owner document ${run}`, content: "read-only content" } });
    if (created.status !== 201) throw new Error(`Could not create owner document: ${describe(created)}`);
    const read = await api("GET", `/documents/${created.body.id}`, { as: member, ws });
    const create = await api("POST", "/documents", { as: member, ws, body: { title: "forbidden create", content: "" } });
    const update = await api("PATCH", `/documents/${created.body.id}`, { as: member, ws, body: { content: "unauthorized write" } });
    const remove = await api("DELETE", `/documents/${created.body.id}`, { as: member, ws });
    check("read-only member can read but cannot create, update or delete documents", read.status === 200 && read.body.content === "read-only content" && create.status === 403 && update.status === 403 && remove.status === 403);

    const context = await profile({ ...member, workspaceId: ws });
    try {
      const page = await open(context, "/documents");
      const content = page.getByRole("textbox", { name: "Document content" });
      await content.waitFor();
      check("read-only document UI prevents editing, creation and deletion", await content.getAttribute("readonly") !== null && await page.getByRole("button", { name: "New", exact: true }).count() === 0 && await page.getByRole("button", { name: "Delete document" }).count() === 0);
      await page.addScriptTag({ path: path.resolve("frontend/node_modules/axe-core/axe.min.js") });
      const readonlyViolations = await page.evaluate(async () => {
        const main = document.querySelector("main");
        if (!main || !window.axe) return [{ id: "readonly-document-scan-root-missing", nodes: [] }];
        const result = await window.axe.run(main, {
          runOnly: { type: "tag", values: ["wcag2a", "wcag2aa", "wcag21a", "wcag21aa", "wcag22aa"] },
        });
        return result.violations.map((violation) => ({ id: violation.id, nodes: violation.nodes.map((node) => node.target) }));
      });
      check("read-only document state passes automated WCAG 2.2 A/AA checks", readonlyViolations.length === 0, JSON.stringify(readonlyViolations));
      check("read-only document journey has no uncaught browser errors", page.errors.length === 0, page.errors.join(" | "));
    } finally {
      await context.close();
    }
  });

  await scenario("documents delete-any permission allows deletion without edit access", async () => {
    const owner = await register("documentsdeleteowner", { name: "Documents Delete Owner" });
    const manager = await register("documentsdeletemanager", { name: "Documents Delete Manager" });
    await join(owner, manager);
    const ws = owner.workspaceId;
    const role = await api("POST", `/workspaces/${ws}/roles`, { as: owner, ws, body: { name: `Documents delete any ${run}`, permissions: ["documents:delete_any"] } });
    if (role.status !== 201) throw new Error(`Could not create delete-any role: ${describe(role)}`);
    const assigned = await api("PATCH", `/workspaces/${ws}/members/${manager.id}`, { as: owner, ws, body: { roleId: role.body.id } });
    if (assigned.status !== 200) throw new Error(`Could not apply delete-any role: ${describe(assigned)}`);
    const created = await api("POST", "/documents", { as: owner, ws, body: { title: `Manager deletion ${run}`, content: "protected owner content" } });
    if (created.status !== 201) throw new Error(`Could not create owner document: ${describe(created)}`);
    const managerContext = await profile({ ...manager, workspaceId: ws });
    try {
      const page = await open(managerContext, "/documents");
      const editor = page.getByRole("textbox", { name: "Document content" });
      await editor.waitFor();
      check("delete-any manager has delete action but cannot edit the owner's content", await page.getByRole("button", { name: "Delete document" }).isVisible() && await editor.getAttribute("readonly") !== null);
      await page.getByRole("button", { name: "Delete document" }).press("Enter");
      const dialog = page.getByRole("alertdialog", { name: "Delete Document" });
      await dialog.waitFor();
      const responsePromise = page.waitForResponse((response) => response.url().includes(`/documents/${created.body.id}`) && response.request().method() === "DELETE");
      await dialog.getByRole("button", { name: "Delete", exact: true }).press("Enter");
      const response = await responsePromise;
      const afterDelete = await api("GET", `/documents/${created.body.id}`, { as: manager, ws });
      check("delete-any manager can remove another author's document", response.ok() && (afterDelete.status === 404 || afterDelete.status === 403));
      check("delete-any document journey has no uncaught browser errors", page.errors.length === 0, page.errors.join(" | "));
    } finally {
      await managerContext.close();
    }
  });
}

async function filesPage() {
  section("Browser: workspace files upload, filters, download, deletion and permissions");
  await scenario("workspace file upload, filtering, download and deletion persist", async () => {
    const owner = await register("filespageowner", { name: "Files Page Owner" });
    const ws = owner.workspaceId;
    const context = await profile(owner);
    try {
      const page = await open(context, "/files");
      page.errors = [];
      page.on("pageerror", (error) => page.errors.push(error.message));
      await page.getByRole("heading", { name: "File Manager" }).waitFor();
      await page.getByRole("button", { name: "Upload File" }).waitFor();
      const fileInput = page.locator('input[type="file"]');
      const firstName = `files-page-first-${run}.txt`;
      await fileInput.setInputFiles({ name: firstName, mimeType: "text/plain", buffer: Buffer.from("persisted workspace file", "utf8") });
      await visible(page, "File uploaded");
      await page.getByRole("heading", { name: firstName, exact: true }).waitFor();
      const firstList = await api("GET", "/files", { as: owner, ws });
      const first = firstList.body.find((item) => item.name === firstName);
      check("upload stores one workspace file with verified size and owner", firstList.status === 200 && firstList.body.filter((item) => item.name === firstName).length === 1 && first?.uploadedById === owner.id && Number(first.size) === Buffer.byteLength("persisted workspace file"));
      check("storage summary reflects persisted file bytes and count", (await page.getByText(`${Buffer.byteLength("persisted workspace file")} B`, { exact: true }).count()) > 0 && (await page.getByText("in 1 file", { exact: true }).count()) > 0);

      const secondName = `files-page-second-${run}.pdf`;
      await fileInput.setInputFiles({ name: secondName, mimeType: "application/pdf", buffer: Buffer.from("%PDF-1.4 fixture", "utf8") });
      await visible(page, "File uploaded");
      await page.getByRole("heading", { name: secondName, exact: true }).waitFor();
      const categoryFixtures = [
        { name: `files-page-design-${run}.fig`, mimeType: "application/octet-stream", category: "Figma" },
        { name: `files-page-image-${run}.png`, mimeType: "image/png", category: "Image" },
        { name: `files-page-audio-${run}.mp3`, mimeType: "audio/mpeg", category: "Audio" },
        { name: `files-page-archive-${run}.zip`, mimeType: "application/zip", category: "Archive" },
      ];
      for (const fixture of categoryFixtures) {
        await fileInput.setInputFiles({ name: fixture.name, mimeType: fixture.mimeType, buffer: Buffer.from(`fixture ${fixture.category}`, "utf8") });
        await visible(page, "File uploaded");
        await page.getByRole("heading", { name: fixture.name, exact: true }).waitFor();
      }
      const search = page.getByRole("textbox", { name: "Search files" });
      await search.fill(firstName);
      const firstHeading = page.getByRole("heading", { name: firstName, exact: true });
      const secondHeading = page.getByRole("heading", { name: secondName, exact: true });
      await firstHeading.waitFor({ state: "visible" });
      await secondHeading.waitFor({ state: "hidden" });
      check("file search filters by filename", await firstHeading.isVisible() && await secondHeading.count() === 0, JSON.stringify({ first: await firstHeading.count(), second: await secondHeading.count() }));
      await search.fill("no-such-file");
      await page.getByText("No files match your filters", { exact: true }).waitFor();
      await page.getByRole("button", { name: "Clear all filters" }).press("Enter");
      check("clear filters restores persisted files", await page.getByRole("heading", { name: firstName, exact: true }).isVisible() && await page.getByRole("heading", { name: secondName, exact: true }).isVisible());

      const typeCases = [["PDF", secondName], ["Document", firstName], ...categoryFixtures.map(({ category, name }) => [category, name])];
      for (const [category, matchingName] of typeCases) {
        const selectedFilter = page.getByRole("button", { name: category, exact: true });
        const typeFilter = page.getByRole("button", { name: "Type", exact: true });
        await (await typeFilter.count() ? typeFilter : selectedFilter.first()).press("Enter");
        await page.getByRole("button", { name: category, exact: true }).last().press("Enter");
        await page.getByRole("heading", { name: matchingName, exact: true }).waitFor({ state: "visible" });
        for (const otherName of [firstName, secondName, ...categoryFixtures.map(({ name }) => name)].filter((name) => name !== matchingName)) {
          await page.getByRole("heading", { name: otherName, exact: true }).waitFor({ state: "hidden" });
        }
        const visibleNamesForCategory = (await page.locator("h3").allTextContents()).filter((name) => name !== "Recent Activity");
        check(`type filter shows ${category} matches only`, visibleNamesForCategory.length === 1 && visibleNamesForCategory[0] === matchingName, visibleNamesForCategory.join(", "));
        await page.getByRole("button", { name: category, exact: true }).first().press("Enter");
        await page.getByRole("button", { name: "None", exact: true }).press("Enter");
      }

      await page.getByRole("button", { name: "Modified", exact: true }).press("Enter");
      await page.getByRole("button", { name: "Today", exact: true }).press("Enter");
      check("modified Today filter includes current-day uploads", await page.getByRole("heading", { name: firstName, exact: true }).isVisible() && await page.getByRole("heading", { name: secondName, exact: true }).isVisible());
      await page.getByRole("button", { name: "Today", exact: true }).first().press("Enter");
      await page.getByRole("button", { name: "Yesterday", exact: true }).press("Enter");
      await page.getByText("No files match your filters", { exact: true }).waitFor();
      await page.getByRole("heading", { name: firstName, exact: true }).waitFor({ state: "hidden" });
      await page.getByRole("heading", { name: secondName, exact: true }).waitFor({ state: "hidden" });
      check("modified Yesterday filter excludes current-day uploads", !await page.getByRole("heading", { name: firstName, exact: true }).isVisible() && !await page.getByRole("heading", { name: secondName, exact: true }).isVisible());
      await page.getByRole("button", { name: "Yesterday", exact: true }).first().press("Enter");
      await page.getByRole("button", { name: "None", exact: true }).press("Enter");
      await page.getByRole("button", { name: "Modified", exact: true }).press("Enter");
      await page.getByRole("button", { name: "This Month", exact: true }).press("Enter");
      check("modified This Month filter includes current-month uploads", await page.getByRole("heading", { name: firstName, exact: true }).isVisible() && await page.getByRole("heading", { name: secondName, exact: true }).isVisible());
      await page.getByRole("button", { name: "This Month", exact: true }).first().press("Enter");
      await page.getByRole("button", { name: "None", exact: true }).press("Enter");

      await page.getByRole("button", { name: "Recent", exact: true }).first().press("Enter");
      await page.getByRole("button", { name: "None", exact: true }).last().press("Enter");
      check("clearing file sort retains every loaded file", (await page.locator("h3").allTextContents()).filter((name) => name !== "Recent Activity").length === 6);
      await page.getByRole("button", { name: "Sort: Recent", exact: true }).press("Enter");
      await page.getByRole("button", { name: "Recent", exact: true }).press("Enter");
      const recentFirst = (await page.locator("h3").allTextContents()).filter((name) => name !== "Recent Activity");
      check("Recent sort places the latest upload first", recentFirst[0] === categoryFixtures.at(-1)?.name, recentFirst.join(", "));
      await page.getByRole("button", { name: "Recent", exact: true }).first().press("Enter");
      await page.getByRole("button", { name: "Name (A-Z)", exact: true }).first().press("Enter");
      const visibleNames = await page.locator("h3").allTextContents();
      check("name sorting is deterministic and alphabetical", visibleNames.indexOf(firstName) >= 0 && visibleNames.indexOf(firstName) < visibleNames.indexOf(secondName), visibleNames.join(", "));
      await page.getByRole("button", { name: "Name (A-Z)", exact: true }).first().press("Enter");
      await page.getByRole("button", { name: "Size (Largest)", exact: true }).press("Enter");
      const largestFirst = await page.locator("h3").allTextContents();
      check("largest-size sort orders stored file sizes descending", largestFirst.indexOf(firstName) < largestFirst.indexOf(secondName), largestFirst.join(", "));
      await page.getByRole("button", { name: "Size (Largest)", exact: true }).first().press("Enter");
      await page.getByRole("button", { name: "Size (Smallest)", exact: true }).press("Enter");
      const smallestFirst = await page.locator("h3").allTextContents();
      check("smallest-size sort orders stored file sizes ascending", smallestFirst.indexOf(secondName) < smallestFirst.indexOf(firstName), smallestFirst.join(", "));
      const listView = page.getByRole("button", { name: "List View" });
      await listView.press("Enter");
      check("keyboard List View changes presentation and retains records", await page.getByRole("heading", { name: firstName, exact: true }).isVisible() && await page.getByRole("heading", { name: secondName, exact: true }).isVisible());
      await page.getByRole("button", { name: "Grid View" }).press("Enter");

      const popupPromise = page.waitForEvent("popup");
      const downloadButton = page.getByRole("button", { name: `Download ${firstName}` });
      await downloadButton.focus();
      await page.keyboard.press("Enter");
      const popup = await popupPromise;
      const downloaded = await popup.waitForEvent("download");
      const downloadPath = await downloaded.path();
      const downloadContents = downloadPath ? fs.readFileSync(downloadPath, "utf8") : "";
      check("opening a file downloads its stored bytes", downloaded.suggestedFilename() === firstName && downloadContents === "persisted workspace file", `${downloaded.suggestedFilename()} ${JSON.stringify(downloadContents)}`);
      await popup.close().catch(() => undefined);

      const deleteButton = page.getByRole("button", { name: `Delete ${firstName}` }).first();
      await deleteButton.press("Enter");
      const confirmation = page.getByRole("alertdialog", { name: "Delete this file?" });
      await confirmation.waitFor();
      await confirmation.getByRole("button", { name: "Cancel", exact: true }).press("Enter");
      const retained = await api("GET", `/files/${first.id}`, { as: owner, ws });
      check("canceling file deletion preserves the stored file", retained.status === 200 && retained.body.id === first.id);
      await page.getByRole("button", { name: `Delete ${firstName}` }).first().press("Enter");
      const confirmDelete = page.getByRole("alertdialog", { name: "Delete this file?" });
      await confirmDelete.waitFor();
      const deleteResponsePromise = page.waitForResponse((response) => response.url() === `${config.apiUrl}/files/${first.id}` && response.request().method() === "DELETE");
      await confirmDelete.getByRole("button", { name: "Delete File", exact: true }).press("Enter");
      const deleteResponse = await deleteResponsePromise;
      const afterDelete = await api("GET", `/files/${first.id}`, { as: owner, ws });
      check("confirmed deletion removes metadata and stored object", deleteResponse.ok() && (afterDelete.status === 404 || afterDelete.status === 403));

      await page.addScriptTag({ path: path.resolve("frontend/node_modules/axe-core/axe.min.js") });
      const violations = await page.evaluate(async () => {
        const main = document.querySelector("main");
        if (!main || !window.axe) return [{ id: "files-scan-root-missing", nodes: [] }];
        const result = await window.axe.run(main, { runOnly: { type: "tag", values: ["wcag2a", "wcag2aa", "wcag21a", "wcag21aa", "wcag22aa"] } });
        return result.violations.map((violation) => ({ id: violation.id, nodes: violation.nodes.map((node) => node.target) }));
      });
      check("file manager passes automated WCAG 2.2 A/AA checks", violations.length === 0, JSON.stringify(violations));
      const widths = [];
      for (const width of [320, 375, 390, 430, 768, 1024, 1280, 1440, 1920]) {
        await page.setViewportSize({ width, height: 900 });
        widths.push(await page.evaluate(() => ({ viewport: document.documentElement.clientWidth, page: document.documentElement.scrollWidth })));
      }
      check("file manager reflows without horizontal overflow at nine viewport widths", widths.every(({ viewport, page: pageWidth }) => pageWidth <= viewport), JSON.stringify(widths));
      check("file manager interactions produce no uncaught browser errors", page.errors.length === 0, page.errors.join(" | "));
    } finally {
      await context.close();
    }
  });

  await scenario("file upload and listing recover from service failures", async () => {
    const owner = await register("filesrecoveryowner", { name: "Files Recovery Owner" });
    const ws = owner.workspaceId;
    const context = await profile(owner);
    try {
      const page = await context.newPage();
      page.errors = [];
      page.on("pageerror", (error) => page.errors.push(error.message));
      let failList = true;
      await page.route((url) => url.origin === config.apiUrl && url.pathname === "/files" && url.searchParams.has("limit") && failList, async (route) => {
        failList = false;
        await route.fulfill({ status: 503, contentType: "application/json", body: JSON.stringify({ message: "Files list temporarily unavailable" }) });
      });
      await page.route(`${config.apiUrl}/files/upload-url**`, (route) => route.fulfill({
        status: 503, contentType: "application/json", body: JSON.stringify({ message: "File upload service temporarily unavailable" }),
      }), { times: 1 });
      await page.goto(`${config.appUrl}/files`, { waitUntil: "domcontentloaded" });
      await page.getByRole("alert").filter({ hasText: "Files list temporarily unavailable" }).waitFor();
      await page.getByRole("button", { name: "Try again" }).press("Enter");
      await page.getByText("No files yet", { exact: true }).waitFor();
      check("file list retry recovers to the actual empty state", await page.getByText("No files yet", { exact: true }).isVisible());
      const fileName = `files-retry-${run}.txt`;
      await page.locator('input[type="file"]').setInputFiles({ name: fileName, mimeType: "text/plain", buffer: Buffer.from("retry", "utf8") });
      await visible(page, "File upload service temporarily unavailable");
      const failed = await api("GET", "/files", { as: owner, ws });
      check("failed upload does not create metadata", failed.status === 200 && !failed.body.some((file) => file.name === fileName));
      await page.locator('input[type="file"]').setInputFiles({ name: fileName, mimeType: "text/plain", buffer: Buffer.from("retry", "utf8") });
      await visible(page, "File uploaded");
      const recovered = await api("GET", "/files", { as: owner, ws });
      check("upload retry after recovery creates exactly one file", recovered.status === 200 && recovered.body.filter((file) => file.name === fileName).length === 1);
      check("file service recovery leaves no uncaught browser errors", page.errors.length === 0, page.errors.join(" | "));
    } finally {
      await context.close();
    }
  });

  await scenario("workspace file permissions are enforced in UI and API", async () => {
    const owner = await register("filespermowner", { name: "Files Permission Owner" });
    const member = await register("filespermmember", { name: "Files Read Member" });
    await join(owner, member);
    const ws = owner.workspaceId;
    const readOnlyRole = await api("POST", `/workspaces/${ws}/roles`, { as: owner, ws, body: { name: `Files read only ${run}`, permissions: [] } });
    if (readOnlyRole.status !== 201) throw new Error(`Could not create read-only file role: ${describe(readOnlyRole)}`);
    const roleAssigned = await api("PATCH", `/workspaces/${ws}/members/${member.id}`, { as: owner, ws, body: { roleId: readOnlyRole.body.id } });
    if (roleAssigned.status !== 200) throw new Error(`Could not assign read-only file role: ${describe(roleAssigned)}`);
    const context = await profile({ ...member, workspaceId: ws });
    try {
      const page = await open(context, "/files");
      await page.getByRole("heading", { name: "File Manager" }).waitFor();
      const uploadInput = page.locator('input[type="file"]');
      const uploadUrl = await api("GET", `/files/upload-url?${new URLSearchParams({ filename: "denied.txt", contentType: "text/plain", size: "1" })}`, { as: member, ws });
      check("read-only member cannot obtain upload capability", uploadUrl.status === 403);
      check("read-only file page hides upload controls", await page.getByRole("button", { name: "Upload File" }).count() === 0 && await uploadInput.count() === 0);
      await page.addScriptTag({ path: path.resolve("frontend/node_modules/axe-core/axe.min.js") });
      const violations = await page.evaluate(async () => {
        const main = document.querySelector("main");
        if (!main || !window.axe) return [{ id: "files-readonly-scan-root-missing", nodes: [] }];
        const result = await window.axe.run(main, { runOnly: { type: "tag", values: ["wcag2a", "wcag2aa", "wcag21a", "wcag21aa", "wcag22aa"] } });
        return result.violations.map((violation) => ({ id: violation.id, nodes: violation.nodes.map((node) => node.target) }));
      });
      check("read-only file state passes automated WCAG 2.2 A/AA checks", violations.length === 0, JSON.stringify(violations));
      check("permission boundary page has no uncaught browser errors", page.errors.length === 0, page.errors.join(" | "));
    } finally {
      await context.close();
    }
  });

  await scenario("files:delete_any grants deletion without upload access", async () => {
    const owner = await register("filesdeleteowner", { name: "Files Delete Owner" });
    const manager = await register("filesdeletemanager", { name: "Files Delete Manager" });
    await join(owner, manager);
    const ws = owner.workspaceId;
    const role = await api("POST", `/workspaces/${ws}/roles`, { as: owner, ws, body: { name: `Files delete only ${run}`, permissions: ["files:delete_any"] } });
    if (role.status !== 201) throw new Error(`Could not create files delete role: ${describe(role)}`);
    const assigned = await api("PATCH", `/workspaces/${ws}/members/${manager.id}`, { as: owner, ws, body: { roleId: role.body.id } });
    if (assigned.status !== 200) throw new Error(`Could not assign files delete role: ${describe(assigned)}`);
    const ownerContext = await profile(owner);
    try {
      const uploader = await open(ownerContext, "/files");
      const fileName = `files-delete-any-${run}.txt`;
      await uploader.locator('input[type="file"]').setInputFiles({ name: fileName, mimeType: "text/plain", buffer: Buffer.from("owned by uploader", "utf8") });
      await visible(uploader, "File uploaded");
      const stored = await api("GET", "/files", { as: owner, ws });
      const file = stored.body.find((entry) => entry.name === fileName);
      if (!file) throw new Error("Owner file upload did not persist");
      const managerContext = await profile({ ...manager, workspaceId: ws });
      try {
        const managerPage = await open(managerContext, "/files");
        await managerPage.getByRole("heading", { name: fileName, exact: true }).waitFor();
        const uploadDenied = await api("GET", `/files/upload-url?${new URLSearchParams({ filename: "denied.txt", contentType: "text/plain", size: "1" })}`, { as: manager, ws });
        check("delete-any role can see workspace files but has no upload capability", await managerPage.getByRole("button", { name: "Upload File" }).count() === 0 && uploadDenied.status === 403);
        await managerPage.getByRole("button", { name: `Delete ${fileName}` }).first().press("Enter");
        const dialog = managerPage.getByRole("alertdialog", { name: "Delete this file?" });
        await dialog.waitFor();
        const deletion = managerPage.waitForResponse((response) => new URL(response.url()).pathname === `/files/${file.id}` && response.request().method() === "DELETE");
        await dialog.getByRole("button", { name: "Delete File", exact: true }).press("Enter");
        const deleteResponse = await deletion;
        const afterDelete = await api("GET", `/files/${file.id}`, { as: owner, ws });
        check("delete-any role removes another user's file and storage record", deleteResponse.ok() && (afterDelete.status === 404 || afterDelete.status === 403));
      } finally {
        await managerContext.close();
      }
    } finally {
      await ownerContext.close();
    }
  });
}

async function inboxPage() {
  section("Browser: Inbox notification filters, lifecycle and workspace isolation");
  await scenario("notification reads, filters, details, links and deletion persist", async () => {
    const owner = await register("inboxpageowner", { name: "Inbox Page Owner" });
    const sender = await register("inboxpagesender", { name: "Inbox Task Sender" });
    await join(owner, sender);
    const ws = owner.workspaceId;
    const taskRole = await api("POST", `/workspaces/${ws}/roles`, { as: owner, ws, body: { name: `Inbox task assigner ${run}`, permissions: ["tasks:create", "tasks:assign"] } });
    if (taskRole.status !== 201) throw new Error(`Could not create inbox task role: ${describe(taskRole)}`);
    const roleAssigned = await api("PATCH", `/workspaces/${ws}/members/${sender.id}`, { as: owner, ws, body: { roleId: taskRole.body.id } });
    if (roleAssigned.status !== 200) throw new Error(`Could not assign inbox task role: ${describe(roleAssigned)}`);
    const taskTitles = [`Inbox task one ${run}`, `Inbox task two ${run}`, `Inbox task three ${run}`];
    for (const title of taskTitles) {
      const created = await api("POST", "/tasks", { as: sender, ws, body: { title, assigneeId: owner.id } });
      if (created.status !== 201) throw new Error(`Could not create inbox notification task: ${describe(created)}`);
    }
    const before = await api("GET", "/user-notifications", { as: owner, ws });
    const notifications = before.body.filter((item) => taskTitles.some((title) => item.content.includes(title)));
    if (before.status !== 200 || notifications.length !== taskTitles.length) throw new Error(`Task notifications missing: ${describe(before)}`);

    const context = await profile(owner);
    try {
      const page = await open(context, "/inbox");
      page.errors = [];
      page.on("pageerror", (error) => page.errors.push(error.message));
      const content = taskTitles[0];
      const itemButton = page.getByRole("button").filter({ hasText: content }).first();
      await itemButton.waitFor();
      const firstNotification = notifications.find((item) => item.content.includes(taskTitles[0]));
      check("Inbox displays persisted task notifications with unread state", await page.getByRole("button", { name: /All/ }).getAttribute("aria-current") === "page" && await page.getByLabel("Unread").count() >= taskTitles.length);

      await page.getByRole("button", { name: /Unread/ }).first().press("Enter");
      check("Unread category filters to unread notifications", await page.getByRole("button").filter({ hasText: content }).isVisible());
      await page.getByRole("button", { name: /Tasks/ }).first().press("Enter");
      check("Tasks category shows task notification and category count", await page.getByRole("button").filter({ hasText: content }).isVisible() && await page.getByText("Tasks", { exact: true }).count() > 0);

      await page.getByRole("button").filter({ hasText: content }).first().press("Enter");
      const detailsHeading = page.getByRole("heading", { name: "Task assigned to you", exact: true });
      await detailsHeading.waitFor();
      const readState = await api("GET", "/user-notifications", { as: owner, ws });
      const selected = readState.body.find((item) => item.id === firstNotification?.id);
      check("opening an unread task notification marks it read in PostgreSQL", selected?.isRead === true && await page.getByRole("button", { name: "Mark as unread" }).count() > 0);

      await page.getByRole("button", { name: "Mark as unread" }).first().press("Enter");
      let afterToggle = await api("GET", "/user-notifications", { as: owner, ws });
      check("detail action marks the selected notification unread again", afterToggle.body.find((item) => item.id === firstNotification?.id)?.isRead === false);
      await page.getByRole("button", { name: "Mark as read" }).first().press("Enter");
      afterToggle = await api("GET", "/user-notifications", { as: owner, ws });
      check("toolbar action marks the selected notification read", afterToggle.body.find((item) => item.id === firstNotification?.id)?.isRead === true);

      await page.getByRole("link", { name: "Open boards" }).press("Enter");
      await page.waitForURL(`${config.appUrl}/boards`);
      check("task notification follow-up link opens the task boards page", page.url().endsWith("/boards"));
      await page.goto(`${config.appUrl}/inbox`, { waitUntil: "domcontentloaded" });
      await page.getByRole("button").filter({ hasText: taskTitles[1] }).waitFor();
      await page.getByRole("button", { name: "Mark all read" }).press("Enter");
      const allRead = await api("GET", "/user-notifications", { as: owner, ws });
      check("Mark all read persists across the user's scoped notifications", allRead.body.filter((item) => taskTitles.some((title) => item.content.includes(title))).every((item) => item.isRead));

      await page.getByRole("button").filter({ hasText: taskTitles[2] }).first().press("Enter");
      const deleteNotification = page.getByRole("button", { name: "Delete notification" });
      const deletedResponse = page.waitForResponse((response) => new URL(response.url()).pathname === `/user-notifications/${notifications.find((item) => item.content.includes(taskTitles[2])).id}` && response.request().method() === "DELETE");
      await deleteNotification.focus();
      await page.keyboard.press("Enter");
      await deletedResponse;
      const deleted = await api("GET", "/user-notifications", { as: owner, ws });
      check("keyboard delete removes only the selected notification", !deleted.body.some((item) => item.id === notifications.find((entry) => entry.content.includes(taskTitles[2])).id));

      for (const category of ["Files", "Channels", "System"]) {
        await page.getByRole("button", { name: new RegExp(category) }).first().press("Enter");
        check(`${category} category can be selected and shows its empty state`, await page.getByText("You're all caught up", { exact: true }).isVisible());
      }

      const liveTitle = `Live inbox task alert ${run}`;
      const liveTask = await api("POST", "/tasks", { as: sender, ws, body: { title: liveTitle, assigneeId: owner.id } });
      if (liveTask.status !== 201) throw new Error(`Could not create real-time inbox notification: ${describe(liveTask)}`);
      await page.getByRole("button", { name: /All/ }).press("Enter");
      await page.getByRole("button").filter({ hasText: liveTitle }).waitFor();
      const liveNotifications = await api("GET", "/user-notifications", { as: owner, ws });
      check("new task notification arrives over the live socket and matches persisted data", liveNotifications.status === 200 && liveNotifications.body.some((item) => item.content.includes(liveTitle)) && await page.getByRole("button").filter({ hasText: liveTitle }).isVisible());

      await page.getByRole("button", { name: "Meetings", exact: true }).press("Enter");
      check("empty category has an explicit caught-up state", await page.getByText("You're all caught up", { exact: true }).isVisible());
      await page.addScriptTag({ path: path.resolve("frontend/node_modules/axe-core/axe.min.js") });
      const violations = await page.evaluate(async () => {
        const main = document.querySelector("main");
        if (!main || !window.axe) return [{ id: "inbox-scan-root-missing", nodes: [] }];
        const result = await window.axe.run(main, { runOnly: { type: "tag", values: ["wcag2a", "wcag2aa", "wcag21a", "wcag21aa", "wcag22aa"] } });
        return result.violations.map((violation) => ({ id: violation.id, nodes: violation.nodes.map((node) => node.target) }));
      });
      check("Inbox empty state passes automated WCAG 2.2 A/AA checks", violations.length === 0, JSON.stringify(violations));
      const widths = [];
      for (const width of [320, 375, 390, 430, 768, 1024, 1280, 1440, 1920]) {
        await page.setViewportSize({ width, height: 900 });
        widths.push(await page.evaluate(() => ({ viewport: document.documentElement.clientWidth, page: document.documentElement.scrollWidth })));
      }
      check("Inbox reflows without horizontal overflow at nine viewport widths", widths.every(({ viewport, page: pageWidth }) => pageWidth <= viewport), JSON.stringify(widths));
      check("Inbox workflow has no uncaught browser errors", page.errors.length === 0, page.errors.join(" | "));
    } finally {
      await context.close();
    }
  });

  await scenario("workspace switch cancels stale notification responses and recovers from errors", async () => {
    const owner = await register("inboxswitchowner", { name: "Inbox Switch Owner" });
    const sender = await register("inboxswitchsender", { name: "Inbox Switch Sender" });
    await join(owner, sender);
    const firstWorkspace = (await api("GET", "/workspaces", { as: owner })).body.find((workspace) => workspace.id === owner.workspaceId);
    const destination = await api("POST", "/workspaces", { as: owner, body: { name: `Inbox Destination ${run}` } });
    if (destination.status !== 201) throw new Error(`Could not create Inbox destination workspace: ${describe(destination)}`);
    await join(owner, sender, "Normal Employee", destination.body.id);
    for (const ws of [owner.workspaceId, destination.body.id]) {
      const taskRole = await api("POST", `/workspaces/${ws}/roles`, { as: owner, ws, body: { name: `Inbox switch assigner ${run}`, permissions: ["tasks:create", "tasks:assign"] } });
      if (taskRole.status !== 201) throw new Error(`Could not create scoped inbox role: ${describe(taskRole)}`);
      const roleAssigned = await api("PATCH", `/workspaces/${ws}/members/${sender.id}`, { as: owner, ws, body: { roleId: taskRole.body.id } });
      if (roleAssigned.status !== 200) throw new Error(`Could not assign scoped inbox role: ${describe(roleAssigned)}`);
    }
    const oldTitle = `Old workspace task alert ${run}`;
    const newTitle = `Destination task alert ${run}`;
    for (const [ws, title] of [[owner.workspaceId, oldTitle], [destination.body.id, newTitle]]) {
      const created = await api("POST", "/tasks", { as: sender, ws, body: { title, assigneeId: owner.id } });
      if (created.status !== 201) throw new Error(`Could not create scoped notification ${title}: ${describe(created)}`);
    }
    let releaseOld;
    const releaseGate = new Promise((resolve) => { releaseOld = resolve; });
    let markStarted;
    const started = new Promise((resolve) => { markStarted = resolve; });
    let markSettled;
    const settled = new Promise((resolve) => { markSettled = resolve; });
    const context = await profile(owner);
    try {
      const page = await open(context, "/inbox");
      await page.getByRole("button").filter({ hasText: oldTitle }).waitFor();
      await page.route(`${config.apiUrl}/user-notifications`, async (route) => {
        if (route.request().method() !== "GET" || route.request().headers()["x-workspace-id"] !== String(owner.workspaceId)) return route.continue();
        const response = await route.fetch();
        markStarted();
        await releaseGate;
        try { await route.fulfill({ response }); } catch { /* Workspace change may abort this held response. */ }
        finally { markSettled(); }
      }, { times: 1 });
      await page.reload({ waitUntil: "domcontentloaded" });
      await started;
      const workspaceMenu = page.getByRole("button").filter({ hasText: firstWorkspace.name }).first();
      await workspaceMenu.click();
      await page.getByRole("button", { name: new RegExp(destination.body.name) }).click();
      await page.getByRole("button").filter({ hasText: newTitle }).waitFor();
      check("workspace change immediately removes prior workspace notifications", await page.getByRole("button").filter({ hasText: oldTitle }).count() === 0);
      releaseOld();
      await settled;
      check("held prior-workspace response cannot restore its notification", await page.getByRole("button").filter({ hasText: oldTitle }).count() === 0 && await page.getByRole("button").filter({ hasText: newTitle }).isVisible());

      check("workspace-scoped inbox recovery has no uncaught browser errors", page.errors.length === 0, page.errors.join(" | "));
    } finally {
      releaseOld?.();
      await context.close();
    }
  });

  await scenario("notification list recovers after an unavailable response", async () => {
    const owner = await register("inboxretryowner", { name: "Inbox Retry Owner" });
    const sender = await register("inboxretrysender", { name: "Inbox Retry Sender" });
    await join(owner, sender);
    const ws = owner.workspaceId;
    const role = await api("POST", `/workspaces/${ws}/roles`, { as: owner, ws, body: { name: `Inbox retry assigner ${run}`, permissions: ["tasks:create", "tasks:assign"] } });
    if (role.status !== 201) throw new Error(`Could not create retry role: ${describe(role)}`);
    const assignment = await api("PATCH", `/workspaces/${ws}/members/${sender.id}`, { as: owner, ws, body: { roleId: role.body.id } });
    if (assignment.status !== 200) throw new Error(`Could not apply retry role: ${describe(assignment)}`);
    const title = `Retryable inbox task ${run}`;
    const task = await api("POST", "/tasks", { as: sender, ws, body: { title, assigneeId: owner.id } });
    if (task.status !== 201) throw new Error(`Could not create retry notification: ${describe(task)}`);
    let unavailable = true;
    const context = await profile(owner);
    try {
      const page = await context.newPage();
      page.errors = [];
      page.on("pageerror", (error) => page.errors.push(error.message));
      await page.route(`${config.apiUrl}/user-notifications`, (route) => route.request().method() === "GET" && unavailable
        ? route.fulfill({ status: 503, contentType: "application/json", body: JSON.stringify({ message: "Inbox temporarily unavailable" }) })
        : route.continue());
      await page.goto(`${config.appUrl}/inbox`, { waitUntil: "domcontentloaded" });
      const error = page.getByRole("alert").filter({ hasText: "Inbox temporarily unavailable" });
      await error.waitFor();
      check("notification service failure gives a retryable error and hides stale rows", await error.isVisible() && await page.getByRole("button").filter({ hasText: title }).count() === 0);
      unavailable = false;
      const retryResponse = page.waitForResponse((response) => new URL(response.url()).pathname === "/user-notifications" && response.request().method() === "GET");
      await page.getByRole("button", { name: "Try again" }).press("Enter");
      const recovered = await retryResponse;
      await page.getByRole("button").filter({ hasText: title }).waitFor();
      const persisted = await api("GET", "/user-notifications", { as: owner, ws });
      check("retry displays and preserves the persisted notification", recovered.ok() && persisted.body.some((notification) => notification.content.includes(title)) && await page.getByRole("button").filter({ hasText: title }).isVisible());
      check("notification recovery has no uncaught browser errors", page.errors.length === 0, page.errors.join(" | "));
    } finally {
      await context.close();
    }
  });
}

async function meetingsPage() {
  section("Browser: Meetings route scheduling, RSVP, privacy and workspace isolation");
  await scenario("meeting controls preserve persisted outcomes and role visibility", async () => {
    const owner = await register("meetingspageowner", { name: "Meetings Page Owner" });
    const invitee = await register("meetingspageinvitee", { name: "Meetings Page Invitee" });
    const outsider = await register("meetingspageoutsider", { name: "Meetings Page Outsider" });
    await join(owner, invitee);
    await join(owner, outsider);
    const ws = owner.workspaceId;
    const restrictedRole = await api("POST", `/workspaces/${ws}/roles`, { as: owner, ws, body: { name: `Meetings read-only ${run}`, permissions: [] } });
    if (restrictedRole.status !== 201) throw new Error(`Could not create meetings read-only role: ${describe(restrictedRole)}`);
    const restrictedMembership = await api("PATCH", `/workspaces/${ws}/members/${outsider.id}`, { as: owner, ws, body: { roleId: restrictedRole.body.id } });
    if (restrictedMembership.status !== 200) throw new Error(`Could not restrict meetings member: ${describe(restrictedMembership)}`);
    const now = new Date(Date.now() + 3_600_000);
    const meetingTitle = `Route meeting ${run}`;
    const created = await api("POST", "/meetings", { as: owner, ws, body: {
      title: meetingTitle,
      description: "Route-level meeting acceptance fixture",
      startTime: now.toISOString(),
      endTime: new Date(now.getTime() + 3_600_000).toISOString(),
      attendeeIds: [invitee.id],
    } });
    if (created.status !== 201) throw new Error(`Could not create meeting page fixture: ${describe(created)}`);
    const context = await profile(owner, { permissions: ["clipboard-read", "clipboard-write"] });
    const attendeeContext = await profile({ ...invitee, workspaceId: ws });
    const outsiderContext = await profile({ ...outsider, workspaceId: ws });
    try {
      const page = await open(context, "/meetings");
      await context.grantPermissions(["clipboard-read", "clipboard-write"]);
      page.errors = [];
      page.on("pageerror", (error) => page.errors.push(error.message));
      await page.getByRole("heading", { name: meetingTitle, exact: true }).first().waitFor();
      const search = page.getByRole("textbox", { name: "Search meetings" });
      await search.fill("no matching meeting");
      check("search reports no matches without changing persisted meetings", await page.getByText("No meetings match your search.").isVisible() && (await api("GET", "/meetings", { as: owner, ws })).body.some((item) => item.id === created.body.id));
      await search.fill(meetingTitle);
      await page.getByRole("heading", { name: meetingTitle, exact: true }).first().waitFor();
      await page.getByRole("button", { name: "Copy invite link" }).click();
      const clipboardText = await page.evaluate(async () => navigator.clipboard.readText());
      check("copy invite link writes the canonical meeting URL", await page.getByRole("button", { name: "Link copied" }).isVisible() && clipboardText.endsWith(`/meetings/join/${created.body.id}`), `clipboard=${clipboardText}`);

      const attendeePage = await open(attendeeContext, "/meetings");
      await attendeePage.getByRole("heading", { name: meetingTitle, exact: true }).first().waitFor();
      const accepted = attendeePage.getByRole("button", { name: "Accept", exact: true });
      const rsvpResponse = attendeePage.waitForResponse((response) => new URL(response.url()).pathname === `/meetings/${created.body.id}/rsvp` && response.request().method() === "POST");
      await accepted.press("Enter");
      const rsvpResult = await rsvpResponse;
      const attendeeRows = await api("GET", "/meetings", { as: invitee, ws });
      check("keyboard RSVP persists acceptance for the invited member", rsvpResult.ok() && attendeeRows.status === 200 && attendeeRows.body.some((item) => item.id === created.body.id && item.myRsvp === "accepted"));
      for (const [label, status] of [["Maybe", "tentative"], ["Decline", "declined"], ["Accept", "accepted"]]) {
        const response = attendeePage.waitForResponse((candidate) => new URL(candidate.url()).pathname === `/meetings/${created.body.id}/rsvp` && candidate.request().method() === "POST");
        await attendeePage.getByRole("button", { name: label, exact: true }).press("Enter");
        const result = await response;
        const persisted = await api("GET", "/meetings", { as: invitee, ws });
        check(`RSVP ${label.toLowerCase()} action persists its state`, result.ok() && persisted.body.some((item) => item.id === created.body.id && item.myRsvp === status));
      }

      const outsiderPage = await open(outsiderContext, "/meetings");
      await outsiderPage.getByRole("heading", { name: "No Meetings Scheduled" }).waitFor();
      const outsiderRows = await api("GET", "/meetings", { as: outsider, ws });
      const deniedCreate = await api("POST", "/meetings", { as: outsider, ws, body: {
        title: `Unauthorized meeting ${run}`, startTime: new Date(Date.now() + 86_400_000).toISOString(), endTime: new Date(Date.now() + 90_000_000).toISOString(),
      } });
      check("non-invitee cannot see private meetings, schedule UI, or create through API", outsiderRows.status === 200 && outsiderRows.body.every((item) => item.id !== created.body.id) && await outsiderPage.getByRole("heading", { name: meetingTitle, exact: true }).count() === 0 && await outsiderPage.getByRole("button", { name: "Schedule", exact: true }).count() === 0 && deniedCreate.status === 403);

      await page.getByRole("button", { name: `Actions for ${meetingTitle}` }).click();
      await page.getByRole("button", { name: "Edit", exact: true }).click();
      const editDialog = page.getByRole("dialog", { name: "Edit Meeting" });
      await editDialog.getByLabel("Meeting Title").fill(`Edited route meeting ${run}`);
      await editDialog.getByRole("button", { name: "Save Changes" }).press("Enter");
      const editedTitle = `Edited route meeting ${run}`;
      await page.getByRole("heading", { name: editedTitle, exact: true }).first().waitFor();
      const persistedEdit = await api("GET", "/meetings", { as: owner, ws });
      check("editing a meeting persists the changed title", persistedEdit.status === 200 && persistedEdit.body.some((item) => item.id === created.body.id && item.title === editedTitle));

      await page.getByRole("button", { name: `Actions for ${editedTitle}` }).click();
      await page.getByRole("button", { name: "Delete", exact: true }).click();
      const confirmation = page.getByRole("alertdialog", { name: "Delete meeting" });
      await confirmation.getByRole("button", { name: "Cancel" }).click();
      check("canceling deletion preserves the meeting", (await api("GET", "/meetings", { as: owner, ws })).body.some((item) => item.id === created.body.id));
      await page.getByRole("button", { name: `Actions for ${editedTitle}` }).click();
      await page.getByRole("button", { name: "Delete", exact: true }).click();
      const confirmed = page.getByRole("alertdialog", { name: "Delete meeting" });
      await confirmed.getByRole("button", { name: "Delete" }).click();
      await page.getByRole("heading", { name: editedTitle, exact: true }).first().waitFor({ state: "detached" });
      check("confirmed deletion removes meeting from the page and PostgreSQL", !(await api("GET", "/meetings", { as: owner, ws })).body.some((item) => item.id === created.body.id));

      await page.getByRole("button", { name: /View Calendar/ }).press("Enter");
      await page.waitForURL(`${config.appUrl}/calendar`);
      check("View Calendar opens the date-scoped calendar route", new URL(page.url()).pathname === "/calendar");
      await page.goBack({ waitUntil: "domcontentloaded" });
      await page.getByRole("heading", { name: "Meetings", exact: true }).waitFor();

      await page.getByRole("button", { name: "Schedule", exact: true }).click();
      let scheduleDialog = page.getByRole("dialog", { name: "Schedule Meeting" });
      await scheduleDialog.getByLabel("Meeting Title").fill(`Canceled route meeting ${run}`);
      await scheduleDialog.getByRole("button", { name: "Cancel", exact: true }).click();
      check("canceling the schedule form does not create a meeting", !(await api("GET", "/meetings", { as: owner, ws })).body.some((item) => item.title === `Canceled route meeting ${run}`));

      await page.getByRole("button", { name: "Schedule", exact: true }).click();
      scheduleDialog = page.getByRole("dialog", { name: "Schedule Meeting" });
      const formDate = new Date();
      formDate.setDate(formDate.getDate() + 1);
      formDate.setHours(10, 0, 0, 0);
      const dateValue = `${formDate.getFullYear()}-${String(formDate.getMonth() + 1).padStart(2, "0")}-${String(formDate.getDate()).padStart(2, "0")}`;
      const scheduledTitle = `Scheduled from meetings page ${run}`;
      await scheduleDialog.getByLabel("Meeting Title").fill(scheduledTitle);
      await scheduleDialog.getByLabel("Description").fill("Created from the Meetings route");
      await scheduleDialog.getByLabel("Date").fill(dateValue);
      await scheduleDialog.getByLabel("Start").fill("10:00");
      await scheduleDialog.getByLabel("End").fill("11:00");
      const inviteeChoice = scheduleDialog.getByRole("button").filter({ hasText: invitee.name }).first();
      await inviteeChoice.press("Enter");
      const scheduleResponse = page.waitForResponse((response) => new URL(response.url()).pathname === "/meetings" && response.request().method() === "POST");
      await scheduleDialog.getByRole("button", { name: "Schedule", exact: true }).press("Enter");
      const scheduledResponse = await scheduleResponse;
      const scheduledRows = await api("GET", "/meetings", { as: owner, ws });
      const scheduled = scheduledRows.body.find((item) => item.title === scheduledTitle);
      check("Meetings route schedule action persists the attendee and description", scheduledResponse.ok() && scheduledRows.status === 200 && scheduled?.description === "Created from the Meetings route" && scheduled.attendees.some((item) => item.userId === invitee.id));
      await page.getByRole("heading", { name: scheduledTitle, exact: true }).first().waitFor();

      await page.addScriptTag({ path: path.resolve("frontend/node_modules/axe-core/axe.min.js") });
      const violations = await page.evaluate(async () => {
        const main = document.querySelector("main");
        if (!main || !window.axe) return [{ id: "meetings-scan-root-missing", nodes: [] }];
        const result = await window.axe.run(main, { runOnly: { type: "tag", values: ["wcag2a", "wcag2aa", "wcag21a", "wcag21aa", "wcag22aa"] } });
        return result.violations.map((violation) => ({ id: violation.id, nodes: violation.nodes.map((node) => node.target) }));
      });
      check("Meetings page passes automated WCAG 2.2 A/AA scan", violations.length === 0, JSON.stringify(violations));
      const widths = [];
      for (const width of [320, 375, 390, 430, 768, 1024, 1280, 1440, 1920]) {
        await page.setViewportSize({ width, height: 900 });
        widths.push(await page.evaluate(() => ({ viewport: document.documentElement.clientWidth, page: document.documentElement.scrollWidth })));
      }
      check("Meetings page reflows without horizontal overflow at nine widths", widths.every(({ viewport, page: pageWidth }) => pageWidth <= viewport), JSON.stringify(widths));
      check("Meetings workflow has no uncaught browser errors", page.errors.length === 0, page.errors.join(" | "));
    } finally {
      await context.close();
      await attendeeContext.close();
      await outsiderContext.close();
    }
  });

  await scenario("workspace switch cannot display or restore previous workspace meetings", async () => {
    const owner = await register("meetingsswitchowner", { name: "Meetings Switch Owner" });
    const firstWorkspace = (await api("GET", "/workspaces", { as: owner })).body.find((workspace) => workspace.id === owner.workspaceId);
    const destination = await api("POST", "/workspaces", { as: owner, body: { name: `Meetings Destination ${run}` } });
    if (destination.status !== 201) throw new Error(`Could not create Meetings destination: ${describe(destination)}`);
    const now = Date.now();
    const oldTitle = `Old workspace meeting ${run}`;
    const newTitle = `New workspace meeting ${run}`;
    for (const [ws, title] of [[owner.workspaceId, oldTitle], [destination.body.id, newTitle]]) {
      const created = await api("POST", "/meetings", { as: owner, ws, body: {
        title, startTime: new Date(now + 3_600_000).toISOString(), endTime: new Date(now + 7_200_000).toISOString(),
      } });
      if (created.status !== 201) throw new Error(`Could not create scoped meeting ${title}: ${describe(created)}`);
    }
    const context = await profile(owner);
    let releaseOld;
    const releaseGate = new Promise((resolve) => { releaseOld = resolve; });
    let markStarted;
    const started = new Promise((resolve) => { markStarted = resolve; });
    let markSettled;
    const settled = new Promise((resolve) => { markSettled = resolve; });
    let oldResponseHeld = false;
    try {
      const page = await context.newPage();
      page.errors = [];
      page.on("pageerror", (error) => page.errors.push(error.message));
      await page.route((url) => url.origin === new URL(config.apiUrl).origin && url.pathname === "/meetings", async (route) => {
        if (oldResponseHeld || route.request().method() !== "GET" || route.request().headers()["x-workspace-id"] !== String(owner.workspaceId)) return route.continue();
        oldResponseHeld = true;
        markStarted();
        const response = await route.fetch();
        await releaseGate;
        try { await route.fulfill({ response }); } catch { /* Context switch may cancel the old request. */ }
        finally { markSettled(); }
      });
      await page.goto(`${config.appUrl}/meetings`, { waitUntil: "commit" });
      await started;
      await page.getByRole("button").filter({ hasText: firstWorkspace.name }).first().waitFor();
      check("unresolved initial request does not show another workspace's meeting", await page.getByRole("heading", { name: oldTitle, exact: true }).count() === 0);
      await page.getByRole("button").filter({ hasText: firstWorkspace.name }).first().click();
      await page.getByRole("button", { name: new RegExp(destination.body.name) }).click();
      await page.getByRole("heading", { name: newTitle, exact: true }).first().waitFor();
      check("workspace switch hides the prior meeting immediately", await page.getByRole("heading", { name: oldTitle, exact: true }).count() === 0);
      releaseOld();
      await settled;
      const visibleHeadings = await page.getByRole("heading").allTextContents();
      check("held response from previous workspace cannot restore its meeting", await page.getByRole("heading", { name: newTitle, exact: true }).first().isVisible() && await page.getByRole("heading", { name: oldTitle, exact: true }).count() === 0, JSON.stringify(visibleHeadings));
    } finally {
      releaseOld?.();
      await context.close();
    }
  });

  await scenario("live meeting can be joined and left from the Meetings page", async () => {
    const owner = await register("meetingsliveowner", { name: "Meetings Live Owner" });
    const start = new Date(Date.now() - 5 * 60_000);
    const end = new Date(Date.now() + 25 * 60_000);
    const live = await api("POST", "/meetings", { as: owner, ws: owner.workspaceId, body: {
      title: `Live route meeting ${run}`, startTime: start.toISOString(), endTime: end.toISOString(),
    } });
    if (live.status !== 201) throw new Error(`Could not create live meeting fixture: ${describe(live)}`);
    const context = await profile(owner);
    try {
      const page = await open(context, "/meetings");
      page.errors = [];
      page.on("pageerror", (error) => page.errors.push(error.message));
      const join = page.getByRole("button", { name: "Join Meeting", exact: true });
      await join.waitFor();
      await join.press("Enter");
      const leave = page.getByRole("button", { name: "Leave call" });
      await leave.waitFor();
      check("live meeting opens its authenticated call controls", await leave.isVisible());
      await leave.click();
      await leave.waitFor({ state: "detached" });
      check("leaving the call returns to the Meetings page without a browser exception", await page.getByRole("heading", { name: "Meetings", exact: true }).isVisible() && page.errors.length === 0, page.errors.join(" | "));
    } finally {
      await context.close();
    }
  });
}

async function meetingsJoinPage() {
  section("Browser: Meeting deep-link redirect, authorization and call admission");
  await scenario("authorized organizer reaches the call through the deep link", async () => {
    const owner = await register("meetinglinkowner", { name: "Meeting Link Owner" });
    const invitee = await register("meetinglinkinvitee", { name: "Meeting Link Invitee" });
    await join(owner, invitee);
    const now = Date.now();
    const meeting = await api("POST", "/meetings", { as: owner, ws: owner.workspaceId, body: {
      title: `Deep linked meeting ${run}`,
      startTime: new Date(now - 5 * 60_000).toISOString(),
      endTime: new Date(now + 25 * 60_000).toISOString(),
      attendeeIds: [invitee.id],
    } });
    if (meeting.status !== 201) throw new Error(`Could not create meeting link fixture: ${describe(meeting)}`);
    const context = await profile(owner);
    const inviteeContext = await profile({ ...invitee, workspaceId: owner.workspaceId });
    try {
      const page = await context.newPage();
      page.errors = [];
      page.on("pageerror", (error) => page.errors.push(error.message));
      await page.goto(`${config.appUrl}/meetings/join/${meeting.body.id}`, { waitUntil: "domcontentloaded" });
      await page.getByRole("button", { name: "Leave call" }).waitFor();
      await page.waitForURL((url) => url.pathname === "/meetings" && !url.search);
      check("valid authorized deep link redirects and opens the meeting call", new URL(page.url()).pathname === "/meetings" && !new URL(page.url()).search && await page.getByRole("button", { name: "Leave call" }).isVisible());
      await page.getByRole("button", { name: "Leave call" }).click();
      await page.getByRole("button", { name: "Leave call" }).waitFor({ state: "detached" });
      check("call can be left after direct deep-link admission", page.errors.length === 0, page.errors.join(" | "));

      const attendeePage = await open(inviteeContext, `/meetings/join/${meeting.body.id}`);
      const attendeeLeave = attendeePage.getByRole("button", { name: "Leave call" });
      await attendeeLeave.waitFor();
      check("invited attendee can enter the same meeting room through a deep link", await attendeeLeave.isVisible());
      await attendeeLeave.click();
      await attendeeLeave.waitFor({ state: "detached" });
    } finally {
      await context.close();
      await inviteeContext.close();
    }
  });

  await scenario("unauthorized, malformed and unavailable deep links fail closed", async () => {
    const owner = await register("meetinglinkownerdenial", { name: "Meeting Link Owner" });
    const outsider = await register("meetinglinkoutsider", { name: "Meeting Link Outsider" });
    await join(owner, outsider);
    const now = Date.now();
    const meeting = await api("POST", "/meetings", { as: owner, ws: owner.workspaceId, body: {
      title: `Private deep linked meeting ${run}`,
      startTime: new Date(now + 3_600_000).toISOString(),
      endTime: new Date(now + 7_200_000).toISOString(),
    } });
    if (meeting.status !== 201) throw new Error(`Could not create private meeting fixture: ${describe(meeting)}`);
    const context = await profile({ ...outsider, workspaceId: owner.workspaceId });
    try {
      const page = await open(context, `/meetings/join/${meeting.body.id}`);
      const deniedResponse = await page.waitForResponse((response) => new URL(response.url()).pathname === `/meetings/${meeting.body.id}` && response.request().method() === "GET");
      await page.waitForURL((url) => url.pathname === "/meetings" && !url.search);
      check("non-invitee deep link is denied by the meeting API and no call is opened", [403, 404].includes(deniedResponse.status()) && await page.getByRole("button", { name: "Leave call" }).count() === 0);

      await page.goto(`${config.appUrl}/meetings/join/not-a-number`, { waitUntil: "domcontentloaded" });
      await page.waitForURL((url) => url.pathname === "/meetings" && !url.search);
      check("malformed meeting ID leaves the connecting state and returns to meetings", await page.getByRole("heading", { name: "Meetings", exact: true }).isVisible());

      await page.route((url) => url.origin === new URL(config.apiUrl).origin && url.pathname === `/meetings/${meeting.body.id}`, (route) =>
        route.fulfill({ status: 503, contentType: "application/json", body: JSON.stringify({ message: "Meeting service unavailable" }) }));
      await page.goto(`${config.appUrl}/meetings/join/${meeting.body.id}`, { waitUntil: "domcontentloaded" });
      await page.waitForURL((url) => url.pathname === "/meetings" && !url.search);
      check("meeting service outage returns to the page with a visible error and no call", await page.getByText("Meeting service unavailable", { exact: true }).isVisible() && await page.getByRole("button", { name: "Leave call" }).count() === 0);
      check("failed deep-link journeys have no uncaught browser errors", page.errors.length === 0, page.errors.join(" | "));
    } finally {
      await context.close();
    }
  });
}

async function sprintsPage() {
  section("Browser: sprint planning, backlog, lifecycle and permissions");
  const owner = await register("sprintspageowner", { name: "Sprints Owner" });
  const member = await register("sprintspagemember", { name: "Sprints Member" });
  await join(owner, member);
  const ws = owner.workspaceId;
  const planned = await api("POST", "/sprints", { as: owner, ws, body: { name: `Planned ${run}`, goal: "Build the next release" } });
  const rollover = await api("POST", "/sprints", { as: owner, ws, body: { name: `Rollover ${run}` } });
  if ([planned, rollover].some((result) => result.status !== 201)) throw new Error(`Could not create sprint fixtures: ${describe(planned)} ${describe(rollover)}`);
  const doneTask = await api("POST", "/tasks", { as: owner, ws, body: { title: `Done sprint task ${run}`, status: "done", sprintId: planned.body.id, storyPoints: 3 } });
  const openTask = await api("POST", "/tasks", { as: owner, ws, body: { title: `Open sprint task ${run}`, status: "todo", sprintId: planned.body.id, storyPoints: 5 } });
  const ownerBacklog = await api("POST", "/tasks", { as: owner, ws, body: { title: `Owner backlog task ${run}`, storyPoints: 1 } });
  const memberBacklog = await api("POST", "/tasks", { as: owner, ws, body: { title: `Assigned backlog task ${run}`, assigneeId: member.id, storyPoints: 2 } });
  if ([doneTask, openTask, ownerBacklog, memberBacklog].some((result) => result.status !== 201)) {
    throw new Error(`Could not create sprint task fixtures: ${[doneTask, openTask, ownerBacklog, memberBacklog].map(describe).join("; ")}`);
  }

  const scan = async (page, label) => {
    if (!(await page.evaluate(() => Boolean(window.axe)))) await page.addScriptTag({ path: path.resolve("frontend/node_modules/axe-core/axe.min.js") });
    const violations = await page.evaluate(async () => {
      const root = document.querySelector("[data-sprints-page]");
      if (!root || !window.axe) return [{ id: "scan-root-missing", impact: "critical", targets: [] }];
      const results = await window.axe.run(root, { runOnly: { type: "tag", values: ["wcag2a", "wcag2aa", "wcag21a", "wcag21aa", "wcag22aa"] } });
      return results.violations.map((issue) => ({ id: issue.id, impact: issue.impact, nodes: issue.nodes.map((node) => ({ target: node.target, html: node.html, summary: node.failureSummary })) }));
    });
    if (violations.length) console.log(`${label} Sprints accessibility violations: ${JSON.stringify(violations)}`);
    check(`${label} Sprints has no automated WCAG 2.2 A/AA violations`, violations.length === 0, JSON.stringify(violations));
  };

  await scenario("sprint lifecycle persists and rolls unfinished work forward", async () => {
    const context = await profile(owner);
    try {
      const page = await open(context, "/sprints");
      page.errors = [];
      page.on("pageerror", (error) => page.errors.push(error.message));
      const board = page.getByRole("group", { name: "Sprint views" });
      const sprintSelector = page.getByRole("combobox", { name: "Sprint" });
      await sprintSelector.selectOption(String(planned.body.id));
      const backlogTab = board.getByRole("button", { name: "Backlog" });
      await backlogTab.waitFor();
      await page.getByRole("button", { name: `Open task: Open sprint task ${run}` }).waitFor();
      const plannedApi = await api("GET", `/sprints/${planned.body.id}`, { as: owner, ws });
      check("sprint board shows the selected sprint and its authorized cards", plannedApi.status === 200 && await sprintSelector.inputValue() === String(planned.body.id) && await page.getByRole("button", { name: `Open task: Done sprint task ${run}` }).isVisible());
      await scan(page, "Sprint Board");

      const remoteContext = await profile(owner);
      try {
        const remotePage = await open(remoteContext, "/sprints");
        await remotePage.getByRole("combobox", { name: "Sprint" }).selectOption(String(planned.body.id));
        await remotePage.getByRole("button", { name: `Open task: Open sprint task ${run}` }).waitFor();
        const remoteUpdate = await api("PATCH", `/tasks/${openTask.body.id}`, { as: owner, ws, body: { status: "in_progress" } });
        await page.getByRole("region", { name: "In Progress tasks" }).getByRole("button", { name: `Open task: Open sprint task ${run}` }).waitFor();
        await remotePage.getByRole("region", { name: "In Progress tasks" }).getByRole("button", { name: `Open task: Open sprint task ${run}` }).waitFor();
        check("a task status update from another session moves once to the matching sprint column", remoteUpdate.status === 200 && await page.getByRole("region", { name: "To Do tasks" }).getByRole("button", { name: `Open task: Open sprint task ${run}` }).count() === 0 && (await api("GET", `/tasks/${openTask.body.id}`, { as: owner, ws })).body.status === "in_progress");
      } finally {
        await remoteContext.close();
      }

      await backlogTab.press("Enter");
      await page.getByRole("heading", { name: `Planned ${run}` }).waitFor();
      const plannedRegion = page.getByRole("region", { name: `Sprint Planned ${run}` });
      check("Backlog view shows planned sprint task totals and workspace backlog", await plannedRegion.getByText("2 issues · 8 points", { exact: false }).isVisible() && await page.getByRole("button", { name: `Open task: Owner backlog task ${run}` }).isVisible());
      await scan(page, "Backlog");

      const taskModal = async (title) => {
        await page.getByRole("button", { name: `Open task: ${title}` }).press("Enter");
        const dialog = page.getByRole("dialog");
        await dialog.waitFor();
        await page.keyboard.press("Escape");
        await dialog.waitFor({ state: "hidden" });
      };
      await taskModal(`Owner backlog task ${run}`);
      check("backlog task opens and closes by keyboard", await page.getByRole("button", { name: `Open task: Owner backlog task ${run}` }).isVisible());

      const backlogMove = page.getByLabel(`Move Owner backlog task ${run} to sprint`);
      await backlogMove.selectOption(String(planned.body.id));
      await page.waitForResponse((response) => new URL(response.url()).pathname === `/sprints/${planned.body.id}/tasks` && response.status() === 201);
      const movedIntoSprint = await api("GET", `/tasks/${ownerBacklog.body.id}`, { as: owner, ws });
      check("moving a backlog task into a sprint persists its sprint relationship", movedIntoSprint.status === 200 && movedIntoSprint.body.sprintId === planned.body.id);
      const moveBackResponse = page.waitForResponse((response) => new URL(response.url()).pathname === "/sprints/backlog/tasks");
      await page.getByRole("button", { name: `Move ${ownerBacklog.body.title} to backlog` }).click();
      const movedBackResult = await moveBackResponse;
      const movedBackToBacklog = await api("GET", "/sprints/backlog", { as: owner, ws });
      check("moving a sprint task back to backlog clears its sprint relationship", movedBackResult.status() === 201 && Array.isArray(movedBackToBacklog.body) && movedBackToBacklog.body.some((task) => task.id === ownerBacklog.body.id), `${movedBackResult.status()}: ${JSON.stringify(movedBackToBacklog.body)}`);
      const moveIntoResponse = page.waitForResponse((response) => new URL(response.url()).pathname === `/sprints/${planned.body.id}/tasks`);
      await page.getByLabel(`Move ${ownerBacklog.body.title} to sprint`).selectOption(String(planned.body.id));
      const movedIntoResult = await moveIntoResponse;
      check("backlog reassignment remains authorized after returning a task", movedIntoResult.status() === 201, `${movedIntoResult.status()}: ${await movedIntoResult.text()}`);

      const addToSprint = plannedRegion.getByRole("button", { name: `Create issue in Planned ${run}` });
      await addToSprint.click();
      const sprintQuickTitle = page.getByRole("textbox", { name: `New issue in Planned ${run}` });
      await sprintQuickTitle.fill(`Quick sprint issue ${run}`);
      await sprintQuickTitle.press("Enter");
      await page.getByRole("button", { name: `Open task: Quick sprint issue ${run}` }).waitFor();
      const sprintQuickTask = await api("GET", `/tasks?sprintId=${planned.body.id}`, { as: owner, ws });
      check("keyboard quick-add persists a task in the selected sprint", Array.isArray(sprintQuickTask.body) && sprintQuickTask.body.some((task) => task.title === `Quick sprint issue ${run}`));

      const createButton = page.getByRole("button", { name: "Create Sprint", exact: true });
      await createButton.press("Enter");
      const createDialog = page.getByRole("dialog", { name: "Create New Sprint" });
      await createDialog.waitFor();
      await scan(page, "Create Sprint dialog");
      await page.keyboard.press("Escape");
      check("Create Sprint Escape restores focus to its opener", await createDialog.count() === 0 && await createButton.evaluate((element) => document.activeElement === element));
      await createButton.click();
      const createForm = page.getByRole("dialog", { name: "Create New Sprint" });
      await createForm.getByLabel("Sprint Name").fill(`Created in UI ${run}`);
      await createForm.getByLabel("Sprint Goal").fill("Verify sprint creation");
      let createPostCount = 0;
      let releaseCreateRequest;
      let interceptedCreateRequest;
      const createRequestGate = new Promise((resolve) => { releaseCreateRequest = resolve; });
      const createRequestStarted = new Promise((resolve) => { interceptedCreateRequest = resolve; });
      await page.route((url) => url.pathname === "/sprints" && url.origin === config.apiUrl, async (route) => {
        if (route.request().method() === "POST") {
          createPostCount += 1;
          interceptedCreateRequest();
          await createRequestGate;
        }
        await route.continue();
      });
      const createResponsePromise = page.waitForResponse((response) => new URL(response.url()).pathname === "/sprints" && response.request().method() === "POST" && response.status() === 201);
      await createForm.getByRole("button", { name: "Create Sprint", exact: true }).click();
      await createRequestStarted;
      await createForm.evaluate((form) => {
        if (!(form instanceof HTMLFormElement)) throw new Error("Create Sprint dialog form was not found");
        form.requestSubmit();
        form.requestSubmit();
      });
      check("duplicate sprint submission is locked while the first request is pending", createPostCount === 1 && await createForm.getByRole("button", { name: "Creating…" }).isDisabled());
      releaseCreateRequest();
      await createResponsePromise;
      await page.unrouteAll({ behavior: "wait" });
      await page.getByRole("combobox", { name: "Sprint" }).locator("option").filter({ hasText: `Created in UI ${run}` }).waitFor({ state: "attached" });
      const createdSprint = (await api("GET", "/sprints", { as: owner, ws })).body.find((sprint) => sprint.name === `Created in UI ${run}`);
      check("creating a sprint persists its trimmed name and goal", createdSprint?.goal === "Verify sprint creation" && createdSprint.status === "planned");

      await createButton.click();
      const retryForm = page.getByRole("dialog", { name: "Create New Sprint" });
      await retryForm.getByLabel("Sprint Name").fill(`Retry sprint ${run}`);
      await retryForm.getByLabel("Sprint Goal").fill("Keep the draft after a service error");
      await page.route((url) => url.pathname === "/sprints" && url.origin === config.apiUrl, (route) =>
        route.fulfill({ status: 503, headers: { "Access-Control-Allow-Origin": config.appUrl }, json: { message: "Sprint provider temporarily unavailable" } }),
      { times: 1 });
      await retryForm.getByRole("button", { name: "Create Sprint", exact: true }).click();
      await page.getByText("Sprint provider temporarily unavailable", { exact: true }).waitFor();
      check("failed sprint creation preserves the draft and allows retry", await retryForm.getByLabel("Sprint Name").inputValue() === `Retry sprint ${run}` && await retryForm.getByRole("button", { name: "Create Sprint", exact: true }).isEnabled());
      const retryCreateResponse = page.waitForResponse((response) => new URL(response.url()).pathname === "/sprints" && response.request().method() === "POST" && response.status() === 201);
      await retryForm.getByRole("button", { name: "Create Sprint", exact: true }).click();
      await retryCreateResponse;
      const retriedSprints = (await api("GET", "/sprints", { as: owner, ws })).body.filter((sprint) => sprint.name === `Retry sprint ${run}`);
      check("retry creates the retained sprint exactly once", retriedSprints.length === 1 && retriedSprints[0].goal === "Keep the draft after a service error");

      await page.getByRole("button", { name: "Create issue in Backlog" }).click();
      const quickTitle = page.getByRole("textbox", { name: "New backlog issue" });
      await quickTitle.fill(`Quick backlog issue ${run}`);
      await quickTitle.press("Enter");
      await page.getByRole("button", { name: `Open task: Quick backlog issue ${run}` }).waitFor();
      const quickIssue = (await api("GET", "/sprints/backlog", { as: owner, ws })).body.find((task) => task.title === `Quick backlog issue ${run}`);
      check("keyboard quick-add persists a task in the backlog", quickIssue && !quickIssue.sprintId);

      const start = plannedRegion.getByRole("button", { name: "Start Sprint", exact: true });
      await start.click();
      const startDialog = page.getByRole("dialog", { name: `Start Sprint: Planned ${run}` });
      await startDialog.waitFor();
      await scan(page, "Start Sprint dialog");
      await startDialog.getByRole("button", { name: "Cancel" }).click();
      check("canceling Start Sprint leaves the planned sprint unchanged", (await api("GET", `/sprints/${planned.body.id}`, { as: owner, ws })).body.status === "planned");
      await start.click();
      await startDialog.waitFor();
      const startDate = startDialog.getByLabel("Start Date");
      const endDate = startDialog.getByLabel("End Date");
      const today = new Date().toISOString().slice(0, 10);
      await startDate.fill("2026-12-20");
      await endDate.fill("2026-12-10");
      const invalidStartRequest = page.waitForResponse((response) => new URL(response.url()).pathname === `/sprints/${planned.body.id}/start` && response.request().method() === "POST");
      await startDialog.getByRole("button", { name: "Start Sprint", exact: true }).click();
      await invalidStartRequest;
      await page.getByRole("alert").filter({ hasText: /end date must be on or after/i }).waitFor();
      const stillPlanned = await api("GET", `/sprints/${planned.body.id}`, { as: owner, ws });
      check("reversed sprint dates are rejected without changing persisted status", stillPlanned.status === 200 && stillPlanned.body.status === "planned");
      await startDate.fill(today);
      const future = new Date(Date.now() + 7 * 86400000).toISOString().slice(0, 10);
      await endDate.fill(future);
      const startRequest = page.waitForResponse((response) => new URL(response.url()).pathname === `/sprints/${planned.body.id}/start` && response.request().method() === "POST");
      await startDialog.getByRole("button", { name: "Start Sprint", exact: true }).click();
      const startResponse = await startRequest;
      const started = await api("GET", `/sprints/${planned.body.id}`, { as: owner, ws });
      check("valid dates start the sprint and persist its calendar dates", startResponse.status() === 200 && started.status === 200 && started.body.status === "active" && String(started.body.startDate).slice(0, 10) === today && String(started.body.endDate).slice(0, 10) === future, JSON.stringify({ response: startResponse.status(), sprint: started.body, today, future }));

      const complete = page.getByRole("button", { name: "Complete Sprint", exact: true });
      await complete.waitFor();
      await complete.click();
      const completeDialog = page.getByRole("dialog", { name: `Complete Sprint: Planned ${run}` });
      await completeDialog.waitFor();
      await scan(page, "Complete Sprint dialog");
      const completionSummary = await completeDialog.locator("p").innerText();
      check("completion dialog reports persisted open and completed task counts", /1 completed/.test(completionSummary) && /3 open/.test(completionSummary), completionSummary);
      await completeDialog.getByRole("button", { name: "Cancel" }).click();
      check("canceling Complete Sprint keeps the active sprint and its work", (await api("GET", `/sprints/${planned.body.id}`, { as: owner, ws })).body.status === "active");
      await complete.click();
      await completeDialog.waitFor();
      await completeDialog.getByLabel("Move open issues to:").selectOption(String(rollover.body.id));
      const completeRequest = page.waitForResponse((response) => new URL(response.url()).pathname === `/sprints/${planned.body.id}/complete` && response.request().method() === "POST");
      await completeDialog.getByRole("button", { name: "Complete Sprint", exact: true }).click();
      const completeResponse = await completeRequest;
      const completed = await api("GET", `/sprints/${planned.body.id}`, { as: owner, ws });
      const openAfter = await api("GET", `/tasks/${ownerBacklog.body.id}`, { as: owner, ws });
      const quickOpenAfter = await api("GET", `/tasks/${openTask.body.id}`, { as: owner, ws });
      const doneAfter = await api("GET", `/tasks/${doneTask.body.id}`, { as: owner, ws });
      const createdOpenAfter = await api("GET", "/tasks?sprintId=" + planned.body.id, { as: owner, ws });
      check("completion marks the sprint complete, rolls open work forward, and keeps completed work", completeResponse.status() === 200 && completed.status === 200 && completed.body.status === "completed" && openAfter.body.sprintId === rollover.body.id && quickOpenAfter.body.sprintId === rollover.body.id && doneAfter.body.sprintId === planned.body.id && Array.isArray(createdOpenAfter.body) && !createdOpenAfter.body.some((task) => task.title === `Quick sprint issue ${run}`), JSON.stringify({ response: completeResponse.status(), completed: completed.body, movedOpen: openAfter.body?.sprintId, movedQuick: quickOpenAfter.body?.sprintId, retainedDone: doneAfter.body?.sprintId, remaining: createdOpenAfter.body }));
      check("sprint lifecycle completes without uncaught browser errors", page.errors.length === 0, page.errors.join(" | "));

      const viewportResults = [];
      for (const width of [320, 375, 390, 430, 768, 1024, 1280, 1440, 1920]) {
        await page.setViewportSize({ width, height: 900 });
        viewportResults.push({ width, clipped: await cutOffElements(page) });
      }
      check("sprint controls fit supported responsive widths", viewportResults.every(({ clipped }) => clipped.length === 0), JSON.stringify(viewportResults.filter(({ clipped }) => clipped.length)));
    } finally {
      await context.close();
    }
  });

  await scenario("sprint permissions scope management and backlog visibility", async () => {
    const restrictedContext = await profile({ ...member, workspaceId: ws });
    try {
      const page = await open(restrictedContext, "/sprints");
      await page.getByRole("group", { name: "Sprint views" }).waitFor();
      await page.getByRole("button", { name: "Backlog" }).click();
      await page.getByRole("button", { name: `Open task: Assigned backlog task ${run}` }).waitFor();
      check("restricted member sees assigned backlog work but not another user's backlog", await page.getByRole("button", { name: `Open task: Owner backlog task ${run}` }).count() === 0 && await page.getByRole("button", { name: `Create Sprint`, exact: true }).count() === 0);
      const deniedCreate = await api("POST", "/sprints", { as: member, ws, body: { name: "Unauthorized sprint" } });
      const deniedAssign = await api("POST", `/sprints/${planned.body.id}/tasks`, { as: member, ws, body: { taskIds: [memberBacklog.body.id] } });
      const deniedBacklogAssign = await api("POST", "/sprints/backlog/tasks", { as: member, ws, body: { taskIds: [memberBacklog.body.id] } });
      check("server denies sprint creation and both assignment paths without sprints:manage", [401, 403].includes(deniedCreate.status) && [401, 403].includes(deniedAssign.status) && [401, 403].includes(deniedBacklogAssign.status), `${deniedCreate.status}/${deniedAssign.status}/${deniedBacklogAssign.status}`);
      await scan(page, "Restricted Backlog");
    } finally {
      await restrictedContext.close();
    }
  });

  await scenario("sprint loading error can be retried", async () => {
    const context = await profile(owner);
    try {
      const page = await context.newPage();
      await page.route((url) => url.pathname === "/sprints" && url.origin === config.apiUrl, (route) =>
        route.fulfill({ status: 503, headers: { "Access-Control-Allow-Origin": config.appUrl }, json: { message: "Sprint service temporarily unavailable" } }), { times: 1 });
      await page.goto(`${config.appUrl}/sprints`);
      await page.getByRole("alert").filter({ hasText: "Sprint service temporarily unavailable" }).waitFor();
      await page.getByRole("button", { name: "Try again" }).click();
      await page.getByRole("combobox", { name: "Sprint" }).selectOption(String(planned.body.id));
      await page.getByRole("button", { name: `Open task: Done sprint task ${run}` }).waitFor();
      check("sprint reload retry replaces the error with persisted task data", true);
    } finally {
      await context.close();
    }
  });
}

async function calendarPage() {
  section("Browser: full calendar controls, meetings and task deadlines");
  const owner = await register("calendarpageowner", { name: "Calendar Page Owner" });
  const member = await register("calendarpagemember", { name: "Calendar Page Member" });
  const outsider = await register("calendarpageoutsider", { name: "Calendar Page Outsider" });
  await join(owner, member);
  await join(owner, outsider);
  const ws = owner.workspaceId;
  const now = new Date();
  const localDate = (date) => `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, "0")}-${String(date.getDate()).padStart(2, "0")}`;
  const eventDate = new Date(now.getFullYear(), now.getMonth(), 12, 10, 0, 0);
  const nextMonthDate = new Date(now.getFullYear(), now.getMonth() + 1, 12, 10, 0, 0);
  const eventStart = new Date(eventDate);
  const eventEnd = new Date(eventDate);
  eventEnd.setMinutes(eventEnd.getMinutes() + 45);
  const meetingTitle = `Calendar page fixture ${run}`;
  const meeting = await api("POST", "/meetings", { as: owner, ws, body: {
    title: meetingTitle,
    description: "Calendar page acceptance fixture",
    startTime: eventStart.toISOString(),
    endTime: eventEnd.toISOString(),
    attendeeIds: [member.id],
  } });
  const taskTitle = `Calendar deadline fixture ${run}`;
  const task = await api("POST", "/tasks", { as: owner, ws, body: {
    title: taskTitle,
    dueDate: `${localDate(eventDate)}T00:00:00.000Z`,
    status: "todo",
    assigneeId: owner.id,
  } });
  if (meeting.status !== 201 || task.status !== 201) throw new Error(`Could not create calendar fixtures: ${describe(meeting)} ${describe(task)}`);

  const scan = async (page, label) => {
    if (!(await page.evaluate(() => Boolean(window.axe)))) await page.addScriptTag({ path: path.resolve("frontend/node_modules/axe-core/axe.min.js") });
    const violations = await page.evaluate(async () => {
      const root = document.querySelector("[data-calendar-page]");
      if (!root || !window.axe) return [{ id: "scan-root-missing", impact: "critical", nodes: [] }];
      const results = await window.axe.run(root, { runOnly: { type: "tag", values: ["wcag2a", "wcag2aa", "wcag21a", "wcag21aa", "wcag22aa"] } });
      return results.violations.map((issue) => ({ id: issue.id, impact: issue.impact, nodes: issue.nodes.map((node) => ({ target: node.target, html: node.html, summary: node.failureSummary })) }));
    });
    if (violations.length) console.log(`${label} Calendar accessibility violations: ${JSON.stringify(violations)}`);
    check(`${label} Calendar has no automated WCAG 2.2 A/AA violations`, violations.length === 0, JSON.stringify(violations));
  };

  await scenario("calendar date views and persisted meeting workflow", async () => {
    const context = await profile(owner);
    try {
      const page = await context.newPage();
      page.errors = [];
      page.on("pageerror", (error) => page.errors.push(error.message));
      await page.route((url) => url.origin === config.apiUrl && url.pathname === "/tasks" && url.searchParams.has("dueFrom"), (route) =>
        route.fulfill({ status: 503, headers: { "Access-Control-Allow-Origin": config.appUrl }, json: { message: "Task deadline feed temporarily unavailable" } }), { times: 1 });
      await page.goto(`${config.appUrl}/calendar`);
      await page.getByRole("alert").filter({ hasText: "Task deadline feed temporarily unavailable" }).waitFor();
      await page.getByRole("button", { name: "Try again" }).click();
      await page.getByText(taskTitle, { exact: true }).waitFor();
      const eventButton = page.getByRole("button", { name: new RegExp(meetingTitle) });
      await eventButton.waitFor();
      check("the selected month shows authorized meetings and date-only task deadlines after retry", await page.getByText(taskTitle, { exact: true }).isVisible() && await eventButton.isVisible());
      check("task deadline summaries are presented as noninteractive events", await page.getByRole("button", { name: taskTitle }).count() === 0);
      await scan(page, "Calendar grid");

      const daySchedule = page.getByRole("button", { name: `Schedule a meeting on ${eventDate.toLocaleDateString()}` });
      await daySchedule.click();
      const dayForm = page.getByRole("dialog", { name: "Schedule Meeting" });
      await dayForm.waitFor();
      check("the day-specific schedule action prefills its selected date", await page.getByLabel("Date", { exact: true }).inputValue() === localDate(eventDate));
      await dayForm.getByRole("button", { name: "Close" }).click();
      check("closing the day-specific form restores focus to its day action", await daySchedule.evaluate((element) => document.activeElement === element));

      const search = page.getByRole("textbox", { name: "Search events" });
      await search.fill("Calendar page fixture");
      check("event search filters the visible month by title", await eventButton.isVisible() && await page.getByText(taskTitle, { exact: true }).count() === 0);
      await search.fill("");
      const meetingFilter = page.locator("label").filter({ hasText: "Meetings" }).first();
      await meetingFilter.click();
      check("meeting filter hides meetings without hiding deadline events", await eventButton.count() === 0 && await page.getByText(taskTitle, { exact: true }).isVisible());
      await meetingFilter.click();

      await page.getByRole("button", { name: "Next month" }).last().click();
      await page.getByText(`Calendar next month ${run}`, { exact: true }).waitFor({ state: "detached", timeout: 1000 }).catch(() => undefined);
      check("next-month navigation excludes the prior month's meeting", await page.getByRole("heading", { name: new Date(now.getFullYear(), now.getMonth() + 1, 1).toLocaleString(undefined, { month: "long", year: "numeric" }) }).isVisible() && await page.getByRole("button", { name: new RegExp(meetingTitle) }).count() === 0);
      await page.getByRole("button", { name: "Previous month" }).last().click();
      await page.getByRole("button", { name: new RegExp(meetingTitle) }).waitFor();
      await page.getByRole("button", { name: "Today", exact: true }).click();
      check("Today returns the calendar to the viewer's current month", await page.getByRole("heading", { name: now.toLocaleString(undefined, { month: "long", year: "numeric" }) }).isVisible());

      const attendee = await page.getByRole("button", { name: new RegExp(`Calendar Page Member.*${member.email}`) }).count();
      check("calendar meeting fixture is visible only to the organizer and invited member", attendee === 0 && (await api("GET", "/meetings", { as: member, ws })).body.some((item) => item.id === meeting.body.id));
      await eventButton.press("Enter");
      const details = page.getByRole("dialog", { name: meetingTitle });
      await details.waitFor();
      await scan(page, "Meeting details dialog");
      check("meeting details place focus on the close control", await details.getByRole("button", { name: "Close meeting details" }).evaluate((element) => document.activeElement === element));
      await details.getByRole("button", { name: "Close meeting details" }).press("Shift+Tab");
      check("meeting details contain reverse keyboard focus", await details.getByRole("link", { name: "Join" }).evaluate((element) => document.activeElement === element));
      await details.getByRole("link", { name: "Join" }).press("Tab");
      await page.keyboard.press("Escape");
      await details.waitFor({ state: "hidden" });
      check("meeting details close with Escape and restore focus to the event", await eventButton.evaluate((element) => document.activeElement === element));

      await page.getByRole("button", { name: "Schedule Meeting" }).click();
      const formDialog = page.getByRole("dialog", { name: "Schedule Meeting" });
      await formDialog.waitFor();
      await scan(page, "Meeting form dialog");
      check("meeting form places focus inside the modal", await formDialog.getByRole("button", { name: "Close" }).evaluate((element) => document.activeElement === element));
      await formDialog.getByRole("button", { name: "Close" }).press("Shift+Tab");
      check("meeting form contains reverse keyboard focus", await page.getByRole("button", { name: "Schedule", exact: true }).evaluate((element) => document.activeElement === element));
      await page.keyboard.press("Escape");
      await formDialog.waitFor({ state: "hidden" });
      const scheduleTrigger = page.getByRole("button", { name: "Schedule Meeting" });
      check("Escape closes the meeting form and restores its opener focus", await scheduleTrigger.evaluate((element) => document.activeElement === element));
      await scheduleTrigger.click();
      await formDialog.waitFor();
      check("the global Schedule Meeting action starts with today's date", await page.getByLabel("Date", { exact: true }).inputValue() === localDate(new Date()));
      await page.getByLabel("Meeting Title").fill(`Created calendar meeting ${run}`);
      await page.getByLabel("Description").fill("Created in the calendar page");
      await page.getByLabel("Date", { exact: true }).fill(localDate(nextMonthDate));
      await page.getByLabel("Start", { exact: true }).fill("10:00");
      await page.getByLabel("End", { exact: true }).fill("10:45");
      const invitedMember = page.getByRole("button", { name: new RegExp(`Calendar Page Member.*${member.email}`) });
      await invitedMember.waitFor();
      await invitedMember.click();
      check("meeting attendee selection is keyboard-accessible and exposes its selected state", await invitedMember.getAttribute("aria-pressed") === "true");

      let rejectFirstCreate = true;
      let createRequests = 0;
      let releaseSuccessfulCreate;
      let resolveSuccessfulCreateStarted;
      const successfulCreateStarted = new Promise((resolve) => { resolveSuccessfulCreateStarted = resolve; });
      await page.route((url) => url.origin === config.apiUrl && url.pathname === "/meetings", async (route) => {
        if (route.request().method() !== "POST") return route.continue();
        createRequests += 1;
        if (rejectFirstCreate) {
          rejectFirstCreate = false;
          await route.fulfill({ status: 503, headers: { "Access-Control-Allow-Origin": config.appUrl }, json: { message: "Meeting provider temporarily unavailable" } });
          return;
        }
        resolveSuccessfulCreateStarted();
        await new Promise((resolve) => { releaseSuccessfulCreate = resolve; });
        await route.continue();
      });
      await page.getByLabel("End", { exact: true }).fill("09:00");
      await page.getByRole("button", { name: "Schedule", exact: true }).click();
      await formDialog.getByRole("alert").filter({ hasText: "must end after it starts" }).waitFor();
      check("invalid meeting time is rejected before an API mutation", createRequests === 0);
      await page.getByLabel("End", { exact: true }).fill("10:45");
      await page.getByRole("button", { name: "Schedule", exact: true }).click();
      await formDialog.getByRole("alert").filter({ hasText: "Meeting provider temporarily unavailable" }).waitFor();
      check("meeting creation failure is announced without discarding the form", await page.getByLabel("Meeting Title").inputValue() === `Created calendar meeting ${run}`);
      rejectFirstCreate = false;
      await page.getByRole("button", { name: "Schedule", exact: true }).click();
      await successfulCreateStarted;
      check("meeting form prevents duplicate submission while saving", await page.getByRole("button", { name: "Saving..." }).isDisabled() && createRequests === 2);
      await page.locator("form").evaluate((form) => { form.requestSubmit(); form.requestSubmit(); });
      await page.evaluate(() => new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve))));
      check("repeated native submits do not send duplicate create requests", createRequests === 2);
      releaseSuccessfulCreate?.();
      await formDialog.waitFor({ state: "hidden" });
      await page.getByRole("button", { name: "Next month" }).last().click();
      const createdMeetings = await api("GET", `/meetings?from=${encodeURIComponent(new Date(nextMonthDate.getFullYear(), nextMonthDate.getMonth(), 1).toISOString())}&to=${encodeURIComponent(new Date(nextMonthDate.getFullYear(), nextMonthDate.getMonth() + 1, 1).toISOString())}`, { as: owner, ws });
      const createdMeeting = Array.isArray(createdMeetings.body) ? createdMeetings.body.find((item) => item.title === `Created calendar meeting ${run}`) : null;
      check("meeting retry persists one meeting and the selected invitee", createRequests === 2 && createdMeeting?.attendees?.some((item) => item.userId === member.id) === true && createdMeeting.description === "Created in the calendar page");

      await page.getByRole("button", { name: new RegExp(`Created calendar meeting ${run}`) }).click();
      const createdDetails = page.getByRole("dialog", { name: `Created calendar meeting ${run}` });
      await createdDetails.getByRole("button", { name: "Edit" }).click();
      const editDialog = page.getByRole("dialog", { name: "Edit Meeting" });
      await editDialog.waitFor();
      await page.getByLabel("Meeting Title").fill(`Updated calendar meeting ${run}`);
      await page.getByRole("button", { name: "Save Changes" }).click();
      await page.getByRole("button", { name: new RegExp(`Updated calendar meeting ${run}`) }).waitFor();
      const updatedList = await api("GET", "/meetings", { as: owner, ws });
      check("editing a calendar event persists the updated title", Array.isArray(updatedList.body) && updatedList.body.some((item) => item.title === `Updated calendar meeting ${run}`));

      await page.getByRole("button", { name: new RegExp(`Updated calendar meeting ${run}`) }).click();
      await page.getByRole("dialog", { name: `Updated calendar meeting ${run}` }).getByRole("button", { name: "Delete" }).click();
      const confirmation = page.getByRole("alertdialog", { name: "Delete meeting" });
      await confirmation.getByRole("button", { name: "Cancel" }).click();
      check("canceling meeting deletion preserves the calendar event", await page.getByRole("button", { name: new RegExp(`Updated calendar meeting ${run}`) }).isVisible());
      await page.getByRole("dialog", { name: `Updated calendar meeting ${run}` }).getByRole("button", { name: "Delete" }).click();
      const confirmedDelete = page.getByRole("alertdialog", { name: "Delete meeting" });
      await confirmedDelete.getByRole("button", { name: "Delete", exact: true }).click();
      await page.getByRole("button", { name: new RegExp(`Updated calendar meeting ${run}`) }).waitFor({ state: "detached" });
      const afterDelete = await api("GET", "/meetings", { as: owner, ws });
      check("deleting a meeting removes it from both the calendar and persisted workspace list", Array.isArray(afterDelete.body) && !afterDelete.body.some((item) => item.title === `Updated calendar meeting ${run}`));

      const restrictedRole = await api("POST", `/workspaces/${ws}/roles`, { as: owner, ws, body: { name: `Calendar reader ${run}`, permissions: ["tasks:read_assigned"] } });
      if (restrictedRole.status !== 201) throw new Error(`Could not create calendar restricted role: ${describe(restrictedRole)}`);
      const roleUpdate = await api("PATCH", `/workspaces/${ws}/members/${outsider.id}`, { as: owner, ws, body: { roleId: restrictedRole.body.id } });
      if (roleUpdate.status !== 200) throw new Error(`Could not restrict calendar member: ${describe(roleUpdate)}`);
      const restrictedContext = await profile({ ...outsider, workspaceId: ws });
      try {
        const restrictedPage = await open(restrictedContext, "/calendar");
        await restrictedPage.getByRole("region", { name: /calendar events/i }).waitFor();
        check("a non-invitee cannot see the private meeting or schedule meetings", await restrictedPage.getByRole("button", { name: new RegExp(meetingTitle) }).count() === 0 && await restrictedPage.getByRole("button", { name: "Schedule Meeting" }).count() === 0 && (await api("GET", "/meetings", { as: outsider, ws })).body.every((item) => item.id !== meeting.body.id));
        check("restricted calendar task visibility follows assigned-task permissions", await restrictedPage.getByText(taskTitle, { exact: true }).count() === 0);
      } finally {
        await restrictedContext.close();
      }

      for (const width of [320, 375, 390, 430, 768, 1024, 1280, 1440, 1920]) {
        await page.setViewportSize({ width, height: 900 });
        const clipped = await cutOffElements(page);
        if (clipped.length) throw new Error(`${width}px calendar overflow: ${clipped.join("; ")}`);
      }
      check("calendar controls and event content remain reachable at nine responsive widths", true);
      check("calendar workflow completes without uncaught browser exceptions", page.errors.length === 0, page.errors.join(" | "));
    } finally {
      await context.close();
    }
  });
}

async function chatUnreadSidebar() {
  section("Browser: chat unread counts update before opening chat");
  const owner = await register("chatunreadowner", { name: "Chat Count Owner" });
  const sender = await register("chatunreadmember", { name: "Chat Count Sender" });
  await join(owner, sender);
  const channelResponse = await api("GET", "/chat/channels", { as: owner, ws: owner.workspaceId });
  const general = Array.isArray(channelResponse.body) ? channelResponse.body.find((channel) => channel.isGeneral) : null;
  if (!general) throw new Error(`Could not find workspace general channel: ${describe(channelResponse)}`);

  const socket = await connect(sender);
  const sendMessage = (text) => socket.emitWithAck("send_message", { channelId: general.id, text });
  try {
    const first = await sendMessage(`Unread before opening chat 1 ${run}`);
    const second = await sendMessage(`Unread before opening chat 2 ${run}`);
    if (!first?.id || !second?.id) throw new Error("Could not persist pre-open chat messages");
    const context = await profile(owner);
    try {
      const page = await open(context, "/reports");
      const chatLink = page.locator('a[href="/chat"]');
      const badge = chatLink.locator('[aria-label$="unread chat messages"]');
      await badge.filter({ hasText: "2" }).waitFor();
      const channelLink = page.locator(`a[href="/chat?channel=${encodeURIComponent(general.id)}"]`);
      await channelLink.locator('[aria-label="2 unread"]').waitFor();
      const third = await sendMessage(`Unread after loading sidebar ${run}`);
      await badge.filter({ hasText: "3" }).waitFor();
      await channelLink.locator('[aria-label="3 unread"]').waitFor();
      check("chat nav and channel badges show persisted unread counts without opening chat", Boolean(third?.id) && await badge.innerText() === "3" && await channelLink.locator('[aria-label="3 unread"]').isVisible());
      await page.goto(`${config.appUrl}/chat?channel=${encodeURIComponent(general.id)}`);
      await page.getByText(`Unread after loading sidebar ${run}`, { exact: true }).waitFor();
      await badge.waitFor({ state: "detached" });
      check("opening the channel clears its global unread badge after the read marker", await channelLink.locator('[aria-label$="unread"]').count() === 0);
      check("unread-count browser journey has no uncaught exceptions", page.errors.length === 0, page.errors.join(" | "));
    } finally {
      await context.close();
    }
  } finally {
    socket.disconnect();
  }
}

async function chatPage() {
  section("Browser: chat workspace isolation and channel recovery");
  await scenario("channel results remain scoped during workspace changes and recover after a failed read", async () => {
    const owner = await register("chatpageowner", { name: "Chat Page Owner" });
    const ownerWorkspace = (await api("GET", "/workspaces", { as: owner })).body.find((item) => item.id === owner.workspaceId);
    if (!ownerWorkspace) throw new Error("Could not load the starting workspace fixture");
    const destination = await api("POST", "/workspaces", { as: owner, body: { name: `Chat Destination ${run}` } });
    if (destination.status !== 201) throw new Error(`Could not create destination workspace: ${describe(destination)}`);
    const oldChannelName = `Private Old Channel ${run}`;
    const createdChannel = await api("POST", "/chat/channels", {
      as: owner,
      ws: owner.workspaceId,
      body: { name: oldChannelName },
    });
    if (createdChannel.status !== 201) throw new Error(`Could not create channel fixture: ${describe(createdChannel)}`);
    const destinationChannels = await api("GET", "/chat/channels", { as: owner, ws: destination.body.id });
    const destinationGeneral = destinationChannels.body.find((channel) => channel.isGeneral);
    if (!destinationGeneral) throw new Error("Destination general channel fixture was missing");

    const context = await profile(owner);
    let releaseOldResponse;
    try {
      const page = await open(context, "/chat");
      const oldChannel = page.getByRole("button", { name: oldChannelName, exact: true });
      await oldChannel.waitFor();
      await page.addScriptTag({ path: path.resolve("frontend/node_modules/axe-core/axe.min.js") });
      const accessibilityViolations = await page.evaluate(async () => {
        const main = document.querySelector("main");
        if (!main || !window.axe) return [{ id: "chat-scan-root-missing", nodes: [] }];
        const result = await window.axe.run(main, {
          runOnly: { type: "tag", values: ["wcag2a", "wcag2aa", "wcag21a", "wcag21aa", "wcag22aa"] },
        });
        return result.violations.map((violation) => ({
          id: violation.id,
          impact: violation.impact,
          nodes: violation.nodes.map((node) => ({ target: node.target, html: node.html, summary: node.failureSummary })),
        }));
      });
      if (accessibilityViolations.length > 0) console.log(`Chat accessibility details: ${JSON.stringify(accessibilityViolations)}`);
      check("chat main content has no automated WCAG 2.2 A/AA violations", accessibilityViolations.length === 0, JSON.stringify(accessibilityViolations));

      let markOldResponseStarted;
      let markOldResponseSettled;
      const oldResponseGate = new Promise((resolve) => { releaseOldResponse = resolve; });
      const oldResponseStarted = new Promise((resolve) => { markOldResponseStarted = resolve; });
      const oldResponseSettled = new Promise((resolve) => { markOldResponseSettled = resolve; });
      await page.route(`${config.apiUrl}/chat/channels`, async (route) => {
        if (route.request().method() !== "GET" || route.request().headers()["x-workspace-id"] !== String(owner.workspaceId)) {
          await route.continue();
          return;
        }
        const response = await route.fetch();
        markOldResponseStarted();
        await oldResponseGate;
        try { await route.fulfill({ response }); } catch { /* Workspace switch cancels the stale request. */ }
        finally { markOldResponseSettled(); }
      }, { times: 1 });
      await page.reload({ waitUntil: "domcontentloaded" });
      await oldResponseStarted;
      await page.getByRole("button").filter({ hasText: ownerWorkspace.name }).first().click();
      await page.getByRole("button", { name: new RegExp(destination.body.name) }).click();
      await page.getByRole("button", { name: "Common Group", exact: true }).waitFor();
      check("previous workspace channel is hidden as soon as the workspace changes", await oldChannel.count() === 0);
      releaseOldResponse();
      await oldResponseSettled;
      check("a late channel response cannot restore previous workspace channels", await oldChannel.count() === 0);

      await context.route(`${config.apiUrl}/chat/channels`, (route) =>
        route.request().method() === "GET" && route.request().headers()["x-workspace-id"] === String(destination.body.id)
          ? route.fulfill({ status: 503, contentType: "application/json", body: JSON.stringify({ message: "QA channel list unavailable" }) })
          : route.continue(), { times: 1 });
      await page.evaluate(() => window.dispatchEvent(new Event("refresh-chat-channels")));
      const channelError = page.getByRole("alert").filter({ hasText: "QA channel list unavailable" });
      await channelError.waitFor();
      check("channel-list failure is announced without showing another workspace's channels", await oldChannel.count() === 0 && await channelError.isVisible());
      await page.getByRole("button", { name: "Retry channel list" }).click();
      await channelError.waitFor({ state: "detached" });
      await page.getByRole("button", { name: "Common Group", exact: true }).waitFor();
      check("retry restores the destination channel list and clears its error", await channelError.count() === 0 && await oldChannel.count() === 0);

      await page.setViewportSize({ width: 320, height: 720 });
      check("chat remains reachable without page-level horizontal overflow at 320px", await page.evaluate(() => document.documentElement.scrollWidth <= document.documentElement.clientWidth));
      check("chat sidebar recovery journey has no uncaught browser errors", page.errors.length === 0, page.errors.join(" | "));
      releaseOldResponse();
    } finally {
      releaseOldResponse?.();
      await context.close();
    }
  });

  await scenario("chat list and conversation reflow without clipped primary controls", async () => {
    const owner = await register("chatresponsive", { name: "Responsive Chat Member" });
    const context = await profile(owner, { viewport: PHONE });
    try {
      const page = await open(context, "/chat");
      const channelLink = page.getByRole("button", { name: "Common Group", exact: true }).first();
      await channelLink.waitFor();
      for (const width of [320, 375, 390, 430, 768, 1024, 1280, 1440, 1920]) {
        await page.setViewportSize({ width, height: 900 });
        const layout = await page.evaluate(() => ({
          viewport: document.documentElement.clientWidth,
          document: document.documentElement.scrollWidth,
        }));
        const bounds = await channelLink.boundingBox();
        check(`conversation list fits ${width}px without clipping`, layout.document <= layout.viewport && Boolean(bounds) && bounds.x >= 0 && bounds.x + bounds.width <= width);
      }

      await page.setViewportSize({ width: PHONE.width, height: PHONE.height });
      await channelLink.click();
      const composer = page.getByRole("textbox", { name: "Message", exact: true });
      await composer.waitFor();
      for (const width of [320, 375, 390, 430, 768, 1024, 1280, 1440, 1920]) {
        await page.setViewportSize({ width, height: 900 });
        const layout = await page.evaluate(() => ({
          viewport: document.documentElement.clientWidth,
          document: document.documentElement.scrollWidth,
        }));
        const sendBounds = await page.getByRole("button", { name: "Send message" }).boundingBox();
        check(`conversation composer and send control fit ${width}px`, layout.document <= layout.viewport && Boolean(sendBounds) && sendBounds.x >= 0 && sendBounds.x + sendBounds.width <= width && await composer.isVisible());
      }
      check("responsive chat journey has no uncaught browser errors", page.errors.length === 0, page.errors.join(" | "));
    } finally {
      await context.close();
    }
  });

  await scenario("channel, thread and details controls work from the keyboard", async () => {
    const owner = await register("chatkeyboard", { name: "Keyboard Chat Member" });
    const context = await profile(owner);
    try {
      const channelId = general(owner);
      const page = await open(context, "/chat");
      const channelButton = page.getByRole("button", { name: "Common Group", exact: true }).first();
      await channelButton.focus();
      await channelButton.press("Enter");
      const composer = page.getByRole("textbox", { name: "Message", exact: true });
      await composer.waitFor();
      check("keyboard activation opens the selected channel", await composer.isVisible());

      const parentText = `Keyboard thread parent ${run}`;
      const replyText = `Keyboard thread reply ${run}`;
      await composer.fill(parentText);
      await composer.press("Enter");
      await page.getByText(parentText, { exact: true }).waitFor();
      const history = await api("GET", `/chat/messages/${encodeURIComponent(channelId)}`, { as: owner, ws: owner.workspaceId });
      const parent = history.body.find((message) => message.text === parentText);
      if (!parent) throw new Error("Keyboard thread parent did not persist");
      const replyControl = page.locator(`#message-${parent.id}`).getByTitle("Reply in thread");
      await replyControl.focus();
      await replyControl.press("Enter");
      const replyComposer = page.getByRole("textbox", { name: "Reply in thread" });
      await replyComposer.waitFor();
      await replyComposer.fill(replyText);
      await replyComposer.press("Enter");
      const replyHistory = await api("GET", `/chat/messages/${encodeURIComponent(channelId)}`, { as: owner, ws: owner.workspaceId });
      check("keyboard thread submission persists the reply under its parent", replyHistory.status === 200 && replyHistory.body.some((message) => message.text === replyText && String(message.parentId) === String(parent.id)));

      const details = page.getByRole("button", { name: "Conversation details" });
      await details.focus();
      await details.press("Enter");
      check("keyboard details action closes the channel panel", await page.getByRole("heading", { name: "Channel info", exact: true }).count() === 0);
      await details.focus();
      await details.press("Enter");
      await page.getByRole("heading", { name: "Channel info", exact: true }).waitFor();
      const search = page.getByRole("button", { name: "Search members" });
      await search.focus();
      await search.press("Enter");
      check("keyboard details navigation opens the labeled member search", await page.getByRole("textbox", { name: "Search members" }).isVisible());
      check("keyboard chat journey has no uncaught browser errors", page.errors.length === 0, page.errors.join(" | "));
    } finally {
      await context.close();
    }
  });

  await scenario("message reactions, edits and deletion persist with author authorization", async () => {
    const owner = await register("chatmutowner", { name: "Chat Mutation Owner" });
    const member = await register("chatmutmember", { name: "Chat Mutation Member" });
    await join(owner, member);
    const channel = general(owner);
    const context = await profile(owner);
    const memberSocket = await connect({ ...member, workspaceId: owner.workspaceId });
    try {
      const page = await open(context, `/chat?channel=${encodeURIComponent(channel)}`);
      const composer = page.getByRole("textbox", { name: "Message", exact: true });
      await composer.waitFor();
      const originalText = `Persisted chat message ${run}`;
      const editedText = `Edited chat message ${run}`;
      await composer.fill(originalText);
      await composer.press("Enter");
      await page.getByText(originalText, { exact: true }).waitFor();
      const messages = await api("GET", `/chat/messages/${encodeURIComponent(channel)}`, { as: owner, ws: owner.workspaceId });
      const stored = Array.isArray(messages.body) ? messages.body.find((message) => message.text === originalText) : null;
      if (!stored) throw new Error(`Message did not persist: ${describe(messages)}`);
      const message = page.locator(`#message-${stored.id}`);
      await message.waitFor();

      await message.hover();
      await message.getByTitle("Add reaction").hover();
      const addReaction = message.getByRole("button", { name: "👍", exact: true });
      await addReaction.focus();
      await addReaction.press("Enter");
      const reaction = message.getByRole("button", { name: "👍 reaction, 1 person", exact: true });
      await reaction.waitFor();
      const afterReaction = await api("GET", `/chat/messages/${encodeURIComponent(channel)}`, { as: owner, ws: owner.workspaceId });
      const reacted = afterReaction.body.find((item) => item.id === stored.id);
      check("reaction control persists a visible, accessible reaction", reacted?.reactions?.["👍"]?.includes(owner.id) && await reaction.getAttribute("aria-pressed") === "true");
      check("reaction can be added from the keyboard", reacted?.reactions?.["👍"]?.includes(owner.id));
      await page.addScriptTag({ path: path.resolve("frontend/node_modules/axe-core/axe.min.js") });
      const messageAccessibilityViolations = await page.evaluate(async () => {
        const main = document.querySelector("main");
        if (!main || !window.axe) return [{ id: "chat-message-scan-root-missing", nodes: [] }];
        const result = await window.axe.run(main, {
          runOnly: { type: "tag", values: ["wcag2a", "wcag2aa", "wcag21a", "wcag21aa", "wcag22aa"] },
        });
        return result.violations.map((violation) => ({
          id: violation.id,
          impact: violation.impact,
          nodes: violation.nodes.map((node) => ({ target: node.target, html: node.html, summary: node.failureSummary })),
        }));
      });
      if (messageAccessibilityViolations.length > 0) console.log(`Chat message accessibility details: ${JSON.stringify(messageAccessibilityViolations)}`);
      check("chat message and reaction controls pass axe WCAG 2.2 A/AA", messageAccessibilityViolations.length === 0, JSON.stringify(messageAccessibilityViolations));

      const editAction = message.getByTitle("Edit message");
      await editAction.focus();
      await editAction.press("Enter");
      check("message edit action opens from the keyboard", await message.getByRole("textbox", { name: "Edit message" }).isVisible());
      const editField = message.getByRole("textbox", { name: "Edit message" });
      await editField.fill(editedText);
      await editField.press("Enter");
      await message.getByText(editedText, { exact: true }).waitFor();
      await message.getByText("(edited)", { exact: true }).waitFor();
      const afterEdit = await api("GET", `/chat/messages/${encodeURIComponent(channel)}`, { as: owner, ws: owner.workspaceId });
      const edited = afterEdit.body.find((item) => item.id === stored.id);
      check("author edit persists and marks the message as edited", edited?.text === editedText && edited.isEdited === true);

      const deniedEdit = await memberSocket.emitWithAck("edit_message", { messageId: Number(stored.id), text: "Unauthorized edit" });
      const afterDeniedEdit = await api("GET", `/chat/messages/${encodeURIComponent(channel)}`, { as: owner, ws: owner.workspaceId });
      check("another workspace member cannot edit the author's message", deniedEdit?.ok === false && afterDeniedEdit.body.find((item) => item.id === stored.id)?.text === editedText);

      const deleteAction = message.getByTitle("Delete message");
      await deleteAction.focus();
      await deleteAction.press("Enter");
      const confirmDelete = page.getByRole("alertdialog", { name: "Delete Message" });
      const confirmDeleteButton = confirmDelete.getByRole("button", { name: "Delete", exact: true });
      await confirmDeleteButton.focus();
      await confirmDeleteButton.press("Enter");
      await message.waitFor({ state: "detached" });
      const afterDelete = await api("GET", `/chat/messages/${encodeURIComponent(channel)}`, { as: owner, ws: owner.workspaceId });
      check("author deletion removes the message from the API history", !afterDelete.body.some((item) => item.id === stored.id));
      check("message deletion and confirmation work from the keyboard", !afterDelete.body.some((item) => item.id === stored.id));
      check("message mutation journey has no uncaught browser errors", page.errors.length === 0, page.errors.join(" | "));
    } finally {
      memberSocket.disconnect();
      await context.close();
    }
  });

  await scenario("thread replies persist under their parent message", async () => {
    const owner = await register("chatthreadowner", { name: "Chat Thread Owner" });
    const context = await profile(owner);
    try {
      const pathName = `/chat?channel=${encodeURIComponent(general(owner))}`;
      const page = await open(context, pathName);
      const parentText = `Thread parent ${run}`;
      const replyText = `Thread reply ${run}`;
      const composer = page.getByRole("textbox", { name: "Message", exact: true });
      await composer.fill(parentText);
      await composer.press("Enter");
      await page.getByText(parentText, { exact: true }).waitFor();
      const history = await api("GET", `/chat/messages/${encodeURIComponent(general(owner))}`, { as: owner, ws: owner.workspaceId });
      const parent = history.body.find((message) => message.text === parentText);
      if (!parent) throw new Error("Thread parent did not persist");

      const parentMessage = page.locator(`#message-${parent.id}`);
      await parentMessage.hover();
      await parentMessage.getByTitle("Reply in thread").click();
      const replyComposer = page.getByRole("textbox", { name: "Reply in thread" });
      await replyComposer.fill(replyText);
      await replyComposer.press("Enter");
      await page.getByText(replyText, { exact: true }).waitFor();
      const withReply = await api("GET", `/chat/messages/${encodeURIComponent(general(owner))}`, { as: owner, ws: owner.workspaceId });
      check("thread reply persists with the selected parent id", withReply.status === 200 && withReply.body.some((message) => message.text === replyText && String(message.parentId) === String(parent.id)));

      await page.reload({ waitUntil: "domcontentloaded" });
      const reloadedParent = page.locator(`#message-${parent.id}`);
      await reloadedParent.waitFor();
      await reloadedParent.hover();
      await reloadedParent.getByTitle("Reply in thread").click();
      check("thread reply remains visible after reloading the conversation", await visible(page, replyText));
      check("thread reply workflow has no uncaught browser errors", page.errors.length === 0, page.errors.join(" | "));
    } finally {
      await context.close();
    }
  });

  await scenario("thread replies are shared with other authorized channel members", async () => {
    const owner = await register("chatcrossowner", { name: "Thread Parent Author" });
    const member = await register("chatcrossmember", { name: "Thread Reply Author" });
    await join(owner, member);
    const ownerContext = await profile(owner);
    const memberContext = await profile({ ...member, workspaceId: owner.workspaceId });
    try {
      const channelId = general(owner);
      const ownerPage = await open(ownerContext, `/chat?channel=${encodeURIComponent(channelId)}`);
      const memberPage = await open(memberContext, `/chat?channel=${encodeURIComponent(channelId)}`);
      const parentText = `Shared thread parent ${run}`;
      const replyText = `Member thread reply ${run}`;
      const ownerComposer = ownerPage.getByRole("textbox", { name: "Message", exact: true });
      await ownerComposer.fill(parentText);
      await ownerComposer.press("Enter");
      await ownerPage.getByText(parentText, { exact: true }).waitFor();
      const parentHistory = await api("GET", `/chat/messages/${encodeURIComponent(channelId)}`, { as: owner, ws: owner.workspaceId });
      const parent = parentHistory.body.find((message) => message.text === parentText);
      if (!parent) throw new Error("Shared thread parent did not persist");

      await memberPage.reload({ waitUntil: "domcontentloaded" });
      const memberParent = memberPage.locator(`#message-${parent.id}`);
      await memberParent.waitFor();
      await memberParent.hover();
      await memberParent.getByTitle("Reply in thread").click();
      const memberReplyComposer = memberPage.getByRole("textbox", { name: "Reply in thread" });
      await memberReplyComposer.fill(replyText);
      await memberReplyComposer.press("Enter");
      const replyHistory = await api("GET", `/chat/messages/${encodeURIComponent(channelId)}`, { as: member, ws: owner.workspaceId });
      check("authorized member reply persists against the other user's parent message", replyHistory.status === 200 && replyHistory.body.some((message) => message.text === replyText && String(message.parentId) === String(parent.id)));

      await ownerPage.reload({ waitUntil: "domcontentloaded" });
      const reloadedParent = ownerPage.locator(`#message-${parent.id}`);
      await reloadedParent.waitFor();
      await reloadedParent.hover();
      await reloadedParent.getByTitle("Reply in thread").click();
      check("parent author can read the authorized member's persisted thread reply", await visible(ownerPage, replyText));
      check("cross-user thread workflow has no uncaught browser errors", ownerPage.errors.length === 0 && memberPage.errors.length === 0, [...ownerPage.errors, ...memberPage.errors].join(" | "));
    } finally {
      await ownerContext.close();
      await memberContext.close();
    }
  });

  await scenario("direct-message picker stays workspace-scoped and opens a persistent conversation", async () => {
    const owner = await register("chatdmowner", { name: "Chat DM Owner" });
    const member = await register("chatdmmember", { name: "Chat DM Member" });
    const outsider = await register("chatdmoutsider", { name: "Chat DM Outsider" });
    await join(owner, member);
    const channelId = dmId(owner, member);
    const context = await profile(owner);
    try {
      const page = await open(context, "/chat");
      await page.getByRole("button", { name: "New direct message" }).click();
      const search = page.getByRole("textbox", { name: "Find a teammate" });
      await search.waitFor();
      const picker = page.locator("div.absolute.left-2.right-2.top-12");
      const people = await api("GET", "/chat/direct-message-users", { as: owner, ws: owner.workspaceId });
      check("direct-message candidates are limited to active workspace members", people.status === 200 && people.body.some((person) => person.id === member.id) && !people.body.some((person) => person.id === outsider.id));
      await search.fill(member.name);
      const memberOption = picker.getByRole("button", { name: new RegExp(member.name) });
      await memberOption.waitFor();
      check("direct-message search lists an active workspace teammate", await page.getByText(outsider.name, { exact: true }).count() === 0);
      await memberOption.click();
      const composer = page.getByRole("textbox", { name: "Message", exact: true });
      await composer.waitFor();
      const text = `Workspace-scoped DM ${run}`;
      await composer.fill(text);
      await composer.press("Enter");
      await page.getByText(text, { exact: true }).waitFor();
      const history = await api("GET", `/chat/messages/${encodeURIComponent(channelId)}`, { as: owner, ws: owner.workspaceId });
      check("direct-message selection sends and persists under the canonical participant pair", history.status === 200 && history.body.some((message) => message.text === text));
      const deniedHistory = await api("GET", `/chat/messages/${encodeURIComponent(channelId)}`, { as: outsider, ws: outsider.workspaceId });
      check("a user without a shared workspace cannot read the direct message", deniedHistory.status === 403 || deniedHistory.status === 404);
      check("direct-message picker and conversation have no uncaught browser errors", page.errors.length === 0, page.errors.join(" | "));
    } finally {
      await context.close();
    }
  });

  await scenario("restricted workspace roles cannot infer private channel resources", async () => {
    const owner = await register("chatroleowner", { name: "Channel Role Owner" });
    const member = await register("chatrolemember", { name: "Restricted Channel Member" });
    await join(owner, member);
    const ws = owner.workspaceId;
    const role = await api("POST", `/workspaces/${ws}/roles`, {
      as: owner,
      ws,
      body: { name: `Chat reader ${run}`, permissions: ["tasks:read_assigned"] },
    });
    if (role.status !== 201) throw new Error(`Could not create restricted chat role: ${describe(role)}`);
    const roleUpdate = await api("PATCH", `/workspaces/${ws}/members/${member.id}`, { as: owner, ws, body: { roleId: role.body.id } });
    if (roleUpdate.status !== 200) throw new Error(`Could not apply restricted chat role: ${describe(roleUpdate)}`);
    const privateChannel = await api("POST", "/chat/channels", {
      as: owner,
      ws,
      body: { name: `Role private ${run}` },
    });
    if (privateChannel.status !== 201 && privateChannel.status !== 200) throw new Error(`Could not create private channel fixture: ${describe(privateChannel)}`);
    const channelId = privateChannel.body.id;
    const channelName = privateChannel.body.name;
    const ownerSocket = await connect(owner);
    const secretMessage = `Private resource payload ${run}`;
    try {
      const seeded = await ownerSocket.emitWithAck("send_message", { channelId, text: secretMessage });
      if (!seeded?.id) throw new Error("Could not create the private resource message fixture");
    } finally {
      ownerSocket.disconnect();
    }

    const visibleChannels = await api("GET", "/chat/channels", { as: member, ws });
    const privateHistory = await api("GET", `/chat/messages/${encodeURIComponent(channelId)}`, { as: member, ws });
    const privateInfo = await api("GET", `/chat/info/${encodeURIComponent(channelId)}`, { as: member, ws });
    const createAttempt = await api("POST", "/chat/channels", { as: member, ws, body: { name: `Forbidden ${run}` } });
    const inviteAttempt = await api("POST", `/chat/members/${encodeURIComponent(channelId)}`, { as: member, ws, body: { email: owner.email } });
    const generalId = general(owner);
    const generalHistory = await api("GET", `/chat/messages/${encodeURIComponent(generalId)}`, { as: member, ws });
    check("restricted member keeps authorized general-channel reads", generalHistory.status === 200);
    check("private channel id is absent from the restricted member's channel list", visibleChannels.status === 200 && visibleChannels.body.every((channel) => channel.id !== channelId));
    check("private channel messages and metadata are indistinguishable from unavailable resources", (privateHistory.status === 403 || privateHistory.status === 404) && (privateInfo.status === 403 || privateInfo.status === 404));
    check("restricted role cannot create channels or invite into a private channel", createAttempt.status === 403 && (inviteAttempt.status === 403 || inviteAttempt.status === 404), `create=${createAttempt.status} invite=${inviteAttempt.status}`);

    const restrictedSocket = await connect({ ...member, workspaceId: ws });
    const ownerSocketForCall = await connect(owner);
    const leakedInvitations = [];
    restrictedSocket.on("invite_video_call", (payload) => leakedInvitations.push(payload));
    try {
      const channelAdmission = await restrictedSocket.emitWithAck("join_channel", { channelId });
      const callAdmission = await restrictedSocket.emitWithAck("join_video_call", { channelId });
      const ownerAdmission = await ownerSocketForCall.emitWithAck("join_channel", { channelId });
      const inviteAck = await ownerSocketForCall.emitWithAck("invite_video_call", { channelId, channelName });
      await new Promise((resolve) => setImmediate(resolve));
      check("restricted role is denied private channel and call socket admission", channelAdmission?.ok === false && callAdmission?.ok === false);
      check("private call invite reaches its authorized room without leaking to the restricted socket", ownerAdmission?.ok === true && inviteAck?.ok === true && leakedInvitations.length === 0);
    } finally {
      restrictedSocket.disconnect();
      ownerSocketForCall.disconnect();
    }

    const context = await profile({ ...member, workspaceId: ws });
    try {
      const page = await open(context, `/chat?channel=${encodeURIComponent(channelId)}`);
      await page.getByRole("alert").waitFor();
      check("direct private-channel URL reveals neither the channel title nor message payload", await page.getByText(channelName, { exact: true }).count() === 0 && await page.getByText(secretMessage, { exact: true }).count() === 0);
      check("restricted member does not see channel creation controls", await page.getByRole("button", { name: "Create channel", exact: true }).count() === 0);
      check("private channel role-denial journey has no browser errors", page.errors.length === 0, page.errors.join(" | "));
    } finally {
      await context.close();
    }
  });

  await scenario("declining a private-channel invitation removes access", async () => {
    const owner = await register("chatdeclineowner", { name: "Chat Invite Owner" });
    const member = await register("chatdeclinemember", { name: "Chat Invite Member" });
    await join(owner, member);
    const created = await api("POST", "/chat/channels", {
      as: owner,
      ws: owner.workspaceId,
      body: { name: `Decline Invite ${run}`, memberEmails: [member.email] },
    });
    if (created.status !== 201 && created.status !== 200) throw new Error(`Private channel invitation setup failed: ${describe(created)}`);
    const channelId = created.body.id;
    const pendingBefore = await api("GET", "/chat/invitations", { as: member, ws: owner.workspaceId });
    if (!pendingBefore.body.some((item) => item.channelId === channelId)) throw new Error(`Private channel invitation was not persisted: ${describe(pendingBefore)}`);
    const context = await profile({ ...member, workspaceId: owner.workspaceId });
    try {
      const page = await open(context, "/chat");
      const invitation = page.getByText(`#Decline Invite ${run}`, { exact: true });
      await invitation.waitFor();
      await page.getByRole("button", { name: "Decline invitation" }).click();
      await invitation.waitFor({ state: "hidden" });
      const pending = await api("GET", "/chat/invitations", { as: member, ws: owner.workspaceId });
      const denied = await api("GET", `/chat/messages/${encodeURIComponent(channelId)}`, { as: member, ws: owner.workspaceId });
      check("decline removes the invitation from persisted pending state", pending.status === 200 && !pending.body.some((item) => item.channelId === channelId));
      check("declined member remains unable to read the private channel", denied.status === 403 || denied.status === 404);
      check("invitation decline has no uncaught browser errors", page.errors.length === 0, page.errors.join(" | "));
    } finally {
      await context.close();
    }
  });

  await scenario("channel details cancel safely and persist edits", async () => {
    const owner = await register("chatdetailowner", { name: "Chat Details Owner" });
    const name = `Details ${run}`;
    const created = await api("POST", "/chat/channels", {
      as: owner,
      ws: owner.workspaceId,
      body: { name, description: "Original description" },
    });
    if (created.status !== 201 && created.status !== 200) throw new Error(`Channel detail setup failed: ${describe(created)}`);
    const channelId = created.body.id;
    const context = await profile(owner);
    try {
      const page = await open(context, `/chat?channel=${encodeURIComponent(channelId)}`);
      const editButton = page.getByRole("button", { name: "Edit channel details" });
      await editButton.waitFor();
      await editButton.click();
      const description = page.getByRole("textbox", { name: "Channel description" });
      await description.fill("Uncommitted description");
      await page.getByRole("button", { name: "Cancel", exact: true }).click();
      const beforeSave = await api("GET", `/chat/info/${encodeURIComponent(channelId)}`, { as: owner, ws: owner.workspaceId });
      check("canceling channel edits leaves persisted metadata unchanged", beforeSave.status === 200 && beforeSave.body.description === "Original description");

      await editButton.click();
      await description.fill("Updated channel description");
      await page.getByRole("button", { name: "Save", exact: true }).click();
      await page.getByText("Updated channel description", { exact: true }).waitFor();
      const afterSave = await api("GET", `/chat/info/${encodeURIComponent(channelId)}`, { as: owner, ws: owner.workspaceId });
      check("channel detail edit persists and refreshes the conversation view", afterSave.status === 200 && afterSave.body.name === name && afterSave.body.description === "Updated channel description");
      check("channel details journey has no uncaught browser errors", page.errors.length === 0, page.errors.join(" | "));
    } finally {
      await context.close();
    }
  });

  await scenario("channel member invitation and removal update persisted access", async () => {
    const owner = await register("chatmemberowner", { name: "Channel Member Owner" });
    const member = await register("chatmembertarget", { name: "Channel Member Target" });
    await join(owner, member);
    const channelName = `Member Lifecycle ${run}`;
    const created = await api("POST", "/chat/channels", {
      as: owner,
      ws: owner.workspaceId,
      body: { name: channelName, description: "Member lifecycle fixture" },
    });
    if (created.status !== 201 && created.status !== 200) throw new Error(`Channel member setup failed: ${describe(created)}`);
    const channelId = created.body.id;
    const ownerContext = await profile(owner);
    const memberContext = await profile({ ...member, workspaceId: owner.workspaceId });
    try {
      const ownerPage = await open(ownerContext, `/chat?channel=${encodeURIComponent(channelId)}`);
      const addPeople = ownerPage.getByRole("button", { name: "Add people to channel" });
      await addPeople.focus();
      await addPeople.press("Enter");
      await ownerPage.getByRole("textbox", { name: "Email address" }).waitFor();
      check("channel invitation dialog opens from the keyboard", true);
      const inviteEmail = ownerPage.getByRole("textbox", { name: "Email address" });
      await ownerPage.addScriptTag({ path: path.resolve("frontend/node_modules/axe-core/axe.min.js") });
      const invitationPanelViolations = await ownerPage.evaluate(async () => {
        const main = document.querySelector("main");
        if (!main || !window.axe) return [{ id: "chat-invitation-scan-root-missing", nodes: [] }];
        const result = await window.axe.run(main, {
          runOnly: { type: "tag", values: ["wcag2a", "wcag2aa", "wcag21a", "wcag21aa", "wcag22aa"] },
        });
        return result.violations.map((violation) => ({ id: violation.id, nodes: violation.nodes.map((node) => node.target) }));
      });
      check("channel details and invitation controls pass axe WCAG 2.2 A/AA", invitationPanelViolations.length === 0, JSON.stringify(invitationPanelViolations));
      for (const width of [320, 375, 390, 430, 768, 1024, 1280, 1440, 1920]) {
        await ownerPage.setViewportSize({ width, height: 900 });
        const bounds = await inviteEmail.boundingBox();
        const documentWidth = await ownerPage.evaluate(() => document.documentElement.scrollWidth);
        check(`channel details invitation field fits ${width}px`, Boolean(bounds) && bounds.x >= 0 && bounds.x + bounds.width <= width && documentWidth <= width);
      }
      await ownerPage.setViewportSize({ width: 1440, height: 900 });
      await inviteEmail.fill(member.email);
      const inviteRoute = `${config.apiUrl}/chat/members/${encodeURIComponent(channelId)}`;
      await ownerPage.route(inviteRoute, (route) => route.fulfill({
        status: 503,
        contentType: "application/json",
        body: JSON.stringify({ message: "QA channel invitation provider unavailable" }),
      }), { times: 1 });
      const addMember = ownerPage.getByRole("button", { name: "Add", exact: true });
      await addMember.focus();
      await addMember.press("Enter");
      await ownerPage.getByText("QA channel invitation provider unavailable", { exact: true }).waitFor();
      check("channel invitation failure preserves the address and allows retry", await inviteEmail.inputValue() === member.email && await ownerPage.getByRole("button", { name: "Add", exact: true }).isEnabled());
      await addMember.focus();
      await addMember.press("Enter");
      await ownerPage.getByText(`Invitation sent to ${member.name}`, { exact: true }).waitFor();
      const pending = await api("GET", "/chat/invitations", { as: member, ws: owner.workspaceId });
      check("channel add control persists a pending invitation for the selected workspace member", pending.status === 200 && pending.body.some((item) => item.channelId === channelId));

      const memberPage = await memberContext.newPage();
      memberPage.errors = [];
      memberPage.on("pageerror", (error) => memberPage.errors.push(error.message));
      const acceptResponsePromise = memberPage.waitForResponse((response) => response.url().includes(`/chat/invitations/${encodeURIComponent(channelId)}/accept`) && response.request().method() === "POST");
      await memberPage.goto(`${config.appUrl}/chat?acceptChannel=${encodeURIComponent(channelId)}`, { waitUntil: "domcontentloaded" });
      const acceptResponse = await acceptResponsePromise;
      if (!acceptResponse.ok()) throw new Error(`Channel invitation acceptance failed: ${acceptResponse.status()} ${await acceptResponse.text()}`);
      await memberPage.getByRole("status").getByText(/Invitation accepted/i).waitFor();
      const accepted = await api("GET", `/chat/messages/${encodeURIComponent(channelId)}`, { as: member, ws: owner.workspaceId });
      check("invitation acceptance grants the member access to the channel", accepted.status === 200);

      await ownerPage.reload({ waitUntil: "domcontentloaded" });
      const membersHeader = ownerPage.getByText(/^Members \(\d+\)$/);
      await membersHeader.waitFor();
      const searchToggle = ownerPage.getByRole("button", { name: "Search members" });
      await searchToggle.focus();
      await searchToggle.press("Enter");
      const memberSearch = ownerPage.getByRole("textbox", { name: "Search members" });
      const channelInfoPanel = ownerPage.getByRole("heading", { name: "Channel info" }).locator("xpath=../..");
      await memberSearch.fill(member.name);
      check("member search filters the details list to the matching member", await channelInfoPanel.getByText(member.name, { exact: true }).isVisible() && await channelInfoPanel.getByText(owner.name, { exact: true }).count() === 0);
      for (const width of [320, 375, 390, 430, 768, 1024, 1280, 1440, 1920]) {
        await ownerPage.setViewportSize({ width, height: 900 });
        const bounds = await memberSearch.boundingBox();
        const documentWidth = await ownerPage.evaluate(() => document.documentElement.scrollWidth);
        check(`member search fits ${width}px`, Boolean(bounds) && bounds.x >= 0 && bounds.x + bounds.width <= width && documentWidth <= width);
      }
      await ownerPage.setViewportSize({ width: 1440, height: 900 });
      await ownerPage.addScriptTag({ path: path.resolve("frontend/node_modules/axe-core/axe.min.js") });
      const memberSearchViolations = await ownerPage.evaluate(async () => {
        const main = document.querySelector("main");
        if (!main || !window.axe) return [{ id: "chat-member-search-scan-root-missing", nodes: [] }];
        const result = await window.axe.run(main, {
          runOnly: { type: "tag", values: ["wcag2a", "wcag2aa", "wcag21a", "wcag21aa", "wcag22aa"] },
        });
        return result.violations.map((violation) => ({ id: violation.id, nodes: violation.nodes.map((node) => node.target) }));
      });
      check("member search panel passes axe WCAG 2.2 A/AA", memberSearchViolations.length === 0, JSON.stringify(memberSearchViolations));
      await searchToggle.focus();
      await searchToggle.press("Enter");
      await membersHeader.locator("..").getByRole("button", { name: "View all" }).click();
      const memberActions = ownerPage.getByRole("button", { name: `Actions for ${member.name}` });
      await memberActions.waitFor();
      for (const width of [320, 375, 390, 430, 768, 1024, 1280, 1440, 1920]) {
        await ownerPage.setViewportSize({ width, height: 900 });
        const bounds = await memberActions.boundingBox();
        const documentWidth = await ownerPage.evaluate(() => document.documentElement.scrollWidth);
        check(`member management actions fit ${width}px`, Boolean(bounds) && bounds.x >= 0 && bounds.x + bounds.width <= width && documentWidth <= width);
      }
      await ownerPage.setViewportSize({ width: 1440, height: 900 });
      const memberManagementViolations = await ownerPage.evaluate(async () => {
        const main = document.querySelector("main");
        if (!main || !window.axe) return [{ id: "chat-member-management-scan-root-missing", nodes: [] }];
        const result = await window.axe.run(main, {
          runOnly: { type: "tag", values: ["wcag2a", "wcag2aa", "wcag21a", "wcag21aa", "wcag22aa"] },
        });
        return result.violations.map((violation) => ({ id: violation.id, nodes: violation.nodes.map((node) => node.target) }));
      });
      check("member management panel passes axe WCAG 2.2 A/AA", memberManagementViolations.length === 0, JSON.stringify(memberManagementViolations));
      await memberActions.focus();
      await memberActions.press("Enter");
      const removeFromChannel = ownerPage.getByRole("button", { name: "Remove from channel" });
      await removeFromChannel.focus();
      await removeFromChannel.press("Enter");
      const confirmRemoval = ownerPage.getByRole("button", { name: "Remove Member", exact: true });
      await confirmRemoval.waitFor();
      const removeResponsePromise = ownerPage.waitForResponse((response) => response.url().includes(`/chat/channels/${encodeURIComponent(channelId)}/members/${member.id}`) && response.request().method() === "DELETE");
      await confirmRemoval.focus();
      await confirmRemoval.press("Enter");
      const removeResponse = await removeResponsePromise;
      if (!removeResponse.ok()) throw new Error(`Channel member removal failed: ${removeResponse.status()}`);
      const denied = await api("GET", `/chat/messages/${encodeURIComponent(channelId)}`, { as: member, ws: owner.workspaceId });
      check("removing a channel member revokes persisted access", denied.status === 403 || denied.status === 404);
      check("member removal actions and confirmation work from the keyboard", denied.status === 403 || denied.status === 404);
      check("channel member lifecycle has no uncaught browser errors", ownerPage.errors.length === 0 && memberPage.errors.length === 0, [...ownerPage.errors, ...memberPage.errors].join(" | "));
    } finally {
      await ownerContext.close();
      await memberContext.close();
    }
  });

  await scenario("pending channel invitations can be resent and canceled", async () => {
    const owner = await register("chatresendowner", { name: "Resend Channel Owner" });
    const member = await register("chatresendtarget", { name: "Resend Channel Member" });
    await join(owner, member);
    const created = await api("POST", "/chat/channels", {
      as: owner,
      ws: owner.workspaceId,
      body: { name: `Resend Channel ${run}`, memberEmails: [member.email] },
    });
    if (created.status !== 201 && created.status !== 200) throw new Error(`Resend fixture creation failed: ${describe(created)}`);
    const channelId = created.body.id;
    const context = await profile(owner);
    try {
      const page = await open(context, `/chat?channel=${encodeURIComponent(channelId)}`);
      const resend = page.getByTitle("Resend invitation email");
      await resend.waitFor();
      const resendUrl = `${config.apiUrl}/chat/members/${encodeURIComponent(channelId)}`;
      await page.route(resendUrl, (route) => route.fulfill({
        status: 503,
        contentType: "application/json",
        body: JSON.stringify({ message: "QA resend service unavailable" }),
      }), { times: 1 });
      await resend.click();
      await page.getByText("QA resend service unavailable", { exact: true }).waitFor();
      check("resend failure reports the provider error and restores the resend control", await resend.isEnabled());

      await resend.click();
      await page.getByText("Invitation sent to Resend Channel Member", { exact: true }).waitFor();
      const afterResend = await api("GET", `/chat/info/${encodeURIComponent(channelId)}`, { as: owner, ws: owner.workspaceId });
      check("successful resend preserves the existing pending invitation", afterResend.status === 200 && afterResend.body.pendingMembers.some((pending) => pending.id === member.id));

      await page.getByTitle("Cancel invitation").click();
      await page.getByTitle("Cancel invitation").waitFor({ state: "detached" });
      const afterCancel = await api("GET", `/chat/info/${encodeURIComponent(channelId)}`, { as: owner, ws: owner.workspaceId });
      const denied = await api("GET", `/chat/messages/${encodeURIComponent(channelId)}`, { as: member, ws: owner.workspaceId });
      check("cancel removes pending invitation and the invitee remains unauthorized", afterCancel.status === 200 && !afterCancel.body.pendingMembers.some((pending) => pending.id === member.id) && (denied.status === 403 || denied.status === 404));
      check("resend and cancellation workflow has no uncaught browser errors", page.errors.length === 0, page.errors.join(" | "));
    } finally {
      await context.close();
    }
  });

  await scenario("channel wallpaper respects shared and personal preferences", async () => {
    const owner = await register("chatwallpaperowner", { name: "Wallpaper Owner" });
    const member = await register("chatwallpapermember", { name: "Wallpaper Member" });
    await join(owner, member);
    const channelId = general(owner);
    const ownerContext = await profile(owner);
    const memberContext = await profile({ ...member, workspaceId: owner.workspaceId });
    try {
      const ownerPage = await open(ownerContext, `/chat?channel=${encodeURIComponent(channelId)}`);
      await ownerPage.getByRole("button", { name: "Customize wallpaper & templates" }).click();
      await ownerPage.getByRole("heading", { name: /Chat Wallpaper & Templates/ }).waitFor();
      const sharedChoice = ownerPage.getByRole("button", { name: /^Deep Space Galaxy/ });
      await sharedChoice.waitFor();
      const sharedResponse = ownerPage.waitForResponse((response) => response.url().includes(`/chat/info/${encodeURIComponent(channelId)}`) && response.request().method() === "PATCH");
      await sharedChoice.focus();
      await sharedChoice.press("Enter");
      await ownerPage.getByRole("button", { name: /Apply to #/ }).click();
      const patchResponse = await sharedResponse;
      if (!patchResponse.ok()) throw new Error(`Owner wallpaper update failed with ${patchResponse.status()}`);
      const sharedInfo = await api("GET", `/chat/info/${encodeURIComponent(channelId)}`, { as: owner, ws: owner.workspaceId });
      check("channel manager wallpaper selection persists for the channel", sharedInfo.status === 200 && sharedInfo.body.bgGradient === "/cosmic_board_bg.jpg");
      await ownerPage.getByRole("button", { name: "Customize wallpaper & templates" }).click();
      await ownerPage.addScriptTag({ path: path.resolve("frontend/node_modules/axe-core/axe.min.js") });
      const wallpaperViolations = await ownerPage.evaluate(async () => {
        const main = document.querySelector("main");
        if (!main || !window.axe) return [{ id: "chat-wallpaper-scan-root-missing", nodes: [] }];
        const result = await window.axe.run(main, {
          runOnly: { type: "tag", values: ["wcag2a", "wcag2aa", "wcag21a", "wcag21aa", "wcag22aa"] },
        });
        return result.violations.map((violation) => ({ id: violation.id, nodes: violation.nodes.map((node) => node.target) }));
      });
      check("shared wallpaper panel passes axe WCAG 2.2 A/AA", wallpaperViolations.length === 0, JSON.stringify(wallpaperViolations));
      for (const width of [320, 375, 390, 430, 768, 1024, 1280, 1440, 1920]) {
        await ownerPage.setViewportSize({ width, height: 900 });
        check(`shared wallpaper panel fits ${width}px`, await ownerPage.evaluate(() => document.documentElement.scrollWidth <= document.documentElement.clientWidth));
      }
      await ownerPage.setViewportSize({ width: 1440, height: 900 });

      const memberInfo = await api("GET", `/chat/info/${encodeURIComponent(channelId)}`, { as: member, ws: owner.workspaceId });
      if (memberInfo.status !== 200 || memberInfo.body.canManage !== false) throw new Error(`Non-manager wallpaper fixture is invalid: ${describe(memberInfo)}`);
      const memberPage = await open(memberContext, `/chat?channel=${encodeURIComponent(channelId)}`);
      await memberPage.getByRole("button", { name: "Customize wallpaper & templates" }).click();
      await memberPage.getByRole("heading", { name: /Chat Wallpaper & Templates/ }).waitFor();
      const personalChoice = memberPage.getByRole("button", { name: /^Crescent Moon Night/ });
      await personalChoice.waitFor();
      await personalChoice.focus();
      await personalChoice.press("Enter");
      await memberPage.getByRole("button", { name: /Apply to #/ }).click();
      check("non-manager wallpaper choice is saved only in that user's browser", await memberPage.evaluate((id) => localStorage.getItem(`chat_bg_${id}`), channelId) === "/crescent_moon_night_bg.jpg");
      const unchangedInfo = await api("GET", `/chat/info/${encodeURIComponent(channelId)}`, { as: owner, ws: owner.workspaceId });
      check("personal wallpaper choice does not alter the shared channel setting", unchangedInfo.status === 200 && unchangedInfo.body.bgGradient === "/cosmic_board_bg.jpg");

      await memberPage.reload({ waitUntil: "domcontentloaded" });
      check("personal wallpaper selection remains after browser refresh", await memberPage.evaluate((id) => localStorage.getItem(`chat_bg_${id}`), channelId) === "/crescent_moon_night_bg.jpg");
      await memberPage.getByRole("button", { name: "Customize wallpaper & templates" }).click();
      const resetWallpaper = memberPage.getByRole("button", { name: "Reset to White" });
      await resetWallpaper.focus();
      await resetWallpaper.press("Enter");
      check("reset removes the personal wallpaper override without changing channel configuration", await memberPage.evaluate((id) => localStorage.getItem(`chat_bg_${id}`), channelId) === null && (await api("GET", `/chat/info/${encodeURIComponent(channelId)}`, { as: owner, ws: owner.workspaceId })).body.bgGradient === "/cosmic_board_bg.jpg");
      check("wallpaper choose and reset actions work from the keyboard", await memberPage.evaluate((id) => localStorage.getItem(`chat_bg_${id}`), channelId) === null);
      check("wallpaper preference journey has no uncaught browser errors", ownerPage.errors.length === 0 && memberPage.errors.length === 0, [...ownerPage.errors, ...memberPage.errors].join(" | "));
    } finally {
      await ownerContext.close();
      await memberContext.close();
    }
  });

  await scenario("chat attachment persistence follows channel membership across files and messages", async () => {
    const owner = await register("chatattachmentowner", { name: "Attachment Owner" });
    const member = await register("chatattachmentmember", { name: "Attachment Member" });
    await join(owner, member);
    const created = await api("POST", "/chat/channels", {
      as: owner,
      ws: owner.workspaceId,
      body: { name: `Attachment channel ${run}`, memberEmails: [member.email] },
    });
    if (created.status !== 201 && created.status !== 200) throw new Error(`Attachment channel setup failed: ${describe(created)}`);
    const channelId = created.body.id;
    const accepted = await api("POST", `/chat/invitations/${encodeURIComponent(channelId)}/accept`, { as: member, ws: owner.workspaceId });
    if (accepted.status !== 200 && accepted.status !== 201) throw new Error(`Attachment member acceptance failed: ${describe(accepted)}`);

    const ownerContext = await profile(owner);
    const memberContext = await profile({ ...member, workspaceId: owner.workspaceId });
    const file = path.join(os.tmpdir(), `qa-chat-cross-module-${run}.txt`);
    fs.writeFileSync(file, "chat attachment persistence fixture\n", "utf8");
    try {
      const ownerPage = await open(ownerContext, `/chat?channel=${encodeURIComponent(channelId)}`);
      const memberPage = await open(memberContext, `/chat?channel=${encodeURIComponent(channelId)}`);
      const composer = ownerPage.getByLabel("Message", { exact: true });
      await composer.waitFor();
      await ownerPage.locator('input[type="file"]').first().setInputFiles(file);
      await composer.fill(`Attachment record ${run}`);
      await composer.press("Enter");
      await ownerPage.getByText(path.basename(file), { exact: true }).waitFor({ timeout: 15000 });
      const history = await api("GET", `/chat/messages/${encodeURIComponent(channelId)}`, { as: member, ws: owner.workspaceId });
      const message = Array.isArray(history.body) && history.body.find((entry) => entry.text === `Attachment record ${run}`);
      const fileId = Number(message?.attachment?.fileId);
      if (history.status !== 200 || !Number.isInteger(fileId) || fileId <= 0) throw new Error(`Chat message did not persist its file reference: ${describe(history)}`);
      const memberFile = await api("GET", `/files/${fileId}`, { as: member, ws: owner.workspaceId });
      check("uploaded attachment metadata is linked to the persisted chat message", memberFile.status === 200 && memberFile.body.name === path.basename(file) && message.attachment.name === path.basename(file));
      await memberPage.getByText(path.basename(file), { exact: true }).waitFor({ timeout: 10000 });
      check("an authorized channel member receives the attachment message in real time", true);

      const removed = await api("DELETE", `/chat/channels/${encodeURIComponent(channelId)}/members/${member.id}`, { as: owner, ws: owner.workspaceId });
      if (removed.status !== 200 && removed.status !== 204) throw new Error(`Could not remove attachment member: ${describe(removed)}`);
      const deniedFile = await api("GET", `/files/${fileId}`, { as: member, ws: owner.workspaceId });
      const retainedFile = await api("GET", `/files/${fileId}`, { as: owner, ws: owner.workspaceId });
      check("removing channel membership revokes file metadata access while preserving owner access", (deniedFile.status === 403 || deniedFile.status === 404) && retainedFile.status === 200);
      await memberPage.reload({ waitUntil: "domcontentloaded" });
      const memberHistory = await api("GET", `/chat/messages/${encodeURIComponent(channelId)}`, { as: member, ws: owner.workspaceId });
      check("removed member cannot reload the protected attachment history", memberHistory.status === 403 || memberHistory.status === 404);
      check("attachment cross-module workflow has no uncaught browser errors", ownerPage.errors.length === 0 && memberPage.errors.length === 0, [...ownerPage.errors, ...memberPage.errors].join(" | "));
    } finally {
      fs.rmSync(file, { force: true });
      await ownerContext.close();
      await memberContext.close();
    }
  });

  await scenario("leaving a channel removes only the leaving member's access", async () => {
    const owner = await register("chatleaveowner", { name: "Leave Channel Owner" });
    const member = await register("chatleavemember", { name: "Leave Channel Member" });
    await join(owner, member);
    const created = await api("POST", "/chat/channels", {
      as: owner,
      ws: owner.workspaceId,
      body: { name: `Leave Channel ${run}`, memberEmails: [member.email] },
    });
    if (created.status !== 201 && created.status !== 200) throw new Error(`Leave-channel setup failed: ${describe(created)}`);
    const channelId = created.body.id;
    const memberContext = await profile({ ...member, workspaceId: owner.workspaceId });
    try {
      const memberPage = await memberContext.newPage();
      memberPage.errors = [];
      memberPage.on("pageerror", (error) => memberPage.errors.push(error.message));
      const acceptResponsePromise = memberPage.waitForResponse((response) => response.url().includes(`/chat/invitations/${encodeURIComponent(channelId)}/accept`) && response.request().method() === "POST");
      await memberPage.goto(`${config.appUrl}/chat?acceptChannel=${encodeURIComponent(channelId)}`, { waitUntil: "domcontentloaded" });
      const accepted = await acceptResponsePromise;
      if (!accepted.ok()) throw new Error(`Member invitation acceptance failed: ${accepted.status()}`);
      const acceptedInfo = await api("GET", `/chat/info/${encodeURIComponent(channelId)}`, { as: member, ws: owner.workspaceId });
      if (acceptedInfo.status !== 200 || !acceptedInfo.body.members.some((channelMember) => channelMember.id === member.id)) {
        throw new Error(`Accepted member is missing from persisted channel info: ${describe(acceptedInfo)}`);
      }
      // Reopen the canonical channel URL after acceptance so the info panel
      // loads from the persisted membership state rather than racing the
      // invitation deep-link refresh event.
      await memberPage.goto(`${config.appUrl}/chat?channel=${encodeURIComponent(channelId)}`, { waitUntil: "domcontentloaded" });
      const moreActions = memberPage.getByRole("button", { name: "More actions" });
      await moreActions.waitFor();
      await moreActions.click();
      const leaveMenuItem = memberPage.getByRole("button", { name: /^Leave channel$/i });
      await leaveMenuItem.waitFor();
      await leaveMenuItem.click();
      const leaveDialog = memberPage.getByRole("alertdialog");
      await leaveDialog.waitFor();
      const confirmLeave = leaveDialog.getByRole("button").last();
      const leaveResponsePromise = memberPage.waitForResponse((response) => response.url().includes(`/chat/channels/${encodeURIComponent(channelId)}/leave`) && response.request().method() === "POST");
      await confirmLeave.click();
      const leaveResponse = await leaveResponsePromise;
      if (!leaveResponse.ok()) throw new Error(`Leaving channel was rejected: ${leaveResponse.status()}`);

      const memberChannels = await api("GET", "/chat/channels", { as: member, ws: owner.workspaceId });
      const memberHistory = await api("GET", `/chat/messages/${encodeURIComponent(channelId)}`, { as: member, ws: owner.workspaceId });
      const ownerHistory = await api("GET", `/chat/messages/${encodeURIComponent(channelId)}`, { as: owner, ws: owner.workspaceId });
      check("leaving removes the channel from the member's authorized channel list", memberChannels.status === 200 && !memberChannels.body.some((channel) => channel.id === channelId));
      check("leaving denies subsequent message reads while preserving owner access", (memberHistory.status === 403 || memberHistory.status === 404) && ownerHistory.status === 200);
      check("leave-channel workflow has no uncaught browser errors", memberPage.errors.length === 0, memberPage.errors.join(" | "));
    } finally {
      await memberContext.close();
    }
  });

  await scenario("channel creation validates, scopes members and persists after provider retry", async () => {
    const owner = await register("chatcreateowner", { name: "Chat Channel Owner" });
    const member = await register("chatcreatemember", { name: "Chat Channel Member" });
    await join(owner, member);
    const context = await profile(owner);
    try {
      const page = await open(context, "/chat");
      const openCreateDialog = page.getByRole("button", { name: "Create channel", exact: true });
      await openCreateDialog.click();
      const dialog = page.getByRole("dialog", { name: "Create a Channel" });
      await dialog.waitFor();
      const channelNameInput = dialog.getByRole("textbox", { name: /Channel Name/ });
      const createButton = dialog.getByRole("button", { name: "Create Channel", exact: true });
      await channelNameInput.waitFor();
      await page.waitForFunction(() => document.activeElement?.id === "chat-channel-name");
      check("create-channel dialog exposes labeled fields and receives initial focus", await dialog.getByLabel("Description").isVisible() && await dialog.getByLabel("Search workspace members").isVisible() && await dialog.getByLabel("Invite by email").isVisible());
      check("whitespace-only channel names cannot be submitted", await createButton.isDisabled());

      await channelNameInput.fill("   ");
      await page.keyboard.press("Enter");
      await dialog.getByRole("alert").getByText("Please enter a channel name.").waitFor();
      check("keyboard submission announces required channel-name validation", await channelNameInput.getAttribute("aria-invalid") === "true");
      await channelNameInput.fill(`Retry Channel ${run}`);
      await dialog.getByRole("button", { name: "Oceanic Blue channel theme" }).click();
      check("theme selection exposes the selected state", await dialog.getByRole("button", { name: "Oceanic Blue channel theme" }).getAttribute("aria-pressed") === "true");

      await dialog.getByLabel("Search workspace members").fill("invalid@address");
      await dialog.getByRole("button", { name: /Invite .* by email/ }).click();
      await dialog.getByRole("alert").getByText("Please enter a valid email address").waitFor();
      check("invalid manual invitation email is rejected accessibly", true);
      await dialog.getByLabel("Search workspace members").fill("");
      const memberChoice = dialog.getByRole("checkbox", { name: `${member.name}, ${member.email}` });
      await memberChoice.waitFor();
      await memberChoice.focus();
      await memberChoice.press("Space");
      check("workspace member selection works from the keyboard", await memberChoice.getAttribute("aria-checked") === "true");

      await page.addScriptTag({ path: path.resolve("frontend/node_modules/axe-core/axe.min.js") });
      const dialogViolations = await dialog.evaluate(async (root) => {
        if (!window.axe) return [{ id: "axe-unavailable", nodes: [] }];
        const results = await window.axe.run(root, {
          runOnly: { type: "tag", values: ["wcag2a", "wcag2aa", "wcag21a", "wcag21aa", "wcag22aa"] },
        });
        return results.violations.map((violation) => ({
          id: violation.id,
          impact: violation.impact,
          nodes: violation.nodes.map((node) => ({ target: node.target, html: node.html, summary: node.failureSummary })),
        }));
      });
      if (dialogViolations.length > 0) console.log(`Create-channel accessibility details: ${JSON.stringify(dialogViolations)}`);
      check("create-channel dialog passes automated WCAG 2.2 A/AA checks", dialogViolations.length === 0, JSON.stringify(dialogViolations));

      let releaseCreate;
      let createStarted;
      const createStartedPromise = new Promise((resolve) => { createStarted = resolve; });
      const createGate = new Promise((resolve) => { releaseCreate = resolve; });
      let createRequests = 0;
      await page.route(`${config.apiUrl}/chat/channels`, async (route) => {
        if (route.request().method() !== "POST") return route.continue();
        createRequests += 1;
        createStarted();
        if (createRequests === 1) {
          await route.fulfill({ status: 503, contentType: "application/json", body: JSON.stringify({ message: "QA channel provider unavailable" }) });
          return;
        }
        await createGate;
        await route.continue();
      });
      try {
        const createResponse = page.waitForResponse((response) => response.url() === `${config.apiUrl}/chat/channels` && response.request().method() === "POST");
        await createButton.click();
        await createStartedPromise;
        await createResponse;
        await dialog.getByRole("alert").getByText("QA channel provider unavailable").waitFor();
        check("provider failure retains the channel draft and selected member", await channelNameInput.inputValue() === `Retry Channel ${run}` && await memberChoice.getAttribute("aria-checked") === "true");

        const retryResponse = page.waitForResponse((response) => response.url() === `${config.apiUrl}/chat/channels` && response.request().method() === "POST");
        await createButton.click();
        const pending = await page.waitForFunction(() => document.querySelector('[role="dialog"] [aria-busy="true"]') !== null).then(() => true).catch(() => false);
        releaseCreate();
        await retryResponse;
        await page.getByRole("button", { name: `Retry Channel ${run}`, exact: true }).waitFor();
        const persistedChannels = await api("GET", "/chat/channels", { as: owner, ws: owner.workspaceId });
        const persisted = persistedChannels.body.find((channel) => channel.name === `Retry Channel ${run}`);
        if (!persisted) throw new Error(`Created channel did not persist: ${describe(persistedChannels)}`);
        const channelInfo = await api("GET", `/chat/info/${encodeURIComponent(persisted.id)}`, { as: owner, ws: owner.workspaceId });
        check("retry creates one channel with its selected theme and member invitation", createRequests === 2 && channelInfo.status === 200 && channelInfo.body.bgGradient?.includes("from-blue-600") && channelInfo.body.pendingMembers.some((record) => record.id === member.id));
        check("create-channel retry exposes a busy state while the request is held", pending);

      const invitationContext = await profile(member);
      try {
        const invitationPage = await invitationContext.newPage();
        invitationPage.errors = [];
        invitationPage.on("pageerror", (error) => invitationPage.errors.push(error.message));
        const acceptanceResponsePromise = invitationPage.waitForResponse((response) => response.url().includes(`/chat/invitations/${encodeURIComponent(persisted.id)}/accept`) && response.request().method() === "POST");
        await invitationPage.goto(`${config.appUrl}/chat?acceptChannel=${encodeURIComponent(persisted.id)}`, { waitUntil: "domcontentloaded" });
        const acceptanceResponse = await acceptanceResponsePromise;
        const acceptanceBody = await acceptanceResponse.json().catch(() => null);
        if (!acceptanceResponse.ok()) throw new Error(`Invitation deep-link request failed: ${acceptanceResponse.status()} ${JSON.stringify(acceptanceBody)}`);
        await invitationPage.getByRole("status").getByText(/Invitation accepted/i).waitFor();
        const acceptedChannels = await api("GET", "/chat/channels", { as: member, ws: owner.workspaceId });
        check("authenticated invitation deep link accepts and persists channel membership", acceptedChannels.status === 200 && acceptedChannels.body.some((channel) => channel.id === persisted.id));
        check("invitation deep-link feedback is announced accessibly", await invitationPage.getByRole("status").isVisible());
        check("invitation deep-link acceptance has no uncaught browser errors", invitationPage.errors.length === 0, invitationPage.errors.join(" | "));
      } finally {
        await invitationContext.close();
      }
      } finally {
        releaseCreate?.();
      }
      check("channel creation journey has no uncaught browser errors", page.errors.length === 0, page.errors.join(" | "));
    } finally {
      await context.close();
    }
  });
}

async function templatesPage() {
  section("Browser: templates gallery");
  await scenario("template search, category filtering, preview and board application", async () => {
    const owner = await register("templatespageowner", { name: "Templates Page Owner" });
    const context = await profile(owner);
    try {
      const page = await context.newPage();
      page.errors = [];
      page.on("pageerror", (error) => page.errors.push(error.message));
      await page.setViewportSize({ width: 1440, height: 900 });
      await page.goto(`${config.appUrl}/templates`, { waitUntil: "domcontentloaded" });
      const search = page.getByRole("textbox", { name: "Search templates" });
      const templateName = "My Tasks Board";
      await page.getByRole("button", { name: templateName, exact: true }).waitFor();
      check("built-in template is available in the gallery", await page.getByRole("button", { name: templateName, exact: true }).isVisible());
      await search.fill("no-template-matches-this-query");
      await page.getByRole("heading", { name: "No templates found" }).waitFor();
      check("unmatched search presents an empty state and recovery action", await page.getByRole("button", { name: "View all templates" }).isVisible());
      await page.getByRole("button", { name: "View all templates" }).click();
      await page.getByRole("button", { name: templateName, exact: true }).waitFor();
      await search.fill("  my tasks  ");
      check("search trims whitespace and matches without case sensitivity", await page.getByRole("button", { name: templateName, exact: true }).isVisible());
      await page.getByRole("button", { name: "Clear template search" }).click();
      check("clear search restores the catalog", await page.getByRole("button", { name: templateName, exact: true }).isVisible());
      await page.getByRole("button", { name: "Browse Project Management templates" }).click();
      check("featured category card selects its category", await page.getByRole("heading", { name: "Project Management Templates" }).count() > 0 && await page.getByRole("button", { name: templateName, exact: true }).isVisible());
      await page.getByRole("button", { name: "All Templates", exact: false }).first().click();
      const previewButton = page.getByRole("button", { name: "Preview", exact: true }).first();
      await previewButton.click();
      const dialog = page.getByRole("dialog", { name: "Template gallery" });
      await dialog.waitFor({ state: "visible" });
      await dialog.getByRole("heading", { name: templateName }).waitFor();
      check("preview exposes selected details through an accessible modal", await dialog.getAttribute("aria-modal") === "true");
      await page.addScriptTag({ path: path.resolve("frontend/node_modules/axe-core/axe.min.js") });
      const dialogAccessibility = await page.evaluate(async () => {
        const result = await window.axe.run(document.querySelector('[role="dialog"]'), { runOnly: { type: "tag", values: ["wcag2a", "wcag2aa", "wcag21a", "wcag21aa", "wcag22aa"] } });
        return result.violations.map(({ id, nodes }) => ({ id, nodes: nodes.length }));
      });
      check("template details dialog passes automated WCAG 2.2 A/AA scan", dialogAccessibility.length === 0, JSON.stringify(dialogAccessibility));
      await page.keyboard.press("Escape");
      await dialog.waitFor({ state: "hidden" });
      check("Escape closes template preview and restores focus", !(await dialog.isVisible()) && await previewButton.evaluate((button) => button === document.activeElement));

      await page.getByRole("button", { name: "Apply", exact: true }).first().click();
      await page.waitForURL(/\/boards\?id=\d+/);
      const boardId = new URL(page.url()).searchParams.get("id");
      const createdBoard = await api("GET", `/boards/${boardId}`, { as: owner, ws: owner.workspaceId });
      const listTitles = Array.isArray(createdBoard.body?.lists) ? createdBoard.body.lists.map((list) => list.title) : [];
      check("template application persists a board and configured columns", createdBoard.status === 200 && createdBoard.body.title === "My Tasks" && ["To Do", "In Progress", "Done"].every((title) => listTitles.includes(title)), describe(createdBoard));

      let failApply = true;
      await page.route(`${config.apiUrl}/boards`, async (route) => {
        if (!failApply || route.request().method() !== "POST") return route.continue();
        failApply = false;
        await route.fulfill({ status: 503, contentType: "application/json", body: JSON.stringify({ message: "Temporary board service failure" }) });
      });
      await page.goto(`${config.appUrl}/templates`, { waitUntil: "domcontentloaded" });
      await page.getByRole("button", { name: templateName, exact: true }).waitFor();
      await page.getByRole("button", { name: "Apply", exact: true }).first().click();
      await page.getByRole("alert").filter({ hasText: /could not be created|Temporary board service failure/i }).waitFor();
      check("board creation failure is surfaced on the gallery", new URL(page.url()).pathname === "/templates");
      await page.getByRole("button", { name: "Apply", exact: true }).first().click();
      await page.waitForURL(/\/boards\?id=\d+/);
      check("failed application can be retried", new URL(page.url()).pathname === "/boards");

      await page.goto(`${config.appUrl}/templates`, { waitUntil: "domcontentloaded" });
      await page.getByRole("button", { name: templateName, exact: true }).waitFor();
      const restricted = await register("templatespagerestricted", { name: "Templates Restricted Member" });
      await join(owner, restricted);
      restricted.workspaceId = owner.workspaceId;
      const roleId = await roleIdOf(owner, "Normal Employee");
      const roles = await api("GET", `/workspaces/${owner.workspaceId}/roles`, { as: owner });
      const employeeRole = roles.body.find((role) => role.id === roleId);
      if (!employeeRole) throw new Error("Normal Employee role fixture is missing");
      const roleUpdate = await api("PATCH", `/workspaces/${owner.workspaceId}/roles/${roleId}`, {
        as: owner,
        body: { permissions: employeeRole.permissions.filter((permission) => permission !== "boards:create") },
      });
      if (roleUpdate.status !== 200) throw new Error(`Could not prepare restricted template role: ${describe(roleUpdate)}`);
      const restrictedContext = await profile(restricted);
      try {
        const restrictedPage = await restrictedContext.newPage();
        await restrictedPage.goto(`${config.appUrl}/templates`, { waitUntil: "domcontentloaded" });
        await restrictedPage.getByRole("button", { name: templateName, exact: true }).waitFor();
        const deniedBoard = await api("POST", "/boards", { as: restricted, ws: owner.workspaceId, body: { title: `Unauthorized template board ${run}` } });
        const applyControls = await restrictedPage.getByRole("button", { name: "Apply", exact: true }).count();
        check("member without boards:create sees preview but no Apply action and API denies board creation", await restrictedPage.getByRole("button", { name: "Preview", exact: true }).first().isVisible() && applyControls === 0 && deniedBoard.status === 403, `${describe(deniedBoard)}; visible apply controls=${applyControls}`);
      } finally {
        await restrictedContext.close();
      }
      await page.addScriptTag({ path: path.resolve("frontend/node_modules/axe-core/axe.min.js") });
      const accessibility = await page.evaluate(async () => {
        const result = await window.axe.run(document.body, { runOnly: { type: "tag", values: ["wcag2a", "wcag2aa", "wcag21a", "wcag21aa", "wcag22aa"] } });
        return result.violations.map(({ id, nodes }) => ({ id, nodes: nodes.map(({ target, failureSummary }) => ({ target, failureSummary })) }));
      });
      check("template gallery passes automated WCAG 2.2 A/AA scan", accessibility.length === 0, JSON.stringify(accessibility));
      for (const width of [320, 375, 390, 430, 768, 1024, 1280, 1440, 1920]) {
        await page.setViewportSize({ width, height: 900 });
        const dimensions = await page.evaluate(() => ({ viewport: document.documentElement.clientWidth, page: document.documentElement.scrollWidth }));
        check(`template gallery has no horizontal overflow at ${width}px`, dimensions.page <= dimensions.viewport, JSON.stringify(dimensions));
      }
      check("template gallery has no uncaught browser errors", page.errors.length === 0, page.errors.join(" | "));
    } finally {
      await context.close();
    }
  });
}

async function adminDashboardPage({ databaseUrl }) {
  section("Browser: operator dashboard");
  await scenario("operator overview, metrics, recovery and navigation", async () => {
    const operator = await register("adminoverviewoperator", { name: "Overview Operator" });
    const { execFileSync } = await import("node:child_process");
    execFileSync("psql", [databaseUrl, "-q", "-v", "ON_ERROR_STOP=1", "-c",
      `UPDATE users SET role = 'Admin' WHERE id = ${Number(operator.id)}`], { stdio: "ignore" });
    const operatorLogin = await api("POST", "/auth/login", { body: { email: operator.email, password: PASSWORD }, ip: operator.ip });
    if (operatorLogin.status !== 200) throw new Error(`Could not issue operator fixture credentials: ${describe(operatorLogin)}`);
    operator.token = operatorLogin.body.access_token;
    const verifiedOperator = await api("GET", "/auth/me", { as: operator });
    if (verifiedOperator.status !== 200 || verifiedOperator.body.role?.toLowerCase() !== "admin") {
      throw new Error(`Admin fixture does not have verified platform access: ${describe(verifiedOperator)}`);
    }
    const context = await browser.newContext({ viewport: { width: 1440, height: 900 } });
    contexts.push(context);
    await context.addInitScript((token) => localStorage.setItem("token", token), operator.token);
    try {
      const page = await context.newPage();
      page.errors = [];
      page.on("pageerror", (error) => page.errors.push(error.message));
      let failInitialStats = true;
      await page.route(`${config.apiUrl}/admin/stats`, async (route) => {
        if (!failInitialStats || route.request().method() !== "GET") return route.continue();
        failInitialStats = false;
        await route.fulfill({ status: 503, contentType: "application/json", body: JSON.stringify({ message: "Temporary overview outage" }) });
      });
      await page.goto(config.adminUrl, { waitUntil: "domcontentloaded" });
      try {
        await page.getByRole("heading", { name: "Platform Overview" }).waitFor({ timeout: 8_000 });
      } catch {
        const state = await page.evaluate(() => ({ path: location.pathname, body: document.body.innerText, token: localStorage.getItem("token") }));
        throw new Error(`Admin route did not authorize the fixture: ${JSON.stringify(state)}`);
      }
      await page.getByRole("alert").filter({ hasText: "Temporary overview outage" }).waitFor();
      check("failed initial stats request is visible and does not render false zero metrics", !(await page.getByText("Responding (database queries succeeded)").isVisible()));
      const statsResponse = await api("GET", "/admin/stats", { as: operator });
      if (statsResponse.status !== 200) throw new Error(`Operator stats request failed: ${describe(statsResponse)}`);
      await page.getByRole("button", { name: "Refresh", exact: true }).click();
      await page.getByText("Responding (database queries succeeded)").waitFor();
      check("retry recovers the server status panel", statsResponse.body.system?.nodeVersion === process.version && statsResponse.body.system?.uptimeSeconds >= 0);
      const visibleCounts = await page.locator("main").innerText();
      check("summary metrics reflect the authoritative server response", [statsResponse.body.users.total, statsResponse.body.workspaces.total, statsResponse.body.tasks.total, `${statsResponse.body.files.storageMB} MB`].every((value) => visibleCounts.includes(String(value))));
      const storageLabel = statsResponse.body.system.storageProvider === "cloudflare-r2" ? "Cloudflare R2" : statsResponse.body.system.storageProvider === "aws-s3" ? "Amazon S3 (or compatible)" : statsResponse.body.system.uploadsEnabled ? "Local disk (development only)" : "Not configured: uploads are disabled";
      check("server status exposes storage readiness and runtime metadata", visibleCounts.includes(storageLabel) && visibleCounts.includes("Node.js") && visibleCounts.includes("Server time"));

      const member = await register("adminoverviewmember", { name: "Non-admin Overview Member" });
      const deniedContext = await browser.newContext();
      contexts.push(deniedContext);
      await deniedContext.addInitScript((token) => localStorage.setItem("token", token), member.token);
      try {
        const deniedPage = await deniedContext.newPage();
        await deniedPage.goto(config.adminUrl, { waitUntil: "domcontentloaded" });
        await deniedPage.getByRole("heading", { name: "Access Denied (403)" }).waitFor();
        check("non-admin is blocked from operator dashboard and stats API", (await api("GET", "/admin/stats", { as: member })).status === 403 && !(await deniedPage.getByRole("heading", { name: "Platform Overview" }).isVisible()));
      } finally {
        await deniedContext.close();
      }

      for (const [label, linkName, href] of [["Themes & Wallpapers", /Themes & Wallpapers/, "/themes"], ["Templates", /Templates/, "/templates"], ["Users", /Users/, "/users"]]) {
        const link = page.locator("main").getByRole("link", { name: linkName });
        await link.click();
        await page.waitForURL(new RegExp(`${href.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}(?:$|\\?)`));
        check(`overview quick action ${label} opens its operator route`, new URL(page.url()).pathname === href);
        await page.goto(config.adminUrl, { waitUntil: "domcontentloaded" });
        await page.getByRole("heading", { name: "Platform Overview" }).waitFor();
      }
      for (const [label, href] of [["Themes & Wallpapers", "/themes"], ["Templates Catalog", "/templates"], ["Users & Roles", "/users"], ["System Settings", "/settings"]]) {
        await page.locator("aside").getByRole("link", { name: new RegExp(label.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")) }).click();
        await page.waitForURL(new RegExp(`${href.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}(?:$|\\?)`));
        check(`sidebar ${label} navigation opens its operator route`, new URL(page.url()).pathname === href);
        await page.goto(config.adminUrl, { waitUntil: "domcontentloaded" });
        await page.getByRole("heading", { name: "Platform Overview" }).waitFor();
      }
      const workspaceLink = page.locator("aside").getByRole("link", { name: "Open Main Workspace" });
      check("main workspace handoff opens a separate workspace tab", await workspaceLink.getAttribute("href") === config.appUrl && await workspaceLink.getAttribute("target") === "_blank");

      await page.addScriptTag({ path: path.resolve("frontend/node_modules/axe-core/axe.min.js") });
      const accessibility = await page.evaluate(async () => {
        const result = await window.axe.run(document.body, { runOnly: { type: "tag", values: ["wcag2a", "wcag2aa", "wcag21a", "wcag21aa", "wcag22aa"] } });
        return result.violations.map(({ id, nodes }) => ({ id, targets: nodes.map(({ target }) => target) }));
      });
      check("operator overview passes automated WCAG 2.2 A/AA scan", accessibility.length === 0, JSON.stringify(accessibility));
      const widths = [320, 375, 390, 430, 768, 1024, 1440, 1920];
      for (const width of widths) {
        await page.setViewportSize({ width, height: 900 });
        const dimensions = await page.evaluate(() => ({ viewport: document.documentElement.clientWidth, page: document.documentElement.scrollWidth }));
        check(`operator overview avoids horizontal overflow at ${width}px`, dimensions.page <= dimensions.viewport, JSON.stringify(dimensions));
      }
      await page.getByRole("button", { name: "Sign out", exact: true }).click();
      await page.getByRole("heading", { name: "Admin Console Sign-in" }).waitFor();
      check("operator dashboard sign-out revokes server credentials and clears local state", (await api("GET", "/auth/me", { as: operator })).status === 401 && await page.evaluate(() => localStorage.getItem("token") === null));
      check("operator overview has no uncaught browser errors", page.errors.length === 0, page.errors.join(" | "));
    } finally {
      await context.close();
    }
  });
}

async function adminUsersPage({ databaseUrl }) {
  section("Browser: operator user management");
  await scenario("operator user search, pagination, role/status changes and recovery", async () => {
    const operator = await register("adminusersoperator", { name: "Admin Users Operator" });
    const target = await register("adminuserstarget", { name: "Operator Target", department: "Research QA" });
    const { execFileSync } = await import("node:child_process");
    execFileSync("psql", [databaseUrl, "-q", "-v", "ON_ERROR_STOP=1", "-c",
      `UPDATE users SET role = 'Admin' WHERE id = ${Number(operator.id)}; INSERT INTO users (name, email, password, role, status, department) SELECT 'ZZ Pagination ' || lpad(sequence::text, 3, '0'), 'zz-pagination-${run}-' || sequence || '@qa.test', 'unused-fixture-password', 'Member', 'Active', 'QA Fixture' FROM generate_series(1, 55) AS rows(sequence)`], { stdio: "ignore" });
    const loginResult = await api("POST", "/auth/login", { body: { email: operator.email, password: PASSWORD }, ip: operator.ip });
    if (loginResult.status !== 200) throw new Error(`Could not issue admin user fixture credentials: ${describe(loginResult)}`);
    operator.token = loginResult.body.access_token;
    const context = await browser.newContext({ viewport: { width: 1440, height: 900 } });
    contexts.push(context);
    await context.addInitScript((token) => localStorage.setItem("token", token), operator.token);
    try {
      const page = await context.newPage();
      page.errors = [];
      page.on("pageerror", (error) => page.errors.push(error.message));
      let failInitialRead = true;
      await page.route((url) => new URL(url).pathname === "/admin/users", async (route) => {
        if (!failInitialRead || route.request().method() !== "GET") return route.continue();
        failInitialRead = false;
        await route.fulfill({ status: 503, contentType: "application/json", body: JSON.stringify({ message: "Temporary directory outage" }) });
      });
      await page.goto(`${config.adminUrl}/users`, { waitUntil: "domcontentloaded" });
      await page.getByRole("heading", { name: "Users", exact: true }).waitFor();
      await page.getByRole("alert").filter({ hasText: "Temporary directory outage" }).waitFor();
      await page.getByText("User list unavailable.").waitFor();
      check("failed directory load is announced without misreporting an empty directory", !(await page.getByText("No users found").isVisible()));
      await page.getByRole("button", { name: "Refresh", exact: true }).click();
      await page.getByRole("row").filter({ hasText: operator.email }).waitFor();
      const initialApi = await api("GET", "/admin/users?page=1&pageSize=50", { as: operator });
      if (initialApi.status !== 200) throw new Error(`Could not read admin user fixtures: ${describe(initialApi)}`);
      check("directory retry loads the first server page and accurate total", initialApi.body.page === 1 && initialApi.body.pageSize === 50 && initialApi.body.items.length === 50 && initialApi.body.total >= 57 && await page.getByText(`1–50 of ${initialApi.body.total} users`).isVisible());
      check("operator cannot change or suspend their own account", await page.getByLabel(`Platform role for ${operator.name}`).isDisabled() && !(await page.getByRole("row").filter({ hasText: operator.email }).getByRole("button", { name: "Suspend", exact: true }).isVisible()));

      await page.getByRole("button", { name: "Next", exact: true }).click();
      await page.getByText("Page 2 of 2").waitFor();
      await page.getByRole("row").filter({ hasText: `zz-pagination-${run}-55@qa.test` }).waitFor();
      check("stable server pagination reaches the final fixture without losing rows", (await api("GET", "/admin/users?page=2&pageSize=50", { as: operator })).body.items.length === initialApi.body.total - 50);
      await page.getByRole("button", { name: "Previous", exact: true }).click();
      await page.getByText("Page 1 of 2").waitFor();

      const search = page.getByRole("textbox", { name: "Search users" });
      await search.fill("Research QA");
      await page.getByText(/1–1 of 1 users/).waitFor();
      check("server search matches the department and returns its user", await page.getByRole("row").filter({ hasText: target.email }).isVisible());
      await search.fill("zz-no-such-admin-user");
      await page.getByText("No users found").waitFor();
      check("no-match search provides an explicit empty state", await page.getByText("Try a different search term.").isVisible());
      await search.fill("");
      await page.getByRole("row").filter({ hasText: target.email }).waitFor();

      const targetRow = () => page.getByRole("row").filter({ hasText: target.email });
      const suspendButton = () => targetRow().getByRole("button", { name: "Suspend", exact: true });
      await suspendButton().click();
      await page.getByRole("heading", { name: "Suspend account?" }).waitFor();
      const suspendDialog = page.getByRole("alertdialog");
      check("suspension confirmation receives focus and an accessible alert dialog name", await suspendDialog.count() === 1 && await suspendDialog.evaluate((dialog) => dialog.contains(document.activeElement)));
      await page.keyboard.press("Escape");
      await suspendDialog.waitFor({ state: "hidden" });
      check("Escape cancels suspension and restores focus to its control", await suspendButton().evaluate((button) => button === document.activeElement));
      await suspendButton().click();
      await page.getByRole("button", { name: "Cancel", exact: true }).click();
      check("canceling suspension leaves the persisted account active", (await api("GET", `/admin/users?search=${encodeURIComponent(target.email)}`, { as: operator })).body.items[0]?.status === "Active");
      await suspendButton().click();
      await page.getByRole("button", { name: "Suspend", exact: true }).last().click();
      await page.getByText(`${target.name} has been suspended.`).waitFor();
      check("confirmed suspension persists and invalidates the target's existing credential", (await api("GET", `/admin/users?search=${encodeURIComponent(target.email)}`, { as: operator })).body.items[0]?.status === "Suspended" && (await api("GET", "/auth/me", { as: target })).status === 401);
      await targetRow().getByRole("button", { name: "Reactivate", exact: true }).click();
      await page.getByText(`${target.name} can sign in again.`).waitFor();
      check("reactivation persists without a confirmation step", (await api("GET", `/admin/users?search=${encodeURIComponent(target.email)}`, { as: operator })).body.items[0]?.status === "Active");

      await targetRow().getByLabel(`Platform role for ${target.name}`).selectOption("Admin");
      await page.getByRole("heading", { name: "Make platform admin?" }).waitFor();
      await page.keyboard.press("Tab");
      await page.keyboard.press("Enter");
      await page.getByText(`${target.name} is now a platform admin.`).waitFor();
      check("confirmed role promotion persists to the platform account", (await api("GET", `/admin/users?search=${encodeURIComponent(target.email)}`, { as: operator })).body.items[0]?.role === "Admin");
      await targetRow().getByLabel(`Platform role for ${target.name}`).selectOption("Member");
      await page.getByRole("heading", { name: "Remove platform admin?" }).waitFor();
      await page.getByRole("button", { name: "Remove admin", exact: true }).click();
      await page.getByText(`${target.name} is now a member.`).waitFor();
      check("confirmed role demotion preserves the workspace account and persists the platform role", (await api("GET", `/admin/users?search=${encodeURIComponent(target.email)}`, { as: operator })).body.items[0]?.role === "Member");

      let failUpdate = true;
      await page.route(`${config.apiUrl}/admin/users/${target.id}`, async (route) => {
        if (!failUpdate || route.request().method() !== "PATCH") return route.continue();
        failUpdate = false;
        await route.fulfill({ status: 503, contentType: "application/json", body: JSON.stringify({ message: "Temporary user update failure" }) });
      });
      await targetRow().getByRole("button", { name: "Suspend", exact: true }).click();
      await page.getByRole("button", { name: "Suspend", exact: true }).last().click();
      await page.getByRole("alert").filter({ hasText: "Temporary user update failure" }).waitFor();
      check("failed mutation reports the error and leaves persisted status unchanged", (await api("GET", `/admin/users?search=${encodeURIComponent(target.email)}`, { as: operator })).body.items[0]?.status === "Active");
      await targetRow().getByRole("button", { name: "Suspend", exact: true }).click();
      await page.getByRole("button", { name: "Suspend", exact: true }).last().click();
      await page.getByText(`${target.name} has been suspended.`).waitFor();
      check("user mutation can be retried after service recovery", (await api("GET", `/admin/users?search=${encodeURIComponent(target.email)}`, { as: operator })).body.items[0]?.status === "Suspended");

      await page.addScriptTag({ path: path.resolve("frontend/node_modules/axe-core/axe.min.js") });
      const accessibility = await page.evaluate(async () => {
        const result = await window.axe.run(document.body, { runOnly: { type: "tag", values: ["wcag2a", "wcag2aa", "wcag21a", "wcag21aa", "wcag22aa"] } });
        return result.violations.map(({ id, nodes }) => ({ id, targets: nodes.map(({ target }) => target) }));
      });
      check("operator user directory passes automated WCAG 2.2 A/AA scan", accessibility.length === 0, JSON.stringify(accessibility));
      for (const width of [320, 375, 390, 430, 768, 1024, 1440, 1920]) {
        await page.setViewportSize({ width, height: 900 });
        const dimensions = await page.evaluate(() => ({ viewport: document.documentElement.clientWidth, page: document.documentElement.scrollWidth }));
        check(`operator user directory avoids page overflow at ${width}px`, dimensions.page <= dimensions.viewport, JSON.stringify(dimensions));
      }
      check("operator user management has no uncaught browser errors", page.errors.length === 0, page.errors.join(" | "));
    } finally {
      await context.close();
    }
  });
}

async function adminSettingsPage({ databaseUrl }) {
  section("Browser: operator system settings");
  await scenario("platform upload policy validation, persistence and recovery", async () => {
    const operator = await register("adminsettingsoperator", { name: "Settings Operator" });
    const { execFileSync } = await import("node:child_process");
    execFileSync("psql", [databaseUrl, "-q", "-v", "ON_ERROR_STOP=1", "-c", `UPDATE users SET role = 'Admin' WHERE id = ${Number(operator.id)}`], { stdio: "ignore" });
    const loginResult = await api("POST", "/auth/login", { body: { email: operator.email, password: PASSWORD }, ip: operator.ip });
    if (loginResult.status !== 200) throw new Error(`Could not issue system-settings operator credential: ${describe(loginResult)}`);
    operator.token = loginResult.body.access_token;
    const context = await browser.newContext({ viewport: { width: 1440, height: 900 } });
    contexts.push(context);
    await context.addInitScript((token) => localStorage.setItem("token", token), operator.token);
    try {
      const page = await context.newPage();
      page.errors = [];
      page.on("pageerror", (error) => page.errors.push(error.message));
      let failLoad = true;
      await page.route((url) => new URL(url).pathname === "/admin/settings", async (route) => {
        if (!failLoad || route.request().method() !== "GET") return route.continue();
        failLoad = false;
        await route.fulfill({ status: 503, contentType: "application/json", body: JSON.stringify({ message: "Temporary settings outage" }) });
      });
      await page.goto(`${config.adminUrl}/settings`, { waitUntil: "domcontentloaded" });
      await page.getByRole("heading", { name: "System Settings" }).waitFor();
      await page.getByRole("alert").filter({ hasText: "Temporary settings outage" }).waitFor();
      check("settings load failure is announced and provides explicit retry", await page.getByRole("button", { name: "Retry loading settings" }).isVisible());
      await page.getByRole("button", { name: "Retry loading settings" }).click();
      await page.getByLabel("Maximum file size (MB)").waitFor();
      const storedInitial = await api("GET", "/admin/settings", { as: operator });
      if (storedInitial.status !== 200) throw new Error(`Could not load operator settings: ${describe(storedInitial)}`);
      check("retry loads persisted upload policy values", Number(await page.getByLabel("Maximum file size (MB)").inputValue()) === storedInitial.body.maxUploadSizeMB && (await page.getByLabel("Allowed file extensions (comma-separated)").inputValue()).split(", ").join(",") === storedInitial.body.allowedExtensions.join(","));

      const member = await register("adminsettingsmember", { name: "Settings Non-Admin" });
      const deniedApi = await api("GET", "/admin/settings", { as: member });
      const deniedContext = await browser.newContext();
      contexts.push(deniedContext);
      await deniedContext.addInitScript((token) => localStorage.setItem("token", token), member.token);
      try {
        const deniedPage = await deniedContext.newPage();
        await deniedPage.goto(`${config.adminUrl}/settings`, { waitUntil: "domcontentloaded" });
        await deniedPage.getByRole("heading", { name: "Access Denied (403)" }).waitFor();
        check("non-admin cannot access settings UI or protected API", deniedApi.status === 403 && !(await deniedPage.getByRole("heading", { name: "System Settings" }).isVisible()));
      } finally {
        await deniedContext.close();
      }

      const size = page.getByLabel("Maximum file size (MB)");
      const extensions = page.getByLabel("Allowed file extensions (comma-separated)");
      await size.fill("251");
      const invalidResponsePromise = page.waitForResponse((response) => response.url() === `${config.apiUrl}/admin/settings` && response.request().method() === "POST", { timeout: 700 }).then(() => true).catch(() => false);
      await page.getByRole("button", { name: "Save upload policy" }).click();
      check("upload limit above 250 MB is blocked by native range validation without a write", await size.evaluate((input) => !input.validity.valid) && !(await invalidResponsePromise));
      await size.fill("0");
      check("zero upload limit is invalid", await size.evaluate((input) => !input.validity.valid));
      await size.fill("64");
      await extensions.fill(" .PDF, png,PDF, webm, ,");

      let failSave = true;
      await page.route((url) => new URL(url).pathname === "/admin/settings", async (route) => {
        if (!failSave || route.request().method() !== "POST") return route.continue();
        failSave = false;
        await route.fulfill({ status: 503, contentType: "application/json", body: JSON.stringify({ message: "Temporary policy save failure" }) });
      });
      await page.getByRole("button", { name: "Save upload policy" }).click();
      await page.getByRole("alert").filter({ hasText: "Temporary policy save failure" }).waitFor();
      check("failed save keeps the draft and leaves persisted policy unchanged", await size.inputValue() === "64" && (await extensions.inputValue()).includes(".PDF") && (await api("GET", "/admin/settings", { as: operator })).body.maxUploadSizeMB === storedInitial.body.maxUploadSizeMB);
      await page.getByRole("button", { name: "Save upload policy" }).click();
      await page.getByRole("status").filter({ hasText: "Upload policy saved" }).waitFor();
      const saved = await api("GET", "/admin/settings", { as: operator });
      check("successful retry persists size and normalized, deduplicated extensions", saved.status === 200 && saved.body.maxUploadSizeMB === 64 && JSON.stringify(saved.body.allowedExtensions) === JSON.stringify(["pdf", "png", "webm"]));
      const allowedUpload = await api("GET", `/files/upload-url?${new URLSearchParams({ filename: "accepted.PDF", contentType: "application/pdf", size: "32" })}`, { as: operator, ws: operator.workspaceId });
      const deniedUpload = await api("GET", `/files/upload-url?${new URLSearchParams({ filename: "blocked.exe", contentType: "application/octet-stream", size: "32" })}`, { as: operator, ws: operator.workspaceId });
      const oversizedUpload = await api("GET", `/files/upload-url?${new URLSearchParams({ filename: "oversized.pdf", contentType: "application/pdf", size: String(65 * 1024 * 1024) })}`, { as: operator, ws: operator.workspaceId });
      check("saved platform policy is enforced by workspace upload authorization", allowedUpload.status === 200 && deniedUpload.status === 400 && oversizedUpload.status === 400, `${describe(allowedUpload)}; ${describe(deniedUpload)}; ${describe(oversizedUpload)}`);

      await page.addScriptTag({ path: path.resolve("frontend/node_modules/axe-core/axe.min.js") });
      const accessibility = await page.evaluate(async () => {
        const result = await window.axe.run(document.body, { runOnly: { type: "tag", values: ["wcag2a", "wcag2aa", "wcag21a", "wcag21aa", "wcag22aa"] } });
        return result.violations.map(({ id, nodes }) => ({ id, targets: nodes.map(({ target }) => target) }));
      });
      check("operator settings pass automated WCAG 2.2 A/AA checks", accessibility.length === 0, JSON.stringify(accessibility));
      for (const width of [320, 375, 390, 430, 768, 1024, 1440, 1920]) {
        await page.setViewportSize({ width, height: 900 });
        const dimensions = await page.evaluate(() => ({ viewport: document.documentElement.clientWidth, page: document.documentElement.scrollWidth }));
        check(`operator settings avoid horizontal overflow at ${width}px`, dimensions.page <= dimensions.viewport, JSON.stringify(dimensions));
      }
      check("operator settings have no uncaught browser errors", page.errors.length === 0, page.errors.join(" | "));
    } finally {
      await context.close();
    }
  });
}

async function adminTemplatesPage({ databaseUrl }) {
  section("Browser: operator template catalog");
  await scenario("operator template creation, validation, authorization, deletion and recovery", async () => {
    const operator = await register("admintemplatesoperator", { name: "Templates Operator" });
    const { execFileSync } = await import("node:child_process");
    execFileSync("psql", [databaseUrl, "-q", "-v", "ON_ERROR_STOP=1", "-c", `UPDATE users SET role = 'Admin' WHERE id = ${Number(operator.id)}`], { stdio: "ignore" });
    const loginResult = await api("POST", "/auth/login", { body: { email: operator.email, password: PASSWORD }, ip: operator.ip });
    if (loginResult.status !== 200) throw new Error(`Could not issue template operator credential: ${describe(loginResult)}`);
    operator.token = loginResult.body.access_token;
    const context = await browser.newContext({ viewport: { width: 1440, height: 900 } });
    contexts.push(context);
    await context.addInitScript((token) => localStorage.setItem("token", token), operator.token);
    try {
      const page = await context.newPage();
      page.errors = [];
      page.on("pageerror", (error) => page.errors.push(error.message));
      let failInitialRead = true;
      await page.route((url) => new URL(url).pathname === "/admin/templates" && url.search === "", async (route) => {
        if (!failInitialRead || route.request().method() !== "GET") return route.continue();
        failInitialRead = false;
        await route.fulfill({ status: 503, contentType: "application/json", body: JSON.stringify({ message: "Temporary template catalog outage" }) });
      });
      await page.goto(`${config.adminUrl}/templates`, { waitUntil: "domcontentloaded" });
      await page.getByRole("heading", { name: "Templates Catalog" }).waitFor();
      await page.getByRole("alert").filter({ hasText: "Temporary template catalog outage" }).waitFor();
      check("failed template list fetch is announced and catalog refresh remains available", await page.getByRole("button", { name: "Refresh" }).isVisible());
      const categories = await api("GET", "/admin/categories", { as: operator });
      const templates = await api("GET", "/admin/templates", { as: operator });
      if (categories.status !== 200 || templates.status !== 200 || !categories.body.some((item) => item.id === "engineering")) throw new Error(`Template seed catalog unavailable: ${describe(categories)} / ${describe(templates)}`);
      await page.getByRole("button", { name: "Refresh" }).click();
      await page.getByRole("heading", { name: "Templates Catalog" }).waitFor();
      await page.getByText("Kanban Sprint Board", { exact: true }).waitFor();
      check("refresh recovers seeded templates and server categories", templates.body.some((item) => item.name === "Kanban Sprint Board") && await page.getByRole("button", { name: "Create Starter Template" }).isVisible());

      const member = await register("admintemplatesmember", { name: "Template Non-Admin" });
      const deniedPost = await api("POST", "/admin/templates", { as: member, body: { name: `Denied ${run}`, category: "engineering", templateConfig: { boardName: "Denied", columns: [{ id: "col-1", title: "Todo", cards: [] }] } } });
      const deniedContext = await browser.newContext();
      contexts.push(deniedContext);
      await deniedContext.addInitScript((token) => localStorage.setItem("token", token), member.token);
      try {
        const deniedPage = await deniedContext.newPage();
        await deniedPage.goto(`${config.adminUrl}/templates`, { waitUntil: "domcontentloaded" });
        await deniedPage.getByRole("heading", { name: "Access Denied (403)" }).waitFor();
        check("non-admin cannot reach template management and API denies template creation", deniedPost.status === 403 && !(await deniedPage.getByRole("button", { name: "Create Starter Template" }).isVisible()));
      } finally {
        await deniedContext.close();
      }

      const openCreate = page.getByRole("button", { name: "Create Starter Template" });
      await openCreate.click();
      const dialog = page.getByRole("dialog", { name: "Create Starter Template" });
      await dialog.waitFor();
      const name = dialog.getByLabel("Template Name");
      const category = dialog.getByLabel("Category");
      const description = dialog.getByLabel("Description");
      const columns = dialog.getByLabel("Default Stage Columns (comma-separated)");
      const gradient = dialog.getByLabel("Banner Gradient (Tailwind classes)");
      check("template form has associated labels, loaded categories and initial focus", await name.evaluate((input) => input === document.activeElement) && (await category.locator("option").count()) >= categories.body.length);
      await page.addScriptTag({ path: path.resolve("frontend/node_modules/axe-core/axe.min.js") });
      const dialogAxe = await dialog.evaluate(async (root) => {
        const result = await window.axe.run(root, { runOnly: { type: "tag", values: ["wcag2a", "wcag2aa", "wcag21a", "wcag21aa", "wcag22aa"] } });
        return result.violations.map(({ id, nodes }) => ({ id, targets: nodes.map(({ target }) => target) }));
      });
      check("template creation dialog passes automated WCAG 2.2 A/AA", dialogAxe.length === 0, JSON.stringify(dialogAxe));

      let createPosts = 0;
      await page.route((url) => new URL(url).pathname === "/admin/templates", async (route) => {
        if (route.request().method() === "POST") createPosts += 1;
        return route.continue();
      });
      await name.fill("   ");
      await dialog.getByRole("button", { name: "Save Template" }).click();
      await page.getByRole("status").filter({ hasText: "Please enter a template name" }).waitFor();
      check("whitespace-only template name is rejected without an API write", createPosts === 0);
      await name.fill(`Acceptance Template ${run}`);
      await description.fill("QA template description");
      await category.selectOption("engineering");
      await columns.fill("Backlog, In Progress, Done");
      await gradient.fill("from-indigo-600 to-violet-800");
      await columns.fill(" , , ");
      await dialog.getByRole("button", { name: "Save Template" }).click();
      await page.getByRole("status").filter({ hasText: "Add at least one column" }).waitFor();
      check("blank comma-separated columns are rejected before submission", createPosts === 0);
      await columns.fill("Backlog, In Progress, Done");

      let failCreate = true;
      let createAttempts = 0;
      await page.route((url) => new URL(url).pathname === "/admin/templates", async (route) => {
        if (route.request().method() !== "POST") return route.continue();
        createAttempts += 1;
        if (!failCreate) return route.continue();
        failCreate = false;
        await route.fulfill({ status: 503, contentType: "application/json", body: JSON.stringify({ message: "Temporary template write outage" }) });
      });
      await dialog.getByRole("button", { name: "Save Template" }).click();
      await page.getByRole("alert").filter({ hasText: "Temporary template write outage" }).waitFor();
      check("failed create retains user draft", await name.inputValue() === `Acceptance Template ${run}` && await columns.inputValue() === "Backlog, In Progress, Done");
      await dialog.getByRole("button", { name: "Save Template" }).click();
      await page.getByText(`Acceptance Template ${run}`, { exact: true }).waitFor();
      const persistedList = await api("GET", "/admin/templates", { as: operator });
      const persisted = persistedList.body.find((item) => item.name === `Acceptance Template ${run}`);
      check("create retry persists template fields and ordered columns exactly once", persistedList.status === 200 && createAttempts === 2 && persistedList.body.filter((item) => item.name === `Acceptance Template ${run}`).length === 1 && persisted?.category === "engineering" && persisted.description === "QA template description" && persisted.templateConfig.columns.map((column) => column.title).join(",") === "Backlog,In Progress,Done", JSON.stringify({ createAttempts, matches: persistedList.body.filter((item) => item.name === `Acceptance Template ${run}`).length, persisted }));

      const deleteButton = page.getByRole("button", { name: `Delete template Acceptance Template ${run}` });
      await deleteButton.click();
      const deleteDialog = page.getByRole("alertdialog", { name: "Delete Starter Template" });
      await deleteDialog.waitFor();
      check("delete confirmation dialog receives keyboard focus", await deleteDialog.evaluate((node) => node.contains(document.activeElement)));
      await page.keyboard.press("Escape");
      await deleteDialog.waitFor({ state: "hidden" });
      check("Escape cancels deletion and restores focus", await deleteButton.evaluate((node) => node === document.activeElement) && (await api("GET", "/admin/templates", { as: operator })).body.some((item) => item.id === persisted.id));
      let failDelete = true;
      await page.route((url) => new URL(url).pathname === `/admin/templates/${encodeURIComponent(persisted.id)}`, async (route) => {
        if (route.request().method() !== "DELETE" || !failDelete) return route.continue();
        failDelete = false;
        await route.fulfill({ status: 503, contentType: "application/json", body: JSON.stringify({ message: "Temporary template delete outage" }) });
      });
      await deleteButton.click();
      await deleteDialog.getByRole("button", { name: "Delete", exact: true }).click();
      await page.getByRole("alert").filter({ hasText: "Temporary template delete outage" }).waitFor();
      check("failed delete preserves the database template", (await api("GET", "/admin/templates", { as: operator })).body.some((item) => item.id === persisted.id));
      await page.getByRole("button", { name: `Delete template Acceptance Template ${run}` }).click();
      await page.getByRole("alertdialog").getByRole("button", { name: "Delete", exact: true }).click();
      await page.getByRole("status").filter({ hasText: "deleted" }).waitFor();
      check("confirmed delete persists and removes template from the catalog", !(await api("GET", "/admin/templates", { as: operator })).body.some((item) => item.id === persisted.id));

      await page.keyboard.press("Tab");
      const catalogAxe = await page.evaluate(async () => {
        const result = await window.axe.run(document.body, { runOnly: { type: "tag", values: ["wcag2a", "wcag2aa", "wcag21a", "wcag21aa", "wcag22aa"] } });
        return result.violations.map(({ id, nodes }) => ({ id, targets: nodes.map(({ target }) => target) }));
      });
      check("operator template catalog passes automated WCAG 2.2 A/AA", catalogAxe.length === 0, JSON.stringify(catalogAxe));
      for (const width of [320, 375, 390, 430, 768, 1024, 1440, 1920]) {
        await page.setViewportSize({ width, height: 900 });
        const dimensions = await page.evaluate(() => ({ viewport: document.documentElement.clientWidth, page: document.documentElement.scrollWidth }));
        check(`operator template catalog avoids horizontal overflow at ${width}px`, dimensions.page <= dimensions.viewport, JSON.stringify(dimensions));
      }
      check("operator template catalog has no uncaught browser errors", page.errors.length === 0, page.errors.join(" | "));
    } finally {
      await context.close();
    }
  });
}

async function adminThemesPage({ databaseUrl }) {
  section("Browser: operator themes and wallpapers");
  await scenario("operator theme and wallpaper tabs, preview, mutations and recovery", async () => {
    const operator = await register("adminthemesoperator", { name: "Themes Operator" });
    const { execFileSync } = await import("node:child_process");
    execFileSync("psql", [databaseUrl, "-q", "-v", "ON_ERROR_STOP=1", "-c", `UPDATE users SET role = 'Admin' WHERE id = ${Number(operator.id)}`], { stdio: "ignore" });
    const loginResult = await api("POST", "/auth/login", { body: { email: operator.email, password: PASSWORD }, ip: operator.ip });
    if (loginResult.status !== 200) throw new Error(`Could not issue themes operator credential: ${describe(loginResult)}`);
    operator.token = loginResult.body.access_token;
    const context = await browser.newContext({ viewport: { width: 1440, height: 900 } });
    contexts.push(context);
    await context.addInitScript((token) => localStorage.setItem("token", token), operator.token);
    try {
      const page = await context.newPage();
      page.errors = [];
      page.on("pageerror", (error) => page.errors.push(error.message));
      let failInitialWallpaperRead = true;
      await page.route((url) => new URL(url).pathname === "/admin/wallpapers", async (route) => {
        if (!failInitialWallpaperRead || route.request().method() !== "GET") return route.continue();
        failInitialWallpaperRead = false;
        await route.fulfill({ status: 503, contentType: "application/json", body: JSON.stringify({ message: "Temporary wallpaper catalog outage" }) });
      });
      await page.goto(`${config.adminUrl}/themes`, { waitUntil: "domcontentloaded" });
      await page.getByRole("heading", { name: "Chat Themes & Wallpapers" }).waitFor();
      await page.getByRole("alert").filter({ hasText: "Temporary wallpaper catalog outage" }).waitFor();
      check("wallpaper load failure is announced while refresh remains available", await page.getByRole("button", { name: "Refresh" }).isVisible());
      const seededWallpapers = await api("GET", "/admin/wallpapers", { as: operator });
      const seededThemes = await api("GET", "/admin/themes", { as: operator });
      if (seededWallpapers.status !== 200 || seededThemes.status !== 200 || !seededWallpapers.body.length || !seededThemes.body.length) throw new Error(`Theme catalogs were not seeded: ${describe(seededWallpapers)} / ${describe(seededThemes)}`);
      await page.getByRole("button", { name: "Refresh" }).click();
      await page.getByRole("heading", { name: seededWallpapers.body[0].name, exact: true }).waitFor();
      check("refresh recovers wallpaper catalog and API-provided defaults", true);

      const member = await register("adminthemesmember", { name: "Theme Non-Admin" });
      const deniedGradient = await api("POST", "/admin/themes", { as: member, body: { name: `Denied ${run}`, gradient: "from-blue-600 to-indigo-900" } });
      const deniedWallpaper = await api("POST", "/admin/wallpapers", { as: member, body: { name: `Denied ${run}`, image: "/calm_ocean_bg.jpg" } });
      const deniedContext = await browser.newContext();
      contexts.push(deniedContext);
      await deniedContext.addInitScript((token) => localStorage.setItem("token", token), member.token);
      try {
        const deniedPage = await deniedContext.newPage();
        await deniedPage.goto(`${config.adminUrl}/themes`, { waitUntil: "domcontentloaded" });
        await deniedPage.getByRole("heading", { name: "Access Denied (403)" }).waitFor();
        check("non-admin is blocked from theme management and both mutation APIs", deniedGradient.status === 403 && deniedWallpaper.status === 403 && !(await deniedPage.getByRole("heading", { name: "Chat Themes & Wallpapers" }).isVisible()));
      } finally {
        await deniedContext.close();
      }

      const wallpaperTab = page.getByRole("button", { name: /Photo Wallpapers/ });
      const gradientTab = page.getByRole("button", { name: /Gradient Themes/ });
      await gradientTab.click();
      await page.getByRole("heading", { name: seededThemes.body[0].name, exact: true }).waitFor();
      check("gradient tab displays persisted default gradient cards", true);
      const addTheme = page.getByRole("button", { name: "Add Theme" });
      await addTheme.click();
      const gradientDialog = page.getByRole("dialog", { name: "Add New Gradient Theme" });
      await gradientDialog.waitFor();
      const gradientName = gradientDialog.getByLabel("Name");
      const gradientValue = gradientDialog.getByLabel("Tailwind gradient stops");
      check("theme dialog labels fields and receives initial focus", await gradientName.evaluate((node) => node === document.activeElement) && await gradientDialog.getByText("Live Card Preview").isVisible());
      await page.addScriptTag({ path: path.resolve("frontend/node_modules/axe-core/axe.min.js") });
      const gradientDialogAxe = await gradientDialog.evaluate(async (root) => {
        const result = await window.axe.run(root, { runOnly: { type: "tag", values: ["wcag2a", "wcag2aa", "wcag21a", "wcag21aa", "wcag22aa"] } });
        return result.violations.map(({ id, nodes }) => ({ id, targets: nodes.map(({ target }) => target) }));
      });
      check("gradient form and live preview pass automated WCAG 2.2 A/AA", gradientDialogAxe.length === 0, JSON.stringify(gradientDialogAxe));
      const gradientSave = gradientDialog.getByRole("button", { name: "Save", exact: true });
      const closeAssetDialog = gradientDialog.getByRole("button", { name: "Close asset dialog" });
      await gradientSave.focus();
      await page.keyboard.press("Tab");
      check("theme dialog Tab wraps from its last to first control", await closeAssetDialog.evaluate((node) => node === document.activeElement));
      await closeAssetDialog.focus();
      await page.keyboard.press("Shift+Tab");
      check("theme dialog Shift+Tab wraps from its first to last control", await gradientSave.evaluate((node) => node === document.activeElement));
      await gradientName.fill(`QA Gradient ${run}`);
      await gradientValue.fill("not-a-tailwind-gradient");
      const invalidGradient = await api("POST", "/admin/themes", { as: operator, body: { name: `Invalid Gradient ${run}`, gradient: "not-a-tailwind-gradient" } });
      check("gradient format is validated by the server before persistence", invalidGradient.status === 400);
      await gradientValue.fill("from-teal-600 via-blue-700 to-indigo-900");
      check("gradient live preview follows form input", await gradientDialog.getByText(`QA Gradient ${run}`, { exact: true }).isVisible());
      await page.keyboard.press("Escape");
      await gradientDialog.waitFor({ state: "hidden" });
      check("Escape cancels the theme draft and restores focus to its opener", await addTheme.evaluate((node) => node === document.activeElement));

      await addTheme.click();
      await gradientDialog.waitFor();
      await gradientName.fill(`QA Gradient ${run}`);
      await gradientValue.fill("from-teal-600 via-blue-700 to-indigo-900");
      let gradientCreateCount = 0;
      let failGradientCreate = true;
      await page.route((url) => new URL(url).pathname === "/admin/themes", async (route) => {
        if (route.request().method() !== "POST") return route.continue();
        gradientCreateCount += 1;
        if (!failGradientCreate) return route.continue();
        failGradientCreate = false;
        await route.fulfill({ status: 503, contentType: "application/json", body: JSON.stringify({ message: "Temporary theme create outage" }) });
      });
      await gradientDialog.getByRole("button", { name: "Save", exact: true }).click();
      await page.getByRole("alert").filter({ hasText: "Temporary theme create outage" }).waitFor();
      check("failed gradient save retains entered preview and draft", await gradientName.inputValue() === `QA Gradient ${run}` && await gradientValue.inputValue() === "from-teal-600 via-blue-700 to-indigo-900");
      await gradientDialog.getByRole("button", { name: "Save", exact: true }).click();
      await page.getByRole("status").filter({ hasText: "Theme added." }).waitFor();
      await gradientDialog.waitFor({ state: "hidden" });
      const savedThemes = await api("GET", "/admin/themes", { as: operator });
      const savedTheme = savedThemes.body.find((theme) => theme.name === `QA Gradient ${run}`);
      check("gradient retry persists category and exact Tailwind gradient once", savedThemes.status === 200 && savedThemes.body.filter((theme) => theme.name === `QA Gradient ${run}`).length === 1 && savedTheme?.gradient === "from-teal-600 via-blue-700 to-indigo-900" && gradientCreateCount === 2, JSON.stringify({ status: savedThemes.status, count: savedThemes.body.filter((theme) => theme.name === `QA Gradient ${run}`).length, savedTheme, gradientCreateCount }));

      if (!savedTheme) throw new Error(`Gradient template was not returned after successful creation: ${JSON.stringify(savedThemes)}`);
      const deleteTheme = page.getByRole("button", { name: `Delete theme QA Gradient ${run}` });
      await deleteTheme.click();
      const gradientDeleteDialog = page.getByRole("alertdialog", { name: "Delete Theme" });
      await gradientDeleteDialog.waitFor();
      await page.keyboard.press("Escape");
      await gradientDeleteDialog.waitFor({ state: "hidden" });
      check("theme deletion Escape leaves persisted theme and restores control focus", await deleteTheme.evaluate((node) => node === document.activeElement) && (await api("GET", "/admin/themes", { as: operator })).body.some((theme) => theme.id === savedTheme.id));
      let failThemeDelete = true;
      await page.route((url) => new URL(url).pathname === `/admin/themes/${encodeURIComponent(savedTheme.id)}`, async (route) => {
        if (route.request().method() !== "DELETE" || !failThemeDelete) return route.continue();
        failThemeDelete = false;
        await route.fulfill({ status: 503, contentType: "application/json", body: JSON.stringify({ message: "Temporary theme deletion outage" }) });
      });
      await deleteTheme.click();
      await gradientDeleteDialog.getByRole("button", { name: "Delete", exact: true }).click();
      await page.getByRole("alert").filter({ hasText: "Temporary theme deletion outage" }).waitFor();
      check("failed theme deletion reports failure and retains the saved theme", (await api("GET", "/admin/themes", { as: operator })).body.some((theme) => theme.id === savedTheme.id));
      await deleteTheme.click();
      await gradientDeleteDialog.getByRole("button", { name: "Delete", exact: true }).click();
      await page.getByRole("status").filter({ hasText: `"QA Gradient ${run}" deleted.` }).waitFor();
      await page.getByRole("heading", { name: `QA Gradient ${run}`, exact: true }).waitFor({ state: "hidden" });
      check("confirmed theme deletion persists", !(await api("GET", "/admin/themes", { as: operator })).body.some((theme) => theme.id === savedTheme.id));

      await wallpaperTab.click();
      await page.getByRole("heading", { name: seededWallpapers.body[0].name, exact: true }).waitFor();
      const addWallpaper = page.getByRole("button", { name: "Add Wallpaper" });
      await addWallpaper.click();
      const wallpaperDialog = page.getByRole("dialog", { name: "Add New Wallpaper" });
      await wallpaperDialog.waitFor();
      const wallpaperName = wallpaperDialog.getByLabel("Name");
      const imageValue = wallpaperDialog.getByLabel("Image URL (https://…) or path in the main app (/…)" );
      await wallpaperName.fill(`QA Wallpaper ${run}`);
      await imageValue.fill("javascript:alert(1)");
      const invalidWallpaper = await api("POST", "/admin/wallpapers", { as: operator, body: { name: `Invalid Wallpaper ${run}`, image: "javascript:alert(1)" } });
      check("unsafe wallpaper schemes are rejected by the server", invalidWallpaper.status === 400);
      await imageValue.fill("/calm_ocean_bg.jpg");
      await wallpaperDialog.getByLabel("Category").fill("QA Nature");
      await wallpaperDialog.getByLabel("Description (Optional)").fill("Local test asset");
      check("wallpaper preview uses the safe local asset and form metadata", await wallpaperDialog.getByRole("img", { name: "Preview" }).getAttribute("src").then((src) => src?.includes("calm_ocean_bg.jpg")) && await wallpaperName.inputValue() === `QA Wallpaper ${run}`);
      let failWallpaperCreate = true;
      await page.route((url) => new URL(url).pathname === "/admin/wallpapers", async (route) => {
        if (route.request().method() !== "POST" || !failWallpaperCreate) return route.continue();
        failWallpaperCreate = false;
        await route.fulfill({ status: 503, contentType: "application/json", body: JSON.stringify({ message: "Temporary wallpaper create outage" }) });
      });
      await wallpaperDialog.getByRole("button", { name: "Save", exact: true }).click();
      await page.getByRole("alert").filter({ hasText: "Temporary wallpaper create outage" }).waitFor();
      check("failed wallpaper save retains image path and entered metadata", await wallpaperName.inputValue() === `QA Wallpaper ${run}` && await imageValue.inputValue() === "/calm_ocean_bg.jpg" && await wallpaperDialog.getByLabel("Category").inputValue() === "QA Nature");
      await wallpaperDialog.getByRole("button", { name: "Save", exact: true }).click();
      await page.getByRole("status").filter({ hasText: "Wallpaper added." }).waitFor();
      await wallpaperDialog.waitFor({ state: "hidden" });
      const savedWallpapers = await api("GET", "/admin/wallpapers", { as: operator });
      const savedWallpaper = savedWallpapers.body.find((wallpaper) => wallpaper.name === `QA Wallpaper ${run}`);
      check("wallpaper creation persists safe path, category and description", savedWallpaper?.image === "/calm_ocean_bg.jpg" && savedWallpaper.category === "QA Nature" && savedWallpaper.desc === "Local test asset");
      const deleteWallpaper = page.getByRole("button", { name: `Delete wallpaper QA Wallpaper ${run}` });
      await deleteWallpaper.click();
      const wallpaperDeleteDialog = page.getByRole("alertdialog", { name: "Delete Wallpaper" });
      await wallpaperDeleteDialog.waitFor();
      await wallpaperDeleteDialog.getByRole("button", { name: "Cancel", exact: true }).click();
      check("wallpaper deletion cancellation preserves persisted image", (await api("GET", "/admin/wallpapers", { as: operator })).body.some((wallpaper) => wallpaper.id === savedWallpaper.id));
      await deleteWallpaper.click();
      await wallpaperDeleteDialog.getByRole("button", { name: "Delete", exact: true }).click();
      await page.getByRole("status").filter({ hasText: `"QA Wallpaper ${run}" deleted.` }).waitFor();
      await page.getByRole("heading", { name: `QA Wallpaper ${run}`, exact: true }).waitFor({ state: "hidden" });
      check("confirmed wallpaper deletion persists", !(await api("GET", "/admin/wallpapers", { as: operator })).body.some((wallpaper) => wallpaper.id === savedWallpaper.id));

      const catalogAxe = await page.evaluate(async () => {
        const result = await window.axe.run(document.body, { runOnly: { type: "tag", values: ["wcag2a", "wcag2aa", "wcag21a", "wcag21aa", "wcag22aa"] } });
        return result.violations.map(({ id, nodes }) => ({ id, targets: nodes.map(({ target }) => target) }));
      });
      check("wallpaper catalog passes automated WCAG 2.2 A/AA", catalogAxe.length === 0, JSON.stringify(catalogAxe));
      await gradientTab.click();
      const gradientCatalogAxe = await page.evaluate(async () => {
        const result = await window.axe.run(document.body, { runOnly: { type: "tag", values: ["wcag2a", "wcag2aa", "wcag21a", "wcag21aa", "wcag22aa"] } });
        return result.violations.map(({ id, nodes }) => ({ id, targets: nodes.map(({ target }) => target) }));
      });
      check("gradient catalog passes automated WCAG 2.2 A/AA", gradientCatalogAxe.length === 0, JSON.stringify(gradientCatalogAxe));
      for (const width of [320, 375, 390, 430, 768, 1024, 1440, 1920]) {
        await page.setViewportSize({ width, height: 900 });
        const dimensions = await page.evaluate(() => ({ viewport: document.documentElement.clientWidth, page: document.documentElement.scrollWidth }));
        check(`operator themes avoid horizontal overflow at ${width}px`, dimensions.page <= dimensions.viewport, JSON.stringify(dimensions));
      }
      check("operator themes have no uncaught browser errors", page.errors.length === 0, page.errors.join(" | "));
    } finally {
      await context.close();
    }
  });
}

export async function runUiSuite(context) {
  fs.mkdirSync(SCREENSHOTS, { recursive: true });
  const engine = process.env.QA_BROWSER ?? "chromium";
  const group = process.env.QA_UI_GROUP ?? "all";
  const browsers = { chromium, firefox, webkit };
  if (!Object.hasOwn(browsers, engine)) throw new Error(`Unknown browser engine: ${engine}`);
  if (!["all", "account", "operator", "verification", "recovery", "reset", "login-controls", "registration-controls", "invite-controls", "settings-controls", "settings-password", "settings-email", "account-notices", "board-access", "boards-page", "documents-page", "files-page", "inbox-page", "meetings-page", "meetings-join-page", "sprints-page", "calendar-page", "chat-unread-sidebar", "chat-page", "chat-calls", "chat-voice-notes", "dashboard-controls", "dashboard-recovery", "roadmap", "calendar", "workspaces-overview", "workspace-settings", "teams-directory", "projects-directory", "project-detail", "reports-page", "templates-page", "admin-dashboard", "admin-users", "admin-settings", "admin-templates", "admin-themes"].includes(group)) throw new Error(`Unknown UI group: ${group}`);
  if (engine !== "chromium" && group === "all") {
    throw new Error("Cross-browser runs require a focused QA_UI_GROUP until media fixtures support the engine");
  }
  mediaPermissions = engine === "chromium" ? ["camera", "microphone"] : [];
  const executablePath = process.env.QA_BROWSER_EXECUTABLE ?? (engine === "chromium" ? config.chrome : undefined);
  browser = await browsers[engine].launch({
    executablePath,
    headless: true,
    args: engine === "chromium" ? ["--use-fake-ui-for-media-stream", "--use-fake-device-for-media-stream", "--disable-dev-shm-usage"] : [],
  });
  try {
    if (group === "chat-calls") {
      await calls();
      await callMedia();
      return;
    }
    if (group === "chat-voice-notes") {
      await voiceNotes();
      return;
    }
    if (group === "board-access") {
      await boardAccessLoss(context);
      return;
    }
    if (group === "boards-page") {
      await boardsPage();
      return;
    }
    if (group === "documents-page") {
      await documentsPage();
      return;
    }
    if (group === "files-page") {
      await filesPage();
      return;
    }
    if (group === "inbox-page") {
      await inboxPage();
      return;
    }
    if (group === "meetings-page") {
      await meetingsPage();
      return;
    }
    if (group === "meetings-join-page") {
      await meetingsJoinPage();
      return;
    }
    if (group === "sprints-page") {
      await sprintsPage();
      return;
    }
    if (group === "calendar-page") {
      await calendarPage();
      return;
    }
    if (group === "chat-unread-sidebar") {
      await chatUnreadSidebar();
      return;
    }
    if (group === "chat-page") {
      await chatPage();
      return;
    }
    if (group === "settings-controls") {
      await settingsPassword();
      await settingsEmail();
      await settingsDeletion();
      await settingsPreferences();
      return;
    }
    if (group === "account-notices") {
      await accountNotices();
      return;
    }
    if (group === "dashboard-controls") {
      await dashboardRoadmap();
      await dashboardCalendar();
      await dashboardVisibility();
      await dashboardWorkspaceSwitch();
      await dashboardNavigation();
      await dashboardPreviews();
      await serverRendered(context);
      return;
    }
    if (group === "dashboard-recovery") {
      await serverRendered(context);
      return;
    }
    if (group === "settings-password") {
      await settingsPassword();
      return;
    }
    if (group === "settings-email") {
      await settingsEmail();
      return;
    }
    if (group === "invite-controls") {
      await inviteControls(context);
      return;
    }
    if (group === "registration-controls") {
      await registrationControls();
      return;
    }
    if (group === "login-controls") {
      await loginControls();
      return;
    }
    if (group === "reset") {
      await resetPage();
      return;
    }
    if (group === "recovery") {
      await recoveryPage();
      return;
    }
    if (group === "verification") {
      await verifyEmailPage(context);
      return;
    }
    if (group === "operator") {
      await adminConsole(context);
      return;
    }
    if (group === "calendar") {
      await dashboardCalendar();
      return;
    }
    if (group === "workspaces-overview") {
      await workspacesOverview();
      return;
    }
    if (group === "workspace-settings") {
      await workspaceSettings();
      return;
    }
    if (group === "teams-directory") {
      await teamsDirectory();
      return;
    }
    if (group === "projects-directory") {
      await projectsDirectory();
      return;
    }
    if (group === "project-detail") {
      await projectDetail();
      return;
    }
    if (group === "reports-page") {
      await reportsPage();
      return;
    }
    if (group === "templates-page") {
      await templatesPage();
      return;
    }
    if (group === "admin-dashboard") {
      await adminDashboardPage(context);
      return;
    }
    if (group === "admin-users") {
      await adminUsersPage(context);
      return;
    }
    if (group === "admin-settings") {
      await adminSettingsPage(context);
      return;
    }
    if (group === "admin-templates") {
      await adminTemplatesPage(context);
      return;
    }
    if (group === "admin-themes") {
      await adminThemesPage(context);
      return;
    }
    if (group === "roadmap") {
      await dashboardRoadmap();
      return;
    }
    await signUpAndVerify();
    await activeSessionExpiry(context);
    await passwordRecovery(context);
    await invites();
    if (group === "account") {
      await serverRendered(context);
      await adminConsole(context);
      return;
    }
    await chat();
    await calls();
    await callMedia();
    await voiceNotes();
    await phone();
    await work();
    await dashboardRoadmap();
    await dashboardCalendar();
    await outages();
    await serverRendered(context);
    await timeZones();
    await adminConsole(context);
  } finally {
    await Promise.allSettled(contexts.map((c) => c.close()));
    await browser.close();
  }
}
