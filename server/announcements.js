import { domainError } from "./db/helpers.js";

function normalizeClock(now) {
  if (typeof now === "function") {
    return now();
  }

  return now;
}

const BAHIA_TIME_ZONE = "America/Bahia";
const bahiaPartsFormatter = new Intl.DateTimeFormat("en-US", {
  timeZone: BAHIA_TIME_ZONE,
  year: "numeric",
  month: "2-digit",
  day: "2-digit",
  hour: "2-digit",
  minute: "2-digit",
  second: "2-digit",
  hourCycle: "h23",
});

function civilDateInBahia(now) {
  const date = now instanceof Date ? now : new Date(now);
  const parts = {};

  for (const part of bahiaPartsFormatter.formatToParts(date)) {
    if (part.type !== "literal") {
      parts[part.type] = part.value;
    }
  }

  return `${parts.year}-${parts.month}-${parts.day}`;
}

function assertExpiryNotPast(value, now) {
  if (value === null || value === undefined) {
    return;
  }

  if (/^\d{4}-\d{2}-\d{2}$/.test(value)) {
    if (value < civilDateInBahia(now)) {
      throw domainError(
        "INVALID_EXPIRES_AT",
        "A data de validade não pode estar no passado.",
      );
    }
    return;
  }

  const expiresAt = Date.parse(value);
  const current = now instanceof Date ? now : new Date(now);

  if (
    Number.isFinite(expiresAt) &&
    expiresAt < current.getTime()
  ) {
    throw domainError(
      "INVALID_EXPIRES_AT",
      "O horário de validade não pode estar no passado.",
    );
  }
}

function bahiaLocalNextDayStartToUtc(year, month, day) {
  const probeUtc = Date.UTC(year, month - 1, day, 12, 0, 0, 0);
  const parts = {};

  for (const part of bahiaPartsFormatter.formatToParts(
    new Date(probeUtc),
  )) {
    if (part.type !== "literal") {
      parts[part.type] = Number(part.value);
    }
  }

  const representedUtc = Date.UTC(
    parts.year,
    parts.month - 1,
    parts.day,
    parts.hour,
    parts.minute,
    parts.second,
  );
  const offset = representedUtc - probeUtc;
  const nextDayUtc = Date.UTC(year, month - 1, day + 1, 0, 0, 0, 0);
  const nextDayStartUtc = nextDayUtc - offset;

  return new Date(nextDayStartUtc).toISOString();
}

export function normalizeExpiresAt(value) {
  if (value === null || value === undefined) {
    return null;
  }

  if (typeof value !== "string") {
    throw domainError(
      "INVALID_EXPIRES_AT",
      "A data de validade deve ser uma data ISO 8601 válida.",
    );
  }

  const text = value.trim();

  if (!text) {
    return null;
  }

  const dateMatch = text.match(/^(\d{4})-(\d{2})-(\d{2})$/);
  if (dateMatch) {
    const [, year, month, day] = dateMatch;
    const yearNumber = Number(year);
    const monthNumber = Number(month);
    const dayNumber = Number(day);
    const date = new Date(
      Date.UTC(yearNumber, monthNumber - 1, dayNumber),
    );

    if (
      Number.isNaN(date.getTime()) ||
      date.getUTCFullYear() !== yearNumber ||
      date.getUTCMonth() !== monthNumber - 1 ||
      date.getUTCDate() !== dayNumber
    ) {
      throw domainError(
        "INVALID_EXPIRES_AT",
        "A data de validade deve ser válida.",
      );
    }

    return text;
  }

  const isoMatch = text.match(
    /^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2}):(\d{2})(?:\.(\d{1,3}))?(Z|[+-]\d{2}:?\d{2})$/,
  );

  if (!isoMatch) {
    throw domainError(
      "INVALID_EXPIRES_AT",
      "A data de validade deve ser uma data ISO 8601 válida.",
    );
  }

  const [, year, month, day, hour, minute, second, , zone] = isoMatch;
  const yearNumber = Number(year);
  const monthNumber = Number(month);
  const dayNumber = Number(day);
  const hourNumber = Number(hour);
  const minuteNumber = Number(minute);
  const secondNumber = Number(second);
  const date = new Date(
    Date.UTC(yearNumber, monthNumber - 1, dayNumber),
  );

  if (
    Number.isNaN(date.getTime()) ||
    date.getUTCFullYear() !== yearNumber ||
    date.getUTCMonth() !== monthNumber - 1 ||
    date.getUTCDate() !== dayNumber ||
    hourNumber > 23 ||
    minuteNumber > 59 ||
    secondNumber > 59 ||
    (zone !== "Z" &&
      (Number(zone.slice(1, 3)) > 23 ||
        Number(zone.slice(-2)) > 59))
  ) {
    throw domainError(
      "INVALID_EXPIRES_AT",
      "A data de validade deve ser válida.",
    );
  }

  const timestamp = Date.parse(text);
  if (!Number.isFinite(timestamp)) {
    throw domainError(
      "INVALID_EXPIRES_AT",
      "A data de validade deve ser válida.",
    );
  }

  return new Date(timestamp).toISOString();
}

export function createAnnouncementsBusiness({
  database,
  now = () => new Date(),
}) {
  function currentTime(overrides) {
    const value = normalizeClock(
      overrides?.now === undefined ? now : overrides.now,
    );
    const date = value instanceof Date ? value : new Date(value);

    if (Number.isNaN(date.getTime())) {
      throw domainError(
        "INVALID_CURRENT_TIME",
        "A hora atual para validação é inválida.",
      );
    }

    return date;
  }

  return {
    createAnnouncement(input = {}, actorId = null) {
      if (typeof input.title !== "string") {
        throw domainError(
          "INVALID_ANNOUNCEMENT_TITLE",
          "O título do aviso deve ser uma string.",
        );
      }

      if (typeof input.content !== "string") {
        throw domainError(
          "INVALID_ANNOUNCEMENT_CONTENT",
          "O conteúdo do aviso deve ser uma string.",
        );
      }

      const title = input.title.trim();
      const content = input.content.trim();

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
        Object.prototype.hasOwnProperty.call(input, "isImportant") &&
        typeof input.isImportant !== "boolean"
      ) {
        throw domainError(
          "INVALID_ANNOUNCEMENT_IMPORTANCE",
          "A importância do aviso deve ser verdadeira ou falsa.",
        );
      }

      const expiresAt = normalizeExpiresAt(input.expiresAt);
      assertExpiryNotPast(expiresAt, currentTime());

      return database.createAnnouncement({
        title,
        content,
        isImportant: input.isImportant ?? false,
        expiresAt,
        createdBy: actorId,
        updatedBy: actorId,
      });
    },

    getAnnouncementById(id) {
      return database.getAnnouncementById(id);
    },

    listAvailableAnnouncements(options = {}) {
      const current = currentTime(options);
      const timestamp = current.getTime();

      return database.listAnnouncements().filter((announcement) => {
        if (announcement.expiresAt === null) {
          return true;
        }

        const civilMatch = /^(\d{4})-(\d{2})-(\d{2})$/.exec(
          announcement.expiresAt,
        );

        if (civilMatch) {
          const [, year, month, day] = civilMatch;
          const nextDayStart = bahiaLocalNextDayStartToUtc(
            Number(year),
            Number(month),
            Number(day),
          );
          const expiresAt = Date.parse(nextDayStart);
          return Number.isFinite(expiresAt) && expiresAt > timestamp;
        }

        const expiresAt = Date.parse(announcement.expiresAt);
        return Number.isFinite(expiresAt) && expiresAt > timestamp;
      });
    },

    listAnnouncementsForAdmin() {
      return database.listAnnouncements();
    },

    updateAnnouncement(id, input = {}, actorId = null) {
      const updates = {};
      const existing = database.getAnnouncementById(id);

      if (!existing) {
        throw domainError(
          "ANNOUNCEMENT_NOT_FOUND",
          "Aviso não encontrado.",
        );
      }

      if (Object.prototype.hasOwnProperty.call(input, "title")) {
        if (typeof input.title !== "string") {
          throw domainError(
            "INVALID_ANNOUNCEMENT_TITLE",
            "O título do aviso deve ser uma string.",
          );
        }

        updates.title = input.title.trim();

        if (!updates.title) {
          throw domainError(
            "INVALID_ANNOUNCEMENT_TITLE",
            "O título do aviso é obrigatório.",
          );
        }
      }

      if (Object.prototype.hasOwnProperty.call(input, "content")) {
        if (typeof input.content !== "string") {
          throw domainError(
            "INVALID_ANNOUNCEMENT_CONTENT",
            "O conteúdo do aviso deve ser uma string.",
          );
        }

        updates.content = input.content.trim();

        if (!updates.content) {
          throw domainError(
            "INVALID_ANNOUNCEMENT_CONTENT",
            "O conteúdo do aviso é obrigatório.",
          );
        }
      }

      if (Object.prototype.hasOwnProperty.call(input, "isImportant")) {
        if (typeof input.isImportant !== "boolean") {
          throw domainError(
            "INVALID_ANNOUNCEMENT_IMPORTANCE",
            "A importância do aviso deve ser verdadeira ou falsa.",
          );
        }
        updates.isImportant = input.isImportant;
      }

      if (Object.prototype.hasOwnProperty.call(input, "expiresAt")) {
        const expiresAt = normalizeExpiresAt(input.expiresAt);
        const existingExpiresAt = normalizeExpiresAt(existing.expiresAt);

        if (expiresAt !== existingExpiresAt) {
          assertExpiryNotPast(expiresAt, currentTime());
        }
        updates.expiresAt = expiresAt;
      }

      updates.updatedBy = actorId;

      return database.updateAnnouncement(id, updates);
    },

    deleteAnnouncement(id) {
      return database.deleteAnnouncement(id);
    },
  };
}

export const createAnnouncementsDomain = createAnnouncementsBusiness;
