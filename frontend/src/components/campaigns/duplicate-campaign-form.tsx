"use client";

import { useActionState } from "react";
import { Copy } from "lucide-react";
import { duplicateCampaign } from "@/app/actions/campaigns";
import { Button } from "@/components/ui/button";

export function DuplicateCampaignForm({ campaignId }: { campaignId: string }) {
  const [{ error }, submit, pending] = useActionState(duplicateCampaign.bind(null, campaignId), {
    error: "",
  });

  return (
    <form action={submit} className="flex flex-wrap items-center gap-2">
      <Button type="submit" size="sm" variant="outline" disabled={pending}>
        <Copy aria-hidden="true" />
        {pending ? "Duplicating…" : "Duplicate"}
      </Button>
      {error && (
        <p role="alert" className="text-sm text-red-600">
          {error}
        </p>
      )}
    </form>
  );
}
