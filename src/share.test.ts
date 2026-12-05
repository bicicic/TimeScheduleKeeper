import { describe, expect, it } from "vitest";
import {
  loadScheduleUrl,
  readScheduleQuery,
  scheduleClipboardData,
  scheduleUrl,
} from "./share";
import type { State } from "./model";
const state = (): State => ({
  version: 1,
  name: "イベント 🎤",
  date: "2026-11-28",
  status: "ended",
  records: [{ id: "a", started: 1, ended: 2 }],
  sessions: [
    { id: "a", title: "日本語 & + # ? / 🎤", start: "10:00", end: "10:30" },
    { id: "b", title: "質疑", start: "10:30", end: "11:00" },
  ],
});
const query = (data: unknown) =>
  new URLSearchParams({ schedule: JSON.stringify(data) }).toString();
describe("予定表URL", () => {
  it("日本語・記号・連続した時刻を往復でき、実績や内部IDは共有しない", async () => {
    const s = state();
    const url = new URL(
      await scheduleUrl("https://example.com/repo/?other=1#top", s),
    );
    const schedule = (await readScheduleQuery(url.search))!;
    const sessions = schedule.sessions;
    expect(schedule.name).toBe(s.name);
    expect(
      sessions.map(({ title, start, end }) => ({ title, start, end })),
    ).toEqual(
      s.sessions.map(({ title, start, end }) => ({ title, start, end })),
    );
    expect(sessions[0].id).not.toBe("a");
    expect(url.pathname).toBe("/repo/");
    expect(url.searchParams.get("other")).toBe("1");
    expect(url.searchParams.get("schedule")).toMatch(/^z1\.[A-Za-z0-9_-]+$/);
  });
  it("クエリーなし、破損、形式不正、未対応版、重複を判別する", async () => {
    await expect(readScheduleQuery("?other=1")).resolves.toBeNull();
    for (const q of [
      "?schedule=no",
      query({ version: 2, sessions: [] }),
      query({ v: 2, t: [600, 610], s: [null] }),
      query({ v: 2, t: [], s: [] }),
      "?schedule=a&schedule=b",
    ])
      await expect(readScheduleQuery(q)).rejects.toThrow();
  });
  it("空タイトル、重複時刻、不正時刻、長すぎるデータを拒否する", async () => {
    const s = state();
    s.sessions[0].title = "";
    await expect(scheduleUrl("https://example.com/", s)).rejects.toThrow();
    s.sessions[0].title = "講演";
    s.sessions[1].start = "10:20";
    await expect(
      readScheduleQuery(
        query({ v: 2, t: [600, 590, 660], s: s.sessions.map((s) => s.title) }),
      ),
    ).rejects.toThrow();
    s.sessions[1].start = "99:00";
    await expect(
      readScheduleQuery(
        query({
          v: 2,
          t: [600, 1440, 1500],
          s: s.sessions.map((s) => s.title),
        }),
      ),
    ).rejects.toThrow();
    await expect(
      readScheduleQuery("?schedule=" + "a".repeat(64001)),
    ).rejects.toThrow();
  });
  it("既存のscheduleを置き換える", async () => {
    const url = new URL(
      await scheduleUrl("https://example.com/docs/?schedule=old", state()),
    );
    expect(url.searchParams.getAll("schedule")).toHaveLength(1);
  });
  it("共有URLを2,048文字以内に制限する", async () => {
    const s = state();
    s.sessions = Array.from({ length: 500 }, (_, i) => ({
      id: String(i),
      title: `第${i + 1}回：地域と未来について考えるワークショップ 🎤`,
      start: `${String(Math.floor(i / 60)).padStart(2, "0")}:${String(i % 60).padStart(2, "0")}`,
      end: `${String(Math.floor((i + 1) / 60)).padStart(2, "0")}:${String((i + 1) % 60).padStart(2, "0")}`,
    }));
    await expect(scheduleUrl("https://example.com/", s)).rejects.toThrow(
      "2,048文字以内",
    );
  });
  it("圧縮データの展開後サイズにも上限を適用する", async () => {
    const compressed = new Uint8Array(
      await new Response(
        new Blob(["x".repeat(65_000)])
          .stream()
          .pipeThrough(new CompressionStream("deflate")),
      ).arrayBuffer(),
    );
    let binary = "";
    for (const byte of compressed) binary += String.fromCharCode(byte);
    const encoded = btoa(binary)
      .replace(/\+/g, "-")
      .replace(/\//g, "_")
      .replace(/=+$/g, "");
    await expect(readScheduleQuery(`?schedule=z1.${encoded}`)).rejects.toThrow(
      "展開後",
    );
  });
});

it("有効なURLは保存済み予定と実績を置き換えて開始前にし、保存済みデータを読まない", async () => {
  const previous = state();
  let calls = 0;
  const fallback = () => {
    calls++;
    return { state: previous, error: "保存エラー" };
  };
  const result = await loadScheduleUrl(
    new URL(await scheduleUrl("https://example.com/", previous)).search,
    fallback,
  );
  expect(result.imported).toBe(true);
  expect(result.error).toBe("");
  expect(result.state.records).toEqual([]);
  expect(result.state.status).toBe("idle");
  expect(calls).toBe(0);
  expect(result.state.sessions[0].title).toBe(previous.sessions[0].title);
  expect(result.state.name).toBe(previous.name);
});
it("不正URLとクエリーなしでは保存済み予定・進行を維持する", async () => {
  const previous = state();
  const fallback = () => ({ state: previous, error: "" });
  const invalid = await loadScheduleUrl("?schedule=broken", fallback);
  expect(invalid.state).toBe(previous);
  expect(invalid.imported).toBe(false);
  expect(invalid.error).not.toBe("");
  const absent = await loadScheduleUrl("", fallback);
  expect(absent.state).toBe(previous);
  expect(absent.error).toBe("");
});

describe("境界時刻による短縮URL", () => {
  it("旧形式は取り込まず、既存の予定を維持する", async () => {
    const previous = state();
    const legacy = query({ version: 1, sessions: previous.sessions });
    await expect(readScheduleQuery(legacy)).rejects.toThrow();
    const result = await loadScheduleUrl(legacy, () => ({
      state: previous,
      error: "",
    }));
    expect(result.state).toBe(previous);
    expect(result.imported).toBe(false);
    expect(result.error).not.toBe("");
  });
  it.each([
    { v: 2, t: [600, 610], s: ["A", "B"] },
    { v: 2, t: [600, 600], s: ["A"] },
    { v: 2, t: [610, 600], s: ["A"] },
    { v: 2, t: [-1, 600], s: ["A"] },
    { v: 2, t: [600, 1440], s: ["A"] },
    { v: 2, t: [600.5, 610], s: ["A"] },
    { v: 2, t: ["600", 610], s: ["A"] },
    { v: 2, t: [600, 610], s: [""] },
    { v: 2, t: [600, 610], s: [null] },
    { v: 2, t: [600], s: [] },
  ])("壊れた短縮データを拒否する: %j", async (payload) =>
    expect(readScheduleQuery(query(payload))).rejects.toThrow(),
  );
  it("1件と日内両端の時刻も欠落なく復元する", async () => {
    const s = {
      ...state(),
      sessions: [
        { id: "a", title: "長時間のイベント 🎤", start: "00:00", end: "23:59" },
      ],
    };
    expect(
      (await readScheduleQuery(
        new URL(await scheduleUrl("https://example.com/", s)).search,
      ))!.sessions[0],
    ).toMatchObject({
      title: s.sessions[0].title,
      start: "00:00",
      end: "23:59",
    });
  });
});

describe("任意のイベント名とHTMLリンク", () => {
  it.each(["", "　 "])(
    "イベント名 %j は空欄でもURL生成・取り込みできる",
    async (name) => {
      const s = { ...state(), name };
      const url = new URL(await scheduleUrl("https://example.com/", s));
      expect((await readScheduleQuery(url.search))?.name).toBe(name);
      expect((await scheduleClipboardData(url.href, s)).html).toContain(
        ">タイムスケジュール</a>",
      );
      if (!name) expect(url.searchParams.get("schedule")).toContain("z1.");
    },
  );
  it("名前のないv:2のURLはイベント名を空欄で取り込む", async () => {
    const search = query({ v: 2, t: [600, 610], s: ["講演"] });
    const result = await loadScheduleUrl(search, () => ({
      state: state(),
      error: "",
    }));
    expect(result.imported).toBe(true);
    expect(result.state.name).toBe("");
  });
  it.each([null, 42, [], {}])(
    "不正なイベント名 %j は既存の予定を維持する",
    async (name) => {
      const previous = state();
      const result = await loadScheduleUrl(
        query({ v: 2, t: [600, 610], s: ["講演"], n: name }),
        () => ({ state: previous, error: "" }),
      );
      expect(result.imported).toBe(false);
      expect(result.state).toBe(previous);
      expect(result.error).not.toBe("");
    },
  );
  it("HTMLはイベント名を表示するリンク、プレーンテキストは同じ予定表のURLになる", async () => {
    const s = state();
    const data = await scheduleClipboardData("https://example.com/?other=1", s);
    expect(data.text).toBe(
      await scheduleUrl("https://example.com/?other=1", s),
    );
    expect(data.html).toContain(">タイムスケジュール ：イベント 🎤</a>");
    expect(data.html).toContain("&amp;schedule=");
    expect((await readScheduleQuery(new URL(data.text).search))?.name).toBe(
      s.name,
    );
    expect(data.text).not.toContain("<a");
  });
  it("イベント名にHTMLや引用符が含まれても文字列としてエスケープする", async () => {
    const name = "<img src=x onerror=\"alert(1)\"> & '講演'";
    const data = await scheduleClipboardData("https://example.com/?other=1", {
      ...state(),
      name,
    });
    expect(data.html).toContain(
      "&lt;img src=x onerror=&quot;alert(1)&quot;&gt; &amp; &#39;講演&#39;",
    );
    expect(data.html).not.toContain("<img");
    expect((await readScheduleQuery(new URL(data.text).search))?.name).toBe(
      name,
    );
  });
});
