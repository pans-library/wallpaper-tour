/**
 * Screen 6, export: a dialog over the review storyboard (6B) rather than a page of its own, so
 * it has its own address but draws review behind it. See review/export-dialog.ts.
 */
import type { Screens } from '../app.ts';
import { reviewPage } from './review.ts';

export const exportScreen: Screens['export'] = (ctx) => reviewPage(ctx);
