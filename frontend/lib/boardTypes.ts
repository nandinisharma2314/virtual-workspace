import type { TaskRecord } from "./tasks";

export type BoardTask = Omit<TaskRecord, "status"> & {
  status?: string;
  order?: number;
  issueType?: string | null;
  teamId?: number | null;
  teamName?: string | null;
  coverColor?: string | null;
  storyPoints?: number | null;
  checklistCompleted?: number;
  checklistTotal?: number;
  commentsCount?: number;
  tag?: string;
  tagColor?: string;
  people?: string[];
};

export type BoardList = {
  id: number;
  title: string;
  accent?: string;
  tasks?: BoardTask[];
};

export type BoardRecord = {
  id: number;
  title: string;
  bgGradient?: string;
  lists?: BoardList[];
};
