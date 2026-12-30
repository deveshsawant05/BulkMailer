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

  async function show(id: string) {
    const request = ++sequence.current;
    setSelected(id);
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
              {matching.map(({ id, email, included }) => (
                <option value={id} key={id}>
                  {email || "(missing email)"}
                  {included ? "" : " (excluded)"}
                </option>
              ))}
            </select>
          </label>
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
