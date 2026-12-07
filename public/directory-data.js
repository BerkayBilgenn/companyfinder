export const DIRECTORY_PAGE_SIZE = 24;

export function directoryUrl({ search, status, city, sector, sort, offset }) {
  const params = new URLSearchParams({
    limit: DIRECTORY_PAGE_SIZE,
    offset,
    sort,
  });

  for (const [key, value] of Object.entries({ search: search.trim(), status, city, sector })) {
    if (value) params.set(key, value);
  }

  return `/api/leads?${params}`;
}

export function pageSummary(offset, count, total) {
  return {
    first: count ? offset + 1 : 0,
    last: count ? offset + count : 0,
    previous: offset > 0,
    next: offset + count < total,
  };
}
