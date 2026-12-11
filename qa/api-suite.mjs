// HTTP and socket checks against the running API: what real users do, and how they break it.
// Every group below started from a problem found in manual QA; see README.md.
import { execFileSync } from "node:child_process";
import {
  api, check, config, connect, describe, disconnectedWithin, join, login, nextClientIp, nextEvent, PASSWORD, register,
  roleIdOf, run, scenario, section, signToken, sleep, tokenFromLink, waitForLink,
} from "./lib.mjs";

const general = (u) => `c-general-ws-${u.workspaceId}`;
const dmId = (a, b) => `dm-${Math.min(a.id, b.id)}-${Math.max(a.id, b.id)}`;
const PIXEL =
  "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==";

/** Expects a status; returns the response so a scenario can carry on. */
function expectStatus(name, res, status) {
  check(`${name} → ${status}`, res.status === status, describe(res));
  return res;
}

/** Makes a person a platform admin directly in the test database. */
function promoteToPlatformAdmin(databaseUrl, user) {
  execFileSync("psql", [databaseUrl, "-q", "-v", "ON_ERROR_STOP=1", "-c", `UPDATE users SET role = 'Admin' WHERE id = ${Number(user.id)}`], {
    stdio: "ignore",
  });
}

async function accounts({ jwtSecret }) {
  section("Accounts and sessions");
  await scenario("sign-up", async () => {
    const email = `qa_signup_${run}@qa.test`;
    const body = { name: "Signup", email, password: PASSWORD };
    expectStatus("name of only spaces", await api("POST", "/auth/register", { body: { ...body, name: "   " }, ip: nextClientIp() }), 400);
    expectStatus("invalid email", await api("POST", "/auth/register", { body: { ...body, email: "nope" }, ip: nextClientIp() }), 400);
    expectStatus("password over 72 bytes", await api("POST", "/auth/register", { body: { ...body, password: "é".repeat(40) }, ip: nextClientIp() }), 400);

    const created = expectStatus("valid sign-up", await api("POST", "/auth/register", { body, ip: nextClientIp() }), 201);
    check("new account is not verified yet", created.body.user.emailVerified === false, describe(created));
    expectStatus("same email again", await api("POST", "/auth/register", { body, ip: nextClientIp() }), 409);

    const link = await waitForLink(email, "/verify-email");
    check("verification email is sent", Boolean(link));
    expectStatus("wrong verification token", await api("POST", "/auth/verify-email", { body: { token: "nope" }, ip: nextClientIp() }), 400);
    expectStatus("verify from the emailed link", await api("POST", "/auth/verify-email", { body: { token: tokenFromLink(link) }, ip: nextClientIp() }), 200);
    const me = await api("GET", "/auth/me", { as: { token: created.body.access_token } });
    check("address is verified afterwards", me.body.emailVerified === true, describe(me));
  });

  await scenario("sessions", async () => {
    const u = await register("session");
    expectStatus("session refresh", await api("POST", "/auth/refresh", { as: u }), 200);
    expectStatus("garbage token", await api("GET", "/auth/me", { as: { token: "abc.def.ghi" } }), 401);
    const forged = signToken({ sub: u.id, email: u.email }, "not-the-secret");
    expectStatus("token signed with another secret", await api("GET", "/auth/me", { as: { token: forged } }), 401);
    const badSub = signToken({ sub: "1 OR 1=1", exp: Math.floor(Date.now() / 1000) + 600 }, jwtSecret);
    expectStatus("valid signature with a non-numeric user", await api("GET", "/auth/me", { as: { token: badSub } }), 401);
    const hugeSub = signToken({ sub: 99999999999, exp: Math.floor(Date.now() / 1000) + 600 }, jwtSecret);
    expectStatus("valid signature with an out-of-range user", await api("GET", "/auth/me", { as: { token: hugeSub } }), 401);
    expectStatus("no token", await api("GET", "/workspaces"), 401);

    await sleep(1100);
    const changed = await api("PUT", "/auth/password", { as: u, body: { currentPassword: PASSWORD, newPassword: "Changed-pass-456!" } });
    expectStatus("change password", changed, 200);
    await sleep(1100);
    expectStatus("old session after password change", await api("GET", "/auth/me", { as: u }), 401);
    expectStatus("old password", await login(u), 401);
    expectStatus("new password", await login(u, "Changed-pass-456!"), 200);
  });

  await scenario("sign-in lockout", async () => {
    const u = await register("lockout");
    let wrong = 0;
    // Every attempt comes from a different address, as in a distributed attack.
    for (let i = 0; i < 10; i += 1) {
      const res = await login(u, "wrong-password", nextClientIp());
      if (res.status === 401) wrong += 1;
    }
    check("10 wrong passwords from different addresses → 401", wrong === 10, `${wrong}/10`);
    const locked = await login(u, PASSWORD, nextClientIp());
    expectStatus("correct password while locked", locked, 429);
    check("lockout message is readable", /try again/i.test(String(locked.body?.message)) && !/Throttler/.test(locked.text), locked.text);
  });

  await scenario("per-address limit", async () => {
    const u = await register("ratelimit");
    const ip = nextClientIp();
    let limited = null;
    for (let i = 0; i < 15 && !limited; i += 1) {
      const res = await login({ email: `nobody_${i}_${run}@qa.test` }, "x", ip);
      if (res.status === 429) limited = res;
    }
    check("repeated sign-ins from one address are limited", Boolean(limited));
    check("limit message is readable", limited && !/Throttler/.test(limited.text), limited?.text);
    expectStatus("another address is not affected", await login(u), 200);
  });

  await scenario("changing email", async () => {
    const u = await register("mover");
    const newEmail = `qa_moved_${run}@qa.test`;
    expectStatus("wrong password", await api("PUT", "/auth/email", { as: u, body: { email: newEmail, currentPassword: "wrong" } }), 401);
    expectStatus("request change", await api("PUT", "/auth/email", { as: u, body: { email: newEmail, currentPassword: PASSWORD } }), 200);
    const pending = await api("GET", "/auth/me", { as: u });
    check("old address stays until confirmed", pending.body.email === u.email && pending.body.pendingEmail === newEmail, describe(pending));
    expectStatus("new address can't sign in yet", await login({ email: newEmail, ip: u.ip }), 401);
    const link = await waitForLink(newEmail, "/verify-email");
    check("confirmation goes to the new address", Boolean(link));
    expectStatus("confirm", await api("POST", "/auth/verify-email", { body: { token: tokenFromLink(link) }, ip: nextClientIp() }), 200);
    expectStatus("new address signs in", await login({ email: newEmail, ip: u.ip }), 200);
  });

  await scenario("password reset", async () => {
    const u = await register("forgot");
    const res = await api("POST", "/auth/forgot-password", { body: { email: u.email }, ip: nextClientIp() });
    check("forgot password answers", res.status < 300, describe(res));
    const unknown = await api("POST", "/auth/forgot-password", { body: { email: `nobody_${run}@qa.test` }, ip: nextClientIp() });
    check("unknown address gets the same answer", unknown.status === res.status && unknown.text === res.text, describe(unknown));
    expectStatus("malformed recovery email is rejected",
      await api("POST", "/auth/forgot-password", { body: { email: "invalid-email" }, ip: nextClientIp() }), 400);
    const recoveryIp = nextClientIp();
    const statuses = [];
    for (let attempt = 0; attempt < 6; attempt++) {
      const limited = await api("POST", "/auth/forgot-password", {
        body: { email: `rate_${run}@qa.test` }, ip: recoveryIp,
      });
      statuses.push(limited.status);
    }
    check("password recovery allows five requests per IP per minute",
      statuses.join(",") === "200,200,200,200,200,429", statuses.join(","));
    const link = await waitForLink(u.email, "reset-password");
    check("reset email is sent", Boolean(link));
    const reset = await api("POST", "/auth/reset-password", { body: { token: tokenFromLink(link), password: "Reset-pass-789!" }, ip: nextClientIp() });
    check("reset works", reset.status < 300, describe(reset));
    expectStatus("new password signs in", await login(u, "Reset-pass-789!"), 200);
    const again = await api("POST", "/auth/reset-password", { body: { token: tokenFromLink(link), password: "Reset-again-789!" }, ip: nextClientIp() });
    check("reset link works only once", again.status >= 400 && again.status < 500, describe(again));
  });
}

async function invitations() {
  section("Invitations");
  await scenario("invite take-over", async () => {
    const company = await register("company");
    const squatter = await register("squatter");
    const invite = await api("POST", `/workspaces/${company.workspaceId}/invites`, {
      as: company,
      body: { email: squatter.email, roleId: await roleIdOf(company, "Admin") },
    });
    expectStatus("invite an existing account", invite, 201);
    check("invitation stays pending", invite.body.status === "pending", describe(invite));
    const list = await api("GET", "/workspaces", { as: squatter });
    check("the account is not added", !list.body.some((w) => w.id === company.workspaceId), describe(list));
    expectStatus("no access to the workspace", await api("GET", "/tasks", { as: squatter, ws: company.workspaceId }), 403);
    const mine = await api("GET", "/workspaces/invites/mine", { as: squatter });
    check("unverified accounts see no invitations", Array.isArray(mine.body) && mine.body.length === 0, describe(mine));

    const emailed = await waitForLink(squatter.email, "/invite/");
    check("the invitation is emailed", Boolean(emailed));
    const verifyLink = await waitForLink(squatter.email, "/verify-email");
    await api("POST", "/auth/verify-email", { body: { token: tokenFromLink(verifyLink) }, ip: nextClientIp() });
    const verified = await api("GET", "/workspaces/invites/mine", { as: squatter });
    check("verified accounts see it in the app", verified.body.some?.((i) => i.workspaceId === company.workspaceId), describe(verified));

    const channel = await api("POST", `/chat/members/${general(company)}`, { as: company, ws: company.workspaceId, body: { email: (await register("stranger")).email } });
    check("adding a stranger to a channel doesn't add them to the workspace", channel.status >= 400 || channel.body?.status !== "accepted", describe(channel));
  });

  await scenario("invite links", async () => {
    const owner = await register("inviter");
    const email = `qa_invitee_${run}@qa.test`;
    const roleId = await roleIdOf(owner, "Normal Employee");
    const first = await api("POST", `/workspaces/${owner.workspaceId}/invites`, { as: owner, body: { email, roleId } });
    const second = await api("POST", `/workspaces/${owner.workspaceId}/invites`, { as: owner, body: { email, roleId } });
    check("resending keeps the first link working", first.body.token && first.body.token === second.body.token, describe(second));
    const days = (new Date(first.body.expiresAt).getTime() - Date.now()) / 86_400_000;
    check("invitations last 7 days", days > 6.99 && days <= 7.01, first.body.expiresAt);

    const summary = await api("GET", `/workspaces/invites/${first.body.token}/summary`, { ip: nextClientIp() });
    check("signed-out page can show workspace and inviter", summary.status === 200 && summary.body.workspaceName && summary.body.inviterName, describe(summary));
    expectStatus("summary of a bad token", await api("GET", "/workspaces/invites/nope/summary", { ip: nextClientIp() }), 404);

    const outsider = await register("outsider");
    const wrong = await api("POST", "/workspaces/invites/accept", { as: outsider, body: { token: first.body.token } });
    check("someone else can't accept", wrong.status === 403 || wrong.status === 400, describe(wrong));

    const noAccount = `qa_badlink_${run}@qa.test`;
    expectStatus("sign-up with a bad link", await api("POST", "/auth/register", { body: { name: "Bad", email: noAccount, password: PASSWORD, inviteToken: "nope" }, ip: nextClientIp() }), 404);
    expectStatus("…creates no account", await login({ email: noAccount, ip: nextClientIp() }), 401);

    const joined = await api("POST", "/auth/register", { body: { name: "Invitee", email, password: PASSWORD, inviteToken: first.body.token }, ip: nextClientIp() });
    expectStatus("sign-up through the link", joined, 201);
    check("joins the inviting workspace", joined.body.activeWorkspaceId === owner.workspaceId, describe(joined));
    check("the link proves the address", joined.body.user?.emailVerified === true, describe(joined));
    const reuse = await api("POST", "/workspaces/invites/accept", { as: { token: joined.body.access_token }, body: { token: first.body.token } });
    check("a used link can't be accepted again", reuse.status >= 400, describe(reuse));

    expectStatus("inviting yourself", await api("POST", `/workspaces/${owner.workspaceId}/invites`, { as: owner, body: { email: owner.email, roleId } }), 400);
    expectStatus("inviting a member", await api("POST", `/workspaces/${owner.workspaceId}/invites`, { as: owner, body: { email, roleId } }), 409);
  });

  await scenario("invitation limits", async () => {
    const spammer = await register("spammer");
    const roleId = await roleIdOf(spammer, "Normal Employee");
    let accepted = 0;
    let limited = null;
    for (let i = 0; i < 25 && !limited; i += 1) {
      const res = await api("POST", `/workspaces/${spammer.workspaceId}/invites`, { as: spammer, body: { email: `qa_spam${i}_${run}@qa.test`, roleId } });
      if (res.status === 201) accepted += 1;
      if (res.status === 429) limited = res;
    }
    check("invitations per person are limited (20 an hour)", accepted === 20 && limited, `accepted ${accepted}`);
  });
}

async function ownership() {
  section("Ownership and leaving");
  await scenario("transfer and leave", async () => {
    const owner = await register("oldowner");
    const heir = await register("heir");
    const leaver = await register("leaver");
    await join(owner, heir, "Manager");
    await join(owner, leaver);
    const task = await api("POST", "/tasks", { as: owner, ws: owner.workspaceId, body: { title: "Leaver's task", assigneeId: leaver.id } });

    expectStatus("owner can't leave", await api("POST", `/workspaces/${owner.workspaceId}/leave`, { as: owner }), 400);
    expectStatus("a member can't transfer", await api("POST", `/workspaces/${owner.workspaceId}/transfer-ownership`, { as: heir, body: { userId: heir.id } }), 403);
    expectStatus("transfer to a stranger", await api("POST", `/workspaces/${owner.workspaceId}/transfer-ownership`, { as: owner, body: { userId: 2147483647 } }), 400);
    expectStatus("transfer", await api("POST", `/workspaces/${owner.workspaceId}/transfer-ownership`, { as: owner, body: { userId: heir.id } }), 201);
    const ws = await api("GET", `/workspaces/${owner.workspaceId}`, { as: heir });
    check("the new owner owns it", ws.body.ownerId === heir.id, describe(ws));
    expectStatus("the old owner keeps access", await api("GET", "/tasks", { as: owner, ws: owner.workspaceId }), 200);

    expectStatus("leave", await api("POST", `/workspaces/${owner.workspaceId}/leave`, { as: leaver }), 201);
    expectStatus("no access after leaving", await api("GET", "/tasks", { as: leaver, ws: owner.workspaceId }), 403);
    const after = await api("GET", `/tasks/${task.body.id}`, { as: owner, ws: owner.workspaceId });
    check("their open task is unassigned", after.body.assigneeId === null, describe(after));
  });
}

async function realtime({ databaseUrl }) {
  section("Live chat access");
  await scenario("cut-offs", async () => {
    const admin = await register("platformadmin");
    promoteToPlatformAdmin(databaseUrl, admin);
    const owner = await register("host");
    const removed = await register("removed");
    const suspended = await register("suspended");
    const changed = await register("changed");
    const deleted = await register("deleted");
    for (const u of [removed, suspended, changed, deleted]) await join(owner, u, "Manager");
    const room = general(owner);
    const sockets = await Promise.all([owner, removed, suspended, changed, deleted].map((u) => connect(u)));
    const [host, removedS, suspendedS, changedS, deletedS] = sockets;
    for (const s of sockets) await s.emitWithAck("join_channel", { channelId: room });

    const seen = nextEvent(removedS, "chat_message", (m) => m.text === "before");
    await host.emitWithAck("send_message", { text: "before", channelId: room });
    check("members get live messages", Boolean(await seen));

    const heardRemoved = nextEvent(removedS, "chat_message", (m) => m.text === "after", 1500);
    const goneSuspended = disconnectedWithin(suspendedS);
    const goneChanged = disconnectedWithin(changedS);
    const goneDeleted = disconnectedWithin(deletedS);
    await api("DELETE", `/workspaces/${owner.workspaceId}/members/${removed.id}`, { as: owner });
    const suspend = await api("PATCH", `/admin/users/${suspended.id}`, { as: admin, body: { status: "Suspended" } });
    check("platform suspension", suspend.status === 200, describe(suspend));
    await api("PUT", "/auth/password", { as: changed, body: { currentPassword: PASSWORD, newPassword: "Changed-pass-456!" } });
    await api("DELETE", "/auth/me", { as: deleted });
    check("suspended user's socket is closed", await goneSuspended);
    check("password change closes old sockets", await goneChanged);
    check("deleted user's socket is closed", await goneDeleted);
    await host.emitWithAck("send_message", { text: "after", channelId: room });
    check("removed member hears nothing more", (await heardRemoved) === null);
    expectStatus("suspended user can't use the API", await api("GET", "/auth/me", { as: suspended }), 401);
    sockets.forEach((s) => s.disconnect());
  });

  await scenario("unread and DMs", async () => {
    const a = await register("dmsender");
    const b = await register("dmreader");
    await join(a, b, "Manager");
    const dm = dmId(a, b);
    const sa = await connect(a);
    const sb = await connect(b);
    const activity = nextEvent(sb, "conversation_activity");
    await sa.emitWithAck("send_message", { text: "ping", channelId: dm });
    const event = await activity;
    check("DM recipient hears about it without opening the chat", event?.channelId === dm && event?.isDirect === true, JSON.stringify(event));
    check("the alert has sender and preview", event?.senderName === a.name && event?.preview === "ping", JSON.stringify(event));

    const people = await api("GET", "/chat/direct-message-users", { as: b, ws: a.workspaceId });
    check("DM unread count", people.body.find((p) => p.id === a.id)?.unreadCount === 1, describe(people));
    expectStatus("mark read", await api("POST", `/chat/channels/${dm}/read`, { as: b, ws: a.workspaceId }), 201);
    const after = await api("GET", "/chat/direct-message-users", { as: b, ws: a.workspaceId });
    check("unread count clears", after.body.find((p) => p.id === a.id)?.unreadCount === 0, describe(after));

    await sa.emitWithAck("send_message", { text: "channel news", channelId: general(a) });
    const channels = await api("GET", "/chat/channels", { as: b, ws: a.workspaceId });
    check("channel unread count", channels.body.find((c) => c.id === general(a))?.unreadCount >= 1, describe(channels));

    sb.disconnect();
    await sleep(300);
    await sa.emitWithAck("send_message", { text: "are you there?", channelId: dm });
    await sleep(300);
    const notes = await api("GET", "/user-notifications", { as: b, ws: a.workspaceId });
    check("offline recipient gets a notification", notes.body.some?.((n) => n.content.includes("are you there?")), describe(notes));
    sa.disconnect();
  });

  await scenario("message content", async () => {
    const u = await register("sender");
    const s = await connect(u);
    const room = general(u);
    const empty = await s.emitWithAck("send_message", { text: "   ", channelId: room });
    check("blank message refused", empty?.ok === false, JSON.stringify(empty));
    const xss = await s.emitWithAck("send_message", { text: "<img src=x onerror=alert(1)>", channelId: room });
    check("markup is stored as text", xss?.text === "<img src=x onerror=alert(1)>", JSON.stringify(xss));
    const js = await s.emitWithAck("send_message", { text: "file", channelId: room, attachment: { name: "x", url: "javascript:alert(1)" } });
    check("javascript: attachment isn't kept", js?.ok === false || !JSON.stringify(js).includes("javascript:"), JSON.stringify(js));
    const stranger = await register("otherco");
    const ss = await connect(stranger);
    const denied = await ss.emitWithAck("send_message", { text: "hi", channelId: room });
    check("can't post into another company's channel", denied?.ok === false, JSON.stringify(denied));
    const heard = nextEvent(ss, "chat_message", (m) => m.text === "private", 800);
    await ss.emitWithAck("join_channel", { channelId: room });
    await s.emitWithAck("send_message", { text: "private", channelId: room });
    check("can't listen to another company's channel", (await heard) === null);
    ss.disconnect();
    s.disconnect();
  });

  await scenario("oversized payload", async () => {
    const big = await register("bigsender");
    const other = await register("bystander");
    const sBig = await connect(big);
    const sOther = await connect(other);
    const dropped = disconnectedWithin(sBig);
    sBig.emit("send_message", { text: "x".repeat(1_200_000), channelId: general(big) });
    check("a socket message over 1 MB closes only that socket", (await dropped) && sOther.connected);
    sBig.disconnect();
    sOther.disconnect();
  });

  await scenario("in-call files", async () => {
    const u = await register("caller");
    const s = await connect(u);
    await s.emitWithAck("join_channel", { channelId: general(u) });
    await s.emitWithAck("join_video_call", { channelId: general(u) });
    const ack = await s.emitWithAck("in_call_file", { channelId: general(u), file: { name: "x.png", data: "data:image/png;base64,AAAA" } });
    check("in-call files must be uploaded first", ack?.ok === false, JSON.stringify(ack));
    s.disconnect();
  });
}

async function photosAndPaging() {
  section("Profile photos, paging and payload sizes");
  await scenario("photos", async () => {
    const u = await register("photo");
    const saved = await api("PUT", "/auth/me", { as: u, body: { avatar: PIXEL } });
    check("photo is stored behind a URL", new RegExp(`^/users/${u.id}/avatar\\?v=`).test(saved.body.avatar), describe(saved));
    const image = await fetch(`${config.apiUrl}/users/${u.id}/avatar`);
    check("photo is served as an image, cached", image.status === 200 && image.headers.get("content-type") === "image/png" && /immutable/.test(image.headers.get("cache-control") ?? ""), `${image.status}`);
    expectStatus("svg photos are refused", await api("PUT", "/auth/me", { as: u, body: { avatar: "data:image/svg+xml;base64,PHN2Zz48L3N2Zz4=" } }), 400);
    expectStatus("photo of another size limit", await api("PUT", "/auth/me", { as: u, body: { avatar: `data:image/png;base64,${"A".repeat(800_000)}` } }), 400);

    const s = await connect(u);
    for (let i = 0; i < 5; i += 1) await s.emitWithAck("send_message", { text: `m${i}`, channelId: general(u) });
    s.disconnect();
    const history = await api("GET", `/chat/messages/${general(u)}`, { as: u, ws: u.workspaceId });
    check("messages don't carry photo data", !history.text.includes("base64") && history.text.length < 5000, `${history.text.length} bytes`);
  });

  await scenario("paging", async () => {
    const u = await register("pager");
    const s = await connect(u);
    for (let i = 0; i < 60; i += 1) await s.emitWithAck("send_message", { text: `m${i}`, channelId: general(u) });
    s.disconnect();
    const first = await api("GET", `/chat/messages/${general(u)}`, { as: u, ws: u.workspaceId });
    check("chat history comes 50 at a time, newest", first.body.length === 50 && first.body[49].text === "m59", `${first.body.length}`);
    const older = await api("GET", `/chat/messages/${general(u)}?before=${first.body[0].id}`, { as: u, ws: u.workspaceId });
    check("older messages page back", older.body.length === 10 && older.body[0].text === "m0", `${older.body.length}`);

    const long = "d".repeat(1000);
    for (let i = 0; i < 12; i += 1) await api("POST", "/tasks", { as: u, ws: u.workspaceId, body: { title: `T${i}`, description: long } });
    const page = await api("GET", "/tasks?limit=10", { as: u, ws: u.workspaceId });
    check("task list pages", page.body.length === 10, `${page.body.length}`);
    check("task list trims descriptions", page.body.every((t) => (t.description ?? "").length <= 280), page.text.slice(0, 100));
    const rest = await api("GET", "/tasks?limit=10&offset=10", { as: u, ws: u.workspaceId });
    check("task list offset", rest.body.length === 2, `${rest.body.length}`);
  });
}

async function badInput() {
  section("Bad input never causes a 500");
  await scenario("ids and bodies", async () => {
    const u = await register("inputs");
    const ws = u.workspaceId;
    for (const path of ["/tasks/99999999999", "/projects/99999999999", "/boards/99999999999", "/sprints/99999999999", "/documents/99999999999", "/files/99999999999/download-url", "/meetings/99999999999", "/tasks/abc", "/tasks/-1", "/tasks/1.5"]) {
      expectStatus(`GET ${path}`, await api("GET", path, { as: u, ws }), 400);
    }
    expectStatus("huge workspace header", await api("GET", "/tasks", { as: u, ws: "99999999999" }), 400);
    expectStatus("text workspace header", await api("GET", "/tasks", { as: u, ws: "abc" }), 400);
    expectStatus("huge story points", await api("POST", "/tasks", { as: u, ws, body: { title: "x", storyPoints: 1e40 } }), 400);
    expectStatus("huge foreign key", await api("POST", "/tasks", { as: u, ws, body: { title: "x", projectId: 99999999999 } }), 400);
    expectStatus("task in a project that doesn't exist", await api("POST", "/tasks", { as: u, ws, body: { title: "x", projectId: 2147483647 } }), 400);
    expectStatus("deeply nested JSON", await api("POST", "/tasks", { as: u, ws, raw: `{"title":"x","description":${"[".repeat(100)}${"]".repeat(100)}}`, headers: { "Content-Type": "application/json" } }), 400);
    expectStatus("broken JSON", await api("POST", "/tasks", { as: u, ws, raw: "{nope", headers: { "Content-Type": "application/json" } }), 400);
    expectStatus("null bytes in a title", await api("POST", "/tasks", { as: u, ws, body: { title: "a\u0000b" } }), 400);
    expectStatus("title over the limit", await api("POST", "/tasks", { as: u, ws, body: { title: "x".repeat(5000) } }), 400);
    expectStatus("invalid date", await api("POST", "/tasks", { as: u, ws, body: { title: "x", dueDate: "not-a-date" } }), 400);

    for (const [label, path, body] of [
      ["task title", "/tasks", { title: "   " }],
      ["project name", "/projects", { name: "   " }],
      ["sprint name", "/sprints", { name: "  " }],
      ["meeting title", "/meetings", { title: " ", startTime: "2026-12-01T10:00:00Z", endTime: "2026-12-01T11:00:00Z" }],
      ["channel name of symbols", "/chat/channels", { name: "!!!" }],
    ]) {
      expectStatus(`${label} of only spaces or symbols`, await api("POST", path, { as: u, ws, body }), 400);
    }
    expectStatus("profile name of only spaces", await api("PUT", "/auth/me", { as: u, body: { name: "   " } }), 400);

    const role = await api("POST", `/workspaces/${ws}/roles`, { as: u, body: { name: "Empty", permissions: [] } });
    expectStatus("role created", role, 201);
    expectStatus("empty role update", await api("PATCH", `/workspaces/${ws}/roles/${role.body.id}`, { as: u, body: {} }), 200);
    expectStatus("role name differing by case", await api("POST", `/workspaces/${ws}/roles`, { as: u, body: { name: "EMPTY", permissions: [] } }), 409);
    expectStatus("empty member update", await api("PATCH", `/workspaces/${ws}/members/${u.id}`, { as: u, body: {} }), 200);
    const file = await api("POST", "/files", { as: u, ws, body: { name: "link.pdf", url: "https://example.com/link.pdf" } });
    expectStatus("empty file update", await api("PATCH", `/files/${file.body.id}`, { as: u, ws, body: {} }), 200);
    expectStatus("workspace logo that isn't an image", await api("PATCH", `/workspaces/${ws}`, { as: u, body: { logo: "javascript:alert(1)" } }), 400);
    const unicode = await api("POST", "/workspaces", { as: u, body: { name: "日本語チーム" } });
    check("non-Latin workspace name gets a usable slug", unicode.status === 201 && /^[a-z0-9-]+$/.test(unicode.body.slug) && !unicode.body.slug.startsWith("-"), describe(unicode));
    const inject = await api("GET", "/admin/users?search=%25'%20OR%201=1--", { as: u });
    check("admin routes are closed to members", inject.status === 403, describe(inject));
  });
}

async function workRules({ databaseUrl }) {
  section("Permissions and work rules");
  await scenario("sprints", async () => {
    const u = await register("scrum");
    const ws = u.workspaceId;
    const sprint = await api("POST", "/sprints", { as: u, ws, body: { name: "Sprint 1" } });
    expectStatus("create", sprint, 201);
    const id = sprint.body.id;
    expectStatus("complete before start", await api("POST", `/sprints/${id}/complete`, { as: u, ws, body: {} }), 409);
    expectStatus("end before start", await api("POST", `/sprints/${id}/start`, { as: u, ws, body: { startDate: "2026-12-10", endDate: "2026-12-01" } }), 400);
    expectStatus("start", await api("POST", `/sprints/${id}/start`, { as: u, ws, body: { startDate: "2026-12-01", endDate: "2026-12-10" } }), 200);
    expectStatus("complete", await api("POST", `/sprints/${id}/complete`, { as: u, ws, body: {} }), 200);
    expectStatus("restart a completed sprint", await api("POST", `/sprints/${id}/start`, { as: u, ws, body: {} }), 409);
    expectStatus("complete it twice", await api("POST", `/sprints/${id}/complete`, { as: u, ws, body: {} }), 409);
  });

  await scenario("meetings", async () => {
    const owner = await register("organizer");
    const guest = await register("guest");
    const other = await register("uninvited");
    await join(owner, guest);
    await join(owner, other);
    const ws = owner.workspaceId;
    const times = { startTime: "2026-12-03T10:00:00Z", endTime: "2026-12-03T11:00:00Z" };
    expectStatus("ends before it starts", await api("POST", "/meetings", { as: owner, ws, body: { title: "x", startTime: times.endTime, endTime: times.startTime } }), 400);
    const meeting = await api("POST", "/meetings", { as: owner, ws, body: { title: "Private", ...times, attendeeIds: [guest.id] } });
    expectStatus("schedule", meeting, 201);
    expectStatus("uninvited can't open it", await api("GET", `/meetings/${meeting.body.id}`, { as: other, ws }), 404);
    expectStatus("uninvited can't RSVP in", await api("POST", `/meetings/${meeting.body.id}/rsvp`, { as: other, ws, body: { status: "accepted" } }), 404);
    const list = await api("GET", "/meetings", { as: other, ws });
    check("uninvited don't see it in lists", Array.isArray(list.body) && list.body.length === 0, describe(list));
    expectStatus("invited can RSVP", await api("POST", `/meetings/${meeting.body.id}/rsvp`, { as: guest, ws, body: { status: "accepted" } }), 200);
    expectStatus("an employee can schedule their own", await api("POST", "/meetings", { as: other, ws, body: { title: "Mine", ...times } }), 201);
    expectStatus("but can't edit someone else's", await api("PATCH", `/meetings/${meeting.body.id}`, { as: guest, ws, body: { title: "Hacked" } }), 403);
  });

  await scenario("tasks and boards", async () => {
    const owner = await register("lead");
    const employee = await register("employee");
    await join(owner, employee);
    const ws = owner.workspaceId;
    const own = await api("POST", "/tasks", { as: employee, ws, body: { title: "My idea" } });
    expectStatus("an employee creates a task", own, 201);
    const others = await api("POST", "/tasks", { as: owner, ws, body: { title: "Lead task" } });
    // Tasks someone can't see don't appear to exist for them.
    expectStatus("can't delete someone else's", await api("DELETE", `/tasks/${others.body.id}`, { as: employee, ws }), 404);
    expectStatus("can't open a task not theirs", await api("GET", `/tasks/${others.body.id}`, { as: employee, ws }), 404);
    const list = await api("GET", "/tasks", { as: employee, ws });
    check("task list shows only their own", list.body.every((t) => t.id !== others.body.id), describe(list));
    expectStatus("can delete their own", await api("DELETE", `/tasks/${own.body.id}`, { as: employee, ws }), 200);

    const board = await api("POST", "/boards", { as: owner, ws, body: { title: "Roadmap" } });
    expectStatus("create board", board, 201);
    const listId = board.body.lists[0].id;
    const mine = await api("POST", "/tasks", { as: owner, ws, body: { title: "Assigned card", boardId: board.body.id, boardListId: listId, assigneeId: employee.id } });
    await api("POST", "/tasks", { as: owner, ws, body: { title: "Hidden card", boardId: board.body.id, boardListId: listId } });
    const seen = await api("GET", `/boards/${board.body.id}`, { as: employee, ws });
    const titles = (seen.body.lists ?? []).flatMap((l) => l.tasks.map((t) => t.title));
    check("boards hide cards an employee can't see", titles.includes("Assigned card") && !titles.includes("Hidden card"), titles.join(","));

    const live = await connect(owner);
    const changed = nextEvent(live, "task_changed", (e) => e.taskId === mine.body.id);
    const boardChanged = nextEvent(live, "board_changed", (e) => e.boardId === board.body.id);
    await api("PATCH", `/boards/${board.body.id}/cards/move`, { as: employee, ws, body: { taskId: mine.body.id, targetListId: board.body.lists[1].id, newOrder: 0 } });
    check("moving a card updates open boards", Boolean(await changed));
    await api("POST", `/boards/${board.body.id}/lists`, { as: owner, ws, body: { title: "Parked" } });
    check("adding a column updates open boards", Boolean(await boardChanged));
    live.disconnect();
  });

  await scenario("tenant isolation", async () => {
    const a = await register("tenanta");
    const b = await register("tenantb");
    const task = await api("POST", "/tasks", { as: a, ws: a.workspaceId, body: { title: "Secret" } });
    const doc = await api("POST", "/documents", { as: a, ws: a.workspaceId, body: { title: "Secret", content: "x" } });
    expectStatus("another company's workspace", await api("GET", "/tasks", { as: b, ws: a.workspaceId }), 403);
    for (const path of [`/tasks/${task.body.id}`, `/documents/${doc.body.id}`]) {
      const res = await api("GET", path, { as: b, ws: b.workspaceId });
      check(`GET ${path.split("/")[1]} of another company`, res.status === 403 || res.status === 404, describe(res));
    }
    const dmIntoWs = await api("GET", `/chat/messages/${general(a)}`, { as: b, ws: b.workspaceId });
    check("another company's chat history", dmIntoWs.status === 403 || dmIntoWs.status === 404, describe(dmIntoWs));
    const members = await api("GET", `/workspaces/${a.workspaceId}/members`, { as: b });
    check("another company's members", members.status === 403 || members.status === 404, describe(members));
  });

  await scenario("documents", async () => {
    const owner = await register("docowner");
    const employee = await register("docemployee");
    await join(owner, employee);
    const ws = owner.workspaceId;
    const doc = await api("POST", "/documents", { as: owner, ws, body: { title: "Plan", content: "v1" } });
    expectStatus("an employee can't delete it", await api("DELETE", `/documents/${doc.body.id}`, { as: employee, ws }), 403);
    expectStatus("save from the current version", await api("PATCH", `/documents/${doc.body.id}`, { as: owner, ws, body: { content: "v2", baseUpdatedAt: doc.body.updatedAt } }), 200);
    const stale = await api("PATCH", `/documents/${doc.body.id}`, { as: employee, ws, body: { content: "stale", baseUpdatedAt: doc.body.updatedAt } });
    expectStatus("save from an old version", stale, 409);
    check("the conflict returns the current text", stale.body.document?.content === "v2", describe(stale));
    expectStatus("the author can delete it", await api("DELETE", `/documents/${doc.body.id}`, { as: owner, ws }), 200);
  });

  await scenario("files", async () => {
    const owner = await register("fileowner");
    const employee = await register("fileemployee");
    await join(owner, employee);
    const ws = owner.workspaceId;
    const bytes = Buffer.from("%PDF-1.4 qa file");
    const uploadUrl = async (user, name = "qa.pdf", size = bytes.length) =>
      api("GET", `/files/upload-url?${new URLSearchParams({ filename: name, contentType: "application/pdf", size: String(size) })}`, { as: user, ws });

    const issued = await uploadUrl(employee);
    expectStatus("request an upload", issued, 200);
    expectStatus("register before uploading", await api("POST", "/files", { as: employee, ws, body: { name: "qa.pdf", storageKey: issued.body.storageKey } }), 400);
    const put = await fetch(issued.body.uploadUrl, { method: "PUT", body: bytes, headers: { "Content-Type": "application/pdf" } });
    check("upload", put.ok, `${put.status}`);
    const file = await api("POST", "/files", { as: employee, ws, body: { name: "qa.pdf", storageKey: issued.body.storageKey, size: 999_999 } });
    expectStatus("register", file, 201);
    check("real size is recorded, not the claimed one", file.body.size === bytes.length, describe(file));
    expectStatus("register the same upload twice", await api("POST", "/files", { as: employee, ws, body: { name: "copy.pdf", storageKey: issued.body.storageKey } }), 409);

    const url = await api("GET", `/files/${file.body.id}/download-url`, { as: owner, ws });
    const download = await fetch(url.body.downloadUrl);
    check("download returns the same bytes", download.ok && Buffer.from(await download.arrayBuffer()).equals(bytes), `${download.status}`);
    expectStatus("blocked file type", await uploadUrl(employee, "virus.exe"), 400);
    expectStatus("file over the size limit", await uploadUrl(employee, "big.pdf", 50 * 1024 * 1024 * 1024), 400);

    const ownerFile = await api("POST", "/files", { as: owner, ws, body: { name: "o.pdf", url: "https://example.com/o.pdf" } });
    expectStatus("an employee can't delete someone else's file", await api("DELETE", `/files/${ownerFile.body.id}`, { as: employee, ws }), 403);
    expectStatus("the uploader can delete theirs", await api("DELETE", `/files/${file.body.id}`, { as: employee, ws }), 200);
    expectStatus("an admin can delete any file", await api("DELETE", `/files/${ownerFile.body.id}`, { as: owner, ws }), 200);
  });

  await scenario("notifications", async () => {
    const a = await register("notea");
    const b = await register("noteb");
    await join(a, b, "Manager");
    await api("POST", "/tasks", { as: a, ws: a.workspaceId, body: { title: "for b", assigneeId: b.id } });
    const notes = await api("GET", "/user-notifications", { as: b, ws: a.workspaceId });
    check("assignee is notified", notes.body.length > 0, describe(notes));
    expectStatus("someone else's notification", await api("PATCH", `/user-notifications/${notes.body[0].id}/read`, { as: a, ws: a.workspaceId }), 404);
    expectStatus("deleting someone else's notification", await api("DELETE", `/user-notifications/${notes.body[0].id}`, { as: a, ws: a.workspaceId }), 404);
  });

  await scenario("admin console API", async () => {
    const admin = await register("consoleadmin");
    promoteToPlatformAdmin(databaseUrl, admin);
    const page = await api("GET", "/admin/users?pageSize=5&page=1", { as: admin });
    check("user list is paged", page.body.items?.length === 5 && page.body.total > 5 && page.body.pageSize === 5, describe(page));
    const found = await api("GET", `/admin/users?search=${encodeURIComponent(admin.email)}`, { as: admin });
    check("server-side search", found.body.items?.length === 1 && found.body.items[0].id === admin.id, describe(found));
    const wildcard = await api("GET", `/admin/users?search=${encodeURIComponent("%")}`, { as: admin });
    check("% isn't a wildcard in search", wildcard.status === 200 && wildcard.body.total === 0, describe(wildcard));
  });
}

async function timesAndHealth() {
  section("Times and health");
  await scenario("timestamps", async () => {
    const u = await register("clock");
    const task = await api("POST", "/tasks", { as: u, ws: u.workspaceId, body: { title: "now" } });
    check("creation time is correct on any database time zone", Math.abs(new Date(task.body.createdAt).getTime() - Date.now()) < 60_000, task.body.createdAt);
    const s = await connect(u);
    const msg = await s.emitWithAck("send_message", { text: "now", channelId: general(u) });
    check("message time is correct", Math.abs(new Date(msg.createdAt).getTime() - Date.now()) < 60_000, msg.createdAt);
    s.disconnect();
    for (const offset of [330, -420, 840, -720, 99999, "abc"]) {
      const dash = await api("GET", `/dashboard?tzOffset=${encodeURIComponent(offset)}`, { as: u, ws: u.workspaceId });
      const report = await api("GET", `/reports/dashboard?range=Today&tzOffset=${encodeURIComponent(offset)}`, { as: u, ws: u.workspaceId });
      check(`dashboard and reports with offset ${offset}`, dash.status === 200 && report.status === 200, `${dash.status} ${report.status}`);
    }
    const report = await api("GET", "/reports/dashboard?range=Last%2030%20Days", { as: u, ws: u.workspaceId });
    check("no invented numbers in reports", report.body.kpis.teamUtilization === undefined && report.body.kpis.completionRate === 0, describe(report));
    const dash = await api("GET", "/dashboard", { as: u, ws: u.workspaceId });
    check("workload shows real counts", dash.body.teamWorkload.every((m) => Number.isInteger(m.openTasks)), describe(dash));
  });

  await scenario("health", async () => {
    const health = await api("GET", "/health");
    check("health checks the database", health.status === 200 && health.body.database === "up", describe(health));
  });
}

export async function runApiSuite(context) {
  await accounts(context);
  await invitations();
  await ownership();
  await realtime(context);
  await photosAndPaging();
  await badInput();
  await workRules(context);
  await timesAndHealth();
}
