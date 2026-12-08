import { useMutation } from '@tanstack/react-query';
import { type MouseEvent, useEffect, useRef, useState } from 'react';
import { McpStartServerOAuthDocument } from '@/__generated__/mcp-router';
import { Button } from '@/components/ui/button';
import { KeyRound } from '@/components/ui/icons';
import { useToast } from '@/components/ui/toast';
import { request } from '@/lib/gql';
import { useInvalidate } from '@/lib/invalidate';
import { LINK_CLASS } from '@/lib/link';
import { cn } from '@/lib/utils';
import { mcpKeys } from './query-keys';
import { oauthResultOf } from './shapes';

/** The sign-in window's name, so a second press reuses it rather than stacking windows. */
const WINDOW_NAME = 'mcp-router-oauth';
/** The sign-in window's size, in pixels. */
const WINDOW_FEATURES = 'popup,width=520,height=720';
/** How often to check whether the window was closed without finishing, in milliseconds. */
const CLOSED_POLL_MS = 500;

/** What the sign-in button is given. */
export interface OAuthSignInButtonProps {
  /** The id of the remote server to sign mcp-router in to. */
  id: string;
  /** Its name, which the sign-in window reports back. */
  name: string;
  /** Called once the sign-in window reports success. */
  onSignedIn?: (() => void) | undefined;
}

/**
 * Signs mcp-router in to a remote server that asks for an OAuth login, with a link to the login page when the browser
 * blocked the window.
 *
 * @remarks
 * The window is opened on the press itself, before the login's address is known: one opened after an `await` is a
 * popup the browser blocks. The login sends it back to mcp-router's own callback page, which posts the result to
 * this page's origin and closes. That page is at mcp-router's `PUBLIC_URL`, so mcp-router needs it set for a
 * sign-in from this UI to come back.
 */
export function OAuthSignInButton({ id, name, onSignedIn }: OAuthSignInButtonProps) {
  const invalidate = useInvalidate();
  const toast = useToast();
  const popup = useRef<Window | null>(null);
  const [isWaiting, setIsWaiting] = useState(false);
  const [blockedUrl, setBlockedUrl] = useState<string>();
  const onSignedInRef = useRef(onSignedIn);
  onSignedInRef.current = onSignedIn;
  const start = useMutation({
    mutationFn: async () =>
      (await request('mcp-router', McpStartServerOAuthDocument, { id, origin: window.location.origin }))
        .startServerOAuth,
  });

  const refresh = () => void invalidate(mcpKeys.servers);
  const refreshRef = useRef(refresh);
  refreshRef.current = refresh;

  // A window closed without finishing posts nothing: stop waiting, and read again in case it did finish.
  useEffect(() => {
    if (!isWaiting) {
      return;
    }
    const timer = window.setInterval(() => {
      const isClosed = popup.current?.closed !== false;
      if (isClosed) {
        popup.current = null;
        setIsWaiting(false);
        refreshRef.current();
      }
    }, CLOSED_POLL_MS);
    return () => window.clearInterval(timer);
  }, [isWaiting]);

  // A login opened from the link itself is a tab that can't post back: read again each time the reader returns.
  useEffect(() => {
    if (blockedUrl === undefined) {
      return;
    }
    const handleFocus = () => refreshRef.current();
    window.addEventListener('focus', handleFocus);
    return () => window.removeEventListener('focus', handleFocus);
  }, [blockedUrl]);

  useEffect(() => {
    const handleMessage = (event: MessageEvent) => {
      const isFromOurWindow = popup.current !== null && event.source === popup.current;
      const result = isFromOurWindow ? oauthResultOf(event.data, name) : undefined;
      if (result === undefined) {
        return;
      }
      popup.current = null;
      setIsWaiting(false);
      refreshRef.current();
      if (result.ok) {
        toast(`Signed in to ${name}.`, 'positive');
        onSignedInRef.current?.();
      } else {
        toast(result.error ?? `Signing in to ${name} failed.`, 'negative');
      }
    };
    window.addEventListener('message', handleMessage);
    return () => window.removeEventListener('message', handleMessage);
  }, [name, toast]);

  const signIn = () => {
    setBlockedUrl(undefined);
    const opened = window.open('', WINDOW_NAME, WINDOW_FEATURES);
    popup.current = opened;
    start.mutate(undefined, {
      onSuccess: ({ signedIn, authorizationUrl }) => {
        if (signedIn || authorizationUrl === null) {
          opened?.close();
          popup.current = null;
          refresh();
          toast(`Signed in to ${name}.`, 'positive');
          onSignedInRef.current?.();
          return;
        }
        const isWindowOpen = opened !== null && !opened.closed;
        if (isWindowOpen) {
          opened.location.href = authorizationUrl;
          setIsWaiting(true);
        } else {
          setBlockedUrl(authorizationUrl);
        }
      },
      onError: () => {
        opened?.close();
        popup.current = null;
      },
    });
  };

  // Opens the login in the sign-in window on the link's own press, watched like the first; refused, the link opens it.
  const openBlocked = (event: MouseEvent<HTMLAnchorElement>, url: string) => {
    const opened = window.open(url, WINDOW_NAME, WINDOW_FEATURES);
    const isRefused = opened === null || opened.closed;
    if (isRefused) {
      return;
    }
    event.preventDefault();
    popup.current = opened;
    setBlockedUrl(undefined);
    setIsWaiting(true);
  };

  return (
    <span className="inline-flex flex-wrap items-center gap-2">
      <Button
        variant="info"
        size="sm"
        loading={start.isPending || isWaiting}
        onClick={signIn}
        iconSlot={<KeyRound />}
        content={isWaiting ? 'Waiting for the sign-in…' : 'Sign in'}
      />
      {blockedUrl === undefined ? null : (
        <a
          href={blockedUrl}
          target="_blank"
          rel="noreferrer"
          onClick={(event) => openBlocked(event, blockedUrl)}
          className={cn(LINK_CLASS, 'text-sm')}
        >
          Your browser blocked the sign-in window. Open the login page.
        </a>
      )}
    </span>
  );
}
