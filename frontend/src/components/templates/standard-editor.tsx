"use client";
import DOMPurify from "dompurify";
import { EditorContent, useEditor } from "@tiptap/react";
import type { JSONContent } from "@tiptap/core";
import StarterKit from "@tiptap/starter-kit";
import Image from "@tiptap/extension-image";
import { TableKit } from "@tiptap/extension-table";
import TextAlign from "@tiptap/extension-text-align";
import { TextStyleKit } from "@tiptap/extension-text-style";
import { useEffect } from "react";

export type ImageInput = { url: string; alt: string };
export function imageUrl(value: string) {
  if (/^{{\s*[A-Za-z][A-Za-z0-9_]{0,63}\s*}}$/.test(value)) return true;
  const placeholder = /{{\s*[A-Za-z][A-Za-z0-9_]{0,63}\s*}}/g;
  const url = URL.parse(value.replaceAll(placeholder, "variable"));
  const host = value.match(/^https:\/\/([^/?#]+)/i)?.[1];
  return Boolean(
    url?.protocol === "https:" &&
    host &&
    !host.includes("{") &&
    !url.username &&
    !url.password &&
    !/[\s\\]/.test(value.replaceAll(placeholder, "")),
  );
}

export function cleanPaste(html: string) {
  return DOMPurify.sanitize(html, {
    ALLOWED_TAGS: [
      "p",
      "div",
      "span",
      "h1",
      "h2",
      "h3",
      "h4",
      "h5",
      "h6",
      "ul",
      "ol",
      "li",
      "a",
      "img",
      "b",
      "strong",
      "em",
      "i",
      "s",
      "u",
      "table",
      "tbody",
      "thead",
      "tr",
      "td",
      "th",
      "br",
      "blockquote",
      "pre",
      "code",
      "hr",
    ],
    ALLOWED_ATTR: ["href", "src", "alt", "colspan", "rowspan", "style"],
    ALLOWED_URI_REGEXP: /^(?:https:\/\/|mailto:|{{\s*[A-Za-z][A-Za-z0-9_]{0,63}\s*}}$)/i,
    FORBID_ATTR: ["srcset"],
  }).replace(
    /style="([^"]*)"/g,
    (_match, value: string) =>
      'style="' +
      value
        .split(";")
        .filter(
          (property) =>
            /^\s*(?:color|background-color|text-align|font-family|font-size)\s*:\s*[\w\d ,.%'#()-]+$/i.test(
              property,
            ) && !/(?:url|expression|var)\s*\(/i.test(property),
        )
        .join(";") +
      '"',
  );
}

export type EditorHandle = {
  capture(): Promise<{ design: Record<string, unknown>; html: string }>;
  insertText(text: string): void;
  insertImage(image: ImageInput): void;
  insertSignature(html: string): void;
};

export function StandardEditor({
  value,
  change,
  ready,
}: {
  value?: Record<string, unknown> | null;
  change: () => void;
  ready: (editor: EditorHandle | null) => void;
}) {
  const editor = useEditor(
    {
      extensions: [
        StarterKit.configure({
          link: {
            openOnClick: false,
            defaultProtocol: "https",
            isAllowedUri: (value) => imageUrl(value) || /^mailto:[^\s]+$/.test(value),
          },
        }),
        TextStyleKit,
        Image,
        TableKit,
        TextAlign.configure({ types: ["heading", "paragraph"] }),
      ],
      content: (value as JSONContent) ?? undefined,
      immediatelyRender: false,
      editorProps: {
        attributes: {
          class: "mail-editor-content",
          "aria-label": "Email body",
          role: "textbox",
          "aria-multiline": "true",
        },
        transformPastedHTML: cleanPaste,
      },
      onUpdate: change,
    },
    [],
  );
  useEffect(() => {
    if (!editor) return;
    ready({
      capture: async () => ({
        // ProseMirror attributes have null prototypes, which Server Actions cannot serialize.
        design: JSON.parse(JSON.stringify(editor.getJSON())) as JSONContent,
        html: editor.getHTML(),
      }),
      insertText: (content) => {
        editor.chain().focus().insertContent({ type: "text", text: content }).run();
      },
      insertImage: (image) => {
        editor.chain().focus().setImage({ src: image.url, alt: image.alt }).run();
      },
      insertSignature: (content) => {
        editor.chain().focus().insertContent(cleanPaste(content)).run();
      },
    });
    return () => ready(null);
  }, [editor, ready]);
  if (!editor) return <p role="status">Loading editor…</p>;
  const tools = [
    ["Bold", () => editor.chain().focus().toggleBold().run(), "bold"],
    ["Italic", () => editor.chain().focus().toggleItalic().run(), "italic"],
    ["Underline", () => editor.chain().focus().toggleUnderline().run(), "underline"],
    ["Strikethrough", () => editor.chain().focus().toggleStrike().run(), "strike"],
    ["Bullets", () => editor.chain().focus().toggleBulletList().run(), "bulletList"],
    ["Numbered list", () => editor.chain().focus().toggleOrderedList().run(), "orderedList"],
    ["Undo", () => editor.chain().focus().undo().run(), ""],
    ["Redo", () => editor.chain().focus().redo().run(), ""],
    [
      "Insert table",
      () => editor.chain().focus().insertTable({ rows: 2, cols: 2, withHeaderRow: true }).run(),
      "",
    ],
    ["Add table row", () => editor.chain().focus().addRowAfter().run(), ""],
    ["Add table column", () => editor.chain().focus().addColumnAfter().run(), ""],
    ["Remove table", () => editor.chain().focus().deleteTable().run(), ""],
  ] as const;
  return (
    <div className="mail-panel">
      <div className="mail-actions" aria-label="Formatting">
        <select
          aria-label="Block style"
          defaultValue="paragraph"
          onChange={(event) => {
            const value = event.target.value;
            if (value === "paragraph") editor.chain().focus().setParagraph().run();
            else
              editor
                .chain()
                .focus()
                .setHeading({ level: Number(value) as 1 | 2 | 3 })
                .run();
          }}
        >
          <option value="paragraph">Paragraph</option>
          <option value="1">Heading 1</option>
          <option value="2">Heading 2</option>
          <option value="3">Heading 3</option>
        </select>
        <select
          aria-label="Email font"
          defaultValue="default"
          onChange={(e) => editor.chain().focus().setFontFamily(e.target.value).run()}
        >
          <option value="default" disabled>
            Font
          </option>
          <option>Arial</option>
          <option>Georgia</option>
          <option>Tahoma</option>
          <option>Verdana</option>
          <option>Courier New</option>
        </select>
        <select
          aria-label="Font size"
          defaultValue="default"
          onChange={(e) => editor.chain().focus().setFontSize(e.target.value).run()}
        >
          <option value="default" disabled>
            Size
          </option>
          {[12, 14, 16, 18, 20, 24, 28, 32].map((s) => (
            <option key={s} value={s + "px"}>
              {s}px
            </option>
          ))}
        </select>
        <select
          aria-label="Alignment"
          defaultValue="left"
          onChange={(e) => editor.chain().focus().setTextAlign(e.target.value).run()}
        >
          <option value="left">Align left</option>
          <option value="center">Centre</option>
          <option value="right">Align right</option>
        </select>
        {tools.map(([label, run, mark]) => (
          <button
            type="button"
            key={label}
            aria-pressed={mark ? editor.isActive(mark) : undefined}
            onClick={run}
          >
            {label}
          </button>
        ))}
        <button
          type="button"
          onClick={() => {
            const value = window.prompt(
              "HTTPS link or variable",
              editor.getAttributes("link").href ?? "",
            );
            if (value === null) return;
            if (!value) editor.chain().focus().unsetLink().run();
            else if (imageUrl(value) || /^mailto:[^\s]+$/.test(value))
              editor.chain().focus().extendMarkRange("link").setLink({ href: value }).run();
          }}
        >
          Link
        </button>
        <label>
          Text colour
          <input
            type="color"
            onChange={(e) => editor.chain().focus().setColor(e.target.value).run()}
          />
        </label>
        <label>
          Background
          <input
            type="color"
            defaultValue="#ffffaa"
            onChange={(e) => editor.chain().focus().setBackgroundColor(e.target.value).run()}
          />
        </label>
      </div>
      <EditorContent editor={editor} />
    </div>
  );
}
