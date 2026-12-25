import { Component, inject, input, OnInit, signal, viewChild } from '@angular/core';
import { FormBuilder, ReactiveFormsModule, Validators } from '@angular/forms';
import { Router, RouterLink } from '@angular/router';
import { IonBackButton } from '@ionic/angular/ion-back-button';
import { IonButton } from '@ionic/angular/ion-button';
import { IonButtons } from '@ionic/angular/ion-buttons';
import { IonContent } from '@ionic/angular/ion-content';
import { IonHeader } from '@ionic/angular/ion-header';
import { IonIcon } from '@ionic/angular/ion-icon';
import { IonInput } from '@ionic/angular/ion-input';
import { IonLabel } from '@ionic/angular/ion-label';
import { IonRouterLink } from '@ionic/angular/ion-router-link';
import { IonSegment } from '@ionic/angular/ion-segment';
import { IonSegmentButton } from '@ionic/angular/ion-segment-button';
import { IonSelect } from '@ionic/angular/ion-select';
import { IonSelectOption } from '@ionic/angular/ion-select-option';
import { IonText } from '@ionic/angular/ion-text';
import { IonTextarea } from '@ionic/angular/ion-textarea';
import { IonTitle } from '@ionic/angular/ion-title';
import { IonToolbar } from '@ionic/angular/ion-toolbar';
import { TranslatePipe, TranslateService } from '@ngx-translate/core';

import { AssistantService } from '../../core/assistant.service';
import { applyServerErrors } from '../../core/server-errors';
import { CategoriesStore, NotesStore } from '../../core/stores';
import { UiService } from '../../core/ui.service';
import { FormError } from '../../shared/form-error';
import { Format, applyFormat } from '../../shared/markdown/markdown';
import { MarkdownView } from '../../shared/markdown/markdown-view';

@Component({
  selector: 'app-note-form',
  imports: [
    IonBackButton,
    IonButton,
    IonButtons,
    IonContent,
    IonHeader,
    IonIcon,
    IonInput,
    IonLabel,
    IonRouterLink,
    IonSegment,
    IonSegmentButton,
    IonSelect,
    IonSelectOption,
    IonText,
    IonTextarea,
    IonTitle,
    IonToolbar,
    FormError,
    MarkdownView,
    ReactiveFormsModule,
    RouterLink,
    TranslatePipe,
  ],
  templateUrl: './note-form.page.html',
  styleUrls: ['../form-page.scss', './note-form.page.scss'],
})
export default class NoteFormPage implements OnInit {
  private readonly store = inject(NotesStore);
  protected readonly categories = inject(CategoriesStore);
  private readonly router = inject(Router);
  private readonly ui = inject(UiService);
  private readonly assistant = inject(AssistantService);

  readonly id = input<string>();
  readonly category = input<string>();
  /** `?checklist=1`: a new note with an empty checklist. */
  readonly checklist = input<string>();
  /** `?proposal=<id>`: prefilled with a suggestion of the assistant, accepted by saving. */
  readonly proposal = input<string>();

  private readonly translate = inject(TranslateService);
  private readonly textarea = viewChild.required(IonTextarea);
  protected readonly mode = signal<'edit' | 'preview'>('edit');
  protected readonly tools: { format: Format; label: string; glyph?: string; icon?: string }[] = [
    { format: 'bold', label: 'markdown.bold', glyph: 'B' },
    { format: 'italic', label: 'markdown.italic', glyph: 'I' },
    { format: 'heading', label: 'markdown.heading', glyph: 'H' },
    { format: 'bullet', label: 'markdown.bulletList', icon: 'list-outline' },
    { format: 'checklist', label: 'markdown.checklist', icon: 'checkbox-outline' },
    { format: 'link', label: 'markdown.link', icon: 'link-outline' },
  ];

  protected readonly busy = signal(false);
  protected readonly submitted = signal(false);
  protected readonly form = inject(FormBuilder).nonNullable.group({
    name: ['', [Validators.required, Validators.maxLength(254)]],
    category: [null as number | null, Validators.required],
    text: ['', Validators.required],
  });

  async ngOnInit() {
    try {
      // Offline, the cached categories are used.
      await this.categories.load().catch((error) => this.ui.loadError(error));
      const id = this.id();
      if (id) {
        this.form.patchValue(await this.store.get(Number(id)));
        return;
      }
      if (this.category()) {
        this.form.patchValue({ category: Number(this.category()) });
      } else if (this.categories.editable().length === 1) {
        this.form.patchValue({ category: this.categories.editable()[0].id });
      }
      if (this.checklist()) {
        this.form.patchValue({
          name: this.translate.instant('markdown.checklistName'),
          text: '- [ ] ',
        });
      }
      const proposal = await this.assistant.proposal(this.proposal());
      if (proposal) this.form.patchValue(proposal.payload);
    } catch (error) {
      await this.ui.loadError(error);
    }
  }

  /** Applies a toolbar format to the selected text. */
  async format(format: Format) {
    const element = await this.textarea().getInputElement();
    const control = this.form.controls.text;
    const placeholders: Partial<Record<Format, string>> = {
      bold: 'markdown.boldText',
      italic: 'markdown.italicText',
      heading: 'markdown.headingText',
      link: 'markdown.linkText',
    };
    const key = placeholders[format];
    const edit = applyFormat(
      control.value,
      element.selectionStart ?? control.value.length,
      element.selectionEnd ?? control.value.length,
      format,
      key ? this.translate.instant(key) : '',
    );
    control.setValue(edit.value);
    control.markAsDirty();
    element.value = edit.value;
    element.focus();
    element.setSelectionRange(edit.start, edit.end);
  }

  async save() {
    this.submitted.set(true);
    if (this.form.invalid) {
      this.form.markAllAsTouched();
      return;
    }
    this.busy.set(true);
    const value = this.form.getRawValue();
    const input = { ...value, category: value.category! };
    try {
      const id = this.id();
      const proposal = await this.assistant.proposal(this.proposal());
      const note = id
        ? await this.store.update(Number(id), input)
        : await this.store.create(input, proposal?.client_id);
      await this.assistant.accepted(proposal);
      await this.ui.saved();
      await this.router.navigate(['/notes', note.id], { replaceUrl: true });
    } catch (error) {
      const messages = applyServerErrors(this.form, error);
      if (messages.length) {
        await this.ui.error(error, messages);
      }
    } finally {
      this.busy.set(false);
    }
  }
}
