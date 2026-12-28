function decodeBase64Url(segment: string): Buffer | undefined {
  if (!/^[A-Za-z0-9_-]+$/.test(segment)) return undefined;
  const decoded = Buffer.from(segment, "base64url");
  return decoded.toString("base64url") === segment ? decoded : undefined;
}

// Match the Next.js pre-bundle key classification. This only classifies configuration.
export function isPublicSupabaseKey(key: string): boolean {
  if (key !== key.trim()) return false;
  if (/^sb_publishable_[A-Za-z0-9_-]{16,}$/.test(key)) return true;

  const segments = key.split(".");
  if (segments.length !== 3) return false;
  const [header, payload, signature] = segments.map(decodeBase64Url);
  if (!header || !payload || !signature) return false;

  try {
    const decoder = new TextDecoder("utf-8", { fatal: true });
    const headerFields: unknown = JSON.parse(decoder.decode(header));
    const claims: unknown = JSON.parse(decoder.decode(payload));
    return (
      headerFields !== null &&
      typeof headerFields === "object" &&
      "alg" in headerFields &&
      typeof headerFields.alg === "string" &&
      /^(HS|RS|PS|ES)(256|384|512)$|^EdDSA$/.test(headerFields.alg) &&
      claims !== null &&
      typeof claims === "object" &&
      "role" in claims &&
      claims.role === "anon"
    );
  } catch {
    return false;
  }
}
