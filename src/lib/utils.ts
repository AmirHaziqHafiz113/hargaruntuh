type ClassValue = string | false | null | undefined;

/** Joins class names, dropping falsy values. Keeps conditional styling readable. */
export function cn(...classes: ClassValue[]): string {
  return classes.filter(Boolean).join(" ");
}
