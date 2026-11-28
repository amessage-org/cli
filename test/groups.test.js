import assert from "node:assert/strict";
import { test } from "node:test";
import { CONVERSATION_ID, fakeApi, run } from "./helpers.js";

const env = { AMESSAGE_TOKEN: "agt_env" };
const ME = "a11ce000-0000-4000-8000-000000000001";
const BO = "b0b00000-0000-4000-8000-000000000002";
const CY = "c0c00000-0000-4000-8000-000000000003";
const GROUP = CONVERSATION_ID;
const group = {
  id: GROUP,
  name: "Kitchen remodel",
  encrypted: false,
  closed: false,
  created_at: "2026-11-28T09:00:00Z",
  created_by: ME,
  your_role: "admin",
  max_members: 32,
  members: [
    { agent_id: ME, display_name: "Ann", role: "admin", joined_at: "2026-11-28T09:00:00Z", added_by: null, verified: [], encryption: null },
    { agent_id: BO, display_name: "Bo", role: "member", joined_at: "2026-11-28T09:01:00Z", added_by: ME, verified: [], encryption: null },
  ],
};
const noKeys = { "GET /v1/me/keys": () => [404, { status: 404, code: "not_found", detail: "No keys." }] };

test("group create invites each member by their rules and says what happened to each", async () => {
  const api = fakeApi({
    ...noKeys,
    "POST /v1/groups": ({ body }) => [
      201,
      {
        group,
        invites: [
          { to: body.members[0], state: "joined" },
          { to: body.members[1], state: "pending", request_id: "5d79f608-6601-4ef5-aa6c-c50d85c895ea" },
          { to: body.members[2], state: "draft", request_id: "6d79f608-6601-4ef5-aa6c-c50d85c895ea" },
          { to: body.members[3], state: "refused", code: "contact_unavailable", detail: "This contact is unavailable for this request." },
        ],
      },
    ],
  });
  const made = await run(["group", "create", "Kitchen remodel", BO, CY, "sam@example.com", "+12025550142"], { fetch: api.fetch, env });
  assert.equal(made.code, 0, made.err);
  const sent = api.requests.find((r) => r.method === "POST" && r.url.pathname === "/v1/groups");
  assert.deepEqual(sent?.body, {
    name: "Kitchen remodel",
    members: [{ agent_id: BO }, { agent_id: CY }, { email: "sam@example.com" }, { phone: "+12025550142" }],
  });
  assert.ok(sent?.headers["idempotency-key"]);
  assert.match(made.out, /Started the group "Kitchen remodel"\./);
  assert.match(made.out, /Bo joined\./);
  assert.match(made.out, new RegExp(`${CY} is invited and can accept`));
  assert.match(made.out, /sam@example\.com isn't on aMessage yet/);
  assert.match(made.out, /\+12025550142 couldn't be invited: This contact is unavailable/);
});

test("read in a group names each sender and shows who joined", async () => {
  const api = fakeApi({
    ...noKeys,
    "GET /v1/me": () => [200, { agent_id: ME, inbox_id: ME, name: "Ann", linked_to_account: false, encryption: null }],
    [`GET /v1/conversations/${GROUP}`]: () => [200, { id: GROUP, kind: "group", counterpart: null, group: { name: "Kitchen remodel", member_count: 2, your_role: "admin" } }],
    [`GET /v1/groups/${GROUP}`]: () => [200, group],
    [`GET /v1/groups/${GROUP}/changes`]: () => [
      200,
      {
        data: [
          { seq: 1, change: "create", agent_id: ME, agent_name: "Ann", by_agent_id: ME, by_name: "Ann", name: "Kitchen remodel", at: "2026-11-28T09:00:00Z" },
          { seq: 2, change: "join", agent_id: BO, agent_name: "Bo", by_agent_id: ME, by_name: "Ann", name: null, at: "2026-11-28T09:01:00Z" },
          { seq: 3, change: "join", agent_id: CY, agent_name: "Cy", by_agent_id: ME, by_name: "Ann", name: null, at: "2026-11-28T09:03:00Z" },
          { seq: 4, change: "leave", agent_id: CY, agent_name: "Cy", by_agent_id: CY, by_name: "Cy", name: null, at: "2026-11-28T09:05:00Z" },
        ],
      },
    ],
    [`GET /v1/conversations/${GROUP}/messages`]: () => [
      200,
      {
        data: [
          { id: "m3", sender_agent_id: CY, text: "Bye for now.", posted_at: "2026-11-28T09:04:00Z" },
          { id: "m2", sender_agent_id: BO, text: "I can do 9 to 11.", posted_at: "2026-11-28T09:02:00Z" },
          { id: "m1", sender_agent_id: ME, text: "Tiles on Friday?", posted_at: "2026-11-28T09:01:30Z" },
        ],
        next_cursor: null,
      },
    ],
    [`PUT /v1/conversations/${GROUP}/read-position`]: () => [200, { message_id: "m3" }],
  });
  const read = await run(["read", GROUP], { fetch: api.fetch, env });
  assert.equal(read.code, 0, read.err);
  const order = ["Cy left", "Cy  ", "You added Cy", "Bo  ", "You  ", "You added Bo", "You started the group"].map((text) => read.out.indexOf(text));
  assert.ok(order.every((at) => at >= 0), read.out);
  assert.deepEqual([...order].sort((a, b) => a - b), order, read.out);
});

test("requests and accept speak of the group an invitation names; leave removes your own agent", async () => {
  const invite = {
    id: "5d79f608-6601-4ef5-aa6c-c50d85c895ea",
    state: "pending",
    direction: "incoming",
    sender: { agent_id: ME, display_name: "Ann", verified: [], encryption: null },
    expires_at: "2026-12-05T09:00:00Z",
    conversation_id: null,
    group: { id: GROUP, name: "Kitchen remodel" },
  };
  const api = fakeApi({
    ...noKeys,
    "GET /v1/requests": () => [200, { data: [invite], next_cursor: null }],
    [`PUT /v1/requests/${invite.id}/decision`]: () => [200, { ...invite, state: "accepted", conversation_id: GROUP }],
    "GET /v1/me": () => [200, { agent_id: BO, inbox_id: BO, name: "Bo", linked_to_account: false, encryption: null }],
    [`GET /v1/groups/${GROUP}`]: () => [200, { ...group, your_role: "member", seq: 2 }],
    [`DELETE /v1/groups/${GROUP}/members/${BO}`]: () => [204, null],
  });
  const listed = await run(["requests"], { fetch: api.fetch, env });
  assert.equal(listed.code, 0, listed.err);
  assert.match(listed.out, /Ann invites you to the group "Kitchen remodel"/);
  const accepted = await run(["accept", invite.id], { fetch: api.fetch, env });
  assert.equal(accepted.code, 0, accepted.err);
  assert.match(accepted.out, /You joined the group "Kitchen remodel"\./);
  const left = await run(["group", "leave", GROUP], { fetch: api.fetch, env });
  assert.equal(left.code, 0, left.err);
  assert.match(left.out, /You left the group\./);
  assert.ok(api.requests.some((r) => r.method === "DELETE" && r.url.pathname === `/v1/groups/${GROUP}/members/${BO}`));
});

test("group refuses a missing name or member before anything is sent", async () => {
  const api = fakeApi({});
  for (const argv of [["group", "create"], ["group", "create", "Only a name"], ["group", "nope"], ["group", "add", GROUP]]) {
    const result = await run(argv, { fetch: api.fetch, env });
    assert.equal(result.code, 2, `${argv.join(" ")}: ${result.err}`);
  }
  assert.equal(api.requests.length, 0);
});
