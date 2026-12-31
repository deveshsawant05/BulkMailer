import { z } from "zod";
import { senderAddress, type GmailConfig, type GoogleGmail } from "../gmail/google.ts";

export const acceptanceSubject = "BulkMailer Phase 10 acceptance";
export const acceptanceHtml =
  "<p>Hello Sample Recipient,</p><p>BulkMailer Phase 10 synthetic acceptance message.</p>";
export const acceptanceAttachments = [
  { filename: "acceptance-common.txt", common: true, content: "Synthetic common attachment.\n" },
  {
    filename: "acceptance-sample-recipient.txt",
    common: false,
    content: "Synthetic attachment for Sample Recipient.\n",
  },
] as const;

export function readLiveApproval(
  env: NodeJS.ProcessEnv,
  provider?: { config: GmailConfig; google: GoogleGmail },
) {
  const approval = env.BULKMAILER_DELIVERY_LIVE_APPROVAL_ID;
  if (!approval) return undefined;
  if (
    !provider ||
    env.BULKMAILER_DELIVERY_MODE !== "synthetic" ||
    env.BULKMAILER_DELIVERY_ENVIRONMENT !== "development" ||
    env.NODE_ENV === "production"
  )
    throw new Error(
      "Controlled Gmail acceptance needs the development delivery runtime and Gmail configuration",
    );

  const approvalId = z.uuid().parse(approval);
  const campaignId = z.uuid().parse(env.BULKMAILER_DELIVERY_LIVE_CAMPAIGN_ID);
  const senderId = z.uuid().parse(env.BULKMAILER_DELIVERY_LIVE_SENDER_ID);
  const from = senderAddress.parse(env.BULKMAILER_DELIVERY_LIVE_FROM);
  const to = senderAddress.parse(env.BULKMAILER_DELIVERY_LIVE_TO);
  const cc = env.BULKMAILER_DELIVERY_LIVE_CC
    ? [senderAddress.parse(env.BULKMAILER_DELIVERY_LIVE_CC)]
    : [];
  const bcc = [senderAddress.parse(env.BULKMAILER_DELIVERY_LIVE_BCC)];
  if (new Set([to, ...cc, ...bcc]).size !== 1 + cc.length + bcc.length)
    throw new Error("Controlled Gmail destinations must be distinct");
  return { approvalId, campaignId, senderId, from, to, cc, bcc, ...provider };
}

export type LiveApproval = NonNullable<ReturnType<typeof readLiveApproval>>;
