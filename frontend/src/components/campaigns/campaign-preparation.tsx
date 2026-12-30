"use client";

import { useCallback, useEffect, useRef, useState, type FormEvent } from "react";
import { useRouter } from "next/navigation";
import Link from "next/link";
import {
  finishPreparation,
  savePreparation,
  savePreparationAndExit,
  validateCampaign,
} from "@/app/actions/preparation";
import { CampaignTemplate } from "@/components/templates/campaign-template";
import { CampaignWorkbook, type WorkbookSave } from "@/components/recipients/campaign-workbook";
import type { Catalog, CampaignReview, Workbook } from "@/lib/recipients/model";
import type { AttachmentOverview } from "@/lib/recipients/attachments";

import { CampaignLaunch, CampaignTest } from "./campaign-delivery";

const steps = ["Details", "Recipients", "Attachments", "Sender", "Preview", "Review"];

type Campaign = {
  id: string;
  name: string;
  description: string;
  status: string;
  template_id: string | null;
  subject_template: string;
  body_template: string;
  updated_at: string;
  preparation_step?: number;
  settings_revision?: number;
  gmail_connection_id: string | null;
  sender_display_name?: string | null;
};
type Sender = { id: string; gmail_email: string; display_name: string | null; status: string };

export function CampaignPreparation({
  campaign,
  choices,
  workbook,
  lists,
  attachments,
  senders,
  saveFailed,
}: {
  campaign: Campaign;
  choices: { id: string; name: string }[];
  workbook: Workbook | null;
  lists: Catalog["lists"];
  attachments: AttachmentOverview | null;
  senders: Sender[] | null;
  saveFailed?: boolean;
}) {
  const router = useRouter();
  const [step, setStep] = useState(campaign.preparation_step ?? 0);
  const [dirty, setDirty] = useState(false);
  const [recipientDirty, setRecipientDirty] = useState(false);
  const [pending, setPending] = useState(false);
  const [error, setError] = useState(saveFailed ? "Could not save campaign settings." : "");
  const [review, setReview] = useState<CampaignReview | null>(null);
  const [correctionRow, setCorrectionRow] = useState<number>();
  const [reviewing, setReviewing] = useState(false);
  const [acknowledged, setAcknowledged] = useState(false);
  const form = useRef<HTMLFormElement>(null);
  const revision = useRef(campaign.settings_revision ?? 0);
  const changes = useRef(0);
  const reviewVersion = useRef(0);
  const saving = useRef(false);
  const saveWorkbook = useRef<WorkbookSave | null>(null);
  const invalidateReview = useCallback(() => {
    reviewVersion.current++;
    setReview(null);
    setAcknowledged(false);
  }, []);
  const changed = useCallback(() => {
    changes.current++;
    setDirty(true);
    setError("");
    invalidateReview();
  }, [invalidateReview]);
  const workbookChanged = useCallback(
    (value: boolean) => {
      setRecipientDirty(value);
      if (value) invalidateReview();
    },
    [invalidateReview],
  );

  const save = useCallback(async () => {
    if (!form.current || saving.current) return false;
    const version = changes.current;
    const body = new FormData(form.current);
    saving.current = true;
    setPending(true);
    setError("");
    try {
      const result = await savePreparation(campaign.id, revision.current, body);
      if (result.error) {
        setError(result.error);
        return false;
      }
      revision.current = result.revision;
      if (version !== changes.current) return false;
      setDirty(false);
      return true;
    } catch {
      setError("Could not save settings. Your edits are still here.");
      return false;
    } finally {
      saving.current = false;
      setPending(false);
    }
  }, [campaign.id]);

  useEffect(() => {
    if (!dirty || pending || error) return;
    const timer = window.setTimeout(() => void save(), 900);
    return () => window.clearTimeout(timer);
  }, [dirty, pending, error, save, step]);

  useEffect(() => {
    if (!dirty && !recipientDirty) return;
    const warn = (event: BeforeUnloadEvent) => event.preventDefault();
    const guardNavigation = (event: MouseEvent) => {
      if (event.button !== 0 || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey)
        return;
      const link = event.target instanceof Element ? event.target.closest("a[href]") : null;
      if (!(link instanceof HTMLAnchorElement) || (link.target && link.target !== "_self")) return;
      const target = new URL(link.href, window.location.href);
      if (target.pathname.startsWith("/api/") || target.pathname === window.location.pathname)
        return;
      if (!window.confirm("Leave this campaign with unsaved changes?")) {
        event.preventDefault();
        event.stopPropagation();
      }
    };
    window.addEventListener("beforeunload", warn);
    document.addEventListener("click", guardNavigation, true);
    return () => {
      window.removeEventListener("beforeunload", warn);
      document.removeEventListener("click", guardNavigation, true);
    };
  }, [dirty, recipientDirty]);

  function navigate(next: number) {
    if (step === next) return;
    setStep(next);
    changes.current++;
    setDirty(true);
    setError("");
  }

  async function runReview() {
    if (reviewing || saving.current) return;
    setReviewing(true);
    setError("");
    try {
      if ((dirty && !(await save())) || (saveWorkbook.current && !(await saveWorkbook.current()))) {
        setError("Save your current edits before validating.");
        return;
      }
      const version = reviewVersion.current;
      const result = await validateCampaign(campaign.id);
      if (version !== reviewVersion.current) return;
      setReview(result.data);
      setAcknowledged(false);
      setError(result.error);
    } catch {
      setError("Could not validate the draft.");
    } finally {
      setReviewing(false);
    }
  }

  async function exit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (pending || reviewing) return;
    if (saveWorkbook.current && !(await saveWorkbook.current())) {
      setError("Finish saving the recipient edits before exiting.");
      return;
    }
    if (await save()) router.push("/campaigns");
  }

  const savedSender = senders?.find(({ id }) => id === campaign.gmail_connection_id);
  const leave = savePreparationAndExit.bind(null, campaign.id, campaign.settings_revision ?? 0);
  return (
    <div className="recipient-workspace !px-0">
      <nav aria-label="Campaign preparation steps" className="recipient-tools">
        {steps.map((label, index) => (
          <button
            key={label}
            type="button"
            aria-current={step === index ? "step" : undefined}
            className={step === index ? "recipient-primary" : undefined}
            onClick={() => navigate(index)}
          >
            {label}
          </button>
        ))}
      </nav>
      <form ref={form} action={leave} onSubmit={exit} onChange={changed} className="recipient-flow">
        <input type="hidden" name="step" value={step} />
        <div hidden={step !== 0} className="recipient-panel recipient-flow">
          <label>
            Campaign name
            <input name="name" required maxLength={1024} defaultValue={campaign.name} />
          </label>
          <label>
            Description
            <textarea
              name="description"
              rows={2}
              maxLength={8192}
              defaultValue={campaign.description}
            />
          </label>
        </div>
        <div hidden={step !== 3} className="recipient-panel recipient-flow">
          <label>
            Gmail sender
            <select
              aria-label="Gmail sender"
              name="sender"
              defaultValue={campaign.gmail_connection_id ?? ""}
            >
              <option value="">No sender selected</option>
              {campaign.gmail_connection_id && !savedSender && (
                <option value={campaign.gmail_connection_id}>Current sender unavailable</option>
              )}
              {senders?.map((sender) => (
                <option key={sender.id} value={sender.id}>
                  {sender.gmail_email} (
                  {sender.status === "connected" ? "verified" : sender.status.replaceAll("_", " ")})
                </option>
              ))}
            </select>
          </label>
          <label>
            From display name override
            <input
              name="displayName"
              maxLength={100}
              defaultValue={campaign.sender_display_name ?? ""}
            />
          </label>
          {!senders && <p role="alert">Could not load Gmail sender options.</p>}
          <Link href="/settings">Manage Gmail senders</Link>
        </div>
        <div className="recipient-tools">
          <button type="submit" className="recipient-primary" disabled={pending || reviewing}>
            Save and exit
          </button>
          {error && (
            <button type="button" onClick={() => void save()} disabled={pending}>
              Retry settings save
            </button>
          )}
          <span role="status">
            {pending
              ? "Saving settings..."
              : dirty || recipientDirty
                ? "Unsaved changes"
                : "Draft saved"}
          </span>
        </div>
      </form>
      {error && <p role="alert">{error}</p>}
      <div hidden={step !== 0}>
        <CampaignTemplate campaign={campaign} choices={choices} onSaved={invalidateReview} />
      </div>
      {workbook && (
        <CampaignWorkbook
          campaignId={campaign.id}
          templateVersion={campaign.updated_at}
          workbook={workbook}
          lists={lists}
          attachments={attachments}
          step={step}
          onSaved={invalidateReview}
          onDirty={workbookChanged}
          saveRef={saveWorkbook}
          correctionRow={correctionRow}
        />
      )}
      {step >= 4 && (
        <section className="recipient-panel recipient-flow" aria-label="Campaign validation">
          <div className="recipient-tools">
            <button
              type="button"
              className="recipient-primary"
              onClick={() => void runReview()}
              disabled={reviewing || pending}
            >
              {reviewing ? "Validating..." : "Validate saved campaign"}
            </button>
            <Link href="/recipients/suppressions">Manage suppressed addresses</Link>
          </div>
          {review && (
            <>
              <h2>{review.campaign.name}</h2>
              <p>
                {review.campaign.template ?? "Custom content"} /{" "}
                {review.sender?.email ?? "No sender"}
              </p>
              <p>
                {review.counts.included} included / {review.counts.excluded} excluded /{" "}
                {review.counts.messages} intended messages
              </p>
              <p>
                {review.counts.to} To / {review.counts.cc} CC / {review.counts.bcc} BCC /{" "}
                {review.counts.envelope} envelope addresses
              </p>
              <p>
                {review.counts.personalized} personalized messages / largest encoded estimate{" "}
                {review.maxEncodedBytes.toLocaleString()} bytes
              </p>
              <p>Gmail capacity varies by account and recent activity.</p>
              <p role="status">
                {review.errorCount
                  ? `${review.errorCount} blocking issues`
                  : "No blocking issues found"}
              </p>
              {review.issues.length > 0 && (
                <ul>
                  {review.issues.map(({ field, message, recipientId, rowNumber }, index) => (
                    <li key={index}>
                      {rowNumber ? `Row ${rowNumber}: ` : ""}
                      {message}{" "}
                      <button
                        type="button"
                        onClick={() => {
                          setCorrectionRow(rowNumber);
                          navigate(
                            field === "sender"
                              ? 3
                              : field === "attachments" && !recipientId
                                ? 2
                                : recipientId || field === "recipients"
                                  ? 1
                                  : 0,
                          );
                        }}
                      >
                        Correct
                      </button>
                    </li>
                  ))}
                </ul>
              )}
              {review.warnings.length > 0 && (
                <label className="recipient-check">
                  <input
                    type="checkbox"
                    checked={acknowledged}
                    onChange={(event) => setAcknowledged(event.target.checked)}
                  />
                  {review.warnings.join(" ")} I have reviewed this warning.
                </label>
              )}
              {review.deliveryMode === "synthetic" && workbook?.rows.length ? (
                <CampaignTest
                  id={campaign.id}
                  rows={workbook.rows}
                  disabled={pending || reviewing || dirty || recipientDirty}
                />
              ) : null}
              {step === 5 &&
                (review.deliveryMode === "synthetic" || review.deliveryMode === "controlled") && (
                  <CampaignLaunch
                    id={campaign.id}
                    review={review}
                    disabled={
                      pending ||
                      reviewing ||
                      dirty ||
                      recipientDirty ||
                      review.errorCount > 0 ||
                      (review.warnings.length > 0 && !acknowledged)
                    }
                  />
                )}
              {step === 5 &&
                review.deliveryMode !== "synthetic" &&
                review.deliveryMode !== "controlled" && (
                  <button
                    type="button"
                    disabled={
                      pending ||
                      reviewing ||
                      review.errorCount > 0 ||
                      (review.warnings.length > 0 && !acknowledged)
                    }
                    onClick={async () => {
                      setReviewing(true);
                      try {
                        if (dirty && !(await save())) return;
                        const result = await finishPreparation(
                          campaign.id,
                          review.evidence,
                          acknowledged,
                        );
                        if (result.error) {
                          invalidateReview();
                          setError(result.error);
                        } else router.push("/campaigns");
                      } catch {
                        setError("Could not finish preparation.");
                      } finally {
                        setReviewing(false);
                      }
                    }}
                  >
                    Finish and return to campaigns
                  </button>
                )}
            </>
          )}
        </section>
      )}
      <div className="recipient-tools">
        <button type="button" disabled={step === 0} onClick={() => navigate(step - 1)}>
          Previous
        </button>
        <button
          type="button"
          disabled={step === steps.length - 1}
          onClick={() => navigate(step + 1)}
        >
          Next
        </button>
      </div>
    </div>
  );
}
