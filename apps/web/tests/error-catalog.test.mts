import assert from "node:assert/strict";
import test from "node:test";

import "./support/register-aliases.mjs";

// Loaded after the alias hooks are registered (static imports would link first).
const { ApiUnreachableError, describeError, errorMessage, statusError, toApiError } = await import("../src/lib/api/client.ts");

/** A google.rpc.Status response body as the API sends it. */
function failure(status: number, code: string, message: string, reason?: string) {
  const details = reason ? [{ "@type": "type.googleapis.com/google.rpc.ErrorInfo", reason, domain: "bomesh.app" }] : [];
  return toApiError(status, { error: { code: status, status: code, message, details } });
}

const RAW = "Permission 'workspaces.testIamPermissions' denied on resource 'workspaces/fc123e4f-0f6b-446d-9080-7580a6f6501f' (or it might not exist)";

test("a refusal never shows the server's message, resource names or IDs", () => {
  const described = describeError(failure(403, "PERMISSION_DENIED", RAW));
  assert.ok(!described.message.includes("workspaces/") && !described.message.includes("Permission"), described.message);
  assert.equal(described.action, "none", "asking again gets the same answer: no Try again");
  assert.ok(!errorMessage(failure(404, "NOT_FOUND", "Item 'workspaces/x/items/y' was not found.")).includes("workspaces/"));
});

test("a known reason wins over its status family", () => {
  const conflict = describeError(failure(409, "ABORTED", "The etag does not match.", "ETAG_MISMATCH"));
  assert.equal(conflict.action, "reload");
  const stopped = describeError(failure(503, "UNAVAILABLE", "upstream reset", "MODEL_STREAM_ERROR"));
  assert.equal(stopped.message, "Trợ lý không trả lời được. Hãy thử lại.");
  assert.equal(stopped.action, "retry");
  // An unknown reason falls back to its status family, not to the server text.
  const unknown = describeError(failure(400, "FAILED_PRECONDITION", "Some internal precondition text.", "SOMETHING_NEW"));
  assert.equal(unknown.message, "Chưa thể làm việc này lúc này.");
});

test("failures that a later attempt can fix offer one; unknown server failures too", () => {
  assert.equal(describeError(new ApiUnreachableError()).action, "retry");
  assert.equal(describeError(failure(429, "RESOURCE_EXHAUSTED", "slow down")).action, "retry");
  assert.equal(describeError(failure(500, "INTERNAL", "Traceback …")).action, "retry");
  assert.ok(!describeError(failure(500, "INTERNAL", "Traceback (most recent call last)")).message.includes("Traceback"));
});

test("a page that failed to load never asks the person to check what they entered", () => {
  const invalid = failure(400, "INVALID_ARGUMENT", "filter: unknown field 'membership'.");
  assert.equal(describeError(invalid).message, "Hãy kiểm tra lại thông tin vừa nhập.");
  assert.deepEqual(describeError(invalid, { load: true }), { message: "Đã xảy ra lỗi. Hãy thử lại.", action: "retry" });
});

test("an Operation's or a stream's status reads like the request that failed", () => {
  const archived = statusError({ code: 9, message: "The workspace is archived.", details: [{ "@type": "type.googleapis.com/google.rpc.ErrorInfo", reason: "WORKSPACE_ARCHIVED" }] });
  assert.equal(archived.code, "FAILED_PRECONDITION");
  assert.equal(archived.status, 400);
  assert.equal(errorMessage(archived), "Không gian làm việc này đã được lưu trữ, nên không thể thay đổi.");
  assert.equal(describeError(statusError({ code: 7, message: RAW })).action, "none");
});

test("errors the app throws keep their own message", () => {
  assert.equal(errorMessage(new Error("Tệp xuất vẫn đang được chuẩn bị.")), "Tệp xuất vẫn đang được chuẩn bị.");
});
