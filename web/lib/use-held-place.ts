import { type RefObject, useCallback, useLayoutEffect, useRef } from 'react';

/** Where the item the reader's place is held by was. */
interface HeldPlace {
  item: Element;
  /** Its top, in pixels from the scroller's top. */
  top: number;
}

/**
 * Keeps the reader's place while content is added above it. `hold` notes where a list's first item sits; once
 * `version` changes, the scroller moves by however far that item went, so what the reader was looking at stays put.
 *
 * @param scroller - The scrolling body.
 * @param list - The list whose first item holds the place. React keeps that item's element when items are added
 * before it, as long as each has a key.
 * @param version - What changes once the content is in, such as how many pages are read.
 * @returns `hold`, to call just before asking for the content.
 */
export function useHeldPlace(
  scroller: RefObject<HTMLElement | null>,
  list: RefObject<HTMLElement | null>,
  version: unknown,
): () => void {
  const held = useRef<HeldPlace | null>(null);
  useLayoutEffect(() => {
    void version;
    const place = held.current;
    const body = scroller.current;
    if (place === null || body === null) {
      return;
    }
    held.current = null;
    const moved = place.item.getBoundingClientRect().top - body.getBoundingClientRect().top - place.top;
    body.scrollTop += moved;
  }, [version, scroller]);
  return useCallback(() => {
    const item = list.current?.firstElementChild;
    const body = scroller.current;
    held.current =
      item == null || body === null
        ? null
        : { item, top: item.getBoundingClientRect().top - body.getBoundingClientRect().top };
  }, [list, scroller]);
}
