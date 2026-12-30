"use client";
import { useState } from "react";
import { useRouter } from "next/navigation";
import { refreshCampaignTemplate } from "@/app/actions/template-workspace";
import { EmailPreview } from "./email-preview";

export function CampaignTemplate({
  campaign,
  choices,
  onSaved,
}: {
  campaign: {
    id: string;
    status: string;
    template_id: string | null;
    subject_template: string;
    body_template: string;
  };
  choices: { id: string; name: string }[];
  onSaved?: () => void;
}) {
  const router = useRouter();
  const [selected, setSelected] = useState(campaign.template_id ?? "");
  const [pending, setPending] = useState(false);
  const [error, setError] = useState("");
  const [message, setMessage] = useState("");
  const [preview, setPreview] = useState(false);
  async function apply() {
    setPending(true);
    setError("");
    setMessage("");
    const result = await refreshCampaignTemplate(campaign.id, selected);
    setPending(false);
    if (result.error) {
      setError(result.error);
      return;
    }
    setMessage("Draft template updated.");
    onSaved?.();
    router.refresh();
  }
  return (
    <div className="mail-workspace !px-0">
      {campaign.status === "DRAFT" && choices.length > 0 && (
        <div className="mail-actions items-end">
          <label>
            Source template
            <select value={selected} onChange={(event) => setSelected(event.target.value)}>
              <option value="">Choose a template</option>
              {choices.map((choice) => (
                <option key={choice.id} value={choice.id}>
                  {choice.name}
                </option>
              ))}
            </select>
          </label>
          <button type="button" disabled={pending || !selected} onClick={() => void apply()}>
            {selected === campaign.template_id ? "Refresh from template" : "Replace template"}
          </button>
        </div>
      )}
      {error && <p role="alert">{error}</p>}
      {message && <p role="status">{message}</p>}
      <button type="button" className="w-fit" onClick={() => setPreview(!preview)}>
        {preview ? "Close preview" : "Preview campaign email"}
      </button>
      {preview && (
        <EmailPreview html={campaign.body_template} subject={campaign.subject_template} />
      )}
    </div>
  );
}
