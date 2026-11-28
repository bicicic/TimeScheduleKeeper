import { expect, it } from "vitest";
import { normalizeTimeInput } from "./time-input";
it.each([
  ["0930", "09:30"],
  ["930", "09:30"],
  ["9:30", "09:30"],
  ["09:30", "09:30"],
  ["００：００", "00:00"],
  ["２３５９", "23:59"],
  [" 0000 ", "00:00"],
])("%s を %s に揃える", (input, expected) =>
  expect(normalizeTimeInput(input)).toBe(expected),
);
it.each(["", "24:00", "2360", "9:3", "30", "-100", "10:00:00", "hello"])(
  "%s は不正時刻として扱う",
  (input) => expect(normalizeTimeInput(input)).toBeNull(),
);

it.each([
  ["０９３０", "09:30"],
  ["９３０", "09:30"],
  ["９：３０", "09:30"],
  ["０9：3０", "09:30"],
  ["　０９：３０　", "09:30"],
])("全角・混在入力 %s を半角化して受理する", (input, expected) =>
  expect(normalizeTimeInput(input)).toBe(expected),
);
it.each(["２４：００", "２３：６０", "９：３", "ＡＢ：ＣＤ"])(
  "半角化後も不正な %s は拒否する",
  (input) => expect(normalizeTimeInput(input)).toBeNull(),
);
