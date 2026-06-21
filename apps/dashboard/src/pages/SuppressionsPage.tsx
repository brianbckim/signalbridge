import { FormEvent, useState } from "react";
import { Save, Trash2 } from "lucide-react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { apiFetch } from "../api/client";
import { ErrorMessage, PageHeader } from "../components/Ui";

export default function SuppressionsPage() {
  const queryClient = useQueryClient();
  const [address, setAddress] = useState("");
  const [error, setError] = useState<string | null>(null);
  const suppressions = useQuery({
    queryKey: ["suppressions"],
    queryFn: () => apiFetch<{ data: any[] }>("/v1/suppressions"),
  });
  async function submit(event: FormEvent) {
    event.preventDefault();
    setError(null);
    try {
      await apiFetch("/v1/suppressions", {
        method: "POST",
        body: JSON.stringify({ channel: "email", address, reason: "manual" }),
      });
      setAddress("");
      queryClient.invalidateQueries({ queryKey: ["suppressions"] });
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : String(caught));
    }
  }
  async function deleteSuppression(id: string) {
    setError(null);
    try {
      await apiFetch(`/v1/suppressions/${id}`, { method: "DELETE" });
      queryClient.invalidateQueries({ queryKey: ["suppressions"] });
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : String(caught));
    }
  }
  return (
    <section className="page">
      <PageHeader title="Suppressions" />
      <form className="inlineForm compact" onSubmit={submit}>
        <input
          placeholder="customer@example.com"
          value={address}
          onChange={(event) => setAddress(event.target.value)}
        />
        <button title="Add suppression">
          <Save size={16} />
          Add
        </button>
      </form>
      <ErrorMessage error={error} />
      <table>
        <thead>
          <tr>
            <th>Hash</th>
            <th>Reason</th>
            <th>Source</th>
            <th>Created</th>
            <th></th>
          </tr>
        </thead>
        <tbody>
          {suppressions.data?.data.map((suppression) => (
            <tr key={suppression.id}>
              <td>
                <code>{suppression.address_hash.slice(0, 20)}...</code>
              </td>
              <td>{suppression.reason}</td>
              <td>{suppression.source}</td>
              <td>{new Date(suppression.created_at).toLocaleString()}</td>
              <td>
                <button
                  className="iconButton danger"
                  title="Delete"
                  onClick={() => void deleteSuppression(suppression.id)}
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
