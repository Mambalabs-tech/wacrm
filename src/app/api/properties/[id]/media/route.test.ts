import { beforeEach, describe, expect, it, vi } from "vitest";

const h = vi.hoisted(() => ({
  accountId: "11111111-2222-3333-4444-555555555555",
  roleError: null as (Error & { status?: number }) | null,
}));

vi.mock("@/lib/auth/account", () => ({
  requireRole: vi.fn(async (role: string) => {
    if (h.roleError) throw h.roleError;
    return { accountId: h.accountId, userId: "user-1", role };
  }),
  toErrorResponse: vi.fn((err: { status?: number }) =>
    Response.json({ error: "auth" }, { status: err?.status ?? 401 }),
  ),
}));

// The path guard rejects before the route touches Supabase, so a
// throwaway stub is enough — and if it ever ran, the test would fail on
// the assertion rather than the mock.
vi.mock("@/lib/automations/admin-client", () => ({
  supabaseAdmin: () => {
    throw new Error("database should not be reached");
  },
}));

import { POST } from "./route";

const PROPERTY_ID = "99999999-8888-7777-6666-555555555555";
const OTHER_ACCOUNT = "00000000-0000-0000-0000-000000000000";

function post(body: unknown) {
  return POST(
    new Request(`http://localhost/api/properties/${PROPERTY_ID}/media`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(body),
    }),
    { params: Promise.resolve({ id: PROPERTY_ID }) },
  );
}

beforeEach(() => {
  h.roleError = null;
});

describe("POST /api/properties/[id]/media", () => {
  it("rejects an object owned by another account", async () => {
    const res = await post({
      storage_path: `account-${OTHER_ACCOUNT}/${PROPERTY_ID}/photo.jpg`,
    });
    expect(res.status).toBe(400);
  });

  it("rejects an object under another property's folder", async () => {
    const res = await post({
      storage_path: `account-${h.accountId}/00000000-0000-0000-0000-000000000001/photo.jpg`,
    });
    expect(res.status).toBe(400);
  });

  it("rejects path traversal", async () => {
    const res = await post({
      storage_path: `account-${h.accountId}/${PROPERTY_ID}/../secret.jpg`,
    });
    expect(res.status).toBe(400);
  });

  it("returns 403 for a viewer before validating the body", async () => {
    h.roleError = Object.assign(new Error("forbidden"), { status: 403 });
    const res = await post({
      storage_path: `account-${h.accountId}/${PROPERTY_ID}/photo.jpg`,
    });
    expect(res.status).toBe(403);
  });
});
