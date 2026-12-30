"use client";

import { useState } from "react";
import { findContacts, getRecipientSources } from "@/app/actions/recipients";
import type { Catalog, Contact, RecipientRow } from "@/lib/recipients/model";

export function SourcePicker({
  lists,
  add,
}: {
  lists: Catalog["lists"];
  add: (rows: RecipientRow[]) => boolean;
}) {
  const [search, setSearch] = useState("");
  const [results, setResults] = useState<Contact[]>([]);
  const [contacts, setContacts] = useState<string[]>([]);
  const [chosenLists, setLists] = useState<string[]>([]);
  const [pending, setPending] = useState(false);
  const [searched, setSearched] = useState(false);
  const [error, setError] = useState("");

  async function find() {
    setPending(true);
    setError("");
    try {
      const result = await findContacts({ search });
      setResults(result.data?.rows ?? []);
      setError(result.error ?? "");
      setSearched(true);
    } finally {
      setPending(false);
    }
  }

  async function insert() {
    setPending(true);
    setError("");
    try {
      const result = await getRecipientSources(contacts, chosenLists);
      if (!result.data) {
        setError(result.error);
        return;
      }
      if (!result.data.length) {
        setError("The selection has no contacts.");
        return;
      }
      if (add(result.data.map(({ email, values }) => ({ email, values, included: true })))) {
        setContacts([]);
        setLists([]);
      }
    } finally {
      setPending(false);
    }
  }

  return (
    <details className="recipient-panel">
      <summary>Add saved contacts or lists</summary>
      <div className="recipient-flow">
        <div className="recipient-tools">
          <label>
            Search saved contacts
            <input
              value={search}
              maxLength={254}
              onChange={(event) => setSearch(event.target.value)}
              onKeyDown={(event) => {
                if (event.key === "Enter" && !pending) void find();
              }}
            />
          </label>
          <button type="button" disabled={pending} onClick={() => void find()}>
            Find contacts
          </button>
        </div>
        {pending && <p role="status">Loading sources…</p>}
        {error && <p role="alert">{error}</p>}
        {searched && results.length === 0 && <p>No contacts found.</p>}
        {results.length > 0 && (
          <fieldset className="recipient-tools">
            <legend>Contacts</legend>
            {results.map((item) => (
              <label key={item.id} className="recipient-check">
                <input
                  type="checkbox"
                  checked={contacts.includes(item.id)}
                  onChange={(event) =>
                    setContacts(
                      event.target.checked
                        ? [...contacts, item.id]
                        : contacts.filter((id) => id !== item.id),
                    )
                  }
                />
                {item.email}
              </label>
            ))}
          </fieldset>
        )}
        {lists.length > 0 && (
          <fieldset className="recipient-tools">
            <legend>Lists</legend>
            {lists.map((item) => (
              <label key={item.id} className="recipient-check">
                <input
                  type="checkbox"
                  checked={chosenLists.includes(item.id)}
                  onChange={(event) =>
                    setLists(
                      event.target.checked
                        ? [...chosenLists, item.id]
                        : chosenLists.filter((id) => id !== item.id),
                    )
                  }
                />
                {item.name}
              </label>
            ))}
          </fieldset>
        )}
        <div className="recipient-tools">
          <button
            type="button"
            disabled={pending || contacts.length + chosenLists.length === 0}
            onClick={() => void insert()}
          >
            Add selection
          </button>
          <span>
            {contacts.length} contacts and {chosenLists.length} lists selected
          </span>
        </div>
      </div>
    </details>
  );
}
