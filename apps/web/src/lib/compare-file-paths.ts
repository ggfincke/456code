// apps/web/src/lib/compare-file-paths.ts
// compare diff file paths in natural case-insensitive order

const filePathCollator = new Intl.Collator(undefined, {
  numeric: true,
  sensitivity: "base",
});

export function compareFilePaths(a: string, b: string): number {
  return filePathCollator.compare(a, b);
}
