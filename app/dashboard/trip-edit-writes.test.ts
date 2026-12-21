import { describe, expect, it } from "vitest";
import { tripEditWrites } from "./trip-edit-writes";

const fields = { name: "Spring trip", started_at: "2026-04-01", ended_at: "2026-04-08" };

describe("tripEditWrites", () => {
  it("closes through close_trip, never by writing the status", () => {
    expect(tripEditWrites("active", { ...fields, status: "closed" })).toEqual({ update: fields, close: true });
  });
  it("writes the status for any other change", () => {
    expect(tripEditWrites("planning", { ...fields, status: "active" })).toEqual({ update: { ...fields, status: "active" }, close: false });
    expect(tripEditWrites("closed", { ...fields, status: "active" })).toEqual({ update: { ...fields, status: "active" }, close: false });
  });
  it("does not close a trip that is already closed again", () => {
    expect(tripEditWrites("closed", { ...fields, status: "closed" })).toEqual({ update: { ...fields, status: "closed" }, close: false });
  });
});
