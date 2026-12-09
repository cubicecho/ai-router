import { useMutation } from '@tanstack/react-query';
import { useNavigate } from '@tanstack/react-router';
import { DeleteWorkspaceDocument } from '@/__generated__/graphql';
import { CardLayout } from '@/components/card-layout';
import { ConfirmButton } from '@/components/confirm-button';
import { request } from '@/lib/gql';
import { useInvalidate } from '@/lib/invalidate';
import { WORKSPACES_QUERY_KEYS } from '@/workspaces/query-keys';
import type { SettingsWorkspace } from '@/workspaces/settings/types';

/** What the delete card is given. */
export interface DeleteWorkspaceCardProps {
  workspace: SettingsWorkspace;
}

/**
 * Deletes the workspace, once its slug is typed.
 *
 * @param props - The workspace.
 * @returns The card.
 */
export function DeleteWorkspaceCard({ workspace }: DeleteWorkspaceCardProps) {
  const invalidate = useInvalidate();
  const navigate = useNavigate();
  const remove = useMutation({
    mutationFn: () => request(DeleteWorkspaceDocument, { id: workspace.id }),
    meta: { success: 'Deleted' },
    onSuccess: async () => {
      // Off the page first, so its own query is not asked again for a workspace that is gone.
      await navigate({ to: '/workspaces' });
      await invalidate(WORKSPACES_QUERY_KEYS.all);
    },
  });
  return (
    <CardLayout
      level={2}
      title="Delete the workspace"
      description="Its tasks, their runs, its runners and its lists go with it, and apps calling its URLs get 404."
      footerActionsSlot={
        <ConfirmButton
          title={`Delete ${workspace.name}?`}
          description="Every task in it and every run of them is deleted, and it cannot be undone."
          requireText={workspace.slug}
          loading={remove.isPending}
          onConfirm={() => remove.mutate()}
          content="Delete workspace"
        />
      }
    />
  );
}
