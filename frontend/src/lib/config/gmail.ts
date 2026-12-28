import "server-only";

import { parseConfigUrl } from "./public-validation.cjs";

const CALLBACK_PATH = "/api/auth/gmail/callback";

type GmailConfig =
  | { clientId: string; clientSecret: string; redirectUri: string; encryptionKey: Buffer }
  | { error: string };

export function getGmailConfig(): GmailConfig {
  const clientId = process.env.GOOGLE_CLIENT_ID;
  const clientSecret = process.env.GOOGLE_CLIENT_SECRET;
  if (!clientId?.trim()) return { error: "GOOGLE_CLIENT_ID is required for Gmail authorization." };
  if (!clientSecret?.trim()) {
    return { error: "GOOGLE_CLIENT_SECRET is required for Gmail authorization." };
  }

  const encryptionKey = Buffer.from(process.env.ENCRYPTION_KEY ?? "", "utf8");
  if (encryptionKey.length !== 32)
    return { error: "ENCRYPTION_KEY must be exactly 32 UTF-8 bytes." };

  const localDev = process.env.NODE_ENV === "development";
  const redirectUri =
    process.env.GOOGLE_REDIRECT_URI ??
    (localDev ? `http://localhost:3000${CALLBACK_PATH}` : undefined);
  const callback = parseConfigUrl(redirectUri, localDev);
  if (
    !redirectUri ||
    !callback ||
    callback.pathname !== CALLBACK_PATH ||
    redirectUri.slice(redirectUri.indexOf("/", redirectUri.indexOf("://") + 3)) !== CALLBACK_PATH
  ) {
    return {
      error: `GOOGLE_REDIRECT_URI must be an HTTPS URL with path ${CALLBACK_PATH}. Loopback HTTP is allowed in development.`,
    };
  }

  return { clientId, clientSecret, redirectUri, encryptionKey };
}
