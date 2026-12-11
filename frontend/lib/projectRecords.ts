export type ProjectMember = {
  userId: number;
  name: string;
  email: string;
  avatar?: string | null;
  role: string;
};

export type ProjectRecord = {
  id: number;
  name: string;
  description?: string | null;
  status?: string | null;
  progress?: number;
  totalTasks?: number;
  completedTasks?: number;
  createdAt?: string;
  members?: ProjectMember[];
};
