import { expect, test, vi } from "vitest";
import { share } from "../src/share";

const picture = new File(["x"], "kolam.png", { type: "image/png" });
const failing = (name: string) => () => Promise.reject(Object.assign(new Error(name), { name }));

test("the picture goes to the phone's share sheet", async () => {
  const open = vi.fn(() => Promise.resolve());
  const save = vi.fn();

  expect(await share(picture, "words", { share: open, canShare: () => true }, save)).toBe("shared");
  expect(open).toHaveBeenCalledWith({ files: [picture], text: "words" });
  expect(save).not.toHaveBeenCalled();
});

test("closing the share sheet saves nothing", async () => {
  const save = vi.fn();

  expect(await share(picture, "", { share: failing("AbortError"), canShare: () => true }, save)).toBe("closed");
  expect(save).not.toHaveBeenCalled();
});

test.each([
  ["cannot share", {}],
  ["cannot share pictures", { share: () => Promise.resolve(), canShare: () => false }],
  ["refuses to share", { share: failing("NotAllowedError"), canShare: () => true }],
])("a browser that %s saves the picture", async (_, sharer) => {
  const save = vi.fn();
  vi.spyOn(console, "warn").mockImplementation(() => {});

  expect(await share(picture, "", sharer, save)).toBe("saved");
  expect(save).toHaveBeenCalledWith(picture);
});
