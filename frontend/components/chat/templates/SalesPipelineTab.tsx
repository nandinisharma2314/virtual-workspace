"use client";

import React, { useState, useEffect } from 'react';
import { useTemplateStorageKey } from './templateStorage';
import { DollarSign, Plus, ArrowRight, ArrowLeft, Building2, User, X } from 'lucide-react';
import type { ChannelTemplate, TemplateTaskDraft } from '@/lib/templateConfig';

interface SalesPipelineTabProps {
  template: ChannelTemplate;
  subTab?: 'deal-hub' | 'pipeline';
  onAddTask?: (task: TemplateTaskDraft) => void;
  onSwitchTab?: (tab: string) => void;
}

type Deal = { id: string; company: string; amount?: number; value?: string; owner?: string };
type Stage = { id: string; name: string; deals: Deal[] };

/** Deal amounts are whole currency units; deals saved by older versions only have a "$65,000"-style string. */
function dealAmount(deal: Deal): number {
  if (typeof deal.amount === 'number') return deal.amount;
  const parsed = Number(String(deal.value ?? '').replace(/[^0-9.]/g, ''));
  return Number.isFinite(parsed) ? parsed : 0;
}

const currency = new Intl.NumberFormat(undefined, { style: 'currency', currency: 'USD', maximumFractionDigits: 0 });

export default function SalesPipelineTab({ template, onAddTask }: SalesPipelineTabProps) {
  const storageKey = useTemplateStorageKey();
  const [stages, setStages] = useState<Stage[]>(() => {
    if (typeof window !== 'undefined') {
      const saved = localStorage.getItem(storageKey(template.id, "stages"));
      if (saved) {
        try { return JSON.parse(saved); } catch {}
      }
    }
    return template.templateConfig?.stages || [];
  });

  const [isAddDealOpen, setIsAddDealOpen] = useState(false);
  const [newDealCompany, setNewDealCompany] = useState('');
  const [newDealAmount, setNewDealAmount] = useState('');
  const [newDealOwner, setNewDealOwner] = useState('');
  const [newDealStageId, setNewDealStageId] = useState(() => stages[0]?.id ?? '');

  useEffect(() => {
    if (typeof window !== 'undefined') {
      localStorage.setItem(storageKey(template.id, "stages"), JSON.stringify(stages));
    }
  }, [stages, template.id, storageKey]);

  const handleMoveDeal = (dealId: string, fromStageId: string, direction: 'prev' | 'next') => {
    const stageIndex = stages.findIndex((s) => s.id === fromStageId);
    const targetIndex = direction === 'next' ? stageIndex + 1 : stageIndex - 1;
    if (stageIndex < 0 || targetIndex < 0 || targetIndex >= stages.length) return;
    const deal = stages[stageIndex].deals.find((d) => d.id === dealId);
    if (!deal) return;

    setStages((prev) =>
      prev.map((stage, idx) => {
        if (idx === stageIndex) return { ...stage, deals: stage.deals.filter((d) => d.id !== dealId) };
        if (idx === targetIndex) return { ...stage, deals: [...stage.deals, deal] };
        return stage;
      }),
    );
  };

  const handleAddDeal = (e: React.FormEvent) => {
    e.preventDefault();
    const amount = Math.round(Number(newDealAmount));
    if (!newDealCompany.trim() || !Number.isFinite(amount) || amount < 0 || !newDealStageId) return;

    const newDeal: Deal = {
      id: `d-${Date.now()}`,
      company: newDealCompany.trim(),
      amount,
      owner: newDealOwner.trim() || undefined,
    };

    setStages((prev) => prev.map((s) => (s.id === newDealStageId ? { ...s, deals: [...s.deals, newDeal] } : s)));

    onAddTask?.({
      id: `deal-task-${newDeal.id}`,
      title: `Sales follow-up: ${newDeal.company} (${currency.format(amount)})`,
      status: 'todo',
      priority: 'High',
      tag: 'Sales',
    });

    setNewDealCompany('');
    setNewDealAmount('');
    setIsAddDealOpen(false);
  };

  // The "won" stage (or the last one) holds closed deals; everything else is open pipeline.
  const wonStageId = stages.find((s) => s.id === 'won')?.id ?? stages[stages.length - 1]?.id;
  const stageTotal = (stage: Stage) => stage.deals.reduce((acc, d) => acc + dealAmount(d), 0);
  const openPipeline = stages.filter((s) => s.id !== wonStageId).reduce((acc, s) => acc + stageTotal(s), 0);
  const closedWon = stages.filter((s) => s.id === wonStageId).reduce((acc, s) => acc + stageTotal(s), 0);

  return (
    <div className="flex-1 flex flex-col h-full overflow-hidden bg-[#FAFBFC]">
      {/* Pipeline totals, computed from the deals below */}
      <div className="h-16 shrink-0 px-6 border-b border-gray-200/80 bg-white flex items-center justify-between">
        <div className="flex items-center gap-3">
          <div className="w-9 h-9 rounded-xl bg-emerald-100 text-emerald-700 flex items-center justify-center font-black">
            <DollarSign size={20} />
          </div>
          <div>
            <h2 className="text-sm font-extrabold text-gray-900">Deal Pipeline</h2>
            <p className="text-[11px] text-gray-500">Track stages and deal size · saved on this device</p>
          </div>
        </div>

        <div className="flex items-center gap-4">
          <div className="hidden sm:flex items-center gap-4 text-xs">
            <div>
              <span className="text-gray-400 font-medium">Open pipeline: </span>
              <span className="font-extrabold text-gray-900">{currency.format(openPipeline)}</span>
            </div>
            <div>
              <span className="text-gray-400 font-medium">Closed won: </span>
              <span className="font-extrabold text-emerald-600">{currency.format(closedWon)}</span>
            </div>
          </div>
          <button
            onClick={() => {
              setNewDealStageId((current) => (stages.some((s) => s.id === current) ? current : stages[0]?.id ?? ''));
              setIsAddDealOpen(true);
            }}
            disabled={stages.length === 0}
            className="px-3.5 py-1.5 rounded-xl bg-emerald-600 text-white font-bold text-xs shadow-sm hover:bg-emerald-700 disabled:opacity-50 transition-all flex items-center gap-1.5"
          >
            <Plus size={14} /> Add Deal
          </button>
        </div>
      </div>

      {/* Pipeline Stage Columns */}
      <div className="flex-1 overflow-x-auto p-6 flex gap-5">
        {stages.map((stage, stageIdx) => (
          <div
            key={stage.id}
            className="w-72 shrink-0 flex flex-col max-h-full bg-gray-100/70 rounded-2xl border border-gray-200/70 p-3 shadow-2xs"
          >
            <div className="flex items-center justify-between pb-2.5 px-1 border-b border-gray-200/60 mb-2.5">
              <div className="flex items-center gap-2">
                <span className="font-extrabold text-gray-900 text-xs">{stage.name}</span>
                <span className="px-1.5 py-0.5 text-[10px] font-bold bg-white text-gray-600 rounded-md border border-gray-200">
                  {stage.deals.length}
                </span>
              </div>
              {stage.deals.length > 0 && (
                <span className="text-[11px] font-bold text-gray-500">{currency.format(stageTotal(stage))}</span>
              )}
            </div>

            <div className="flex-1 overflow-y-auto space-y-2 pr-0.5">
              {stage.deals.length > 0 ? (
                stage.deals.map((deal) => (
                  <div
                    key={deal.id}
                    className="bg-white rounded-xl border border-gray-200/80 p-3 shadow-2xs hover:shadow-md transition-all group"
                  >
                    <div className="flex items-start justify-between gap-1 mb-1.5">
                      <div className="font-bold text-gray-900 text-xs flex items-center gap-1.5 min-w-0">
                        <Building2 size={13} className="text-gray-400 shrink-0" /> <span className="truncate">{deal.company}</span>
                      </div>
                      <span className="text-xs font-black text-emerald-700 bg-emerald-50 px-2 py-0.5 rounded-md shrink-0">
                        {currency.format(dealAmount(deal))}
                      </span>
                    </div>

                    <div className="flex items-center justify-between pt-2 border-t border-gray-100 mt-2 text-[11px] text-gray-500">
                      <span className="flex items-center gap-1 min-w-0">
                        <User size={11} className="shrink-0" /> <span className="truncate">{deal.owner || 'No owner'}</span>
                      </span>

                      <div className="flex items-center gap-1 opacity-40 group-hover:opacity-100 focus-within:opacity-100 transition-opacity">
                        {stageIdx > 0 && (
                          <button
                            onClick={() => handleMoveDeal(deal.id, stage.id, 'prev')}
                            className="p-1 rounded hover:bg-gray-100 text-gray-500 transition-colors"
                            title="Move to previous stage"
                            aria-label={`Move ${deal.company} to the previous stage`}
                          >
                            <ArrowLeft size={12} />
                          </button>
                        )}
                        {stageIdx < stages.length - 1 && (
                          <button
                            onClick={() => handleMoveDeal(deal.id, stage.id, 'next')}
                            className="p-1 rounded hover:bg-gray-100 text-gray-500 transition-colors"
                            title="Advance stage"
                            aria-label={`Move ${deal.company} to the next stage`}
                          >
                            <ArrowRight size={12} />
                          </button>
                        )}
                      </div>
                    </div>
                  </div>
                ))
              ) : (
                <div className="text-center py-6 text-gray-400 text-xs italic">No deals in this stage</div>
              )}
            </div>
          </div>
        ))}
      </div>

      {/* Add Deal Modal */}
      {isAddDealOpen && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 backdrop-blur-xs p-4 animate-in fade-in">
          <div className="bg-white rounded-2xl shadow-xl w-full max-w-sm p-6 relative animate-in zoom-in-95">
            <button
              onClick={() => setIsAddDealOpen(false)}
              className="absolute top-4 right-4 text-gray-400 hover:text-gray-600"
              aria-label="Close"
            >
              <X size={18} />
            </button>
            <h3 className="text-base font-extrabold text-gray-900 mb-4 flex items-center gap-2">
              <DollarSign className="text-emerald-600" size={20} /> Add New Deal
            </h3>
            <form onSubmit={handleAddDeal} className="space-y-3 text-xs">
              <div>
                <label htmlFor="deal-company" className="font-bold text-gray-700 block mb-1">Company / Client Name</label>
                <input
                  id="deal-company"
                  type="text"
                  placeholder="e.g. Enterprise Client"
                  value={newDealCompany}
                  onChange={(e) => setNewDealCompany(e.target.value)}
                  required
                  className="w-full bg-gray-50 border border-gray-200 rounded-lg p-2 text-xs focus:outline-none focus:border-emerald-500"
                />
              </div>
              <div>
                <label htmlFor="deal-amount" className="font-bold text-gray-700 block mb-1">Estimated value (USD)</label>
                <input
                  id="deal-amount"
                  type="number"
                  min={0}
                  step={1}
                  inputMode="numeric"
                  placeholder="e.g. 75000"
                  value={newDealAmount}
                  onChange={(e) => setNewDealAmount(e.target.value)}
                  required
                  className="w-full bg-gray-50 border border-gray-200 rounded-lg p-2 text-xs focus:outline-none focus:border-emerald-500"
                />
              </div>
              <div className="grid grid-cols-2 gap-2">
                <div>
                  <label htmlFor="deal-stage" className="font-bold text-gray-700 block mb-1">Stage</label>
                  <select
                    id="deal-stage"
                    value={newDealStageId}
                    onChange={(e) => setNewDealStageId(e.target.value)}
                    className="w-full bg-gray-50 border border-gray-200 rounded-lg p-2 text-xs"
                  >
                    {stages.map((s) => (
                      <option key={s.id} value={s.id}>{s.name}</option>
                    ))}
                  </select>
                </div>
                <div>
                  <label htmlFor="deal-owner" className="font-bold text-gray-700 block mb-1">Owner (optional)</label>
                  <input
                    id="deal-owner"
                    type="text"
                    placeholder="Name"
                    value={newDealOwner}
                    onChange={(e) => setNewDealOwner(e.target.value)}
                    className="w-full bg-gray-50 border border-gray-200 rounded-lg p-2 text-xs focus:outline-none focus:border-emerald-500"
                  />
                </div>
              </div>
              <div className="flex justify-end gap-2 pt-2">
                <button
                  type="button"
                  onClick={() => setIsAddDealOpen(false)}
                  className="px-3 py-1.5 font-bold text-gray-500 hover:text-gray-700"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  className="px-4 py-1.5 font-bold text-white bg-emerald-600 hover:bg-emerald-700 rounded-lg shadow-sm"
                >
                  Save Deal
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
    </div>
  );
}
