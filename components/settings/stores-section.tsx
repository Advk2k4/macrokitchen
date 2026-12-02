"use client";

import { useState } from "react";
import { useLiveQuery } from "dexie-react-hooks";
import { Plus, Store as StoreIcon, Trash2 } from "lucide-react";
import { useSession } from "@/lib/auth/session-provider";
import { addStore, deleteStore, listStores, renameStore, type Store } from "@/lib/grocery/client";

/** The household's stores. Indian / Regular are the defaults (renamable); add your own (Costco, the farmers' market…). */
export function StoresSection() {
  const { household } = useSession();
  const stores = useLiveQuery(listStores, [], [] as Store[]);
  const [name, setName] = useState("");

  async function add() {
    if (!household || !name.trim()) return;
    await addStore(household.id, name, Math.max(0, ...stores.map((s) => s.sort)) + 1);
    setName("");
  }

  return (
    <div className="space-y-2">
      <ul className="space-y-2">
        {stores.map((s) => (
          <StoreRow key={s.id} store={s} />
        ))}
      </ul>
      <form
        className="flex gap-2 pt-1"
        onSubmit={(e) => {
          e.preventDefault();
          void add();
        }}
      >
        <input aria-label="New store" className="input" placeholder="Add a store, e.g. Costco" value={name} onChange={(e) => setName(e.target.value)} />
        <button className="btn-secondary shrink-0" disabled={!name.trim()}>
          <Plus className="size-4" /> Add
        </button>
      </form>
    </div>
  );
}

function StoreRow({ store }: { store: Store }) {
  const [name, setName] = useState(store.name);
  const dirty = name.trim() && name.trim() !== store.name;
  return (
    <li className="flex items-center gap-2">
      <StoreIcon className="size-4 shrink-0 text-muted" />
      <input
        aria-label={`Store name: ${store.name}`}
        className="input"
        value={name}
        onChange={(e) => setName(e.target.value)}
        onBlur={() => (dirty ? void renameStore(store.id, name) : setName(store.name))}
        onKeyDown={(e) => e.key === "Enter" && (e.target as HTMLInputElement).blur()}
      />
      {store.kind === "custom" ? (
        <button
          className="btn-secondary w-11 shrink-0 px-0 text-red-600"
          aria-label={`Delete ${store.name}`}
          onClick={() => confirm(`Delete ${store.name}? Its items move to the regular grocery store.`) && void deleteStore(store)}
        >
          <Trash2 className="size-4" />
        </button>
      ) : (
        <span className="w-11 shrink-0 text-center text-[10px] uppercase tracking-wide text-muted">default</span>
      )}
    </li>
  );
}
