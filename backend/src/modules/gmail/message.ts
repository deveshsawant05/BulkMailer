import nodemailer from "nodemailer";
import { z } from "zod";
import { attachmentMetadata, maxAttachmentBytes } from "../data/attachment-input.ts";
import { senderAddress } from "./google.ts";

export const gmailMimeLimit = 36_700_160;
const gmailAttachmentLimit = 25_000_000;
const headerText = z.string().refine((value) => value.isWellFormed() && !/\p{Cc}/u.test(value));

type Attachment = {
  id: string;
  filename: string;
  contentType: string;
  bytes: Buffer;
};

type Message = {
  from: string;
  displayName?: string;
  to: string;
  cc: string[];
  bcc: string[];
  replyTo?: string;
  subject: string;
  html: string;
  attachments: Attachment[];
};

const composer = nodemailer.createTransport({
  streamTransport: true,
  buffer: false,
  newline: "windows",
  disableFileAccess: true,
  disableUrlAccess: true,
});

// The caller supplies the authorized sender and the rendered HTML from the campaign snapshot.
export async function composeGmailMessage(
  message: Message,
): Promise<{ mime: Buffer } | { error: "invalid_message" | "message_too_large" }> {
  const addresses = [message.from, message.to, ...message.cc, ...message.bcc];
  if (message.replyTo !== undefined) addresses.push(message.replyTo);
  if (
    addresses.length > 502 ||
    !addresses.every((address) => senderAddress.safeParse(address).success) ||
    !headerText.max(998).safeParse(message.subject).success ||
    !headerText.max(200).safeParse(message.displayName ?? "").success
  ) {
    return { error: "invalid_message" };
  }

  const attachments = [...new Map(message.attachments.map((file) => [file.id, file])).values()];
  if (
    attachments.some(
      (file) =>
        !attachmentMetadata.safeParse({
          filename: file.filename,
          relativePath: null,
          common: true,
        }).success ||
        !/^[a-z0-9][a-z0-9.+-]*\/[a-z0-9][a-z0-9.+-]*$/i.test(file.contentType) ||
        !file.bytes.length ||
        file.bytes.length > maxAttachmentBytes,
    )
  ) {
    return { error: "invalid_message" };
  }
  if (
    attachments.reduce((total, file) => total + file.bytes.length, 0) > gmailAttachmentLimit ||
    Buffer.byteLength(message.html) > gmailMimeLimit
  ) {
    return { error: "message_too_large" };
  }

  const result = await composer.sendMail({
    from: { name: message.displayName ?? "", address: message.from },
    to: message.to,
    cc: message.cc,
    bcc: message.bcc,
    replyTo: message.replyTo,
    subject: message.subject,
    html: message.html,
    attachments: attachments.map((file) => ({
      filename: file.filename,
      content: file.bytes,
      contentType: file.contentType,
    })),
  });
  // Stream transport retains Bcc for Gmail's envelope processing.
  // Accumulate into one bounded buffer instead of retaining chunks and concatenating them.
  const mime = Buffer.allocUnsafe(gmailMimeLimit);
  let length = 0;
  for await (const chunk of result.message) {
    if (!Buffer.isBuffer(chunk)) throw new Error("Expected MIME bytes");
    if (length + chunk.length > gmailMimeLimit) return { error: "message_too_large" };
    chunk.copy(mime, length);
    length += chunk.length;
  }
  return { mime: mime.subarray(0, length) };
}
