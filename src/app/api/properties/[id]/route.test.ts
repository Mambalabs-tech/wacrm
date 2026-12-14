import { beforeEach, describe, expect, it, vi } from "vitest";

const h = vi.hoisted(() => ({
  accountId: "11111111-2222-3333-4444-555555555555",
  property: null as Record<string, unknown> | null,
  eqCalls: [] as Array<{ table: string; column: string; value: unknown }>,
  roleError: null as (Error & { status?: number }) | null,
  deleted: false,
  deletedTable: "" as string,
}));

function chain(table: string) {
  const builder: Record<string, unknown> = {
    select: () => builder,
    eq: (column: string, value: unknown) => {
      h.eqCalls.push({ table, column, value });
      return builder;
    },
    order: () => builder,
    maybeSingle: () =>
      Promise.resolve({ data: table === "properties" ? h.property : null, error: null }),
    update: () => builder,
    delete: () => builder,
    single: () => Promise.resolve({ data: h.property, error: null }),
    then: (resolve: (value: unknown) => void) =>
      resolve({ data: [], error: null, count: 0 }),
  };
  return builder;
}

const userClient = { from: (table: string) => chain(table) };

const adminClient = {
  from: (table: string) => {
    const builder = chain(table);
    builder.delete = () => {
      h.deletedTable = table;
      h.deleted = true;
      return builder;
    };
    return builder;
  },
  storage: {
    from: () => ({
      remove: () => Promise.resolve({ error: null }),
    }),
  },
};

vi.mock("@/lib/auth/account", () => ({
  getCurrentAccount: vi.fn(async () => ({
    accountId: h.accountId,
    userId: "user-1",
    role: "agent",
    supabase: userClient,
  })),
  requireRole: vi.fn(async (role: string) => {
    if (h.roleError) throw h.roleError;
    return { accountId: h.accountId, userId: "user-1", role };
  }),
  toErrorResponse: vi.fn((err: { status?: number }) =>
    Response.json(
      { error: "auth" },
      { status: err?.status ?? 401 },
    ),
  ),
}));

vi.mock("@/lib/automations/admin-client", () => ({
  supabaseAdmin: () => adminClient,
}));

import { DELETE, GET } from "./route";

const PROPERTY_ID = "99999999-8888-7777-6666-555555555555";

beforeEach(() => {
  h.property = null;
  h.eqCalls = [];
  h.roleError = null;
  h.deleted = false;
  h.deletedTable = "";
});

describe("GET /api/properties/[id]", () => {
  it("returns 404 — not 403 — for a property outside the caller's account", async () => {
    const res = await GET(new Request(`http://localhost/api/properties/${PROPERTY_ID}`), {
      params: Promise.resolve({ id: PROPERTY_ID }),
    });
    expect(res.status).toBe(404);

    // The read is scoped to the caller's account, so RLS and this filter
    // both exclude another account's row.
    const scoped = h.eqCalls.some(
      (call) =>
        call.table === "properties" &&
        call.column === "account_id" &&
        call.value === h.accountId,
    );
    expect(scoped).toBe(true);
  });

  it("rejects a non-UUID id without touching the database", async () => {
    const res = await GET(new Request("http://localhost/api/properties/nope"), {
      params: Promise.resolve({ id: "nope" }),
    });
    expect(res.status).toBe(404);
    expect(h.eqCalls).toHaveLength(0);
  });
});

describe("DELETE /api/properties/[id]", () => {
  it("requires admin and never deletes when the caller is an agent/viewer", async () => {
    h.roleError = Object.assign(new Error("forbidden"), { status: 403 });

    const res = await DELETE(
      new Request(`http://localhost/api/properties/${PROPERTY_ID}`, {
        method: "DELETE",
      }),
      { params: Promise.resolve({ id: PROPERTY_ID }) },
    );

    expect(res.status).toBe(403);
    expect(h.deleted).toBe(false);
  });

  it("returns 404 for a property in another account even for an admin", async () => {
    h.property = null;
    const res = await DELETE(
      new Request(`http://localhost/api/properties/${PROPERTY_ID}`, {
        method: "DELETE",
      }),
      { params: Promise.resolve({ id: PROPERTY_ID }) },
    );
    expect(res.status).toBe(404);
    expect(h.deleted).toBe(false);
    expect(
      h.eqCalls.some(
        (call) =>
          call.table === "properties" &&
          call.column === "account_id" &&
          call.value === h.accountId,
      ),
    ).toBe(true);
  });
});
