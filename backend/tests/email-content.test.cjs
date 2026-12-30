const assert = require("node:assert/strict");
const { test } = require("node:test");
const sharp = require("sharp");
const {
  safeEmail,
  renderExamples,
  standardDesign,
  standardHtml,
  visualDesign,
} = require("../dist/modules/data/email-content.js");
const { normalizeImage } = require("../dist/modules/data/image-storage.js");

test("stored email formatting survives while active HTML and external CSS are removed", () => {
  const html = safeEmail(
    '<p style="color:#113399;background-image:url(https://example.invalid/p)">Email</p>' +
      '<form><input name="example"></form><iframe src="https://example.invalid/"></iframe>' +
      '<script>fixture</script><meta http-equiv="refresh" content="0;url=https://example.invalid/">' +
      '<a href="javascript:void(0)" onclick="void(0)">Link</a><img src="data:image/png;base64,AA" alt="Image">' +
      '<svg><title>SVG</title></svg><style>@import "https://example.invalid";</style>',
  );
  assert.match(html, /color:#113399/);
  assert.match(html, /alt="Image"/);
  assert.doesNotMatch(
    html,
    /iframe|form|onclick|javascript|data:image|background-image|@import|<svg|<script|<meta/,
  );
});

test("editable document attributes preserve supported formatting and reject extra CSS declarations", () => {
  const attrs = {
    color: "#113399",
    lineHeight: "1.5",
    fontFamily: "Arial; background-image: url(https://example.invalid/fixture)",
    colwidth: [120, 240],
  };
  const doc = { type: "doc", content: [{ type: "paragraph", attrs }] };
  assert.deepEqual(standardDesign(doc).content[0].attrs, { ...attrs, fontFamily: null });
});

test("contextual examples preserve structure, encode URL segments and reject header controls", () => {
  const html =
    '<p>{{first}}</p><a href="https://example.invalid/{{segment}}">Go</a>' +
    '<a href="{{destination}}">Destination</a><img src="{{image}}" alt="Photo">';
  const result = renderExamples(html, "Hello {{first}}", {
    first: "<strong>example</strong>",
    segment: "a/b?c",
    destination: "data:text/html,fixture",
    image: "javascript:void(0)",
  });
  assert.match(result.html, /&lt;strong&gt;/);
  assert.match(result.html, /a%2Fb%3Fc/);
  assert.doesNotMatch(result.html, /javascript|<strong>/);
  assert.match(result.html, /<a>Destination<\/a>/);
  assert.throws(() => renderExamples(html, "Hello {{first}}", { first: "Fixture\r\nBcc" }));
});

test("standard and visual content are validated and images are normalized", async () => {
  assert.equal(
    standardHtml({
      type: "doc",
      content: [
        { type: "paragraph", content: [{ type: "text", text: "Hi", marks: [{ type: "bold" }] }] },
      ],
    }),
    "<p><strong>Hi</strong></p>",
  );
  assert.throws(() => standardHtml({ type: "doc", content: [{ type: "unsupported" }] }));
  assert.throws(() =>
    visualDesign({ body: { rows: [{ columns: [{ contents: [{ type: "form", values: {} }] }] }] } }),
  );
  const image = await sharp({ create: { width: 16, height: 16, channels: 3, background: "blue" } })
    .png()
    .toBuffer();
  const normalized = await normalizeImage(image);
  assert.equal(normalized.type, "image/png");
  assert.equal((await sharp(normalized.bytes).metadata()).width, 16);
  await assert.rejects(normalizeImage(Buffer.from("<svg/>")));
  await assert.rejects(normalizeImage(image.subarray(0, 20)));
});
