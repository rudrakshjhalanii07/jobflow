import { describe, expect, it } from "vitest";
import { listHref, many, one, pageInfo, pageRange, parsePaging, searchTerm } from "./list-params";

describe("param readers", () => {
  it("treats empty strings as absent and takes the first of repeated values", () => {
    expect(one({ a: "" }, "a")).toBeUndefined();
    expect(one({ a: ["x", "y"] }, "a")).toBe("x");
  });

  it("collects repeated and comma-separated values, de-duplicated", () => {
    expect(many({ t: ["react", "nodejs,react", " "] }, "t")).toEqual(["react", "nodejs"]);
    expect(many({}, "t")).toEqual([]);
  });
});

describe("paging", () => {
  it("defaults to page 1 of 25", () => {
    expect(parsePaging({})).toEqual({ page: 1, perPage: 25 });
  });

  it("rejects garbage, negatives and unsupported sizes", () => {
    expect(parsePaging({ page: "-3", per: "7" })).toEqual({ page: 1, perPage: 25 });
    expect(parsePaging({ page: "abc", per: "1000" })).toEqual({ page: 1, perPage: 25 });
    expect(parsePaging({ page: "4", per: "50" })).toEqual({ page: 4, perPage: 50 });
  });

  it("maps a page to an inclusive range", () => {
    expect(pageRange({ page: 1, perPage: 25 })).toEqual([0, 24]);
    expect(pageRange({ page: 3, perPage: 10 })).toEqual([20, 29]);
  });

  it("describes the visible slice and spots pages past the end", () => {
    expect(pageInfo({ page: 2, perPage: 10 }, 23, 10)).toMatchObject({ from: 11, to: 20, pageCount: 3, outOfRange: false });
    expect(pageInfo({ page: 3, perPage: 10 }, 23, 3)).toMatchObject({ from: 21, to: 23 });
    expect(pageInfo({ page: 9, perPage: 10 }, 23, 0)).toMatchObject({ from: 0, to: 0, outOfRange: true });
    expect(pageInfo({ page: 1, perPage: 10 }, 0, 0)).toMatchObject({ pageCount: 1, outOfRange: false });
  });
});

describe("listHref", () => {
  const current = { q: "react", view: "table", page: "3", sort: undefined };

  it("keeps filters and view when changing the page", () => {
    expect(listHref("/jobs", current, { page: "4" })).toBe("/jobs?page=4&q=react&view=table");
  });

  it("resets to page 1 when anything else changes", () => {
    expect(listHref("/jobs", current, { sort: "salary" })).toBe("/jobs?q=react&sort=salary&view=table");
  });

  it("drops empty values and page 1", () => {
    expect(listHref("/jobs", { q: "", page: "1" })).toBe("/jobs");
    expect(listHref("/jobs", current, { page: 1 })).toBe("/jobs?q=react&view=table");
  });

  it("repeats array params", () => {
    expect(listHref("/jobs", { tech: ["react", "nodejs"] })).toBe("/jobs?tech=react&tech=nodejs");
  });
});

describe("searchTerm", () => {
  it("strips PostgREST operator characters", () => {
    expect(searchTerm("node.js, (react)*")).toBe("node js react");
    expect(searchTerm("a%b_c")).toBe("a b c");
  });
});
