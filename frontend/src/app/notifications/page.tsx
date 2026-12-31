import Link from "next/link";
import { z } from "zod";
import Sidebar from "@/components/global/sidebar";
import { SidebarTrigger } from "@/components/ui/sidebar";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { businessRequest } from "@/lib/backend/client";
import { updateDeliveryNotifications } from "@/app/actions/delivery-notifications";

const titles = {
  campaign_cancelled: "Campaign cancelled",
  campaign_finished: "Campaign processing finished",
  quota_wait: "Mailbox quota waiting",
  sender_reconnect: "Reconnect Gmail to resume",
  missed_start: "Scheduled start missed",
  repeated_failures: "Repeated submission failures",
  uncertain_outcome: "Submission outcome requires review",
  attachment_expiry: "Campaign attachments expire soon",
};

const notifications = z.object({
  emailPreferences: z.record(z.string(), z.boolean()),
  unread: z.number().int().nonnegative(),
  items: z.array(
    z.object({
      id: z.uuid(),
      campaignId: z.uuid(),
      category: z.enum(Object.keys(titles) as (keyof typeof titles)[]),
      createdAt: z.string(),
      read: z.boolean(),
      emailIntent: z.enum(["disabled", "pending_infrastructure"]),
    }),
  ),
});

export default async function NotificationsPage({
  searchParams,
}: {
  searchParams: Promise<{ update?: string }>;
}) {
  const [{ update }, data] = await Promise.all([
    searchParams,
    businessRequest(notifications, "delivery-notifications").catch(() => null),
  ]);
  return (
    <Sidebar>
      <main className="mx-auto w-full max-w-4xl space-y-3 px-3 py-4 sm:px-6">
        <header className="flex flex-wrap items-center gap-2">
          <div className="md:hidden">
            <SidebarTrigger />
          </div>
          <h1 className="text-lg font-semibold">Notifications</h1>
          {data && <Badge variant="outline">{data.unread} unread</Badge>}
          {data && data.unread > 0 && (
            <form action={updateDeliveryNotifications} className="ml-auto">
              <Button size="sm" variant="outline" name="action" value="readAll">
                Mark all as read
              </Button>
            </form>
          )}
        </header>
        {update === "failed" && (
          <p role="alert" className="text-sm text-destructive">
            Could not update notifications. Try again.
          </p>
        )}
        {!data ? (
          <p role="status" className="text-sm">
            Notifications are unavailable.
          </p>
        ) : (
          <>
            <details className="rounded-md border bg-sky-500/5 p-3 text-xs">
              <summary className="cursor-pointer font-medium">
                Email notification preferences
              </summary>
              <p className="mt-2 text-muted-foreground">
                Platform email delivery is pending. Updates appear here for 90 days.
              </p>
              <ul className="mt-2 divide-y">
                {Object.entries(titles).map(([category, title]) => (
                  <li key={category}>
                    <form
                      action={updateDeliveryNotifications}
                      className="flex items-center justify-between gap-2 py-1"
                    >
                      <input type="hidden" name="category" value={category} />
                      <label className="flex items-center gap-2">
                        <input
                          type="checkbox"
                          name="enabled"
                          defaultChecked={
                            data.emailPreferences[category] ??
                            ["sender_reconnect", "missed_start", "uncertain_outcome"].includes(
                              category,
                            )
                          }
                        />
                        {title}
                      </label>
                      <Button size="sm" variant="outline" name="action" value="email">
                        Save
                      </Button>
                    </form>
                  </li>
                ))}
              </ul>
            </details>
            {data.items.length === 0 ? (
              <p className="text-sm text-muted-foreground">No campaign notifications yet.</p>
            ) : (
              <ul className="divide-y rounded-lg border bg-card">
                {data.items.map((item) => (
                  <li
                    key={item.id}
                    className="flex flex-wrap items-center justify-between gap-2 px-3 py-2"
                  >
                    <div className="grid gap-1">
                      <Link
                        href={`/campaigns/${item.campaignId}`}
                        className="text-sm font-medium hover:underline"
                      >
                        {titles[item.category]}
                      </Link>
                      <p className="text-xs text-muted-foreground">
                        {new Intl.DateTimeFormat("en", {
                          dateStyle: "medium",
                          timeStyle: "short",
                          timeZone: "UTC",
                        }).format(new Date(item.createdAt))}{" "}
                        UTC
                        {item.emailIntent === "pending_infrastructure" && " · Email pending"}
                      </p>
                    </div>
                    <form action={updateDeliveryNotifications}>
                      <input type="hidden" name="id" value={item.id} />
                      <Button
                        size="sm"
                        variant="outline"
                        name="action"
                        value={item.read ? "unread" : "read"}
                      >
                        {item.read ? "Mark unread" : "Mark as read"}
                      </Button>
                    </form>
                  </li>
                ))}
              </ul>
            )}
          </>
        )}
      </main>
    </Sidebar>
  );
}
