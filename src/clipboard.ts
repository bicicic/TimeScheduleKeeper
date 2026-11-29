/** HTML貼り付けでは名前付きリンク、通常の貼り付けではURLを使えるよう同時に格納する。 */
export async function writeScheduleClipboard(data: {
  text: string;
  html: string;
}) {
  if (typeof ClipboardItem !== "undefined" && navigator.clipboard?.write) {
    try {
      await navigator.clipboard.write([
        new ClipboardItem({
          "text/plain": new Blob([data.text], { type: "text/plain" }),
          "text/html": new Blob([data.html], { type: "text/html" }),
        }),
      ]);
      return;
    } catch {
      // HTML形式が利用できないブラウザーでは、従来のURLコピーに切り替える。
    }
  }
  await navigator.clipboard.writeText(data.text);
}
