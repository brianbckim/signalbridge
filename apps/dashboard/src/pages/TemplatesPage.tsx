import { FormEvent, useState } from "react";
import { Archive, Eye, Save } from "lucide-react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { apiFetch } from "../api/client";
import { ErrorMessage, PageHeader, StatusBadge } from "../components/Ui";

export default function TemplatesPage() {
  const queryClient = useQueryClient();
  const [form, setForm] = useState({
    name: "",
    subject_template: "",
    body_template: "",
  });
  const [previewId, setPreviewId] = useState("");
  const [previewData, setPreviewData] = useState(
    '{"name":"Brian","order_id":"ORD-123"}',
  );
  const [preview, setPreview] = useState<any>(null);
  const [previewError, setPreviewError] = useState<string | null>(null);
  const [actionError, setActionError] = useState<string | null>(null);
  const templates = useQuery({
    queryKey: ["templates"],
    queryFn: () => apiFetch<{ data: any[] }>("/v1/templates"),
  });
  const create = useMutation({
    mutationFn: () =>
      apiFetch("/v1/templates", {
        method: "POST",
        body: JSON.stringify({ channel: "email", ...form }),
      }),
    onSuccess: () => {
      setForm({ name: "", subject_template: "", body_template: "" });
      queryClient.invalidateQueries({ queryKey: ["templates"] });
    },
  });
  async function submit(event: FormEvent) {
    event.preventDefault();
    await create.mutateAsync().catch(() => undefined);
  }
  async function archiveTemplate(id: string) {
    setActionError(null);
    try {
      await apiFetch(`/v1/templates/${id}`, { method: "DELETE" });
      await queryClient.invalidateQueries({ queryKey: ["templates"] });
    } catch (error) {
      setActionError(error instanceof Error ? error.message : String(error));
    }
  }
  async function previewTemplate() {
    setPreviewError(null);
    if (!previewId) {
      setPreviewError("Select a template to preview.");
      return;
    }
    let templateData: unknown;
    try {
      templateData = JSON.parse(previewData);
    } catch {
      setPreviewError("Preview data must be valid JSON.");
      return;
    }
    if (
      !templateData ||
      typeof templateData !== "object" ||
      Array.isArray(templateData)
    ) {
      setPreviewError("Preview data must be a JSON object.");
      return;
    }
    try {
      setPreview(
        await apiFetch(`/v1/templates/${previewId}/preview`, {
          method: "POST",
          body: JSON.stringify({ template_data: templateData }),
        }),
      );
    } catch (error) {
      setPreviewError(error instanceof Error ? error.message : String(error));
    }
  }
  return (
    <section className="page" data-testid="templates-page">
      <PageHeader title="Templates" />
      <form className="inlineForm" onSubmit={submit}>
        <input
          placeholder="Name"
          value={form.name}
          onChange={(event) => setForm({ ...form, name: event.target.value })}
        />
        <input
          placeholder="Subject template"
          value={form.subject_template}
          onChange={(event) =>
            setForm({ ...form, subject_template: event.target.value })
          }
        />
        <textarea
          placeholder="Body template"
          value={form.body_template}
          onChange={(event) =>
            setForm({ ...form, body_template: event.target.value })
          }
        />
        <button title="Save template">
          <Save size={16} />
          Create
        </button>
      </form>
      <ErrorMessage error={create.error ?? actionError} />
      <div className="split">
        <table data-testid="templates-table">
          <thead>
            <tr>
              <th>Name</th>
              <th>Status</th>
              <th>Version</th>
              <th>Subject</th>
              <th></th>
            </tr>
          </thead>
          <tbody>
            {templates.data?.data.map((template) => (
              <tr key={template.id}>
                <td>{template.name}</td>
                <td>
                  <StatusBadge status={template.status} />
                </td>
                <td>{template.version}</td>
                <td>{template.subject_template}</td>
                <td className="actions">
                  <button
                    className="iconButton"
                    title="Preview"
                    onClick={() => setPreviewId(template.id)}
                  >
                    <Eye size={16} />
                  </button>
                  <button
                    className="iconButton"
                    title="Archive"
                    onClick={() => void archiveTemplate(template.id)}
                  >
                    <Archive size={16} />
                  </button>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
        <div className="panel" data-testid="template-preview-panel">
          <h2>Preview</h2>
          <select
            value={previewId}
            onChange={(event) => setPreviewId(event.target.value)}
          >
            <option value="">Select template</option>
            {templates.data?.data.map((template) => (
              <option key={template.id} value={template.id}>
                {template.name}
              </option>
            ))}
          </select>
          <textarea
            value={previewData}
            onChange={(event) => setPreviewData(event.target.value)}
          />
          <button
            title="Preview template"
            onClick={() => void previewTemplate()}
          >
            <Eye size={16} />
            Preview
          </button>
          <ErrorMessage error={previewError} />
          {preview && (
            <pre className="codeBlock">{JSON.stringify(preview, null, 2)}</pre>
          )}
        </div>
      </div>
    </section>
  );
}
