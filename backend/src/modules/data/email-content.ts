import { parse, type Declaration } from "postcss";
import sanitizeHtml from "sanitize-html";
import { z } from "zod";
import { ApiError } from "../../middleware/errors.ts";

const key = /^[A-Za-z][A-Za-z0-9_]{0,63}$/;
const tokens = /{{\s*([A-Za-z][A-Za-z0-9_]{0,63})\s*}}/g;
export const subject = z
  .string()
  .trim()
  .min(1)
  .max(998)
  .regex(/^[^\p{Cc}\p{Cf}]+$/u);
export const definitions = z
  .array(
    z.strictObject({
      key: z.string().regex(key),
      required: z.boolean().optional(),
      fallback: z
        .string()
        .max(500)
        .regex(/^[^\p{Cc}\p{Cf}]*$/u)
        .nullable(),
    }),
  )
  .max(100);

export function escapeHtml(value: string) {
  return value
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;")
    .replaceAll("'", "&#39;");
}

export function emailUrl(value: string, image: boolean) {
  if (/[\s\p{Cc}\p{Cf}\\]/u.test(value.replaceAll(tokens, "bulkmailer_value"))) return false;
  if (/^{{\s*[A-Za-z][A-Za-z0-9_]{0,63}\s*}}$/.test(value)) return true;
  const firstSlash = value.indexOf("/", 8);
  const host = value.slice(0, firstSlash === -1 ? undefined : firstSlash).split(/[?#]/)[0];
  if (host?.includes("{{")) return false;
  const parsed = URL.parse(value.replaceAll(tokens, "bulkmailer_value"));
  return Boolean(
    parsed &&
    !parsed.username &&
    !parsed.password &&
    (parsed.protocol === "https:" || (!image && parsed.protocol === "mailto:")),
  );
}

const styleKeys = [
  "color",
  "background-color",
  "font-family",
  "font-size",
  "line-height",
  "font-weight",
  "font-style",
  "text-decoration",
  "text-align",
  "vertical-align",
  "letter-spacing",
  "white-space",
  "width",
  "height",
  "max-width",
  "min-width",
  "max-height",
  "display",
  "padding",
  "padding-top",
  "padding-right",
  "padding-bottom",
  "padding-left",
  "margin",
  "margin-top",
  "margin-bottom",
  "margin-left",
  "margin-right",
  "border",
  "border-top",
  "border-bottom",
  "border-left",
  "border-right",
  "border-color",
  "border-width",
  "border-style",
  "border-radius",
  "border-collapse",
  "table-layout",
  "overflow",
  "word-break",
];

const styleValue = /^(?!.*(?:url|expression|import|javascript|var)\s*\()[\p{L}\d\s#.,%()'"-]+$/iu;
const responsiveSelectors =
  /^(?:\.u-(?:row|col)(?:-[a-z0-9-]+)?)(?:(?:\s+|\s*>\s*)(?:div|\.u-(?:row|col)(?:-[a-z0-9-]+)?))*$/i;

function responsiveCss(html: string) {
  const rules: string[] = [];
  for (const match of html.matchAll(/<style\b[^>]*>([\s\S]*?)<\/style\s*>/gi)) {
    const css = match[1]!;
    if (css.length > 24000 || /[<>]/.test(css)) continue;
    try {
      parse(css).walkAtRules("media", (media) => {
        if (
          media.parent?.type !== "root" ||
          !/^(?:only\s+)?screen\s+and\s+\((?:min|max)-width:\s*\d{2,4}px\)$/i.test(media.params)
        )
          return;
        const text: string[] = [];
        for (const rule of media.nodes ?? []) {
          if (
            rule.type !== "rule" ||
            !rule.selectors.every((selector) => responsiveSelectors.test(selector))
          )
            continue;
          const declarations = rule.nodes.filter(
            (declaration): declaration is Declaration =>
              declaration.type === "decl" &&
              styleKeys.includes(declaration.prop) &&
              styleValue.test(declaration.value),
          );
          if (declarations.length)
            text.push(
              rule.selectors.join(",") +
                "{" +
                declarations
                  .map(
                    (declaration) =>
                      declaration.prop +
                      ":" +
                      declaration.value +
                      (declaration.important ? "!important" : ""),
                  )
                  .join(";") +
                "}",
            );
        }
        if (text.length) rules.push("@media " + media.params + "{" + text.join("") + "}");
      });
    } catch {
      continue;
    }
  }
  return rules.length ? "<style>" + rules.join("") + "</style>" : "";
}

export function safeEmail(html: string) {
  return (
    responsiveCss(html) +
    sanitizeHtml(html, {
      allowedTags: [...sanitizeHtml.defaults.allowedTags, "img", "u", "s", "center", "font"],
      allowedAttributes: {
        "*": ["style", "align", "valign", "width", "height", "dir", "bgcolor", "role"],
        a: ["href", "title"],
        img: ["src", "alt", "title"],
        td: ["rowspan", "colspan"],
        th: ["rowspan", "colspan"],
        table: ["cellpadding", "cellspacing", "border"],
        font: ["color", "face", "size"],
      },
      allowedClasses: { div: ["u-row", "u-row-container", "u-col", "u-col-*"] },
      allowedSchemes: ["https", "mailto"],
      allowProtocolRelative: false,
      allowedStyles: { "*": Object.fromEntries(styleKeys.map((name) => [name, [styleValue]])) },
      transformTags: {
        a: (tagName, attribs) => {
          if (attribs.href && !emailUrl(attribs.href, false)) delete attribs.href;
          return { tagName, attribs };
        },
        img: (tagName, attribs) => {
          if (!attribs.src || !emailUrl(attribs.src, true)) delete attribs.src;
          return { tagName, attribs };
        },
      },
      nonTextTags: [
        "script",
        "style",
        "textarea",
        "option",
        "noscript",
        "iframe",
        "object",
        "svg",
        "math",
        "form",
      ],
      nestingLimit: 48,
    })
  );
}

export function variableKeys(subjectLine: string, html: string) {
  return [
    ...new Set(Array.from((subjectLine + "\n" + html).matchAll(tokens), (match) => match[1]!)),
  ];
}

export function renderExamples(
  html: string,
  subjectLine: string,
  values: Record<string, string>,
  invalidUrl?: () => void,
) {
  const replaceText = (text: string) =>
    text.replaceAll(tokens, (token, name: string) =>
      Object.hasOwn(values, name) ? escapeHtml(values[name]!) : token,
    );
  const replaceUrl = (value: string, image: boolean) => {
    const whole = /^{{\s*([A-Za-z][A-Za-z0-9_]{0,63})\s*}}$/.exec(value);
    const result =
      whole && Object.hasOwn(values, whole[1]!)
        ? values[whole[1]!]!
        : value.replaceAll(tokens, (token, name: string) =>
            Object.hasOwn(values, name) ? encodeURIComponent(values[name]!) : token,
          );
    if (emailUrl(result, image)) return result;
    if (
      result &&
      Array.from(value.matchAll(tokens)).some((match) => Object.hasOwn(values, match[1]!))
    )
      invalidUrl?.();
    return "";
  };
  const resolved =
    responsiveCss(html) +
    sanitizeHtml(safeEmail(html), {
      allowedTags: [...sanitizeHtml.defaults.allowedTags, "img", "u", "s", "center", "font"],
      allowedAttributes: false,
      textFilter: replaceText,
      transformTags: {
        a: (tagName, attribs) => ({
          tagName,
          attribs: { ...attribs, href: replaceUrl(attribs.href ?? "", false) },
        }),
        img: (tagName, attribs) => ({
          tagName,
          attribs: { ...attribs, src: replaceUrl(attribs.src ?? "", true) },
        }),
      },
    });
  const renderedSubject = subjectLine.replaceAll(tokens, (token, name: string) =>
    Object.hasOwn(values, name) ? values[name]! : token,
  );
  if (/[\p{Cc}\p{Cf}]/u.test(renderedSubject) || !subject.safeParse(renderedSubject).success)
    throw new ApiError("VALIDATION_ERROR");
  return { html: safeEmail(resolved), subject: renderedSubject };
}

export function object(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === "object" && !Array.isArray(value);
}

const nodeTags: Record<string, string> = {
  paragraph: "p",
  heading: "h2",
  bulletList: "ul",
  orderedList: "ol",
  listItem: "li",
  blockquote: "blockquote",
  codeBlock: "pre",
  hardBreak: "br",
  horizontalRule: "hr",
  table: "table",
  tableRow: "tr",
  tableCell: "td",
  tableHeader: "th",
  image: "img",
};
const markTags: Record<string, string> = {
  bold: "strong",
  italic: "em",
  strike: "s",
  underline: "u",
  code: "code",
  link: "a",
  textStyle: "span",
};
const childrenByType: Record<string, string[]> = {
  doc: [
    "paragraph",
    "heading",
    "blockquote",
    "codeBlock",
    "bulletList",
    "orderedList",
    "horizontalRule",
    "image",
    "table",
  ],
  paragraph: ["text", "hardBreak"],
  heading: ["text", "hardBreak"],
  codeBlock: ["text"],
  bulletList: ["listItem"],
  orderedList: ["listItem"],
  listItem: ["paragraph", "bulletList", "orderedList", "blockquote", "image"],
  blockquote: ["paragraph", "heading", "bulletList", "orderedList", "blockquote", "image"],
  table: ["tableRow"],
  tableRow: ["tableCell", "tableHeader"],
  tableCell: ["paragraph", "heading", "bulletList", "orderedList", "image", "blockquote"],
  tableHeader: ["paragraph", "heading", "bulletList", "orderedList", "image", "blockquote"],
};
const invalid = () => {
  throw new ApiError("VALIDATION_ERROR");
};
const quote = (value: unknown) => (typeof value === "string" ? escapeHtml(value) : "");

const standardStyleAttributes = new Set([
  "textAlign",
  "align",
  "fontFamily",
  "fontSize",
  "color",
  "backgroundColor",
  "lineHeight",
]);

// Tiptap reads stored attributes directly when it mounts the editable document.
export function standardDesign(document: Record<string, unknown>) {
  let count = 0;
  function clean(value: unknown, depth: number): unknown {
    if (depth > 75 || ++count > 70000) return invalid();
    if (Array.isArray(value)) return value.map((item) => clean(item, depth + 1));
    if (!object(value)) return value;
    return Object.fromEntries(
      Object.entries(value).map(([key, item]) => {
        if (standardStyleAttributes.has(key)) {
          return [key, typeof item === "string" && styleValue.test(item) ? item : null];
        }
        if (key === "colwidth") {
          return [
            key,
            Array.isArray(item) &&
            item.every((width) => typeof width === "number" && Number.isFinite(width))
              ? item
              : null,
          ];
        }
        if (key === "src" || key === "href") {
          return [key, typeof item === "string" && emailUrl(item, key === "src") ? item : null];
        }
        return [key, clean(item, depth + 1)];
      }),
    );
  }
  return clean(document, 0) as Record<string, unknown>;
}

export function standardHtml(document: Record<string, unknown>) {
  let count = 0;
  function render(node: unknown, parent: string, depth: number): string {
    if (!object(node) || depth > 32 || ++count > 10000) return invalid();
    const type = node.type;
    if (
      typeof type !== "string" ||
      !(parent ? childrenByType[parent]?.includes(type) : type === "doc")
    )
      return invalid();
    const attrs = object(node.attrs) ? node.attrs : {};
    if (type === "text") {
      if (typeof node.text !== "string" || !node.text) return invalid();
      let output = escapeHtml(node.text);
      for (const mark of Array.isArray(node.marks) ? node.marks : []) {
        if (!object(mark) || typeof mark.type !== "string" || !Object.hasOwn(markTags, mark.type))
          return invalid();
        const tag = markTags[mark.type];
        const properties = object(mark.attrs) ? mark.attrs : {};
        const style = ["fontFamily", "fontSize", "color", "backgroundColor"]
          .map(
            (name) =>
              name.replace(/[A-Z]/g, (letter) => "-" + letter.toLowerCase()) +
              ":" +
              quote(properties[name]),
          )
          .join(";");
        const attribute =
          tag === "a"
            ? ' href="' + quote(properties.href) + '"'
            : tag === "span"
              ? ' style="' + style + '"'
              : "";
        if (tag === "a" && !emailUrl(String(properties.href ?? ""), false)) return invalid();
        output = "<" + tag + attribute + ">" + output + "</" + tag + ">";
      }
      return output;
    }
    const content = node.content ?? [];
    if (!Array.isArray(content)) return invalid();
    const inner = content.map((child) => render(child, type, depth + 1)).join("");
    if (type === "doc") return inner;
    if (type === "image") {
      if (typeof attrs.src !== "string" || !emailUrl(attrs.src, true)) return invalid();
      return (
        '<img src="' +
        quote(attrs.src) +
        '" alt="' +
        quote(attrs.alt) +
        '" style="max-width:100%" />'
      );
    }
    const tag =
      type === "heading" && [1, 2, 3, 4, 5, 6].includes(Number(attrs.level))
        ? "h" + Number(attrs.level)
        : nodeTags[type];
    if (tag === "br" || tag === "hr") return "<" + tag + " />";
    const style = ["p", "h1", "h2", "h3", "h4", "h5", "h6"].includes(tag!)
      ? ' style="text-align:' + quote(attrs.textAlign) + '"'
      : type === "table"
        ? ' style="border-collapse:collapse;width:100%"'
        : ["td", "th"].includes(tag!)
          ? ' style="border:1px solid #a1a1aa;padding:6px" colspan="' +
            (Number(attrs.colspan) || 1) +
            '" rowspan="' +
            (Number(attrs.rowspan) || 1) +
            '"'
          : "";
    return "<" + tag + style + ">" + inner + "</" + tag + ">";
  }
  return safeEmail(render(document, "", 0));
}

export function visualDesign(document: Record<string, unknown>) {
  if (!object(document.body) || !Array.isArray(document.body.rows)) return invalid();
  const blocks = new Set([
    "text",
    "heading",
    "image",
    "button",
    "divider",
    "html",
    "spacer",
    "menu",
    "social",
  ]);
  let count = 0;
  function clean(value: unknown, depth: number, field = ""): unknown {
    if (depth > 40 || ++count > 25000) return invalid();
    if (Array.isArray(value)) return value.map((item) => clean(item, depth + 1, field));
    if (object(value)) {
      if (
        field === "contents" &&
        (typeof value.type !== "string" || !blocks.has(value.type) || !object(value.values))
      )
        return invalid();
      return Object.fromEntries(
        Object.entries(value)
          .filter(([name]) => !/^(?:__proto__|prototype|constructor|on[a-z]+)$/i.test(name))
          .map(([name, item]) => [name, clean(item, depth + 1, name)]),
      );
    }
    if (typeof value !== "string") return value;
    if (["text", "html", "heading"].includes(field) && value.includes("<")) return safeEmail(value);
    if (
      ["url", "href", "src", "link"].includes(field) &&
      !emailUrl(value, field === "src" || field === "url")
    )
      return "";
    if (/[<>]|(?:javascript|data|vbscript):/i.test(value)) return escapeHtml(value);
    return value;
  }
  return clean(document, 0) as Record<string, unknown>;
}

export function legacyDesign(html: string) {
  const marker = /<!--\s*bulkmailer-unlayer-design:([\s\S]*?)-->/.exec(html);
  if (!marker) return null;
  try {
    const value: unknown = JSON.parse(decodeURIComponent(marker[1]!.trim()));
    return object(value) ? visualDesign(value) : null;
  } catch {
    return null;
  }
}
