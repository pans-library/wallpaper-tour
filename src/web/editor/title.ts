/**
 * The editor's title island: back, the tour's name (click to rename), its output size (click
 * for presets or a custom size), whether it's saved, and the image credit.
 */
import { reshape } from '../../shared/tour/frames.ts';
import { OUTPUT_PRESETS } from '../../shared/tour/presets.ts';
import type { Output, Tour } from '../../shared/tour/types.ts';
import type { I18n } from '../app.ts';
import { h } from '../dom.ts';
import { toHash } from '../routes.ts';
import type { SaveStatus, TourSession } from './session.ts';

/** Custom sizes: wide enough for any display, small enough to stay a sensible crop. */
export const CUSTOM_MIN = 16;
export const CUSTOM_MAX = 16_384;

/** The size radios' group, and the custom choice's value. */
const SIZE_GROUP = 'output-size';
const CUSTOM = 'custom';

/** A new output size, with every frame reshaped around its centre to match. */
export function withOutput(tour: Tour, size: Pick<Output, 'width' | 'height'>): Tour {
  const output: Output = { ...tour.output, width: size.width, height: size.height };
  return {
    ...tour,
    output,
    frames: tour.frames.map((f) => ({ ...f, rect: reshape(f.rect, output, tour.source) })),
  };
}

export function titleIsland(i18n: I18n, session: TourSession, signal: AbortSignal): HTMLElement {
  const name = nameControl(i18n, session);
  const sizeButton = h.button({
    class: 'tour-size',
    type: 'button',
    'aria-haspopup': 'dialog',
    'aria-expanded': 'false',
  });
  const status = h.span({ class: 'save-status', role: 'status' });
  const credit = h.span({ class: 'tour-credit' });
  const island = h.header(
    { class: 'island title-island' },
    h.a({ class: 'back', href: toHash({ screen: 'library' }), 'aria-label': i18n.t('shell.back') }),
    name.element,
    sizeButton,
    status,
    credit,
  );
  const panel = sizePanel(i18n, session, () => close());
  const wrap = h.div({ class: 'title-wrap' }, island, panel);

  const render = (tour: Tour) => {
    name.render(tour.name);
    const size = i18n.t('library.pixels', { width: tour.output.width, height: tour.output.height });
    sizeButton.textContent = size;
    sizeButton.setAttribute('aria-label', i18n.t('editor.size.button', { size }));
    credit.textContent = tour.source.credit ?? '';
    credit.title = tour.source.credit ?? '';
    credit.hidden = !tour.source.credit;
  };
  const renderStatus = (s: SaveStatus) => {
    status.dataset.status = s;
    status.textContent = i18n.t(`editor.save.${s}`);
  };

  const open = () => {
    panel.hidden = false;
    sizeButton.setAttribute('aria-expanded', 'true');
    panel.querySelector<HTMLInputElement>('input:checked')?.focus();
  };
  const close = () => {
    if (panel.hidden) return;
    panel.hidden = true;
    sizeButton.setAttribute('aria-expanded', 'false');
  };
  sizeButton.addEventListener('click', () => (panel.hidden ? open() : close()), { signal });
  document.addEventListener(
    'pointerdown',
    (e) => {
      if (!wrap.contains(e.target as Node)) close();
    },
    { signal },
  );
  panel.addEventListener('keydown', (e) => {
    if (e.key === 'Escape') {
      close();
      sizeButton.focus();
    }
  });

  render(session.tour);
  renderStatus(session.status);
  session.on('change', render);
  session.on('status', renderStatus);
  return wrap;
}

/** The tour name: text until clicked, then a field. Enter or leaving the field renames. */
function nameControl(i18n: I18n, session: TourSession) {
  const button = h.button({ class: 'tour-name-button', type: 'button' });
  const input = h.input({
    class: 'tour-name-input',
    type: 'text',
    maxlength: 200,
    'aria-label': i18n.t('editor.title.nameLabel'),
    hidden: true,
  });
  const heading = h.h1({ class: 'tour-title' }, button, input);
  let editing = false;

  const finish = (commit: boolean) => {
    if (!editing) return;
    editing = false;
    const value = input.value.trim();
    input.hidden = true;
    button.hidden = false;
    if (commit && value && value !== session.tour.name) {
      session.change((tour) => ({ ...tour, name: value }));
    }
    button.focus();
  };
  button.addEventListener('click', () => {
    editing = true;
    input.value = session.tour.name;
    button.hidden = true;
    input.hidden = false;
    input.focus();
    input.select();
  });
  input.addEventListener('keydown', (e) => {
    if (e.key !== 'Enter' && e.key !== 'Escape') return;
    // Focus moves back to the name button, which the same Enter would otherwise press.
    e.preventDefault();
    finish(e.key === 'Enter');
  });
  input.addEventListener('blur', () => finish(true));

  return {
    element: heading,
    render(name: string) {
      button.textContent = name;
      button.title = name;
      button.setAttribute('aria-label', i18n.t('editor.title.rename', { name }));
    },
  };
}

/** Presets and a custom size. Picking one applies it at once; frames reshape to match. */
function sizePanel(i18n: I18n, session: TourSession, close: () => void): HTMLElement {
  const width = h.input({
    type: 'number',
    min: CUSTOM_MIN,
    max: CUSTOM_MAX,
    step: 1,
    inputmode: 'numeric',
    'aria-label': i18n.t('editor.size.width'),
  });
  const height = h.input({
    type: 'number',
    min: CUSTOM_MIN,
    max: CUSTOM_MAX,
    step: 1,
    inputmode: 'numeric',
    'aria-label': i18n.t('editor.size.height'),
  });
  const error = h.p({ class: 'error', role: 'alert', hidden: true });
  const apply = (size: { width: number; height: number }) => {
    const { output } = session.tour;
    if (size.width !== output.width || size.height !== output.height) {
      session.change((tour) => withOutput(tour, size));
    }
  };

  const presets = OUTPUT_PRESETS.map((preset) => {
    const radio = h.input({ type: 'radio', name: SIZE_GROUP, value: preset.id });
    radio.addEventListener('change', () => {
      apply(preset);
      close();
    });
    return {
      preset,
      radio,
      row: h.label(
        { class: 'size-option' },
        radio,
        h.span({ class: 'size-name' }, i18n.t(`editor.size.preset.${preset.id}`)),
        h.span(
          { class: 'size-pixels' },
          i18n.t('library.pixels', { width: preset.width, height: preset.height }),
        ),
      ),
    };
  });
  const customRadio = h.input({ type: 'radio', name: SIZE_GROUP, value: CUSTOM });
  customRadio.addEventListener('change', () => width.focus());

  const form = h.form(
    { class: 'size-form', novalidate: true },
    h.fieldset(
      {},
      h.legend({}, i18n.t('editor.size.title')),
      ...presets.map((p) => p.row),
      h.label(
        { class: 'size-option' },
        customRadio,
        h.span({ class: 'size-name' }, i18n.t('editor.size.custom')),
      ),
      h.div(
        { class: 'size-custom' },
        width,
        h.span({ 'aria-hidden': 'true' }, '×'),
        height,
        h.button({ class: 'button', type: 'submit' }, i18n.t('editor.size.apply')),
      ),
      error,
    ),
    h.p({ class: 'hint' }, i18n.t('editor.size.hint')),
  );
  form.addEventListener('submit', (e) => {
    e.preventDefault();
    const size = { width: width.valueAsNumber, height: height.valueAsNumber };
    const ok = [size.width, size.height].every(
      (n) => Number.isInteger(n) && n >= CUSTOM_MIN && n <= CUSTOM_MAX,
    );
    error.hidden = ok;
    error.textContent = ok
      ? ''
      : i18n.t('editor.size.invalid', { min: CUSTOM_MIN, max: CUSTOM_MAX });
    if (!ok) return;
    apply(size);
    close();
  });
  // Typing in the custom fields picks "Custom".
  for (const field of [width, height]) {
    field.addEventListener('focus', () => (customRadio.checked = true));
  }

  const sync = (tour: Tour) => {
    const match = presets.find(
      (p) => p.preset.width === tour.output.width && p.preset.height === tour.output.height,
    );
    for (const p of presets) p.radio.checked = p === match;
    customRadio.checked = !match;
    width.value = String(tour.output.width);
    height.value = String(tour.output.height);
  };
  sync(session.tour);
  session.on('change', sync);

  return h.div(
    {
      class: 'island size-panel',
      role: 'dialog',
      'aria-label': i18n.t('editor.size.title'),
      hidden: true,
    },
    form,
  );
}
