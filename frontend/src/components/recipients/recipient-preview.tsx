"use client";

import { useRef, useState } from "react";
import { previewCampaignRecipient } from "@/app/actions/recipients";
import { EmailFrame } from "@/components/templates/email-preview";
import type { Preview, RecipientRow } from "@/lib/recipients/model";

export function RecipientPreview({
  campaignId,
  rows,
}: {
  campaignId: string;
  rows: RecipientRow[];
}) {
  const [search, setSearch] = useState("");
  const [selected, setSelected] = useState("");
  const [preview, setPreview] = useState<Preview | null>(null);
  const [error, setError] = useState("");
  const [pending, setPending] = useState(false);
  const sequence = useRef(0);
  const matching = rows.filter(
    (row) => row.id && row.email.toLowerCase().includes(search.trim().toLowerCase()),
  );
  const index = matching.findIndex(({ id }) => selected === id);
  const windowStart = Math.max(0, index - 40);
  const visible = matching.slice(windowStart, windowStart + 80);
  const matchesPerEmail = new Map<string, number>();
  for (const row of matching)
    matchesPerEmail.set(row.email, (matchesPerEmail.get(row.email) ?? 0) + 1);

  async function show(id: string | undefined) {
    const request = ++sequence.current;
    setSelected(id ?? "");
    setError("");
    setPreview(null);
    setPending(Boolean(id));
    if (!id) return;
    try {
      const result = await previewCampaignRecipient(campaignId, id);
      if (request !== sequence.current) return;
      setError(result.error ?? "");
      setPreview(result.data);
    } catch {
      if (request === sequence.current) setError("Could not load this preview.");
    } finally {
      if (request === sequence.current) setPending(false);
    }
  }

  return (
    <section className="recipient-panel recipient-flow" aria-label="Personalized preview">
      <h2>Personalized preview</h2>
      {!rows.length ? (
        <p>Save a row to preview its email.</p>
      ) : (
        <div className="recipient-tools">
          <label>
            Search preview recipients
            <input
              value={search}
              onChange={(event) => {
                setSearch(event.target.value);
                if (selected) void show("");
              }}
            />
          </label>
          <label>
            Preview recipient
            <select
              aria-label="Preview recipient"
              value={selected}
              onChange={(event) => void show(event.target.value)}
            >
              <option value="">Choose a saved row</option>
              {visible.map(({ id, email, included }, offset) => (
                <option value={id} key={id}>
                  {email || "(missing email)"}
                  {(matchesPerEmail.get(email) ?? 0) > 1
                    ? ` (result ${windowStart + offset + 1})`
                    : ""}
                  {included ? "" : " (excluded)"}
                </option>
              ))}
            </select>
          </label>
          {matching.length > visible.length && (
            <span className="recipient-hint">
              Search to narrow {matching.length.toLocaleString()} results.
            </span>
          )}
          <button
            type="button"
            disabled={index < 1}
            onClick={() => void show(matching[index - 1]?.id ?? "")}
          >
            Previous recipient
          </button>
          <button
            type="button"
            disabled={index >= matching.length - 1}
            onClick={() => void show(matching[index + 1]?.id ?? "")}
          >
            Next recipient
          </button>
        </div>
      )}
      {pending && <p role="status">Rendering preview…</p>}
      {error && <p role="alert">{error}</p>}
      {preview && (
        <>
          {preview.sender && (
            <p>
              <strong>From</strong>{" "}
              {preview.sender.displayName
                ? `${preview.sender.displayName} <${preview.sender.email}>`
                : preview.sender.email}
            </p>
          )}
          {preview.estimatedBytes != null && (
            <p>Estimated encoded size {preview.estimatedBytes.toLocaleString()} bytes</p>
          )}
          {Boolean(preview.attachments?.length) && (
            <ul aria-label="Message attachments">
              {preview.attachments?.map((file) => (
                <li key={file.id}>
                  {file.filename} ({file.common ? "common" : "personalized"}
                  {file.available ? "" : ", unavailable"})
                </li>
              ))}
            </ul>
          )}
          {preview.to && (
            <p>
              <strong>To</strong> {preview.to}
            </p>
          )}
          {Boolean(preview.cc?.length) && (
            <p>
              <strong>CC</strong> {preview.cc?.join(", ")}
            </p>
          )}
          {Boolean(preview.bcc?.length) && (
            <p>
              <strong>BCC</strong> {preview.bcc?.join(", ")}
            </p>
          )}
          {preview.missing.length > 0 && (
            <p role="alert">Missing required values: {preview.missing.join(", ")}</p>
          )}
          {preview.issues.map((issue) => (
            <p role="alert" key={issue}>
              {issue}
            </p>
          ))}
          {preview.output && (
            <>
              <p>
                <strong>Subject</strong> {preview.output.subject}
              </p>
              <div className="h-80 overflow-hidden rounded border">
                <EmailFrame title="Personalized email body" html={preview.output.html} />
              </div>
            </>
          )}
        </>
      )}
    </section>
  );
}
