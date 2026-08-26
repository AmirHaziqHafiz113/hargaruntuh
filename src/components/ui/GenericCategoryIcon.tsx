interface GenericCategoryIconProps {
  className?: string;
}

/** Same visual language as CategoryIcon, for a category HargaRuntuh doesn't recognize yet. */
export function GenericCategoryIcon({ className }: GenericCategoryIconProps) {
  return (
    <svg
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth={1.5}
      strokeLinecap="round"
      strokeLinejoin="round"
      className={className}
      aria-hidden="true"
      focusable="false"
    >
      <path d="M4.5 7.5 12 3.5l7.5 4v9L12 20.5l-7.5-4Z" />
      <path d="M4.5 7.5 12 11.5l7.5-4" />
      <path d="M12 11.5v9" />
    </svg>
  );
}
