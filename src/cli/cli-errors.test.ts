// CLI 错误与边界契约: 直接抛错 / exitCode=2 / on-error skip 分支
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { runCli } from "./main.js";
import { parseQueries } from "./shared.js";

const tempDirs: string[] = [];
let dir = "";
let outLines: string[] = [];
let errLines: string[] = [];
let savedExitCode: string | number | null | undefined;

function writeRaw(name: string, content: string): string {
  const p = join(dir, name);
  writeFileSync(p, content, "utf-8");
  return p;
}

beforeEach(() => {
  savedExitCode = process.exitCode;
  process.exitCode = undefined;
  dir = mkdtempSync(join(tmpdir(), "ja-cli-err-test-"));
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

describe("json-analyze runCli 错误与边界", () => {
  it("get 缺少 path 参数抛错", async () => {
    await expect(runCli(["get"])).rejects.toThrow("missing path argument");
    expect(process.exitCode).toBeUndefined();
  });

  it("get 路径无匹配时设 exitCode=2 并在 stderr 给出提示, 不输出 stdout", async () => {
    const file = writeRaw("data.json", JSON.stringify({ users: [{ name: "Alice" }] }));
    await runCli(["get", "root.user", file]);
    expect(outLines).toEqual([]);
    expect(process.exitCode).toBe(2);
    expect(errLines.join("\n")).toContain("no match for path: root.user");
  });

  it("search 缺少 pattern 参数抛错", async () => {
    await expect(runCli(["search"])).rejects.toThrow("missing pattern argument");
  });

  it("输入文件不存在抛 input not found 错误", async () => {
    await expect(runCli(["get", "root.a", "/mock/missing-file-9f2c.json"])).rejects.toThrow(
      /input not found: \/mock\/missing-file-9f2c\.json/
    );
  });

  it("未知子命令名被当作 overview 的文件参数并报 input not found", async () => {
    await expect(runCli(["not-a-real-subcmd"])).rejects.toThrow("input not found: not-a-real-subcmd");
  });

  it("overview 读取非法 JSON 直接抛 invalid JSON 错误", async () => {
    const bad = writeRaw("bad.json", "{ broken json");
    await expect(runCli([bad])).rejects.toThrow(/invalid JSON \(/);
  });

  it("analyze 默认 --on-error skip 跳过坏文件打 stderr, --on-error fail 则抛出", async () => {
    const bad = writeRaw("bad.json", "not-json");
    await runCli(["analyze", bad]);
    expect(outLines).toEqual([]);
    expect(errLines.join("\n")).toContain("skip:");
    expect(errLines.join("\n")).toContain("invalid JSON");

    errLines = [];
    await expect(runCli(["analyze", bad, "--on-error", "fail"])).rejects.toThrow(/invalid JSON \(/);
  });

  it("非法 --format 在各子命令统一抛 unknown format", async () => {
    const file = writeRaw("data.json", JSON.stringify({ a: 1 }));
    await expect(runCli([file, "--format", "yaml"])).rejects.toThrow('unknown format "yaml"');
    await expect(runCli(["filter", file, "-f", "yaml"])).rejects.toThrow('unknown format "yaml"');
    await expect(runCli(["get", "root.a", file, "-f", "xml"])).rejects.toThrow('unknown format "xml"');
  });

  it("diff / compare 参数不足时抛出对应用法错误", async () => {
    const a = writeRaw("a.json", JSON.stringify({ a: 1 }));
    await expect(runCli(["diff", a])).rejects.toThrow("diff requires two files");
    await expect(runCli(["compare", "root.a"])).rejects.toThrow("need at least 2 paths to compare");
  });

  it("get 目录内多文件输入时拒绝并要求单文件", async () => {
    writeRaw("one.json", JSON.stringify({ a: 1 }));
    writeRaw("two.json", JSON.stringify({ a: 2 }));
    await expect(runCli(["get", "root.a", dir])).rejects.toThrow(/get 仅支持单文件输入/);
  });

  it("parseQueries 非法查询 token 抛错, lenient 模式跳过", () => {
    expect(() => parseQueries(["notAQuery!!"])).toThrow(/invalid query token/);
    expect(parseQueries(["notAQuery!!", "a=1"], true)).toEqual([{ key: "a", op: "=", value: "1" }]);
  });
});
