import assert from "node:assert/strict";
import test from "node:test";

import { expandPicked, zipMembers, type Picked } from "../src/modules/knowledge/upload-sources.ts";
import { makeZip } from "./support/zip.mts";

const accepts = ({ name, size }: { name: string; size: number }) => size > 0 && /\.(pdf|md|docx)$/i.test(name);

test("a ZIP adds its documents, flat, each with where it came from; stored and deflated members read back", async () => {
  const zip = await makeZip([
    { path: "Hồ sơ/", body: "" },
    { path: "Hồ sơ/Quy chế.pdf", body: "%PDF-1.4 quy che" },
    { path: "Hồ sơ/Học vụ/Hướng dẫn.md", body: "# Hướng dẫn\n".repeat(50), deflate: true },
  ]);
  const { added, leftOut, unreadable } = await expandPicked([{ file: new File([zip], "hoso.zip"), path: "" }], accepts);
  assert.deepEqual(unreadable, []);
  assert.deepEqual(leftOut, []);
  assert.deepEqual(
    added.map((a) => [a.file.name, a.where]),
    [
      ["Quy chế.pdf", "hoso.zip/Hồ sơ"],
      ["Hướng dẫn.md", "hoso.zip/Hồ sơ/Học vụ"],
    ],
  );
  assert.equal(await added[1].file.text(), "# Hướng dẫn\n".repeat(50));
});

test("system files are dropped silently; other types, nested ZIPs and escaping paths are counted per source", async () => {
  const zip = await makeZip([
    { path: "__MACOSX/._a.pdf", body: "x" },
    { path: "docs/.DS_Store", body: "x" },
    { path: "docs/a.pdf", body: "%PDF" },
    { path: "docs/photo.png", body: "png" },
    { path: "docs/inner.zip", body: "zip" },
    { path: "../evil.pdf", body: "%PDF" },
  ]);
  const { added, leftOut } = await expandPicked([{ file: new File([zip], "pack.zip"), path: "" }], accepts);
  assert.deepEqual(added.map((a) => a.file.name), ["a.pdf"]);
  // The climbing path is not a member at all; the image and the nested ZIP are left out.
  assert.deepEqual(leftOut, [{ source: "pack.zip", count: 2 }]);
});

test("folder files keep their folder, count what can't be sent under the top folder, and loose files pass through", async () => {
  const picked: Picked[] = [
    { file: new File(["%PDF"], "a.pdf"), path: "Thesis/Ch 1/a.pdf" },
    { file: new File(["x"], "b.png"), path: "Thesis/b.png" },
    { file: new File(["x"], ".hidden.md"), path: "Thesis/.hidden.md" },
    { file: new File(["anything"], "loose.png"), path: "" },
  ];
  const { added, leftOut } = await expandPicked(picked, accepts);
  assert.deepEqual(
    added.map((a) => [a.file.name, a.where]),
    [
      ["a.pdf", "Thesis/Ch 1"],
      ["loose.png", ""],
    ],
  );
  assert.deepEqual(leftOut, [{ source: "Thesis", count: 1 }]);
});

test("a ZIP inside a picked folder opens too; a file that isn't a ZIP is reported unreadable", async () => {
  const inner = await makeZip([{ path: "form.docx", body: "docx" }]);
  const picked: Picked[] = [
    { file: new File([inner], "forms.zip"), path: "Unit/forms.zip" },
    { file: new File(["not a zip"], "broken.zip"), path: "" },
  ];
  const { added, unreadable } = await expandPicked(picked, accepts);
  assert.deepEqual(added.map((a) => [a.file.name, a.where]), [["form.docx", "Unit/forms.zip"]]);
  assert.deepEqual(unreadable.map((f) => f.name), ["broken.zip"]);
});

test("names without the UTF-8 flag still decode as UTF-8 when they are", async () => {
  const zip = await makeZip([{ path: "Đơn xin.pdf", body: "%PDF", utf8Flag: false }]);
  assert.deepEqual((await zipMembers(zip)).map((m) => m.path), ["Đơn xin.pdf"]);
});
