"use client";

import { useRef, useState, useSyncExternalStore } from "react";
import { Paperclip } from "lucide-react";
import {
  mapCampaignAttachments,
  matchCampaignAttachments,
  removeCampaignAttachment,
} from "@/app/actions/campaign-attachments";
import { authorizeFileTransfer } from "@/app/actions/file-transfer";
import type { AttachmentOverview } from "@/lib/recipients/attachments";

const endpoint = (campaign: string) => "/api/campaign-attachments?campaign=" + campaign;
const subscribe = () => () => {};
const clientReady = () => true;
const serverReady = () => false;
const size = (bytes: number) =>
  bytes >= 1_000_000
    ? (bytes / 1_000_000).toFixed(2) + " MB"
    : bytes >= 1000
      ? (bytes / 1000).toFixed(1) + " kB"
      : bytes + " B";

async function upload(
  campaign: string,
  file: File,
  common: boolean,
  progress: (bytes: number) => void,
) {
  if (file.size > 10_000_000) throw new Error("Each file must be 10 MB or less.");
  const metadata = { filename: file.name, relativePath: file.webkitRelativePath || null, common };
  const ticket = await authorizeFileTransfer({
    kind: "upload",
    campaign,
    size: file.size,
    metadata,
  });
  if (ticket && "error" in ticket) throw new Error(ticket.error);
  return new Promise<void>((resolve, reject) => {
    const request = new XMLHttpRequest();
    request.open("POST", ticket?.url ?? endpoint(campaign));
    request.timeout = 60_000;
    request.responseType = "json";
    request.setRequestHeader("Content-Type", "application/octet-stream");
    if (ticket) request.setRequestHeader("X-File-Transfer", ticket.grant);
    else
      request.setRequestHeader(
        "X-Attachment-Metadata",
        encodeURIComponent(JSON.stringify(metadata)),
      );
    request.upload.onprogress = (event) => progress(event.loaded);
    request.onload = () =>
      request.status === 201
        ? resolve()
        : reject(
            new Error(
              request.status === 422
                ? "You have reached your 250 MB attachment allowance."
                : (request.response?.error?.message ?? request.response?.error ?? "Upload failed."),
            ),
          );
    request.onerror = request.ontimeout = () =>
      reject(new Error("The upload connection was interrupted."));
    request.send(file);
  });
}

export function CampaignAttachments({
  campaign,
  overview,
  editable,
  mappingReady,
  refresh,
}: {
  campaign: string;
  overview: AttachmentOverview | null;
  editable: boolean;
  mappingReady: boolean;
  refresh: () => Promise<void>;
}) {
  const [common, setCommon] = useState(true);
  const [status, setStatus] = useState("");
  const [errors, setErrors] = useState<string[]>([]);
  const [busy, setBusy] = useState(false);
  const ready = useSyncExternalStore(subscribe, clientReady, serverReady);
  const active = useRef(false);
  const folder = useRef<HTMLInputElement>(null);
  const files = overview?.files ?? [];

  async function add(selection: FileList | null) {
    if (!selection?.length || active.current) return;
    active.current = true;
    setBusy(true);
    setErrors([]);
    const selected = Array.from(selection);
    const failures: string[] = [];
    try {
      for (const [index, file] of selected.entries()) {
        const label = `File ${index + 1} of ${selected.length} · ${file.name}`;
        setStatus(label);
        try {
          await upload(campaign, file, common, (bytes) =>
            setStatus(`${label} · ${size(bytes)} uploaded`),
          );
        } catch (error) {
          failures.push(
            file.name + " — " + (error instanceof Error ? error.message : "Upload failed."),
          );
        }
      }
      setStatus(`${selected.length - failures.length} of ${selected.length} files uploaded.`);
      await refresh();
    } finally {
      setErrors(failures);
      active.current = false;
      setBusy(false);
    }
  }

  async function readFile(file: { id: string; filename: string }, href: string, preview?: Window) {
    try {
      const ticket = await authorizeFileTransfer({
        kind: "download",
        campaign,
        file: file.id,
        preview: Boolean(preview),
      });
      if (ticket && "error" in ticket) throw new Error(ticket.error);
      if (!ticket) {
        (preview ?? window).location.assign(href);
        return;
      }
      const response = await fetch(ticket.url, {
        headers: { "X-File-Transfer": ticket.grant },
        credentials: "omit",
        redirect: "error",
        signal: AbortSignal.timeout(30000),
      });
      if (!response.ok) throw new Error("The attachment is unavailable. Try again.");
      const blob = await response.blob();
      if (preview && !/^image\/(png|jpeg)$/.test(blob.type))
        throw new Error("This attachment cannot be previewed.");
      const url = URL.createObjectURL(blob);
      if (preview) preview.location.replace(url);
      else {
        const link = document.createElement("a");
        link.href = url;
        link.download = file.filename;
        link.click();
      }
      window.setTimeout(() => URL.revokeObjectURL(url), 60_000);
    } catch (error) {
      preview?.close();
      setErrors([error instanceof Error ? error.message : "The attachment is unavailable."]);
    }
  }

  return (
    <section
      className="recipient-panel recipient-flow !bg-blue-50/40 dark:!bg-blue-950/15"
      aria-label="Campaign attachments"
    >
      <h2 className="flex items-center gap-2">
        <Paperclip size={16} aria-hidden="true" /> Campaign attachments
      </h2>
      <p className="recipient-hint">
        Common files go to every included recipient. For personalized files, enter exact filenames
        or folder paths in attachment_file_names, separated by semicolons.
      </p>
      {editable && (
        <div className="recipient-tools">
          <label>
            Apply files to
            <select
              value={common ? "common" : "personalized"}
              disabled={busy || !ready}
              onChange={(event) => setCommon(event.target.value === "common")}
            >
              <option value="common">All included recipients</option>
              <option value="personalized">Selected recipients</option>
            </select>
          </label>
          <label>
            Upload files
            <input
              type="file"
              multiple
              disabled={busy || !ready}
              onChange={(event) => {
                void add(event.target.files);
                event.target.value = "";
              }}
            />
          </label>
          <input
            type="file"
            multiple
            hidden
            ref={(node) => {
              folder.current = node;
              node?.setAttribute("webkitdirectory", "");
            }}
            onChange={(event) => {
              void add(event.target.files);
              event.target.value = "";
            }}
          />
          <button type="button" disabled={busy || !ready} onClick={() => folder.current?.click()}>
            Upload folder
          </button>
          <button
            type="button"
            disabled={busy || !ready || !mappingReady}
            onClick={async () => {
              setBusy(true);
              try {
                const result = await matchCampaignAttachments(campaign);
                setErrors(result.error ? [result.error] : []);
                if (result.data) setStatus(`Matched files for ${result.data.matched} recipients.`);
                await refresh();
              } finally {
                setBusy(false);
              }
            }}
          >
            Match unresolved filenames
          </button>
        </div>
      )}
      {status && <p role="status">{status}</p>}
      {errors.length > 0 && (
        <ul role="alert">
          {errors.map((error, index) => (
            <li key={index}>{error}</li>
          ))}
        </ul>
      )}
      <p className="recipient-hint">
        10 MB per file · 250 MB per account
        {overview &&
          overview.maxEncodedBytes > 0 &&
          ` · Largest recipient attachment estimate ${size(overview.maxEncodedBytes)}`}
      </p>
      {files.length === 0 ? (
        <p>No uploaded files.</p>
      ) : (
        <ul className="divide-y rounded-md border bg-background">
          {files.map((file) => {
            const href = endpoint(campaign) + "&file=" + file.id;
            return (
              <li key={file.id} className="flex flex-wrap items-center gap-x-3 gap-y-2 p-2">
                <div className="min-w-0 flex-1 basis-40">
                  <strong className="break-words">{file.relativePath ?? file.filename}</strong>
                  <p className="recipient-hint">
                    {size(file.sizeBytes)} · {file.common ? "Common" : "Personalized"}
                    {file.assignments > 1 && ` · Shared by ${file.assignments} recipients`}
                    {!file.available &&
                      ` · ${file.state === "pending" ? "Pending or interrupted" : "Unavailable"}`}
                  </p>
                </div>
                {file.available && (
                  <a
                    className="recipient-link"
                    href={href}
                    onClick={(event) => {
                      event.preventDefault();
                      void readFile(file, href);
                    }}
                  >
                    Download
                  </a>
                )}
                {file.available && /^image\/(png|jpeg)$/.test(file.mimeType ?? "") && (
                  <a
                    className="recipient-link"
                    href={href + "&preview=1"}
                    target="_blank"
                    rel="noreferrer"
                    onClick={(event) => {
                      const preview = window.open("about:blank", "_blank");
                      if (!preview) return;
                      preview.opener = null;
                      event.preventDefault();
                      void readFile(file, href + "&preview=1", preview);
                    }}
                  >
                    Preview
                  </a>
                )}
                {editable && file.available && (
                  <button
                    type="button"
                    disabled={busy}
                    onClick={async () => {
                      setBusy(true);
                      try {
                        const result = await removeCampaignAttachment(campaign, file.id);
                        setErrors(result.error ? [result.error] : []);
                        await refresh();
                      } finally {
                        setBusy(false);
                      }
                    }}
                  >
                    Remove
                  </button>
                )}
              </li>
            );
          })}
        </ul>
      )}
    </section>
  );
}

export function RecipientAttachmentCell({
  campaign,
  summary,
  files,
  editable,
  refresh,
}: {
  campaign: string;
  summary?: AttachmentOverview["rows"][number];
  files: AttachmentOverview["files"];
  editable: boolean;
  refresh: () => Promise<void>;
}) {
  const [selected, setSelected] = useState<string[] | null>(null);
  const [error, setError] = useState("");
  const [pending, setPending] = useState(false);
  const dialog = useRef<HTMLDialogElement>(null);
  if (!summary) return <span>Save row to map files</span>;
  const choices = files.filter((file) => !file.common && file.available);
  const checked = selected ?? summary.ids;
  const recipientId = summary.id;
  async function apply(automatic: boolean) {
    setPending(true);
    try {
      const result = await mapCampaignAttachments(
        campaign,
        recipientId,
        checked.filter((id) => choices.some((file) => file.id === id)),
        automatic,
      );
      setError(result.error ?? "");
      if (!result.error) {
        setSelected(null);
        dialog.current?.close();
        await refresh();
      }
    } finally {
      setPending(false);
    }
  }
  return (
    <div className="grid min-w-40 gap-1">
      <span>
        {summary.count} files · {size(summary.encodedBodyBytes)} encoded est.
      </span>
      {summary.tooLarge && (
        <span className="font-semibold text-red-700 dark:text-red-300">
          Over Gmail media upload limit
        </span>
      )}
      {summary.unavailable.length > 0 && (
        <span className="font-semibold text-red-700 dark:text-red-300">Replacement required</span>
      )}
      {summary.issues.map(({ name, status }) => (
        <span key={name} className="break-all text-amber-800 dark:text-amber-200">
          {status} · {name}
        </span>
      ))}
      {!!summary.ids.length && (
        <span className="break-all">
          {summary.ids
            .map((id) => files.find((file) => file.id === id)?.filename ?? "Unavailable")
            .join(", ")}
        </span>
      )}
      {editable && (choices.length > 0 || summary.ids.length > 0) && (
        <>
          <button
            type="button"
            className="justify-self-start"
            onClick={() => {
              setError("");
              setSelected(null);
              dialog.current?.showModal();
            }}
          >
            Map files
          </button>
          <dialog
            ref={dialog}
            aria-label="Map recipient attachments"
            className="m-auto max-h-[80vh] w-[min(28rem,calc(100%-2rem))] overflow-auto rounded-lg border bg-background p-4 text-foreground backdrop:bg-black/45"
          >
            <div className="recipient-flow">
              <h3 className="font-semibold">Map recipient attachments</h3>
              {summary.suggestions.length > 0 && summary.issues.length === 0 && (
                <button type="button" disabled={pending} onClick={() => void apply(true)}>
                  Confirm filename matches
                </button>
              )}
              <fieldset disabled={pending} className="grid gap-1">
                <legend>Select personalized files</legend>
                {choices.map((file) => (
                  <label key={file.id} className="recipient-check min-h-7 gap-2 break-words">
                    <input
                      type="checkbox"
                      className="size-4 shrink-0"
                      checked={checked.includes(file.id)}
                      onChange={(event) =>
                        setSelected(
                          event.target.checked
                            ? [...checked, file.id]
                            : checked.filter((id) => id !== file.id),
                        )
                      }
                    />
                    {file.relativePath ?? file.filename}
                  </label>
                ))}
                <button type="button" onClick={() => void apply(false)}>
                  Save selection
                </button>
              </fieldset>
              {error && <span role="alert">{error}</span>}
              <form method="dialog">
                <button type="submit">Cancel</button>
              </form>
            </div>
          </dialog>
        </>
      )}
    </div>
  );
}
