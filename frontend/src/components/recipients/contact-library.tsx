"use client";

import { useRef, useState } from "react";
import Link from "next/link";
import {
  changeCatalog,
  checkExistingContacts,
  editContact,
  exportContacts,
  findContacts,
  getRecipientCatalog,
  importContacts,
  removeContact,
} from "@/app/actions/recipients";
import {
  maxBatchRows,
  normalizedEmail,
  rowIssues,
  validEmail,
  type Catalog,
  type Contact,
  type ContactFilter,
  type RecipientRow,
} from "@/lib/recipients/model";
import { ImportPanel } from "./import-panel";
import { RecipientGrid } from "./recipient-grid";

type LibraryPage = { rows: Contact[]; next: string | null };
const emptyRow = (): RecipientRow => ({ email: "", values: {}, included: true });

function ContactDetails({
  contact,
  catalog,
  pending,
  save,
  remove,
}: {
  contact: Contact;
  catalog: Catalog;
  pending: boolean;
  save: (contact: Contact) => void;
  remove: () => void;
}) {
  const [draft, setDraft] = useState(contact);
  return (
    <div className="recipient-flow">
      <label>
        Email
        <input
          type="email"
          value={draft.email}
          maxLength={254}
          onChange={(event) => setDraft({ ...draft, email: event.target.value })}
        />
      </label>
      <div className="recipient-tools">
        {catalog.fields.map((field) => (
          <label key={field.id}>
            {field.name}
            <textarea
              rows={1}
              maxLength={4096}
              value={Object.hasOwn(draft.values, field.key) ? draft.values[field.key] : ""}
              onChange={(event) =>
                setDraft({ ...draft, values: { ...draft.values, [field.key]: event.target.value } })
              }
            />
          </label>
        ))}
      </div>
      {(["tags", "lists"] as const).map(
        (kind) =>
          catalog[kind].length > 0 && (
            <fieldset className="recipient-tools" key={kind}>
              <legend>{kind === "tags" ? "Tags" : "Lists"}</legend>
              {catalog[kind].map((item) => (
                <label className="recipient-check" key={item.id}>
                  <input
                    type="checkbox"
                    checked={draft[kind].includes(item.id)}
                    onChange={(event) =>
                      setDraft({
                        ...draft,
                        [kind]: event.target.checked
                          ? [...draft[kind], item.id]
                          : draft[kind].filter((id) => id !== item.id),
                      })
                    }
                  />
                  {item.name}
                </label>
              ))}
            </fieldset>
          ),
      )}
      <div className="recipient-tools">
        <button type="button" disabled={pending} onClick={() => save(draft)}>
          Save contact
        </button>
        <button type="button" disabled={pending} onClick={remove}>
          Delete contact
        </button>
      </div>
    </div>
  );
}

function CatalogEditor({
  catalog,
  pending,
  submit,
}: {
  catalog: Catalog;
  pending: boolean;
  submit: (
    kind: "fields" | "lists" | "tags",
    method: "POST" | "PUT" | "DELETE",
    id?: string,
    input?: { name: string; key?: string },
  ) => void;
}) {
  const [kind, setKind] = useState<"fields" | "lists" | "tags">("lists");
  const [selected, setSelected] = useState("");
  const [name, setName] = useState("");
  const [key, setKey] = useState("");
  function choose(id: string) {
    const item = catalog[kind].find((entry) => entry.id === id);
    setSelected(id);
    setName(item?.name ?? "");
    setKey(item && "key" in item && typeof item.key === "string" ? item.key : "");
  }
  return (
    <details className="recipient-panel">
      <summary>Manage lists, tags and fields</summary>
      <div className="recipient-tools">
        <label>
          Type
          <select
            value={kind}
            onChange={(event) => {
              setKind(event.target.value as typeof kind);
              choose("");
            }}
          >
            <option value="lists">Lists</option>
            <option value="tags">Tags</option>
            <option value="fields">Custom fields</option>
          </select>
        </label>
        <label>
          Item
          <select value={selected} onChange={(event) => choose(event.target.value)}>
            <option value="">Create new</option>
            {catalog[kind].map((item) => (
              <option key={item.id} value={item.id}>
                {item.name}
              </option>
            ))}
          </select>
        </label>
        <label>
          Name
          <input value={name} maxLength={120} onChange={(event) => setName(event.target.value)} />
        </label>
        {kind === "fields" && (
          <label>
            Field key
            <input value={key} maxLength={64} onChange={(event) => setKey(event.target.value)} />
          </label>
        )}
        <button
          type="button"
          disabled={pending || !name.trim()}
          onClick={() =>
            submit(kind, selected ? "PUT" : "POST", selected || undefined, {
              name,
              ...(kind === "fields" ? { key } : {}),
            })
          }
        >
          {selected ? "Save changes" : "Create"}
        </button>
        {selected && (
          <button
            type="button"
            disabled={pending}
            onClick={() => {
              if (
                window.confirm(
                  `Delete ${name}? ${kind === "fields" ? "Its saved contact values will be removed." : "Contacts will remain in the library."}`,
                )
              )
                submit(kind, "DELETE", selected);
            }}
          >
            Delete
          </button>
        )}
      </div>
    </details>
  );
}

export function ContactLibrary({
  initial,
  initialCatalog,
  initialError,
}: {
  initial: LibraryPage;
  initialCatalog: Catalog;
  initialError?: string;
}) {
  const [page, setPage] = useState(initial);
  const [catalog, setCatalog] = useState(initialCatalog);
  const [filters, setFilters] = useState<ContactFilter>({});
  const [applied, setApplied] = useState<ContactFilter>({});
  const [drafts, setDrafts] = useState<RecipientRow[]>([]);
  const [existing, setExisting] = useState<string[]>([]);
  const [mode, setMode] = useState<"skip" | "update">("skip");
  const [list, setList] = useState("");
  const [selected, setSelected] = useState<string[]>([]);
  const [active, setActive] = useState("");
  const [pending, setPending] = useState(false);
  const [message, setMessage] = useState("");
  const [error, setError] = useState(initialError ?? "");
  const searchRequest = useRef(0);

  async function load(filter: ContactFilter, append = false) {
    const sequence = ++searchRequest.current;
    const result = await findContacts(filter);
    if (sequence !== searchRequest.current) return;
    if (!result.data) {
      setError(result.error);
      return;
    }
    setApplied({ ...filter, after: undefined });
    setPage((current) => ({
      rows: append ? [...current.rows, ...result.data.rows] : result.data.rows,
      next: result.data.next,
    }));
  }

  async function run(
    operation: () => Promise<{ error: string | null; message?: string }>,
    refresh = true,
  ) {
    setPending(true);
    setError("");
    setMessage("");
    try {
      const result = await operation();
      if (result.error) {
        setError(result.error);
        return;
      }
      if (refresh) await load(applied);
      setMessage(result.message ?? "");
    } catch {
      setError("The request could not be completed. Try again.");
    } finally {
      setPending(false);
    }
  }

  function add(rows: RecipientRow[]) {
    if (drafts.length + rows.length > maxBatchRows) {
      setError("Save this batch before adding more rows.");
      return false;
    }
    setDrafts([...drafts, ...rows]);
    return true;
  }

  const existingEmails = new Set(existing);
  const issues = rowIssues(drafts, [], {});
  const invalid = drafts.some(
    (row, index) => row.included && (issues[index]?.invalid || issues[index]?.duplicate),
  );
  const columns = [
    ...new Set([
      ...catalog.fields.map(({ key }) => key),
      ...drafts.flatMap(({ values }) => Object.keys(values)),
    ]),
  ];

  return (
    <div className="recipient-flow">
      {error && <p role="alert">{error}</p>}
      {message && <p role="status">{message}</p>}
      {pending && <p role="status">Working…</p>}
      <CatalogEditor
        key={JSON.stringify(catalog)}
        catalog={catalog}
        pending={pending}
        submit={(kind, method, id, input) =>
          void run(async () => {
            const result = await changeCatalog(kind, method, id, input);
            if (result.error) return result;
            const refreshed = await getRecipientCatalog();
            if (refreshed.data) setCatalog(refreshed.data);
            if (kind === "lists" && method === "DELETE") {
              if (id === list) setList("");
              if (id === applied.list) {
                const filter = { ...applied, list: undefined };
                setFilters(filter);
                await load(filter);
              }
            }
            if (kind === "tags" && method === "DELETE" && id === applied.tag) {
              const filter = { ...applied, tag: undefined };
              setFilters(filter);
              await load(filter);
            }
            return { error: refreshed.error, message: "Changes saved." };
          }, false)
        }
      />
      <section className="recipient-panel recipient-flow" aria-label="Saved contacts">
        <h2>Saved contacts</h2>
        <div className="recipient-tools">
          <label>
            Search email
            <input
              value={filters.search ?? ""}
              maxLength={254}
              onKeyDown={(event) => {
                if (event.key === "Enter" && !pending)
                  void run(async () => {
                    await load(filters);
                    return { error: null };
                  }, false);
              }}
              onChange={(event) => setFilters({ ...filters, search: event.target.value })}
            />
          </label>
          <label>
            List
            <select
              value={filters.list ?? ""}
              onChange={(event) =>
                setFilters({ ...filters, list: event.target.value || undefined })
              }
            >
              <option value="">All lists</option>
              {catalog.lists.map((item) => (
                <option value={item.id} key={item.id}>
                  {item.name}
                </option>
              ))}
            </select>
          </label>
          <label>
            Tag
            <select
              value={filters.tag ?? ""}
              onChange={(event) => setFilters({ ...filters, tag: event.target.value || undefined })}
            >
              <option value="">All tags</option>
              {catalog.tags.map((item) => (
                <option value={item.id} key={item.id}>
                  {item.name}
                </option>
              ))}
            </select>
          </label>
          <label>
            Sort
            <select
              value={filters.sort ?? "asc"}
              onChange={(event) =>
                setFilters({ ...filters, sort: event.target.value === "desc" ? "desc" : "asc" })
              }
            >
              <option value="asc">Email A–Z</option>
              <option value="desc">Email Z–A</option>
            </select>
          </label>
          <button
            type="button"
            disabled={pending}
            onClick={() =>
              void run(async () => {
                await load(filters);
                return { error: null };
              }, false)
            }
          >
            Apply filters
          </button>
          <button
            type="button"
            disabled={pending}
            onClick={() =>
              void run(async () => {
                const result = await exportContacts(applied);
                if (!result.data) return result;
                const url = URL.createObjectURL(
                  new Blob([result.data], { type: "text/csv;charset=utf-8" }),
                );
                const download = document.createElement("a");
                download.href = url;
                download.download = "contacts.csv";
                download.click();
                window.setTimeout(() => URL.revokeObjectURL(url), 1000);
                return { error: null, message: "Contact export downloaded." };
              }, false)
            }
          >
            Export CSV
          </button>
        </div>
        {(selected.length > 0 || applied.list) && (
          <div className="recipient-tools">
            {selected.length > 0 && (
              <button type="button" onClick={() => setSelected([])}>
                Clear {selected.length} selected
              </button>
            )}
            <Link
              className="recipient-link"
              href={
                "/campaigns/create?" +
                new URLSearchParams(
                  selected.length > 0 ? { contacts: selected.join(",") } : { list: applied.list! },
                )
              }
            >
              Create campaign from {selected.length > 0 ? "selected contacts" : "this list"}
            </Link>
          </div>
        )}
        {page.rows.length === 0 ? (
          <p>No contacts match this view.</p>
        ) : (
          <div className="recipient-table" tabIndex={0} aria-label="Saved contacts table">
            <table>
              <thead>
                <tr>
                  <th scope="col">Select</th>
                  <th scope="col">Email</th>
                  <th scope="col">Tags</th>
                  <th scope="col">Lists</th>
                </tr>
              </thead>
              <tbody>
                {page.rows.map((contact) => (
                  <tr key={contact.id}>
                    <td>
                      <input
                        type="checkbox"
                        aria-label={`Select ${contact.email}`}
                        checked={selected.includes(contact.id)}
                        disabled={selected.length >= 50 && !selected.includes(contact.id)}
                        onChange={(event) =>
                          setSelected(
                            event.target.checked
                              ? [...selected, contact.id]
                              : selected.filter((id) => id !== contact.id),
                          )
                        }
                      />
                    </td>
                    <td>
                      <button
                        type="button"
                        aria-expanded={active === contact.id}
                        onClick={() => setActive(active === contact.id ? "" : contact.id)}
                      >
                        {contact.email}
                      </button>
                    </td>
                    <td>
                      {catalog.tags
                        .filter(({ id }) => contact.tags.includes(id))
                        .map(({ name }) => name)
                        .join(", ")}
                    </td>
                    <td>
                      {catalog.lists
                        .filter(({ id }) => contact.lists.includes(id))
                        .map(({ name }) => name)
                        .join(", ")}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
        {page.next && (
          <button
            type="button"
            disabled={pending}
            onClick={() =>
              void run(async () => {
                await load({ ...applied, after: page.next ?? undefined }, true);
                return { error: null };
              }, false)
            }
          >
            Load more contacts
          </button>
        )}
        {page.rows
          .filter(({ id }) => id === active)
          .map((contact) => (
            <ContactDetails
              key={JSON.stringify(contact)}
              contact={contact}
              catalog={catalog}
              pending={pending}
              save={(edited) =>
                void run(async () => {
                  const { id, ...changes } = edited;
                  return editContact(id, { ...changes, email: normalizedEmail(changes.email) });
                })
              }
              remove={() => {
                if (!window.confirm(`Delete contact ${contact.email}?`)) return;
                void run(async () => {
                  const result = await removeContact(contact.id);
                  if (!result.error) setSelected(selected.filter((id) => id !== contact.id));
                  return result;
                });
              }}
            />
          ))}
      </section>
      <section className="recipient-panel recipient-flow" aria-label="Add contacts">
        <h2>Add contacts</h2>
        <ImportPanel add={add} />
        <RecipientGrid
          rows={drafts}
          columns={columns}
          existing={existingEmails}
          change={setDrafts}
          addRow={() => add([emptyRow()])}
        />
        {drafts.length > 0 && (
          <div className="recipient-tools">
            <button
              type="button"
              disabled={pending}
              onClick={() =>
                void run(async () => {
                  const emails = [
                    ...new Set(
                      drafts
                        .filter(({ included, email }) => included && validEmail(email))
                        .map(({ email }) => normalizedEmail(email)),
                    ),
                  ];
                  const result = await checkExistingContacts(emails);
                  if (!result.data) return result;
                  setExisting(result.data);
                  return {
                    error: null,
                    message: `${result.data.length} existing contacts matched. Choose whether to skip or update them.`,
                  };
                }, false)
              }
            >
              Check existing contacts
            </button>
            <label>
              Existing email
              <select
                value={mode}
                onChange={(event) => setMode(event.target.value === "update" ? "update" : "skip")}
              >
                <option value="skip">Skip existing contact values</option>
                <option value="update">Update mapped fields</option>
              </select>
            </label>
            <label>
              Add to list
              <select value={list} onChange={(event) => setList(event.target.value)}>
                <option value="">No list</option>
                {catalog.lists.map((item) => (
                  <option value={item.id} key={item.id}>
                    {item.name}
                  </option>
                ))}
              </select>
            </label>
            <button
              type="button"
              className="recipient-primary"
              disabled={pending || invalid || !drafts.some(({ included }) => included)}
              onClick={() =>
                void run(async () => {
                  const result = await importContacts(drafts, mode, list || undefined);
                  if (!result.data) return result;
                  setDrafts([]);
                  setExisting([]);
                  const refreshed = await getRecipientCatalog();
                  if (refreshed.data) setCatalog(refreshed.data);
                  const { created, updated, skipped, excluded } = result.data;
                  return {
                    error: refreshed.error,
                    message: `Created ${created}, updated ${updated}, skipped ${skipped}, excluded ${excluded}.`,
                  };
                })
              }
            >
              Save contacts
            </button>
          </div>
        )}
      </section>
    </div>
  );
}
