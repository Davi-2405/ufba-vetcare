import { useEffect, useState } from "react";
import { PencilIcon, TrashIcon } from "../components/icons";
import {
  deleteAnnouncement,
  fetchAnnouncementsForManagement,
} from "../lib/api";
import { Link } from "../lib/navigation";
import { useFlashMessage } from "../lib/useFlashMessage";
import type { Announcement } from "../types/announcements";
import type { AuthUser } from "../types/auth";
import "./UsersPage.css";

type AnnouncementsListPageProps = {
  user: AuthUser;
};

function formatCivilDate(value: string): string {
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(value);

  if (!match) {
    return "Data indisponível";
  }

  const [, year, month, day] = match;
  const utcDate = new Date(
    Date.UTC(Number(year), Number(month) - 1, Number(day)),
  );

  if (
    Number.isNaN(utcDate.getTime()) ||
    utcDate.getUTCFullYear() !== Number(year) ||
    utcDate.getUTCMonth() !== Number(month) - 1 ||
    utcDate.getUTCDate() !== Number(day)
  ) {
    return "Data indisponível";
  }

  return new Intl.DateTimeFormat("pt-BR", {
    timeZone: "UTC",
    day: "2-digit",
    month: "2-digit",
    year: "numeric",
  }).format(utcDate);
}

function formatExpiry(value: string): string {
  const civilDate = /^(\d{4})-(\d{2})-(\d{2})$/.exec(value);

  if (civilDate) {
    return formatCivilDate(value);
  }

  const timestamp = Date.parse(value);

  if (!Number.isFinite(timestamp)) {
    return "Data indisponível";
  }

  return new Intl.DateTimeFormat("pt-BR", {
    timeZone: "America/Bahia",
    day: "2-digit",
    month: "2-digit",
    year: "numeric",
  }).format(new Date(timestamp));
}

function formatPublishedAt(value: string): string {
  const timestamp = Date.parse(value);

  if (!Number.isFinite(timestamp)) {
    return "Data indisponível";
  }

  return new Intl.DateTimeFormat("pt-BR", {
    timeZone: "America/Bahia",
    day: "2-digit",
    month: "2-digit",
    year: "numeric",
    hour: "2-digit",
    minute: "2-digit",
  }).format(new Date(timestamp));
}

function getAnnouncementStatus(announcement: Announcement): {
  label: "Ativo" | "Expirado" | "Sem validade";
  className: "active" | "expired" | "perpetual";
} {
  if (!announcement.expiresAt) {
    return { label: "Sem validade", className: "perpetual" };
  }

  const now = Date.now();
  const civilDate = /^(\d{4})-(\d{2})-(\d{2})$/.exec(
    announcement.expiresAt,
  );

  let expiresAt: number;

  if (civilDate) {
    const [, year, month, day] = civilDate;
    const civilUtc = new Date(
      Date.UTC(Number(year), Number(month) - 1, Number(day)),
    );

    if (
      Number.isNaN(civilUtc.getTime()) ||
      civilUtc.getUTCFullYear() !== Number(year) ||
      civilUtc.getUTCMonth() !== Number(month) - 1 ||
      civilUtc.getUTCDate() !== Number(day)
    ) {
      return { label: "Expirado", className: "expired" };
    }

    civilUtc.setUTCDate(civilUtc.getUTCDate() + 1);
    expiresAt = Date.parse(
      `${civilUtc.getUTCFullYear()}-${String(civilUtc.getUTCMonth() + 1).padStart(2, "0")}-${String(civilUtc.getUTCDate()).padStart(2, "0")}T00:00:00.000-03:00`,
    );
  } else {
    expiresAt = Date.parse(announcement.expiresAt);
  }

  if (!Number.isFinite(expiresAt)) {
    return { label: "Expirado", className: "expired" };
  }

  return expiresAt > now
    ? { label: "Ativo", className: "active" }
    : { label: "Expirado", className: "expired" };
}

export default function AnnouncementsListPage({
  user,
}: AnnouncementsListPageProps) {
  const canManage = user.permissions.includes("announcements.manage");
  const [announcements, setAnnouncements] = useState<Announcement[]>([]);
  const [isLoading, setIsLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [reloadToken, setReloadToken] = useState(0);
  const [actionError, setActionError] = useState<string | null>(null);
  const [deletingId, setDeletingId] = useState<string | null>(null);
  const [flash, setFlash] = useFlashMessage();

  useEffect(() => {
    if (!canManage) {
      setIsLoading(false);
      return;
    }

    let isActive = true;
    setIsLoading(true);
    setError(null);

    fetchAnnouncementsForManagement()
      .then((items) => {
        if (isActive) {
          setAnnouncements(items);
        }
      })
      .catch((loadError) => {
        if (isActive) {
          setError(
            loadError instanceof Error
              ? loadError.message
              : "Não foi possível carregar os avisos.",
          );
        }
      })
      .finally(() => {
        if (isActive) {
          setIsLoading(false);
        }
      });

    return () => {
      isActive = false;
    };
  }, [canManage, reloadToken]);

  async function handleDelete(announcement: Announcement) {
    if (
      deletingId ||
      !window.confirm(
        `Excluir o aviso "${announcement.title}"? Esta ação não pode ser desfeita.`,
      )
    ) {
      return;
    }

    setDeletingId(announcement.id);
    setActionError(null);

    try {
      await deleteAnnouncement(announcement.id);
      setFlash("Aviso excluído com sucesso.");
      setReloadToken((current) => current + 1);
    } catch (deleteError) {
      setActionError(
        deleteError instanceof Error
          ? deleteError.message
          : "Não foi possível excluir o aviso.",
      );
    } finally {
      setDeletingId(null);
    }
  }

  if (!canManage) {
    return (
      <div className="users-page">
        <div className="users-error" role="alert">
          Você não tem permissão para gerenciar avisos.
        </div>
      </div>
    );
  }

  const countLabel = isLoading
    ? "Carregando..."
    : `${announcements.length} ${
        announcements.length === 1 ? "aviso" : "avisos"
      }`;

  return (
    <div className="users-page announcements-page">
      <header className="users-page__header">
        <div>
          <p className="users-page__eyebrow">Comunicação interna</p>
          <p className="users-page__description">
            Gerencie os avisos exibidos aos usuários da clínica.
          </p>
        </div>
      </header>

      {actionError ? (
        <div className="users-error" role="alert">
          {actionError}
          <div>
            <button
              className="users-error__retry"
              type="button"
              onClick={() => setActionError(null)}
            >
              Fechar
            </button>
          </div>
        </div>
      ) : null}

      {flash ? (
        <div className="users-flash" role="status">
          <span>{flash}</span>
          <button
            className="users-flash__close"
            type="button"
            aria-label="Fechar mensagem"
            onClick={() => setFlash(null)}
          >
            ×
          </button>
        </div>
      ) : null}

      <section className="users-card" aria-busy={isLoading}>
        <header className="users-card__header">
          <h2>Gestão de avisos</h2>
          <span className="users-count">{countLabel}</span>
        </header>

        {error ? (
          <div className="users-error" role="alert">
            {error}
            <div>
              <button
                className="users-error__retry"
                type="button"
                onClick={() => setReloadToken((current) => current + 1)}
              >
                Tentar novamente
              </button>
            </div>
          </div>
        ) : isLoading ? (
          <div className="users-state" role="status">
            <strong>Carregando avisos...</strong>
          </div>
        ) : announcements.length === 0 ? (
          <div className="users-state">
            <strong>Nenhum aviso cadastrado.</strong>
            <p>Crie o primeiro aviso da clínica.</p>
          </div>
        ) : (
          <div className="users-table-wrap">
            <table className="users-table">
              <thead>
                <tr>
                  <th scope="col">Aviso</th>
                  <th scope="col">Tipo</th>
                  <th scope="col">Situação</th>
                  <th scope="col">Publicado em</th>
                  <th scope="col">Validade</th>
                  <th scope="col" className="users-table__actions">
                    Ações
                  </th>
                </tr>
              </thead>
              <tbody>
                {announcements.map((announcement) => {
                  const status = getAnnouncementStatus(announcement);
                  const contentPreview =
                    announcement.content.length > 120
                      ? `${announcement.content.slice(0, 120)}...`
                      : announcement.content;

                  return (
                    <tr key={announcement.id}>
                      <td>
                        <div className="announcements-title-cell">
                          <strong>{announcement.title}</strong>
                          <span>{contentPreview}</span>
                        </div>
                      </td>
                      <td>
                        <span
                          className={`announcements-importance announcements-importance--${announcement.isImportant ? "important" : "common"}`}
                        >
                          {announcement.isImportant ? "Importante" : "Comum"}
                        </span>
                      </td>
                      <td>
                        <span
                          className={`announcements-status announcements-status--${status.className}`}
                        >
                          <span
                            className="announcements-status__dot"
                            aria-hidden="true"
                          />
                          {status.label}
                        </span>
                      </td>
                      <td>{formatPublishedAt(announcement.createdAt)}</td>
                      <td>
                        {announcement.expiresAt
                          ? formatExpiry(announcement.expiresAt)
                          : "Sem validade"}
                      </td>
                      <td className="users-table__actions">
                        <div className="user-row-actions">
                          <Link
                            className="user-edit-button"
                            to={`/avisos/${announcement.id}/editar`}
                            aria-label={`Editar ${announcement.title}`}
                          >
                            <PencilIcon />
                            <span>Editar</span>
                          </Link>
                          <button
                            className="user-delete-button"
                            type="button"
                            disabled={deletingId === announcement.id}
                            aria-label={`Excluir ${announcement.title}`}
                            onClick={() => handleDelete(announcement)}
                          >
                            <TrashIcon />
                            <span>
                              {deletingId === announcement.id
                                ? "Excluindo..."
                                : "Excluir"}
                            </span>
                          </button>
                        </div>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
      </section>

      <Link className="users-fab" to="/avisos/novo">
        <span className="users-fab__icon" aria-hidden="true">+</span>
        <span>Novo aviso</span>
      </Link>
    </div>
  );
}
