const assert = require("node:assert/strict");
const test = require("node:test");

const {
  indexPersonalizedAttachments,
  resolveAttachmentNames,
  summarizeRecipientAttachments,
} = require("../dist/modules/data/attachment-mapping.js");

const file = (id, filename, overrides = {}) => ({
  id,
  filename,
  relativePath: null,
  common: false,
  available: true,
  sizeBytes: 60,
  ...overrides,
});

test("matches literal, case-sensitive names and resolves duplicates by exact relative path", () => {
  const index = indexPersonalizedAttachments([
    file("first", "Résumé.pdf", { relativePath: "June/Résumé.pdf" }),
    file("second", "Résumé.pdf", { relativePath: "July/Résumé.pdf" }),
    file("literal", "[invoice].pdf"),
    file("whitespace", " leading.pdf"),
    file("expired", "expired.pdf", { available: false }),
    file("common", "common.pdf", { common: true }),
  ]);

  assert.deepEqual(
    resolveAttachmentNames(
      "Résumé.pdf; July/Résumé.pdf ;[invoice].pdf; leading.pdf;résumé.pdf;expired.pdf;common.pdf",
      index,
    ),
    {
      ids: ["second", "literal", "whitespace"],
      issues: [
        { name: "Résumé.pdf", status: "ambiguous" },
        { name: "résumé.pdf", status: "missing" },
        { name: "expired.pdf", status: "unavailable" },
        { name: "common.pdf", status: "missing" },
      ],
    },
  );
});

test("counts common and mapped bytes once per recipient and estimates base64 line wrapping", () => {
  const common = file("common", "common.pdf", { common: true });
  const personalized = file("mapped", "invoice.pdf");
  assert.deepEqual(
    summarizeRecipientAttachments(
      [common, personalized, common, file("other", "other.pdf")],
      new Set(["common", "mapped"]),
    ),
    { count: 2, storedBytes: 120, encodedBodyBytes: 168 },
  );
});
