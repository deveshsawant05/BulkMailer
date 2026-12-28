// @ts-check

/** @param {string | undefined} value @param {boolean} allowLoopbackHttp */
function parseConfigUrl(value, allowLoopbackHttp) {
  if (!value || /[\p{Cc}\s\\?#]/u.test(value)) return undefined;

  const authority = /^https?:\/\/([^/]+)/i.exec(value)?.[1];
  if (!authority || authority.includes("@")) return undefined;

  try {
    const url = new URL(value);
    if (url.username || url.password) return undefined;
    if (url.protocol === "https:") return url;
    if (allowLoopbackHttp && /^(localhost|127\.0\.0\.1|\[::1\])(:\d+)?$/i.test(authority)) {
      return url;
    }
  } catch {
    return undefined;
  }
}

/** @param {string} segment */
function decodeBase64Url(segment) {
  if (!/^[A-Za-z0-9_-]+$/.test(segment)) return undefined;

  const base64 = segment.replaceAll("-", "+").replaceAll("_", "/");
  try {
    const binary = atob(base64);
    if (btoa(binary).replace(/=+$/, "") !== base64) return undefined;
    return Uint8Array.from(binary, (char) => char.charCodeAt(0));
  } catch {
    return undefined;
  }
}

/** @param {string} key */
function isLegacyAnonKey(key) {
  const segments = key.split(".");
  if (segments.length !== 3) return false;

  const [header, payload, signature] = segments.map(decodeBase64Url);
  if (!header || !payload || !signature) return false;

  try {
    const decoder = new TextDecoder("utf-8", { fatal: true });
    /** @type {unknown} */
    const headerFields = JSON.parse(decoder.decode(header));
    /** @type {unknown} */
    const claims = JSON.parse(decoder.decode(payload));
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

/** @param {string | undefined} url @param {string | undefined} key */
function validatePublicSupabaseConfig(url, key) {
  if (!url || !parseConfigUrl(url, true)) {
    throw new Error(
      "NEXT_PUBLIC_SUPABASE_URL must be an absolute HTTPS URL or a loopback HTTP URL, without credentials, a query, or a fragment.",
    );
  }

  if (
    !key ||
    key !== key.trim() ||
    (!/^sb_publishable_[A-Za-z0-9_-]{16,}$/.test(key) && !isLegacyAnonKey(key))
  ) {
    throw new Error(
      "NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY must be a Supabase publishable key or a legacy anon JWT. Privileged and unknown key types are unsupported.",
    );
  }

  return { url, key };
}

exports.parseConfigUrl = parseConfigUrl;
exports.validatePublicSupabaseConfig = validatePublicSupabaseConfig;
