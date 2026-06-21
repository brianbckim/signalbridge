import { FormEvent, useState } from "react";
import { KeyRound, RotateCw, Trash2 } from "lucide-react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { apiFetch } from "../api/client";
import {
  ErrorMessage,
  PageHeader,
  ShortValue,
  StatusBadge,
} from "../components/Ui";

const scopeOptions = [
  "messages:write",
  "messages:read",
  "templates:write",
  "templates:read",
  "webhooks:write",
  "webhooks:read",
  "suppressions:write",
  "suppressions:read",
  "operations:read",
];

export default function ApiKeysPage() {
  const queryClient = useQueryClient();
  const [name, setName] = useState("");
  const [rawKey, setRawKey] = useState("");
  const [scopes, setScopes] = useState(scopeOptions);
  const [actionError, setActionError] = useState<string | null>(null);
  const keys = useQuery({
    queryKey: ["api-keys"],
    queryFn: () => apiFetch<{ data: any[] }>("/v1/api-keys"),
  });
  const create = useMutation({
    mutationFn: () =>
      apiFetch<any>("/v1/api-keys", {
        method: "POST",
        body: JSON.stringify({ name, scopes }),
      }),
    onSuccess: (data) => {
      setRawKey(data.raw_key);
      setName("");
      queryClient.invalidateQueries({ queryKey: ["api-keys"] });
    },
  });
  async function submit(event: FormEvent) {
    event.preventDefault();
    await create.mutateAsync().catch(() => undefined);
  }
  function toggleScope(scope: string) {
    setScopes((current) =>
      current.includes(scope)
        ? current.filter((value) => value !== scope)
        : [...current, scope],
    );
  }
  async function runAction(action: () => Promise<any>) {
    setActionError(null);
    try {
      const data = await action();
      if (data?.raw_key) setRawKey(data.raw_key);
      queryClient.invalidateQueries({ queryKey: ["api-keys"] });
    } catch (caught) {
      setActionError(caught instanceof Error ? caught.message : String(caught));
    }
  }
  return (
    <section className="page" data-testid="api-keys-page">
      <PageHeader title="API Keys" />
      <form className="inlineForm compact" onSubmit={submit}>
        <input
          placeholder="Key name"
          value={name}
          onChange={(event) => setName(event.target.value)}
        />
        <button title="Create API key">
          <KeyRound size={16} />
          Create
        </button>
      </form>
      <div className="checkboxGrid" data-testid="api-key-scopes">
        {scopeOptions.map((scope) => (
          <label key={scope}>
            <input
              type="checkbox"
              checked={scopes.includes(scope)}
              onChange={() => toggleScope(scope)}
            />
            {scope}
          </label>
        ))}
      </div>
      <ErrorMessage error={create.error ?? actionError} />
      {rawKey && (
        <div className="secretOnce">
          <strong>Raw key</strong>
          <code>{rawKey}</code>
        </div>
      )}
      <table data-testid="api-keys-table">
        <thead>
          <tr>
            <th>Name</th>
            <th>Prefix</th>
            <th>Status</th>
            <th>Last Used</th>
            <th></th>
          </tr>
        </thead>
        <tbody>
          {keys.data?.data.map((key) => (
            <tr key={key.id}>
              <td>{key.name}</td>
              <td>
                <ShortValue value={key.key_prefix} max={18} />
              </td>
              <td>
                <StatusBadge status={key.status} />
              </td>
              <td>
                {key.last_used_at
                  ? new Date(key.last_used_at).toLocaleString()
                  : "-"}
              </td>
              <td className="actions">
                <button
                  className="iconButton"
                  title="Rotate"
                  onClick={() =>
                    void runAction(() =>
                      apiFetch<any>(`/v1/api-keys/${key.id}/rotate`, {
                        method: "POST",
                        body: "{}",
                      }),
                    )
                  }
                >
                  <RotateCw size={16} />
                </button>
                <button
                  className="iconButton danger"
                  title="Revoke"
                  onClick={() =>
                    void runAction(() =>
                      apiFetch(`/v1/api-keys/${key.id}`, { method: "DELETE" }),
                    )
                  }
                >
                  <Trash2 size={16} />
                </button>
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    </section>
  );
}
