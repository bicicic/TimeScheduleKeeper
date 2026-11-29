import { afterEach, describe, expect, it, vi } from "vitest";
import { writeScheduleClipboard } from "./clipboard";

afterEach(() => vi.unstubAllGlobals());

describe("予定表リンクのクリップボード書き込み", () => {
  const data = {
    text: "https://example.com/?schedule=test",
    html: '<a href="https://example.com/?schedule=test">タイムスケジュール ：講演</a>',
  };
  // ネイティブAPIへ渡すMIME形式と内容を検査し、貼り付け先による使い分けを確認する。
  class TestClipboardItem {
    constructor(public data: Record<string, Blob>) {}
  }
  it("HTMLとプレーンテキストを1つの項目に格納する", async () => {
    const write = vi.fn().mockResolvedValue(undefined);
    const writeText = vi.fn();
    vi.stubGlobal("ClipboardItem", TestClipboardItem);
    vi.stubGlobal("navigator", { clipboard: { write, writeText } });
    await writeScheduleClipboard(data);
    const items = write.mock.calls[0][0] as TestClipboardItem[];
    expect(items).toHaveLength(1);
    expect(await items[0].data["text/plain"].text()).toBe(data.text);
    expect(await items[0].data["text/html"].text()).toBe(data.html);
    expect(writeText).not.toHaveBeenCalled();
  });
  it("HTMLコピー非対応では通常のURLをコピーする", async () => {
    const writeText = vi.fn().mockResolvedValue(undefined);
    vi.stubGlobal("ClipboardItem", undefined);
    vi.stubGlobal("navigator", { clipboard: { writeText } });
    await writeScheduleClipboard(data);
    expect(writeText).toHaveBeenCalledWith(data.text);
  });
  it("HTML書き込みに失敗した場合も通常のURLコピーを試みる", async () => {
    const write = vi.fn().mockRejectedValue(new Error("HTML unavailable"));
    const writeText = vi.fn().mockResolvedValue(undefined);
    vi.stubGlobal("ClipboardItem", TestClipboardItem);
    vi.stubGlobal("navigator", { clipboard: { write, writeText } });
    await writeScheduleClipboard(data);
    expect(writeText).toHaveBeenCalledWith(data.text);
  });
  it("通常コピーも拒否された場合は呼び出し側へ失敗を通知する", async () => {
    vi.stubGlobal("ClipboardItem", undefined);
    vi.stubGlobal("navigator", {
      clipboard: { writeText: vi.fn().mockRejectedValue(new Error("denied")) },
    });
    await expect(writeScheduleClipboard(data)).rejects.toThrow("denied");
  });
});
