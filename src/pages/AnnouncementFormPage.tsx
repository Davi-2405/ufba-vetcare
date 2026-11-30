import { useEffect, useState, type FormEvent } from "react";
import {
  ApiError,
  createAnnouncement,
  fetchAnnouncement,
  updateAnnouncement,
} from "../lib/api";
import { Link, navigate, setFlash } from "../lib/navigation";
import type { AuthUser } from "../types/auth";
import "./UsersPage.css";

type AnnouncementFormPageProps = {
  user: AuthUser;
  mode: "create" | "edit";
  announcementId?: string;
};

type FormErrors = {
  title?: string;
  content?: string;
  expiresAt?: string;
};

function formatExplicitExpiryAsDate(value: string): string {
  const timestamp = Date.parse(value);

  if (!Number.isFinite(timestamp)) {
    return "";
  }

  const parts: Record<string, string> = {};
  const formatter = new Intl.DateTimeFormat("en-US", {
    timeZone: "America/Bahia",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  });

  for (const part of formatter.formatToParts(new Date(timestamp))) {
    if (part.type !== "literal") {
      parts[part.type] = part.value;
    }
  }

  return `${parts.year}-${parts.month}-${parts.day}`;
}

function normalizeExpiryForInput(value: string | null): string {
  if (!value) {
    return "";
  }

  if (/^\d{4}-\d{2}-\d{2}$/.test(value)) {
    return value;
  }

  return formatExplicitExpiryAsDate(value);
}

function isValidCivilDate(value: string): boolean {
  if (!value) {
    return true;
  }

  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(value);
  if (!match) {
    return false;
  }

  const [, year, month, day] = match;
  const yearNumber = Number(year);
  const monthNumber = Number(month);
  const dayNumber = Number(day);
  const date = new Date(
    Date.UTC(yearNumber, monthNumber - 1, dayNumber),
  );

  return (
    !Number.isNaN(date.getTime()) &&
    date.getUTCFullYear() === yearNumber &&
    date.getUTCMonth() === monthNumber - 1 &&
    date.getUTCDate() === dayNumber
  );
}

function todayInBahia(): string {
  const parts: Record<string, string> = {};
  const formatter = new Intl.DateTimeFormat("en-US", {
    timeZone: "America/Bahia",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  });

  for (const part of formatter.formatToParts(new Date())) {
    if (part.type !== "literal") {
      parts[part.type] = part.value;
    }
  }

  return `${parts.year}-${parts.month}-${parts.day}`;
}

export default function AnnouncementFormPage({
  user,
  mode,
  announcementId,
}: AnnouncementFormPageProps) {
  const isEdit = mode === "edit";
  const canManage = user.permissions.includes("announcements.manage");

  const [title, setTitle] = useState("");
  const [content, setContent] = useState("");
  const [isImportant, setIsImportant] = useState(false);
  const [expiresAt, setExpiresAt] = useState("");
  const [expiresAtDirty, setExpiresAtDirty] = useState(false);
  const [isLoadingData, setIsLoadingData] = useState(isEdit);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [errors, setErrors] = useState<FormErrors>({});
  const [submitError, setSubmitError] = useState<string | null>(null);

  useEffect(() => {
    if (!canManage) {
      setIsLoadingData(false);
      return;
    }

    if (!isEdit) {
      setIsLoadingData(false);
      return;
    }

    if (!announcementId) {
      setLoadError("Aviso não informado.");
      setIsLoadingData(false);
      return;
    }

    let isActive = true;
    setIsLoadingData(true);
    setLoadError(null);

    fetchAnnouncement(announcementId)
      .then((announcement) => {
        if (!isActive) {
          return;
        }

        setTitle(announcement.title);
        setContent(announcement.content);
        setIsImportant(announcement.isImportant);
        setExpiresAt(normalizeExpiryForInput(announcement.expiresAt));
        setExpiresAtDirty(false);
      })
      .catch((error) => {
        if (!isActive) {
          return;
        }

        setLoadError(
          error instanceof Error
            ? error.message
            : "Não foi possível carregar o aviso.",
        );
      })
      .finally(() => {
        if (isActive) {
          setIsLoadingData(false);
        }
      });

    return () => {
      isActive = false;
    };
  }, [announcementId, canManage, isEdit]);

  function clearError(field: keyof FormErrors) {
    setErrors((current) => {
      if (!current[field]) {
        return current;
      }

      const next = { ...current };
      delete next[field];
      return next;
    });
  }

  async function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();

    if (isSubmitting || isLoadingData || loadError) {
      return;
    }

    const nextErrors: FormErrors = {};
    const normalizedTitle = title.trim();
    const normalizedContent = content.trim();

    if (!normalizedTitle) {
      nextErrors.title = "Informe o título do aviso.";
    }

    if (!normalizedContent) {
      nextErrors.content = "Informe o conteúdo do aviso.";
    }

    if (!isValidCivilDate(expiresAt)) {
      nextErrors.expiresAt = "Informe uma data de validade válida.";
    } else if (
      expiresAtDirty &&
      expiresAt &&
      expiresAt < todayInBahia()
    ) {
      nextErrors.expiresAt =
        "A data de validade não pode estar no passado.";
    }

    setErrors(nextErrors);
    setSubmitError(null);

    if (Object.keys(nextErrors).length > 0) {
      return;
    }

    setIsSubmitting(true);

    try {
      if (isEdit && announcementId) {
        const input = {
          title: normalizedTitle,
          content: normalizedContent,
          isImportant,
          ...(expiresAtDirty
            ? { expiresAt: expiresAt ? expiresAt : null }
            : {}),
        };

        await updateAnnouncement(announcementId, input);
        setFlash("Aviso atualizado com sucesso.");
      } else {
        await createAnnouncement({
          title: normalizedTitle,
          content: normalizedContent,
          isImportant,
          expiresAt: expiresAt ? expiresAt : null,
        });
        setFlash("Aviso criado com sucesso.");
      }

      navigate("/avisos");
    } catch (error) {
      setSubmitError(
        error instanceof ApiError
          ? error.message
          : error instanceof Error
            ? error.message
            : "Não foi possível salvar o aviso.",
      );
    } finally {
      setIsSubmitting(false);
    }
  }

  if (!canManage) {
    return (
      <div className="user-form-page">
        <div className="users-error" role="alert">
          Você não tem permissão para gerenciar avisos.
        </div>
      </div>
    );
  }

  if (isLoadingData) {
    return (
      <div className="user-form-page">
        <Link className="back-link" to="/avisos">
          ← Voltar para avisos
        </Link>
        <section className="user-form-card">
          <div className="users-state" role="status">
            <strong>Carregando aviso...</strong>
          </div>
        </section>
      </div>
    );
  }

  if (loadError) {
    return (
      <div className="user-form-page">
        <Link className="back-link" to="/avisos">
          ← Voltar para avisos
        </Link>
        <div className="users-error" role="alert">
          {loadError}
        </div>
      </div>
    );
  }

  return (
    <div className="user-form-page">
      <Link className="back-link" to="/avisos">
        ← Voltar para avisos
      </Link>

      <section className="user-form-card" aria-labelledby="announcement-form-title">
        <header className="user-form-card__header">
          <h2 id="announcement-form-title">
            {isEdit ? "Editar aviso" : "Novo aviso"}
          </h2>
          <p>
            {isEdit
              ? "Atualize o conteúdo e a validade deste aviso."
              : "Publique uma comunicação interna para os usuários da clínica."}
          </p>
        </header>

        <form className="user-form" noValidate onSubmit={handleSubmit}>
          {submitError ? (
            <div className="form-alert" role="alert">
              {submitError}
            </div>
          ) : null}

          <div className="form-field form-field--full">
            <label htmlFor="announcement-title">Título</label>
            <input
              id="announcement-title"
              type="text"
              placeholder="Título do aviso"
              value={title}
              aria-invalid={Boolean(errors.title)}
              onChange={(event) => {
                setTitle(event.target.value);
                clearError("title");
              }}
            />
            {errors.title ? (
              <p className="form-error" role="alert">
                {errors.title}
              </p>
            ) : null}
          </div>

          <div className="form-field form-field--full">
            <label htmlFor="announcement-content">Conteúdo</label>
            <textarea
              id="announcement-content"
              rows={6}
              placeholder="Escreva o conteúdo do aviso"
              value={content}
              aria-invalid={Boolean(errors.content)}
              onChange={(event) => {
                setContent(event.target.value);
                clearError("content");
              }}
            />
            {errors.content ? (
              <p className="form-error" role="alert">
                {errors.content}
              </p>
            ) : null}
          </div>

          <div className="form-field">
            <label htmlFor="announcement-expires-at">Data de validade</label>
            <input
              id="announcement-expires-at"
              type="date"
              min={todayInBahia()}
              value={expiresAt}
              aria-invalid={Boolean(errors.expiresAt)}
              onChange={(event) => {
                setExpiresAt(event.target.value);
                setExpiresAtDirty(true);
                clearError("expiresAt");
              }}
            />
            <p className="form-hint">
              Deixe em branco para manter o aviso sem validade.
            </p>
            {errors.expiresAt ? (
              <p className="form-error" role="alert">
                {errors.expiresAt}
              </p>
            ) : null}
          </div>

          <div className="form-field">
            <fieldset className="announcements-important-field">
              <legend>Destaque</legend>
              <label className="announcements-important-option">
                <input
                  type="checkbox"
                  checked={isImportant}
                  onChange={(event) => setIsImportant(event.target.checked)}
                />
                <span>Marcar como importante</span>
              </label>
            </fieldset>
          </div>

          <div className="form-actions">
            <Link className="button button--ghost" to="/avisos">
              Cancelar
            </Link>
            <button
              className="button button--primary"
              type="submit"
              disabled={isSubmitting}
            >
              {isSubmitting
                ? isEdit
                  ? "Salvando..."
                  : "Criando..."
                : isEdit
                  ? "Salvar alterações"
                  : "Criar aviso"}
            </button>
          </div>
        </form>
      </section>
    </div>
  );
}
