// CLI 子命令代表性场景: 进程内调用 runCli, 临时文件输入, 捕获 console 输出
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { runCli } from "./main.js";

const tempDirs: string[] = [];
let dir = "";
let outLines: string[] = [];
let errLines: string[] = [];
let savedExitCode: string | number | null | undefined;

function writeJson(name: string, data: unknown): string {
  const p = join(dir, name);
  writeFileSync(p, JSON.stringify(data), "utf-8");
  return p;
}

beforeEach(() => {
  savedExitCode = process.exitCode;
  process.exitCode = undefined;
  dir = mkdtempSync(join(tmpdir(), "ja-cli-test-"));
  tempDirs.push(dir);
  outLines = [];
  errLines = [];
  vi.spyOn(console, "log").mockImplementation((...args: unknown[]) => {
    outLines.push(args.map(String).join(" "));
  });
  vi.spyOn(console, "error").mockImplementation((...args: unknown[]) => {
    errLines.push(args.map(String).join(" "));
  });
});

afterEach(() => {
  process.exitCode = savedExitCode;
  vi.restoreAllMocks();
  for (const d of tempDirs.splice(0)) rmSync(d, { recursive: true, force: true });
});

describe("json-analyze runCli 子命令", () => {
  const fixture = () => ({
    users: [
      { name: "Alice", age: 30, role: "admin", tags: ["a", "b"] },
      { name: "Bob", age: 17, role: "user", tags: ["b"] },
      { name: "Carol", age: 25, role: "user" },
    ],
    meta: { total: 3, active: true },
  });

  it("无子命令默认走 overview: 默认 markdown 含 Snapshot 与根类型", async () => {
    const file = writeJson("data.json", fixture());
    await runCli([file]);
    const md = outLines.join("\n");
    expect(md).toContain(`# json-analyze overview — ${file}`);
    expect(md).toContain("## 1. Snapshot");
    expect(md).toContain("- 根类型: `object`");
  });

  it("无子命令 --format json 输出 meta / summary / compact / drillDown", async () => {
    const file = writeJson("data.json", fixture());
    await runCli([file, "--format", "json"]);
    const parsed = JSON.parse(outLines.join("\n"));
    expect(parsed.meta.rootType).toBe("object");
    expect(parsed.summary.totalNodes).toBeGreaterThan(0);
    expect(typeof parsed.compact).toBe("string");
    expect(parsed.drillDown.snapshot.length).toBeGreaterThan(0);
  });

  it("help 与 --help 输出总帮助, get --help 输出子命令帮助", async () => {
    await runCli(["help"]);
    const helpText = outLines.join("\n");
    expect(helpText).toContain("Usage:");
    for (const cmd of ["analyze", "filter", "summary", "get", "search", "compare", "diff"]) {
      expect(helpText).toContain(cmd);
    }

    outLines = [];
    await runCli(["--help"]);
    expect(outLines.join("\n")).toContain("json-analyze — JSON 工具集");

    outLines = [];
    await runCli(["get", "--help"]);
    expect(outLines.join("\n")).toContain("Usage: json-analyze get <path> [file] [options]");
  });

  it("get 按路径提取数组字段并输出 JSON 数组", async () => {
    const file = writeJson("data.json", fixture());
    await runCli(["get", "root.users[].name", file]);
    expect(JSON.parse(outLines.join(" "))).toEqual(["Alice", "Bob", "Carol"]);
  });

  it("filter 条件命中输出匹配 path 与对象, 支持数值比较", async () => {
    const file = writeJson("data.json", fixture());
    await runCli(["filter", file, "age>=18"]);
    const rows = outLines.map((l) => JSON.parse(l));
    expect(rows).toHaveLength(2);
    const names = rows.map((r) => r.match.name).sort();
    expect(names).toEqual(["Alice", "Carol"]);
    for (const r of rows) expect(String(r.path)).toMatch(/^root/);
  });

  it("filter 空结果不输出 stdout, 打印 no match 并设 exitCode=2", async () => {
    const file = writeJson("data.json", fixture());
    await runCli(["filter", file, "age>999"]);
    expect(outLines).toEqual([]);
    expect(errLines.join("\n")).toContain("no match");
    expect(process.exitCode).toBe(2);
  });

  it("analyze 输出 schema 数组与 --list-keys 的键清单", async () => {
    const file = writeJson("data.json", fixture());
    await runCli(["analyze", file, "--format", "json"]);
    const schema = JSON.parse(outLines.join("\n"));
    expect(Array.isArray(schema)).toBe(true);
    expect(schema.some((s: { path: string; type: string }) => s.path === "root" && s.type === "object")).toBe(true);
    expect(schema.some((s: { path: string; type: string }) => s.path === "root.users" && s.type === "array")).toBe(true);

    outLines = [];
    await runCli(["analyze", file, "--list-keys", "--format", "json"]);
    const keyList = JSON.parse(outLines.join("\n"));
    const rootEntry = keyList.find((o: { path: string }) => o.path === "root");
    expect(rootEntry.keys).toEqual(expect.arrayContaining(["users", "meta"]));
  });

  it("summary --format json 输出紧凑结构字符串与聚合统计", async () => {
    const file = writeJson("data.json", fixture());
    await runCli(["summary", file, "--format", "json"]);
    const parsed = JSON.parse(outLines.join("\n"));
    expect(parsed.files).toBe(1);
    expect(typeof parsed.compact).toBe("string");
    expect(parsed.summary.totalNodes).toBeGreaterThan(1);
    expect(parsed.summary.objectsCount).toBeGreaterThanOrEqual(2);
  });

  it("diff --format json 输出 labels / groups / valueChanges / totalEvents", async () => {
    const a = writeJson("a.json", { meta: { total: 3 }, items: [{ id: 1, v: "x" }] });
    const b = writeJson("b.json", { meta: { total: 4 }, items: [{ id: 1, v: "y" }] });
    await runCli(["diff", a, b, "--format", "json", "--labels", "before,after"]);
    const parsed = JSON.parse(outLines.join("\n"));
    expect(parsed.labels).toEqual(["before", "after"]);
    expect(parsed.totalEvents).toBeGreaterThan(0);
    expect(parsed.truncated).toBe(false);
    const serialized = JSON.stringify(parsed.groups);
    expect(serialized).toContain("valueChanges");
    expect(serialized).toContain("total");
  });

  it("compare 多路径取值支持 JSON 与 md-table 两种输出", async () => {
    const file = writeJson("data.json", fixture());
    await runCli(["compare", "root.meta.total", "root.users[].age", file, "--format", "json"]);
    const cols = JSON.parse(outLines.join("\n"));
    expect(cols).toHaveLength(2);
    expect(cols[0].values).toEqual([3]);
    expect(cols[1].values).toEqual([30, 17, 25]);

    outLines = [];
    await runCli(["compare", "root.meta.total", "root.users[].age", file]);
    const md = outLines.join("\n");
    expect(md).toContain("|");
    expect(md).toContain("| 3 | 30 |");
    expect(md).toContain("|  | 17 |");
  });

  it("search 关键字搜索命中 value 输出 JSON 行与 markdown 行", async () => {
    const file = writeJson("data.json", fixture());
    await runCli(["search", "Bob", file, "--format", "json", "--value-only"]);
    const hits = outLines.map((l) => JSON.parse(l));
    expect(hits.length).toBeGreaterThan(0);
    expect(hits.some((h) => h.value === "Bob" && String(h.path).includes("users"))).toBe(true);

    outLines = [];
    await runCli(["search", "Alice", file]);
    const md = outLines.join("\n");
    expect(md).toContain("- `");
    expect(md).toContain("(key=");
  });
});
