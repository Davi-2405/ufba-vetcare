import { randomUUID } from "node:crypto";
import { domainError, nowIso, optionalText } from "../helpers.js";

function mapAnnouncementRow(row) {
  return {
    id: row.id,
    title: row.title,
    content: row.content,
    isImportant: Boolean(row.is_important),
    expiresAt: row.expires_at,
    createdBy: row.created_by,
    updatedBy: row.updated_by,
    createdByName: row.created_by_name,
    updatedByName: row.updated_by_name,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  };
}

export function createAnnouncementsRepository(connection) {
  const selectAnnouncementById = connection.prepare(
    `SELECT a.*,
            creator.name AS created_by_name,
            updater.name AS updated_by_name
     FROM announcements a
     LEFT JOIN users creator ON creator.id = a.created_by
     LEFT JOIN users updater ON updater.id = a.updated_by
     WHERE a.id = ?`,
  );
  const deleteAnnouncementStatement = connection.prepare(
    "DELETE FROM announcements WHERE id = ?",
  );

  function getAnnouncementById(id) {
    const row = selectAnnouncementById.get(id);
    return row ? mapAnnouncementRow(row) : null;
  }

  return {
    listAnnouncements() {
      return connection
        .prepare(
          `SELECT a.*,
                  creator.name AS created_by_name,
                  updater.name AS updated_by_name
           FROM announcements a
           LEFT JOIN users creator ON creator.id = a.created_by
           LEFT JOIN users updater ON updater.id = a.updated_by
           ORDER BY a.is_important DESC, a.created_at DESC, a.id DESC`,
        )
        .all()
        .map(mapAnnouncementRow);
    },

    getAnnouncementById,

    createAnnouncement({
      title,
      content,
      isImportant = false,
      expiresAt = null,
      createdBy = null,
      updatedBy = null,
    } = {}) {
      const normalizedTitle = String(title ?? "").trim();
      const normalizedContent = String(content ?? "").trim();

      if (!normalizedTitle) {
        throw domainError(
          "INVALID_ANNOUNCEMENT_TITLE",
          "O título do aviso é obrigatório.",
        );
      }

      if (!normalizedContent) {
        throw domainError(
          "INVALID_ANNOUNCEMENT_CONTENT",
          "O conteúdo do aviso é obrigatório.",
        );
      }

      if (typeof isImportant !== "boolean") {
        throw domainError(
          "INVALID_ANNOUNCEMENT_IMPORTANCE",
          "A importância do aviso deve ser verdadeira ou falsa.",
        );
      }

      const id = randomUUID();
      const timestamp = nowIso();

      connection
        .prepare(
          `INSERT INTO announcements
             (id, title, content, is_important, expires_at,
              created_by, updated_by, created_at, updated_at)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        )
        .run(
          id,
          normalizedTitle,
          normalizedContent,
          isImportant ? 1 : 0,
          optionalText(expiresAt),
          optionalText(createdBy),
          optionalText(updatedBy),
          timestamp,
          timestamp,
        );

      return getAnnouncementById(id);
    },

    updateAnnouncement(id, data = {}) {
      const input = data ?? {};
      const existing = selectAnnouncementById.get(id);

      if (!existing) {
        throw domainError(
          "ANNOUNCEMENT_NOT_FOUND",
          "Aviso não encontrado.",
        );
      }

      const has = (key) => Object.prototype.hasOwnProperty.call(input, key);
      const title = has("title")
        ? String(input.title ?? "").trim()
        : existing.title;
      const content = has("content")
        ? String(input.content ?? "").trim()
        : existing.content;

      if (!title) {
        throw domainError(
          "INVALID_ANNOUNCEMENT_TITLE",
          "O título do aviso é obrigatório.",
        );
      }

      if (!content) {
        throw domainError(
          "INVALID_ANNOUNCEMENT_CONTENT",
          "O conteúdo do aviso é obrigatório.",
        );
      }

      if (
        has("isImportant") &&
        typeof input.isImportant !== "boolean"
      ) {
        throw domainError(
          "INVALID_ANNOUNCEMENT_IMPORTANCE",
          "A importância do aviso deve ser verdadeira ou falsa.",
        );
      }

      const isImportant = has("isImportant")
        ? input.isImportant
          ? 1
          : 0
        : existing.is_important;
      const expiresAt = has("expiresAt")
        ? optionalText(input.expiresAt)
        : existing.expires_at;
      const updatedBy = has("updatedBy")
        ? optionalText(input.updatedBy)
        : existing.updated_by;

      const hasRealChange =
        title !== existing.title ||
        content !== existing.content ||
        isImportant !== existing.is_important ||
        expiresAt !== existing.expires_at;

      if (!hasRealChange) {
        return getAnnouncementById(id);
      }

      connection
        .prepare(
          `UPDATE announcements
           SET title = ?, content = ?, is_important = ?, expires_at = ?,
               updated_by = ?, updated_at = ?
           WHERE id = ?`,
        )
        .run(
          title,
          content,
          isImportant,
          expiresAt,
          updatedBy,
          nowIso(),
          id,
        );

      return getAnnouncementById(id);
    },

    deleteAnnouncement(id) {
      if (!selectAnnouncementById.get(id)) {
        throw domainError(
          "ANNOUNCEMENT_NOT_FOUND",
          "Aviso não encontrado.",
        );
      }

      deleteAnnouncementStatement.run(id);
      return true;
    },
  };
}
