"use client";

import Link from "next/link";
import { useActionState, useEffect, useState } from "react";
import {
  getDeliveryProgress,
  getCampaignDeliverySettings,
  changeCampaignDelivery,
  createRecoveryDraft,
  launchCampaign,
  launchCampaignTest,
  previewCampaignTest,
} from "@/app/actions/delivery";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import type { CampaignReview, Workbook } from "@/lib/recipients/model";

export function CampaignLaunch({
  id,
  review,
  disabled,
}: {
  id: string;
  review: CampaignReview;
  disabled: boolean;
}) {
  const [error, action, pending] = useActionState(launchCampaign.bind(null, id), "");
  const controlled = review.deliveryMode === "controlled";
  const [accountZone, setAccountZone] = useState<string>();
  const [overrideZone, setOverrideZone] = useState<string>();
  const [capacity, setCapacity] =
    useState<Awaited<ReturnType<typeof getCampaignDeliverySettings>>["capacity"]>();
  useEffect(() => {
    let current = true;
    getCampaignDeliverySettings(id)
      .then((settings) => {
        if (!current) return;
        setAccountZone(settings.timeZone ?? Intl.DateTimeFormat().resolvedOptions().timeZone);
        setCapacity(settings.capacity);
      })
      .catch(() => {
        if (current) setAccountZone(Intl.DateTimeFormat().resolvedOptions().timeZone);
      });
    return () => {
      current = false;
    };
  }, [id]);
  return (
    <form action={action} className="mt-3 grid justify-items-start gap-2 border-t pt-3">
      <input type="hidden" name="evidence" value={review.evidence} />
      <input type="hidden" name="mode" value={review.deliveryMode} />
      <input type="hidden" name="sender" value={review.senderId ?? ""} />
      <input type="hidden" name="messages" value={review.counts.messages} />
      <input type="hidden" name="addresses" value={review.counts.envelope} />
      {controlled && review.approval && (
        <div className="grid gap-1 rounded-md border bg-amber-500/10 p-2 text-xs break-all">
          <div>To {review.approval.to}</div>
          {review.approval.cc.length > 0 && <div>CC {review.approval.cc.join(", ")}</div>}
          {review.approval.bcc.length > 0 && <div>BCC {review.approval.bcc.join(", ")}</div>}
          <div>Subject {review.approval.subject}</div>
        </div>
      )}
      <label className="recipient-check gap-2" style={{ alignItems: "flex-start" }}>
        <input
          className="mt-0.5 size-4 shrink-0"
          type="checkbox"
          name="confirmed"
          required
          disabled={disabled || pending}
        />
        <span>
          Confirm {review.counts.messages} {review.counts.messages === 1 ? "message" : "messages"}{" "}
          to {review.counts.envelope} envelope{" "}
          {review.counts.envelope === 1 ? "address" : "addresses"} using {review.sender?.email}.{" "}
          {controlled
            ? "This locks the draft and submits the approved acceptance message to Gmail."
            : "This locks the draft and simulates delivery."}
        </span>
      </label>
      {capacity && (
        <p className="text-xs text-muted-foreground">
          Estimated mailbox capacity {capacity.remaining} of {capacity.limit} messages. BulkMailer
          recorded {capacity.recorded} and reserved {capacity.reserved} in the last 24 hours.
          Historical records may be incomplete. Activity outside BulkMailer is unavailable.
        </p>
      )}
      {!controlled && (
        <details className="w-full rounded-md border bg-sky-500/5 p-2 text-xs">
          <summary className="cursor-pointer font-medium">Schedule for later</summary>
          <div className="mt-2 grid gap-2 sm:grid-cols-3">
            <label className="grid min-w-0 gap-1">
              Local date and time
              <input
                type="datetime-local"
                name="localTime"
                className="min-w-0 rounded-md border bg-background px-2 py-1.5"
              />
            </label>
            <label className="grid min-w-0 gap-1">
              IANA time zone
              <input
                name="timeZone"
                maxLength={100}
                value={overrideZone ?? accountZone ?? "UTC"}
                onChange={(event) => setOverrideZone(event.target.value)}
                className="min-w-0 rounded-md border bg-background px-2 py-1.5"
              />
            </label>
            <label className="grid min-w-0 gap-1">
              If the time occurs twice
              <select
                name="occurrence"
                className="min-w-0 rounded-md border bg-background px-2 py-1.5"
              >
                <option value="">Ask me to choose</option>
                <option value="earlier">Earlier occurrence</option>
                <option value="later">Later occurrence</option>
              </select>
            </label>
          </div>
          <Button
            type="submit"
            name="timing"
            value="scheduled"
            variant="outline"
            size="sm"
            className="mt-2"
            disabled={disabled || pending}
          >
            Schedule simulation
          </Button>
        </details>
      )}
      <button
        type="submit"
        name="timing"
        value="now"
        className="recipient-primary"
        disabled={disabled || pending}
      >
        {pending
          ? "Launching…"
          : controlled
            ? "Submit approved Gmail message"
            : "Send now (simulation)"}
      </button>
      {error && <p role="alert">{error}</p>}
    </form>
  );
}

const labels: Record<string, string> = {
  pending: "Pending",
  processing: "Processing",
  submitting: "Submitting",
  accepted: "Simulated acceptance",
  failed: "Confirmed failure",
  uncertain: "Uncertain outcome",
  blocked: "Blocked",
  retry_wait: "Waiting for retry",
  cancelled: "Cancelled before submission",
};

const tones: Record<string, string> = {
  pending: "border-sky-200 bg-sky-500/10 text-sky-800 dark:text-sky-300",
  processing: "border-sky-200 bg-sky-500/10 text-sky-800 dark:text-sky-300",
  submitting: "border-sky-200 bg-sky-500/10 text-sky-800 dark:text-sky-300",
  accepted: "border-emerald-200 bg-emerald-500/10 text-emerald-800 dark:text-emerald-300",
  failed: "border-red-200 bg-red-500/10 text-red-800 dark:text-red-300",
  uncertain: "border-amber-200 bg-amber-500/10 text-amber-800 dark:text-amber-300",
  blocked: "border-amber-200 bg-amber-500/10 text-amber-800 dark:text-amber-300",
};

type Progress = NonNullable<Awaited<ReturnType<typeof getDeliveryProgress>>>;

export function CampaignDelivery({ id, initial }: { id: string; initial: Progress }) {
  const [progress, setProgress] = useState(initial);
  const [filter, setFilter] = useState("");
  const [pages, setPages] = useState([-1]);
  const [error, setError] = useState(false);
  const cursor = pages.at(-1) ?? -1;
  const [actionError, lifecycleAction, actionPending] = useActionState(
    changeCampaignDelivery.bind(null, id),
    "",
  );
  const [recoveryError, recoveryAction, recoveryPending] = useActionState(
    createRecoveryDraft.bind(null, id),
    "",
  );
  const lifecycle = progress.lifecycle;
  const canRecover =
    !["pending", "processing", "submitting", "retry_wait"].some(
      (state) => progress.counts[state],
    ) && ["failed", "blocked", "cancelled"].some((state) => progress.counts[state]);
  const status = lifecycle?.archivedAt
    ? "Archived"
    : lifecycle?.stopping
      ? "Stopping"
      : lifecycle?.state === "cancelled"
        ? "Cancelled"
        : progress.state === "finished"
          ? "Finished"
          : lifecycle?.state === "paused"
            ? "Paused"
            : lifecycle?.state === "reconnect"
              ? "Reconnect required"
              : lifecycle?.state === "missed"
                ? "Missed start"
                : progress.waitingForQuota
                  ? "Quota waiting"
                  : progress.waitingForProvider
                    ? "Provider waiting"
                    : lifecycle?.timeZone && !lifecycle.firstAuthorizedAt
                      ? "Scheduled"
                      : "Active";

  useEffect(() => {
    let stopped = false;
    let timer: ReturnType<typeof setTimeout>;
    async function refresh() {
      const result = await getDeliveryProgress(id, filter, cursor);
      if (stopped) return;
      if (result) setProgress(result);
      setError(!result);
      if (!result || result.state === "active") timer = setTimeout(refresh, 4000);
    }
    timer = setTimeout(refresh, filter || cursor !== -1 ? 250 : 1000);
    return () => {
      stopped = true;
      clearTimeout(timer);
    };
  }, [id, filter, cursor]);

  return (
    <section
      aria-labelledby="delivery-title"
      className="mt-4 space-y-3 rounded-lg border bg-sky-500/[.025] p-3"
    >
      <header className="flex flex-wrap items-center gap-2">
        <h2 id="delivery-title" className="text-sm font-semibold">
          {progress.mode === "controlled" ? "Gmail acceptance" : "Delivery simulation"}
        </h2>
        <Badge variant="outline">{status}</Badge>
      </header>
      {lifecycle && (
        <div className="space-y-2 text-xs">
          {lifecycle.timeZone && (
            <p>
              Scheduled for{" "}
              {new Intl.DateTimeFormat(undefined, {
                dateStyle: "medium",
                timeStyle: "short",
                timeZone: lifecycle.timeZone,
              }).format(new Date(lifecycle.eligibleAt))}{" "}
              ({lifecycle.timeZone})
            </p>
          )}
          {status === "Quota waiting" && lifecycle.quotaWaitUntil && (
            <p>
              Capacity will be checked again after{" "}
              {new Date(lifecycle.quotaWaitUntil).toLocaleString()}.
            </p>
          )}
          {status === "Missed start" && <p>Return to draft to review and confirm a new start.</p>}
          {status === "Reconnect required" && (
            <p>
              <Link href="/settings" className="underline">
                Reconnect the Gmail sender
              </Link>
              , then resume this campaign.
            </p>
          )}
          <form action={lifecycleAction} className="flex flex-wrap items-center gap-2">
            {progress.state === "active" && lifecycle.state === "ready" && (
              <Button
                size="sm"
                variant="outline"
                name="action"
                value="pause"
                disabled={actionPending}
              >
                Pause
              </Button>
            )}
            {progress.state === "active" &&
              ["paused", "reconnect"].includes(lifecycle.state) &&
              !lifecycle.stopping && (
                <Button
                  size="sm"
                  variant="outline"
                  name="action"
                  value="resume"
                  disabled={actionPending}
                >
                  Resume
                </Button>
              )}
            {progress.state === "active" && lifecycle.state !== "cancelled" && (
              <details className="rounded-md border bg-background p-2">
                <summary className="cursor-pointer font-medium">Stop campaign</summary>
                <label className="mt-2 flex gap-2">
                  <input type="checkbox" name="confirmed" /> Stop future submissions. In-flight
                  emails can still be accepted.
                </label>
                <div className="mt-2 flex flex-wrap gap-2">
                  <Button
                    size="sm"
                    variant="outline"
                    name="action"
                    value="cancel"
                    disabled={actionPending}
                  >
                    Cancel campaign
                  </Button>
                  {lifecycle.timeZone && !lifecycle.firstAuthorizedAt && (
                    <Button
                      size="sm"
                      variant="outline"
                      name="action"
                      value="draft"
                      disabled={actionPending}
                    >
                      Return to draft
                    </Button>
                  )}
                </div>
              </details>
            )}
            {progress.state === "finished" && !lifecycle.archivedAt && (
              <Button
                size="sm"
                variant="outline"
                name="action"
                value="archive"
                disabled={actionPending}
              >
                Archive
              </Button>
            )}
          </form>
          {canRecover && (
            <form action={recoveryAction} className="flex flex-wrap items-center gap-2">
              <Button size="sm" variant="outline" disabled={recoveryPending}>
                Create recovery draft
              </Button>
              <span>
                Review eligible recipients and replace required attachments before sending.
              </span>
            </form>
          )}
          {(actionError || recoveryError) && <p role="alert">{actionError || recoveryError}</p>}
        </div>
      )}
      <dl className="grid grid-cols-2 gap-2 text-xs sm:grid-cols-4">
        <div className="rounded border bg-background p-2">
          <dt>Intended messages</dt>
          <dd className="text-lg font-semibold">
            {Object.values(progress.counts).reduce((sum, count) => sum + count, 0)}
          </dd>
        </div>
        {Object.entries(labels)
          .filter(([state]) => progress.counts[state])
          .map(([state, label]) => (
            <div key={state} className={`rounded border p-2 ${tones[state] ?? ""}`}>
              <dt>
                {state === "accepted" && progress.mode === "controlled" ? "Gmail accepted" : label}
              </dt>
              <dd className="text-lg font-semibold">{progress.counts[state] ?? 0}</dd>
            </div>
          ))}
      </dl>
      <label className="grid max-w-sm gap-1 text-xs font-medium">
        Search recipients
        <input
          type="search"
          maxLength={320}
          value={filter}
          className="h-8 rounded-md border bg-background px-2 text-sm"
          onChange={(event) => {
            setPages([-1]);
            setFilter(event.target.value);
          }}
        />
      </label>
      {error && (
        <p role="status" className="text-xs">
          Progress is temporarily unavailable.
        </p>
      )}
      <table className="w-full table-fixed text-left text-xs">
        <thead className="border-b">
          <tr>
            <th scope="col" className="w-[55%] py-1.5">
              Recipient
            </th>
            <th scope="col">Status</th>
          </tr>
        </thead>
        <tbody>
          {progress.rows.map((row) => (
            <tr key={row.position} className="border-b">
              <td className="break-all py-2 pr-2">{row.address}</td>
              <td>
                <Badge
                  variant="outline"
                  className={`h-auto whitespace-normal ${tones[row.state] ?? ""}`}
                >
                  {row.state === "accepted" && progress.mode === "controlled"
                    ? "Gmail accepted"
                    : (labels[row.state] ?? row.state)}
                </Badge>
              </td>
            </tr>
          ))}
        </tbody>
      </table>
      {!progress.rows.length && (
        <p className="text-xs text-muted-foreground">No matching recipients.</p>
      )}
      <div className="flex gap-2">
        <Button
          type="button"
          size="sm"
          variant="outline"
          disabled={pages.length < 2}
          onClick={() => setPages((current) => current.slice(0, -1))}
        >
          Previous
        </Button>
        <Button
          type="button"
          size="sm"
          variant="outline"
          disabled={progress.rows.length < 50}
          onClick={() => {
            const last = progress.rows.at(-1);
            if (last && last.position > cursor) setPages((current) => [...current, last.position]);
          }}
        >
          Next
        </Button>
      </div>
      {Boolean(progress.counts.uncertain) && (
        <p className="text-xs">An uncertain submission requires review before any future send.</p>
      )}
      {Boolean(progress.counts.blocked) && (
        <p className="text-xs">
          Blocked messages did not reach the provider. Check sender authorization, suppressions and
          attachments.
        </p>
      )}
    </section>
  );
}

export function CampaignTest({
  id,
  rows,
  disabled,
}: {
  id: string;
  rows: Workbook["rows"];
  disabled: boolean;
}) {
  const [recipient, setRecipient] = useState("");
  const [preview, setPreview] = useState<Awaited<ReturnType<typeof previewCampaignTest>> | null>(
    null,
  );
  const [state, action, pending] = useActionState(launchCampaignTest.bind(null, id), {
    error: "",
    id: "",
  });
  const destination = preview?.data;
  useEffect(() => {
    if (!recipient || disabled) return;
    let cancelled = false;
    let timer: ReturnType<typeof setTimeout>;
    async function update() {
      const result = await previewCampaignTest(id, recipient);
      if (cancelled) return;
      setPreview(result);
      if (
        result.data?.progress &&
        ["pending", "processing", "submitting"].includes(result.data.progress.state)
      )
        timer = setTimeout(update, 3000);
    }
    timer = setTimeout(update, state.id ? 700 : 0);
    return () => {
      cancelled = true;
      clearTimeout(timer);
    };
  }, [id, recipient, disabled, state.id]);

  return (
    <section
      className="grid gap-2 rounded-lg border bg-sky-500/[.025] p-3 text-xs"
      aria-label="Test delivery"
    >
      <h3 className="text-sm font-semibold">Simulate a test send</h3>
      <label className="grid max-w-sm gap-1">
        Personalize from recipient
        <select
          value={recipient}
          disabled={disabled || pending}
          className="h-8 rounded-md border bg-background px-2"
          onChange={(event) => {
            setPreview(null);
            setRecipient(event.target.value);
          }}
        >
          <option value="">Select a saved recipient</option>
          {rows
            .filter((row) => row.id)
            .map((row) => (
              <option key={row.id} value={row.id}>
                {row.email}
              </option>
            ))}
        </select>
      </label>
      {preview?.error && <p role="alert">{preview.error}</p>}
      {destination?.recipient === recipient && !disabled && (
        <form action={action} className="grid justify-items-start gap-2">
          <input type="hidden" name="destination" value={destination.destination} />
          <input type="hidden" name="evidence" value={destination.evidence} />
          <input type="hidden" name="recipient" value={destination.recipient} />
          <p>
            From {destination.sender} to your verified address {destination.destination}.
          </p>
          <p>
            The simulation replaces all original destinations and prefixes the subject with [TEST].
          </p>
          {destination.files.length > 0 && (
            <>
              <label className="recipient-check">
                <input
                  type="checkbox"
                  name="attachments"
                  disabled={pending || destination.files.some((file) => !file.available)}
                />
                Include these campaign attachments
              </label>
              <ul className="list-inside list-disc">
                {destination.files.map((file) => (
                  <li key={file.id}>
                    {file.filename}
                    {file.available ? "" : " (unavailable)"}
                  </li>
                ))}
              </ul>
            </>
          )}
          <label className="recipient-check">
            <input type="checkbox" name="confirmed" required /> Confirm this test simulation
          </label>
          <Button type="submit" size="sm" variant="outline" disabled={pending}>
            Queue test
          </Button>
        </form>
      )}
      {state.error && <p role="alert">{state.error}</p>}
      {state.id && <p role="status">Test simulation queued.</p>}
      {destination?.progress && (
        <p>
          Latest test outcome: {labels[destination.progress.state] ?? destination.progress.state}
        </p>
      )}
    </section>
  );
}
