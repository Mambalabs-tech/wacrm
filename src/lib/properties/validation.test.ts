import { describe, expect, it } from "vitest";
import type { PropertyInput } from "./types";
import {
  isPropertyMediaPath,
  validateAltText,
  validateMediaKind,
  validateMediaPosition,
  validatePropertyCreate,
  validatePropertyPatch,
} from "./validation";

const ACCOUNT = "11111111-2222-3333-4444-555555555555";
const PROPERTY = "99999999-8888-7777-6666-555555555555";

const BASE: PropertyInput = {
  title: "Two-bedroom in Kilimani",
  description: null,
  listing_type: "rent",
  property_type: "apartment",
  status: "available",
  price: 1200,
  currency: "USD",
  service_charge: null,
  deposit: null,
  bedrooms: 2,
  bathrooms: 1,
  size_sqm: 90,
  area: "Kilimani",
  address: null,
  latitude: null,
  longitude: null,
  features: ["parking"],
  available_from: null,
  assigned_agent_id: null,
  owner_contact_id: null,
};

describe("validatePropertyCreate", () => {
  it("accepts a minimal payload and applies defaults", () => {
    const result = validatePropertyCreate({
      title: "  Garden flat  ",
      listing_type: "rent",
      property_type: "house",
    });
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.value.title).toBe("Garden flat");
    expect(result.value.status).toBe("available");
    expect(result.value.currency).toBe("USD");
    expect(result.value.features).toEqual([]);
    expect(result.value.price).toBeNull();
  });

  it("rejects a missing title", () => {
    const result = validatePropertyCreate({
      listing_type: "sale",
      property_type: "land",
    });
    expect(result.ok).toBe(false);
  });

  it("rejects an unknown listing type", () => {
    const result = validatePropertyCreate({
      title: "Plot",
      listing_type: "lease",
      property_type: "land",
    });
    expect(result.ok).toBe(false);
  });

  it("rejects a negative price", () => {
    const result = validatePropertyCreate({
      title: "Plot",
      listing_type: "sale",
      property_type: "land",
      price: -1,
    });
    expect(result.ok).toBe(false);
  });

  it("rejects a fractional bedroom count", () => {
    const result = validatePropertyCreate({
      title: "Flat",
      listing_type: "rent",
      property_type: "apartment",
      bedrooms: 1.5,
    });
    expect(result.ok).toBe(false);
  });

  it("normalises and de-duplicates features", () => {
    const result = validatePropertyCreate({
      title: "Flat",
      listing_type: "rent",
      property_type: "apartment",
      features: [" parking ", "Parking", "gym", ""],
    });
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.value.features).toEqual(["parking", "gym"]);
  });

  it("rejects an out-of-range latitude", () => {
    const result = validatePropertyCreate({
      title: "Flat",
      listing_type: "rent",
      property_type: "apartment",
      latitude: 120,
    });
    expect(result.ok).toBe(false);
  });

  it("rejects a malformed currency", () => {
    const result = validatePropertyCreate({
      title: "Flat",
      listing_type: "rent",
      property_type: "apartment",
      currency: "dollars",
    });
    expect(result.ok).toBe(false);
  });

  it("rejects a non-object body", () => {
    expect(validatePropertyCreate(null).ok).toBe(false);
    expect(validatePropertyCreate([]).ok).toBe(false);
  });
});

describe("validatePropertyPatch", () => {
  it("only reports supplied fields", () => {
    const result = validatePropertyPatch({ status: "reserved" }, BASE);
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.value.update).toEqual({ status: "reserved" });
    expect(result.value.property.title).toBe(BASE.title);
  });

  it("allows clearing a nullable field explicitly", () => {
    const result = validatePropertyPatch({ price: null }, BASE);
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.value.update).toEqual({ price: null });
  });

  it("rejects invalid enum transitions", () => {
    const result = validatePropertyPatch({ status: "archived" }, BASE);
    expect(result.ok).toBe(false);
  });

  it("keeps untouched fields out of the update map", () => {
    const result = validatePropertyPatch({}, BASE);
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.value.update).toEqual({});
  });
});

describe("media helpers", () => {
  it("accepts a path inside the property's account folder", () => {
    expect(
      isPropertyMediaPath(
        ACCOUNT,
        PROPERTY,
        `account-${ACCOUNT}/${PROPERTY}/1700000000000-photo.jpg`,
      ),
    ).toBe(true);
  });

  it("rejects another account's folder", () => {
    const other = "00000000-0000-0000-0000-000000000000";
    expect(
      isPropertyMediaPath(
        ACCOUNT,
        PROPERTY,
        `account-${other}/${PROPERTY}/photo.jpg`,
      ),
    ).toBe(false);
  });

  it("rejects another property's folder", () => {
    const other = "00000000-0000-0000-0000-000000000001";
    expect(
      isPropertyMediaPath(
        ACCOUNT,
        PROPERTY,
        `account-${ACCOUNT}/${other}/photo.jpg`,
      ),
    ).toBe(false);
  });

  it("rejects traversal and absolute paths", () => {
    expect(
      isPropertyMediaPath(ACCOUNT, PROPERTY, `account-${ACCOUNT}/${PROPERTY}/../x.jpg`),
    ).toBe(false);
    expect(
      isPropertyMediaPath(ACCOUNT, PROPERTY, `/account-${ACCOUNT}/${PROPERTY}/x.jpg`),
    ).toBe(false);
  });

  it("validates media kind, position, and alt text", () => {
    expect(validateMediaKind("image")).toBe("image");
    expect(() => validateMediaKind("gif")).toThrow();
    expect(validateMediaPosition(0)).toBe(0);
    expect(() => validateMediaPosition(-1)).toThrow();
    expect(() => validateMediaPosition(1.5)).toThrow();
    expect(validateAltText("  Front view ")).toBe("Front view");
    expect(validateAltText(null)).toBeNull();
  });
});
