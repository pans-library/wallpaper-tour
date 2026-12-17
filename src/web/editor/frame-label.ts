/**
 * The selected frame's label (design option B): its name or number, coordinates, size in
 * source pixels and scale run along the frame's bottom edge, and a few icon actions sit above
 * its top edge: zoom to fit, rename and delete. Both follow the frame as the view moves and
 * while it's dragged, kept inside the window. Nothing shows when no frame is selected.
 */
import { scaleOf } from '../../shared/tour/rules.ts';
import type { Frame, Rect } from '../../shared/tour/types.ts';
import type { I18n } from '../app.ts';
import { h } from '../dom.ts';
import type { FrameTool } from './frame-tool.ts';
import type { FramesLayer } from './frames-layer.ts';
import { icon } from './icons.ts';
import type { TourSession } from './session.ts';
import { placeClear } from './placement.ts';
import { fitFrame, type Viewer } from './viewer.ts';

/** Space between the frame's edge and the label or actions, in pixels. */
const GAP = 6;
/** Keep this far inside the window. */
const INSET = 8;

export function frameLabel(
  i18n: I18n,
  viewer: Viewer,
  session: TourSession,
  tool: FrameTool,
  layer: FramesLayer,
  stage: HTMLElement,
): void {
  const number = (frame: Frame) => session.tour.frames.indexOf(frame) + 1;
  const title = (frame: Frame) =>
    frame.label ?? i18n.t('editor.frame.number', { number: number(frame) });

  const name = h.span({ class: 'frame-label-name' });
  const nameInput = h.input({
    class: 'frame-label-input',
    type: 'text',
    hidden: true,
    'aria-label': i18n.t('editor.frame.nameLabel'),
  });
  const position = h.span({});
  const size = h.span({});
  const scale = h.span({ class: 'frame-label-scale' });
  const label = h.div(
    { class: 'frame-label', hidden: true },
    name,
    nameInput,
    position,
    size,
    scale,
  );

  const action = (glyph: SVGSVGElement, text: string, run: () => void) =>
    h.button(
      {
        class: 'frame-action',
        type: 'button',
        'aria-label': text,
        title: text,
        on: { click: run },
      },
      glyph,
    );
  const actions = h.div(
    { class: 'frame-actions', role: 'toolbar', hidden: true },
    action(icon('zoomFit', 16), i18n.t('editor.frame.zoomToFit'), () => {
      const frame = selected();
      if (frame) fitFrame(viewer, frame.rect);
    }),
    action(icon('rename', 16), i18n.t('editor.frame.rename'), () => startRename()),
    action(icon('remove', 16), i18n.t('editor.frame.remove'), () => tool.removeSelected()),
  );
  stage.append(label, actions);

  // Pressing on the label or actions mustn't reach the viewer underneath as a pan or a click.
  for (const el of [label, actions]) {
    el.addEventListener('pointerdown', (e) => e.stopPropagation());
  }

  let renaming: string | null = null;
  const selected = () => session.tour.frames.find((f) => f.id === tool.selected);

  function startRename() {
    const frame = selected();
    if (!frame) return;
    renaming = frame.id;
    nameInput.value = frame.label ?? '';
    nameInput.placeholder = i18n.t('editor.frame.number', { number: number(frame) });
    name.hidden = true;
    nameInput.hidden = false;
    nameInput.focus();
    place();
  }
  function endRename(save: boolean) {
    if (renaming === null) return;
    const id = renaming;
    renaming = null;
    nameInput.hidden = true;
    name.hidden = false;
    if (save) tool.rename(id, nameInput.value);
    render();
  }
  nameInput.addEventListener('keydown', (e) => {
    if (e.key === 'Enter' || e.key === 'Escape') {
      e.preventDefault();
      e.stopPropagation();
      endRename(e.key === 'Enter');
    }
  });
  nameInput.addEventListener('blur', () => endRename(true));

  /** Fills in the text for the selected frame. */
  function render() {
    const frame = selected();
    label.hidden = actions.hidden = !frame;
    if (!frame) {
      if (renaming !== null) endRename(false);
      return;
    }
    if (renaming !== null && renaming !== frame.id) endRename(true);
    const rect = layer.rectOf(frame);
    name.textContent = title(frame);
    position.textContent = i18n.t('editor.frame.position', { x: rect.x, y: rect.y });
    size.textContent = i18n.t('editor.frame.size', { w: rect.w, h: rect.h });
    const s = scaleOf(rect, session.tour.output);
    scale.textContent = i18n.t('editor.frame.scale', { scale: s.toFixed(2) });
    const enlarged = s < 1;
    scale.classList.toggle('warn', enlarged);
    scale.title = enlarged ? i18n.t('tour.issue.enlarged', { scale: s.toFixed(2) }) : '';
    actions.setAttribute('aria-label', i18n.t('editor.frame.actions', { name: title(frame) }));
    place();
  }

  /** Puts the label under the frame's bottom left and the actions over its top right. */
  function place() {
    const frame = selected();
    if (!frame) return;
    const rect: Rect = layer.rectOf(frame);
    const vp = viewer.viewport;
    const a = vp.viewportToViewerElementCoordinates(vp.imageToViewportCoordinates(rect.x, rect.y));
    const b = vp.viewportToViewerElementCoordinates(
      vp.imageToViewportCoordinates(rect.x + rect.w, rect.y + rect.h),
    );
    // Clear of the islands (title, tools, minimap, filmstrip), which sit on top.
    const origin = stage.getBoundingClientRect();
    const islands = [...(stage.parentElement?.querySelectorAll('.island') ?? [])]
      .filter((el) => el instanceof HTMLElement && !el.hidden)
      .map((el) => {
        const r = el.getBoundingClientRect();
        return { x: r.left - origin.left, y: r.top - origin.top, w: r.width, h: r.height };
      });
    const area = { x: 0, y: 0, w: stage.clientWidth, h: stage.clientHeight };
    const put = (el: HTMLElement, x: number, y: number) => {
      const at = placeClear({ x, y, w: el.offsetWidth, h: el.offsetHeight }, islands, area, INSET);
      el.style.left = `${at.x}px`;
      el.style.top = `${at.y}px`;
    };
    put(label, a.x, b.y + GAP);
    put(actions, b.x - actions.offsetWidth, a.y - GAP - actions.offsetHeight);
  }

  tool.onChange(render);
  session.on('change', render);
  // Each redraw: the view moved, or a frame is being dragged.
  layer.onDraw(() => (layer.state.preview ? render() : place()));
  render();
}
