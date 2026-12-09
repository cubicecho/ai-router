import { Navigate } from '@tanstack/react-router';
import { hasWorkspaces } from '@/app/features';
import { useFeatures } from '@/app/features-context';
import { DEFAULT_WORKSPACE } from '@/consts';

/**
 * `/`: the workspace every install has, where most work is done; Providers when only models is on and there are no
 * workspaces to show.
 *
 * @returns The redirect.
 */
export function HomeRoute() {
  const features = useFeatures();
  return hasWorkspaces(features) ? (
    <Navigate to="/workspaces/$slug" params={{ slug: DEFAULT_WORKSPACE }} replace />
  ) : (
    <Navigate to="/settings/providers" replace />
  );
}
