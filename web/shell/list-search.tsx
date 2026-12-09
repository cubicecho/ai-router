import { useNavigate, useSearch } from '@tanstack/react-router';
import { FilterBar } from '@/components/filter-bar';
import { SearchInput } from '@/components/ui/search-input';

/** A list's search, as the page reads and sets it. */
export interface ListSearchState {
  /** What the list is filtered by: `?q=`, or empty. */
  query: string;
  /** Puts a new search in the URL, replacing the history entry; empty takes `?q=` off. */
  setQuery: (text: string) => void;
}

/**
 * Reads and sets the page's `?q=`. The route declares it with `validateSearch: listSearchOf`.
 *
 * @returns The search and its setter.
 */
export function useListSearch(): ListSearchState {
  const { q } = useSearch({ strict: false });
  const navigate = useNavigate();
  return {
    query: q ?? '',
    setQuery: (text) => {
      const trimmed = text.trim();
      void navigate({
        to: '.',
        search: (previous) => ({ ...previous, q: trimmed === '' ? undefined : trimmed }),
        replace: true,
      });
    },
  };
}

/** What the search bar over a list is given. */
export interface ListSearchBarProps {
  /** The search box's name: "Search providers". */
  label: string;
  search: ListSearchState;
  /** How many rows the search leaves, and of how many, as one line: "2 of 5 providers". */
  status: string;
}

/**
 * The search box over a settings list, with what it leaves while it is set. Its ✕ clears the box and the URL.
 *
 * @param props - The box's name, the search, and the count it leaves.
 * @returns The bar.
 */
export function ListSearchBar({ label, search, status }: ListSearchBarProps) {
  return (
    <FilterBar
      contentSlot={
        <div className="w-full sm:w-72">
          <SearchInput label={label} defaultValue={search.query} onSettledText={search.setQuery} />
        </div>
      }
      status={search.query === '' ? undefined : status}
    />
  );
}
