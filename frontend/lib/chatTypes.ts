export type ChatChannel = {
  id: string;
  name: string;
  unreadCount?: number;
  isPrivate?: boolean;
  isGeneral?: boolean;
};

export type ChatDirectMessage = {
  id: string;
  person: string;
  name: string;
  status: "online" | "offline" | "busy" | "away";
  unreadCount?: number;
};

export type ChatTeam = {
  id: string;
  name: string;
  badgeText: string;
  badgeBg: string;
};

export type ChatAttachment = {
  name: string;
  size?: string | number;
  /** MIME type for uploads, or a legacy kind ("figma", "pdf", ...). */
  type?: string;
  /** Uploaded files are downloaded through the API by id. */
  fileId?: number;
  /** Inline content (voice notes) or an external https link. */
  url?: string;
};

export type ChatMessage = {
  id: string;
  channelId?: string;
  parentId?: string;
  senderId?: number | null;
  senderName: string;
  senderPerson: string;
  senderAvatar?: string;
  /** Server-formatted time, kept for older payloads; prefer createdAt. */
  timestamp: string;
  createdAt?: string;
  text: string;
  isEdited?: boolean;
  reactions?: Record<string, number[]>;
  attachment?: ChatAttachment;
  codeBlock?: {
    language: string;
    lines: string[];
  };
  threadReply?: {
    count: number;
    lastReplyTime: string;
    participants: string[];
  };
};

export type ChatMember = {
  id: number;
  name: string;
  email: string;
  avatar?: string | null;
  avatarPerson?: string;
  role?: string | null;
  department?: string | null;
};

export type ChatTask = {
  id: number;
  title: string;
  status: string;
  priority: string;
  color?: string;
  dueDate?: string | null;
  assigneeName?: string | null;
  teamId?: number | null;
  teamName?: string | null;
};

export type ChatInfo = {
  id: string;
  name: string;
  description: string;
  role?: string | null;
  creatorId: number | null;
  teamId?: number | null;
  avatar?: string | null;
  bgGradient?: string | null;
  isGeneral?: boolean;
  canManage: boolean;
  members: ChatMember[];
  pendingMembers: ChatMember[];
  tasks: ChatTask[];
  files: { name: string; fileId?: number; url?: string; meta: string; createdAt: string; pinnedBy: string }[];
};

export type CallOffer = {
  channelId: string;
  senderId: string | number;
  senderName?: string;
  targetId?: string | number;
  offer?: RTCSessionDescriptionInit;
};

export type ChatWallpaperChange = { channelId: string; bg?: string | null; templateId?: string | null };
