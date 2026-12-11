import React, { useState } from 'react';
import { X } from 'lucide-react';
import Image from 'next/image';
import { API_URL, getAuthHeaders, readApiError } from '@/lib/apis';
import { toast } from '@/lib/toast';

interface InviteModalProps {
  isOpen: boolean;
  onClose: () => void;
  /** Channel the person is invited to. */
  channelId: string;
  channelName?: string;
  /** Called after the invitation was accepted by the server. */
  onInvited?: () => void;
}

const isValidEmail = (email: string) => /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email.trim());

/**
 * Invites someone to a channel by email. Workspace members receive a channel invitation;
 * anyone else is invited to the workspace first.
 */
export default function InviteModal({ isOpen, onClose, channelId, channelName, onInvited }: InviteModalProps) {
  const [email, setEmail] = useState("");
  const [isLoading, setIsLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  if (!isOpen) return null;

  const handleClose = () => {
    setEmail("");
    setError(null);
    onClose();
  };

  const handleInvite = async () => {
    if (!isValidEmail(email) || isLoading) return;
    setIsLoading(true);
    setError(null);
    try {
      const res = await fetch(`${API_URL}/chat/members/${encodeURIComponent(channelId)}`, {
        method: 'POST',
        headers: getAuthHeaders({ 'Content-Type': 'application/json' }),
        body: JSON.stringify({ email: email.trim() }),
      });
      if (!res.ok) {
        setError(await readApiError(res, 'The invitation could not be sent.'));
        return;
      }
      const data = await res.json().catch(() => ({}));
      toast.success(data?.message || 'Invitation sent');
      onInvited?.();
      handleClose();
    } catch {
      setError('The invitation could not be sent. Check your connection and try again.');
    } finally {
      setIsLoading(false);
    }
  };

  return (
    <div className="fixed inset-0 z-[100] flex items-center justify-center bg-black/40 backdrop-blur-sm p-4 animate-in fade-in duration-200" onClick={handleClose}>
      <div
        className="bg-white rounded-[1.25rem] shadow-2xl w-full max-w-[540px] flex flex-col overflow-hidden relative animate-in zoom-in-95 duration-200"
        onClick={(e) => e.stopPropagation()}
      >
        <button
          onClick={handleClose}
          aria-label="Close"
          className="absolute top-4 right-4 text-gray-500 hover:text-gray-800 bg-gray-100 hover:bg-gray-200 rounded-full p-2 transition-colors z-20"
        >
          <X size={20} />
        </button>

        {/* Top Illustration Area */}
        <div className="h-[180px] sm:h-[220px] bg-[#FDF5EC] relative flex items-center justify-center w-full border-b border-gray-100">
          <div className="relative w-full h-full max-w-[280px]">
             <Image
               src="/invite_illustration.png"
               alt=""
               fill
               className="object-contain"
               priority
             />
          </div>
        </div>

        {/* Content Area */}
        <div className="p-6 sm:p-8 pb-4 flex-1 flex flex-col">
          <h2 className="text-[22px] font-black text-gray-900 mb-3 tracking-tight">
            Invite people{channelName ? ` to ${channelName}` : ""}
          </h2>
          <p className="text-[14.5px] text-gray-700 leading-relaxed font-medium mb-6">
            Workspace members get an invitation to this channel. People outside the workspace are invited to join
            the workspace first; add them to the channel once they have accepted.
          </p>

          <input
            type="email"
            placeholder="name@company.com"
            value={email}
            onChange={(e) => {
              setEmail(e.target.value);
              setError(null);
            }}
            onKeyDown={(e) => e.key === 'Enter' && handleInvite()}
            autoFocus
            className="w-full border-2 border-gray-200 rounded-xl px-4 py-3.5 text-[14.5px] text-gray-900 focus:outline-none focus:border-blue-600 focus:ring-4 focus:ring-blue-600/10 transition-all font-medium placeholder-gray-400"
          />
          {error && <p className="mt-2 text-[13px] font-semibold text-red-600">{error}</p>}
        </div>

        {/* Footer */}
        <div className="px-6 sm:px-8 pb-8 pt-2 flex items-center justify-end mt-auto">
          <button
            onClick={handleInvite}
            disabled={!isValidEmail(email) || isLoading}
            className={`px-6 py-2.5 rounded-xl font-extrabold text-[14px] transition-all ${
              isValidEmail(email) && !isLoading
                ? "bg-[#1164A3] text-white shadow-sm hover:bg-[#0B4D7E] active:scale-[0.98]"
                : "bg-gray-100 text-gray-400 cursor-not-allowed"
            }`}
          >
            {isLoading ? "Sending..." : "Send Invitation"}
          </button>
        </div>
      </div>
    </div>
  );
}
