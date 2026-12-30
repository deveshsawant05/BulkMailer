"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { saveCampaignWorkbook } from "@/app/actions/recipients";
import { getCampaignAttachments } from "@/app/actions/campaign-attachments";
import type { AttachmentOverview } from "@/lib/recipients/attachments";
import { CampaignAttachments, RecipientAttachmentCell } from "./campaign-attachments";
import {
  maxBatchRows,
  normalizedEmail,
  rowIssues,
  validKey,
  type RecipientRow,
  type Catalog,
  type Workbook,
} from "@/lib/recipients/model";
import { ImportPanel } from "./import-panel";
import { RecipientGrid } from "./recipient-grid";
import { RecipientPreview } from "./recipient-preview";
import { SourcePicker } from "./source-picker";

type DraftRow = RecipientRow & { clientKey: string };
const asDraft = (row: RecipientRow): DraftRow => ({
  ...row,
  clientKey: row.id ?? crypto.randomUUID(),
});

function sameValues(left: RecipientRow, right: RecipientRow) {
  const keys = Object.keys(left.values);
  return (
    keys.length === Object.keys(right.values).length &&
    keys.every((key) => Object.hasOwn(right.values, key) && left.values[key] === right.values[key])
  );
}

export function CampaignWorkbook({
  campaignId,
  workbook,
  lists,
  templateVersion,
  attachments,
}: {
  campaignId: string;
  workbook: Workbook;
  lists: Catalog["lists"];
  templateVersion: string;
  attachments: AttachmentOverview | null;
}) {
  const [rows, setRows] = useState(() => workbook.rows.map(asDraft));
  const [saved, setSaved] = useState(workbook.rows);
  const [mappings, setMappings] = useState(workbook.mappings);
  const [revision, setRevision] = useState(workbook.revision);
  const [extra, setExtra] = useState<string[]>([]);
  const [column, setColumn] = useState("");
  const [error, setError] = useState("");
  const [pending, setPending] = useState(false);
  const [dirty, setDirty] = useState(false);
  const [overview, setOverview] = useState(attachments);
  const [attachmentError, setAttachmentError] = useState("");
  const version = useRef(0);
  const saving = useRef(false);
  const { variables, editable } = workbook;
  const refreshAttachments = useCallback(async () => {
    const result = await getCampaignAttachments(campaignId);
    setAttachmentError(result.error ?? "");
    if (result.data) setOverview(result.data);
  }, [campaignId]);

  function changed() {
    version.current++;
    setError("");
    setDirty(true);
  }

  function update(next: DraftRow[]) {
    changed();
    setRows(next);
  }

  function add(additions: RecipientRow[]) {
    const merged = [...rows];
    const byEmail = new Map<string, RecipientRow[]>();
    for (const row of rows) {
      if (!row.included) continue;
      const email = normalizedEmail(row.email);
      byEmail.set(email, [...(byEmail.get(email) ?? []), row]);
    }
    for (const item of additions) {
      const email = normalizedEmail(item.email);
      const prior = byEmail.get(email) ?? [];
      if (email && item.included && prior.some((row) => sameValues(row, item))) continue;
      const newRow = asDraft(item);
      merged.push(newRow);
      if (item.included) byEmail.set(email, [...prior, newRow]);
    }
    if (merged.length > maxBatchRows) {
      setError("This workspace can save up to 1,000 rows in one edit.");
      return false;
    }
    if (merged.length !== rows.length) update(merged);
    return true;
  }

  const issues = rowIssues(rows, variables, mappings);
  const invalid = rows.some(
    (row, index) => row.included && (issues[index]?.invalid || issues[index]?.duplicate),
  );
  const columns = [
    ...new Set([
      ...variables.map(({ key }) => mappings[key] ?? key).filter(validKey),
      ...Object.values(mappings).filter(validKey),
      ...extra,
      ...rows.flatMap(({ values }) => Object.keys(values)),
      "attachment_file_names",
    ]),
  ];

  const save = useCallback(async () => {
    if (!dirty || invalid || saving.current || !editable) return;
    const sentVersion = version.current;
    const payload = rows.map(({ id, email, included, values }) => ({
      id,
      email,
      included,
      values,
    }));
    if (new TextEncoder().encode(JSON.stringify({ rows: payload, mappings })).length > 768 * 1024) {
      setError("This edit exceeds the 768 KiB workspace limit. Remove unused data before saving.");
      return;
    }
    saving.current = true;
    setPending(true);
    setError("");
    try {
      const result = await saveCampaignWorkbook(campaignId, revision, payload, mappings);
      if (!result.data) {
        setError(result.error);
        return;
      }
      const { rows: stored, revision: updated } = result.data;
      const ids = new Map(rows.map((row, index) => [row.clientKey, stored[index]?.id]));
      setRows((current) =>
        current.map((row) => ({ ...row, id: row.id ?? ids.get(row.clientKey) })),
      );
      setRevision(updated);
      setSaved(stored);
      await refreshAttachments();
      if (version.current === sentVersion) setDirty(false);
    } catch {
      setError("Could not save recipients. Your edits are still here.");
    } finally {
      saving.current = false;
      setPending(false);
    }
  }, [campaignId, dirty, editable, invalid, mappings, revision, rows, refreshAttachments]);

  useEffect(() => {
    if (!dirty || invalid || error || pending || !editable) return;
    const timer = window.setTimeout(() => void save(), 1200);
    return () => window.clearTimeout(timer);
  }, [dirty, invalid, error, pending, editable, save]);

  useEffect(() => {
    if (!dirty) return;
    const warn = (event: BeforeUnloadEvent) => event.preventDefault();
    window.addEventListener("beforeunload", warn);
    return () => window.removeEventListener("beforeunload", warn);
  }, [dirty]);

  return (
    <section className="recipient-workspace !px-0" aria-label="Campaign recipients">
      <CampaignAttachments
        campaign={campaignId}
        overview={overview}
        editable={editable}
        mappingReady={!dirty && !pending}
        refresh={refreshAttachments}
      />
      {attachmentError && <p role="alert">{attachmentError}</p>}
      <div className="recipient-panel recipient-flow">
        <h2>Recipient spreadsheet</h2>
        <div className="recipient-tools">
          <span>
            {rows.filter(({ included }) => included).length} included · {rows.length} total
          </span>
          <a
            className="recipient-link"
            href={`/api/recipients/export?campaign=${campaignId}&blank=1`}
          >
            Download blank CSV
          </a>
          <a className="recipient-link" href={`/api/recipients/export?campaign=${campaignId}`}>
            Export saved rows
          </a>
        </div>
        {editable && (
          <>
            <ImportPanel add={add} campaign />
            <SourcePicker lists={lists} add={add} />
            <div className="recipient-tools">
              <label>
                New column key
                <input
                  value={column}
                  maxLength={64}
                  onChange={(event) => setColumn(event.target.value)}
                />
              </label>
              <button
                type="button"
                disabled={!validKey(column) || columns.includes(column)}
                onClick={() => {
                  setExtra([...extra, column]);
                  if (rows.length)
                    update(
                      rows.map((row) => ({ ...row, values: { ...row.values, [column]: "" } })),
                    );
                  setColumn("");
                }}
              >
                Add column
              </button>
            </div>
            {variables.length > 0 && (
              <details>
                <summary>Map template variables</summary>
                <div className="recipient-tools mt-2">
                  {variables.map(({ key, required, fallback }) => (
                    <label key={key}>
                      {key}
                      {required && !fallback?.trim()
                        ? " (required)"
                        : fallback
                          ? " (has fallback)"
                          : " (optional)"}
                      <select
                        value={mappings[key] ?? key}
                        onChange={(event) => {
                          const source = event.target.value;
                          const next = { ...mappings, [key]: source };
                          if (source === key) delete next[key];
                          changed();
                          setMappings(next);
                        }}
                      >
                        {[
                          ...new Set([
                            "email",
                            key,
                            ...columns.filter(validKey),
                            mappings[key] ?? key,
                          ]),
                        ].map((source) => (
                          <option key={source} value={source}>
                            {source === key ? `${source} (same name)` : source}
                          </option>
                        ))}
                      </select>
                    </label>
                  ))}
                </div>
              </details>
            )}
          </>
        )}
        <RecipientGrid
          rows={rows}
          columns={columns}
          variables={variables}
          mappings={mappings}
          editable={editable}
          renderAttachments={(row) => (
            <RecipientAttachmentCell
              campaign={campaignId}
              files={overview?.files ?? []}
              summary={overview?.rows.find((item) => item.id === row.id)}
              editable={editable && !dirty && !pending}
              refresh={refreshAttachments}
            />
          )}
          change={(next) => update(next as DraftRow[])}
          addRow={() =>
            add([
              {
                email: "",
                included: true,
                values: Object.fromEntries(extra.map((key) => [key, ""])),
              },
            ])
          }
        />
        {error && <p role="alert">{error}</p>}
        {editable && (
          <div className="recipient-tools">
            <button
              type="button"
              className="recipient-primary"
              disabled={!dirty || invalid || pending}
              onClick={() => void save()}
            >
              Save recipients
            </button>
            <span role="status">
              {pending
                ? "Saving…"
                : invalid && dirty
                  ? "Correct or exclude invalid and duplicate emails to save."
                  : dirty
                    ? "Unsaved changes"
                    : "Recipients saved"}
            </span>
          </div>
        )}
      </div>
      <RecipientPreview
        key={templateVersion + ":" + revision}
        campaignId={campaignId}
        rows={saved}
      />
    </section>
  );
}
