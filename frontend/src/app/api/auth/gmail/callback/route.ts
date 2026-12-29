import { NextResponse } from "next/server";
import { google } from "googleapis";
import { createClient } from "@/lib/supabase/server";
import { getGmailConfig } from "@/lib/config/gmail";
import { persistGmailCredential } from "@/lib/backend/client";
import { encrypt } from "@/lib/gmail/token-encryption";

export async function GET(request: Request) {
  const { searchParams } = new URL(request.url);
  const code = searchParams.get("code");
  const error = searchParams.get("error");

  if (error) {
    return NextResponse.redirect(new URL("/settings?error=oauth_failed", request.url));
  }

  if (!code) {
    return NextResponse.redirect(new URL("/settings?error=no_code", request.url));
  }

  const config = getGmailConfig();
  if ("error" in config) {
    return NextResponse.redirect(new URL("/settings?error=missing_credentials", request.url));
  }

  try {
    const supabase = await createClient();
    const {
      data: { user },
      error: userError,
    } = await supabase.auth.getUser();

    if (userError || !user) {
      return NextResponse.redirect(new URL("/auth/login?redirect=/settings", request.url));
    }

    const oauth2Client = new google.auth.OAuth2(
      config.clientId,
      config.clientSecret,
      config.redirectUri,
    );
    const { tokens } = await oauth2Client.getToken(code);

    oauth2Client.setCredentials(tokens);

    // Get user info to get the email address
    const oauth2 = google.oauth2({
      auth: oauth2Client,
      version: "v2",
    });

    const userInfo = await oauth2.userinfo.get();
    const gmailEmail = userInfo.data.email;

    if (!gmailEmail) {
      throw new Error("Could not retrieve email address from Google.");
    }

    // Encrypt tokens
    const encryptedAccessToken = encrypt(tokens.access_token || "", config.encryptionKey);
    const encryptedRefreshToken = encrypt(tokens.refresh_token || "", config.encryptionKey);

    if (!encryptedAccessToken || !encryptedRefreshToken) {
      throw new Error("Failed to encrypt tokens.");
    }

    try {
      await persistGmailCredential({
        gmailEmail,
        encryptedAccessToken,
        encryptedRefreshToken,
        expiresAt: tokens.expiry_date ? new Date(tokens.expiry_date).toISOString() : null,
        scope: tokens.scope ?? null,
      });
    } catch {
      return NextResponse.redirect(new URL("/settings?error=db_error", request.url));
    }
    return NextResponse.redirect(new URL("/settings?success=gmail_connected", request.url));
  } catch {
    console.error("Gmail OAuth callback failed.");
    return NextResponse.redirect(new URL("/settings?error=oauth_failed", request.url));
  }
}
