import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { createGenerateFlights } from "../shared/generate-flight.js";

describe("generate flights follow the page", () => {
  it("locks only the page that started generation", () => {
    const flights = createGenerateFlights();
    const flight = flights.start("douyin.com/video/1", {
      url: "https://www.douyin.com/video/1",
      contentId: "1",
    });
    assert.equal(flights.isLocked("douyin.com/video/1"), true);
    assert.equal(flights.isLocked("douyin.com/video/2"), false);
    assert.equal(flights.isCurrent(flight, "douyin.com/video/1"), true);
    assert.equal(flights.isCurrent(flight, "douyin.com/video/2"), false);
  });

  it("finishing one page does not unlock another in-flight page", () => {
    const flights = createGenerateFlights();
    const first = flights.start("douyin.com/video/1");
    const second = flights.start("douyin.com/video/2");
    assert.equal(flights.finish(first), true);
    assert.equal(flights.isLocked("douyin.com/video/1"), false);
    assert.equal(flights.isLocked("douyin.com/video/2"), true);
    assert.equal(flights.isCurrent(second, "douyin.com/video/2"), true);
  });

  it("an older flight cannot clear a newer one on the same page", () => {
    const flights = createGenerateFlights();
    const older = flights.start("douyin.com/video/1");
    const newer = flights.start("douyin.com/video/1");
    assert.equal(flights.isCurrent(older, "douyin.com/video/1"), false);
    assert.equal(flights.finish(older), false);
    assert.equal(flights.isLocked("douyin.com/video/1"), true);
    assert.equal(flights.finish(newer), true);
    assert.equal(flights.isLocked("douyin.com/video/1"), false);
  });
});
