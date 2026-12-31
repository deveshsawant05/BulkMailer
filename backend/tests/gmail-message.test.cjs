const assert = require("node:assert/strict");
const { test } = require("node:test");
const { Response } = globalThis;

const message = {
  from: "owner@example.com",
  displayName: "Émilie",
  to: "to@example.com",
  cc: ["cc@example.com"],
  bcc: ["bcc@example.com"],
  subject: "Bonjour André",
  html: "<p>Bonjour André</p>",
  attachments: [],
};
const attachment = {
  id: "file-1",
  filename: "example.txt",
  contentType: "text/plain",
  bytes: Buffer.from("synthetic attachment"),
};

test("MIME encodes Unicode and attaches unique files while preserving the Gmail envelope", async () => {
  const { composeGmailMessage } = await import("../dist/modules/gmail/message.js");
  const { mime } = await composeGmailMessage({
    ...message,
    replyTo: "reply@example.com",
    attachments: [attachment, attachment],
  });
  const raw = mime.toString();
  for (const header of [
    /^From: =\?UTF-8\?[QB]\?.*\?= <owner@example\.com>\r$/im,
    /^To: to@example\.com\r$/im,
    /^Cc: cc@example\.com\r$/im,
    /^Bcc: bcc@example\.com\r$/im,
    /^Reply-To: reply@example\.com\r$/im,
    /^Subject: =\?UTF-8\?[QB]\?.*\?=\r$/im,
    /Content-Type: multipart\/mixed/i,
    /Content-Type: text\/html/i,
  ]) {
    assert.match(raw, header);
  }
  assert.equal(raw.match(/Content-Disposition: attachment/g)?.length, 1);
  assert.ok(raw.includes(attachment.bytes.toString("base64")));
});

test("MIME rejects injected headers, unsafe filenames, and oversized messages", async () => {
  const { composeGmailMessage, gmailMimeLimit } = await import("../dist/modules/gmail/message.js");
  for (const hostile of [
    { subject: "subject\r\nBcc: other@example.com" },
    { displayName: "sender\nBcc: other@example.com" },
    { cc: ["one@example.com, two@example.com"] },
    { attachments: [{ ...attachment, filename: "../file.txt" }] },
  ]) {
    assert.deepEqual(await composeGmailMessage({ ...message, ...hostile }), {
      error: "invalid_message",
    });
  }
  assert.deepEqual(
    await composeGmailMessage({ ...message, html: "é".repeat(gmailMimeLimit / 2) }),
    {
      error: "message_too_large",
    },
  );
});

test("Gmail media upload uses exact MIME bytes and never reissues an ambiguous request", async () => {
  const { submitGmailMessage } = await import("../dist/modules/gmail/submission.js");
  const mime = Buffer.from("synthetic message");
  for (const [respond, expected] of [
    [
      () => Response.json({ id: "accepted-id" }),
      { status: "accepted", providerMessageId: "accepted-id" },
    ],
    [() => Response.json({}), { status: "uncertain" }],
    [() => new Response(null, { status: 408 }), { status: "uncertain" }],
    [() => new Response(null, { status: 429 }), { status: "uncertain" }],
    [() => new Response(null, { status: 503 }), { status: "uncertain" }],
    [() => new Response(null, { status: 401 }), { status: "reconnect_required" }],
    [() => new Response(null, { status: 413 }), { status: "rejected" }],
    [
      () => {
        throw new Error("simulated lost response");
      },
      { status: "uncertain" },
    ],
  ]) {
    const requests = [];
    const result = await submitGmailMessage("synthetic-token", mime, async (url, request) => {
      requests.push({ url, request });
      return respond();
    });
    assert.equal(requests.length, 1);
    const [{ url, request }] = requests;
    assert.equal(
      url,
      "https://gmail.googleapis.com/upload/gmail/v1/users/me/messages/send?uploadType=media",
    );
    assert.equal(request.headers.Authorization, "Bearer synthetic-token");
    assert.equal(request.headers["Content-Type"], "message/rfc822");
    assert.equal(Number(request.headers["Content-Length"]), mime.length);
    assert.equal(request.body, mime);
    assert.equal(request.redirect, "error");
    assert.deepEqual(result, expected);
  }
  const oversized = Buffer.alloc(36_700_161);
  let oversizedCalls = 0;
  assert.deepEqual(
    await submitGmailMessage("synthetic-token", oversized, async () => {
      oversizedCalls += 1;
      return Response.json({ id: "unexpected" });
    }),
    { status: "rejected" },
  );
  assert.equal(oversizedCalls, 0);
});
