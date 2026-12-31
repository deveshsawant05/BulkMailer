"use client";

import { authorizeFileTransfer } from "@/app/actions/file-transfer";
import Link from "next/link";
import { TemplateNavigation } from "./template-navigation";
import { useCallback, useEffect, useRef, useState } from "react";
import type { Template } from "@/lib/backend/client";
import {
  changeSignature,
  previewTemplate,
  uploadTemplateImage,
  writeTemplate,
} from "@/app/actions/template-workspace";
import { EmailPreview } from "./email-preview";
import { cleanPaste, imageUrl, StandardEditor, type EditorHandle } from "./standard-editor";
import { VisualEditor } from "./visual-editor";

type Signature = { id: string; name: string; body_html: string };
type Variables = { key: string; fallback: string | null; required?: boolean }[];
const blankSignature = { name: "", body_html: "" };
const validVariable = /^[A-Za-z][A-Za-z0-9_]{0,63}$/;
const escape = (text: string) =>
  text
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;");
const foundVariables = (value: string) =>
  Array.from(value.matchAll(/{{\s*([A-Za-z][A-Za-z0-9_]{0,63})\s*}}/g), (match) => match[1]!);

export function TemplateEditor({
  initial,
  kind,
  groups,
  initialSignatures,
}: {
  initial?: Template;
  kind: "standard" | "visual";
  groups: { slug: string; label: string }[];
  initialSignatures: Signature[];
}) {
  const [metadata, setMetadata] = useState({
    name: initial?.name ?? "",
    description: initial?.description ?? "",
    subject_template: initial?.subject_template ?? "",
    category_slug: initial?.category_slug ?? "",
  });
  const [definitions, setDefinitions] = useState<Variables>(initial?.variables ?? []);
  const [variable, setVariable] = useState("");
  const [selected, setSelected] = useState("");
  const [found, setFound] = useState<string[]>([]);
  const [signatures, setSignatures] = useState(initialSignatures);
  const [signatureDraft, setSignatureDraft] = useState<
    Pick<Signature, "name" | "body_html"> & { id?: string }
  >(blankSignature);
  const [showSignatures, setShowSignatures] = useState(false);
  const [image, setImage] = useState({ url: "", alt: "" });
  const [imageFile, setImageFile] = useState<File>();
  const [imageIndex, setImageIndex] = useState<string>("");
  const [visualImages, setVisualImages] = useState<{ url: string; alt: string }[]>([]);
  const [assetBusy, setAssetBusy] = useState(false);
  const [preview, setPreview] = useState<{ html: string; subject: string }>();
  const [status, setStatus] = useState(initial ? "Saved" : "Unsaved changes");
  const [error, setError] = useState("");
  const [id, setId] = useState(initial?.id);
  const [loaded, setLoaded] = useState(false);
  const [changeNumber, setChangeNumber] = useState(0);
  const latest = useRef({ metadata, definitions });
  useEffect(() => {
    latest.current = { metadata, definitions };
  }, [metadata, definitions]);
  const [retrySignal, setRetrySignal] = useState(0);
  const attempted = useRef(-1);
  const editor = useRef<
    | (EditorHandle & { editImage?: (index: number, image: { url: string; alt: string }) => void })
    | null
  >(null);
  const row = useRef({ id: initial?.id, revision: initial?.revision ?? 0 });
  const dirty = useRef(0);
  const saved = useRef(0);
  const busy = useRef(false);
  const queued = useRef(false);
  const subjectInput = useRef<HTMLInputElement>(null);
  const change = useCallback(() => {
    dirty.current += 1;
    setChangeNumber(dirty.current);
    setStatus("Unsaved changes");
  }, []);
  const ready = useCallback((handle: typeof editor.current) => {
    editor.current = handle;
    setLoaded(Boolean(handle));
  }, []);

  const save = useCallback(
    async (explicit: boolean) => {
      if (
        !editor.current ||
        (!explicit && (dirty.current === saved.current || dirty.current === attempted.current))
      )
        return;
      const snapshot = latest.current;
      if (!snapshot.metadata.name.trim() || !snapshot.metadata.subject_template.trim()) {
        if (explicit) {
          setError("Enter a template name and subject.");
          setStatus("Save failed");
        }
        return;
      }
      if (busy.current) {
        if (explicit) queued.current = true;
        return;
      }
      busy.current = true;
      const generation = dirty.current;
      attempted.current = generation;
      setStatus("Saving");
      setError("");
      try {
        const { design, html } = await editor.current.capture();
        if (!html.trim()) throw new Error("Add email content before saving.");
        const result = await writeTemplate(row.current.id, {
          ...snapshot.metadata,
          category_slug: snapshot.metadata.category_slug || null,
          editor_kind: kind,
          editor_content: design,
          body_template: html,
          variables: snapshot.definitions,
          revision: row.current.revision,
        });
        if (!result.data) throw new Error(result.error ?? "Save failed.");
        row.current = { id: result.data.id, revision: result.data.revision ?? 0 };
        setId(result.data.id);
        setFound(result.data.variables?.map((variable) => variable.key) ?? []);
        if (!initial)
          window.history.replaceState(null, "", "/templates/" + result.data.id + "/edit");
        saved.current = generation;
        setStatus(dirty.current === generation ? "Saved" : "Unsaved changes");
      } catch (error) {
        setStatus("Save failed");
        setError(
          error instanceof Error
            ? error.message
            : "Save failed. Your changes are still in the editor.",
        );
      } finally {
        busy.current = false;
        if (queued.current || dirty.current !== generation) {
          setRetrySignal((signal) => signal + 1);
        }
      }
    },
    [initial, kind],
  );

  useEffect(() => {
    if (!loaded || !changeNumber) return;
    const timer = window.setTimeout(
      () => {
        const explicit = queued.current;
        queued.current = false;
        void save(explicit);
      },
      queued.current ? 0 : 1400,
    );
    return () => clearTimeout(timer);
  }, [loaded, changeNumber, retrySignal, save]);
  useEffect(() => {
    const protect = (event: BeforeUnloadEvent) => {
      if (dirty.current !== saved.current || busy.current) {
        event.preventDefault();
        event.returnValue = "";
      }
    };
    const link = (event: MouseEvent) => {
      if (dirty.current === saved.current && !busy.current) return;
      if (!(event.target instanceof Element)) return;
      const target = event.target.closest("a[href]");
      if (target && !window.confirm("Leave this editor with unsaved changes?")) {
        event.preventDefault();
        event.stopPropagation();
      }
    };
    window.addEventListener("beforeunload", protect);
    document.addEventListener("click", link, true);
    return () => {
      window.removeEventListener("beforeunload", protect);
      document.removeEventListener("click", link, true);
    };
  }, []);

  function update(field: keyof typeof metadata, value: string) {
    setMetadata((current) => ({ ...current, [field]: value }));
    change();
  }
  const keys = [
    ...new Set([
      ...definitions.map((item) => item.key),
      ...found,
      ...foundVariables(metadata.subject_template),
    ]),
  ];
  function addVariable() {
    if (!validVariable.test(variable)) {
      setError("Use a letter followed by letters, numbers or underscores.");
      return;
    }
    if (!definitions.some((entry) => entry.key === variable))
      setDefinitions([...definitions, { key: variable, fallback: null }]);
    setSelected(variable);
    setVariable("");
    setError("");
    change();
  }
  function insertSubject() {
    const target = subjectInput.current;
    if (!target || !selected) return;
    const start = target.selectionStart ?? metadata.subject_template.length;
    const end = target.selectionEnd ?? start;
    update(
      "subject_template",
      metadata.subject_template.slice(0, start) +
        "{{" +
        selected +
        "}}" +
        metadata.subject_template.slice(end),
    );
    target.focus();
  }

  async function imageAction() {
    if (!editor.current && !showSignatures) return;
    setAssetBusy(true);
    setError("");
    try {
      let url = image.url.trim();
      if (imageFile) {
        if (!imageFile.size || imageFile.size > 5 * 1024 * 1024)
          throw new Error("Choose a PNG or JPEG up to 5 MiB.");
        const ticket = await authorizeFileTransfer({ kind: "image", size: imageFile.size });
        if (ticket && "error" in ticket) throw new Error(ticket.error);
        if (ticket) {
          const response = await fetch(ticket.url, {
            method: "POST",
            headers: {
              "Content-Type": "application/octet-stream",
              "X-File-Transfer": ticket.grant,
            },
            credentials: "omit",
            redirect: "error",
            signal: AbortSignal.timeout(60000),
            body: imageFile,
          });
          if (!response.ok) {
            if (response.status === 422)
              throw new Error("You have reached your 50 MiB image allowance.");
            throw new Error("Image upload failed. Check the file and try again.");
          }
          const result: unknown = await response.json();
          if (
            !result ||
            typeof result !== "object" ||
            !("data" in result) ||
            !result.data ||
            typeof result.data !== "object" ||
            !("url" in result.data) ||
            typeof result.data.url !== "string"
          )
            throw new Error("Image upload failed.");
          url = result.data.url;
        } else {
          const form = new FormData();
          form.set("image", imageFile);
          const result = await uploadTemplateImage(form);
          if ("error" in result) throw new Error(result.error);
          url = result.url;
        }
      }
      if (!imageUrl(url)) throw new Error("Enter an HTTPS image URL or a supported variable.");
      const output = { url, alt: image.alt.trim() };
      if (showSignatures) {
        setSignatureDraft((current) => ({
          ...current,
          body_html:
            current.body_html + '<img src="' + escape(url) + '" alt="' + escape(output.alt) + '">',
        }));
      } else if (imageIndex && editor.current?.editImage)
        editor.current.editImage(Number(imageIndex), output);
      else editor.current?.insertImage(output);
      setImage({ url: "", alt: "" });
      setImageFile(undefined);
      setImageIndex("");
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "Image could not be added.");
    } finally {
      setAssetBusy(false);
    }
  }
  async function refreshVisualImages() {
    try {
      const data = await editor.current?.capture();
      if (!data) return;
      const fragment = document.createElement("template");
      fragment.innerHTML = cleanPaste(data.html);
      const nodes = fragment.content.querySelectorAll("img");
      setVisualImages(
        Array.from(nodes, (image) => ({
          url: image.getAttribute("src") ?? "",
          alt: image.getAttribute("alt") ?? "",
        })),
      );
    } catch {
      setError("Could not load images from the visual editor.");
    }
  }
  async function showPreview() {
    try {
      const exported = await editor.current?.capture();
      if (!exported) return;
      setFound(foundVariables(exported.html));
      const result = await previewTemplate({
        editor_kind: kind,
        editor_content: exported.design,
        body_template: exported.html,
        subject_template: metadata.subject_template,
        variables: definitions,
      });
      if (!result.preview) throw new Error(result.error ?? "Preview unavailable.");
      setPreview(result.preview);
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "The preview could not be generated.");
    }
  }

  async function signatureAction(remove = false) {
    if (remove && !window.confirm("Delete this reusable signature? Inserted copies will be kept."))
      return;
    const result = await changeSignature(
      signatureDraft.id,
      remove
        ? null
        : {
            name: signatureDraft.name,
            body_html: cleanPaste(signatureDraft.body_html),
          },
    );
    if (result.error) {
      setError(result.error);
      return;
    }
    if (result.signatures) setSignatures(result.signatures);
    setSignatureDraft(blankSignature);
    setShowSignatures(false);
  }

  if (initial && kind === "visual" && !initial.editor_content)
    return (
      <>
        <Link className="mail-action w-fit" href="/templates">
          Back to templates
        </Link>
        <h1>{initial.name}</h1>
        <p role="status">
          The original editable design is unavailable. The saved email can still be previewed and
          downloaded.
        </p>
        <a className="mail-action w-fit" href={"/templates/" + initial.id + "/html"}>
          Download HTML
        </a>
        <EmailPreview html={initial.body_template} subject={initial.subject_template} />
      </>
    );

  return (
    <>
      <header className="mail-actions justify-between">
        <div className="mail-actions">
          <TemplateNavigation />
          <Link className="mail-action" href="/templates">
            Back to templates
          </Link>
          <h1>{kind === "standard" ? "Standard editor" : "Visual editor"}</h1>
        </div>
        <div className="mail-actions">
          <span role="status" className="text-sm">
            {status}
          </span>
          <button type="button" disabled={!loaded} onClick={() => void showPreview()}>
            Preview
          </button>
          {id && (
            <a className="mail-action" href={"/templates/" + id + "/html"}>
              Download HTML
            </a>
          )}
          <button
            type="button"
            className="mail-primary"
            disabled={!loaded}
            onClick={() => void save(true)}
          >
            Save now
          </button>
        </div>
      </header>
      {error && <p role="alert">{error}</p>}
      {preview && (
        <>
          <button type="button" className="w-fit" onClick={() => setPreview(undefined)}>
            Close preview
          </button>
          <EmailPreview html={preview.html} subject={preview.subject} />
        </>
      )}
      <section className="mail-panel sm:grid-cols-2" aria-label="Template details">
        <label>
          Name
          <input
            required
            maxLength={160}
            value={metadata.name}
            onChange={(e) => update("name", e.target.value)}
          />
        </label>
        <label>
          Category
          <select
            value={metadata.category_slug}
            onChange={(e) => update("category_slug", e.target.value)}
          >
            <option value="">Uncategorized</option>
            {groups.map((group) => (
              <option key={group.slug} value={group.slug}>
                {group.label}
              </option>
            ))}
          </select>
        </label>
        <label>
          Subject
          <input
            ref={subjectInput}
            required
            maxLength={998}
            value={metadata.subject_template}
            onChange={(e) => update("subject_template", e.target.value)}
          />
        </label>
        <label>
          Description
          <input
            maxLength={1000}
            value={metadata.description}
            onChange={(e) => update("description", e.target.value)}
          />
        </label>
      </section>
      <div className="mail-editor-grid">
        <div className="min-w-0">
          {kind === "standard" ? (
            <StandardEditor value={initial?.editor_content} ready={ready} change={change} />
          ) : (
            <VisualEditor
              value={initial?.editor_content}
              variables={keys}
              ready={ready}
              change={change}
            />
          )}
        </div>
        <div className="grid content-start gap-3 min-w-0">
          <section className="mail-panel">
            <h2>Variables</h2>
            <label>
              Variable name
              <input
                value={variable}
                onChange={(e) => setVariable(e.target.value)}
                placeholder="first_name"
              />
            </label>
            <button type="button" onClick={addVariable}>
              Add variable
            </button>
            <label>
              Choose variable
              <select value={selected} onChange={(e) => setSelected(e.target.value)}>
                <option value="">Select a variable</option>
                {keys.map((key) => (
                  <option key={key}>{key}</option>
                ))}
              </select>
            </label>
            {selected && (
              <label>
                Fallback value
                <input
                  value={definitions.find((entry) => entry.key === selected)?.fallback ?? ""}
                  onChange={(e) => {
                    setDefinitions([
                      ...definitions.filter((entry) => entry.key !== selected),
                      {
                        key: selected,
                        fallback: e.target.value || null,
                        required: definitions.find((entry) => entry.key === selected)?.required,
                      },
                    ]);
                    change();
                  }}
                />
              </label>
            )}
            {selected && (
              <label className="flex items-center gap-2">
                <input
                  type="checkbox"
                  checked={definitions.find((entry) => entry.key === selected)?.required ?? true}
                  onChange={(event) => {
                    const entry = definitions.find((item) => item.key === selected);
                    setDefinitions([
                      ...definitions.filter((item) => item.key !== selected),
                      {
                        key: selected,
                        fallback: entry?.fallback ?? null,
                        required: event.target.checked,
                      },
                    ]);
                    change();
                  }}
                />
                Required recipient value
              </label>
            )}
            <div className="mail-actions">
              <button type="button" disabled={!selected} onClick={insertSubject}>
                Insert in subject
              </button>
              <button
                type="button"
                disabled={!selected || !loaded}
                onClick={() => editor.current?.insertText("{{" + selected + "}}")}
              >
                Insert in body
              </button>
            </div>
          </section>
          <section className="mail-panel">
            <h2>Images</h2>
            <p className="text-xs text-muted-foreground">
              PNG or JPEG, up to 5 MiB. Anyone with the delivery URL can view uploaded email images.
            </p>
            {kind === "visual" && (
              <>
                <button type="button" disabled={!loaded} onClick={() => void refreshVisualImages()}>
                  Find images in design
                </button>
                {visualImages.length > 0 && (
                  <label>
                    Change image
                    <select
                      value={imageIndex}
                      onChange={(e) => {
                        setImageIndex(e.target.value);
                        setImage(visualImages[Number(e.target.value)] ?? { url: "", alt: "" });
                      }}
                    >
                      <option value="">Add new image</option>
                      {visualImages.map((item, index) => (
                        <option key={index} value={index}>
                          {item.alt || "Image " + (index + 1)}
                        </option>
                      ))}
                    </select>
                  </label>
                )}
              </>
            )}
            <label>
              Image file
              <input
                key={String(imageFile === undefined)}
                type="file"
                accept="image/jpeg,image/png"
                onChange={(e) => setImageFile(e.target.files?.[0])}
              />
            </label>
            <label>
              HTTPS image URL
              <input
                value={image.url}
                onChange={(e) => setImage({ ...image, url: e.target.value })}
              />
            </label>
            <label>
              Alternative text
              <input
                value={image.alt}
                onChange={(e) => setImage({ ...image, alt: e.target.value })}
              />
            </label>
            <button
              type="button"
              disabled={assetBusy || (!loaded && !showSignatures) || (!image.url && !imageFile)}
              onClick={() => void imageAction()}
            >
              {assetBusy
                ? "Uploading…"
                : showSignatures
                  ? "Add image to signature"
                  : imageIndex
                    ? "Update image"
                    : "Insert image"}
            </button>
          </section>
          <section className="mail-panel">
            <h2>Signatures</h2>
            {signatures.map((signature) => (
              <div className="mail-actions" key={signature.id}>
                <span className="text-xs">{signature.name}</span>
                <button
                  type="button"
                  disabled={!loaded}
                  onClick={() => editor.current?.insertSignature(signature.body_html)}
                >
                  Insert
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setSignatureDraft(signature);
                    setShowSignatures(true);
                  }}
                >
                  Edit
                </button>
              </div>
            ))}
            {!showSignatures && (
              <button
                type="button"
                onClick={() => {
                  setSignatureDraft(blankSignature);
                  setShowSignatures(true);
                }}
              >
                New signature
              </button>
            )}
            {showSignatures && (
              <>
                <label>
                  Signature name
                  <input
                    value={signatureDraft.name}
                    onChange={(e) => setSignatureDraft({ ...signatureDraft, name: e.target.value })}
                  />
                </label>
                <label>
                  Signature text
                  <textarea
                    value={signatureDraft.body_html
                      .replace(/<img\b[^>]*>/gi, "")
                      .replace(/<br\s*\/?\s*>/gi, "\n")
                      .replace(/<[^>]+>/g, "")}
                    onChange={(e) =>
                      setSignatureDraft({
                        ...signatureDraft,
                        body_html:
                          escape(e.target.value).replaceAll("\n", "<br>") +
                          (signatureDraft.body_html.match(/<img\b[^>]*>/gi)?.join("") ?? ""),
                      })
                    }
                  />
                </label>
                <div className="mail-actions">
                  <button
                    type="button"
                    disabled={!signatureDraft.name || !signatureDraft.body_html}
                    onClick={() => void signatureAction()}
                  >
                    Save signature
                  </button>
                  {signatureDraft.id && (
                    <button type="button" onClick={() => void signatureAction(true)}>
                      Delete signature
                    </button>
                  )}
                  <button type="button" onClick={() => setShowSignatures(false)}>
                    Cancel
                  </button>
                </div>
              </>
            )}
          </section>
        </div>
      </div>
    </>
  );
}
