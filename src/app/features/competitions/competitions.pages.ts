import {
  ChangeDetectionStrategy,
  Component,
  inject,
  input,
  numberAttribute,
  resource,
  signal,
} from '@angular/core';
import { FormBuilder, FormsModule, ReactiveFormsModule, Validators } from '@angular/forms';
import { RouterLink } from '@angular/router';
import { AuthService } from '../../core/auth/auth.service';
import { CompetitionStatus, CompetitionType, Id, ParticipationStatus } from '../../core/models';
import { CategoryService } from '../../core/services/category.service';
import {
  COMPETITION_STATUS_LABELS,
  CompetitionService,
  CompetitionView,
  PARTICIPATION_LABELS,
  TYPE_LABELS,
} from '../../core/services/competition.service';
import { today } from '../../shared/dates';
import { catalogNameValidator } from '../../shared/validate';
import { FormPanel } from '../../shared/form-panel';
import { focusFirstInvalid } from '../../shared/focus';
import { FieldA11y, FieldError } from '../../shared/field-error';
import { LoadState } from '../../shared/load-state';
import { MoneyPipe } from '../../shared/money.pipe';
import { COMPETITION_TONE, PARTICIPATION_TONE } from '../../shared/status-tone';
import { Submission } from '../../shared/submission';
import { SubmissionAlert, centsFromInput } from '../../shared/ui';
import { SeasonService } from '../seasons/season.service';
import { Confirmation } from '../../shared/confirm-dialog';

/** HU-034: tournaments, leagues and others (competencias.tipo) with season, organizer, dates and status. */
@Component({
  selector: 'app-competitions-page',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [ReactiveFormsModule, RouterLink, FieldError, FieldA11y, LoadState, SubmissionAlert],
  template: `
    <div class="page-head">
      <div>
        <h1>Competencias</h1>
        <p class="page-subtitle">
          Torneos y ligas de la escuela, categorías participantes y control de planteles.
        </p>
      </div>
      @if (auth.can('competencias.crear')) {
        <button
          type="button"
          (click)="create()"
          [attr.aria-expanded]="panel.open() && !editingId()"
          aria-controls="competition-form"
        >
          Nueva competencia
        </button>
      }
    </div>
    <app-submission-alert [submission]="submission" />
    @if (panel.open()) {
      <form
        id="competition-form"
        [formGroup]="form"
        (ngSubmit)="submit()"
        novalidate
        class="grid-form"
        (keydown.escape)="cancel()"
      >
        <h2>{{ editingId() ? 'Editar competencia' : 'Nueva competencia' }}</h2>
        <p class="field-hint">
          Los campos con <span class="req" aria-hidden="true">*</span> son obligatorios.
        </p>
        <div>
          <label
            ><span
              >Nombre <span class="req" aria-hidden="true">*</span
              ><span class="sr-only"> (obligatorio)</span></span
            >
            <input formControlName="name"
          /></label>
          <app-field-error [control]="form.controls.name" />
        </div>
        <div class="two-col">
          <label
            >Tipo
            <select formControlName="type">
              @for (t of types; track t[0]) {
                <option [value]="t[0]">{{ t[1] }}</option>
              }
            </select>
          </label>
          <label
            >Temporada
            <select formControlName="seasonId">
              <option [ngValue]="null">Sin temporada</option>
              @for (s of seasons.value() ?? []; track s.id) {
                <option [ngValue]="s.id">{{ s.name }}</option>
              }
            </select>
          </label>
          <label>Inicio <input type="date" formControlName="startDate" /></label>
          <label>Fin <input type="date" formControlName="endDate" /></label>
          <label>Organizador <input formControlName="organizer" /></label>
          <label>Contacto <input formControlName="contact" /></label>
        </div>
        <label
          >Estatus
          <select formControlName="status">
            @for (s of statuses; track s[0]) {
              <option [value]="s[0]">{{ s[1] }}</option>
            }
          </select>
        </label>
        <label>Observaciones <textarea rows="2" formControlName="notes"></textarea></label>
        <div class="actions">
          <button type="submit" [disabled]="submission.busy()">
            {{ submission.busy() ? 'Guardando…' : 'Guardar' }}
          </button>
          <button type="button" class="secondary" (click)="cancel()">Cancelar</button>
        </div>
      </form>
    }
    <app-load-state [res]="competitions" emptyText="Sin competencias registradas."
      ><ng-template>
        <div class="list-meta">
          <p class="muted">
            Mostrando <strong class="tabular">{{ (competitions.value() ?? []).length }}</strong>
            {{ (competitions.value() ?? []).length === 1 ? 'competencia' : 'competencias' }}
          </p>
        </div>
        <div class="table-wrap">
          <table>
            <thead>
              <tr>
                <th>Nombre</th>
                <th>Tipo</th>
                <th>Temporada</th>
                <th>Fechas</th>
                <th>Organizador</th>
                <th class="num">Categorías</th>
                <th>Estatus</th>
                <th><span class="sr-only">Acciones</span></th>
              </tr>
            </thead>
            <tbody>
              @for (c of competitions.value() ?? []; track c.id) {
                <tr [class.muted]="c.status === 'CANCELADA'">
                  <td>
                    <a [routerLink]="['/sports/competitions', c.id]"
                      ><strong>{{ c.name }}</strong></a
                    >
                  </td>
                  <td>{{ typeLabels[c.type] }}</td>
                  <td>{{ c.seasonName ?? '—' }}</td>
                  <td class="tabular">{{ c.startDate ?? '¿?' }} – {{ c.endDate ?? '¿?' }}</td>
                  <td>{{ c.organizer ?? '—' }}</td>
                  <td class="num">{{ c.participations }}</td>
                  <td>
                    <span class="tag {{ competitionTone[c.status] }}">{{
                      statusLabels[c.status]
                    }}</span>
                  </td>
                  <td class="row-actions">
                    @if (auth.can('competencias.editar')) {
                      <button type="button" class="link" (click)="edit(c)">Editar</button>
                    }
                  </td>
                </tr>
              }
            </tbody>
          </table>
        </div>
      </ng-template></app-load-state
    >
  `,
})
export class CompetitionsPage {
  private service = inject(CompetitionService);
  private seasonService = inject(SeasonService);
  protected auth = inject(AuthService);
  protected types = Object.entries(TYPE_LABELS) as [CompetitionType, string][];
  protected statuses = Object.entries(COMPETITION_STATUS_LABELS) as [CompetitionStatus, string][];
  protected typeLabels = TYPE_LABELS;
  protected statusLabels = COMPETITION_STATUS_LABELS;
  protected competitionTone = COMPETITION_TONE;
  protected seasons = resource({ loader: () => this.seasonService.list() });
  protected competitions = resource({ loader: () => this.service.list() });
  protected submission = new Submission();
  protected editingId = signal<Id | null>(null);
  private blank = {
    name: '',
    type: 'TORNEO' as CompetitionType,
    seasonId: null as Id | null,
    startDate: '',
    endDate: '',
    organizer: '',
    contact: '',
    status: 'PLANIFICADA' as CompetitionStatus,
    notes: '',
  };
  protected form = inject(FormBuilder).nonNullable.group({
    ...this.blank,
    name: ['', [Validators.required, catalogNameValidator]],
  });

  protected panel = new FormPanel('competition-form', () => this.form.dirty);

  edit(c: CompetitionView): void {
    if (!this.panel.close()) return;
    this.reset();
    this.submission.result.set(null);
    this.editingId.set(c.id);
    this.form.setValue({
      name: c.name,
      type: c.type,
      seasonId: c.seasonId,
      startDate: c.startDate ?? '',
      endDate: c.endDate ?? '',
      organizer: c.organizer ?? '',
      contact: c.contact ?? '',
      status: c.status,
      notes: c.notes ?? '',
    });
    this.form.markAsPristine();
    this.panel.show();
  }

  /** Opens an empty form (asks first if the open one has unsaved changes). */
  create(): void {
    if (!this.panel.close()) return;
    this.reset();
    this.submission.result.set(null);
    this.panel.show();
  }

  /** Closes the form without saving (asks first if it has unsaved changes); the record is untouched. */
  cancel(): void {
    if (this.panel.close()) this.reset();
  }

  private reset(): void {
    this.editingId.set(null);
    this.form.reset();
  }

  async submit(): Promise<void> {
    if (this.form.invalid) {
      this.form.markAllAsTouched();
      setTimeout(() => focusFirstInvalid(document.getElementById('competition-form')!));
      return;
    }
    const v = this.form.getRawValue();
    const draft = {
      ...v,
      id: this.editingId() ?? undefined,
      startDate: v.startDate || null,
      endDate: v.endDate || null,
    };
    if (await this.submission.run(() => this.service.save(draft), 'Competencia guardada.')) {
      this.panel.done();
      this.reset();
      this.competitions.reload();
    }
  }
}

/** HU-035 (categories registered, cost/status), HU-036 (roster with join/leave history) and coaches (HU-026). */
@Component({
  selector: 'app-competition-detail-page',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [FormsModule, RouterLink, LoadState, MoneyPipe, SubmissionAlert],
  template: `
    <a class="back-link" routerLink="/sports/competitions">← Competencias</a>
    <app-load-state [res]="competition"
      ><ng-template>
        @if (competition.value(); as c) {
          <div class="page-head">
            <div>
              <h1>
                {{ c.name }}
                <span class="tag {{ competitionTone[c.status] }}">{{
                  statusLabels[c.status]
                }}</span>
              </h1>
              <p class="page-subtitle">
                {{ typeLabels[c.type] }}
                @if (c.seasonName) {
                  · {{ c.seasonName }}
                }
                · <span class="tabular">{{ c.startDate ?? '¿?' }} – {{ c.endDate ?? '¿?' }}</span>
                @if (c.organizer) {
                  · {{ c.organizer }}
                }
              </p>
            </div>
          </div>
          <app-submission-alert [submission]="submission" />

          <div class="page-head">
            <h2>Categorías participantes</h2>
            @if (auth.can('competencias.editar')) {
              <button
                type="button"
                class="secondary"
                (click)="openRegister()"
                [attr.aria-expanded]="panel.open()"
                aria-controls="register-form"
              >
                Inscribir categoría
              </button>
            }
          </div>
          @if (panel.open()) {
            <form
              id="register-form"
              class="grid-form"
              (ngSubmit)="register()"
              (keydown.escape)="closeRegister()"
              novalidate
            >
              <div class="two-col">
                <label
                  ><span
                    >Categoría <span class="req" aria-hidden="true">*</span
                    ><span class="sr-only"> (obligatorio)</span></span
                  >
                  <select name="cat" [(ngModel)]="categoryId">
                    <option [ngValue]="null">Selecciona…</option>
                    @for (cat of categories.value() ?? []; track cat.id) {
                      <option [ngValue]="cat.id">
                        {{ cat.name }} · {{ cat.seasonName ?? '' }}
                      </option>
                    }
                  </select>
                </label>
                <label
                  >Fecha de inscripción <input type="date" name="reg" [(ngModel)]="registeredOn"
                /></label>
                <label
                  >Costo (MXN, opcional)
                  <input type="number" min="0" step="0.01" name="cost" [(ngModel)]="cost"
                /></label>
                <label
                  >Estatus
                  <select name="pst" [(ngModel)]="participationStatus">
                    <option value="INSCRITA">Inscrita</option>
                    <option value="PENDIENTE">Pendiente</option>
                  </select>
                </label>
              </div>
              <div class="actions">
                <button type="submit" [disabled]="submission.busy() || !categoryId">
                  {{ submission.busy() ? 'Inscribiendo…' : 'Inscribir categoría' }}
                </button>
                <button type="button" class="secondary" (click)="closeRegister()">Cancelar</button>
              </div>
            </form>
          }
          <app-load-state [res]="participations" emptyText="Sin categorías inscritas."
            ><ng-template>
              @for (p of participations.value() ?? []; track p.id) {
                <article class="panel">
                  <div class="panel-head-row">
                    <h3>{{ p.categoryName }}</h3>
                    <span class="tag {{ participationTone[p.status] }}">{{
                      participationLabels[p.status]
                    }}</span>
                  </div>
                  <p class="muted">
                    Inscrita el <span class="tabular">{{ p.registeredOn }}</span> · Costo:
                    <strong class="tabular">{{
                      p.costCents === null ? '—' : (p.costCents | money)
                    }}</strong>
                    · Entrenadores: {{ p.coaches.join(', ') || '—' }}
                  </p>
                  @if (auth.can('competencias.editar')) {
                    <div class="actions">
                      <button type="button" class="link" (click)="openRoster(p.id)">
                        Plantel ({{ p.rosterSize }})
                      </button>
                      @if (p.status === 'PENDIENTE') {
                        <button type="button" class="link" (click)="setStatus(p.id, 'INSCRITA')">
                          Confirmar inscripción
                        </button>
                      }
                      @if (p.status !== 'BAJA') {
                        <button type="button" class="link danger" (click)="setStatus(p.id, 'BAJA')">
                          Dar de baja
                        </button>
                      }
                    </div>
                  } @else {
                    <button type="button" class="link" (click)="openRoster(p.id)">
                      Ver plantel ({{ p.rosterSize }})
                    </button>
                  }
                  @if (rosterOf() === p.id) {
                    <div class="roster-drawer">
                      <app-load-state [res]="roster" emptyText="Plantel vacío."
                        ><ng-template>
                          <ul class="list clean-list">
                            @for (r of roster.value() ?? []; track r.id) {
                              <li class="portal-row-item">
                                <span>
                                  <strong>{{ r.playerName }}</strong> ·
                                  <span class="muted tabular">alta {{ r.joinedOn }}</span>
                                </span>
                                @if (r.active) {
                                  @if (auth.can('competencias.editar')) {
                                    <button type="button" class="link danger" (click)="leave(r.id)">
                                      Baja
                                    </button>
                                  }
                                } @else {
                                  <span class="tag neutral">Baja {{ r.leftOn }}</span>
                                }
                              </li>
                            }
                          </ul>
                        </ng-template></app-load-state
                      >
                      @if (auth.can('competencias.editar') && p.status !== 'BAJA') {
                        <form class="inline-row" (ngSubmit)="join(p.id)" novalidate>
                          <select
                            name="player"
                            [(ngModel)]="playerId"
                            aria-label="Jugador elegible"
                          >
                            <option [ngValue]="null">Jugador de {{ p.categoryName }}…</option>
                            @for (e of eligible.value() ?? []; track e.id) {
                              <option [ngValue]="e.id">{{ e.name }}</option>
                            }
                          </select>
                          <button type="submit" [disabled]="!playerId || submission.busy()">
                            Agregar al plantel
                          </button>
                        </form>
                      }
                    </div>
                  }
                </article>
              }
            </ng-template></app-load-state
          >
        }
      </ng-template></app-load-state
    >
  `,
})
export class CompetitionDetailPage {
  private confirmation = inject(Confirmation);
  readonly id = input.required<Id, unknown>({ transform: numberAttribute });
  private service = inject(CompetitionService);
  private categoryService = inject(CategoryService);
  protected auth = inject(AuthService);
  protected typeLabels = TYPE_LABELS;
  protected statusLabels = COMPETITION_STATUS_LABELS;
  protected competitionTone = COMPETITION_TONE;
  protected participationLabels = PARTICIPATION_LABELS;
  protected participationTone = PARTICIPATION_TONE;
  protected competition = resource({
    params: () => this.id(),
    loader: ({ params }) => this.service.get(params),
  });
  protected participations = resource({
    params: () => this.id(),
    loader: ({ params }) => this.service.participations({ competitionId: params }),
  });
  protected categories = resource({
    loader: () => this.categoryService.list({ onlyActive: true }),
  });
  protected rosterOf = signal<Id | null>(null);
  protected roster = resource({
    params: () => this.rosterOf() ?? undefined,
    loader: ({ params }) => this.service.roster(params),
  });
  protected eligible = resource({
    params: () => this.rosterOf() ?? undefined,
    loader: ({ params }) => this.service.eligiblePlayers(params),
  });
  protected submission = new Submission();
  protected categoryId: Id | null = null;
  protected registeredOn = today();
  protected cost: number | null = null;
  protected participationStatus: ParticipationStatus = 'INSCRITA';
  protected playerId: Id | null = null;

  openRoster(id: Id): void {
    this.rosterOf.set(this.rosterOf() === id ? null : id);
  }

  private opened = '';
  private snapshot = () =>
    JSON.stringify([this.categoryId, this.registeredOn, this.cost, this.participationStatus]);
  protected panel = new FormPanel('register-form', () => this.snapshot() !== this.opened);

  openRegister(): void {
    if (!this.panel.close()) return;
    this.resetRegister();
    this.opened = this.snapshot();
    this.submission.result.set(null);
    this.panel.show();
  }

  /** Closes the form without registering (asks first if it has unsaved changes). */
  closeRegister(): void {
    if (this.panel.close()) this.resetRegister();
  }

  private resetRegister(): void {
    this.categoryId = null;
    this.registeredOn = today();
    this.cost = null;
    this.participationStatus = 'INSCRITA';
  }

  async register(): Promise<void> {
    const draft = {
      competitionId: this.id(),
      categoryId: this.categoryId!,
      registeredOn: this.registeredOn,
      costCents:
        this.cost === null || (this.cost as unknown) === '' ? null : centsFromInput(this.cost),
      status: this.participationStatus,
    };
    if (await this.submission.run(() => this.service.register(draft), 'Categoría inscrita.')) {
      this.panel.done();
      this.resetRegister();
      this.participations.reload();
    }
  }

  async setStatus(id: Id, status: ParticipationStatus): Promise<void> {
    if (
      status === 'BAJA' &&
      !(await this.confirmation.ask({
        title: 'Dar de baja la participación',
        message: '¿Dar de baja la participación? Se conserva el historial.',
        confirmText: 'Dar de baja',
        tone: 'danger',
      }))
    )
      return;
    await this.submission.run(
      () => this.service.setParticipationStatus(id, status),
      'Participación actualizada.',
    );
    this.participations.reload();
  }

  async join(ccId: Id): Promise<void> {
    if (
      await this.submission.run(
        () => this.service.addToRoster(ccId, this.playerId!),
        'Jugador agregado al plantel.',
      )
    ) {
      this.playerId = null;
      this.reloadRoster();
    }
  }

  async leave(entryId: Id): Promise<void> {
    if (
      !(await this.confirmation.ask({
        title: 'Baja del plantel',
        message: '¿Dar de baja al jugador del plantel?',
        confirmText: 'Dar de baja',
        tone: 'danger',
      }))
    )
      return;
    if (await this.submission.run(() => this.service.removeFromRoster(entryId), 'Baja registrada.'))
      this.reloadRoster();
  }

  private reloadRoster(): void {
    this.roster.reload();
    this.eligible.reload();
    this.participations.reload();
  }
}
