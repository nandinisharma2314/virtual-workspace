"use client";

import React, { useCallback, useState, useEffect, useRef } from "react";
import AdminTopbar from "@/components/AdminTopbar";
import { AdminSessionChangedError, adminFetch, adminGet, readApiError, type ApiResult } from "@/lib/apis";
import { toast, confirmDialog } from "@/lib/toast";
import { FolderKanban, Plus, Trash2, RefreshCw, X, Loader2 } from "lucide-react";

type TemplateColumn = { id: string; title: string };
type StarterTemplate = {
  id: string;
  name: string;
  category?: string;
  description?: string;
  defaultTab?: string;
  bannerGradient?: string;
  templateConfig?: { columns?: TemplateColumn[] };
};
type TemplateCategory = { id: string; name: string };

const fetchTemplates = () =>
  Promise.all([
    adminGet<StarterTemplate[]>("/admin/templates", "The templates could not be loaded."),
    adminGet<TemplateCategory[]>("/admin/categories", "The template categories could not be loaded."),
  ]);

export default function AdminTemplatesPage() {
  const [templates, setTemplates] = useState<StarterTemplate[]>([]);
  const [categories, setCategories] = useState<TemplateCategory[]>([]);
  const [loading, setLoading] = useState(true);

  // Modal State
  const [isModalOpen, setIsModalOpen] = useState(false);
  const [name, setName] = useState("");
  const [description, setDescription] = useState("");
  const [category, setCategory] = useState("engineering");
  const [defaultTab, setDefaultTab] = useState("Board");
  const [bannerGradient, setBannerGradient] = useState("from-indigo-600 to-violet-800");
  const [columnsInput, setColumnsInput] = useState("To Do, In Progress, Review, Done");
  const [saving, setSaving] = useState(false);
  const createButtonRef = useRef<HTMLButtonElement>(null);
  const templateNameRef = useRef<HTMLInputElement>(null);
  const createDialogRef = useRef<HTMLDivElement>(null);

  const applyTemplates = useCallback(([tpls, cats]: [ApiResult<StarterTemplate[]>, ApiResult<TemplateCategory[]>]) => {
    if (tpls.ok) setTemplates(Array.isArray(tpls.data) ? tpls.data : []);
    if (cats.ok) setCategories(Array.isArray(cats.data) ? cats.data : []);
    const failed = [tpls, cats].find((r) => !r.ok);
    if (failed && !failed.ok && failed.error) toast.error(failed.error);
    setLoading(false);
  }, []);

  useEffect(() => {
    let cancelled = false;
    void fetchTemplates().then((results) => {
      if (!cancelled) applyTemplates(results);
    });
    return () => {
      cancelled = true;
    };
  }, [applyTemplates]);

  useEffect(() => {
    if (!isModalOpen) return;
    const previousFocus = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    const createTrigger = createButtonRef.current;
    templateNameRef.current?.focus();
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape" && !saving) {
        event.preventDefault();
        setIsModalOpen(false);
        return;
      }
      if (event.key !== "Tab" || !createDialogRef.current) return;
      const controls = Array.from(createDialogRef.current.querySelectorAll<HTMLElement>(
        'button:not([disabled]), input:not([disabled]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"])',
      ));
      const first = controls[0];
      const last = controls[controls.length - 1];
      if (event.shiftKey && (document.activeElement === first || !createDialogRef.current.contains(document.activeElement))) {
        event.preventDefault();
        last?.focus();
      } else if (!event.shiftKey && (document.activeElement === last || !createDialogRef.current.contains(document.activeElement))) {
        event.preventDefault();
        first?.focus();
      }
    };
    document.addEventListener("keydown", onKeyDown);
    return () => {
      document.removeEventListener("keydown", onKeyDown);
      if (previousFocus?.isConnected) previousFocus.focus();
      else createTrigger?.focus();
    };
  }, [isModalOpen, saving]);

  const loadTemplates = () => fetchTemplates().then(applyTemplates);

  const refresh = () => {
    setLoading(true);
    void loadTemplates();
  };

  const handleCreateTemplate = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!name.trim()) {
      toast.warning("Please enter a template name.");
      return;
    }

    setSaving(true);
    try {
      const columns = columnsInput
        .split(",")
        .map((c) => c.trim())
        .filter(Boolean)
        .map((title, i) => ({ id: `col-${i + 1}`, title, cards: [] }));
      if (columns.length === 0) {
        toast.warning("Add at least one column.");
        return;
      }

      const payload = {
        name: name.trim(),
        category,
        description: description.trim() || "Custom starter template",
        icon: "layout",
        defaultTab: defaultTab.trim() || "Board",
        bannerGradient,
        templateConfig: {
          boardName: name.trim(),
          bgImage: "/cosmic_board_bg.jpg",
          columns,
        },
      };

      const res = await adminFetch("/admin/templates", { method: "POST", body: JSON.stringify(payload) });

      if (res.ok) {
        toast.success("Template created.");
        setIsModalOpen(false);
        void loadTemplates();
      } else {
        toast.error(await readApiError(res, "The template could not be created."));
      }
    } catch (error) {
      if (error instanceof AdminSessionChangedError) return;
      toast.error("Network error while creating template.");
    } finally {
      setSaving(false);
    }
  };

  const handleDeleteTemplate = (id: string, templateName: string) => {
    confirmDialog({
      title: "Delete Starter Template",
      message: `Delete "${templateName}"? It will no longer be offered when creating boards. Boards already created from it are not affected.`,
      type: "danger",
      confirmText: "Delete",
      onConfirm: async () => {
        try {
          const res = await adminFetch(`/admin/templates/${encodeURIComponent(id)}`, { method: "DELETE" });
          if (res.ok) {
            toast.success(`"${templateName}" deleted.`);
            void loadTemplates();
          } else {
            toast.error(await readApiError(res, "The template could not be deleted."));
          }
        } catch (error) {
          if (error instanceof AdminSessionChangedError) return;
          toast.error("Network error while deleting template.");
        }
      },
    });
  };

  return (
    <div className="flex-1 flex flex-col min-h-0 overflow-hidden">
      <AdminTopbar title="Channel & Board Templates" subtitle="Configure starter blueprints for project boards and chat spaces" />

      <div className="flex-1 overflow-y-auto p-8 space-y-6">
        {/* Actions Bar */}
        <div className="flex items-center justify-between">
          <div>
            <h2 className="text-sm font-black text-gray-900">Templates Catalog</h2>
            <p className="text-xs text-gray-500 font-medium">Offered to every workspace when creating a board; the columns become the board&apos;s lists</p>
          </div>

          <div className="flex items-center gap-3">
            <button
              onClick={refresh}
              aria-label="Refresh"
              disabled={loading}
              className="p-2 rounded-xl bg-white border border-gray-200/80 text-gray-500 hover:text-gray-900 hover:bg-gray-50 shadow-2xs transition-colors cursor-pointer"
            >
              <RefreshCw size={15} className={loading ? "animate-spin" : ""} />
            </button>
            <button
              ref={createButtonRef}
              onClick={() => {
                setName("");
                setDescription("");
                setCategory("engineering");
                setDefaultTab("Board");
                setBannerGradient("from-indigo-600 to-violet-800");
                setColumnsInput("Backlog, In Progress, Review, Done");
                setIsModalOpen(true);
              }}
              className="flex items-center gap-2 px-4 py-2 rounded-xl bg-indigo-600 hover:bg-indigo-700 text-white text-xs font-extrabold shadow-sm shadow-indigo-600/20 transition-all cursor-pointer"
            >
              <Plus size={16} strokeWidth={2.5} />
              <span>Create Starter Template</span>
            </button>
          </div>
        </div>

        {/* Templates Grid */}
        {loading ? (
          <div className="py-24 flex items-center justify-center text-gray-400 gap-2">
            <Loader2 className="animate-spin" size={20} />
            <span className="text-sm font-semibold">Loading templates...</span>
          </div>
        ) : (
          <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-5">
            {templates.map((tpl) => {
              const columns = tpl.templateConfig?.columns || [];
              return (
                <div
                  key={tpl.id}
                  className="bg-white rounded-2xl border border-gray-200/80 shadow-2xs overflow-hidden flex flex-col justify-between hover:shadow-md transition-all group"
                >
                  <div className={`h-24 bg-gradient-to-r ${tpl.bannerGradient || 'from-indigo-600 to-purple-800'} p-4 flex flex-col justify-between text-white relative`}>
                    <span className="bg-black/40 backdrop-blur-xs text-[10px] font-bold px-2 py-0.5 rounded-md self-start uppercase tracking-wider">
                      {tpl.category || "General"}
                    </span>
                    <h3 className="text-sm font-black drop-shadow-xs truncate">{tpl.name}</h3>
                  </div>

                  <div className="p-4 flex-1 flex flex-col justify-between space-y-4">
                    <p className="text-xs text-gray-600 leading-relaxed line-clamp-2">
                      {tpl.description}
                    </p>

                    <div>
                      <span className="text-[11px] font-bold text-gray-600 uppercase tracking-wider block mb-1.5">
                        Preconfigured Columns ({columns.length})
                      </span>
                      <div className="flex flex-wrap gap-1.5">
                        {columns.slice(0, 4).map((col, idx) => (
                          <span
                            key={idx}
                            className="bg-gray-100 text-gray-700 text-[10.5px] font-semibold px-2 py-0.5 rounded-md"
                          >
                            {col.title}
                          </span>
                        ))}
                        {columns.length > 4 && (
                          <span className="text-gray-600 text-[10.5px] font-semibold px-1 py-0.5">+{columns.length - 4} more</span>
                        )}
                      </div>
                    </div>

                    <div className="pt-3 border-t border-gray-100 flex items-center justify-between text-[11.5px]">
                      <span className="text-gray-600 font-medium">Default Tab: <strong className="text-gray-700">{tpl.defaultTab || "Board"}</strong></span>
                      <button
                        onClick={() => handleDeleteTemplate(tpl.id, tpl.name)}
                        aria-label={`Delete template ${tpl.name}`}
                        className="p-1.5 text-gray-400 hover:text-rose-600 hover:bg-rose-50 rounded-lg transition-colors cursor-pointer"
                        title="Delete Template"
                      >
                        <Trash2 size={15} />
                      </button>
                    </div>
                  </div>
                </div>
              );
            })}
          </div>
        )}

        {/* Create Modal */}
        {isModalOpen && (
          <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 backdrop-blur-sm p-4 animate-in fade-in duration-150">
            <div ref={createDialogRef} role="dialog" aria-modal="true" aria-labelledby="create-template-title" className="bg-white rounded-3xl p-6 max-w-lg w-full shadow-2xl border border-gray-100 max-h-[90vh] overflow-y-auto">
              <div className="flex items-center justify-between pb-3 mb-4 border-b border-gray-100">
                <div className="flex items-center gap-2.5">
                  <div className="w-8 h-8 rounded-xl bg-indigo-50 text-indigo-600 flex items-center justify-center">
                    <FolderKanban size={16} />
                  </div>
                  <h3 id="create-template-title" className="text-sm font-black text-gray-900">Create Starter Template</h3>
                </div>
                <button
                  type="button"
                  aria-label="Close create template dialog"
                  onClick={() => setIsModalOpen(false)}
                  className="p-1 text-gray-400 hover:text-gray-700 rounded-lg cursor-pointer"
                >
                  <X size={18} />
                </button>
              </div>

              <form onSubmit={handleCreateTemplate} className="space-y-4 text-xs">
                <div>
                  <label htmlFor="template-name" className="block font-bold text-gray-700 mb-1">Template Name</label>
                  <input
                    ref={templateNameRef}
                    id="template-name"
                    type="text"
                    value={name}
                    onChange={(e) => setName(e.target.value)}
                    placeholder="e.g. Incident Response War Room"
                    className="w-full bg-gray-50 border border-gray-200 rounded-xl p-2.5 text-xs text-gray-900 font-semibold focus:outline-none focus:border-indigo-500 focus:bg-white"
                    required
                  />
                </div>

                <div>
                  <label htmlFor="template-category" className="block font-bold text-gray-700 mb-1">Category</label>
                  <select
                    id="template-category"
                    value={category}
                    onChange={(e) => setCategory(e.target.value)}
                    className="w-full bg-gray-50 border border-gray-200 rounded-xl p-2.5 text-xs text-gray-900 font-semibold focus:outline-none focus:border-indigo-500 focus:bg-white cursor-pointer"
                  >
                    {categories.map((c) => (
                      <option key={c.id} value={c.id}>
                        {c.name}
                      </option>
                    ))}
                  </select>
                </div>

                <div>
                  <label htmlFor="template-description" className="block font-bold text-gray-700 mb-1">Description</label>
                  <textarea
                    id="template-description"
                    rows={2}
                    value={description}
                    onChange={(e) => setDescription(e.target.value)}
                    placeholder="Describe how teams should use this blueprint..."
                    className="w-full bg-gray-50 border border-gray-200 rounded-xl p-2.5 text-xs text-gray-900 font-semibold focus:outline-none focus:border-indigo-500 focus:bg-white resize-none"
                  />
                </div>

                <div>
                  <label htmlFor="template-columns" className="block font-bold text-gray-700 mb-1">Default Stage Columns (comma-separated)</label>
                  <input
                    id="template-columns"
                    type="text"
                    value={columnsInput}
                    onChange={(e) => setColumnsInput(e.target.value)}
                    placeholder="e.g. Triaged, Investigation, In Fix, Verified"
                    className="w-full bg-gray-50 border border-gray-200 rounded-xl p-2.5 text-xs text-gray-900 font-semibold focus:outline-none focus:border-indigo-500 focus:bg-white"
                    required
                  />
                </div>

                <div>
                  <label htmlFor="template-gradient" className="block font-bold text-gray-700 mb-1">Banner Gradient (Tailwind classes)</label>
                  <input
                    id="template-gradient"
                    type="text"
                    value={bannerGradient}
                    onChange={(e) => setBannerGradient(e.target.value)}
                    placeholder="from-emerald-600 to-cyan-800"
                    className="w-full bg-gray-50 border border-gray-200 rounded-xl p-2.5 text-xs text-gray-900 font-semibold focus:outline-none focus:border-indigo-500 focus:bg-white"
                    required
                  />
                </div>

                <div className="pt-3 flex items-center justify-end gap-2.5">
                  <button
                    type="button"
                    onClick={() => setIsModalOpen(false)}
                    className="px-4 py-2 rounded-xl text-xs font-bold text-gray-700 hover:bg-gray-100 cursor-pointer"
                  >
                    Cancel
                  </button>
                  <button
                    type="submit"
                    disabled={saving}
                    className="px-5 py-2 rounded-xl bg-indigo-600 hover:bg-indigo-700 text-white text-xs font-extrabold shadow-sm transition-all flex items-center gap-2 cursor-pointer"
                  >
                    {saving && <Loader2 className="animate-spin" size={13} />}
                    <span>{saving ? "Saving..." : "Save Template"}</span>
                  </button>
                </div>
              </form>
            </div>
          </div>
        )}
      </div>
    </div>
  );
}

