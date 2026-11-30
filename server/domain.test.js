import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test, { after, before } from "node:test";
import { openDatabase } from "./database.js";
import {
  createAnnouncementsBusiness,
  normalizeExpiresAt,
} from "./announcements.js";

let tempDir;
let database;

before(async () => {
  tempDir = mkdtempSync(join(tmpdir(), "vetcare-domain-test-"));
  database = await openDatabase({
    filename: join(tempDir, "domain.db"),
    adminEmail: "admin@vetcare.com",
    adminName: "Administrador de Teste",
    adminPassword: "SenhaAdmin123!",
  });
});

after(() => {
  database.close();
  rmSync(tempDir, { recursive: true, force: true });
});

function createNotificationUser() {
  const id = randomUUID();
  const timestamp = new Date().toISOString();

  database.connection
    .prepare(
      `INSERT INTO users
         (id, name, email, password_hash, is_active, created_at, updated_at)
       VALUES (?, ?, ?, ?, 1, ?, ?)`,
    )
    .run(id, `Usuário ${id}`, `${id}@example.com`, "test-hash", timestamp, timestamp);

  return id;
}

function insertNotification(connection, userId, overrides = {}) {
  const notification = {
    id: randomUUID(),
    eventType: "appointment_created",
    appointmentId: null,
    title: "Novo agendamento",
    description: "Agendamento de teste.",
    createdAt: new Date().toISOString(),
    readAt: null,
    ...overrides,
  };

  connection
    .prepare(
      `INSERT INTO notifications
         (id, user_id, event_type, appointment_id, title, description,
          created_at, read_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
    )
    .run(
      notification.id,
      userId,
      notification.eventType,
      notification.appointmentId,
      notification.title,
      notification.description,
      notification.createdAt,
      notification.readAt,
    );

  return notification;
}

test("schema cria tutores, animais e vínculo com o tutor", () => {
  const tables = database.connection
    .prepare(
      `SELECT name
       FROM sqlite_master
       WHERE type = 'table' AND name IN ('tutors', 'animals')
       ORDER BY name`,
    )
    .all()
    .map((row) => row.name);

  assert.deepEqual(tables, ["animals", "tutors"]);

  const foreignKeys = database.connection
    .prepare("PRAGMA foreign_key_list(animals)")
    .all();

  assert.ok(
    foreignKeys.some(
      (foreignKey) =>
        foreignKey.table === "tutors" &&
        foreignKey.from === "tutor_id" &&
        foreignKey.on_delete === "RESTRICT",
    ),
  );
});

test("schema cria notificações associadas a usuário e agendamento", () => {
  const columns = database.connection
    .prepare("PRAGMA table_info(notifications)")
    .all();

  assert.deepEqual(
    columns.map((column) => column.name),
    [
      "id",
      "user_id",
      "event_type",
      "appointment_id",
      "title",
      "description",
      "created_at",
      "read_at",
    ],
  );
  assert.equal(columns.find((column) => column.name === "user_id").notnull, 1);
  assert.equal(columns.find((column) => column.name === "read_at").notnull, 0);

  const foreignKeys = database.connection
    .prepare("PRAGMA foreign_key_list(notifications)")
    .all();

  assert.ok(
    foreignKeys.some(
      (foreignKey) =>
        foreignKey.table === "users" &&
        foreignKey.from === "user_id" &&
        foreignKey.on_delete === "CASCADE",
    ),
  );
  assert.ok(
    foreignKeys.some(
      (foreignKey) =>
        foreignKey.table === "appointments" &&
        foreignKey.from === "appointment_id" &&
        foreignKey.on_delete === "SET NULL",
    ),
  );

  const indexes = database.connection
    .prepare("PRAGMA index_list(notifications)")
    .all()
    .map((index) => index.name);

  assert.ok(indexes.includes("idx_notifications_user_created_at"));
  assert.ok(indexes.includes("idx_notifications_user_read_at"));
});

test("repositório lista e conta notificações somente do usuário solicitado", () => {
  const firstUserId = createNotificationUser();
  const secondUserId = createNotificationUser();
  const older = insertNotification(database.connection, firstUserId, {
    createdAt: "2026-01-01T10:00:00.000Z",
  });
  const newer = insertNotification(database.connection, firstUserId, {
    createdAt: "2026-01-02T10:00:00.000Z",
  });
  const read = insertNotification(database.connection, firstUserId, {
    createdAt: "2026-01-03T10:00:00.000Z",
    readAt: "2026-01-03T11:00:00.000Z",
  });
  insertNotification(database.connection, secondUserId);

  const notifications = database.listNotifications(firstUserId);

  assert.deepEqual(
    notifications.map((notification) => notification.id),
    [read.id, newer.id, older.id],
  );
  assert.equal(notifications[0].userId, firstUserId);
  assert.equal(notifications[0].readAt, read.readAt);
  assert.equal(database.countUnreadNotifications(firstUserId), 2);
  assert.equal(database.listNotifications(secondUserId).length, 1);
  assert.equal(database.countUnreadNotifications(secondUserId), 1);
});

test("marcação individual respeita o usuário e é idempotente", () => {
  const firstUserId = createNotificationUser();
  const secondUserId = createNotificationUser();
  const ownNotification = insertNotification(database.connection, firstUserId);
  const otherNotification = insertNotification(database.connection, secondUserId);

  assert.equal(
    database.markNotificationAsRead(firstUserId, otherNotification.id),
    null,
  );
  assert.equal(database.countUnreadNotifications(secondUserId), 1);

  const marked = database.markNotificationAsRead(firstUserId, ownNotification.id);

  assert.equal(marked.id, ownNotification.id);
  assert.equal(marked.userId, firstUserId);
  assert.ok(marked.readAt);
  assert.equal(database.countUnreadNotifications(firstUserId), 0);
  assert.equal(
    database.markNotificationAsRead(firstUserId, ownNotification.id).readAt,
    marked.readAt,
  );
});

test("marcação em lote atualiza somente notificações não lidas do usuário", () => {
  const firstUserId = createNotificationUser();
  const secondUserId = createNotificationUser();
  insertNotification(database.connection, firstUserId);
  insertNotification(database.connection, firstUserId);
  insertNotification(database.connection, firstUserId, {
    readAt: "2026-01-03T11:00:00.000Z",
  });
  insertNotification(database.connection, secondUserId);

  assert.equal(database.markAllNotificationsAsRead(firstUserId), 2);
  assert.equal(database.countUnreadNotifications(firstUserId), 0);
  assert.equal(database.countUnreadNotifications(secondUserId), 1);
  assert.equal(database.markAllNotificationsAsRead(firstUserId), 0);
});

test("estado de leitura persiste após reabrir a conexão", async () => {
  const filename = join(tempDir, "notifications-persistence.db");
  const options = {
    filename,
    adminEmail: "notifications-admin@vetcare.com",
    adminName: "Administrador de Notificações",
    adminPassword: "SenhaAdmin123!",
  };
  let reopenedDatabase = await openDatabase(options);

  try {
    const user = reopenedDatabase.getUserAuthByEmail(options.adminEmail);
    const notification = insertNotification(
      reopenedDatabase.connection,
      user.id,
    );
    const marked = reopenedDatabase.markNotificationAsRead(
      user.id,
      notification.id,
    );

    assert.ok(marked.readAt);
    reopenedDatabase.close();
    reopenedDatabase = await openDatabase(options);

    const persisted = reopenedDatabase.listNotifications(user.id);
    assert.equal(persisted.length, 1);
    assert.equal(persisted[0].id, notification.id);
    assert.equal(persisted[0].readAt, marked.readAt);
    assert.equal(reopenedDatabase.countUnreadNotifications(user.id), 0);
  } finally {
    reopenedDatabase.close();
  }
});

test("cadastra, consulta, filtra e atualiza tutores", () => {
  const tutor = database.createTutor({
    name: "Mariana Souza",
    cpf: "123.456.789-00",
    email: "mariana@example.com",
    phone: "(71) 99999-0000",
    address: "Salvador, BA",
    notes: "Prefere contato por WhatsApp.",
  });

  assert.ok(tutor.id);
  assert.equal(tutor.name, "Mariana Souza");
  assert.equal(tutor.cpf, "123.456.789-00");
  assert.equal(tutor.animalCount, 0);
  assert.equal(tutor.isActive, true);

  assert.equal(database.getTutorById(tutor.id)?.email, "mariana@example.com");
  assert.equal(database.listTutors({ q: "mariana" }).length, 1);
  assert.equal(database.listTutors({ q: "123.456" }).length, 1);
  assert.equal(database.listTutors({ q: "99999" }).length, 1);

  assert.throws(
    () =>
      database.createTutor({
        name: "Outro Tutor",
        cpf: "123.456.789-00",
      }),
    (error) => error.code === "CPF_IN_USE",
  );

  const updated = database.updateTutor(tutor.id, {
    phone: "(71) 98888-1111",
    notes: "",
    isActive: false,
  });

  assert.equal(updated.phone, "(71) 98888-1111");
  assert.equal(updated.notes, null);
  assert.equal(updated.isActive, false);
  assert.equal(database.listTutors({ isActive: false }).length, 1);

  const temporary = database.createTutor({
    name: "Tutor Temporário",
    cpf: "987.654.321-00",
  });

  assert.equal(database.deleteTutor(temporary.id), true);
  assert.equal(database.getTutorById(temporary.id), null);

  assert.throws(
    () => database.deleteTutor("tutor-inexistente"),
    (error) => error.code === "TUTOR_NOT_FOUND",
  );
});

test("cadastra animais vinculados, atualiza e respeita integridade", () => {
  const tutor = database.listTutors({ q: "Mariana" })[0];
  assert.ok(tutor);

  const animal = database.createAnimal({
    tutorId: tutor.id,
    name: "Thor",
    species: "Cão",
    breed: "Golden Retriever",
    sex: "male",
    birthDate: "2022-05-10",
    notes: "Alergia a frango.",
  });

  assert.ok(animal.id);
  assert.equal(animal.tutorId, tutor.id);
  assert.equal(animal.tutorName, "Mariana Souza");
  assert.equal(animal.sex, "male");
  assert.equal(animal.birthDate, "2022-05-10");

  assert.equal(database.getTutorById(tutor.id)?.animalCount, 1);
  assert.equal(database.listAnimals({ q: "thor" }).length, 1);
  assert.equal(database.listAnimals({ q: "retriever" }).length, 1);
  assert.equal(database.listAnimals({ tutorId: tutor.id }).length, 1);
  assert.equal(database.listAnimals({ species: "cão" }).length, 1);

  assert.throws(
    () =>
      database.createAnimal({
        tutorId: "tutor-inexistente",
        name: "Mia",
        species: "Gato",
      }),
    (error) => error.code === "TUTOR_NOT_FOUND",
  );

  assert.throws(
    () =>
      database.createAnimal({
        tutorId: tutor.id,
        name: "Mia",
        species: "Gato",
        sex: "desconhecido",
      }),
    (error) => error.code === "INVALID_SEX",
  );

  assert.throws(
    () =>
      database.createAnimal({
        tutorId: tutor.id,
        name: "Mia",
        species: "Gato",
        birthDate: "31/12/2020",
      }),
    (error) => error.code === "INVALID_BIRTH_DATE",
  );

  const updated = database.updateAnimal(animal.id, {
    name: "Thor II",
    breed: "SRD",
    sex: "female",
    isActive: false,
  });

  assert.equal(updated.name, "Thor II");
  assert.equal(updated.breed, "SRD");
  assert.equal(updated.sex, "female");
  assert.equal(updated.isActive, false);
  assert.equal(database.listAnimals({ isActive: false }).length, 1);

  assert.throws(
    () => database.deleteTutor(tutor.id),
    (error) => error.code === "TUTOR_HAS_ANIMALS",
  );

  assert.equal(database.deleteAnimal(animal.id), true);
  assert.equal(database.getAnimalById(animal.id), null);
  assert.equal(database.deleteTutor(tutor.id), true);
  assert.equal(database.getTutorById(tutor.id), null);

  assert.throws(
    () => database.deleteAnimal(animal.id),
    (error) => error.code === "ANIMAL_NOT_FOUND",
  );
});

test("dashboard da clínica resume indicadores, consultas e espécies", async () => {
  const now = new Date();
  const monthDate = new Date(now.getFullYear(), now.getMonth() + 2, 1);
  const month = `${monthDate.getFullYear()}-${String(
    monthDate.getMonth() + 1,
  ).padStart(2, "0")}`;
  const baseline = database.getClinicDashboard({ month, now });
  const tutor = database.createTutor({ name: "Tutor do Dashboard" });
  const inactiveTutor = database.createTutor({
    name: "Tutor Inativo do Dashboard",
    isActive: false,
  });
  const animal = database.createAnimal({
    tutorId: tutor.id,
    name: "Animal do Dashboard",
    species: "Cão",
  });
  database.createAnimal({
    tutorId: inactiveTutor.id,
    name: "Animal Inativo do Dashboard",
    species: "Gato",
    isActive: false,
  });
  const veterinarian = await database.createUser({
    name: "Veterinário do Dashboard",
    email: "dashboard.vet@vetcare.com",
    password: "SenhaVet123!",
    roleSlugs: ["veterinario"],
  });
  const createAppointment = (type, day) =>
    database.createAppointment({
      animalId: animal.id,
      veterinarianId: veterinarian.id,
      type,
      scheduledAt: new Date(
        monthDate.getFullYear(),
        monthDate.getMonth(),
        day,
        9,
      ).toISOString(),
      durationMinutes: 30,
    });

  createAppointment("consultation", 2);
  database.cancelAppointment(createAppointment("consultation", 3).id);
  createAppointment("vaccination", 4);
  database.cancelAppointment(createAppointment("vaccination", 5).id);
  database.createAppointment({
    animalId: animal.id,
    veterinarianId: veterinarian.id,
    type: "vaccination",
    scheduledAt: new Date(now.getTime() - 24 * 60 * 60 * 1000).toISOString(),
    durationMinutes: 30,
  });

  const dashboard = database.getClinicDashboard({ month, now });

  assert.equal(
    dashboard.metrics.activePatients,
    baseline.metrics.activePatients + 1,
  );
  assert.equal(
    dashboard.metrics.activeTutors,
    baseline.metrics.activeTutors + 1,
  );
  assert.equal(
    dashboard.metrics.consultationsThisMonth,
    baseline.metrics.consultationsThisMonth + 1,
  );
  assert.equal(
    dashboard.metrics.pendingVaccinations,
    baseline.metrics.pendingVaccinations + 1,
  );
  assert.equal(dashboard.monthlyConsultations.length, 10);
  assert.equal(
    dashboard.monthlyConsultations.find((item) => item.month === month).count,
    baseline.monthlyConsultations.find((item) => item.month === month).count +
      1,
  );
  assert.equal(
    dashboard.speciesDistribution.find((item) => item.species === "Cão").count,
    (baseline.speciesDistribution.find((item) => item.species === "Cão")
      ?.count ?? 0) + 1,
  );
  assert.throws(
    () => database.getClinicDashboard({ month: "2030-13", now }),
    (error) => error.code === "INVALID_DASHBOARD_QUERY",
  );
});

test("migrations são versionadas e idempotentes", async () => {
  const filename = join(tempDir, "migrations.db");
  const options = {
    filename,
    adminEmail: "admin@vetcare.com",
    adminName: "Administrador de Teste",
    adminPassword: "SenhaAdmin123!",
  };
  const first = await openDatabase(options);
  const firstVersion = first.connection
    .prepare("PRAGMA user_version")
    .get().user_version;

  assert.ok(firstVersion >= 5);
  const migrationSql = readFileSync(
    new URL("./db/migrations/005_notifications.sql", import.meta.url),
    "utf8",
  );
  assert.doesNotThrow(() => first.connection.exec(migrationSql));
  assert.doesNotThrow(() => first.connection.exec(migrationSql));
  first.close();

  const second = await openDatabase(options);
  const secondVersion = second.connection
    .prepare("PRAGMA user_version")
    .get().user_version;

  assert.equal(secondVersion, firstVersion);
  second.close();
});

test("repositório mantém CRUD e ordenação de avisos", () => {
  const authorId = randomUUID();
  const updaterId = randomUUID();
  const timestamp = new Date().toISOString();

  for (const [id, name, email] of [
    [authorId, "Autor do Aviso", "autor-aviso@example.com"],
    [updaterId, "Atualizador do Aviso", "atualizador-aviso@example.com"],
  ]) {
    database.connection
      .prepare(
        `INSERT INTO users
           (id, name, email, password_hash, is_active, created_at, updated_at)
         VALUES (?, ?, ?, ?, 1, ?, ?)`,
      )
      .run(id, name, email, "test-hash", timestamp, timestamp);
  }

  const created = database.createAnnouncement({
    title: " Aviso importante ",
    content: " Conteúdo do aviso ",
    isImportant: true,
    expiresAt: null,
    createdBy: authorId,
    updatedBy: authorId,
  });

  assert.equal(created.title, "Aviso importante");
  assert.equal(created.content, "Conteúdo do aviso");
  assert.equal(created.isImportant, true);
  assert.equal(created.expiresAt, null);
  assert.equal(created.createdBy, authorId);
  assert.equal(created.updatedBy, authorId);

  const found = database.getAnnouncementById(created.id);
  assert.deepEqual(found, created);

  const oldImportantId = randomUUID();
  database.connection
    .prepare(
      `INSERT INTO announcements
         (id, title, content, is_important, expires_at,
          created_by, updated_by, created_at, updated_at)
       VALUES (?, ?, ?, ?, NULL, NULL, NULL, ?, ?)`,
    )
    .run(
      oldImportantId,
      "Aviso antigo importante",
      "Conteúdo antigo",
      1,
      "2026-01-01T10:00:00.000Z",
      "2026-01-01T10:00:00.000Z",
    );
  const recentNormalId = randomUUID();
  database.connection
    .prepare(
      `INSERT INTO announcements
         (id, title, content, is_important, expires_at,
          created_by, updated_by, created_at, updated_at)
       VALUES (?, ?, ?, ?, NULL, NULL, NULL, ?, ?)`,
    )
    .run(
      recentNormalId,
      "Aviso recente normal",
      "Conteúdo recente",
      0,
      "2026-02-01T10:00:00.000Z",
      "2026-02-01T10:00:00.000Z",
    );

  const listed = database.listAnnouncements();
  const importantIds = listed
    .filter((item) => item.isImportant)
    .map((item) => item.id);

  assert.equal(importantIds[0], created.id);
  assert.equal(importantIds[1], oldImportantId);
  assert.equal(listed.find((item) => item.id === recentNormalId).expiresAt, null);

  const updated = database.updateAnnouncement(created.id, {
    title: "Aviso atualizado",
    isImportant: false,
    expiresAt: "2026-12-31T23:59:59.000Z",
    updatedBy: updaterId,
  });

  assert.equal(updated.title, "Aviso atualizado");
  assert.equal(updated.content, "Conteúdo do aviso");
  assert.equal(updated.isImportant, false);
  assert.equal(updated.expiresAt, "2026-12-31T23:59:59.000Z");
  assert.equal(updated.createdBy, authorId);
  assert.equal(updated.updatedBy, updaterId);

  assert.equal(database.deleteAnnouncement(created.id), true);
  assert.equal(database.getAnnouncementById(created.id), null);
  assert.throws(
    () => database.deleteAnnouncement(created.id),
    (error) => error.code === "ANNOUNCEMENT_NOT_FOUND",
  );
});

test("repositório não atualiza auditoria sem alteração real", () => {
  const authorId = randomUUID();
  const updaterId = randomUUID();
  const timestamp = "2026-01-01T10:00:00.000Z";

  for (const [id, name, email] of [
    [authorId, "Autor Sem Alteração", "autor-sem-alteracao@example.com"],
    [updaterId, "Atualizador Sem Alteração", "atualizador-sem-alteracao@example.com"],
  ]) {
    database.connection
      .prepare(
        `INSERT INTO users
           (id, name, email, password_hash, is_active, created_at, updated_at)
         VALUES (?, ?, ?, ?, 1, ?, ?)`,
      )
      .run(id, name, email, "test-hash", timestamp, timestamp);
  }

  const announcement = database.createAnnouncement({
    title: "Aviso original",
    content: "Conteúdo original",
    isImportant: false,
    expiresAt: null,
    createdBy: authorId,
    updatedBy: authorId,
  });

  const afterEmptyPatch = database.updateAnnouncement(announcement.id, {});
  assert.equal(afterEmptyPatch.updatedAt, announcement.updatedAt);
  assert.equal(afterEmptyPatch.updatedBy, authorId);

  const afterSameValues = database.updateAnnouncement(announcement.id, {
    title: "Aviso original",
    content: "Conteúdo original",
    isImportant: false,
    expiresAt: null,
  });
  assert.equal(afterSameValues.updatedAt, announcement.updatedAt);
  assert.equal(afterSameValues.updatedBy, authorId);

  const afterWhitespaceChange = database.updateAnnouncement(announcement.id, {
    title: " Aviso original ",
  });
  assert.equal(afterWhitespaceChange.updatedAt, announcement.updatedAt);
  assert.equal(afterWhitespaceChange.updatedBy, authorId);

  database.connection
    .prepare(
      `UPDATE announcements
       SET created_at = ?, updated_at = ?
       WHERE id = ?`,
    )
    .run(timestamp, timestamp, announcement.id);

  const afterRealChange = database.updateAnnouncement(announcement.id, {
    title: "Aviso alterado",
    updatedBy: updaterId,
  });
  assert.notEqual(afterRealChange.updatedAt, timestamp);
  assert.equal(afterRealChange.updatedBy, updaterId);
  assert.equal(afterRealChange.content, "Conteúdo original");

  assert.throws(
    () => database.updateAnnouncement("aviso-inexistente", {}),
    (error) => error.code === "ANNOUNCEMENT_NOT_FOUND",
  );
});

test("lógica de negócio valida avisos e data de validade", () => {
  const business = createAnnouncementsBusiness({
    database,
    now: "2026-06-15T12:00:00.000Z",
  });
  const authorId = randomUUID();
  const updaterId = randomUUID();
  const timestamp = new Date().toISOString();

  for (const [id, name, email] of [
    [authorId, "Autor da Regra", "autor-regra@example.com"],
    [updaterId, "Atualizador da Regra", "atualizador-regra@example.com"],
  ]) {
    database.connection
      .prepare(
        `INSERT INTO users
           (id, name, email, password_hash, is_active, created_at, updated_at)
         VALUES (?, ?, ?, ?, 1, ?, ?)`,
      )
      .run(id, name, email, "test-hash", timestamp, timestamp);
  }

  assert.equal(normalizeExpiresAt(null), null);
  assert.equal(normalizeExpiresAt(undefined), null);
  assert.equal(
    normalizeExpiresAt("2026-12-31"),
    "2026-12-31",
  );
  assert.equal(
    normalizeExpiresAt("2026-12-31T00:00:00-03:00"),
    "2026-12-31T03:00:00.000Z",
  );
  assert.equal(
    normalizeExpiresAt("2026-12-31T23:59:59.000Z"),
    "2026-12-31T23:59:59.000Z",
  );
  assert.throws(
    () => normalizeExpiresAt("2026-02-30"),
    (error) => error.code === "INVALID_EXPIRES_AT",
  );
  assert.throws(
    () => normalizeExpiresAt("not-a-date"),
    (error) => error.code === "INVALID_EXPIRES_AT",
  );

  const created = business.createAnnouncement(
    {
      title: "  Aviso válido  ",
      content: "  Conteúdo válido  ",
      expiresAt: "2026-12-31",
    },
    authorId,
  );

  assert.equal(created.title, "Aviso válido");
  assert.equal(created.content, "Conteúdo válido");
  assert.equal(created.isImportant, false);
  assert.equal(created.createdBy, authorId);
  assert.equal(created.updatedBy, authorId);

  assert.throws(
    () =>
      business.createAnnouncement(
        { title: " ", content: "Conteúdo" },
        authorId,
      ),
    (error) => error.code === "INVALID_ANNOUNCEMENT_TITLE",
  );
  assert.throws(
    () =>
      business.createAnnouncement(
        { title: "Título", content: " " },
        authorId,
      ),
    (error) => error.code === "INVALID_ANNOUNCEMENT_CONTENT",
  );
  assert.throws(
    () =>
      business.createAnnouncement(
        {
          title: "Título",
          content: "Conteúdo",
          isImportant: "yes",
        },
        authorId,
      ),
    (error) => error.code === "INVALID_ANNOUNCEMENT_IMPORTANCE",
  );

  const expired = business.createAnnouncement(
    {
      title: "Aviso expirado",
      content: "Não aparece na visão geral",
      expiresAt: "2026-06-15T12:00:00.000Z",
      isImportant: true,
    },
    authorId,
  );
  const future = business.createAnnouncement(
    {
      title: "Aviso futuro",
      content: "Aparece na visão geral",
      expiresAt: "2026-06-15T12:00:00.001Z",
    },
    authorId,
  );
  const perpetual = business.createAnnouncement(
    {
      title: "Aviso sem validade",
      content: "Aparece sempre",
      expiresAt: null,
    },
    authorId,
  );

  const available = business.listAvailableAnnouncements();
  assert.equal(
    available.some((announcement) => announcement.id === expired.id),
    false,
  );
  assert.equal(
    available.some((announcement) => announcement.id === future.id),
    true,
  );
  assert.equal(
    available.some((announcement) => announcement.id === perpetual.id),
    true,
  );

  const administrative = business.listAnnouncementsForAdmin();
  assert.equal(
    administrative.some((announcement) => announcement.id === expired.id),
    true,
  );

  const updated = business.updateAnnouncement(
    created.id,
    {
      title: "  Aviso atualizado  ",
      expiresAt: null,
    },
    updaterId,
  );

  assert.equal(updated.title, "Aviso atualizado");
  assert.equal(updated.content, "Conteúdo válido");
  assert.equal(updated.expiresAt, null);
  assert.equal(updated.createdBy, authorId);
  assert.equal(updated.updatedBy, updaterId);
  assert.throws(
    () =>
      business.updateAnnouncement(
        "aviso-inexistente",
        { title: "Novo título" },
        updaterId,
      ),
    (error) => error.code === "ANNOUNCEMENT_NOT_FOUND",
  );
  assert.throws(
    () =>
      business.updateAnnouncement(
        created.id,
        { expiresAt: "2026-02-30" },
        updaterId,
      ),
    (error) => error.code === "INVALID_EXPIRES_AT",
  );
  assert.equal(business.deleteAnnouncement(expired.id), true);
  assert.equal(business.getAnnouncementById(expired.id), null);
  assert.throws(
    () => business.deleteAnnouncement(expired.id),
    (error) => error.code === "ANNOUNCEMENT_NOT_FOUND",
  );
});

test("validade passada é rejeitada na criação e alteração", () => {
  const authorId = randomUUID();
  const timestamp = new Date().toISOString();

  database.connection
    .prepare(
      `INSERT INTO users
         (id, name, email, password_hash, is_active, created_at, updated_at)
       VALUES (?, ?, ?, ?, 1, ?, ?)`,
    )
    .run(
      authorId,
      "Autor da Validade",
      "autor-validade-passada@example.com",
      "test-hash",
      timestamp,
      timestamp,
    );

  const business = createAnnouncementsBusiness({
    database,
    now: "2026-12-31T15:00:00.000Z",
  });

  const withoutExpiry = business.createAnnouncement(
    {
      title: "Aviso sem validade",
      content: "Sem validade",
      expiresAt: null,
    },
    authorId,
  );
  assert.equal(withoutExpiry.expiresAt, null);

  const today = business.createAnnouncement(
    {
      title: "Aviso válido hoje",
      content: "Validade hoje",
      expiresAt: "2026-12-31",
    },
    authorId,
  );
  assert.equal(today.expiresAt, "2026-12-31");

  const future = business.createAnnouncement(
    {
      title: "Aviso futuro",
      content: "Validade futura",
      expiresAt: "2027-01-01",
    },
    authorId,
  );
  assert.equal(future.expiresAt, "2027-01-01");

  assert.throws(
    () =>
      business.createAnnouncement(
        {
          title: "Aviso vencido",
          content: "Validade passada",
          expiresAt: "2026-12-30",
        },
        authorId,
      ),
    (error) => error.code === "INVALID_EXPIRES_AT",
  );

  assert.throws(
    () =>
      business.createAnnouncement(
        {
          title: "Timestamp vencido",
          content: "Timestamp passado",
          expiresAt: "2026-12-31T14:59:59.000Z",
        },
        authorId,
      ),
    (error) => error.code === "INVALID_EXPIRES_AT",
  );

  const expired = database.createAnnouncement({
    title: "Aviso já expirado",
    content: "Pode ser editado",
    isImportant: false,
    expiresAt: "2026-12-30",
    createdBy: authorId,
    updatedBy: authorId,
  });

  const editedWithoutChangingExpiry =
    business.updateAnnouncement(
      expired.id,
      {
        title: "Aviso expirado editado",
        content: "Conteúdo atualizado",
      },
      authorId,
    );
  assert.equal(editedWithoutChangingExpiry.title, "Aviso expirado editado");
  assert.equal(editedWithoutChangingExpiry.expiresAt, "2026-12-30");

  const unchangedExpiredValidity =
    business.updateAnnouncement(
      expired.id,
      { expiresAt: "2026-12-30" },
      authorId,
    );
  assert.equal(unchangedExpiredValidity.expiresAt, "2026-12-30");

  assert.throws(
    () =>
      business.updateAnnouncement(
        expired.id,
        { expiresAt: "2026-12-29" },
        authorId,
      ),
    (error) => error.code === "INVALID_EXPIRES_AT",
  );

  const removedExpiry = business.updateAnnouncement(
    expired.id,
    { expiresAt: null },
    authorId,
  );
  assert.equal(removedExpiry.expiresAt, null);
});

test("campos title e content aceitam somente strings", () => {
  const authorId = randomUUID();
  const timestamp = new Date().toISOString();

  database.connection
    .prepare(
      `INSERT INTO users
         (id, name, email, password_hash, is_active, created_at, updated_at)
       VALUES (?, ?, ?, ?, 1, ?, ?)`,
    )
    .run(
      authorId,
      "Autor de Tipos",
      "autor-tipos@example.com",
      "test-hash",
      timestamp,
      timestamp,
    );

  const business = createAnnouncementsBusiness({
    database,
    now: "2026-12-31T15:00:00.000Z",
  });

  const valid = business.createAnnouncement(
    {
      title: "Título válido",
      content: "Conteúdo válido",
      expiresAt: null,
    },
    authorId,
  );
  assert.equal(valid.title, "Título válido");
  assert.equal(valid.content, "Conteúdo válido");

  for (const invalid of [123, [], {}, false, null]) {
    assert.throws(
      () =>
        business.createAnnouncement(
          {
            title: invalid,
            content: "Conteúdo válido",
            expiresAt: null,
          },
          authorId,
        ),
      (error) => error.code === "INVALID_ANNOUNCEMENT_TITLE",
    );
    assert.throws(
      () =>
        business.createAnnouncement(
          {
            title: "Título válido",
            content: invalid,
            expiresAt: null,
          },
          authorId,
        ),
      (error) => error.code === "INVALID_ANNOUNCEMENT_CONTENT",
    );
  }

  const updated = business.updateAnnouncement(
    valid.id,
    {
      title: "Título atualizado",
      content: "Conteúdo atualizado",
    },
    authorId,
  );
  assert.equal(updated.title, "Título atualizado");
  assert.equal(updated.content, "Conteúdo atualizado");

  for (const invalid of [123, [], {}, false, null]) {
    assert.throws(
      () =>
        business.updateAnnouncement(
          valid.id,
          { title: invalid },
          authorId,
        ),
      (error) => error.code === "INVALID_ANNOUNCEMENT_TITLE",
    );
    assert.throws(
      () =>
        business.updateAnnouncement(
          valid.id,
          { content: invalid },
          authorId,
        ),
      (error) => error.code === "INVALID_ANNOUNCEMENT_CONTENT",
    );
  }

  assert.throws(
    () =>
      business.updateAnnouncement(
        valid.id,
        { title: " " },
        authorId,
      ),
    (error) => error.code === "INVALID_ANNOUNCEMENT_TITLE",
  );
  assert.throws(
    () =>
      business.updateAnnouncement(
        valid.id,
        { content: " " },
        authorId,
      ),
    (error) => error.code === "INVALID_ANNOUNCEMENT_CONTENT",
  );
});

test("data de validade sem horário permanece ativa até o fim do dia na Bahia", () => {
  const authorId = randomUUID();
  const timestamp = new Date().toISOString();

  database.connection
    .prepare(
      `INSERT INTO users
         (id, name, email, password_hash, is_active, created_at, updated_at)
       VALUES (?, ?, ?, ?, 1, ?, ?)`,
    )
    .run(
      authorId,
      "Autor da Validade Civil",
      "autor-validade-civil@example.com",
      "test-hash",
      timestamp,
      timestamp,
    );

  const civilBusiness = createAnnouncementsBusiness({
    database,
    now: "2026-12-31T20:59:59.999Z",
  });
  const civilAnnouncement = civilBusiness.createAnnouncement(
    {
      title: "Aviso válido até o fim do dia",
      content: "Validade civil em America/Bahia",
      expiresAt: "2026-12-31",
    },
    authorId,
  );

  assert.equal(
    civilAnnouncement.expiresAt,
    "2026-12-31",
  );
  assert.equal(
    civilBusiness.listAvailableAnnouncements().some(
      (announcement) => announcement.id === civilAnnouncement.id,
    ),
    true,
  );

  const endOfDayBusiness = createAnnouncementsBusiness({
    database,
    now: "2027-01-01T02:59:59.999Z",
  });
  assert.equal(
    endOfDayBusiness.listAvailableAnnouncements().some(
      (announcement) => announcement.id === civilAnnouncement.id,
    ),
    true,
  );

  const nextDayBusiness = createAnnouncementsBusiness({
    database,
    now: "2027-01-01T03:00:00.000Z",
  });
  assert.equal(
    nextDayBusiness.listAvailableAnnouncements().some(
      (announcement) => announcement.id === civilAnnouncement.id,
    ),
    false,
  );
  assert.equal(
    nextDayBusiness.listAnnouncementsForAdmin().some(
      (announcement) => announcement.id === civilAnnouncement.id,
    ),
    true,
  );

  const explicitBusiness = createAnnouncementsBusiness({
    database,
    now: "2026-12-31T23:59:58.999Z",
  });
  const explicitAnnouncement = explicitBusiness.createAnnouncement(
    {
      title: "Aviso com instante explícito",
      content: "A validade preserva o timezone informado",
      expiresAt: "2026-12-31T23:59:59-03:00",
    },
    authorId,
  );

  assert.equal(
    explicitAnnouncement.expiresAt,
    "2027-01-01T02:59:59.000Z",
  );

  const beforeExplicitBusiness = createAnnouncementsBusiness({
    database,
    now: "2027-01-01T02:59:58.999Z",
  });
  assert.equal(
    beforeExplicitBusiness.listAvailableAnnouncements().some(
      (announcement) => announcement.id === explicitAnnouncement.id,
    ),
    true,
  );

  const atExplicitBusiness = createAnnouncementsBusiness({
    database,
    now: "2027-01-01T02:59:59.000Z",
  });
  assert.equal(
    atExplicitBusiness.listAvailableAnnouncements().some(
      (announcement) => announcement.id === explicitAnnouncement.id,
    ),
    false,
  );
});
