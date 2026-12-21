import { clsx } from 'clsx';
import { twMerge } from 'tailwind-merge';

/** shadcn's `cn`: merge conditional classes, let later Tailwind utilities win. */
export function cn(...inputs) {
  return twMerge(clsx(inputs));
}
