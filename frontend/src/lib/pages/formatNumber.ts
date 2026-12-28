import { update } from '@fortune-sheet/core';
import { formatWith } from './sheetFormat';

/** A number or date as a cell shows it. */
export const formatNumber = (format: string, value: number | string | boolean): string => formatWith(update, format, value);
