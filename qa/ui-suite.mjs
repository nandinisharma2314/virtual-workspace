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

    await aPage.getByRole("button", { name: /general/i }).first().click();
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
      await page.getByRole("button", { name: "Join call" }).click();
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
    await bPage.getByRole("button", { name: "Mute", exact: true }).first().click();
    check("mute stops the microphone", await senderSilent(bPage, "audio"));
    await bPage.getByRole("button", { name: "Unmute" }).first().click();
    check("unmute turns it back on", !(await senderSilent(bPage, "audio")));
    await bPage.getByRole("button", { name: "Turn camera off" }).first().click();
    check("camera off stops the video", await senderSilent(bPage, "video"));
    await bPage.getByRole("button", { name: "Turn camera on" }).first().click();
    check("camera on turns it back on", !(await senderSilent(bPage, "video")));

    // Someone leaves; the others carry on.
    await cPage.getByRole("button", { name: "Leave call" }).last().click();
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
    const row = page.getByRole("button", { name: /general/i }).first();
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
    const member = await register("teamsdirectorymember", { name: "Directory Member" });
    const removable = await register("teamsdirectoryremovable", { name: "Directory Removable" });
    const restricted = await register("teamsdirectoryrestricted", { name: "Directory Restricted" });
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
      body: { title: taskTitle, projectId: created.body.id, status: "in_progress", priority: "high", dueDate: dueDateKey },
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
      await page.getByRole("button", { name: "Settings" }).click();
      await page.getByLabel("Project Name").fill(`Updated Detail Project ${run}`);
      await page.getByLabel("Description").fill("Updated from the project detail settings page");
      await page.getByRole("button", { name: "Save Changes" }).click();
      await visible(page, "Project settings saved");
      const afterUpdate = await api("GET", `/projects/${created.body.id}`, { as: owner, ws: owner.workspaceId });
      check("project settings save persists the edited fields", afterUpdate.status === 200 && afterUpdate.body.name === `Updated Detail Project ${run}` && afterUpdate.body.description === "Updated from the project detail settings page");

      await page.getByRole("button", { name: "Board" }).click();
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

      await page.getByRole("button", { name: "List" }).click();
      const taskRow = page.locator("tr").filter({ hasText: taskTitle });
      await taskRow.waitFor();
      check("project List shows the dated task with its current status", await taskRow.getByText("In Progress", { exact: true }).isVisible());
      await page.getByLabel("Filter by status").selectOption("review");
      check("project List status filter excludes nonmatching tasks", await page.getByText("No tasks found", { exact: true }).isVisible());
      await page.getByLabel("Filter by status").selectOption("all");
      const completionResponse = page.waitForResponse((response) => response.url() === `${config.apiUrl}/tasks/${taskFixture.body.id}` && response.request().method() === "PATCH");
      await taskRow.getByRole("button", { name: `Mark ${taskTitle} as done` }).click();
      const completionResult = await completionResponse;
      const completedTask = await api("GET", `/tasks/${taskFixture.body.id}`, { as: owner, ws: owner.workspaceId });
      check("List completion request succeeds and persists the project task", completionResult.ok() && completedTask.status === 200 && completedTask.body.status === "done", `PATCH ${completionResult.status()}; ${describe(completedTask)}`);

      await page.getByRole("button", { name: "Calendar" }).click();
      const calendarTask = page.getByRole("button", { name: taskTitle, exact: true });
      await calendarTask.waitFor();
      check("project Calendar places the task on its date-only deadline", await calendarTask.isVisible());
      await page.getByRole("button", { name: "Next month" }).click();
      await page.getByRole("button", { name: "Next month" }).click();
      check("project Calendar month navigation excludes an event outside the visible month and adjacent days", await calendarTask.count() === 0);
      await page.getByRole("button", { name: "Previous month" }).click();
      await page.getByRole("button", { name: "Previous month" }).click();
      await calendarTask.waitFor();

      await page.getByRole("button", { name: "Timeline" }).click();
      check("project Timeline plots the task within its current date window", await page.getByTitle(taskTitle, { exact: true }).isVisible());

      await page.getByRole("button", { name: "Reports" }).click();
      const reportTotal = page.getByText("Total Tasks", { exact: true }).locator("..");
      const reportTotalText = await reportTotal.innerText();
      check("project report total matches both tasks persisted in this project", reportTotalText.trim().split(/\s+/).at(-1) === "2", reportTotalText);
      const reportDownload = page.waitForEvent("download");
      await page.getByRole("button", { name: "Export CSV" }).click();
      const downloadedReport = await reportDownload;
      const csvPath = await downloadedReport.path();
      const reportCsv = csvPath ? fs.readFileSync(csvPath, "utf8") : "";
      check("project CSV export matches the persisted task rows", reportCsv.includes(`${taskTitle},Done,high`) && reportCsv.includes(`${updatedTaskTitle},In Progress,high`));

      await page.getByRole("button", { name: "Board" }).click();
      const boardTaskCard = page.getByRole("button", { name: new RegExp(updatedTaskTitle) });
      const dragStatusUpdate = page.waitForResponse((response) => {
        if (response.url() !== `${config.apiUrl}/tasks/${createdThroughBoard.id}` || response.request().method() !== "PATCH") return false;
        try { return response.request().postDataJSON().status === "done"; } catch { return false; }
      });
      await boardTaskCard.dragTo(page.getByRole("heading", { name: "Done", exact: true }));
      const dragResponse = await dragStatusUpdate;
      const draggedTask = await api("GET", `/tasks/${createdThroughBoard.id}`, { as: owner, ws: owner.workspaceId });
      check("Board drag and drop moves the task and persists its status", dragResponse.ok() && draggedTask.status === 200 && draggedTask.body.status === "done");

      await page.getByRole("button", { name: "Files" }).click();
      await page.getByText("No files in this project yet.", { exact: true }).waitFor();
      check("project Files view scopes the empty state to this project", await page.getByRole("textbox", { name: "Search files" }).isVisible());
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

export async function runUiSuite(context) {
  fs.mkdirSync(SCREENSHOTS, { recursive: true });
  const engine = process.env.QA_BROWSER ?? "chromium";
  const group = process.env.QA_UI_GROUP ?? "all";
  const browsers = { chromium, firefox, webkit };
  if (!Object.hasOwn(browsers, engine)) throw new Error(`Unknown browser engine: ${engine}`);
  if (!["all", "account", "operator", "verification", "recovery", "reset", "login-controls", "registration-controls", "invite-controls", "settings-controls", "settings-password", "settings-email", "account-notices", "board-access", "dashboard-controls", "dashboard-recovery", "roadmap", "calendar", "workspaces-overview", "workspace-settings", "teams-directory", "projects-directory", "project-detail"].includes(group)) throw new Error(`Unknown UI group: ${group}`);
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
    if (group === "board-access") {
      await boardAccessLoss(context);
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
