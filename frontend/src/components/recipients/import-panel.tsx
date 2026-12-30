"use client";

import { useState, useSyncExternalStore } from "react";
import { parseRecipients } from "@/app/actions/recipients";
import { type Delimited, type RecipientRow, validKey } from "@/lib/recipients/model";

const campaignKeys = ["cc", "bcc", "attachment_file_names"];
const maxBytes = 512 * 1024;
const emailHeader = /^(email|e-mail|email address)$/i;
const subscribe = () => () => {};
const clientReady = () => true;
const serverReady = () => false;

function suggestedKey(header: string, index: number) {
  const key = header
    .trim()
    .replaceAll(/[^A-Za-z0-9_]+/g, "_")
    .slice(0, 64);
  return validKey(key) ? key : "column_" + (index + 1);
}

export function ImportPanel({
  add,
  campaign = false,
}: {
  add: (rows: RecipientRow[]) => boolean;
  campaign?: boolean;
}) {
  const ready = useSyncExternalStore(subscribe, clientReady, serverReady);
  const [paste, setPaste] = useState("");
  const [delimiter, setDelimiter] = useState<"," | "\t">("\t");
  const [sheet, setSheet] = useState<Delimited | null>(null);
  const [header, setHeader] = useState(false);
  const [email, setEmail] = useState(-1);
  const [included, setIncluded] = useState(-1);
  const [keys, setKeys] = useState<string[]>([]);
  const [error, setError] = useState("");
  const [pending, setPending] = useState(false);

  function mapColumns(parsed: Delimited, hasHeader: boolean) {
    const first = parsed.rows[0] ?? [];
    const labels = Array.from({ length: parsed.width }, (_, index) =>
      hasHeader ? (first[index] ?? "") : "",
    );
    const matching = labels.flatMap((value, index) =>
      emailHeader.test(value.trim()) ? [index] : [],
    );
    const suggestions = labels.map((label, index) =>
      campaign && campaignKeys.includes(label.trim().toLowerCase())
        ? label.trim().toLowerCase()
        : suggestedKey(label, index),
    );
    const counts = new Map<string, number>();
    for (const key of suggestions) counts.set(key, (counts.get(key) ?? 0) + 1);
    setKeys(suggestions.map((key) => (counts.get(key) === 1 ? key : "")));
    setEmail(matching.length === 1 ? matching[0]! : parsed.width === 1 ? 0 : -1);
    setIncluded(
      campaign ? labels.findIndex((value) => value.trim().toLowerCase() === "included") : -1,
    );
    setHeader(hasHeader);
  }

  async function parse(read: () => Promise<string>, separator: "," | "\t") {
    setPending(true);
    setError("");
    setSheet(null);
    try {
      const text = await read();
      if (new TextEncoder().encode(text).length > maxBytes)
        throw new Error("Use a file or paste under 512 KiB.");
      const result = await parseRecipients(text, separator, campaign);
      if (!result.data) throw new Error(result.error);
      setSheet(result.data);
      mapColumns(result.data, result.data.suggestsHeader);
    } catch (error) {
      setError(error instanceof Error ? error.message : "Could not read the import.");
    } finally {
      setPending(false);
    }
  }

  function useRows() {
    if (!sheet || email < 0 || email === included) return;
    const names = keys.filter((_, index) => index !== email && index !== included);
    if (
      names.some((key) => !validKey(key) && !(campaign && campaignKeys.includes(key))) ||
      new Set(names).size !== names.length
    ) {
      setError(
        "Give each personalization column a distinct field key using letters, numbers and underscores.",
      );
      return;
    }
    const records = sheet.rows.slice(header ? 1 : 0);
    if (!records.length) {
      setError("The import has no recipient rows.");
      return;
    }
    if (
      included !== -1 &&
      records.some((cells) => !/^(true|false)$/i.test(cells[included]?.trim() ?? ""))
    ) {
      setError("The included column must contain true or false on every row.");
      return;
    }
    const accepted = add(
      records.map((cells) => ({
        email: cells[email] ?? "",
        included: included === -1 || cells[included]?.trim().toLowerCase() === "true",
        values: Object.fromEntries(
          keys.flatMap((key, index) =>
            index === email || index === included ? [] : [[key, cells[index] ?? ""]],
          ),
        ),
      })),
    );
    if (accepted) {
      setSheet(null);
      setPaste("");
      setError("");
    }
  }

  return (
    // The browser can toggle the native open attribute before React hydrates.
    <details className="recipient-panel" suppressHydrationWarning>
      <summary>Paste rows or import CSV</summary>
      <div className="recipient-flow">
        <label>
          Spreadsheet rows or email addresses
          <textarea value={paste} onChange={(event) => setPaste(event.target.value)} rows={3} />
        </label>
        <div className="recipient-tools">
          <label>
            Paste delimiter
            <select
              value={delimiter}
              onChange={(event) => setDelimiter(event.target.value === "," ? "," : "\t")}
            >
              <option value={"\t"}>Tabs or one email per line</option>
              <option value=",">Commas</option>
            </select>
          </label>
          <button
            type="button"
            disabled={pending || !paste.trim()}
            onClick={() => void parse(async () => paste, delimiter)}
          >
            Review paste
          </button>
          <label>
            Upload UTF-8 CSV
            <input
              type="file"
              accept=".csv,text/csv"
              disabled={!ready || pending}
              onChange={(event) => {
                const file = event.target.files?.[0];
                event.target.value = "";
                if (file)
                  void parse(async () => {
                    if (file.size > maxBytes) throw new Error("Use a CSV file under 512 KiB.");
                    const bytes = await file.arrayBuffer();
                    try {
                      return new TextDecoder("utf-8", { fatal: true }).decode(bytes);
                    } catch {
                      throw new Error("Save the CSV as UTF-8 and try again.");
                    }
                  }, ",");
              }}
            />
          </label>
        </div>
        {pending && <p role="status">Reading import…</p>}
        {error && <p role="alert">{error}</p>}
        {sheet && (
          <section className="recipient-flow" aria-label="Column mapping">
            <p>
              {sheet.rows.length - (header ? 1 : 0)} data rows. Confirm the mapping, then review the
              editable rows.
            </p>
            <label className="recipient-check">
              <input
                type="checkbox"
                checked={header}
                onChange={(event) => mapColumns(sheet, event.target.checked)}
              />
              First row contains headers
            </label>
            <div className="recipient-tools">
              <label>
                Email column (required)
                <select value={email} onChange={(event) => setEmail(Number(event.target.value))}>
                  <option value={-1}>Choose a column</option>
                  {keys.map((_, index) => (
                    <option key={index} value={index}>
                      {index + 1}. {header ? sheet.rows[0]?.[index] : ""}
                    </option>
                  ))}
                </select>
              </label>
              {campaign && (
                <label>
                  Included status column
                  <select
                    value={included}
                    onChange={(event) => setIncluded(Number(event.target.value))}
                  >
                    <option value={-1}>Include all rows</option>
                    {keys.map(
                      (_, index) =>
                        index !== email && (
                          <option key={index} value={index}>
                            {index + 1}. {header ? sheet.rows[0]?.[index] : ""}
                          </option>
                        ),
                    )}
                  </select>
                </label>
              )}
            </div>
            <div className="recipient-table" tabIndex={0} aria-label="Import preview columns">
              <table>
                <thead>
                  <tr>
                    {keys.map((key, index) => (
                      <th key={index} scope="col">
                        {header
                          ? sheet.rows[0]?.[index] || `Column ${index + 1}`
                          : `Column ${index + 1}`}
                        {index === email ? (
                          <p>Email</p>
                        ) : index === included ? (
                          <p>Included</p>
                        ) : (
                          <input
                            aria-label={`Field key for column ${index + 1}`}
                            value={key}
                            maxLength={64}
                            onChange={(event) =>
                              setKeys(
                                keys.map((value, i) => (i === index ? event.target.value : value)),
                              )
                            }
                          />
                        )}
                      </th>
                    ))}
                  </tr>
                </thead>
                <tbody>
                  {sheet.rows.slice(header ? 1 : 0, (header ? 1 : 0) + 5).map((cells, index) => (
                    <tr key={index}>
                      {keys.map((_, column) => (
                        <td key={column}>{cells[column]}</td>
                      ))}
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
            <button type="button" disabled={email < 0 || email === included} onClick={useRows}>
              Add to review
            </button>
          </section>
        )}
      </div>
    </details>
  );
}
