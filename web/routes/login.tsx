import { useQuery } from '@tanstack/react-query';
import { useNavigate, useSearch } from '@tanstack/react-router';
import { useEffect } from 'react';
import { CenteredCardLayout } from '@/components/centered-card-layout';
import { LoadError } from '@/components/load-state';
import { Alert } from '@/components/ui/alert';
import { Button } from '@/components/ui/button';
import { KeyRound, TriangleAlert } from '@/components/ui/icons';
import { APP_NAME } from '@/consts';
import { readSession, SESSION_QUERY_KEY, signInUrl } from '@/lib/session';

/** What the page says when the server offers no way to sign in from here. */
const NO_SIGN_IN_DESCRIPTION =
  "Sign-in isn't set up. The operator sets OIDC_ISSUER, OIDC_CLIENT_ID and OIDC_CLIENT_SECRET to sign in through a provider, or SECURE_LOCAL_NET=1 to let in everyone on the network.";

/** The sign-in page: the provider's button. On a trusted network nobody sees it: the session is already there. */
export function LoginRoute() {
  const { error, next } = useSearch({ from: '/login' });
  const navigate = useNavigate();
  const session = useQuery({ queryKey: SESSION_QUERY_KEY, queryFn: readSession });
  const isSignedIn = session.data?.person != null;
  // Already signed in, by the provider or the trusted network: on to where they were going.
  useEffect(() => {
    if (isSignedIn) {
      void navigate({ href: next ?? '/', replace: true });
    }
  }, [isSignedIn, navigate, next]);

  if (session.isError) {
    return (
      <CenteredCardLayout
        title="Sign in"
        contentSlot={<LoadError error={session.error} onRetry={session.refetch} what="how to sign in" />}
      />
    );
  }
  const providerName = session.data?.providerName ?? null;
  const hasNoSignIn = session.data?.person === null && providerName === null;
  return (
    <CenteredCardLayout
      iconSlot={<KeyRound />}
      title={`Sign in to ${APP_NAME}`}
      description={hasNoSignIn ? NO_SIGN_IN_DESCRIPTION : undefined}
      loading={session.isPending || isSignedIn}
      contentSlot={
        error === undefined ? undefined : (
          <Alert variant="destructive" iconSlot={<TriangleAlert />} description={error} />
        )
      }
      footerActionsSlot={
        providerName === null ? undefined : (
          // A full-page navigation to the server, not a fetch: the provider's pages follow.
          <Button
            variant="default"
            linkSlot={<a href={signInUrl(next ?? '/')} />}
            content={`Sign in with ${providerName}`}
          />
        )
      }
    />
  );
}
