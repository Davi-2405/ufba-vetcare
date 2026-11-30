export type Announcement = {
  id: string;
  title: string;
  content: string;
  isImportant: boolean;
  expiresAt: string | null;
  createdBy: string | null;
  updatedBy: string | null;
  createdByName: string | null;
  updatedByName: string | null;
  createdAt: string;
  updatedAt: string;
};

export type CreateAnnouncementInput = {
  title: string;
  content: string;
  isImportant?: boolean;
  expiresAt?: string | null;
};

export type UpdateAnnouncementInput = {
  title?: string;
  content?: string;
  isImportant?: boolean;
  expiresAt?: string | null;
};

export type AnnouncementListResponse = {
  announcements: Announcement[];
};

export type AnnouncementResponse = {
  announcement: Announcement;
};
