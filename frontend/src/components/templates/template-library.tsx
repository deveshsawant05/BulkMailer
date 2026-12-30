"use client";
import Link from "next/link";
import { TemplateNavigation } from "./template-navigation";
import { useRouter } from "next/navigation";
import { useState } from "react";
import type { Template } from "@/lib/backend/client";
import { changeTemplate } from "@/app/actions/template-workspace";
import { EmailFrame, EmailPreview } from "./email-preview";

export function TemplateLibrary({
  personal,
  shared,
  groups,
}: {
  personal: Template[];
  shared: Template[];
  groups: { slug: string; label: string }[];
}) {
  const router = useRouter();
  const [library, setLibrary] = useState(false);
  const [search, setSearch] = useState("");
  const [category, setCategory] = useState("");
  const [sort, setSort] = useState("updated");
  const [favourites, setFavourites] = useState(false);
  const [preview, setPreview] = useState<Template>();
  const [rename, setRename] = useState<Template>();
  const [newName, setNewName] = useState("");
  const [pending, setPending] = useState(false);
  const [message, setMessage] = useState("");
  const [error, setError] = useState("");
  const visible = (library ? shared : personal)
    .filter(
      (template) =>
        [template.name, template.subject_template, template.description].some((text) =>
          text?.toLowerCase().includes(search.trim().toLowerCase()),
        ) &&
        (!category || template.category_slug === category) &&
        (library || !favourites || template.favourite),
    )
    .sort((left, right) =>
      sort === "name"
        ? left.name.localeCompare(right.name)
        : right.updated_at.localeCompare(left.updated_at),
    );
  async function apply(
    template: Template,
    action: "rename" | "favourite" | "copy" | "delete",
    value?: string | boolean,
  ) {
    setPending(true);
    setMessage("");
    setError("");
    const result = await changeTemplate(template.id, action, value);
    setPending(false);
    if (result.error) {
      setError(result.error);
      return;
    }
    if (result.target) {
      router.push("/templates/" + result.target + "/edit");
      return;
    }
    setRename(undefined);
    setMessage(
      action === "delete"
        ? "Template deleted."
        : action === "rename"
          ? "Template renamed."
          : "Favourite updated.",
    );
    if (action === "delete" && preview?.id === template.id) setPreview(undefined);
    router.refresh();
  }

  return (
    <>
      <header className="mail-actions justify-between">
        <div className="mail-actions">
          <TemplateNavigation />
          <h1>Templates</h1>
        </div>
        <Link className="mail-action mail-primary" href="/templates/new">
          New template
        </Link>
      </header>
      <div className="mail-panel">
        <div className="mail-actions">
          <button
            type="button"
            aria-pressed={!library}
            onClick={() => {
              setLibrary(false);
              setPreview(undefined);
            }}
          >
            Personal
          </button>
          <button
            type="button"
            aria-pressed={library}
            onClick={() => {
              setLibrary(true);
              setPreview(undefined);
            }}
          >
            Premade library
          </button>
        </div>
        <div className="mail-actions items-end">
          <label>
            Search
            <input type="search" value={search} onChange={(e) => setSearch(e.target.value)} />
          </label>
          <label>
            Category
            <select value={category} onChange={(e) => setCategory(e.target.value)}>
              <option value="">All categories</option>
              {groups.map((group) => (
                <option key={group.slug} value={group.slug}>
                  {group.label}
                </option>
              ))}
            </select>
          </label>
          <label>
            Sort
            <select value={sort} onChange={(e) => setSort(e.target.value)}>
              <option value="updated">Recently updated</option>
              <option value="name">Name</option>
            </select>
          </label>
          {!library && (
            <button
              type="button"
              aria-pressed={favourites}
              onClick={() => setFavourites(!favourites)}
            >
              Favourites
            </button>
          )}
        </div>
      </div>
      {error && <p role="alert">{error}</p>}
      {message && <p role="status">{message}</p>}
      {preview && (
        <div className="grid gap-2">
          <div className="mail-actions justify-between">
            <h2>{preview.name}</h2>
            <button type="button" onClick={() => setPreview(undefined)}>
              Close preview
            </button>
          </div>
          <EmailPreview html={preview.body_template} subject={preview.subject_template} />
        </div>
      )}
      {rename && (
        <form
          className="mail-panel"
          onSubmit={(event) => {
            event.preventDefault();
            void apply(rename, "rename", newName);
          }}
        >
          <label>
            Template name
            <input
              autoFocus
              maxLength={160}
              value={newName}
              onChange={(e) => setNewName(e.target.value)}
              required
            />
          </label>
          <div className="mail-actions">
            <button disabled={pending} type="submit">
              Rename template
            </button>
            <button type="button" onClick={() => setRename(undefined)}>
              Cancel
            </button>
          </div>
        </form>
      )}
      {visible.length ? (
        <div className="mail-cards">
          {visible.map((template) => (
            <article className="mail-panel" key={template.id}>
              <div className="mail-card-preview" aria-hidden="true">
                <div>
                  <EmailFrame html={template.body_template} title={template.name} />
                </div>
              </div>
              <div className="flex flex-wrap gap-2 text-xs text-muted-foreground">
                <span>{template.editor_kind === "standard" ? "Standard" : "Visual"}</span>
                <span>{groups.find((group) => group.slug === template.category_slug)?.label}</span>
              </div>
              <h2>{template.name}</h2>
              <p className="text-sm">{template.subject_template}</p>
              {template.description && (
                <p className="text-xs text-muted-foreground">{template.description}</p>
              )}
              <div className="mail-actions">
                <button type="button" onClick={() => setPreview(template)}>
                  Preview
                </button>
                <button
                  type="button"
                  disabled={pending}
                  onClick={() => void apply(template, "copy")}
                >
                  {library ? "Use template" : "Duplicate"}
                </button>
                <a className="mail-action" href={"/templates/" + template.id + "/html"}>
                  Download HTML
                </a>
                {!library && (
                  <>
                    <Link
                      className="mail-action"
                      href={`/campaigns/create?template=${template.id}`}
                    >
                      Start campaign
                    </Link>
                    <Link className="mail-action" href={"/templates/" + template.id + "/edit"}>
                      Edit
                    </Link>
                    <button
                      type="button"
                      disabled={pending}
                      onClick={() => {
                        setRename(template);
                        setNewName(template.name);
                      }}
                    >
                      Rename
                    </button>
                    <button
                      type="button"
                      disabled={pending}
                      aria-pressed={Boolean(template.favourite)}
                      onClick={() => void apply(template, "favourite", !template.favourite)}
                    >
                      Favourite
                    </button>
                    <button
                      type="button"
                      disabled={pending}
                      onClick={() => {
                        if (window.confirm("Delete this template? Campaign copies will be kept."))
                          void apply(template, "delete");
                      }}
                    >
                      Delete
                    </button>
                  </>
                )}
              </div>
            </article>
          ))}
        </div>
      ) : (
        <div className="mail-panel">
          {search || category || favourites
            ? "No matching templates."
            : library
              ? "No published templates are available."
              : "Create a template or start with a premade design."}
        </div>
      )}
    </>
  );
}
