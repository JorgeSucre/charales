import { Injectable } from '@angular/core';
import {
  Attendance,
  AuditEntry,
  Category,
  CategoryChange,
  Charge,
  ChargeConcept,
  Coach,
  CoachCategory,
  CoachCompetition,
  Competition,
  CompetitionCategory,
  DateTime,
  Discount,
  Enrollment,
  Id,
  Match,
  Notice,
  NoticeRecipient,
  Opponent,
  PasswordResetToken,
  Payment,
  PaymentApplication,
  Permission,
  Player,
  PlayerCategory,
  PlayerStatusChange,
  Role,
  RolePermission,
  RosterEntry,
  Season,
  Session,
  Tutor,
  TutorPlayer,
  TrainingSchedule,
  TrainingSession,
  UniformOrder,
  UniformOrderLine,
  UniformProduct,
  UniformVariant,
  User,
  Venue,
} from '../models';
import { DEFAULT_ROLE_PERMISSIONS, PERMISSION_CATALOG, splitPermission } from '../auth/permissions';
import { notFoundMessage } from '../../shared/validate';

/** usuarios row as stored; password_hash never leaves the "server" (services strip it). */
export type UserRow = User & { passwordHash: string };

/** Simulated mail gateway (HU-005, HU-012). The backend replaces it with real e-mail. */
export interface OutboxMessage {
  to: string;
  subject: string;
  body: string;
  sentAt: DateTime;
}

/** Creation instant of the catalog rows (roles) and of the test seed (mock-db.seed.ts). */
export const T0 = '2026-08-01T09:00:00';
/** Mock-only salted SHA-256 of 'demo1234' (salt 'charales-demo'). The real backend uses native scrypt. */

function seedPermissions(): { permissions: Permission[]; rolePermissions: RolePermission[] } {
  const permissions = PERMISSION_CATALOG.map((key, i) => ({
    id: i + 1,
    ...splitPermission(key),
    description: null,
  }));
  const roleIds = { ADMINISTRADOR: 1, SECRETARIA: 2, ENTRENADOR: 3, TUTOR: 4 } as const;
  const rolePermissions = Object.entries(DEFAULT_ROLE_PERMISSIONS).flatMap(([role, keys]) =>
    keys.map((key) => ({
      roleId: roleIds[role as keyof typeof roleIds],
      permissionId: PERMISSION_CATALOG.indexOf(key) + 1,
      createdAt: T0,
    })),
  );
  return { permissions, rolePermissions };
}

/**
 * In-memory stand-in for the API + MariaDB. ONLY services may inject it.
 * One array per table of docs/escuela_futbol_mariadb.sql, with numeric AUTO_INCREMENT ids and the relations
 * (and bridge tables) of the schema. Services enforce the same PK/FK/UNIQUE/CHECK rules the database does;
 * mock-db.integrity.ts verifies them in the tests.
 * To connect the backend: replace the MockDb calls inside each service with HttpClient and delete this file.
 */
@Injectable({ providedIn: 'root' })
export class MockDb {
  // ── Security ──────────────────────────────────────────────────────────
  roles: Role[] = [
    {
      id: 1,
      name: 'ADMINISTRADOR',
      kind: 'SEGURIDAD',
      description: 'Acceso completo al sistema',
      active: true,
      createdAt: T0,
    },
    {
      id: 2,
      name: 'SECRETARIA',
      kind: 'SEGURIDAD',
      description: 'Gestión administrativa y cobranza',
      active: true,
      createdAt: T0,
    },
    {
      id: 3,
      name: 'ENTRENADOR',
      kind: 'PERFIL',
      description: 'Lo otorga entrenadores.usuario_id con activo',
      active: true,
      createdAt: T0,
    },
    {
      id: 4,
      name: 'TUTOR',
      kind: 'PERFIL',
      description: 'Lo otorga tutores.usuario_id',
      active: true,
      createdAt: T0,
    },
  ];
  permissions: Permission[];
  rolePermissions: RolePermission[];
  users: UserRow[] = [];
  sessions: Session[] = [];
  resetTokens: PasswordResetToken[] = [];
  audit: AuditEntry[] = [];
  outbox: OutboxMessage[] = [];

  // ── People ────────────────────────────────────────────────────────────
  players: Player[] = [];
  statusHistory: PlayerStatusChange[] = [];
  tutors: Tutor[] = [];
  tutorPlayers: TutorPlayer[] = [];
  coaches: Coach[] = [];

  // ── Catalogs ──────────────────────────────────────────────────────────
  seasons: Season[] = [];
  venues: Venue[] = [];
  categories: Category[] = [];

  // ── Enrollment & membership ───────────────────────────────────────────
  enrollments: Enrollment[] = [];
  playerCategories: PlayerCategory[] = [];
  categoryHistory: CategoryChange[] = [];
  coachCategories: CoachCategory[] = [];

  // ── Training ──────────────────────────────────────────────────────────
  schedules: TrainingSchedule[] = [];
  trainingSessions: TrainingSession[] = [];
  attendance: Attendance[] = [];

  // ── Competitions ──────────────────────────────────────────────────────
  competitions: Competition[] = [];
  competitionCategories: CompetitionCategory[] = [];
  rosters: RosterEntry[] = [];
  coachCompetitions: CoachCompetition[] = [];
  opponents: Opponent[] = [];
  matches: Match[] = [];

  // ── Billing ───────────────────────────────────────────────────────────
  concepts: ChargeConcept[] = [];
  charges: Charge[] = [];
  payments: Payment[] = [];
  paymentApplications: PaymentApplication[] = [];
  discounts: Discount[] = [];

  // ── Uniforms ──────────────────────────────────────────────────────────
  uniformProducts: UniformProduct[] = [];
  uniformVariants: UniformVariant[] = [];
  uniformOrders: UniformOrder[] = [];
  uniformOrderLines: UniformOrderLine[] = [];

  // ── Notices ───────────────────────────────────────────────────────────
  notices: Notice[] = [];
  noticeRecipients: NoticeRecipient[] = [];

  constructor() {
    ({ permissions: this.permissions, rolePermissions: this.rolePermissions } = seedPermissions());
  }

  // ── Table helpers (AUTO_INCREMENT, lookups, transactions) ─────────────

  /** INSERT … with AUTO_INCREMENT id (max + 1: rows are never deleted, so ids are never reused). */
  insert<T extends { id: Id }>(table: T[], row: Omit<T, 'id'>): T {
    const created = { ...row, id: table.reduce((max, r) => Math.max(max, r.id), 0) + 1 } as T;
    table.push(created);
    return created;
  }

  /** UPDATE … WHERE id = ?; returns the new row. */
  update<T extends { id: Id }>(table: T[], id: Id, patch: Partial<T>): T {
    const i = table.findIndex((r) => r.id === id);
    if (i < 0) throw new Error(notFoundMessage('Registro'));
    table[i] = { ...table[i], ...patch, id };
    return table[i];
  }

  /** SELECT … WHERE id = ? that fails like a missing FK target. */
  get<T extends { id: Id }>(table: T[], id: Id, what = 'Registro'): T {
    const row = table.find((r) => r.id === id);
    if (!row) throw new Error(notFoundMessage(what));
    return row;
  }

  /**
   * BEGIN … COMMIT. Runs `work` synchronously; if it throws, every table is restored (ROLLBACK).
   * Critical operations (payments, cancellations, category changes) go through here.
   */
  transaction<T>(work: () => T): T {
    const snapshot = new Map(
      Object.entries(this)
        .filter(([, v]) => Array.isArray(v))
        .map(([k, v]) => [k, structuredClone(v)]),
    );
    try {
      return work();
    } catch (e) {
      for (const [k, v] of snapshot) (this as Record<string, unknown>)[k] = v;
      throw e;
    }
  }

  /** Primary contact of every player (tutor_jugador.es_contacto_principal JOIN tutores), indexed by player id. */
  primaryTutors(): Map<Id, Tutor> {
    const tutors = new Map(this.tutors.map((t) => [t.id, t]));
    return new Map(
      this.tutorPlayers
        .filter((tp) => tp.isPrimary)
        .map((tp) => [tp.playerId, tutors.get(tp.tutorId)!]),
    );
  }

  /** Simulates network latency and returns a copy, so callers can't mutate the "server" state. */
  async respond<T>(value: T): Promise<T> {
    await new Promise((r) => setTimeout(r, 120));
    return structuredClone(value);
  }
}
