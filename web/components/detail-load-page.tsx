import { LoadState, type LoadStateProps } from '@/components/load-state';
import { PageLayout } from '@/components/page-layout';
import type { SlotNode } from '@/lib/utils';

/** What a detail page draws before its record is there. */
export interface DetailLoadPageProps {
  /** The page's title while there is no record: the kind of thing, such as "Pool". */
  title: string;
  /** The way back to the list, the same button the loaded page shows. */
  backSlot: SlotNode;
  /** The record's query. Its `isPending` puts a bar where the title will be. */
  query: LoadStateProps['query'];
  /** What could not be fetched, in the reader's words: "this pool". */
  what: string;
  /** What the page says when the record is not there: "Pool not found". */
  notFoundLabel: string;
}

/** A detail page whose record is loading, failed or not found: the page's frame, with the rung in its body. */
export function DetailLoadPage({ title, backSlot, query, what, notFoundLabel }: DetailLoadPageProps) {
  return (
    <PageLayout
      title={title}
      backSlot={backSlot}
      width="page"
      loading={query.isPending}
      contentSlot={<LoadState query={query} what={what} record={undefined} notFoundLabel={notFoundLabel} level={2} />}
    />
  );
}
