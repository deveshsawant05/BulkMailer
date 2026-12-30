export interface CampaignAttachment {
  id: string;
  filename: string;
  relativePath: string | null;
  common: boolean;
  available: boolean;
  sizeBytes: number;
}

export function indexPersonalizedAttachments(files: readonly CampaignAttachment[]) {
  const names = new Map<string, CampaignAttachment[]>();
  for (const file of files) {
    if (file.common) continue;
    for (const name of new Set([file.filename, file.relativePath ?? file.filename])) {
      const matches = names.get(name);
      if (matches) matches.push(file);
      else names.set(name, [file]);
    }
  }
  return names;
}

export function resolveAttachmentNames(
  input: string,
  index: ReadonlyMap<string, readonly CampaignAttachment[]>,
) {
  const ids = new Set<string>();
  const issues: { name: string; status: "missing" | "ambiguous" | "unavailable" }[] = [];

  const names = new Set(
    input
      .split(";")
      .map((part) => (index.has(part) ? part : part.trim()))
      .filter(Boolean),
  );
  for (const name of names) {
    const candidates = index.get(name) ?? [];
    const available = candidates.filter((file) => file.available);
    if (available.length === 1) ids.add(available[0]!.id);
    else if (available.length > 1) issues.push({ name, status: "ambiguous" });
    else issues.push({ name, status: candidates.length ? "unavailable" : "missing" });
  }
  return { ids: [...ids], issues };
}

export function summarizeRecipientAttachments(
  files: readonly CampaignAttachment[],
  mappedIds: ReadonlySet<string>,
) {
  let storedBytes = 0;
  let encodedBodyBytes = 0;
  const countedIds = new Set<string>();
  for (const file of files) {
    if (!file.available || (!file.common && !mappedIds.has(file.id)) || countedIds.has(file.id)) {
      continue;
    }
    countedIds.add(file.id);
    storedBytes += file.sizeBytes;
    const base64Bytes = 4 * Math.ceil(file.sizeBytes / 3);
    // MIME wraps encoded content at 76 characters with a CRLF after each line.
    encodedBodyBytes += base64Bytes + 2 * Math.ceil(base64Bytes / 76);
  }
  return { count: countedIds.size, storedBytes, encodedBodyBytes };
}
