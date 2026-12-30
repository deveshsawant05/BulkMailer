import Link from "next/link";
import { z } from "zod";
import { redirect } from "next/navigation";
import Sidebar from "@/components/global/sidebar";
import { SidebarTrigger } from "@/components/ui/sidebar";
import { businessRequest } from "@/lib/backend/client";
import "../recipients.css";

const reasons = {
  manual: "Manual",
  opt_out: "Opt-out request",
  invalid_address: "Invalid address",
};
const reason = z.enum(["manual", "opt_out", "invalid_address"]);
const pageSchema = z.object({
  items: z.array(z.object({ email: z.email(), reason })),
  next: z.number().int().nullable(),
});

async function changeSuppression(form: FormData) {
  "use server";
  const operation = form.get("operation");
  let status = "saved";
  try {
    const email = z
      .email()
      .max(254)
      .parse(String(form.get("email") ?? "").trim());
    if (operation === "remove") {
      await businessRequest(z.null(), "recipient-suppressions/remove", "POST", { email });
    } else {
      await businessRequest(z.null(), "recipient-suppressions", "POST", {
        email,
        reason: reason.parse(form.get("reason")),
      });
    }
  } catch {
    status = "error";
  }
  redirect("/recipients/suppressions?status=" + status);
}

export default async function SuppressionsPage({
  searchParams,
}: {
  searchParams: Promise<{ page?: string; status?: string }>;
}) {
  const params = await searchParams;
  const current = z.coerce.number().int().min(1).max(10000).catch(1).parse(params.page);
  const page = await businessRequest(
    pageSchema,
    "recipient-suppressions?" + new URLSearchParams({ page: String(current) }),
  ).catch(() => null);

  return (
    <Sidebar>
      <section className="recipient-workspace">
        <header className="recipient-tools">
          <span className="md:hidden">
            <SidebarTrigger />
          </span>
          <Link href="/recipients">Back to recipients</Link>
          <h1>Suppressed addresses</h1>
        </header>
        <section className="recipient-panel recipient-flow">
          <p className="recipient-hint">Suppression applies to To, CC and BCC addresses.</p>
          {params.status === "error" && <p role="alert">Could not update suppression.</p>}
          {params.status === "saved" && <p role="status">Suppression updated.</p>}
          <form action={changeSuppression} className="recipient-tools">
            <label>
              Email address
              <input type="email" name="email" required maxLength={254} />
            </label>
            <label>
              Reason
              <select aria-label="Reason" name="reason">
                {Object.entries(reasons).map(([value, label]) => (
                  <option key={value} value={value}>
                    {label}
                  </option>
                ))}
              </select>
            </label>
            <button name="operation" value="add" type="submit">
              Suppress address
            </button>
          </form>
          {!page ? (
            <p role="alert">Could not load suppressed addresses.</p>
          ) : (
            <>
              {page.items.length ? (
                <div className="recipient-table" tabIndex={0} aria-label="Suppressed addresses">
                  <table>
                    <thead>
                      <tr>
                        <th>Email address</th>
                        <th>Reason</th>
                        <th>Action</th>
                      </tr>
                    </thead>
                    <tbody>
                      {page.items.map(({ email, reason: key }) => (
                        <tr key={email}>
                          <td>{email}</td>
                          <td>{reasons[key]}</td>
                          <td>
                            <form action={changeSuppression}>
                              <input type="hidden" name="email" value={email} />
                              <button
                                type="submit"
                                name="operation"
                                value="remove"
                                aria-label={`Remove suppression for ${email}`}
                              >
                                Remove
                              </button>
                            </form>
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              ) : (
                <p>No suppressed addresses on this page.</p>
              )}
              <nav className="recipient-tools" aria-label="Suppression pages">
                {current > 1 && <Link href="/recipients/suppressions">First page</Link>}
                {page.next && (
                  <Link href={{ pathname: "/recipients/suppressions", query: { page: page.next } }}>
                    Next page
                  </Link>
                )}
              </nav>
            </>
          )}
        </section>
      </section>
    </Sidebar>
  );
}
