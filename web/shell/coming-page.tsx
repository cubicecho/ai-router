import { CardLayout } from '@/components/card-layout';
import { PageLayout } from '@/components/page-layout';

/** What a page that a later step builds says until then. */
export interface ComingPageProps {
  title: string;
  /** What the page is for, in one sentence. */
  description: string;
  /** What will be on it, one line each. */
  coming: readonly string[];
}

/**
 * A page that says what it will hold.
 *
 * @param props - Its title, what it is for, and what is coming.
 * @returns The page.
 */
export function ComingPage({ title, description, coming }: ComingPageProps) {
  return (
    <PageLayout
      width="page"
      title={title}
      description={description}
      contentSlot={
        <CardLayout
          level={2}
          title="Coming next"
          contentSlot={
            <ul className="list-disc workspace-y-1 pl-5 text-foreground/70 text-sm">
              {coming.map((line) => (
                <li key={line}>{line}</li>
              ))}
            </ul>
          }
        />
      }
    />
  );
}
