import { Mail, Plus } from "lucide-react";
import { z } from "zod";
import Sidebar from "@/components/global/sidebar";
import { SidebarTrigger } from "@/components/ui/sidebar";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Badge } from "@/components/ui/badge";
import { businessRequest } from "@/lib/backend/client";
import { senderNotice } from "@/lib/gmail/sender-bff";

const senderSchema = z.object({
  id: z.uuid(),
  gmail_email: z.string(),
  capacity: z
    .object({
      limit: z.number(),
      recorded: z.number(),
      reserved: z.number(),
      remaining: z.number(),
    })
    .nullish(),
  display_name: z.string().nullable(),
  status: z.enum(["verification_pending", "connected", "reconnect_required", "disconnected"]),
});

type Sender = z.infer<typeof senderSchema>;
const labels: Record<Sender["status"], string> = {
  verification_pending: "Verification pending",
  connected: "Connected",
  reconnect_required: "Reconnect required",
  disconnected: "Disconnected",
};

function SenderAction({
  operation,
  id,
  children,
}: {
  operation: "connect" | "verify" | "reconnect" | "disconnect";
  id?: string;
  children: React.ReactNode;
}) {
  return (
    <form action="/api/auth/gmail" method="post">
      <input type="hidden" name="operation" value={operation} />
      {id && <input type="hidden" name="id" value={id} />}
      <Button
        type="submit"
        size="sm"
        variant={
          operation === "connect"
            ? "default"
            : operation === "disconnect"
              ? "destructive"
              : "outline"
        }
      >
        {children}
      </Button>
    </form>
  );
}

function SenderRow({ sender }: { sender: Sender }) {
  return (
    <li className="px-4 py-3">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex min-w-0 items-center gap-3">
          <span className="rounded-md bg-muted p-2 text-muted-foreground">
            <Mail className="size-4" aria-hidden />
          </span>
          <p className="break-all text-sm font-medium">{sender.gmail_email}</p>
          {sender.capacity && (
            <p className="text-xs text-muted-foreground">
              Estimated {sender.capacity.remaining} of {sender.capacity.limit} messages remain.
              BulkMailer recorded {sender.capacity.recorded} and reserved {sender.capacity.reserved}
              . Gmail activity outside BulkMailer and incomplete historical records may affect this
              estimate.
            </p>
          )}
          <Badge variant={sender.status === "connected" ? "secondary" : "outline"}>
            {labels[sender.status]}
          </Badge>
        </div>
        <div className="flex flex-wrap gap-2">
          {sender.status === "verification_pending" && (
            <SenderAction operation="verify" id={sender.id}>
              Verify sender
            </SenderAction>
          )}
          {(sender.status === "reconnect_required" || sender.status === "disconnected") && (
            <SenderAction operation="reconnect" id={sender.id}>
              Reconnect
            </SenderAction>
          )}
        </div>
      </div>

      <details className="mt-2 text-sm">
        <summary className="w-fit cursor-pointer rounded-sm text-muted-foreground focus-visible:outline-ring">
          Sender settings
        </summary>
        <div className="mt-3 flex flex-wrap items-end gap-4">
          <form action="/api/auth/gmail" method="post" className="flex flex-wrap items-end gap-2">
            <input type="hidden" name="operation" value="name" />
            <input type="hidden" name="id" value={sender.id} />
            <label className="grid gap-1 text-xs font-medium">
              Sender display name
              <Input name="displayName" maxLength={100} defaultValue={sender.display_name ?? ""} />
            </label>
            <Button type="submit" size="sm" variant="outline">
              Save name
            </Button>
          </form>
          {sender.status !== "disconnected" && (
            <details className="text-sm">
              <summary className="min-h-8 w-fit cursor-pointer rounded-sm py-1.5 text-destructive focus-visible:outline-ring">
                Disconnect
              </summary>
              <p className="mb-2 max-w-sm text-sm text-muted-foreground">
                BulkMailer will remove authorization for this connection and keep its campaign
                history. To remove the Google grant, use your Google Account settings.
              </p>
              <SenderAction operation="disconnect" id={sender.id}>
                Confirm disconnect
              </SenderAction>
            </details>
          )}
        </div>
      </details>
    </li>
  );
}

async function SenderList() {
  const senders = await businessRequest(z.array(senderSchema), "gmail-senders").catch(() => null);
  if (!senders)
    return (
      <p role="alert" className="text-sm text-destructive">
        Senders couldn’t be loaded. Refresh to try again.
      </p>
    );
  if (!senders.length)
    return (
      <p className="rounded-lg border p-4 text-sm text-muted-foreground">
        No Gmail senders connected.
      </p>
    );
  return (
    <ul aria-label="Gmail senders" className="divide-y rounded-lg border bg-card">
      {senders.map((sender) => (
        <SenderRow key={sender.id} sender={sender} />
      ))}
    </ul>
  );
}

export default async function SettingsPage({
  searchParams,
}: {
  searchParams: Promise<{ status?: string | string[] }>;
}) {
  const { status } = await searchParams;
  const notice = senderNotice(typeof status === "string" ? status : undefined);
  return (
    <Sidebar>
      <main className="mx-auto w-full max-w-5xl space-y-4 p-4 sm:p-6">
        <header className="page-head flex flex-wrap items-start justify-between gap-3">
          <div>
            <div className="flex items-center gap-2">
              <div className="md:hidden">
                <SidebarTrigger />
              </div>
              <h1 className="text-2xl font-semibold tracking-tight">Gmail senders</h1>
            </div>
            <p className="mt-1 max-w-xl text-sm text-muted-foreground">
              Connect Gmail separately from sign-in. Verification sends one fixed email to the
              connected address.
            </p>
          </div>
          <SenderAction operation="connect">
            <Plus className="size-4" aria-hidden />
            Connect Gmail
          </SenderAction>
        </header>
        {notice && (
          <p role="status" className="rounded-md border bg-card px-3 py-2 text-sm">
            {notice}
          </p>
        )}
        {await SenderList()}
      </main>
    </Sidebar>
  );
}
