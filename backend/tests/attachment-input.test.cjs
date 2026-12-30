const assert = require("node:assert/strict");
const test = require("node:test");
const sharp = require("sharp");
const { crc32 } = require("node:zlib");

const {
  attachmentMetadata,
  maxAttachmentBytes,
  validateAttachmentBytes,
} = require("../dist/modules/data/attachment-input.js");

test("validates display filenames and relative paths without changing their spelling", () => {
  const metadata = {
    filename: "Résumé; June.pdf",
    relativePath: "June/Résumé; June.pdf",
    common: false,
  };
  assert.deepEqual(attachmentMetadata.parse(metadata), metadata);
  for (const path of [
    "../Résumé; June.pdf",
    "/Résumé; June.pdf",
    "June/other.pdf",
    "C:/Résumé; June.pdf",
  ]) {
    assert.equal(attachmentMetadata.safeParse({ ...metadata, relativePath: path }).success, false);
  }
  assert.equal(
    attachmentMetadata.safeParse({ ...metadata, filename: "line\rbreak.pdf" }).success,
    false,
  );
});

test("checks actual bytes, rejects oversized files, and rejects executable or disguised input", async () => {
  const png = await sharp({
    create: { width: 2, height: 2, channels: 3, background: "white" },
  })
    .png()
    .toBuffer();
  assert.equal(await validateAttachmentBytes("image.png", png), "image/png");
  assert.equal(await validateAttachmentBytes("sheet.csv", Buffer.from("Email,Name\n")), "text/csv");
  await assert.rejects(validateAttachmentBytes("image.jpg", png), { code: "VALIDATION_ERROR" });
  await assert.rejects(validateAttachmentBytes("image.png", png.subarray(0, 24)), {
    code: "VALIDATION_ERROR",
  });
  await assert.rejects(validateAttachmentBytes("broken.pdf", Buffer.from("%PDF-1.7\n")), {
    code: "VALIDATION_ERROR",
  });
  await assert.rejects(validateAttachmentBytes("program.exe", png), { code: "VALIDATION_ERROR" });
  await assert.rejects(validateAttachmentBytes("program.txt", Buffer.from([77, 90, 0, 0])), {
    code: "VALIDATION_ERROR",
  });
  await assert.rejects(validateAttachmentBytes("large.txt", Buffer.alloc(maxAttachmentBytes + 1)), {
    code: "PAYLOAD_TOO_LARGE",
  });
});

function zip(entries) {
  const local = [];
  const central = [];
  let offset = 0;
  for (const [filename, content, encrypted = false] of entries) {
    const name = Buffer.from(filename);
    const bytes = Buffer.from(content);
    const header = Buffer.alloc(30);
    header.writeUInt32LE(0x04034b50);
    header.writeUInt16LE(20, 4);
    header.writeUInt16LE(Number(encrypted), 6);
    header.writeUInt32LE(crc32(bytes), 14);
    header.writeUInt32LE(bytes.length, 18);
    header.writeUInt32LE(bytes.length, 22);
    header.writeUInt16LE(name.length, 26);
    const index = Buffer.alloc(46);
    index.writeUInt32LE(0x02014b50);
    header.copy(index, 6, 4);
    index.writeUInt32LE(offset, 42);
    local.push(header, name, bytes);
    central.push(index, name);
    offset += header.length + name.length + bytes.length;
  }
  const directory = Buffer.concat(central);
  const end = Buffer.alloc(22);
  end.writeUInt32LE(0x06054b50);
  end.writeUInt16LE(entries.length, 8);
  end.writeUInt16LE(entries.length, 10);
  end.writeUInt32LE(directory.length, 12);
  end.writeUInt32LE(offset, 16);
  return Buffer.concat([...local, directory, end]);
}

test("checks bounded ZIP and Office containers and refuses traversal, encryption and active entries", async () => {
  assert.equal(
    await validateAttachmentBytes("files.zip", zip([["notes/readme.txt", "Fixture"]])),
    "application/zip",
  );
  for (const [extension, part, type] of [
    ["docx", "word/document.xml", "wordprocessingml.document"],
    ["xlsx", "xl/workbook.xml", "spreadsheetml.sheet"],
    ["pptx", "ppt/presentation.xml", "presentationml.presentation"],
  ]) {
    const mime = "application/vnd.openxmlformats-officedocument." + type;
    const office = [
      [
        "[Content_Types].xml",
        `<Types><Override PartName="/${part}" ContentType="${mime}.main+xml"/></Types>`,
      ],
      ["_rels/.rels", "<Relationships/>"],
      [part, "<document/>"],
    ];
    assert.equal(await validateAttachmentBytes("file." + extension, zip(office)), mime);
    await assert.rejects(
      validateAttachmentBytes(
        "file." + extension,
        zip([...office, ["word/vbaProject.bin", "fixture"]]),
      ),
      { code: "VALIDATION_ERROR" },
    );
  }
  for (const entries of [
    [["../readme.txt", "Fixture"]],
    [["notes.txt", "Fixture", true]],
    [["program.exe", "MZ"]],
    [["fake.png", "MZ"]],
  ])
    await assert.rejects(validateAttachmentBytes("files.zip", zip(entries)), {
      code: "VALIDATION_ERROR",
    });
});
