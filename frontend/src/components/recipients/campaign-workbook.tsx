"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { saveCampaignWorkbook } from "@/app/actions/recipients";
import { getCampaignAttachments } from "@/app/actions/campaign-attachments";
import type { AttachmentOverview } from "@/lib/recipients/attachments";
import { CampaignAttachments, RecipientAttachmentCell } from "./campaign-attachments";
import {
  copyAddresses,
  maxCampaignRows,
  maxCampaignSaveBytes,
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

export type WorkbookSave = () => Promise<boolean>;

type DraftRow = RecipientRow & { clientKey: string };
const asDraft = (row: RecipientRow): DraftRow => ({
  ...row,
  clientKey: row.id ?? crypto.randomUUID(),
});

export function CampaignWorkbook({
  campaignId,
  workbook,
  lists,
  templateVersion,
  attachments,
  step,
  onSaved,
  onDirty,
  saveRef,
  correctionRow,
}: {
  campaignId: string;
  workbook: Workbook;
  lists: Catalog["lists"];
  templateVersion: string;
  attachments: AttachmentOverview | null;
  step?: number;
  onSaved?: () => void;
  onDirty?: (dirty: boolean) => void;
  saveRef?: React.RefObject<WorkbookSave | null>;
  correctionRow?: number;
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
    onSaved?.();
  }, [campaignId, onSaved]);

  function changed() {
    version.current++;
    onSaved?.();
    setError("");
    setDirty(true);
  }

  function update(next: DraftRow[]) {
    changed();
    setRows(next);
  }

  function add(additions: RecipientRow[]) {
    const merged = [...rows, ...additions.map(asDraft)];
    if (merged.length > maxCampaignRows) {
      setError("This workspace can save up to 5,000 rows in one edit.");
      return false;
    }
    if (merged.length !== rows.length) update(merged);
    return true;
  }

  const issues = rowIssues(rows, variables, mappings, true);
  const invalid = rows.some(
    (row, index) =>
      row.included &&
      Boolean(row.email.trim() || row.values.cc?.trim() || row.values.bcc?.trim()) &&
      (issues[index]?.invalid || issues[index]?.duplicate || issues[index]?.copies),
  );
  const columns = [
    ...new Set([
      ...variables.map(({ key }) => mappings[key] ?? key).filter(validKey),
      ...Object.values(mappings).filter(validKey),
      ...extra,
      ...rows.flatMap(({ values }) => Object.keys(values)),
      "cc",
      "bcc",
      "attachment_file_names",
    ]),
  ];

  const counts = { to: 0, cc: 0, bcc: 0 };
  for (const row of rows) {
    if (!row.included) continue;
    counts.to++;
    counts.cc += copyAddresses(row.values.cc).length;
    counts.bcc += copyAddresses(row.values.bcc).length;
  }

  const save = useCallback(async () => {
    if (!dirty || !editable) return true;
    if (invalid || saving.current) return false;
    const sentVersion = version.current;
    const payload = rows.map(({ id, email, included, values }) => ({
      id,
      email,
      included,
      values,
    }));
    if (
      new TextEncoder().encode(JSON.stringify({ rows: payload, mappings, revision })).length >
      maxCampaignSaveBytes
    ) {
      setError("This edit exceeds the 960 KiB workspace limit. Remove unused data before saving.");
      return false;
    }
    saving.current = true;
    setPending(true);
    setError("");
    try {
      const result = await saveCampaignWorkbook(campaignId, revision, payload, mappings);
      if (!result.data) {
        setError(result.error);
        return false;
      }
      const { rows: stored, revision: updated } = result.data;
      const ids = new Map(rows.map((row, index) => [row.clientKey, stored[index]?.id]));
      setRows((current) =>
        current.map((row) => ({ ...row, id: row.id ?? ids.get(row.clientKey) })),
      );
      setRevision(updated);
      setSaved(stored);
      await refreshAttachments();
      if (version.current !== sentVersion) return false;
      setDirty(false);
      return true;
    } catch {
      setError("Could not save recipients. Your edits are still here.");
      return false;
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
    if (!dirty || onDirty) return;
    const warn = (event: BeforeUnloadEvent) => event.preventDefault();
    window.addEventListener("beforeunload", warn);
    return () => window.removeEventListener("beforeunload", warn);
  }, [dirty, onDirty]);

  useEffect(() => {
    onDirty?.(dirty);
  }, [dirty, onDirty]);

  useEffect(() => {
    if (!saveRef) return;
    saveRef.current = save;
    return () => {
      saveRef.current = null;
    };
  }, [save, saveRef]);

  return (
    <section className="recipient-workspace !px-0" aria-label="Campaign recipients">
      <div hidden={step != null && step !== 2}>
        <CampaignAttachments
          campaign={campaignId}
          overview={overview}
          editable={editable}
          mappingReady={!dirty && !pending}
          refresh={refreshAttachments}
        />
        {attachmentError && <p role="alert">{attachmentError}</p>}
      </div>
      <div hidden={step != null && step !== 1} className="recipient-panel recipient-flow">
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
        <p className="recipient-hint">
          Separate CC and BCC addresses with semicolons. Use up to five per cell. Additional
          recipients receive the To recipient�s personalized message and files.
        </p>
        <p className="recipient-hint">
          {counts.to} included rows � {counts.to} intended messages � {counts.to} To � {counts.cc}{" "}
          CC � {counts.bcc} BCC � {counts.to + counts.cc + counts.bcc} envelope addresses
        </p>
        <RecipientGrid
          campaign
          key={correctionRow ?? "grid"}
          initialRow={correctionRow}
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
                  ? "Correct or exclude rows with invalid or repeated addresses to save."
                  : dirty
                    ? "Unsaved changes"
                    : "Recipients saved"}
            </span>
          </div>
        )}
      </div>
      <div hidden={step != null && step !== 4}>
        <RecipientPreview
          key={templateVersion + ":" + revision}
          campaignId={campaignId}
          rows={saved}
        />
      </div>
    </section>
  );
}
